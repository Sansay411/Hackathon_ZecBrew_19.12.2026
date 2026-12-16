import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Bot } from 'grammy';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createBot } from '../src/bot.js';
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
  const cafe = new CafeService({ db, config, rates: { get: async () => ({ rate: 100000 }) } });
  cafe.upsertStaff({ tg_id: 102, name: 'Tea & <Co>', role: 'barista' });
  cafe.upsertStaff({ tg_id: 103, name: 'Books', role: 'accountant' });
  const botInfo = { id: 1, username: 'FixtureBot', first_name: 'Fixture', is_bot: true };
  const bot = new Bot(randomUUID(), { botInfo, client: { apiRoot: 'http://127.0.0.1:1' } });
  const calls = [];
  let seq = 0;
  bot.api.config.use(async (_next, method, data) => {
    const message_id = ++seq;
    calls.push({ method, data, message_id });
    return { ok: true, result: { message_id } };
  });
  const guestId = randomUUID();
  createBot({ cafe, config, bot, guestToken: screens.selfServiceToken ?? (() => guestId) });
  const last = method => calls.findLast(c => c.method === method);
  function update(id, text, messageId, type = 'private') {
    const from = { id, is_bot: false, first_name: 'Test' };
    const message = { message_id: messageId ?? ++seq, chat: { id, type }, from, text,
      entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] };
    return bot.handleUpdate({ update_id: ++seq, ...(messageId
      ? { callback_query: { id: String(seq), data: text, from, message: { ...message, from: botInfo } } }
      : { message }) });
  }
  return { cafe, calls, last, update, config };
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
