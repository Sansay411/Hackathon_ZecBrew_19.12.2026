// Права ролей на уровне HTTP API и защита от небезопасного DEV_AUTH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { bindAccessScope } from '../src/auth.js';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createApi } from '../src/api.js';
import { unsafeConfigError, listenHost } from '../src/config.js';

function makeApp({ devAuth = true } = {}) {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [1], devAuth, botToken: '',
    zcash: { address: 'utest1shop', ufvk: 'uviewtest1secret', minConf: 1, provider: 'mock', network: 'test' },
  };
  const db = openDb(':memory:');
  const cafe = new CafeService({ db, rates: { get: async () => ({ rate: 150_000, source: 'fixed' }) }, config });
  cafe.upsertStaff({ tg_id: 2, name: 'Бариста', role: 'barista' });
  cafe.upsertStaff({ tg_id: 3, name: 'Бухгалтер', role: 'accountant' });
  const watcher = { status: {}, provider: { pay() {} }, tick: async () => {} };
  const app = express().use('/api', createApi({ cafe, config, watcher, rates: { status: () => ({}) } }));
  return { app, cafe, db, watcher, config };
}

async function withServer(app, fn) {
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = (path, user, opts = {}) =>
    fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', ...(user ? { 'x-dev-user': String(user) } : {}), ...opts.headers } });
  try {
    await fn(call);
  } finally {
    srv.close();
  }
}

test('API: роли ограничивают доступ к ключу, отчётам и меню', async () => {
  const { app } = makeApp();
  await withServer(app, async (call) => {
    assert.equal((await call('/menu')).status, 401, 'без входа нельзя');
    assert.equal((await call('/menu', 9)).status, 403, 'гость без роли');
    assert.equal((await call('/viewing-key', 2)).status, 403, 'бариста не видит UFVK');
    assert.equal((await call('/report', 2)).status, 403, 'бариста не видит выручку');
    assert.equal((await call('/viewing-key', 3)).status, 200, 'бухгалтер видит UFVK');
    assert.equal((await call('/orders', 3, { method: 'POST', body: '{"items":[{"id":1,"qty":1}]}' })).status, 403, 'бухгалтер не выставляет счета');
    assert.equal((await call('/staff', 2)).status, 403, 'бариста не управляет командой');
    const created = await call('/orders', 2, { method: 'POST', body: '{"items":[{"id":1,"qty":1}]}' });
    assert.equal(created.status, 201);
  });
});

test('API: бариста не открывает заказы прошлых смен', async () => {
  const { app, cafe, db } = makeApp();
  const old = await cafe.createOrder({ items: [{ id: 1, qty: 1 }], baristaId: 2 });
  db.prepare('UPDATE orders SET created_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', old.id);
  await withServer(app, async (call) => {
    assert.equal((await call(`/orders/${old.id}`, 2)).status, 404);
    assert.equal((await call(`/orders/${old.id}/cancel`, 2, { method: 'POST' })).status, 404);
    assert.equal((await call(`/orders/${old.id}/simulate`, 2, { method: 'POST' })).status, 404);
    const show = { method: 'POST', body: JSON.stringify({ order_id: old.id }) };
    assert.equal((await call('/display/show', 2, show)).status, 404, 'бариста не выводит старый чек на экран гостя');
    assert.equal(cafe.getSetting('display_order'), null);
    assert.equal((await call('/display/show', 1, show)).status, 200, 'владелец может показать старый чек');
    assert.equal(cafe.getSetting('display_order'), String(old.id));
    assert.equal((await call(`/orders/${old.id}`, 1)).status, 200, 'владелец видит всё');
  });
});

test('DEV_AUTH: локальная роль не работает с выключенным демо или при пересылке запросов через прокси', async (t) => {
  for (const devAuth of [false, true]) {
    const { app, db } = makeApp({ devAuth });
    t.after(() => db.close());
    await withServer(app, async (call) => {
      assert.equal((await call('/me', 1)).status, devAuth ? 200 : 401);
      for (const headers of [
        { 'x-forwarded-for': '192.0.2.1' },
        { 'x-forwarded-host': 'example.test' },
        { forwarded: 'for=192.0.2.1' },
      ]) assert.equal((await call('/me', 1, { headers })).status, 401);
    });
  }
});

test('DEV_AUTH: нельзя включать вместе с ботом или публичным адресом', () => {
  const base = { devAuth: true, botToken: '', publicUrl: 'http://localhost:3000' };
  assert.equal(unsafeConfigError(base, {}), null);
  assert.ok(unsafeConfigError({ ...base, botToken: '123:abc' }, {}));
  assert.ok(unsafeConfigError({ ...base, publicUrl: 'https://abc.trycloudflare.com' }, {}));
  assert.ok(unsafeConfigError({ ...base, botToken: '123:abc' }, { DEV_AUTH_I_KNOW: '1' }));
  assert.equal(unsafeConfigError({ ...base, devAuth: false, botToken: '123:abc' }, {}), null);
});

test('devtool: локальный старт требует отдельной тестовой конфигурации, не подставляет mock', () => {
  const local = { devAuth: true, botToken: '', publicUrl: 'http://localhost:3000' };
  const z = { provider: 'devtool', network: 'test', minConf: 1, toleranceZat: 0,
    address: 'utest1' + 'x'.repeat(120), ufvk: 'uviewtest1' + 'x'.repeat(220), lightwalletd: 'testnet.zec.rocks:443' };
  const c = { ...local, zcash: z };
  assert.equal(unsafeConfigError(c, {}), null);
  assert.equal(listenHost(c), '127.0.0.1');
  for (const patch of [{ address: '' }, { address: 'utest1devplaceholder' }, { ufvk: '' },
    { network: 'main' }, { minConf: 0 }, { minConf: 1.5 }, { toleranceZat: -1 }, { provider: 'typo' }]) {
    assert.ok(unsafeConfigError({ ...c, zcash: { ...z, ...patch } }, {}));
  }
  assert.ok(unsafeConfigError({ ...local, publicUrl: 'https://coffee.example' }, { DEV_AUTH_I_KNOW: '1' }));
  assert.ok(unsafeConfigError({ ...local, devAuth: false, publicUrl: 'http://coffee.example' }, {}));
  assert.ok(unsafeConfigError({ ...local, ownerIds: [1.1] }, {}));
});

test('режим БД привязан к авторизации и сети, локальные роли не записываются в staff', async (t) => {
  const { app, cafe, db, config } = makeApp();
  t.after(() => db.close());
  bindAccessScope(cafe, config);
  bindAccessScope(cafe, config);
  assert.throws(() => bindAccessScope(cafe, { ...config, devAuth: false }), /DB_PATH/);
  assert.throws(() => bindAccessScope(cafe, { ...config, zcash: { ...config.zcash, provider: 'devtool' } }), /DB_PATH/);
  await withServer(app, async (call) => {
    for (const [id, role] of [[1001, 'owner'], [1002, 'barista'], [1003, 'accountant']]) {
      assert.equal((await (await call('/me', id)).json()).role, role);
      assert.equal(cafe.roleOf(id), null);
    }
    for (const headers of [{ 'x-forwarded-proto': 'https' }, { 'x-real-ip': '192.0.2.2' },
      { authorization: 'tma bad' }, { origin: 'https://foreign.example' }]) {
      assert.equal((await call('/me', 1001, { headers })).status, 401);
    }
    for (const id of ['+1', '1e0', '01']) assert.equal((await call('/me', id)).status, 401);
  });
});

test('БД предыдущей версии с локальными сотрудниками нельзя подключить к Telegram', (t) => {
  const { cafe, db, config } = makeApp({ devAuth: false });
  t.after(() => db.close());
  cafe.upsertStaff({ tg_id: 1001, name: 'Айгерим (владелец)', role: 'owner' });
  assert.throws(() => bindAccessScope(cafe, config), /DB_PATH/);
});
