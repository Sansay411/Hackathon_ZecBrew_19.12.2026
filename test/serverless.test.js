import test from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { openDb } from '../src/db.js';
import { runDemo } from '../tgcloud/lib/demo.js';
import { welcome } from '../tgcloud/lib/welcome.js';
import { cloudApi } from '../web/cloud.js';

const baseTime = Date.UTC(2026, 11, 19, 13);
function fixture() {
  const records = new Map();
  const kv = {
    async get(key) { return structuredClone(records.get(key) ?? null); },
    async compareAndSwap(key, expected, next, { ttl }) {
      assert.equal(ttl, 86_400);
      assert.ok(Buffer.byteLength(JSON.stringify(next)) < 65536);
      const current = records.get(key) ?? null;
      if (!isDeepStrictEqual(current, expected)) return { ok: false, value: structuredClone(current) };
      records.set(key, structuredClone(next));
      return { ok: true, value: structuredClone(next) };
    },
  };
  let n = 0;
  const user = { id: 123 };
  const get = (path, offset = 0, as = user) => runDemo(kv, as, { path, method: 'GET' }, baseTime + offset);
  const post = (path, body, offset = 0, requestId = 'request-' + (++n)) =>
    runDemo(kv, user, { method: 'POST', path, body, requestId }, baseTime + offset);
  const order = (id = 3, qty = 1) => post('/orders', { items: [{ id, qty }] });
  const pay = (o, kind, offset = 0) => post('/orders/' + o.id + '/simulate', { kind }, offset);
  return { kv, user, get, post, order, pay };
}

test('Telegram /start or /help opens only the demo in private chats', async () => {
  const sent = [];
  const api = {
    getChatMenuButton: async () => ({ type: 'default' }),
    getMe: async () => ({ id: 7111 }),
    sendAnimation: async (message) => sent.push({ kind: 'animation', ...message }),
    sendMessage: async (message) => sent.push({ kind: 'text', ...message }),
  };
  const chat = { type: 'private', id: 61 };
  await welcome(api, { chat: { type: 'group' }, text: '/start' });
  await welcome(api, { chat, text: '/start', from: { is_bot: true } });
  await welcome(api, { chat, text: '/startfake' });
  await welcome(api, { chat, text: 'hello' });
  await welcome(api, { chat, text: '/start@ZecBrewBot test' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 61);
  assert.equal(sent[0].kind, 'animation');
  assert.equal(sent[0].animation, 'https://app7111.tgcloud.ai/assets/zecbrew-start-v12.mp4');
  assert.match(sent[0].caption, /Кофейня ZecBrew/);
  assert.match(sent[0].caption, /Деньги не списываются/);
  assert.doesNotMatch(sent[0].caption, /демо/i);
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].text, 'Открыть кофейню');
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url, 'https://app7111.tgcloud.ai/');
  api.getChatMenuButton = async () => ({ web_app: { url: 'https://app5111.tgcloud.ai' } });
  await welcome(api, { chat, text: '/help' });
  assert.equal(sent[1].kind, 'text');
  assert.match(sent[1].text, /Деньги не списываются/);
  assert.doesNotMatch(sent[1].text, /демо/i);
  assert.equal(sent[1].reply_markup.inline_keyboard[0][0].web_app.url, 'https://app5111.tgcloud.ai/');
  api.getChatMenuButton = async () => ({ web_app: { url: 'https://app5111.tgcloud.ai.example.com/' } });
  await welcome(api, { chat, text: '/start' });
  assert.equal(sent[2].animation, 'https://app7111.tgcloud.ai/assets/zecbrew-start-v12.mp4');
});

test('Telegram /start keeps the launch button when animation or menu lookup fails', async () => {
  const sent = [];
  const chat = { type: 'private', id: 61 };
  const api = {
    getChatMenuButton: async () => { throw new Error('no menu'); },
    getMe: async () => ({ id: 7111 }),
    sendAnimation: async () => { throw Object.assign(new Error('bad media'), { code: 400 }); },
    sendMessage: async (message) => sent.push(message),
  };
  await welcome(api, { chat, text: '/START' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].animation, undefined);
  assert.match(sent[0].text, /Деньги не списываются/);
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].text, 'Открыть кофейню');
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].web_app.url, 'https://app7111.tgcloud.ai/');

  api.sendAnimation = async () => { throw Object.assign(new Error('rate limited'), { code: 429 }); };
  await assert.rejects(welcome(api, { chat, text: '/start' }), { code: 429 });
  assert.equal(sent.length, 1);
});

test('Telegram authenticated identity, demo role only, no access to Express staff or other users', async () => {
  const { kv, get, order } = fixture();
  await assert.rejects(get('/me', 0, null), { code: 'AUTH' });
  await assert.rejects(get('/me', 0, { id: 61, is_bot: true }), { code: 'AUTH' });
  const me = await runDemo(kv, { id: 12 }, { path: '/me', method: 'GET', user: { id: 111 }, role: 'owner' });
  assert.equal(me.role, 'demo');
  assert.equal(me.user.id, 12);
  assert.equal(me.cafe.provider, 'mock');
  for (const path of ['/staff', '/viewing-key', '/report', '/display', '/zcash/status', '/menu?all=1']) {
    await assert.rejects(get(path), { code: 'UNAVAILABLE' });
  }
  const row = await order();
  assert.deepEqual(await get('/orders', 1, { id: 12 }), []);
  await assert.rejects(get('/orders/' + row.id, 1, { id: 12 }), { code: 'NOT_FOUND' });
  assert.doesNotMatch(JSON.stringify(row), /zcash:|payment_uri|address|https?:\/\//i);
});

test('Telegram menu matches the default offline café, prices and quantities are validated server side', async () => {
  const { get, post } = fixture();
  const db = openDb(':memory:');
  try {
    const menu = db.prepare('SELECT id, name, category, price_fiat, active FROM menu_items ORDER BY id').all();
    assert.deepEqual(await get('/menu'), menu.map((line) => ({ ...line })));
  } finally { db.close(); }
  const valid = { id: 3, qty: 1, price_fiat: 1 };
  const row = await post('/orders', { items: [valid], rate: 0, total_fiat: 0 });
  assert.equal(row.total_fiat, 1400);
  assert.equal(row.amount_zec, '0.014');
  for (const items of [[], [null], [valid, valid], [{ id: 0, qty: 1 }], [{ id: 3, qty: 1.5 }], [{ id: 3, qty: 100 }]]) {
    await assert.rejects(post('/orders', { items }), { code: 'BAD_INPUT' });
  }
});

test('Telegram partial payment, top-up, simulated confirmations, filtered history and expiry', async () => {
  const { get, pay, order, post } = fixture();
  const o = await order();
  const half = await pay(o, 'under', 1);
  assert.equal(half.phase, 'underpaid');
  assert.equal(half.remaining_fiat, 700);
  assert.equal((await pay(o, 'full', 2)).phase, 'confirming');
  await assert.rejects(post('/orders/' + o.id + '/cancel', {}, 3), { code: 'CLOSED' });
  const paid = await get('/orders/' + o.id, 3002);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.received_zat, o.amount_zat);
  assert.equal(paid.payments.length, 2);
  assert.equal((await get('/orders?limit=100&status=paid', 3002)).length, 1);
  assert.equal((await get('/orders?limit=100&status=pending', 3002)).length, 0);
  assert.deepEqual(await get('/orders', 86_400_000), []);
});

test('Telegram overlapping submissions, retries and duplicate settlement are handled by KV CAS', async () => {
  const { get, post, pay } = fixture();
  const body = { items: [{ id: 3, qty: 1 }] };
  const create = () => post('/orders', body, 0, 'original-id');
  const [first, retry, other] = await Promise.all([create(), create(), post('/orders', body)]);
  assert.equal(first.id, retry.id);
  assert.notEqual(first.id, other.id);
  assert.equal((await get('/orders')).length, 2);
  await assert.rejects(post('/orders', { items: [{ id: 1, qty: 2 }] }, 0, 'original-id'), { code: 'BAD_INPUT' });
  await assert.rejects(pay(first, 'nomemo'), { code: 'AMBIGUOUS' });
  const results = await Promise.allSettled([pay(first, 'full'), pay(first, 'full')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await get('/orders/' + first.id, 5000)).payments.length, 1);
});

test('Telegram cancellation, amount-only, expiry, and bounded per-user storage', async () => {
  const { order, get, post, pay } = fixture();
  const first = await order(2);
  assert.equal((await pay(first, 'nomemo')).payments[0].match, 'amount');
  const second = await order(3);
  assert.equal((await post('/orders/' + second.id + '/cancel', {})).phase, 'cancelled');
  await assert.rejects(pay(second, 'full'), { code: 'CLOSED' });
  const third = await order(4);
  assert.equal((await get('/orders/' + third.id, 900000)).phase, 'expired');
  await assert.rejects(pay(third, 'full', 900000), { code: 'CLOSED' });
  for (let n = 0; n < 22; n++) await order();
  assert.equal((await get('/orders')).length, 24);
  await assert.rejects(order(), { code: 'LIMIT' });
});

test('Mini App bridge fails closed outside Telegram and invokes only the verified demo endpoint', async () => {
  await assert.rejects(cloudApi(undefined, '/me'), /Telegram/);
  const { kv, user } = fixture();
  const tg = { initData: 'not-a-real-user', Serverless: { call(name, input, done) {
    assert.equal(name, 'demo');
    assert.ok(!('user' in input) && !('initData' in input));
    runDemo(kv, user, input).then((result) => done(null, result),
      (error) => done({ type: 'ENDPOINT_ERROR', parameters: { code: error.code } }));
  } } };
  assert.equal((await cloudApi(tg, '/me')).role, 'demo');
  const item = await cloudApi(tg, '/orders', { method: 'POST', body: { items: [{ id: 3, qty: 2 }] } });
  assert.equal(item.total_fiat, 2800);
  await assert.rejects(cloudApi(tg, '/staff'), { code: 'REFUSED', message: /недоступна/ });
});

test('Mini App retries a transient launch read once, not an order poll or an expired session', async () => {
  let calls = 0;
  const reader = (send) => ({ initData: 'synthetic', Serverless: { call(_name, _input, done) {
    calls++;
    send(done);
  } } });
  const flaky = reader((done) => calls === 1 ? done({ status: 502 }) : done(null, { role: 'demo' }));
  assert.equal((await cloudApi(flaky, '/me')).role, 'demo');
  assert.equal(calls, 2);

  calls = 0;
  const unstable = reader((done) => done({ status: 0 }));
  await assert.rejects(cloudApi(unstable, '/menu'), { code: 'CONNECTION' });
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(cloudApi(unstable, '/orders/12'), { code: 'CONNECTION' });
  assert.equal(calls, 1);

  calls = 0;
  const expired = reader((done) => done({ type: 'UNAUTHORIZED', status: 401 }));
  await assert.rejects(cloudApi(expired, '/me'), { code: 'AUTH' });
  assert.equal(calls, 1);
});

test('Mini App does not create a second order when the connection fails after the server wrote the first', async () => {
  const { kv, user, get } = fixture();
  let writes = 0;
  const tg = { initData: 'synthetic', Serverless: { call(_name, input, done) {
    assert.equal(input.method, 'POST');
    writes++;
    runDemo(kv, user, input, baseTime).then(() => done({ status: 0 }), done);
  } } };
  await assert.rejects(cloudApi(tg, '/orders', { method: 'POST', body: { items: [{ id: 3, qty: 1 }] } }),
    { code: 'RESULT_UNKNOWN', message: /Проверь «Заказы»/ });
  assert.equal(writes, 1);
  assert.equal((await get('/orders')).length, 1);
});
