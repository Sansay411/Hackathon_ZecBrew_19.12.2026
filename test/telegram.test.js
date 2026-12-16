import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Bot } from 'grammy';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createBot } from '../src/bot.js';
import { MockProvider, PaymentWatcher } from '../src/zcash/watcher.js';
import * as screens from '../src/display.js';

// Exercise real grammY middleware with a recording transport: no bot token, polling or Telegram API.
function fixture(t, options = {}) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const config = {
    publicUrl: 'https://cafe.example', ownerIds: [101], cafeName: 'A & <B>', fiat: 'kzt', orderTtlMin: 15,
    zcash: { provider: 'mock', network: 'test', minConf: 1, address: 'utest1fixture' },
    ...options,
  };
  const cafe = new CafeService({ db, config, rates: { get: async () => ({ rate: 100000, source: 'fixed' }) } });
  const watcher = new PaymentWatcher({ orders: cafe, provider: new MockProvider(), log: { info() {}, error() {} } });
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
  return { cafe, calls, last, update, nextCall };
}

test('grammY guards private staff commands and does not send viewing keys or unmatched memos to chats', async t => {
  const { cafe, calls, last, update } = fixture(t);
  cafe.viewingKey = () => assert.fail('chat must not access UFVK');
  await update(101, '/start', null, 'group');
  assert.equal(last('sendMessage'), undefined);
  await update(101, '/start');
  assert.match(last('sendMessage').data.text, /A &amp; &lt;B&gt;/);
  assert.equal(last('sendMessage').data.reply_markup.inline_keyboard[0][0].web_app.url, 'https://cafe.example/');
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
  assert.doesNotMatch(JSON.stringify(calls), /private-note|private-tx/);
  assert.doesNotMatch(readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), /viewing-key|ufvk/i);
});

test('grammY guest /start and staff /screen point to self-order, never the display secret', async t => {
  const { cafe, last, update } = fixture(t, { zcash: { network: 'test', provider: 'devtool' } });
  await update(104, '/start');
  const message = last('sendMessage').data;
  const guest = new URL(message.reply_markup.inline_keyboard[0][0].web_app.url);
  assert.match(message.text, /Testnet.*TAZ/);
  assert.equal(guest.origin + guest.pathname, 'https://cafe.example/customer');
  assert.equal(guest.searchParams.get('mode'), 'order');
  assert.ok(guest.searchParams.get('t'));
  assert.equal(last('setChatMenuButton').data.menu_button.web_app.url, guest.href);
  await update(104, '/screen');
  assert.equal(last('sendPhoto'), undefined);
  await update(102, '/screen');
  const screen = last('sendPhoto').data;
  const [[display], [self]] = screen.reply_markup.inline_keyboard;
  assert.equal(screen.protect_content, true);
  assert.equal(self.web_app.url, guest.href);
  assert.equal(new URL(display.url).searchParams.get('t'), screens.displayToken(cafe));
  assert.doesNotMatch(JSON.stringify(message), new RegExp(screens.displayToken(cafe)));
  await update(102, '/start');
  assert.equal(last('setChatMenuButton').data.menu_button.web_app.url, 'https://cafe.example/');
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

test('grammY rejects stale cart callbacks and concurrent checkout; mock never sends a wallet QR', async t => {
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
  assert.equal(last('sendPhoto'), undefined);
  assert.match(last('sendMessage').data.text, /Без списаний/);
  assert.doesNotMatch(JSON.stringify(calls), /zcash:/);
  await update(102, 'sim:' + order.id, order.message_id);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(cafe.getOrder(order.id).seen_zat > 0);
  assert.deepEqual(last('editMessageText').data.reply_markup.inline_keyboard, []);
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
  assert.match(photo.caption, /Tea &amp; &lt;Co&gt;/);
  assert.doesNotMatch(JSON.stringify(photo.reply_markup), /sim:/);
  await update(102, 'sim:21', invoice.message_id);
  assert.match(last('answerCallbackQuery').data.text, /недоступно/);
  const emit = async phase => {
    invoice.phase = phase;
    const edited = nextCall('editMessageMedia');
    cafe.emit('payment', { ...invoice });
    await edited;
    await new Promise(resolve => setImmediate(resolve));
  };
  Object.assign(invoice, { seen_zat: 400000, seen_zec: '0.004', remaining_zec: '0.005', remaining_fiat: 500,
    payment_uri: 'zcash:utest1fixture?amount=0.005' });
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
