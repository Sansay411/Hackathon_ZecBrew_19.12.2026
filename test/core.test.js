import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { buildPaymentUri, formatZec, zatFromFiat } from '../src/zcash/zip321.js';
import { attributeNote, codeFromMemo, decodeMemo, MockProvider, PaymentWatcher } from '../src/zcash/watcher.js';
import { validateInitData } from '../src/auth.js';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { simulateDemoOrder } from '../src/services/simulation.js';

test('formatZec', () => {
  assert.equal(formatZec(150_000_000), '1.5');
  assert.equal(formatZec(1), '0.00000001');
  assert.equal(formatZec(0), '0');
  assert.equal(formatZec(2_100_000_000_000_000n), '21000000');
});

test('zatFromFiat округляет вверх до 0.00001 ZEC', () => {
  assert.equal(zatFromFiat(1500, 150_000), 1_000_000); // ровно 0.01
  assert.equal(zatFromFiat(1000, 300_000), 334_000); // 0.003333.. -> 0.00334
});

test('ZIP-321: memo в base64url без паддинга, у t-адреса memo нет', () => {
  const uri = buildPaymentUri({ address: 'utest1abc', amountZat: 1_000_000, memo: 'ZecBrew ZB-AAAA', label: 'Кофе' });
  assert.equal(uri, `zcash:utest1abc?amount=0.01&memo=${Buffer.from('ZecBrew ZB-AAAA').toString('base64url')}&label=${encodeURIComponent('Кофе')}`);
  assert.ok(!uri.includes('='.repeat(2)));
  assert.equal(buildPaymentUri({ address: 't1abc', amountZat: 1, memo: 'x' }), 'zcash:t1abc?amount=0.00000001');
});

test('decodeMemo: hex с нулями и пустой memo', () => {
  const hex = Buffer.concat([Buffer.from('ZB-XYZ'), Buffer.alloc(506)]).toString('hex');
  assert.equal(decodeMemo(hex), 'ZB-XYZ');
  assert.equal(decodeMemo('f6' + '00'.repeat(511)), '');
});

test('attributeNote: memo, точная сумма без memo, чужой код', () => {
  const orders = [
    { id: 1, code: 'ZB-AAAAAA', amount_zat: 1000, status: 'pending', seen_zat: 0 },
    { id: 2, code: 'ZB-BBBBBB', amount_zat: 2000, status: 'pending', seen_zat: 0 },
    { id: 3, code: 'ZB-CCCCCC', amount_zat: 2000, status: 'cancelled', seen_zat: 0 },
  ];
  assert.equal(codeFromMemo('ZecBrew zb-aaaaaa спасибо'), 'ZB-AAAAAA');
  assert.equal(attributeNote({ zat: 5, memo: 'ZecBrew zb-aaaaaa' }, orders).order.id, 1);
  assert.deepEqual(attributeNote({ zat: 2000, memo: '' }, orders).order.id, 2, 'отменённый не участвует в подборе по сумме');
  assert.equal(attributeNote({ zat: 2000, memo: 'ZB-CCCCCC' }, orders).order.id, 3, 'по memo находим и отменённый');
  assert.equal(attributeNote({ zat: 1000, memo: 'ZB-ZZZZZZ' }, orders).match, 'none');
  assert.equal(attributeNote({ zat: 1000, memo: 'просто привет' }, orders).match, 'none');
});

function signInitData(token, user, authDate = Math.floor(Date.now() / 1000), extra = []) {
  const params = new URLSearchParams({ auth_date: String(authDate), query_id: 'q1', user: JSON.stringify(user) });
  for (const [key, value] of extra) params.append(key, value);
  const dcs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(dcs).digest('hex'));
  return params.toString();
}

test('validateInitData: корректная подпись, подделка, протухание', () => {
  const token = '123:ABC';
  const data = signInitData(token, { id: 42, first_name: 'A' });
  assert.equal(validateInitData(data, token).id, 42);
  assert.equal(validateInitData(data, '123:WRONG'), null);
  assert.equal(validateInitData(data.replace('42', '43'), token), null);
  assert.equal(validateInitData(signInitData(token, { id: 1 }, 1000), token), null);
});

test('initData: даже подписанный ответ должен содержать ровно одного пользователя и актуальное время', () => {
  const token = '123:LOCAL-FIXTURE';
  const now = Math.floor(Date.now() / 1000);
  const user = { id: 12345678901, first_name: 'Алина' };
  const valid = signInitData(token, user, now);
  assert.deepEqual(validateInitData(valid, token), user, 'Telegram ID может быть длиннее 32 бит');
  for (const id of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(validateInitData(signInitData(token, { id }), token), null);
  }
  for (const time of [now + 86400, 'not-a-date', '0']) {
    assert.equal(validateInitData(signInitData(token, user, time), token), null);
  }
  for (const entry of [['user', JSON.stringify(user)], ['auth_date', String(now)]]) {
    assert.equal(validateInitData(signInitData(token, user, now, [entry]), token), null);
  }
  const params = new URLSearchParams(valid);
  params.append('hash', params.get('hash'));
  assert.equal(validateInitData(params.toString(), token), null);
  params.set('hash', 'я'.repeat(64));
  assert.equal(validateInitData(params.toString(), token), null, 'неправильный формат подписи не должен вызывать ошибку сервера');
});

function makeCafe() {
  const config = {
    cafeName: 'Test', fiat: 'kzt', orderTtlMin: 15, ownerIds: [7],
    zcash: { address: 'utest1shop', ufvk: '', minConf: 1 },
  };
  return new CafeService({ db: openDb(':memory:'), rates: { get: async () => ({ rate: 150_000, source: 'fixed' }) }, config });
}

test('CafeService: заказ, оплата, отчёт, роли', async () => {
  const cafe = makeCafe();
  const [espresso, latte] = cafe.listMenu();
  const order = await cafe.createOrder({ items: [{ id: espresso.id, qty: 2 }, { id: latte.id, qty: 1 }], baristaId: 5 });
  assert.equal(order.status, 'pending');
  assert.equal(order.total_fiat, espresso.price_fiat * 2 + latte.price_fiat);
  assert.match(order.code, /^ZB-[2-9A-Z]{6}$/);
  assert.ok(order.payment_uri.startsWith('zcash:utest1shop?amount='));

  let paidEvent = null;
  cafe.on('paid', (o) => (paidEvent = o));
  const note = { txid: 'aa'.repeat(32), pool: 'orchard', index: 0, zat: order.amount_zat, memo: order.memo, height: 10, confirmations: 1 };
  cafe.ingestPayments([note]);
  const paid = cafe.getOrder(order.id);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.txid, note.txid);
  assert.equal(paidEvent.id, order.id);
  assert.deepEqual(cafe.ingestPayments([note]), [], 'та же нота второй раз ничего не меняет');

  const rep = cafe.report({ from: new Date(Date.now() - 3600_000).toISOString() });
  assert.equal(rep.summary.orders, 1);
  assert.equal(rep.summary.fiat, order.total_fiat);

  assert.equal(cafe.roleOf(7), 'owner');
  assert.equal(cafe.roleOf(8), null);
  cafe.upsertStaff({ tg_id: 8, role: 'accountant' });
  assert.equal(cafe.roleOf(8), 'accountant');
  assert.throws(() => cafe.upsertStaff({ tg_id: 9, role: 'admin' }));
});

test('CafeService: пустой заказ и неверное количество', async () => {
  const cafe = makeCafe();
  await assert.rejects(cafe.createOrder({ items: [] }), /Пустой/);
  await assert.rejects(cafe.createOrder({ items: [{ id: 1, qty: 0 }] }), /Количество/);
  await assert.rejects(cafe.createOrder({ items: [{ id: 999, qty: 1 }] }), /Нет позиции/);
});

const note = (o, zat, extra = {}) => ({
  txid: crypto.randomBytes(32).toString('hex'), pool: 'orchard', index: 0, zat, memo: o.memo, height: null, confirmations: 0, ...extra,
});

test('Платёж: мемпул → подтверждение → оплачен', async () => {
  const cafe = makeCafe();
  const o = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  const n = note(o, o.amount_zat);
  cafe.ingestPayments([n]);
  let cur = cafe.getOrder(o.id);
  assert.equal(cur.phase, 'confirming');
  assert.equal(cur.status, 'pending');
  assert.throws(() => cafe.cancelOrder(o.id), /в пути/, 'нельзя отменить, когда деньги уже в сети');
  cafe.config.orderTtlMin = 0;
  cafe.db.prepare('UPDATE orders SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), o.id);
  assert.equal(cafe.expire(), 0, 'счёт с полной суммой в мемпуле не истекает');
  cafe.ingestPayments([{ ...n, height: 100, confirmations: 1 }]);
  cur = cafe.getOrder(o.id);
  assert.equal(cur.phase, 'paid');
  assert.equal(cur.paid_late, 0);
});

test('Недоплата: остаток, QR на остаток, доплата закрывает заказ', async () => {
  const cafe = makeCafe();
  const o = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  const first = note(o, 400_000, { confirmations: 3, height: 10 });
  cafe.ingestPayments([first]);
  let cur = cafe.getOrder(o.id);
  assert.equal(cur.phase, 'underpaid');
  assert.equal(cur.remaining_zat, o.amount_zat - 400_000);
  assert.match(cur.payment_uri, new RegExp(`amount=${cur.remaining_zec.replace('.', '\\.')}&`), 'ссылка на остаток');
  const second = note(o, cur.remaining_zat, { confirmations: 1, height: 12 });
  cafe.ingestPayments([first, second]);
  cur = cafe.getOrder(o.id);
  assert.equal(cur.phase, 'paid');
  assert.equal(cur.received_zat, o.amount_zat);
  assert.equal(cur.payments.length, 2);
});

test('Переплата и платёж без memo', async () => {
  const cafe = makeCafe();
  const a = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  const b = await cafe.createOrder({ items: [{ id: 2, qty: 1 }] });
  cafe.ingestPayments([note(a, a.amount_zat + 5000, { confirmations: 2, height: 1 })]);
  assert.equal(cafe.getOrder(a.id).overpaid_zat, 5000);
  cafe.ingestPayments([note(b, b.amount_zat, { memo: '', confirmations: 1, height: 2 })]);
  assert.equal(cafe.getOrder(b.id).status, 'paid', 'без memo — по точной уникальной сумме');
  const rep = cafe.report({ from: new Date(Date.now() - 3600_000).toISOString() });
  assert.ok(rep.attention.some((x) => x.id === a.id), 'переплата в списке «требуют внимания»');
});

test('Неизвестный платёж попадает в непривязанные', async () => {
  const cafe = makeCafe();
  let got = null;
  cafe.on('unmatched', (p) => (got = p));
  cafe.ingestPayments([{ txid: 'bb'.repeat(32), pool: 'sapling', index: 1, zat: 777, memo: 'чаевые', height: 5, confirmations: 4 }]);
  assert.equal(got.zat, 777);
  assert.equal(cafe.listPayments({ unmatchedOnly: true }).length, 1);
  assert.equal(cafe.report({ from: new Date(Date.now() - 3600_000).toISOString() }).unmatched.length, 1);
});

test('Истёкший счёт: поздняя оплата и недоплата с истечением', async () => {
  const cafe = makeCafe();
  cafe.config.orderTtlMin = -1;
  const late = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  const partial = await cafe.createOrder({ items: [{ id: 2, qty: 1 }] });
  cafe.ingestPayments([note(partial, 1000, { confirmations: 1, height: 1 })]);
  assert.equal(cafe.expire(), 2);
  assert.equal(cafe.getOrder(partial.id).phase, 'expired_partial');
  cafe.ingestPayments([note(late, late.amount_zat, { confirmations: 1, height: 2 })]);
  const cur = cafe.getOrder(late.id);
  assert.equal(cur.phase, 'paid_late');
  const rep = cafe.report({ from: new Date(Date.now() - 3600_000).toISOString() });
  assert.deepEqual(rep.attention.map((x) => x.phase).sort(), ['expired_partial', 'paid_late']);
});

test('MockProvider + PaymentWatcher: весь конвейер', async () => {
  const cafe = makeCafe();
  const provider = new MockProvider();
  const watcher = new PaymentWatcher({ orders: cafe, provider, minConf: 2, log: { info() {}, error() {} } });
  const o = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  provider.pay({ zat: o.amount_zat, memo: o.memo });
  await watcher.tick();
  assert.equal(cafe.getOrder(o.id).phase, 'confirming');
  await watcher.tick();
  assert.equal(cafe.getOrder(o.id).phase, 'confirming', '1 подтверждение из 2');
  await watcher.tick();
  assert.equal(cafe.getOrder(o.id).phase, 'paid');
  assert.equal(watcher.status.lastError, null);
});

test('два демо-счёта во время фонового опроса: обе оплаты видны сразу и без дублей', async (t) => {
  const cafe = makeCafe();
  t.after(() => cafe.db.close());
  const provider = new MockProvider();
  const watcher = new PaymentWatcher({ orders: cafe, provider, log: { info() {}, error() {} } });
  const a = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  const b = await cafe.createOrder({ items: [{ id: 2, qty: 1 }] });
  const pay = ({ id }) => simulateDemoOrder({ cafe, watcher, id });
  const polling = watcher.tick();
  const [first, repeat, second] = await Promise.allSettled([pay(a), pay(a), pay(b)]);
  await polling;
  assert.equal(first.status, 'fulfilled');
  assert.equal(repeat.reason?.status, 409, 'повтор с той же кнопки отклонён');
  assert.equal(second.status, 'fulfilled');
  for (const bill of [first.value, second.value]) {
    assert.equal(bill.remaining_zat, 0, 'при ответе кнопку оплаты уже нужно скрыть');
  }
  assert.equal(provider.notes.length, 2);
  assert.equal(cafe.listPayments().length, 2);
  await watcher.tick();
  assert.ok(cafe.listOrders().every(o => o.phase === 'paid'));
});

test('CafeService: истечение и отмена', async () => {
  const cafe = makeCafe();
  cafe.config.orderTtlMin = -1;
  const o = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  assert.equal(cafe.expire(), 1);
  assert.equal(cafe.getOrder(o.id).status, 'expired');
  cafe.config.orderTtlMin = 15;
  const o2 = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] });
  assert.equal(cafe.cancelOrder(o2.id).status, 'cancelled');
  assert.throws(() => cafe.cancelOrder(o2.id), /уже оплачен/);
  cafe.ingestPayments([note(o2, o2.amount_zat, { confirmations: 1, height: 3 })]);
  assert.equal(cafe.getOrder(o2.id).phase, 'cancelled_paid', 'деньги на отменённый заказ видны и требуют возврата');
});
