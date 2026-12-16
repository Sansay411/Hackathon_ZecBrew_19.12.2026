// Экран гостя и самозаказ: доступ только по токену кафе, наружу уходят только публичные поля заказа.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createApi } from '../src/api.js';
import { createPublicApi } from '../src/display.js';
import { MockProvider, PaymentWatcher } from '../src/zcash/watcher.js';

function makeApp(db = openDb(':memory:')) {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [1], devAuth: true, botToken: '', publicUrl: 'http://localhost:1',
    zcash: { address: 'utest1shop', ufvk: 'uviewtest1secret', minConf: 1, provider: 'mock', network: 'test' },
  };
  const rates = { get: async () => ({ rate: 150_000, source: 'fixed' }), status: () => ({ rate: 150_000, fresh: true }) };
  const cafe = new CafeService({ db, rates, config });
  cafe.upsertStaff({ tg_id: 2, name: 'Бариста', role: 'barista' });
  // Реальный конвейер, но только в памяти: тест сам двигает «блоки», без сети и таймеров.
  const watcher = new PaymentWatcher({ orders: cafe, provider: new MockProvider(), log: { info() {}, error() {} } });
  const app = express();
  app.locals.watcher = watcher;
  app.use('/api/public', createPublicApi({ cafe, config, rates }));
  app.use('/api', createApi({ cafe, config, watcher, rates }));
  return { app, cafe, watcher, config };
}

async function withServer(app, fn) {
  const srv = app.listen(0, '127.0.0.1');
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
    return await fn(call);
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

test('чек с телефона: ключ переживает перезапуск, не подходит для чужого кафе или заказа кассы', async (t) => {
  const first = makeApp();
  const other = makeApp();
  t.after(() => { first.cafe.db.close(); other.cafe.db.close(); });
  const order = await withServer(first.app, async (call) => {
    const { data: { token } } = await call('/display', { user: 2 });
    const { data: { code, key } } = await call('/public/orders?t=' + token, {
      method: 'POST', body: { items: [{ id: 1, qty: 1 }] },
    });
    assert.ok(code && key);
    return { token, code, key };
  });
  const { code, key, token } = order;
  const url = '/public/orders/' + code;
  const query = '?t=' + token + '&k=' + key;
  const restarted = makeApp(first.cafe.db);
  await withServer(restarted.app, async (call) => {
    assert.equal((await call(url + query)).status, 200);
    first.cafe.db.prepare("UPDATE orders SET source='till' WHERE code=?").run(code);
    assert.equal((await call(url + query)).status, 404);
    assert.equal((await call(url + '/simulate' + query, { method: 'POST' })).status, 404);
    assert.equal(restarted.watcher.provider.notes.length, 0);
  });
  // В другом кафе совпали код заказа и QR столика: серверный секрет всё равно независим.
  other.cafe.setSetting('display_token', token);
  const fixture = await other.cafe.createOrder({ items: [{ id: 1, qty: 1 }], source: 'self' });
  other.cafe.db.prepare('UPDATE orders SET code = ? WHERE id = ?').run(code, fixture.id);
  await withServer(other.app, async (call) => {
    assert.equal((await call(url + query)).status, 404);
  });
});

test('касса → экран → недоплата → QR остатка → оплата → отчёт без повторного списания', async (t) => {
  const { app, cafe, watcher } = makeApp();
  t.after(() => cafe.db.close());
  await withServer(app, async (call) => {
    const post = (path, body) => call(path, { user: 2, method: 'POST', body });
    const { data: { token } } = await call('/display', { user: 2 });
    const display = async () => (await call('/public/display?t=' + token)).data.order;
    const { data: order } = await post('/orders', { items: [{ id: 1, qty: 2 }] });
    assert.equal(order.phase, 'awaiting');
    await post('/display/show', { order_id: order.id });
    assert.equal((await display()).code, order.code);
    const path = '/orders/' + order.id + '/simulate';
    const { data: partial } = await post(path, { kind: 'under' });
    assert.equal(partial.phase, 'underpaid');
    const remainder = await display();
    assert.equal(remainder.remaining_fiat, 900);
    assert.equal(new URL(remainder.payment_uri).searchParams.get('amount'), remainder.remaining_zec);
    assert.notEqual(remainder.qr, order.qr);
    assert.equal((await post(path, { kind: 'full' })).data.phase, 'confirming');
    assert.equal((await display()).phase, 'confirming');
    assert.ok([404, 409].includes((await post(path)).status));
    await watcher.tick();
    assert.equal((await display()).phase, 'paid');
    assert.ok([404, 409].includes((await post(path)).status));
    assert.equal(watcher.provider.notes.length, 2);
    const { data: report } = await call('/report?days=2', { user: 1 });
    assert.equal(report.summary.orders, 1);
    assert.equal(report.summary.fiat, 1800);
    assert.equal(report.summary.zat, order.amount_zat);
    assert.equal(report.attention.length, 0);
    await post('/display/show', { order_id: null });
    assert.equal(await display(), null);
  });
});

test('самозаказ: тестовая оплата один раз, при других провайдерах симуляция выключена', async (t) => {
  const { app, cafe, watcher, config } = makeApp();
  t.after(() => cafe.db.close());
  await withServer(app, async (call) => {
    const { data: { token } } = await call('/display', { user: 2 });
    const { data: bill } = await call('/public/orders?t=' + token, {
      method: 'POST', body: { items: [{ id: 1, qty: 1 }], tip_fiat: 90 },
    });
    const url = '/public/orders/' + bill.code;
    const query = '?t=' + token + '&k=' + bill.key;
    const pay = () => call(url + '/simulate' + query, { method: 'POST' });
    const id = cafe.getOrderByCode(bill.code).id;
    // Меняем только флаг, провайдер по-прежнему заглушка, RPC/кошелёк не подключаются.
    for (const provider of ['rpc', 'devtool']) {
      config.zcash.provider = provider;
      assert.equal((await pay()).status, 404);
      assert.equal((await call('/orders/' + id + '/simulate', { user: 2, method: 'POST' })).status, 404);
    }
    assert.equal(watcher.provider.notes.length, 0);
    config.zcash.provider = 'mock';
    assert.equal((await pay()).data.phase, 'confirming');
    assert.ok([404, 409].includes((await pay()).status));
    await watcher.tick();
    assert.ok([404, 409].includes((await pay()).status));
    assert.equal(watcher.provider.notes.length, 1);
    const { data: receipt } = await call(url + query);
    assert.equal(receipt.phase, 'paid');
    assert.equal(receipt.total_fiat, 990);
    for (const k of ['key', 'txid', 'payments', 'barista_id', 'chat_id']) assert.equal(receipt[k], undefined);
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
