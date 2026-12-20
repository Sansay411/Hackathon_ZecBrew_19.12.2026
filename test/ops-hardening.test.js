import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, assertLedgerScope } from '../src/db.js';
import { listenHost, unsafeConfigError } from '../src/config.js';
import { botIntro, money } from '../src/bot.js';
import { helperEnv, tillEnv, telegramLedger, tunnelAddress, childResult, superviseSession } from '../scripts/telegram-runtime.mjs';
import { buildMiniApp } from '../scripts/tg-build.mjs';

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'zb-ops-fixture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('scope mismatch and unclaimed databases are rejected before schema and journal migration', t => {
  for (const seen of ['', 'local:test:devtool']) {
    const dir = temp(t), path = join(dir, 'fixture.db'), db = new DatabaseSync(path);
    db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); CREATE TABLE unrelated (id INTEGER)');
    if (seen) db.prepare('INSERT INTO settings VALUES (?,?)').run('access_scope', seen);
    db.close();
    const bytes = readFileSync(path);
    assert.throws(() => openDb(path, { scope: 'telegram:test:devtool' }), /scope/);
    assert.deepEqual(readFileSync(path), bytes);
    assert.deepEqual(readdirSync(dir), ['fixture.db']);
  }
});
test('a fresh database is claimed once before migration; correct scope can reopen', t => {
  const path = join(temp(t), 'fixture.db');
  const scope = 'telegram:test:devtool';
  const db = openDb(path, { scope }); db.close();
  const other = openDb(path, { scope });
  assert.equal(other.prepare("SELECT value FROM settings WHERE key='access_scope'").get().value, scope);
  assert.ok(other.prepare('PRAGMA table_info(payments)').all().some(x => x.name === 'confirmed_at'));
  assert.ok(other.prepare('PRAGMA table_info(checkout_requests)').all().some(x => x.name === 'key_hash'));
  other.close();
  assert.doesNotThrow(() => assertLedgerScope(path, scope));
  assert.throws(() => assertLedgerScope(path, 'local:test:devtool'), /scope/);
  const bytes = readFileSync(path);
  assert.throws(() => openDb(path, { scope: 'telegram:main:devtool' }), /scope/);
  assert.deepEqual(readFileSync(path), bytes);
  assert.deepEqual(readdirSync(join(path,'..')), ['fixture.db']);
});
test('a tunnel helper sees no application credentials; proof command and till use the same Telegram partition', () => {
  const env = { Path: 'bins', TEMP: 'tmp', BOT_TOKEN: 'fixture-bot', ZCASH_UFVK: 'fixture-key',
    ZECBREW_TGCLOUD_TOKEN: 'fixture-publisher', OTHER_PASSWORD: 'fixture-unknown', DB_PATH: 'local.db',
    SHOP_TIME_ZONE: 'Asia/Almaty', TELEGRAM_DB_PATH: 'telegram-fixture.db' };
  assert.deepEqual(helperEnv(env), { Path: 'bins', TEMP: 'tmp' });
  const child = tillEnv(env, 'https://till.example', '', 3001);
  assert.equal(child.DB_PATH, telegramLedger(env));
  assert.equal(telegramLedger({ DB_PATH: 'other.db' }), './data/telegram.db');
  assert.equal(child.BOT_TOKEN, env.BOT_TOKEN);
  assert.equal(child.LISTEN_HOST, '127.0.0.1'); assert.equal(child.DEV_AUTH,'0');
  assert.ok(!('ZECBREW_TGCLOUD_TOKEN' in child) && !('OTHER_PASSWORD' in child));
  assert.equal(listenHost({ publicUrl: 'https://till.example' }), '127.0.0.1');
  assert.equal(listenHost({ publicUrl: 'https://till.example', listenAddress: '0.0.0.0' }), '0.0.0.0');
  assert.equal(listenHost({ publicUrl: 'http://localhost:3001', listenAddress: '0.0.0.0' }), '127.0.0.1');
  assert.ok(unsafeConfigError({publicUrl:'https://till.example', shopTimeZone:'Not_A_Zone'}));
});
test('a tunnel exit both before and after the public URL stops the paired session', async () => {
  const child = new EventEmitter();
  child.stderr = new PassThrough();
  let done = childResult(child);
  const url = tunnelAddress(child, done);
  child.emit('error', new Error('fixture unavailable'));
  await assert.rejects(url, /exited/);
  const working = new EventEmitter();
  working.stderr = new PassThrough();
  done = childResult(working);
  let started, stopped;
  const isStarted = new Promise(resolve => { started = resolve; });
  const active = new Promise(resolve => { stopped = resolve; });
  let stops = 0;
  const session = superviseSession({
    run: async () => { await tunnelAddress(working, done); started(); await active; },
    tunnelExited: done, interrupted: new Promise(() => {}), stop() { stops++; stopped(); },
  });
  working.stderr.write('HTTPS: https://one-'); working.stderr.write('two.trycloudflare.com');
  await isStarted;
  working.emit('exit', 23, null);
  await assert.rejects(session, /restart npm run telegram/);
  assert.equal(stops, 1);
});
test('build-only refuses nonempty output and unsafe origins; valid build contains manifest, icons and team module', async t => {
  const dir = temp(t), safe = join(dir, 'generated');
  writeFileSync(join(dir, 'keep.txt'), 'keep');
  await assert.rejects(buildMiniApp('https://fixture.example',dir), /empty/);
  assert.equal(readFileSync(join(dir,'keep.txt'),'utf8'),'keep');
  await assert.rejects(buildMiniApp('http://fixture.example',safe), /HTTPS/);
  const result = await buildMiniApp('https://fixture.example',safe);
  assert.equal(result,safe);
  const manifest = JSON.parse(readFileSync(join(safe,'manifest.webmanifest')));
  for (const icon of manifest.icons) assert.ok(readFileSync(join(safe,icon.src)).length);
  assert.ok(readFileSync(join(safe,'ui/team.js')).length);
});
test('network-specific bot messages distinguish real mainnet funds and testnet; decimal fiat stays visible', () => {
  assert.match(botIntro('test'), /TAZ/);
  assert.match(botIntro('main'), /настоящие ZEC/);
  assert.doesNotMatch(botIntro('main'), /не списываются/);
  assert.match(money(1.49,'kzt'), /1,49/);
});
