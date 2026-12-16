import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { requireDevtool, runDevtool, verifyPaidOutput } from '../src/zcash/devtool.js';

test('testnet CLI cannot start with mock, mainnet, zero confirmations or a tolerance', () => {
  const valid = {
    provider: 'devtool', network: 'test', minConf: 1, toleranceZat: 0,
    lightwalletd: 'testnet.zec.rocks:443', ufvk: 'uviewtest1' + 'x'.repeat(189),
  };
  requireDevtool(valid, true);
  for (const invalid of [
    { provider: 'mock' }, { network: 'main' }, { minConf: 0 }, { minConf: NaN }, { toleranceZat: 1 },
    { ufvk: '' }, { ufvk: 'uview1' + 'x'.repeat(189) }, { lightwalletd: 'user:secret@host:443' },
  ]) assert.throws(() => requireDevtool({ ...valid, ...invalid }, true));
});

test('bad CLI args and devtool errors never echo sensitive argv', async () => {
  const sentinel = 'not-to-be-printed';
  const proc = spawnSync(process.execPath, ['scripts/zcash-check.mjs', '--testnet', '--tx', sentinel], {
    windowsHide: true, encoding: 'utf8',
  });
  assert.equal(proc.status, 1);
  assert.match(proc.stderr, /txid/);
  assert.ok(!proc.stderr.includes(sentinel));
  await assert.rejects(runDevtool('missing-zecbrew-command', ['wallet', '-w', '.', 'init-fvk', '--fvk', sentinel]),
    (err) => !String(err).includes(sentinel) && String(err).includes('DEVTOOL_BIN'));
});

test('--tx requires chain height, a wallet note and the exact paid café output', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zb-ledger-')), 'ledger.db');
  const db = new DatabaseSync(file);
  const note = { txid: 'unit-test-only', pool: 'orchard', index: 3, zat: 2500, height: 204, address: 'unit-order-A' };
  db.exec(`CREATE TABLE orders (id, address, status);
    CREATE TABLE payments (order_id, txid, pool, output_index, zat, height, confirmations);
    INSERT INTO orders VALUES (3,'unit-order-A','pending');`);
  db.prepare('INSERT INTO payments VALUES (3,?,?,?,?,?,1)').run(note.txid, note.pool, note.index, note.zat, note.height);
  const check = (n = note, remote = { height: note.height }) => verifyPaidOutput(file, note.txid, remote, [n], 204, 1);
  try {
    assert.throws(() => check(), /заказ/);
    db.exec("UPDATE orders SET status='paid'");
    check();
    for (const tampered of [{ address: 'unit-order-B' }, { height: 203 }, { txid: 'other' }, { index: 4 }, { pool: 'sapling' }, { zat: 2501 }]) {
      assert.throws(() => check({ ...note, ...tampered }));
    }
    assert.throws(() => check(note, null));
    assert.throws(() => check(note, { height: 0 }));
    db.exec('UPDATE payments SET confirmations=0');
    assert.throws(() => check());
  } finally { db.close(); }
});
