// Экран гостя и самозаказ: доступ только по токену кафе, наружу уходят только публичные поля заказа.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createApi } from '../src/api.js';
import { createPublicApi } from '../src/display.js';

function makeApp() {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [1], devAuth: true, botToken: '', publicUrl: 'http://localhost:1',
    zcash: { address: 'utest1shop', ufvk: 'uviewtest1secret', minConf: 1, provider: 'mock', network: 'test' },
  };
  const db = openDb(':memory:');
  const rates = { get: async () => ({ rate: 150_000, source: 'fixed' }), status: () => ({ rate: 150_000, fresh: true }) };
  const cafe = new CafeService({ db, rates, config });
  cafe.upsertStaff({ tg_id: 2, name: 'Бариста', role: 'barista' });
  const watcher = { status: {}, provider: { pay() {} }, tick: async () => {} };
  const app = express();
  app.locals.watcher = watcher;
  app.use('/api/public', createPublicApi({ cafe, config, rates }));
  app.use('/api', createApi({ cafe, config, watcher, rates }));
  return { app, cafe };
}

async function withServer(app, fn) {
  const srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path, { user, method = 'GET', body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(user ? { 'x-dev-user': String(user) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try {
    await fn(call);
  } finally {
    srv.close();
  }
}

test('экран гостя: без токена закрыт, с токеном показывает текущий счёт без служебных полей', async () => {
  const { app } = makeApp();
  await withServer(app, async (call) => {
    assert.equal((await call('/public/display')).status, 403);
    assert.equal((await call('/public/display?t=wrong')).status, 403);
    assert.equal((await call('/display')).status, 401, 'ссылку экрана выдаёт только сотрудник');

    const { data: link } = await call('/display', { user: 2 });
    assert.ok(link.token && link.display_url.includes(link.token) && link.order_qr.startsWith('data:image/png'));

    const idle = await call(`/public/display?t=${link.token}`);
    assert.equal(idle.status, 200);
    assert.equal(idle.data.order, null);
    assert.equal(idle.data.rate, 150_000);

    const { data: order } = await call('/orders', { user: 2, method: 'POST', body: { items: [{ id: 1, qty: 2 }] } });
    await call('/display/show', { user: 2, method: 'POST', body: { order_id: order.id } });
    const shown = (await call(`/public/display?t=${link.token}`)).data.order;
    assert.equal(shown.code, order.code);
    assert.ok(shown.qr && shown.payment_uri.startsWith('zcash:'));
    for (const k of ['id', 'barista_id', 'chat_id', 'message_id', 'address', 'payments']) assert.equal(shown[k], undefined, `поле ${k} не уходит наружу`);
  });
});

test('смена токена отключает старые ссылки', async () => {
  const { app } = makeApp();
  await withServer(app, async (call) => {
    const { data: old } = await call('/display', { user: 2 });
    assert.equal((await call('/display/rotate', { user: 2, method: 'POST' })).status, 403, 'менять может только владелец');
    const { data: next } = await call('/display/rotate', { user: 1, method: 'POST' });
    assert.notEqual(next.token, old.token);
    assert.equal((await call(`/public/display?t=${old.token}`)).status, 403);
    assert.equal((await call(`/public/display?t=${next.token}`)).status, 200);
  });
});

test('самозаказ: чаевые входят в сумму, заказ виден только с ключом, лимит на IP', async () => {
  const { app } = makeApp();
  await withServer(app, async (call) => {
    const { data: link } = await call('/display', { user: 2 });
    const t = link.token;
    assert.equal((await call(`/public/orders?t=${t}`, { method: 'POST', body: { items: [{ id: 1, qty: 1 }], tip_fiat: 99999 } })).status, 400, 'чаевые больше 50% нельзя');

    const res = await call(`/public/orders?t=${t}`, { method: 'POST', body: { items: [{ id: 1, qty: 2 }], tip_fiat: 180 } });
    assert.equal(res.status, 201);
    const o = res.data;
    assert.equal(o.source, 'self');
    assert.equal(o.tip_fiat, 180);
    assert.equal(o.total_fiat, 900 * 2 + 180);
    assert.ok(o.key);

    assert.equal((await call(`/public/orders/${o.code}?t=${t}`)).status, 404, 'без ключа чужой счёт не открыть');
    assert.equal((await call(`/public/orders/${o.code}?t=${t}&k=${o.key}`)).status, 200);

    // Бариста видит самозаказ в списке смены.
    const list = (await call('/orders', { user: 2 })).data;
    assert.ok(list.some((x) => x.code === o.code && x.source === 'self'));

    // 6 заказов за 10 минут с одного IP, дальше 429.
    let last;
    for (let i = 0; i < 6; i++) last = await call(`/public/orders?t=${t}`, { method: 'POST', body: { items: [{ id: 1, qty: 1 }] } });
    assert.equal(last.status, 429);
  });
});
