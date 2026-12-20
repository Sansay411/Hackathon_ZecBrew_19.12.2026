import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const PAYMENTS = `
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  note_key TEXT NOT NULL,
  txid TEXT NOT NULL,
  pool TEXT NOT NULL DEFAULT '',
  output_index INTEGER NOT NULL DEFAULT 0,
  zat INTEGER NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  order_id INTEGER REFERENCES orders(id),
  match TEXT NOT NULL CHECK (match IN ('memo','amount','address','none')),
  confirmations INTEGER NOT NULL DEFAULT 0,
  height INTEGER,
  seen_at TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'legacy',
  network TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  UNIQUE (note_key, provider, network)
);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS menu_items (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '☕',
  category TEXT NOT NULL DEFAULT 'Кофе',
  price_fiat REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS staff (
  tg_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner','barista','accountant')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  barista_id INTEGER,
  total_fiat REAL NOT NULL,
  fiat TEXT NOT NULL,
  rate REAL NOT NULL,
  rate_source TEXT NOT NULL,
  amount_zat INTEGER NOT NULL,
  address TEXT NOT NULL,
  memo TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','paid','expired','cancelled')),
  txid TEXT UNIQUE,
  received_zat INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  paid_at TEXT,
  chat_id INTEGER,
  message_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE TABLE IF NOT EXISTS order_items (
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price_fiat REAL NOT NULL
);
${PAYMENTS}
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`;

const SEED_MENU = [
  ['Эспрессо', '☕', 'Кофе', 900],
  ['Американо', '☕', 'Кофе', 1100],
  ['Капучино', '🥛', 'Кофе', 1400],
  ['Латте', '🥛', 'Кофе', 1500],
  ['Флэт уайт', '☕', 'Кофе', 1600],
  ['Раф', '🍯', 'Кофе', 1700],
  ['Матча латте', '🍵', 'Не кофе', 1800],
  ['Какао', '🍫', 'Не кофе', 1300],
  ['Круассан', '🥐', 'Еда', 1200],
  ['Чизкейк', '🍰', 'Еда', 1900],
];

export function openDb(file = ':memory:') {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);

  const { n } = db.prepare('SELECT COUNT(*) AS n FROM menu_items').get();
  if (n === 0) {
    const ins = db.prepare('INSERT INTO menu_items (name, emoji, category, price_fiat, sort) VALUES (?, ?, ?, ?, ?)');
    SEED_MENU.forEach(([name, emoji, cat, price], i) => ins.run(name, emoji, cat, price, i));
  }
  return db;
}

/** Колонки, добавленные после первой версии схемы. */
function migrate(db) {
  const cols = new Set(db.prepare('PRAGMA table_info(orders)').all().map((c) => c.name));
  // seen_zat — всё, что пришло по заказу (включая неподтверждённое); received_zat — подтверждённое.
  if (!cols.has('seen_zat')) db.exec('ALTER TABLE orders ADD COLUMN seen_zat INTEGER NOT NULL DEFAULT 0');
  // paid_late — полная сумма набралась уже после истечения счёта.
  if (!cols.has('paid_late')) db.exec('ALTER TABLE orders ADD COLUMN paid_late INTEGER NOT NULL DEFAULT 0');
  // Курс: rate — зафиксированный в счёте (с наценкой), rate_market — рыночная медиана, rate_at — когда снят.
  if (!cols.has('rate_market')) db.exec('ALTER TABLE orders ADD COLUMN rate_market REAL');
  if (!cols.has('rate_at')) db.exec('ALTER TABLE orders ADD COLUMN rate_at TEXT');
  // paid_rate — рыночный курс в момент зачисления (для курсовой разницы у поздних оплат).
  if (!cols.has('paid_rate')) db.exec('ALTER TABLE orders ADD COLUMN paid_rate REAL');
  // tip_fiat — чаевые клиента (входят в total_fiat); source — откуда заказ: till (касса) | self (телефон клиента).
  if (!cols.has('tip_fiat')) db.exec('ALTER TABLE orders ADD COLUMN tip_fiat REAL NOT NULL DEFAULT 0');
  if (!cols.has('source')) db.exec("ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'till'");
  // Старые счета не выдавались через generate-address: не приписываем им этот источник.
  if (!cols.has('payment_provider')) db.exec("ALTER TABLE orders ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'legacy'");
  if (!cols.has('payment_network')) db.exec("ALTER TABLE orders ADD COLUMN payment_network TEXT NOT NULL DEFAULT ''");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS unique_invoice_ua ON orders(address) WHERE payment_provider = 'devtool'");

  // Расширяем CHECK(match) атомарно, сохраняя note_key и все прежние привязки.
  if (!db.prepare('PRAGMA table_info(payments)').all().some((c) => c.name === 'provider')) {
    tx(db, () => db.exec(`
      DROP INDEX IF EXISTS idx_payments_order;
      ALTER TABLE payments RENAME TO pre_address_payments;
      ${PAYMENTS}
      INSERT INTO payments (id, note_key, txid, pool, output_index, zat, memo, order_id, match, confirmations, height, seen_at)
        SELECT id, note_key, txid, pool, output_index, zat, memo, order_id, match, confirmations, height, seen_at
        FROM pre_address_payments;
      DROP TABLE pre_address_payments;
    `));
  }
  db.exec(`UPDATE orders SET seen_zat = received_zat WHERE status = 'paid' AND seen_zat = 0 AND received_zat IS NOT NULL`);
  // Ironwood notes recorded before the pool had a name: rename them so the next scan can credit them.
  db.exec("UPDATE payments SET pool = 'ironwood', note_key = replace(note_key, ':4:', ':ironwood:') WHERE pool = '4'");
}

export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
