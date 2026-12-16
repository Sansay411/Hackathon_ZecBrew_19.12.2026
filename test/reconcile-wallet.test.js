import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DevtoolAllocator, withWalletLock } from '../src/zcash/diversified.js';

function wallet(t) {
  const walletDir = mkdtempSync(join(tmpdir(), 'zb-fixture-'));
  const opts = { walletDir, devtoolBin: 'devtool', network: 'test', ufvk: 'uviewtest1fixture' };
  const db = new DatabaseSync(join(walletDir, 'data.sqlite'));
  t.after(() => { db.close(); rmSync(walletDir, { recursive: true, force: true }); });
  db.exec('CREATE TABLE accounts (id INTEGER, account_kind INTEGER, has_spend_key INTEGER, ufvk TEXT);' +
          'CREATE TABLE addresses (id INTEGER PRIMARY KEY, account_id INTEGER, address TEXT, key_scope INTEGER,' +
          ' receiver_flags INTEGER, diversifier_index_be BLOB, exposed_at_height INTEGER);');
  db.prepare('INSERT INTO accounts VALUES (1, 1, 0, ?)').run(opts.ufvk);
  const issue = (name, flags = 8) => {
    db.prepare('INSERT INTO addresses VALUES (NULL, 1, ?, 0, ?, zeroblob(11), 102)').run(name, flags);
    return { stdout: 'Account AccountUuid(…)\r\n     Address: ' + name + '\r\n' };
  };
  return { opts, db, issue };
}

test('wallet: sync и два generate-address сериализуются; в CLI нет UFVK', async (t) => {
  const { opts, issue } = wallet(t);
  const steps = [];
  let i = 0;
  const cli = async (bin, args) => {
    assert.equal(bin, opts.devtoolBin);
    assert.deepEqual(args, ['wallet', '-w', opts.walletDir, 'generate-address', '-p', 'orchard']);
    const name = 'utest1fixture' + (++i);
    steps.push('begin' + i);
    await new Promise((resolve) => setImmediate(resolve));
    steps.push('end' + i);
    return issue(name);
  };
  const failed = withWalletLock(opts.walletDir, async () => { steps.push('sync'); throw new Error('offline'); });
  const a = new DevtoolAllocator(opts, cli);
  const b = new DevtoolAllocator(opts, cli);
  const result = await Promise.all([assert.rejects(failed, /offline/), a.next(), b.next()]);
  assert.deepEqual(steps, ['sync', 'begin1', 'end1', 'begin2', 'end2']);
  assert.deepEqual(result.slice(1), ['utest1fixture1', 'utest1fixture2']);
});

test('wallet: чужой UFVK, spend key, лишний аккаунт, несовместимая сеть исключают выпуск', async (t) => {
  const { opts, db } = wallet(t);
  let calls = 0;
  const api = (cfg) => new DevtoolAllocator(cfg, () => { calls++; });
  await assert.rejects(api({ ...opts, network: 'main' }).next(), { status: 503 });
  await assert.rejects(api({ ...opts, ufvk: opts.ufvk + 'other' }).next(), { status: 503 });
  db.exec('UPDATE accounts SET has_spend_key=1');
  await assert.rejects(api(opts).next(), { status: 503 });
  db.exec('UPDATE accounts SET has_spend_key=0; INSERT INTO accounts SELECT * FROM accounts');
  await assert.rejects(api(opts).next(), { status: 503 });
  assert.equal(calls, 0);
});

test('wallet: не доверять одному stdout, повторно выданному адресу или чужому пулу; не светить stderr', async (t) => {
  const { opts, issue } = wallet(t);
  const old = issue('utest1old');
  for (const cli of [
    () => old,
    () => ({ stdout: 'Address: utest1unrecorded' }),
    () => issue('utest1sapling', 4),
    () => issue('u1wrongnetwork'),
    () => { throw new Error('CLI error: ' + opts.ufvk); },
  ]) {
    await assert.rejects(new DevtoolAllocator(opts, cli).next(),
      (e) => e.status === 503 && !e.message.includes(opts.ufvk) && !e.message.includes(opts.walletDir));
  }
});
