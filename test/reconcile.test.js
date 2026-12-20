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

function shop(t, { db = openDb(), provider = 'devtool', network = 'test', ufvk = 'uviewtest1fixture', minConf = 1, allocator, guarded = false, now = Date.now } = {}) {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [],
    zcash: { network, provider, ufvk, address: 'utest1shared', minConf },
  };
  let i = 0;
  let watcher;
  const cafe = new CafeService({
    db, config, rates: { get: async () => ({ rate: 100_000, source: 'fixed' }) },
    paymentReady: guarded ? () => watcher.readyForPayment() : () => true, // isolated ledger fixtures supply a healthy scanner
    allocator: allocator ?? { async next() { return 'utest1fixture' + (++i); } },
  });
  const reader = { name: provider, received: async () => [] };
  watcher = new PaymentWatcher({ orders: cafe, provider: reader, minConf, now, log: { info() {}, error() {} } });
  t.after(() => { if (db.isOpen) db.close(); });
  return { cafe, reader, watcher, db };
}

test('live invoice waits for the scanner, hides QR on error and recovers', async (t) => {
  let current = 1000;
  let allocated = 0;
  let loseScannerDuringAllocation = false;
  const fixture = shop(t, {
    guarded: true, now: () => current,
    allocator: { async next() {
      if (loseScannerDuringAllocation) current += 31_000;
      return 'utest1guarded' + (++allocated);
    } },
  });
  const { cafe, reader, watcher } = fixture;
  await assert.rejects(cafe.createOrder(invoice), { status: 503 });
  assert.equal(allocated, 0);
  await watcher.tick();
  const order = await cafe.createOrder(invoice);
  assert.equal(order.payment_ready, true);
  assert.match(order.payment_uri, /^zcash:/);

  reader.received = async () => { throw new Error('connection lost'); };
  await watcher.tick();
  const waiting = cafe.getOrder(order.id);
  assert.equal(waiting.payment_ready, false);
  assert.equal(waiting.payment_uri, null);
  const { withQr } = await import('../src/api.js');
  assert.equal((await withQr(waiting)).qr, null);
  await assert.rejects(cafe.createOrder(invoice), { status: 503 });
  assert.equal(allocated, 1);

  reader.received = async () => [];
  await watcher.tick();
  assert.equal(cafe.getOrder(order.id).payment_uri, order.payment_uri);
  current += 31_000;
  assert.equal(cafe.getOrder(order.id).payment_uri, null); // stalled polling is not a fresh snapshot
  await watcher.tick();
  loseScannerDuringAllocation = true;
  await assert.rejects(cafe.createOrder(invoice), { status: 503 });
  assert.equal(cafe.listOrders().length, 1);
  assert.equal(allocated, 2);

  reader.received = async () => [output(order)];
  await watcher.tick();
  const paid = cafe.getOrder(order.id);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.payment_ready, true);
  assert.equal(paid.payment_uri, null); // never show a new payable QR on a receipt
});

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

function output(o, overrides = {}) {
  return { txid: 'af'.repeat(32), pool: 'orchard', index: 0, zat: o.amount_zat, memo: '',
    address: o.address, height: 101, confirmations: 1, ...overrides };
}

test('UFVK: адрес отличает два одинаковых чека без memo, одна транзакция с двумя выходами', async (t) => {
  const { cafe, reader, watcher } = shop(t);
  const a = await cafe.createOrder(invoice);
  const b = await cafe.createOrder(invoice);
  const snapshot = [output(b)];
  reader.received = async () => snapshot;
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status, 'pending');
  assert.equal(cafe.getOrder(b.id).status, 'paid');
  assert.equal(cafe.getOrder(b.id).payments[0].match, 'address');
  snapshot.push(output(a, { index: 1 }));
  await watcher.tick();
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status, 'paid');
  assert.equal(cafe.listPayments().length, 2);
  assert.equal(cafe.report(period).summary.orders, 2);
});

test('UFVK: код или сумма не заменяют адрес; конфликт memo и получателя не зачисляется', async (t) => {
  const { cafe, reader, watcher } = shop(t);
  const a = await cafe.createOrder(invoice);
  const b = await cafe.createOrder(invoice);
  reader.received = async () => [
    output(a, { index: 0, address: undefined, memo: a.memo }),
    output(a, { index: 1, address: 'utest1other' }),
    output(a, { index: 2, memo: b.memo }),
    output(a, { index: 3, pool: 'sapling', memo: a.memo }),
  ];
  await watcher.tick();
  assert.equal(cafe.listPayments({ unmatchedOnly: true }).length, 4);
  assert.equal(cafe.getOrder(a.id).seen_zat, 0);
  assert.equal(cafe.getOrder(b.id).seen_zat, 0);
  assert.throws(() => cafe.ingestPayments([output(a)], { provider: 'mock' }), /Провайдер/);
  assert.throws(() => cafe.ingestPayments([output(a, { height: null })], { provider: 'devtool' }), /нота/);
  assert.equal(cafe.report(period).summary.orders, 0);
});

test('UFVK: частичная оплата, порог подтверждений, откат блока и повторное включение', async (t) => {
  const { cafe, reader, watcher } = shop(t, { minConf: 2 });
  const a = await cafe.createOrder(invoice);
  const first = output(a, { zat: 100, confirmations: 3 });
  const second = output(a, { index: 1, zat: a.amount_zat - 100, memo: a.memo });
  let notes = [first];
  reader.received = async () => notes;
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).phase, 'underpaid');
  assert.ok(cafe.getOrder(a.id).payment_uri.startsWith('zcash:' + a.address + '?'));
  notes.push(second);
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).phase, 'confirming');
  second.confirmations = 2;
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status, 'paid');
  notes = [first];
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).phase, 'underpaid');
  assert.equal(cafe.getOrder(a.id).txid, null);
  assert.equal(cafe.report(period).summary.zat, 0);
  notes.push(second);
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).received_zat, a.amount_zat);
  assert.equal(cafe.getOrder(a.id).payments.length, 2);
});

test('бухгалтер: по выходу, а не по чеку; полные txid, фактическое memo, сеть и ссылка', async (t) => {
  const { cafe, reader, watcher, db } = shop(t);
  const a = await cafe.createOrder(invoice);
  const b = await cafe.createOrder(invoice);
  const notes = [output(a), output(b, { index: 1, memo: 'кофе, спасибо!' })];
  reader.received = async () => notes;
  await watcher.tick();
  const report = () => cafe.report(period).reconciliation;
  const rep = report();
  assert.equal(rep.source, 'devtool');
  assert.equal(rep.network, 'test');
  assert.ok(rep.synced_at);
  assert.equal(rep.rows.length, 2);
  assert.deepEqual(rep.rows[0], {
    code: b.code, txid: notes[1].txid, pool: 'orchard', output_index: 1,
    zat: b.amount_zat, zec: b.amount_zec, memo: notes[1].memo, height: 101, confirmations: 1, match: 'address',
    status: 'verified', explorer_url: 'https://testnet.cipherscan.app/tx/' + notes[1].txid,
  });
  assert.equal(rep.rows[1].memo, '');
  assert.equal(rep.rows[1].txid, rep.rows[0].txid);
  assert.ok(!JSON.stringify(rep).includes(a.address));
  db.prepare('UPDATE payments SET zat = zat + 1 WHERE order_id = ?').run(a.id);
  assert.equal(report().rows[1].status, 'mismatch');
  assert.equal(report().rows[1].explorer_url, null);
  db.prepare("UPDATE payments SET memo = 'changed' WHERE order_id = ?").run(b.id);
  assert.equal(report().rows[0].status, 'mismatch');
  await watcher.tick();
  assert.equal(cafe.report(period).summary.orders, 0, 'расхождения не остаются в выручке');
});

test('бухгалтер: неподтверждённая, пропавшая, устаревшая нота и ошибка sync не подтверждают чек', async (t) => {
  const { cafe, reader, watcher } = shop(t);
  const a = await cafe.createOrder(invoice);
  const state = () => cafe.report(period).reconciliation.rows[0].status;
  reader.received = async () => [output(a, { height: null, confirmations: 0 })];
  await watcher.tick();
  assert.equal(state(), 'pending');
  reader.received = async () => [];
  await watcher.tick();
  assert.equal(state(), 'missing');
  reader.received = async () => [output(a)];
  await watcher.tick();
  assert.equal(state(), 'verified');
  reader.lastSync = Date.now() - 3 * 60_000;
  await watcher.tick();
  assert.equal(state(), 'unavailable');
  reader.lastSync = Date.now();
  await watcher.tick();
  assert.equal(state(), 'verified');
  reader.received = async () => { throw new Error('offline'); };
  await watcher.tick();
  assert.equal(state(), 'unavailable');
  assert.equal(cafe.getOrder(a.id).status, 'paid', 'недоступность сети не равна откату блока');
});

test('mock и RPC не получают метку UFVK или ссылку на мнимую транзакцию', async (t) => {
  for (const provider of ['mock', 'rpc']) {
    const { cafe, watcher } = shop(t, { provider, guarded: true });
    if (provider === 'rpc') await assert.rejects(cafe.createOrder(invoice), { status: 503 });
    await watcher.tick();
    const a = await cafe.createOrder(invoice);
    cafe.ingestPayments([output(a, { memo: a.memo })]);
    const rep = cafe.report(period).reconciliation;
    assert.equal(rep.synced_at, null);
    assert.equal(rep.rows[0].status, provider === 'mock' ? 'simulated' : 'unverified');
    assert.equal(rep.rows[0].explorer_url, null);
  }
});

test('смена UFVK или сети в той же БД не отменяет проведённый платёж', async (t) => {
  const { cafe, reader, watcher, db } = shop(t);
  const a = await cafe.createOrder(invoice);
  reader.received = async () => [output(a)];
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status, 'paid');
  const settings = db.prepare('SELECT * FROM settings').all();
  assert.ok(!JSON.stringify(settings).includes(cafe.config.zcash.ufvk));
  for (const opts of [{ ufvk: 'uviewtest1other' }, { network: 'main' }]) {
    const other = shop(t, { db, ...opts }).cafe;
    assert.throws(() => other.ingestPayments([], { provider: 'devtool' }), /DB_PATH/);
    await assert.rejects(other.createOrder(invoice), /DB_PATH/);
    assert.equal(cafe.getOrder(a.id).status, 'paid');
  }
});

test('Ironwood: перевод на адрес счёта закрывает его, в том числе записанный раньше как пул 4', async (t) => {
  const { cafe, reader, watcher, db } = shop(t);
  const a = await cafe.createOrder(invoice);
  // What the till stored before it knew the Ironwood pool: unmatched, pool "4".
  reader.received = async () => [output(a, { pool: '4' })];
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status, 'pending');
  db.exec("UPDATE payments SET pool = 'ironwood', note_key = replace(note_key, ':4:', ':ironwood:') WHERE pool = '4'");
  reader.received = async () => [output(a, { pool: 'ironwood' })];
  await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status, 'paid');
  assert.equal(cafe.listPayments().length, 1);
  assert.equal(cafe.report(period).reconciliation.rows[0].status, 'verified');
});
