import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Bot } from 'grammy';
import { createApi } from '../src/api.js';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createBot } from '../src/bot.js';
import { MockProvider, PaymentWatcher } from '../src/zcash/watcher.js';
import * as screens from '../src/display.js';

// Exercise real grammY middleware with a recording transport: no bot token, polling or Telegram API.
function fixture(t, options = {}, { allocator, provider, gatePayment = false } = {}) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const config = {
    publicUrl: 'https://cafe.example', ownerIds: [101], cafeName: 'A & <B>', fiat: 'kzt', orderTtlMin: 15,
    zcash: { provider: 'mock', network: 'test', minConf: 1, address: 'utest1fixture' },
    ...options,
  };
  const rates = { get: async () => ({ rate: 100000, source: 'fixed' }), status: () => ({ rate: 100000, fresh: true }) };
  const cafe = new CafeService({ db, config, rates, allocator,
    paymentReady: gatePayment ? () => watcher.readyForPayment() : undefined });
  const watcher = new PaymentWatcher({ orders: cafe, provider: provider ?? new MockProvider(), log: { info() {}, error() {} } });
  cafe.upsertStaff({ tg_id: 102, name: 'Tea & <Co>', role: 'barista' });
  cafe.upsertStaff({ tg_id: 103, name: 'Books', role: 'accountant' });
  const botInfo = { id: 1, username: 'FixtureBot', first_name: 'Fixture', is_bot: true };
  const bot = new Bot(randomUUID(), { botInfo, client: { apiRoot: 'http://127.0.0.1:1' } });
  const calls = [];
  const pending = new Map();
  const nextCall = method => new Promise(resolve => pending.set(method, resolve));
  let seq = 0;
  bot.api.config.use(async (_next, method, data) => {
    const message_id = ++seq;
    calls.push({ method, data, message_id });
    pending.get(method)?.(data);
    pending.delete(method);
    return { ok: true, result: { message_id } };
  });
  const guestId = randomUUID();
  createBot({ cafe, config, watcher, bot, guestToken: screens.selfServiceToken ?? (() => guestId) });
  const last = method => calls.findLast(c => c.method === method);
  function update(id, text, messageId, type = 'private') {
    const from = { id, is_bot: false, first_name: 'Test' };
    const message = { message_id: messageId ?? ++seq, chat: { id, type }, from, text,
      entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] };
    return bot.handleUpdate({ update_id: ++seq, ...(messageId
      ? { callback_query: { id: String(seq), data: text, from, message: { ...message, from: botInfo } } }
      : { message }) });
  }
  return { cafe, calls, last, update, nextCall, config, rates, watcher };
}

test('grammY guards private staff commands and does not send viewing keys or unmatched memos to chats', async t => {
  const { cafe, calls, last, update } = fixture(t);
  cafe.viewingKey = () => assert.fail('chat must not access UFVK');
  await update(101, '/start', null, 'group');
  assert.equal(last('sendMessage'), undefined);
  await update(101, '/start');
  assert.match(last('sendAnimation').data.caption, /Кофейня ZecBrew/);
  assert.equal(last('sendAnimation').data.reply_markup.inline_keyboard[0][0].web_app.url, 'https://cafe.example/app');
  await update(101, '/help');
  assert.match(last('sendMessage').data.text, /A &amp; &lt;B&gt;/);
  await update(101, '/staff');
  assert.match(last('sendMessage').data.text, /Tea &amp; &lt;Co&gt;/);
  await update(102, '/key');
  assert.match(last('sendMessage').data.text, /Недостаточно прав/);
  await update(103, '/key');
  assert.match(last('sendMessage').data.text, /остаётся на сервере/);
  await update(103, '/new');
  assert.match(last('sendMessage').data.text, /Недостаточно прав/);
  cafe.emit('unmatched', { memo: 'private-note', txid: 'private-tx' });
  await new Promise(resolve => setImmediate(resolve));
  assert.doesNotMatch(JSON.stringify(calls.map(c => ({ ...c.data, animation: undefined }))), /private-note|private-tx/);
  assert.doesNotMatch(readFileSync(new URL('../web/ui/app.js', import.meta.url), 'utf8'), /viewing-key|ufvk/i);
});

test('grammY guest /start and staff /screen point to self-order, never the display secret', async t => {
  const { cafe, last, update } = fixture(t, { zcash: { network: 'test', provider: 'devtool' } });
  await update(104, '/start');
  const welcome = last('sendAnimation').data;
  const guest = new URL(welcome.reply_markup.inline_keyboard[0][0].web_app.url);
  await update(104, '/help');
  const message = last('sendMessage').data;
  assert.match(message.text, /Testnet.*TAZ/);
  assert.equal(guest.origin + guest.pathname, 'https://cafe.example/customer');
  assert.equal(guest.searchParams.get('mode'), 'order');
  assert.ok(guest.searchParams.get('t'));
  assert.equal(last('setChatMenuButton').data.menu_button.web_app.url, guest.href);
  assert.equal(message.reply_markup.inline_keyboard[1][0].url, guest.href);
  await update(104, '/screen');
  assert.equal(last('sendPhoto'), undefined);
  await update(102, '/screen');
  const screen = last('sendPhoto').data;
  const [[display], [self]] = screen.reply_markup.inline_keyboard;
  assert.equal(screen.protect_content, true);
  assert.equal(self.web_app.url, guest.href);
  assert.equal(new URL(display.web_app.url).searchParams.get('t'), screens.displayToken(cafe));
  assert.doesNotMatch(JSON.stringify([{ ...welcome, animation: undefined }, message]), new RegExp(screens.displayToken(cafe)));
  await update(102, '/start');
  assert.equal(last('setChatMenuButton').data.menu_button.web_app.url, 'https://cafe.example/app');
  const old = guest.searchParams.get('t');
  screens.displayToken(cafe, { rotate: true });
  await update(104, '/order');
  const renewed = new URL(last('sendMessage').data.reply_markup.inline_keyboard[0][0].web_app.url);
  assert.notEqual(renewed.searchParams.get('t'), old);
  assert.equal(renewed.searchParams.get('t'), screens.selfServiceToken(cafe));
  assert.equal(renewed.searchParams.get('mode'), 'order');
});

test('Telegram guest launch reaches the shared devtool ledger and reads only its receipt', async t => {
  let issued = 0;
  let notes = [];
  let reachable = true;
  const provider = { name: 'devtool', received: async () => {
    if (!reachable) throw new Error('fixture scanner outage');
    return notes;
  } };
  const { cafe, config, last, rates, update, watcher } = fixture(t, {
    devAuth: false,
    zcash: { network: 'test', provider: 'devtool', address: 'utest1basefixture', ufvk: 'uviewtest1fixture', minConf: 1 },
  }, { allocator: { next: async () => 'utest1fixture' + (++issued) }, provider, gatePayment: true });
  const app = express();
  app.locals.watcher = watcher;
  app.use('/api/public', screens.createPublicApi({ cafe, config, rates }));
  app.use('/api', createApi({ cafe, config, rates, watcher }));
  app.use(express.static(fileURLToPath(new URL('../web/', import.meta.url)), { extensions: ['html'] }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  await new Promise(resolve => server.once('listening', resolve));
  const local = 'http://127.0.0.1:' + server.address().port;

  await update(104, '/start');
  const keyboard = last('sendAnimation').data.reply_markup.inline_keyboard;
  const launch = new URL(keyboard[0][0].web_app.url);
  const token = launch.searchParams.get('t');
  assert.equal(launch.origin, 'https://cafe.example');
  assert.equal(launch.searchParams.get('mode'), 'order');
  assert.equal(keyboard.length, 1);
  assert.notEqual(token, screens.displayToken(cafe));
  // Exercise exactly the launched path and API but replace only the origin for this offline run.
  const page = await fetch(local + launch.pathname + launch.search);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /customer\.js/);
  const request = (path, options = {}) => fetch(local + '/api' + path, {
    ...options,
    headers: { 'content-type': 'application/json', 'x-display-token': token, ...options.headers },
  });
  const menu = await (await request('/public/display')).json();
  assert.equal(menu.cafe.demo, undefined, 'no demo mode exists');
  assert.equal(menu.cafe.network, 'test');
  assert.equal(menu.order, null);
  assert.equal((await request('/report')).status, 401);

  const buy = () => request('/public/orders', { method: 'POST', body: JSON.stringify({ items: [{ id: 1, qty: 1 }] }) });
  assert.equal((await buy()).status, 503, 'no payment before the first successful scan');
  assert.equal(issued, 0);
  await watcher.tick();
  const bills = [await buy(), await buy()];
  for (const bill of bills) assert.equal(bill.status, 201);
  const [a, b] = await Promise.all(bills.map(bill => bill.json()));
  const pa = new URL(a.payment_uri);
  const pb = new URL(b.payment_uri);
  assert.equal(pa.protocol, 'zcash:');
  assert.notEqual(pa.pathname, pb.pathname);
  assert.equal(pa.searchParams.get('amount'), '0.009');
  assert.equal(pa.searchParams.get('amount'), pb.searchParams.get('amount'));
  assert.match(a.qr, /^data:image\/png/);
  assert.equal((await request('/public/orders/' + a.code)).status, 404);
  const order = (bill, suffix = '', method = 'GET') =>
    request('/public/orders/' + bill.code + suffix, { method, headers: { 'x-order-key': bill.key } });
  assert.ok([401, 404].includes((await order(a, '/simulate', 'POST')).status));

  reachable = false;
  await watcher.tick();
  const paused = await (await order(a)).json();
  assert.equal(paused.code, a.code);
  assert.equal(paused.phase, 'awaiting');
  assert.equal(paused.payment_ready, false);
  assert.equal(paused.payment_uri, null);
  assert.equal(paused.qr, null);
  assert.equal((await buy()).status, 503);
  assert.equal(cafe.listOrders().length, 2, 'the outage did not invalidate or duplicate an invoice');
  reachable = true;
  await watcher.tick();
  const recovered = await (await order(a)).json();
  assert.equal(recovered.code, a.code);
  assert.equal(recovered.payment_ready, true);
  assert.equal(recovered.payment_uri, a.payment_uri);
  assert.match(recovered.qr, /^data:image\/png/);

  // Inject a wallet snapshot, never a fake payment through the guest or staff API.
  const txid = 'e3'.repeat(32);
  notes = [{ txid, pool: 'orchard', index: 0, address: pa.pathname, zat: 900000, memo: a.memo,
    height: 101, confirmations: 1 }];
  await watcher.tick();
  const receipt = await (await order(a)).json();
  assert.equal(receipt.phase, 'paid');
  assert.equal(receipt.code, a.code);
  assert.equal(receipt.payment_uri, null);
  assert.equal(receipt.qr, null);
  assert.equal((await (await order(b)).json()).phase, 'awaiting');
  for (const field of ['txid', 'payments', 'address', 'key', 'barista_id', 'chat_id']) assert.equal(receipt[field], undefined);
  const report = cafe.report({ from: '2000-01-01T00:00:00Z' });
  assert.equal(report.payments[0].txid, txid);
  assert.equal(report.payments[0].code, a.code);
  assert.equal(report.summary.orders, 1);
});

test('with MINI_APP_URL every till and guest button opens the one stable Mini App address', async t => {
  const { cafe, last, update } = fixture(t, { miniAppUrl: 'https://app1.example' });
  await update(101, '/start');
  assert.equal(last('sendAnimation').data.reply_markup.inline_keyboard[0][0].web_app.url, 'https://app1.example/');
  assert.equal(last('setChatMenuButton').data.menu_button.web_app.url, 'https://app1.example/');
  await update(104, '/start');
  const guest = new URL(last('sendAnimation').data.reply_markup.inline_keyboard[0][0].web_app.url);
  assert.equal(guest.origin, 'https://app1.example');
  assert.equal(guest.searchParams.get('t'), screens.selfServiceToken(cafe));
  // The countertop secret stays on the till's own address.
  await update(101, '/screen');
  const [[display]] = last('sendPhoto').data.reply_markup.inline_keyboard;
  assert.equal(new URL(display.web_app.url).origin, 'https://cafe.example');
});

test('grammY does not ship local-only or dev-auth links into Telegram', async t => {
  for (const options of [{ publicUrl: 'http://localhost:3000' }, { devAuth: true }]) {
    const { last, update } = fixture(t, options);
    await update(104, '/start');
    assert.equal(last('sendMessage').data.reply_markup, undefined);
    await update(101, '/screen');
    assert.equal(last('sendPhoto'), undefined);
    assert.equal(last('setChatMenuButton'), undefined);
  }
});

test('grammY rejects stale cart callbacks and concurrent checkout; the bill is a real ZIP-321 QR', async t => {
  const { cafe, calls, last, update } = fixture(t);
  await update(102, '/new');
  const stale = last('sendMessage').message_id;
  await update(102, '/new');
  const current = last('sendMessage').message_id;
  await update(102, 'add:2', stale);
  assert.match(last('answerCallbackQuery').data.text, /закрыта/);
  await update(102, 'add:1', current);
  await Promise.all([update(102, 'checkout', current), update(102, 'checkout', current)]);
  assert.equal(cafe.listOrders().length, 1);
  const order = cafe.getOrder(cafe.listOrders()[0].id);
  assert.equal(order.items.length, 1);
  assert.equal(order.items[0].item_id, 1);
  const photo = last('sendPhoto').data;
  assert.ok(photo, 'счёт всегда отправляется QR-кодом кошелька');
  assert.doesNotMatch(JSON.stringify(calls.map(c => c.data?.caption ?? c.data?.text ?? '')), /Демо|Без списаний/);
  assert.doesNotMatch(JSON.stringify(photo.reply_markup), /sim:/);
  await update(102, 'sim:' + order.id, order.message_id);
  assert.equal(cafe.getOrder(order.id).seen_zat, 0, 'callback имитации не существует');
});

test('grammY testnet transport replaces the invoice QR after a partial payment and retires it at confirmation', async t => {
  const { cafe, calls, last, update, nextCall } = fixture(t, { zcash: { network: 'test', provider: 'devtool' } });
  const invoice = { id: 21, items: [{ name: 'Tea & <Co>', qty: 1 }], total_fiat: 900, fiat: 'kzt', rate: 100000,
    memo: 'A & <B>', code: 'ZB-ABCDEF', status: 'pending', phase: 'awaiting', chat_id: 102, amount_zec: '0.009',
    payment_uri: 'zcash:utest1fixture?amount=0.009', payments: [], min_conf: 1, created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 60000).toISOString() };
  cafe.createOrder = async () => ({ ...invoice });
  cafe.setOrderMessage = (id, chat, msg) => { invoice.message_id = msg; };
  cafe.getOrder = () => ({ ...invoice });
  await update(102, '/new');
  const cart = last('sendMessage').message_id;
  await update(102, 'add:1', cart);
  await update(102, 'checkout', cart);
  const photo = last('sendPhoto').data;
  assert.match(photo.caption, /TAZ/);
  assert.match(photo.caption, /фото в чате может устареть/);
  assert.equal(photo.reply_markup.inline_keyboard[1][0].web_app.url, 'https://cafe.example/app#/bill/21');
  assert.match(photo.caption, /Tea &amp; &lt;Co&gt;/);
  assert.doesNotMatch(JSON.stringify(photo.reply_markup), /sim:/);
  const emit = async phase => {
    invoice.phase = phase;
    const edited = nextCall('editMessageMedia');
    cafe.emit('payment', { ...invoice });
    await edited;
    await new Promise(resolve => setImmediate(resolve));
  };
  Object.assign(invoice, { payment_ready: false, payment_uri: null });
  await emit('awaiting');
  const waiting = last('editMessageMedia').data;
  assert.equal(waiting.media.media.filename, 'logo.png');
  assert.match(waiting.media.caption, /Пока не отправляйте платёж/);
  assert.equal(waiting.reply_markup.inline_keyboard[1][0].web_app.url, 'https://cafe.example/app#/bill/21');

  Object.assign(invoice, { seen_zat: 400000, seen_zec: '0.004', remaining_zec: '0.005', remaining_fiat: 500,
    payment_ready: true, payment_uri: 'zcash:utest1fixture?amount=0.005' });
  await emit('underpaid');
  const partial = last('editMessageMedia').data;
  assert.match(partial.media.caption, /0\.005 TAZ/);
  assert.equal(partial.message_id, invoice.message_id);
  assert.equal(calls.filter(c => c.method === 'sendPhoto').length, 1);
  await emit('confirming');
  const confirming = last('editMessageMedia').data;
  assert.match(confirming.media.caption, /Не отправляйте платёж повторно/);
  assert.deepEqual(confirming.reply_markup.inline_keyboard, []);
  assert.equal(confirming.media.media.filename, 'logo.png');
  cafe.removeStaff(102);
  const before = calls.length;
  cafe.emit('payment', { ...invoice, phase: 'underpaid' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.length, before, 'revoked staff must not receive notifications');
});

test('grammY /staff enforces the same fixed-owner and ID boundaries as the API', async t => {
  const { cafe, last, update } = fixture(t);
  await update(101, '/staff add 104 owner A');
  assert.equal(cafe.roleOf(104), 'owner');
  await update(104, '/staff rm 104');
  assert.equal(cafe.roleOf(104), 'owner');
  await update(104, '/staff add 101 barista');
  assert.match(last('sendMessage').data.text, /закреплённую/);
  await update(104, '/staff add 1e4 barista');
  assert.equal(cafe.roleOf(10000), null);
  await update(104, '/staff rm 102 103');
  assert.equal(cafe.roleOf(102), 'barista');
  await update(104, '/staff rm 102');
  assert.equal(cafe.roleOf(102), null);
});
