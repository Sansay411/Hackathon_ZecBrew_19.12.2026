import { test } from 'node:test';
import assert from 'node:assert/strict';
import { median, RateService } from '../src/zcash/rates.js';
import { zatFromFiat } from '../src/zcash/zip321.js';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';

const quiet = { warn() {} };
// Ответ open.er-api.com: 1 USD = 470 KZT
const fx = async (url) => ({ ok: true, json: async () => (url.includes('er-api') ? { rates: { KZT: 470 } } : {}) });

function svc(prices, extra = {}) {
  let t = 1_000_000;
  const sources = Object.fromEntries(
    Object.entries(prices).map(([n, v]) => [n, async () => { if (v instanceof Error) throw v; return typeof v === 'function' ? v() : v; }]),
  );
  const s = new RateService({ fiat: 'kzt', sources, fetchImpl: fx, log: quiet, now: () => t, ...extra });
  s.tick = (ms) => (t += ms);
  return s;
}

test('median', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test('курс: медиана и отбрасывание выброса', async () => {
  const s = svc({ coingecko: 293_000, binance: 623.4, kraken: 700 }); // kraken ×470 = 329000, +12%
  const q = await s.get();
  assert.deepEqual(Object.keys(s.cache.sources).sort(), ['binance', 'coingecko']);
  assert.deepEqual(s.cache.dropped, ['kraken']);
  assert.equal(q.market, Math.round(((293_000 + 623.4 * 470) / 2) * 100) / 100);
  assert.match(q.source, /^median\(coingecko,binance\)$/);
});

test('курс: один источник упал — работаем на остальных', async () => {
  const s = svc({ coingecko: new Error('429'), binance: 600, kraken: 601 });
  const q = await s.get();
  assert.equal(q.market, ((600 + 601) / 2) * 470);
  assert.match(s.status().lastError, /coingecko: 429/);
});

test('курс: все источники недоступны — кэш живёт maxAge, потом счёт не выставляем', async () => {
  let down = false;
  const p = () => { if (down) throw new Error('offline'); return 600; };
  const s = svc({ binance: p }, { refreshMs: 60_000, maxAgeMs: 600_000 });
  await s.get();
  down = true;
  s.tick(5 * 60_000);
  const q = await s.get();
  assert.equal(q.market, 600 * 470, 'устаревший, но допустимый курс');
  assert.match(q.source, /stale/);
  s.tick(6 * 60_000);
  await assert.rejects(s.get(), (e) => e.status === 503 && /Нет свежего курса/.test(e.message));
  assert.equal(s.peek(), null);
  down = false;
  assert.equal((await s.get()).market, 600 * 470, 'источник вернулся — снова продаём');
});

test('курс: без первого курса — 503, а не продажа по нулю', async () => {
  const s = svc({ binance: new Error('dns') });
  await assert.rejects(s.get(), (e) => e.status === 503);
});

test('курс: наценка увеличивает сумму в ZEC', async () => {
  const s = svc({ coingecko: 300_000 }, { markupPct: 1 });
  const q = await s.get();
  assert.equal(q.market, 300_000);
  assert.equal(q.rate, Math.round((300_000 / 1.01) * 100) / 100);
  assert.ok(zatFromFiat(1500, q.rate) > zatFromFiat(1500, q.market));
});

test('курс: ZEC_RATE — фиксированный, сеть не нужна', async () => {
  const s = new RateService({ fiat: 'kzt', fixedRate: 150_000, sources: {}, log: quiet });
  assert.deepEqual(await s.get(), { rate: 150_000, market: 150_000, source: 'fixed', at: null, age_s: 0 });
});

test('счёт: курс зафиксирован, остаток и переплата в ZEC, курсовая разница при поздней оплате', async () => {
  let market = 300_000;
  const rates = { get: async () => ({ rate: market, market, source: 'median(test)', at: new Date().toISOString() }), peek: () => market };
  const config = { cafeName: 'T', fiat: 'kzt', orderTtlMin: -1, ownerIds: [], zcash: { address: 'utest1x', minConf: 1 } };
  const cafe = new CafeService({ db: openDb(':memory:'), rates, config });
  const o = await cafe.createOrder({ items: [{ id: 1, qty: 1 }] }); // эспрессо 900 ₸
  assert.equal(o.amount_zat, zatFromFiat(900, 300_000)); // 0.003 ZEC
  assert.equal(o.rate, 300_000);
  assert.ok(o.amount_fiat >= 900 && o.amount_fiat - 900 < 3, 'округление вверх стоит клиенту меньше 3 ₸');
  market = 330_000; // курс вырос, пока клиент искал телефон
  cafe.ingestPayments([{ txid: 'a'.repeat(64), zat: 100_000, memo: o.memo, height: 1, confirmations: 1 }]);
  const under = cafe.getOrder(o.id);
  assert.equal(under.rate, 300_000, 'курс счёта не меняется');
  assert.equal(under.remaining_zat, o.amount_zat - 100_000, 'доплата в ZEC от исходной суммы');
  assert.equal(under.remaining_fiat, 600);
  cafe.expire();
  cafe.ingestPayments([{ txid: 'b'.repeat(64), zat: under.remaining_zat + 1000, memo: o.memo, height: 2, confirmations: 1 }]);
  const paid = cafe.getOrder(o.id);
  assert.equal(paid.phase, 'paid_late');
  assert.equal(paid.overpaid_zat, 1000);
  assert.equal(paid.overpaid_fiat, 3);
  assert.equal(paid.paid_rate, 330_000);
  assert.equal(paid.fx_diff_fiat, Math.round(((301_000 / 1e8) * 330_000 - 900) * 100) / 100);
});
