import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { MempoolWatch, parseSighting } from '../src/zcash/mempool.js';
import { PaymentWatcher } from '../src/zcash/watcher.js';

const txid = 'a'.repeat(64);
const address = 'utest1fixture1';
const sighting = { txid, pool: 'ironwood', index: 0, zat: 1, address, memo: 'f6' };

test('a sighting is a zero-confirmation note; junk is ignored', () => {
  assert.deepEqual(parseSighting(JSON.stringify(sighting)),
    { txid, pool: 'ironwood', index: 0, zat: 1, address, memo: '', height: null, confirmations: 0 });
  for (const bad of ['', '{}', 'log line', JSON.stringify({ ...sighting, zat: 0 }), JSON.stringify({ ...sighting, pool: 'sapling' }),
    JSON.stringify({ ...sighting, txid: 'zz' })]) assert.equal(parseSighting(bad), null);
});

test('the tool output is reported once, expires, and yields to the wallet', async () => {
  let time = 0;
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill() {} });
  const reported = [];
  const watch = new MempoolWatch({ bin: 'x', args: [], env: {}, spawnImpl: () => child, onPayment: (n) => reported.push(n), ttlMs: 100, now: () => time });
  watch.start();
  child.stdout.write('{}\n' + JSON.stringify(sighting) + '\n' + JSON.stringify(sighting) + '\n');
  await new Promise((r) => setImmediate(r));
  assert.equal(reported.length, 1);
  assert.equal(watch.pending([]).length, 1);
  assert.equal(watch.pending([{ txid, pool: 'ironwood', index: 0 }]).length, 0);
  time = 101;
  assert.equal(watch.pending([]).length, 0);
  watch.stop();
});

test('a mempool payment shows at once and counts only after a block', async (t) => {
  const db = openDb();
  t.after(() => db.close());
  const config = { cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [], zcash: { network: 'test', provider: 'devtool', ufvk: 'uviewtest1fixture', minConf: 1 } };
  const cafe = new CafeService({ db, config, rates: { get: async () => ({ rate: 100_000, source: 'fixed' }) }, allocator: { async next() { return address; } }, paymentReady: () => watcher.readyForPayment() });
  let walletNotes = [];
  let sightings = [];
  const provider = {
    name: 'devtool', lastSync: Date.now(),
    received: async () => walletNotes,
    current: () => [...walletNotes, ...sightings],
  };
  const watcher = new PaymentWatcher({ orders: cafe, provider, minConf: 1, log: { info() {}, error() {} } });
  await watcher.tick();
  const order = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  assert.equal(order.memo, order.code);

  sightings = [{ ...parseSighting(JSON.stringify(sighting)), zat: order.amount_zat }];
  watcher.flash();
  assert.equal(cafe.getOrder(order.id).phase, 'confirming');
  assert.equal(cafe.getOrder(order.id).status, 'pending');

  walletNotes = [{ txid, pool: 'ironwood', index: 0, zat: order.amount_zat, address, memo: order.code, height: 100, confirmations: 1 }];
  sightings = [];
  await watcher.tick();
  assert.equal(cafe.getOrder(order.id).status, 'paid');
});
