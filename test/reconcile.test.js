import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { PaymentWatcher } from '../src/zcash/watcher.js';

const invoice = { items: [{ id: 1, qty: 1 }] };
const period = { from: '2000-01-01T00:00:00.000Z' };

function shop(t, { db = openDb(), provider = 'devtool', network = 'test', minConf = 1, allocator } = {}) {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [],
    zcash: { network, provider, address: 'utest1shared', minConf },
  };
  let i = 0;
  const cafe = new CafeService({
    db, config, rates: { get: async () => ({ rate: 100_000, source: 'fixed' }) },
    allocator: allocator ?? { async next() { return 'utest1fixture' + (++i); } },
  });
  const reader = { name: provider, received: async () => [] };
  const watcher = new PaymentWatcher({ orders: cafe, provider: reader, minConf, log: { info() {}, error() {} } });
  t.after(() => { if (db.isOpen) db.close(); });
  return { cafe, reader, watcher, db };
}

test('двум одновременным счетам нужны разные UA; повтор адреса после рестарта запрещён', async (t) => {
  const { cafe, db } = shop(t);
  const [a, b] = await Promise.all([cafe.createOrder(invoice), cafe.createOrder(invoice)]);
  assert.notEqual(a.address, b.address);
  assert.ok(a.payment_uri.startsWith('zcash:' + a.address + '?'));
  assert.ok(b.payment_uri.startsWith('zcash:' + b.address + '?'));
  const restarted = shop(t, { db }).cafe;
  await assert.rejects(restarted.createOrder(invoice), { status: 503 });
  assert.equal(restarted.listOrders().length, 2);
});

test('нет связи с кошельком: счёт не создан и общего адреса в QR нет', async (t) => {
  const { cafe } = shop(t, { allocator: { async next() { throw new Error('offline'); } } });
  await assert.rejects(cafe.createOrder(invoice), /offline/);
  assert.equal(cafe.listOrders().length, 0);
});

test('миграция старой схемы сохраняет платежи и не объявляет их подтверждёнными через UFVK', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'zb-migration-'));
  const file = join(dir, 'shop.sqlite');
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE payments (id INTEGER PRIMARY KEY, note_key TEXT UNIQUE, txid TEXT, pool TEXT," +
    " output_index INTEGER, zat INTEGER, memo TEXT, order_id INTEGER, match TEXT CHECK(match IN ('memo','amount','none'))," +
    " confirmations INTEGER, height INTEGER, seen_at TEXT);" +
    " INSERT INTO payments VALUES (33, 'n', 'tx', 'orchard', 0, 1000, 'old', NULL, 'none', 2, 10, '2026-01-01');");
  old.close();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (let i = 0; i < 2; i++) {
    const db = openDb(file);
    try {
      assert.deepEqual({ ...db.prepare('SELECT id, memo, provider FROM payments').get() },
        { id: 33, memo: 'old', provider: 'legacy' });
      assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    } finally { db.close(); }
  }
});
