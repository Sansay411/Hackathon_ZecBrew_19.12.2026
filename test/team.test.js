// Команда и гости: приглашения, отключение, статистика, аватарки, режимы самозаказа и лимиты.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto, { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { Bot } from 'grammy';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import * as team from '../src/services/team.js';
import { createApi } from '../src/api.js';
import { createPublicApi, displayToken, selfServiceToken, tableCode } from '../src/display.js';
import { createBot } from '../src/bot.js';
import { MockProvider, PaymentWatcher } from '../src/zcash/watcher.js';
import { payOnChain } from './helpers/chain.js';

const BOT_TOKEN = '123456:TEST-TOKEN';
const OWNER = 101;
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function initData(user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) });
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
}

function fixture(t) {
  const db = openDb(':memory:');
  t.after(() => db.close());
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [OWNER], devAuth: false, botToken: BOT_TOKEN,
    publicUrl: 'https://cafe.example', zcash: { address: 'utest1shop', minConf: 1, provider: 'mock', network: 'test' },
  };
  const rates = { get: async () => ({ rate: 150_000, source: 'fixed' }), status: () => ({ rate: 150_000, fresh: true }) };
  const cafe = new CafeService({ db, rates, config });
  const watcher = new PaymentWatcher({ orders: cafe, provider: new MockProvider(), log: { info() {}, error() {} } });
  const app = express();
  app.locals.watcher = watcher;
  app.use('/api/public', createPublicApi({ cafe, config, rates }));
  app.use('/api', createApi({ cafe, config, watcher, rates, botName: () => 'FixtureBot' }));
  return { db, config, cafe, watcher, app };
}

async function withServer(app, fn) {
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (path_, { as, method = 'GET', body, headers = {} } = {}) => {
    const res = await fetch(base + path_, {
      method,
      headers: { 'content-type': 'application/json', ...(as ? { authorization: `tma ${initData({ id: as, first_name: 'U' + as })}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  try { await fn(call); } finally { srv.close(); }
}

function botFixture(t) {
  const ctx = fixture(t);
  const botInfo = { id: 1, username: 'FixtureBot', first_name: 'Fixture', is_bot: true };
  const bot = new Bot(randomUUID(), { botInfo, client: { apiRoot: 'http://127.0.0.1:1' } });
  const calls = [];
  let seq = 0;
  bot.api.config.use(async (_next, method, data) => {
    calls.push({ method, data });
    return { ok: true, result: { message_id: ++seq } };
  });
  createBot({ cafe: ctx.cafe, config: ctx.config, watcher: ctx.watcher, bot });
  const send = (id, text) => {
    const from = { id, is_bot: false, first_name: 'Test', username: 'u' + id };
    return bot.handleUpdate({ update_id: ++seq, message: { message_id: ++seq, chat: { id, type: 'private' }, from, text,
      entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] } });
  };
  const press = (id, data) => bot.handleUpdate({ update_id: ++seq, callback_query: {
    id: String(++seq), data, from: { id, is_bot: false, first_name: 'Test' },
    message: { message_id: ++seq, chat: { id, type: 'private' }, from: botInfo, text: 'x' } } });
  const said = (chat) => calls.filter(c => c.data?.chat_id === chat && (c.data.text || c.data.caption))
    .map(c => c.data.text || c.data.caption).join('\n');
  return { ...ctx, calls, send, press, said };
}

test('приглашение: без ID доступа нет, ссылка срабатывает один раз и владелец может отключить', async (t) => {
  const { cafe, app, send, press, said } = botFixture(t);
  await withServer(app, async (call) => {
    assert.equal((await call('/team', { as: OWNER, method: 'POST', body: { role: 'owner', name: 'X' } })).status, 400, 'владелец только по ID');
    const { status, data: member } = await call('/team', { as: OWNER, method: 'POST', body: { role: 'barista', name: 'Тимур', position: 'Старший' } });
    assert.equal(status, 201);
    assert.equal(member.status, 'invited');
    const { data: invite } = await call(`/team/${member.id}/invite`, { as: OWNER, method: 'POST' });
    assert.equal(invite.link, `https://t.me/FixtureBot?start=${invite.code}`);
    assert.ok(invite.code.length <= 64);
    assert.doesNotMatch(JSON.stringify(cafe.db.prepare('SELECT * FROM staff').all()), new RegExp(invite.code), 'в БД только хеш');

    await send(202, `/start ${invite.code}`);
    assert.equal(cafe.roleOf(202), 'barista');
    assert.match(said(202), /Добро пожаловать/);
    assert.match(said(OWNER), /Приглашение принято.*@u202/);
    await send(303, `/start ${invite.code}`);
    assert.equal(cafe.roleOf(303), null, 'вторая попытка не проходит');
    assert.match(said(303), /не действует/);

    assert.equal((await call('/team', { as: 202 })).status, 403, 'бариста не видит команду');
    await press(202, `team_off:${member.id}`);
    assert.equal(cafe.roleOf(202), 'barista', 'сам себя через чужую кнопку не трогает');
    await press(OWNER, `team_off:${member.id}`);
    assert.equal(cafe.roleOf(202), null);
    assert.equal((await call('/orders', { as: 202 })).status, 403);
  });
});

test('приглашение с ID не принимает чужой аккаунт; просроченное и отозванное не работает', async (t) => {
  const { cafe, app, send } = botFixture(t);
  await withServer(app, async (call) => {
    const { data: m } = await call('/team', { as: OWNER, method: 'POST', body: { role: 'accountant', tg_id: 404 } });
    assert.equal(cafe.roleOf(404), 'accountant', 'по ID доступ сразу');
    const invite = async () => (await call(`/team/${m.id}/invite`, { as: OWNER, method: 'POST' })).data.code;
    await send(505, `/start ${await invite()}`);
    assert.equal(cafe.roleOf(505), null);
    const old = await invite();
    cafe.db.prepare("UPDATE staff SET invite_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(m.id);
    assert.equal(team.acceptInvite(cafe, old, { id: 404 }).error, 'invalid');
    const revoked = await invite();
    await call(`/team/${m.id}`, { as: OWNER, method: 'PATCH', body: { active: false } });
    assert.equal(team.acceptInvite(cafe, revoked, { id: 404 }).error, 'invalid');
    assert.equal(cafe.roleOf(404), null);
  });
});

test('статистика сотрудника, профиль, аватарка и защита закреплённых ролей', async (t) => {
  const { cafe, watcher, app } = fixture(t);
  cafe.upsertStaff({ tg_id: 2, name: 'Бариста', role: 'barista' });
  const paid = await cafe.createOrder({ items: [{ id: 1, qty: 2 }], baristaId: 2 });
  await payOnChain({ cafe, watcher, id: paid.id });
  await watcher.tick();
  await cafe.createOrder({ items: [{ id: 2, qty: 1 }], baristaId: 2 });
  await withServer(app, async (call) => {
    const { data: list } = await call('/team', { as: OWNER });
    const me = list.find((m) => m.tg_id === 2);
    assert.equal(me.stats.paid, 1);
    const { data: detail } = await call(`/team/${me.id}?days=7`, { as: OWNER });
    assert.equal(detail.stats.orders, 2);
    assert.equal(detail.stats.fiat, 1800);
    assert.equal(detail.stats.average, 1800);
    assert.equal(detail.stats.top[0].qty, 2);
    assert.equal(detail.stats.recent.length, 2);

    const saved = await call(`/team/${me.id}`, { as: OWNER, method: 'PATCH', body: { phone: '+7 700', note: 'утро\nвечер' } });
    assert.equal(saved.data.note, 'утро вечер');
    assert.equal((await call(`/team/${me.id}/avatar`, { as: OWNER, method: 'PUT', body: { image: PIXEL } })).data.avatar, PIXEL);
    for (const image of ['data:text/html;base64,PGI+', 'https://evil.example/a.png', 'data:image/png;base64,AAAA']) {
      assert.equal((await call(`/team/${me.id}/avatar`, { as: OWNER, method: 'PUT', body: { image } })).status, 400);
    }
    assert.equal((await call('/me', { as: 2 })).data.profile.avatar, PIXEL);

    const owner = list.find((m) => m.tg_id === OWNER);
    assert.equal(owner.fixed, true);
    assert.equal((await call(`/team/${owner.id}`, { as: OWNER, method: 'PATCH', body: { name: 'Алия' } })).status, 200);
    assert.equal((await call(`/team/${owner.id}`, { as: OWNER, method: 'PATCH', body: { role: 'barista' } })).status, 403);
    assert.equal((await call(`/team/${owner.id}`, { as: OWNER, method: 'DELETE' })).status, 403);
    // Профиль владельца из .env сам по себе доступа не даёт.
    cafe.config.ownerIds = [];
    assert.equal(cafe.roleOf(OWNER), null);
    cafe.config.ownerIds = [OWNER];

    await call(`/team/${me.id}`, { as: OWNER, method: 'DELETE' });
    assert.equal(cafe.roleOf(2), null);
    assert.equal(cafe.getOrder(paid.id).status, 'paid', 'заказы остаются в отчётах');
  });
});

test('самозаказ: режимы, блокировка и не больше двух неоплаченных счетов на гостя', async (t) => {
  const { cafe, app } = fixture(t);
  await withServer(app, async (call) => {
    const order = (as, token = selfServiceToken(cafe)) =>
      call(`/public/orders?t=${token}`, { as, method: 'POST', body: { items: [{ id: 1, qty: 1 }] } });
    assert.equal((await order(700)).status, 201);
    assert.equal((await order(700)).status, 201);
    const third = await order(700);
    assert.deepEqual([third.status, third.data.reason], [409, 'open_limit']);
    assert.equal((await order(701)).status, 201, 'лимит свой у каждого');

    const { data: guests } = await call('/guests', { as: OWNER });
    assert.equal(guests.mode, 'open');
    assert.equal(guests.guests.find((g) => g.tg_id === 700).orders, 2);
    await call('/guests/701/block', { as: OWNER, method: 'POST', body: { blocked: true } });
    assert.equal((await order(701)).data.reason, 'blocked');

    await call('/guests/mode', { as: OWNER, method: 'PUT', body: { mode: 'closed' } });
    assert.equal((await order(702)).data.reason, 'closed');
    assert.equal((await call(`/public/display?t=${selfServiceToken(cafe)}`)).data.self_order, false);

    const before = displayToken(cafe);
    await call('/guests/mode', { as: OWNER, method: 'PUT', body: { mode: 'table' } });
    assert.notEqual(displayToken(cafe), before, 'старые ссылки гостей отозваны');
    assert.equal((await call('/me', { as: 703 })).data.order_path, undefined);
  });
});

test('бот: в режиме «со столика» кнопка заказа только по коду столика', async (t) => {
  const { cafe, calls, send, said } = botFixture(t);
  cafe.setSetting('guest_mode', 'table');
  await send(800, '/start');
  assert.match(said(800), /отсканируйте QR на столике/);
  assert.equal(calls.filter(c => c.method === 'setChatMenuButton').length, 0);
  await send(800, `/start table_${tableCode(cafe)}`);
  assert.equal(calls.filter(c => c.method === 'setChatMenuButton').length, 1);
});

test('старая БД: сотрудники переносятся с ролями', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zecbrew-'));
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE staff (tg_id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL CHECK (role IN ('owner','barista','accountant')), created_at TEXT NOT NULL)");
  old.exec("INSERT INTO staff VALUES (7, 'Старый', 'barista', '2026-01-01T00:00:00.000Z')");
  old.close();
  for (let run = 0; run < 2; run += 1) {
    const db = openDb(file);
    const rows = db.prepare('SELECT tg_id, name, role, active, grants FROM staff').all().map((r) => ({ ...r }));
    assert.deepEqual(rows, [{ tg_id: 7, name: 'Старый', role: 'barista', active: 1, grants: 1 }]);
    db.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
