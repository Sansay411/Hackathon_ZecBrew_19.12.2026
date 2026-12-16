// Курс ZEC к валюте меню (FIAT).
//
// Откуда: несколько независимых источников, итог — медиана.
//   coingecko — ZEC сразу в FIAT (агрегатор);
//   binance   — ZEC/USDT × USD→FIAT;
//   kraken    — ZEC/USD  × USD→FIAT;
//   USD→FIAT  — open.er-api.com (для FIAT=usd не нужен).
// Источник, ушедший от медианы больше чем на RATE_MAX_SPREAD_PCT, отбрасывается.
//
// Как часто: фоновое обновление каждые RATE_REFRESH_MS (по умолчанию 60 с). Счёт берёт курс из
// кэша и не ждёт сеть. Если все источники недоступны, кэш годен ещё RATE_MAX_AGE_MS (10 мин);
// старше — новые счета не выставляются, пока курс не обновится (или пока не задан ZEC_RATE).
//
// Наценка RATE_MARKUP_PCT (по умолчанию 0) закладывает волатильность за время жизни счёта:
// курс для клиента = рыночный / (1 + markup), т.е. ZEC к оплате чуть больше.

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

async function getJson(fetchImpl, url, timeoutMs) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const positive = (v, what) => {
  const n = Number(v);
  if (!(n > 0) || !Number.isFinite(n)) throw new Error(`нет ${what}`);
  return n;
};

/** Источники ZEC→USD (или сразу в fiat). Каждый возвращает число. */
export const SOURCES = {
  coingecko: async (f, fiat, t) =>
    positive((await getJson(f, `https://api.coingecko.com/api/v3/simple/price?ids=zcash&vs_currencies=${fiat}`, t))?.zcash?.[fiat], 'zcash.' + fiat),
  binance: async (f, _fiat, t) =>
    positive((await getJson(f, 'https://api.binance.com/api/v3/ticker/price?symbol=ZECUSDT', t))?.price, 'price'),
  kraken: async (f, _fiat, t) => {
    const r = (await getJson(f, 'https://api.kraken.com/0/public/Ticker?pair=ZECUSD', t))?.result;
    return positive(r && Object.values(r)[0]?.c?.[0], 'c');
  },
};
/** Какие источники отдают цену в USD (их нужно умножить на USD→FIAT). */
const IN_USD = new Set(['binance', 'kraken']);

export async function usdToFiat(fetchImpl, fiat, timeoutMs) {
  if (fiat === 'usd') return 1;
  const j = await getJson(fetchImpl, 'https://open.er-api.com/v6/latest/USD', timeoutMs);
  return positive(j?.rates?.[fiat.toUpperCase()], `USD→${fiat}`);
}

export class RateService {
  constructor({
    fiat,
    fixedRate = null,
    refreshMs = 60_000,
    maxAgeMs = 10 * 60_000,
    maxSpreadPct = 3,
    markupPct = 0,
    timeoutMs = 5000,
    sources = SOURCES,
    fetchImpl = globalThis.fetch,
    log = console,
    now = () => Date.now(),
  }) {
    Object.assign(this, { fiat, fixedRate, refreshMs, maxAgeMs, maxSpreadPct, markupPct, timeoutMs, sources, log, now });
    this.fetch = fetchImpl;
    this.cache = null; // { market, at, sources: {name: value}, dropped: [] }
    this.lastError = null;
    this.inflight = null;
    this.fx = null; // { value, at } — USD→FIAT меняется медленно, кэшируем на час
  }

  start() {
    if (this.fixedRate) return;
    this.refresh().catch(() => {});
    this.timer = setInterval(() => this.refresh().catch(() => {}), this.refreshMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
  }

  async fxRate() {
    if (this.fx && this.now() - this.fx.at < 3600_000) return this.fx.value;
    try {
      const value = await usdToFiat(this.fetch, this.fiat, this.timeoutMs);
      this.fx = { value, at: this.now() };
      return value;
    } catch (e) {
      if (this.fx) return this.fx.value; // курс валют за пару часов почти не меняется
      throw e;
    }
  }

  /** Опрашивает все источники параллельно и обновляет кэш. */
  refresh() {
    this.inflight ||= this.#refresh().finally(() => (this.inflight = null));
    return this.inflight;
  }

  async #refresh() {
    const names = Object.keys(this.sources);
    const needFx = names.some((n) => IN_USD.has(n));
    const fxP = needFx ? this.fxRate().catch((e) => e) : Promise.resolve(1);
    const raw = await Promise.allSettled(names.map((n) => this.sources[n](this.fetch, this.fiat, this.timeoutMs)));
    const fx = await fxP;
    const got = {};
    const errors = [];
    raw.forEach((r, i) => {
      const n = names[i];
      if (r.status === 'rejected') return errors.push(`${n}: ${r.reason?.message || r.reason}`);
      if (IN_USD.has(n)) {
        if (fx instanceof Error) return errors.push(`${n}: USD→${this.fiat} ${fx.message}`);
        got[n] = r.value * fx;
      } else got[n] = r.value;
    });
    const values = Object.values(got);
    if (!values.length) {
      this.lastError = errors.join('; ') || 'нет источников';
      if (this.lastError) this.log.warn?.(`[rates] ${this.lastError}`);
      throw new Error(this.lastError);
    }
    const mid = median(values);
    const dropped = Object.entries(got)
      .filter(([, v]) => Math.abs(v / mid - 1) * 100 > this.maxSpreadPct)
      .map(([n]) => n);
    const kept = Object.entries(got).filter(([n]) => !dropped.includes(n));
    const market = median(kept.map(([, v]) => v));
    this.cache = { market, at: this.now(), sources: Object.fromEntries(kept), dropped };
    this.lastError = errors.length ? errors.join('; ') : null;
    return this.cache;
  }

  /** Курс для клиента с наценкой. */
  quoteFrom(market) {
    return market / (1 + this.markupPct / 100);
  }

  /**
   * Курс для нового счёта: { rate, market, source, at, age_s }.
   * Бросает ошибку, если свежего курса нет: продавать по неизвестному курсу нельзя.
   */
  async get() {
    if (this.fixedRate) {
      return { rate: this.fixedRate, market: this.fixedRate, source: 'fixed', at: null, age_s: 0 };
    }
    if (!this.cache || this.now() - this.cache.at > this.refreshMs) {
      await this.refresh().catch(() => {});
    }
    const c = this.cache;
    const age = c ? this.now() - c.at : Infinity;
    if (!c || age > this.maxAgeMs) {
      const why = this.lastError ? ` (${this.lastError})` : '';
      throw Object.assign(new Error(`Нет свежего курса ZEC/${this.fiat.toUpperCase()}${why}. Счёт не выставлен — попробуйте через минуту или задайте ZEC_RATE`), { status: 503 });
    }
    const names = Object.keys(c.sources);
    return {
      rate: round2(this.quoteFrom(c.market)),
      market: round2(c.market),
      source: `median(${names.join(',')})${age > this.refreshMs * 2 ? ' stale' : ''}`,
      at: new Date(c.at).toISOString(),
      age_s: Math.round(age / 1000),
    };
  }

  /** Текущий рыночный курс без похода в сеть (для пересчёта поздних платежей). null, если неизвестен. */
  peek() {
    if (this.fixedRate) return this.fixedRate;
    return this.cache && this.now() - this.cache.at <= this.maxAgeMs ? round2(this.cache.market) : null;
  }

  status() {
    const c = this.cache;
    return {
      fiat: this.fiat,
      mode: this.fixedRate ? 'fixed' : 'live',
      market: this.fixedRate ?? (c ? round2(c.market) : null),
      rate: this.fixedRate ?? (c ? round2(this.quoteFrom(c.market)) : null),
      markupPct: this.markupPct,
      sources: c?.sources ? Object.fromEntries(Object.entries(c.sources).map(([k, v]) => [k, round2(v)])) : {},
      dropped: c?.dropped ?? [],
      updatedAt: c ? new Date(c.at).toISOString() : null,
      ageS: c ? Math.round((this.now() - c.at) / 1000) : null,
      fresh: !!this.fixedRate || (!!c && this.now() - c.at <= this.maxAgeMs),
      lastError: this.lastError,
    };
  }
}

const round2 = (x) => Math.round(x * 100) / 100;
