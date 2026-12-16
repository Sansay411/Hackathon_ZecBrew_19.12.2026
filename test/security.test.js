// Права ролей на уровне HTTP API и защита от небезопасного DEV_AUTH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createApi } from '../src/api.js';
import { unsafeConfigError } from '../src/config.js';

function makeApp() {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [1], devAuth: true, botToken: '',
    zcash: { address: 'utest1shop', ufvk: 'uviewtest1secret', minConf: 1, provider: 'mock', network: 'test' },
  };
  const db = openDb(':memory:');
  const cafe = new CafeService({ db, rates: { get: async () => ({ rate: 150_000, source: 'fixed' }) }, config });
  cafe.upsertStaff({ tg_id: 2, name: 'Бариста', role: 'barista' });
  cafe.upsertStaff({ tg_id: 3, name: 'Бухгалтер', role: 'accountant' });
  const watcher = { status: {}, provider: { pay() {} }, tick: async () => {} };
  const app = express().use('/api', createApi({ cafe, config, watcher, rates: { status: () => ({}) } }));
  return { app, cafe, db };
}

async function withServer(app, fn) {
  const srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = (path, user, opts = {}) =>
    fetch(base + path, { ...opts, headers: { 'content-type': 'application/json', ...(user ? { 'x-dev-user': String(user) } : {}) } });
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
    assert.equal((await call(`/orders/${old.id}`, 1)).status, 200, 'владелец видит всё');
  });
});

test('DEV_AUTH: нельзя включать вместе с ботом или публичным адресом', () => {
  const base = { devAuth: true, botToken: '', publicUrl: 'http://localhost:3000' };
  assert.equal(unsafeConfigError(base, {}), null);
  assert.ok(unsafeConfigError({ ...base, botToken: '123:abc' }, {}));
  assert.ok(unsafeConfigError({ ...base, publicUrl: 'https://abc.trycloudflare.com' }, {}));
  assert.equal(unsafeConfigError({ ...base, botToken: '123:abc' }, { DEV_AUTH_I_KNOW: '1' }), null);
  assert.equal(unsafeConfigError({ ...base, devAuth: false, botToken: '123:abc' }, {}), null);
});
