import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

const STAFF = `
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY,
  tg_id INTEGER UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('owner','barista','accountant')),
  position TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  avatar TEXT,
  username TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  grants INTEGER NOT NULL DEFAULT 1 CHECK(grants IN (0,1)),
  invite_hash TEXT,
  invite_expires_at TEXT,
  last_seen_at TEXT,
  created_at TEXT NOT NULL
);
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
${STAFF}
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
CREATE TABLE IF NOT EXISTS checkout_requests (
  scope TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  PRIMARY KEY (scope, key_hash)
);
CREATE TABLE IF NOT EXISTS order_items (
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  qty INTEGER NOT NULL,
  price_fiat REAL NOT NULL
);
${PAYMENTS}
CREATE TABLE IF NOT EXISTS guests (
  tg_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN (0,1)),
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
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

// Do not change a foreign database's schema, pragmas, staff, or wallet metadata.
// Called first on a read-only connection, then again under a writer lock to
// make admission/first claim atomic across processes. Never adopt unknown data.
function checkExistingScope(db, expected) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  if (!tables.length) return false;
  if (tables.some(t => t.name === 'settings') &&
      db.prepare("SELECT value FROM settings WHERE key='access_scope'").get()?.value === expected) return true;
  throw new Error('DB_PATH: existing database has a different or unknown access scope; use a separate database.');
}

// Opening a *clean* WAL-mode file read-only can still create -wal/-shm sidecars.
function scopeReader(file) {
  const walBytes = fs.statSync(file + '-wal', { throwIfNoEntry: false })?.size || 0;
  if (walBytes > 0) {
    if (!fs.existsSync(file + '-shm')) throw new Error('DB_PATH: an incomplete WAL needs recovery by its owning till.');
    return new DatabaseSync(file, { readOnly: true }); // observe committed live WAL frames
  }
  const uri = pathToFileURL(path.resolve(file));
  uri.search = 'mode=ro&immutable=1';
  return new DatabaseSync(uri.href, { readOnly: true }); // checkpointed image; don't create sidecars
}

// Proof commands must not silently select a different service's valid paid ledger.
export function assertLedgerScope(file, scope) {
  const probe = scopeReader(file);
  try {
    if (!checkExistingScope(probe, scope)) throw new Error('DB_PATH: no claimed till ledger in this file.');
  } finally { probe.close(); }
}

export function openDb(file = ':memory:', { scope, minConf = 1 } = {}) {
  if (scope && file !== ':memory:' && fs.existsSync(file)) {
    const probe = scopeReader(file);
    try { checkExistingScope(probe, scope); } finally { probe.close(); }
  }
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  try {
    if (scope) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!checkExistingScope(db, scope)) {
          db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)');
          db.prepare("INSERT INTO settings (key,value) VALUES ('access_scope',?)").run(scope);
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    db.exec('PRAGMA foreign_keys = ON;');
    if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
    db.exec(SCHEMA);
    migrate(db, minConf);

    const { n } = db.prepare('SELECT COUNT(*) AS n FROM menu_items').get();
    if (n === 0) {
      const ins = db.prepare('INSERT INTO menu_items (name, emoji, category, price_fiat, sort) VALUES (?, ?, ?, ?, ?)');
      SEED_MENU.forEach(([name, emoji, cat, price], i) => ins.run(name, emoji, cat, price, i));
    }
    return db;
  } catch (e) { db.close(); throw e; }
}

/** Колонки, добавленные после первой версии схемы. */
function migrate(db, minConf) {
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

  // guest_id — Telegram ID гостя самозаказа: для лимита неоплаченных счетов и блокировки.
  if (!cols.has('guest_id')) db.exec('ALTER TABLE orders ADD COLUMN guest_id INTEGER');

  if (!cols.has('cancelled_at')) db.exec('ALTER TABLE orders ADD COLUMN cancelled_at TEXT');

  // Команда: профиль, приглашения и отключение. Старые строки переносятся с теми же ролями.
  if (!db.prepare('PRAGMA table_info(staff)').all().some((c) => c.name === 'id')) {
    tx(db, () => db.exec(`
      ALTER TABLE staff RENAME TO staff_v1;
      ${STAFF}
      INSERT INTO staff (tg_id, name, role, created_at) SELECT tg_id, name, role, created_at FROM staff_v1;
      DROP TABLE staff_v1;
    `));
  }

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
  if (!db.prepare('PRAGMA table_info(payments)').all().some(c => c.name === 'confirmed_at')) {
    tx(db, () => {
      db.exec('ALTER TABLE payments ADD COLUMN confirmed_at TEXT');
      // Older ledgers did not record a confirmation timestamp. Use their first-observed
      // time as a historical estimate, not the time of upgrading the till.
      db.prepare('UPDATE payments SET confirmed_at = seen_at WHERE active = 1 AND confirmations >= ?')
        .run(Math.max(1, Number.isSafeInteger(minConf) ? minConf : 1));
    });
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_payments_confirmed ON payments(provider,network,confirmed_at)');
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
