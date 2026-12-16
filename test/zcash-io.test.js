import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DevtoolProvider, readWalletNotes, txidHex } from '../src/zcash/devtool.js';
import { decodeFields, LightwalletdClient } from '../src/zcash/lightwalletd.js';

/** Кошелёк с той же формой представлений, что у zcash_client_sqlite (v_tx_outputs, v_transactions). */
function fakeWallet(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'data.sqlite'));
  db.exec(`
    CREATE TABLE v_transactions (account_uuid BLOB, txid BLOB, mined_height INTEGER, expired_unmined INTEGER);
    CREATE TABLE v_tx_outputs (txid BLOB, output_pool INTEGER, output_index INTEGER, from_account_uuid BLOB,
      to_account_uuid BLOB, to_address TEXT, value INTEGER, is_change INTEGER, memo BLOB);
  `);
  const memo = (t) => Buffer.concat([Buffer.from(t), Buffer.alloc(512 - Buffer.byteLength(t))]);
  const acct = Buffer.alloc(16, 1);
  const tx = (b) => Buffer.alloc(32, b);
  const insT = db.prepare('INSERT INTO v_transactions VALUES (?, ?, ?, ?)');
  const insO = db.prepare('INSERT INTO v_tx_outputs VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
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
  db.close();
}

test('devtool: читаем входящие ноты из SQLite кошелька', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-wallet-'));
  fakeWallet(dir);
  const notes = readWalletNotes(path.join(dir, 'data.sqlite'));
  assert.deepEqual(notes, [
    { txid: txidHex(Buffer.alloc(32, 1)), pool: 'orchard', index: 0, zat: 1_000_000, memo: 'ZecBrew ZB-ABCDEF', height: 100 },
    { txid: txidHex(Buffer.alloc(32, 2)), pool: 'sapling', index: 1, zat: 500_000, memo: '', height: null },
  ]);
});

test('devtool: sync не чаще syncMs, подтверждения от вершины lightwalletd', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zb-wallet-'));
  fakeWallet(dir);
  const calls = [];
  const p = new DevtoolProvider({
    bin: 'zcash-devtool', walletDir: dir, server: 'testnet.zec.rocks:443', syncMs: 60_000,
    lwd: { getLatestBlock: async () => ({ height: 104 }) },
    runImpl: async (bin, args) => calls.push(args.join(' ')),
  });
  const notes = await p.received();
  await p.received();
  assert.equal(calls.length, 1);
  assert.equal(calls[0], `wallet -w ${dir} sync -s testnet.zec.rocks:443`);
  assert.equal(notes[0].confirmations, 5);
  assert.equal(notes[1].confirmations, 0);
});

test('devtool: понятная ошибка, если кошелёк не создан', async () => {
  const p = new DevtoolProvider({ bin: 'x', walletDir: path.join(os.tmpdir(), 'zb-none'), server: 's', lwd: {} });
  await assert.rejects(p.received(), /wallet:init/);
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
