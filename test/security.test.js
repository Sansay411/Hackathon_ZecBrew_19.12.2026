// Права ролей на уровне HTTP API и защита от небезопасного DEV_AUTH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { bindAccessScope } from '../src/auth.js';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createApi, csvCell } from '../src/api.js';
import { createPublicApi } from '../src/display.js';
import { unsafeConfigError, listenHost } from '../src/config.js';

function makeApp({ devAuth = true } = {}) {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [1], publicUrl: 'http://localhost:3000', devAuth, botToken: '',
    zcash: { address: 'utest1shop', ufvk: 'uviewtest1secret', minConf: 1, provider: 'mock', network: 'test' },
  };
  const db = openDb(':memory:');
  const cafe = new CafeService({ db, rates: { get: async () => ({ rate: 150_000, source: 'fixed' }) }, config });
  cafe.upsertStaff({ tg_id: 2, name: 'Бариста', role: 'barista' });
  cafe.upsertStaff({ tg_id: 3, name: 'Бухгалтер', role: 'accountant' });
  const watcher = { status: {}, provider: { pay() {} }, tick: async () => {} };
  const app = express().use('/api/public', createPublicApi({ cafe, config })).use('/api', createApi({ cafe, config, watcher, rates: { status: () => ({}) } }));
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
    assert.equal((await call('/viewing-key', 3)).status, 200, 'бухгалтер видит статус настройки ключа');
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

const post = (body) => ({ method: 'POST', body: JSON.stringify(body) });

test('QR для меню не показывает текущий чужой счёт, смена ссылки отключает оба токена', async (t) => {
  const { app, cafe, db } = makeApp();
  t.after(() => db.close());
  await withServer(app, async (call) => {
    const link = await (await call('/display', 2)).json();
    const menuToken = new URL(link.order_url).searchParams.get('t');
    assert.ok(menuToken && menuToken !== link.token);
    const order = await cafe.createOrder({ items: [{ id: 1, qty: 1 }], baristaId: 2 });
    assert.equal((await call('/display/show', 2, post({ order_id: order.id }))).status, 200);
    const menuURL = '/public/display?t=' + menuToken;
    const menu = await call(menuURL);
    assert.match(menu.headers.get('cache-control'), /no-store/);
    const body = await menu.json();
    assert.ok(body.menu.length && !body.order);
    assert.equal((await (await call('/public/display?t=' + link.token)).json()).order.code, order.code);
    const receipt = await (await call('/public/orders?t=' + menuToken, null, post({ items: [{ id: 1, qty: 2 }] }))).json();
    const receiptURL = '/public/orders/' + receipt.code + '?k=' + receipt.key + '&t=' + menuToken;
    assert.equal((await call(receiptURL)).status, 200);
    const headers = { 'x-display-token': menuToken, 'x-order-key': receipt.key };
    assert.equal((await call('/public/orders/' + receipt.code, null, { headers })).status, 200);
    assert.equal((await call('/public/orders/' + receipt.code, null, { headers: { 'x-display-token': menuToken } })).status, 404);
    assert.equal((await call('/display/rotate', 1, post({}))).status, 200);
    for (const url of [menuURL, '/public/display?t=' + link.token]) assert.equal((await call(url)).status, 403);
    assert.equal((await call('/public/orders?t=' + menuToken, null, post({ items: [{ id: 1, qty: 1 }] }))).status, 403);
    assert.equal((await call(receiptURL)).status, 200, 'a private receipt survives shop-link rotation');
    assert.equal((await call('/public/orders/' + receipt.code, null, { headers: { 'x-order-key': receipt.key } })).status, 200);
    assert.equal((await call('/public/orders/' + receipt.code)).status, 404);
  });
});

test('только явный null сбрасывает экран, некорректный заказ не создаётся', async (t) => {
  const { app, cafe, db } = makeApp();
  t.after(() => db.close());
  await withServer(app, async (call) => {
    const { token } = await (await call('/display', 2)).json();
    const item = { id: 1, qty: 1 };
    for (const items of [[null], [item, item], [{ id: 1, qty: 1.5 }], [{ id: [1], qty: 2 }]]) {
      for (const url of ['/public/orders?t=' + token, '/orders']) assert.equal((await call(url, 2, post({ items }))).status, 400);
    }
    assert.equal((await call('/public/orders?t=' + token, null, post({ items: [item], tip_fiat: 0.1 }))).status, 400);
    assert.deepEqual(cafe.listOrders(), []);
    cafe.setSetting('display_order', '7');
    for (const body of [{}, { order_id: false }, { order_id: 'invalid' }]) {
      assert.equal((await call('/display/show', 2, post(body))).status, 400);
      assert.equal(cafe.getSetting('display_order'), '7');
    }
    assert.equal((await call('/display/show', 2, post({ order_id: null }))).status, 200);
  });
});

test('HTTP ошибки и ответы не содержат исходный JSON, диагностику драйвера или секреты', async (t) => {
  const { app, cafe, db, watcher, config } = makeApp();
  t.after(() => db.close());
  watcher.status = { lastError: 'internal detail', notes: 42, lastSyncAt: null, dump: 'internal detail' };
  await withServer(app, async (call) => {
    for (const user of [1, 2, 3]) {
      const status = await call('/zcash/status', user);
      assert.match(status.headers.get('cache-control'), /no-store/);
      assert.doesNotMatch(await status.text(), /internal detail/);
    }
    const guest = await (await call('/me', 9)).json();
    assert.equal(guest.role, null);
    assert.equal(guest.cafe.address, undefined);
    for (const path of ['/orders', '/public/orders']) {
      const response = await call(path, 2, { method: 'POST', body: '{"internal detail"' });
      assert.equal(response.status, 400);
      assert.doesNotMatch(await response.text(), /internal detail/);
    }
    config.zcash.provider = 'devtool';
    const keyResponse = await call('/viewing-key', 3);
    const data = await keyResponse.json();
    assert.equal(data.configured, true);
    assert.equal(data.ufvk, null);
    assert.equal(data.qr, null);
    assert.equal((await call('/viewing-key', 1, { method: 'PUT', body: '{"ufvk":""}' })).status, 403);
    cafe.listMenu = () => { throw new Error('internal detail'); };
    const error = await call('/menu', 1);
    assert.equal(error.status, 500);
    assert.doesNotMatch(await error.text(), /internal detail/);
  });
});

test('управление командой: защищённые роли, строгий Telegram ID и корректные данные формы', async (t) => {
  const { app, cafe, db } = makeApp();
  t.after(() => db.close());
  cafe.upsertStaff({ tg_id: 4, name: 'Управляющий', role: 'owner' });
  await withServer(app, async (call) => {
    for (const id of ['2e0', true, null, [2], 2.5, Number.MAX_SAFE_INTEGER + 1]) {
      assert.equal((await call('/staff', 1, post({ tg_id: id, role: 'owner' }))).status, 400);
    }
    for (const id of [1, 4, 1002]) {
      assert.equal((await call('/staff', 4, post({ tg_id: id, role: 'accountant' }))).status, 403);
      assert.equal((await call('/staff/' + id, 4, { method: 'DELETE' })).status, 403);
    }
    assert.equal((await call('/staff', 3, post({ tg_id: 9, role: 'owner' }))).status, 403);
    assert.equal((await call('/staff', 1, post({ tg_id: '123456789012', name: 'Смена', role: 'barista' }))).status, 200);
    assert.equal(cafe.roleOf(123456789012), 'barista');
    assert.equal((await call('/staff/123456789012', 1, { method: 'DELETE' })).status, 200);
    assert.equal(cafe.roleOf(123456789012), null);
  });
});

test('API: ограничения полей и запросов не допускают преобразования неполных значений', async (t) => {
  const { app, db } = makeApp();
  t.after(() => db.close());
  await withServer(app, async (call) => {
    for (const url of ['/menu/1', '/menu/abc']) {
      const bad = { method: 'PUT', body: JSON.stringify({ active: 'false' }) };
      assert.equal((await call(url, 1, bad)).status, 400);
    }
    for (const path of ['/orders/-1', '/orders?limit=-1', '/orders?limit=1&limit=2', '/orders?status=bad',
      '/payments?limit=-99', '/payments?unmatched=yes', '/report?days=367', '/report.csv?days=1.5']) {
      assert.equal((await call(path, 1)).status, 400, path);
    }
    for (const item of [{ name: ' ', price_fiat: 1 }, { name: {}, price_fiat: 1 }, { name: 'Кофе', price_fiat: [5] },
      { name: 'Кофе', price_fiat: 'NaN' }, { name: 'Кофе', price_fiat: '1e100' }]) {
      assert.equal((await call('/menu', 1, post(item))).status, 400);
    }
    const form = post({ name: ' Чай ', category: 'Напитки', emoji: '🍵', price_fiat: '900' });
    const tea = await (await call('/menu', 1, form)).json();
    assert.equal(tea.name, 'Чай');
    assert.equal(tea.price_fiat, 900);
    assert.equal((await call('/menu/' + tea.id, 1, { method: 'PUT', body: '{"active":false}' })).status, 200);
  });
});

test('бариста не получает личные Telegram ID и содержимое входящего memo', async (t) => {
  const { app, cafe, db } = makeApp();
  t.after(() => db.close());
  const order = await cafe.createOrder({ items: [{ id: 1, qty: 1 }], baristaId: 2, chatId: 777 });
  cafe.setOrderMessage(order.id, 777, 888);
  const payment = { txid: 'ab'.repeat(32), index: 0, pool: 'orchard', memo: order.memo, zat: order.amount_zat, confirmations: 1 };
  await withServer(app, async (call) => {
    const awaiting = await (await call('/orders/' + order.id, 2)).json();
    assert.equal(awaiting.payment_uri, order.payment_uri);
    assert.ok(awaiting.qr, 'a payable invoice has a QR');
    cafe.ingestPayments([payment]);
    const current = await (await call('/orders/' + order.id, 2)).json();
    const [list] = await (await call('/orders', 2)).json();
    const [report] = (await (await call('/report', 3)).json()).payments;
    for (const o of [current, list, report]) {
      for (const field of ['chat_id', 'message_id', 'barista_id']) assert.ok(!(field in o));
    }
    assert.equal(current.payments[0].memo, undefined);
    assert.equal(current.payments[0].txid, payment.txid);
    assert.equal(current.memo, order.memo);
    assert.equal(current.status, 'paid');
    assert.equal(current.payment_uri, null, 'never offer another payment after settlement');
    assert.equal(current.qr, null);
    assert.equal((await call('/payments', 2)).status, 403);
    assert.equal((await (await call('/payments', 3)).json())[0].memo, order.memo);
  });
});

test('CSV: текстовые поля безопасны для таблиц и не разбивают строки', () => {
  assert.equal(csvCell('A;B'), '"A;B"');
  assert.equal(csvCell('A"B'), '"A""B"');
  assert.equal(csvCell('A\nB'), '"A\nB"');
  assert.equal(csvCell('=1'), "'=1");
  assert.equal(csvCell('  +1'), "'  +1");
  assert.equal(csvCell(-12.4), '-12.4');
});

test('proof.json доступен только бухгалтеру/владельцу и не содержит memo, адреса или ключи', async (t) => {
  const { app, cafe, db } = makeApp();
  t.after(() => db.close());
  const order = await cafe.createOrder({ items: [{ id: 1, qty: 1 }], baristaId: 2, chatId: 777 });
  const other = await cafe.createOrder({ items: [{ id: 2, qty: 1 }], baristaId: 2 });
  cafe.ingestPayments([
    { txid: 'cd'.repeat(32), index: 1, pool: 'orchard', memo: order.memo, zat: order.amount_zat, confirmations: 2, height: 12345 },
    { txid: 'dd'.repeat(32), index: 1, pool: 'orchard', memo: other.memo, zat: other.amount_zat, confirmations: 2, height: 12345 },
  ]);
  await withServer(app, async (call) => {
    assert.equal((await call('/report/proof.json', 2)).status, 403);
    assert.deepEqual((await (await call('/report/proof.json', 3)).json()).rows, []);
    const chosen = '/report/proof.json?order_id=' + order.id;
    assert.equal((await call(chosen, 2)).status, 403);
    const res = await call(chosen, 3);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.schema, 'zecbrew-reconciliation-proof-v2');
    assert.equal(body.rows.length, 1);
    assert.equal(body.rows[0].txid, 'cd'.repeat(32));
    assert.equal(body.rows[0].pool, 'orchard');
    assert.equal(body.rows[0].height, 12345);
    assert.equal(body.rows[0].confirmations, 2);
    const raw = JSON.stringify(body);
    assert.ok(!('memo' in body.rows[0]) && !('address' in body.rows[0]));
    assert.ok(!raw.includes(order.memo) && !raw.includes(other.memo) && !raw.includes('dd'.repeat(32)) && !raw.includes('uview') && !raw.includes(order.address));
  });
});
