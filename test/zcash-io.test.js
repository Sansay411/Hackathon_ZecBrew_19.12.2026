import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DevtoolProvider, readWalletNotes, txidHex } from '../src/zcash/devtool.js';
import { decodeFields, LightwalletdClient } from '../src/zcash/lightwalletd.js';

const ufvk = 'uviewtest1' + 'x'.repeat(189); // intentionally invalid checksum, used for SQL equality only

/** Кошелёк с той же формой представлений, что у zcash_client_sqlite (v_tx_outputs, v_transactions). */
function fakeWallet(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'data.sqlite'));
  db.exec(`
    CREATE TABLE accounts (id INTEGER, uuid BLOB, account_kind INTEGER, has_spend_key INTEGER, ufvk TEXT, birthday_height INTEGER);
    CREATE TABLE addresses (id INTEGER, account_id INTEGER, key_scope INTEGER, address TEXT);
    CREATE TABLE blocks (height INTEGER);
    INSERT INTO blocks VALUES (104);
    CREATE TABLE scan_queue (block_range_start INTEGER, block_range_end INTEGER, priority INTEGER);
    INSERT INTO scan_queue VALUES (1, 75, 0), (75, 105, 10), (105, 107, 50);
    CREATE TABLE transactions (mined_height INTEGER, raw BLOB);
    INSERT INTO transactions VALUES (100, NULL);
    CREATE TABLE v_transactions (account_uuid BLOB, txid BLOB, mined_height INTEGER, expired_unmined INTEGER);
    CREATE TABLE v_received_outputs (transaction_id INTEGER, pool INTEGER, output_index INTEGER, account_id INTEGER, address_id INTEGER);
    CREATE TABLE v_tx_outputs (transaction_id INTEGER PRIMARY KEY, txid BLOB, output_pool INTEGER, output_index INTEGER, from_account_uuid BLOB,
      to_account_uuid BLOB, to_address TEXT, value INTEGER, is_change INTEGER, memo BLOB);
  `);
  const memo = (t) => Buffer.concat([Buffer.from(t), Buffer.alloc(512 - Buffer.byteLength(t))]);
  const acct = Buffer.alloc(16, 1);
  db.prepare('INSERT INTO accounts VALUES (1, ?, 1, 0, ?, 75)').run(acct, ufvk);
  const tx = (b) => Buffer.alloc(32, b);
  const insT = db.prepare('INSERT INTO v_transactions VALUES (?, ?, ?, ?)');
  const insO = db.prepare('INSERT INTO v_tx_outputs VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  // 1) входящий orchard-платёж с memo, в блоке 100
  insT.run(acct, tx(1), 100, 0);
  insO.run(tx(1), 3, 0, null, acct, null, 1_000_000, 0, memo('ZecBrew ZB-ABCDEF'));
  // 2) входящий sapling без memo (0xF6), ещё в мемпуле
  insT.run(acct, tx(2), null, 0);
  insO.run(tx(2), 2, 1, null, acct, null, 500_000, 0, Buffer.concat([Buffer.from([0xf6]), Buffer.alloc(511)]));
  // 3) сдача от собственного перевода — не платёж
  insT.run(acct, tx(3), 101, 0);
  insO.run(tx(3), 3, 0, acct, acct, null, 42, 1, null);
  // 4) протухшая неподтверждённая транзакция
  insT.run(acct, tx(4), null, 1);
  insO.run(tx(4), 3, 0, null, acct, null, 9, 0, null);
  db.exec(`INSERT INTO addresses VALUES (1, 1, 0, 'utest1order'), (2, 2, 0, 'other-account');
    INSERT INTO v_received_outputs SELECT transaction_id, output_pool, output_index, 1, transaction_id FROM v_tx_outputs;`);
  db.close();
}

test('devtool: читаем входящие ноты из SQLite кошелька', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-wallet-'));
  fakeWallet(dir);
  const notes = readWalletNotes(path.join(dir, 'data.sqlite'), ufvk);
  assert.deepEqual(notes, [
    { txid: txidHex(Buffer.alloc(32, 1)), pool: 'orchard', index: 0, zat: 1_000_000, memo: 'ZecBrew ZB-ABCDEF', height: 100, address: 'utest1order' },
    { txid: txidHex(Buffer.alloc(32, 2)), pool: 'sapling', index: 1, zat: 500_000, memo: '', height: null, address: null },
  ]);
});

test('devtool: sync не чаще syncMs, подтверждения от вершины lightwalletd', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-wallet-'));
  fakeWallet(dir);
  const calls = [];
  const p = new DevtoolProvider({
    bin: 'zcash-devtool', walletDir: dir, server: 'testnet.zec.rocks:443', syncMs: 60_000,
    network: 'test', ufvk,
    lwd: { getLightdInfo: async () => ({ chainName: 'test', blockHeight: 105 }), getLatestBlock: async () => ({ height: 105 }) },
    runImpl: async (bin, args) => calls.push(args.join(' ')),
  });
  const [notes] = await Promise.all([p.received(), p.received()]);
  await p.received();
  assert.equal(calls.length, 2);
  assert.equal(calls[0], `wallet -w ${dir} sync -s testnet.zec.rocks:443`);
  assert.equal(calls[1], `wallet -w ${dir} enhance -s testnet.zec.rocks:443`);
  assert.equal(notes[0].confirmations, 5);
  assert.equal(notes[1].confirmations, 0);
});

test('devtool: чужой UFVK, второй аккаунт и доступ к трате блокируют чтение', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-wallet-'));
  fakeWallet(dir);
  const file = path.join(dir, 'data.sqlite');
  assert.throws(() => readWalletNotes(file, ufvk + 'other'));
  const db = new DatabaseSync(file);
  try {
    db.exec('UPDATE accounts SET has_spend_key = 1');
    assert.throws(() => readWalletNotes(file, ufvk));
    db.exec('UPDATE accounts SET has_spend_key = 0; INSERT INTO accounts SELECT * FROM accounts');
    assert.throws(() => readWalletNotes(file, ufvk));
  } finally { db.close(); }
});

test('devtool: нет ложного успеха после сбоя sync или при подмене сети', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-wallet-'));
  fakeWallet(dir);
  let runs = 0;
  const p = new DevtoolProvider({
    bin: 'zcash-devtool', walletDir: dir, server: 'testnet.zec.rocks:443', network: 'test', ufvk,
    lwd: { getLightdInfo: async () => ({ chainName: 'main', blockHeight: 105 }) },
    runImpl: async () => { runs++; throw new Error('sync failed'); },
  });
  await assert.rejects(p.received(), /ZCASH_NETWORK/);
  assert.equal(runs, 0);
  p.lwd.getLightdInfo = async () => ({ chainName: 'test', blockHeight: 105 });
  await assert.rejects(p.received(), /sync failed/);
  await assert.rejects(p.received(), /sync failed/);
  assert.equal(runs, 2);
});

test('devtool: понятная ошибка, если кошелёк не создан', async () => {
  const p = new DevtoolProvider({ bin: 'x', walletDir: path.join(os.tmpdir(), 'zb-none'), server: 's', lwd: {} });
  await assert.rejects(p.received(), /wallet:init/);
});

test('devtool checks that snapshots are recent before reading the ledger', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-wallet-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  fakeWallet(dir);
  let tip = 107;
  const provider = new DevtoolProvider({
    bin: 'zcash-devtool', walletDir: dir, server: 'testnet.zec.rocks:443',
    network: 'test', ufvk,
    lwd: { getLightdInfo: async () => ({ chainName: 'test', blockHeight: tip }),
      getLatestBlock: async () => ({ height: tip }) },
    runImpl: async () => {},
  });
  await assert.rejects(provider.received(), /синхронизируется/); // 3 blocks behind
  tip = 106;
  const [note] = await provider.received();
  assert.equal(note.confirmations, 5); // the local wallet only scanned through 104
  assert.equal(provider.observedTip, 106);
  tip = 103;
  await assert.rejects(provider.received(), /синхронизируется/); // reported chain regressed
  tip = 106;
  const db = new DatabaseSync(path.join(dir, 'data.sqlite'));
  try {
    // Even a near-tip height cannot cover a gap at an earlier priority range.
    db.exec(`DELETE FROM scan_queue;
      INSERT INTO scan_queue VALUES (60, 75, 20), (75, 90, 10), (90, 95, 20), (95, 105, 10), (105, 107, 50)`);
    await assert.rejects(provider.received(), /синхронизируется/);
    db.exec('UPDATE scan_queue SET priority = 10 WHERE block_range_start = 90');
    assert.equal((await provider.received())[0].confirmations, 5);
    db.exec('DELETE FROM blocks');
    await assert.rejects(provider.received(), /синхронизируется/); // no scanned block
  } finally { db.close(); }
});

test('protobuf: разбор LightdInfo-подобного сообщения', () => {
  // field 4 (string) "test", field 7 (varint) 4747433
  const msg = Buffer.from([0x22, 4, ...Buffer.from('test'), 0x38, 0xa9, 0xe1, 0xa1, 0x02]);
  const f = decodeFields(msg);
  assert.equal(f[4][0].toString(), 'test');
  assert.equal(Number(f[7][0]), 4747433);
});

test('lightwalletd testnet: живое подключение (LIVE=1)', { skip: process.env.LIVE !== '1' }, async () => {
  const c = new LightwalletdClient(process.env.LIGHTWALLETD || 'testnet.zec.rocks:443');
  const info = await c.getLightdInfo();
  assert.equal(info.chainName, 'test');
  const tip = await c.getLatestBlock();
  assert.ok(tip.height > 3_000_000);
  c.close();
});
