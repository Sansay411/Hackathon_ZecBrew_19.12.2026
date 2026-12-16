// Standalone simulator for Telegram's V8 runtime. Never calls a wallet or the
// staff API. All inputs, prices and pseudo-payments are independent of Express.
export class DemoError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const CAFE = {
  name: 'ZecBrew', fiat: 'kzt', network: 'demo', provider: 'mock', sandbox: true, dev: false,
};
const RATE = 100_000; // illustrative only; one 1,000-zatoshi step per tenge
const TTL = 86_400;
const INVOICE_MS = 15 * 60_000;
const CONFIRM_MS = 3_000;
const MAX_ORDERS = 24;
// Keep IDs and prices stable within a KV schema version. Tests compare with the
// initial café menu; no private data or runtime configuration is imported.
const MENU = [
  ['Эспрессо', 'Кофе', 900], ['Американо', 'Кофе', 1100],
  ['Капучино', 'Кофе', 1400], ['Латте', 'Кофе', 1500],
  ['Флэт уайт', 'Кофе', 1600], ['Раф', 'Кофе', 1700],
  ['Матча латте', 'Не кофе', 1800], ['Какао', 'Не кофе', 1300],
  ['Круассан', 'Еда', 1200], ['Чизкейк', 'Еда', 1900],
].map(([name, category, price_fiat], i) => ({ name, category, price_fiat, id: i + 1, active: 1 }));

const iso = (ms) => new Date(ms).toISOString();
const zec = (zat) => (zat / 1e8).toFixed(8).replace(/\.?0+$/, '');
const fiat = (zat) => Math.round(zat * RATE / 1e6) / 100;
const invalid = () => { throw new DemoError('BAD_INPUT', 'Проверь состав заказа и повтори.'); };
const denied = () => { throw new DemoError('UNAVAILABLE', 'Действие недоступно.'); };
const cartTotal = (items) => items.reduce((sum, [id, qty]) => sum + MENU[id - 1].price_fiat * qty, 0);

function cart(items) {
  if (!Array.isArray(items) || !items.length || items.length > MENU.length) invalid();
  const ids = new Set();
  return items.map((item) => {
    const { id, qty } = item || {};
    if (!Number.isInteger(id) || !MENU[id - 1] || ids.has(id) ||
        !Number.isInteger(qty) || qty < 1 || qty > 99) invalid();
    ids.add(id);
    return [id, qty];
  });
}

// Confirmation is a function of the server clock. Reading or refreshing the
// invoice never creates new writes or requires timers in a V8 isolate.
function invoice(record, now, detail = true) {
  const { id, items, notes, cancelled, created, no } = record;
  const code = 'DEMO-' + String(no).padStart(3, '0');
  const total = cartTotal(items);
  const amount = Math.ceil(total * 100_000 / RATE) * 1000;
  const expires = created + INVOICE_MS;
  const seen = notes.reduce((sum, note) => sum + note.zat, 0);
  const confirmed = notes.filter((note) => note.at + CONFIRM_MS <= now);
  const received = confirmed.reduce((sum, note) => sum + note.zat, 0);
  const remaining = Math.max(amount - seen, 0);
  const extra = Math.max(seen - amount, 0);
  let status = 'pending';
  let phase = 'awaiting';
  if (cancelled) {
    status = 'cancelled';
    phase = seen ? 'cancelled_paid' : 'cancelled';
  } else if (received >= amount) {
    status = phase = 'paid';
  } else if (seen >= amount) {
    phase = 'confirming';
  } else if (now >= expires) {
    status = 'expired';
    phase = seen ? 'expired_partial' : 'expired';
  } else if (seen) {
    phase = 'underpaid';
  }
  const base = {
    id, code, status, phase, demo: true, source: 'till', fiat: CAFE.fiat,
    created_at: iso(created), expires_at: iso(expires), total_fiat: total,
    amount_zat: amount, amount_zec: zec(amount), seen_zat: seen, seen_zec: zec(seen),
    paid_at: status === 'paid' ? iso(notes[notes.length - 1].at + CONFIRM_MS) : null,
  };
  if (!detail) return base;
  const memo = 'ZecBrew ' + code;
  return {
    ...base, memo, min_conf: 1, rate: RATE, rate_source: 'demo', received_zat: received,
    remaining_zat: remaining, remaining_zec: zec(remaining), remaining_fiat: fiat(remaining),
    seen_fiat: fiat(seen), overpaid_zat: extra, overpaid_zec: zec(extra), overpaid_fiat: fiat(extra),
    items: items.map(([item_id, qty]) => ({ ...MENU[item_id - 1], item_id, qty })),
    payments: notes.map((note, i) => ({
      txid: code + '-' + (i + 1), pool: 'Без списаний', zat: note.zat, zec: zec(note.zat),
      confirmations: Number(note.at + CONFIRM_MS <= now), seen_at: iso(note.at),
      match: note.kind === 'nomemo' ? 'amount' : 'memo', memo: note.kind === 'nomemo' ? '' : memo,
    })),
  };
}

function mutate(orders, route, body, requestId, now) {
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,48}$/.test(requestId)) invalid();
  // Replayed submissions must not generate extra orders or duplicate payments.
  for (const prior of orders) {
    const note = prior.notes.find((n) => n.requestId === requestId);
    const create = prior.requestId === requestId;
    if (!note && !create && prior.cancelled !== requestId) continue;
    const same = create
      ? route === '/orders' && JSON.stringify(cart(body?.items)) === JSON.stringify(prior.items)
      : note ? route === '/orders/' + prior.id + '/simulate' && note.kind === body?.kind
        : route === '/orders/' + prior.id + '/cancel';
    if (!same) invalid();
    return { result: invoice(prior, now) };
  }
  const next = orders.slice();
  let row;
  if (route === '/orders') {
    row = {
      id: Math.max(now, (orders[0]?.id || 0) + 1), no: (orders[0]?.no || 0) + 1,
      created: now, requestId, items: cart(body?.items), notes: [],
    };
    next.unshift(row);
    if (next.length > MAX_ORDERS) {
      // Never evict an unpaid invoice that may be open in another Telegram client.
      let i = next.length - 1;
      while (i > 0 && invoice(next[i], now, false).status === 'pending') i--;
      if (i === 0) throw new DemoError('LIMIT', 'Закрой один из 24 открытых счетов.');
      next.splice(i, 1);
    }
  } else {
    const match = /^\/orders\/(\d+)\/(cancel|simulate)$/.exec(route);
    if (!match) denied();
    const i = orders.findIndex((o) => o.id === Number(match[1]));
    if (i < 0) throw new DemoError('NOT_FOUND', 'Заказ не найден.');
    const order = invoice(orders[i], now);
    if (order.status !== 'pending' || order.phase === 'confirming') {
      throw new DemoError('CLOSED', 'Счёт уже закрыт или подтверждается.');
    }
    row = { ...orders[i] };
    if (match[2] === 'cancel') {
      row.cancelled = requestId;
    } else {
      const kind = body?.kind;
      if (!['under', 'full', 'nomemo', 'over'].includes(kind)) invalid();
      if (row.notes.length && kind !== 'full') invalid();
      if (kind === 'nomemo' && orders.some((entry, j) => {
        if (i === j) return false;
        const other = invoice(entry, now);
        return other.phase === 'awaiting' && other.amount_zat === order.amount_zat;
      })) throw new DemoError('AMBIGUOUS', 'Два счёта на одну сумму. Выбери оплату с memo.');
      const left = order.remaining_zat;
      const zat = kind === 'under' ? Math.floor(left / 2000) * 1000 : kind === 'over' ? left + 50_000 : left;
      const at = Math.max(now, row.created, row.notes[0]?.at ?? 0);
      row.notes = [...row.notes, { requestId, at, zat, kind }];
    }
    next[i] = row;
  }
  return { next, result: invoice(row, now) };
}

export async function runDemo(kv, user, input, now = Date.now()) {
  if (!Number.isSafeInteger(user?.id) || user.id < 1 || user.is_bot) {
    throw new DemoError('AUTH', 'Открой кофейню через Telegram.');
  }
  const { path, method, body, requestId } = input || {};
  if (typeof path !== 'string' || path.length > 96) denied();
  if (method === 'GET') {
    if (path === '/me') return { user: { id: user.id }, role: 'demo', cafe: CAFE };
    if (path === '/menu') return MENU;
    if (path === '/rate') return { fresh: true, mode: 'fixed', rate: RATE, sources: {}, demo: true };
  } else if (method !== 'POST') denied();
  if (!/^\/orders(?:$|[/?])/.test(path)) denied();

  const key = 'demo:v1:' + user.id;
  let previous = await kv.get(key, { consistent: true });
  for (let attempt = 0; attempt < 4; attempt++) {
    const orders = (previous || []).filter((o) => o.created + TTL * 1_000 > now);
    if (method === 'GET') {
      const list = /^\/orders(?:\?(?:limit=\d{1,3}&?)?(?:status=(pending|paid|expired|cancelled))?)?$/.exec(path);
      if (list) return orders.map((o) => invoice(o, now, false)).filter((o) => !list[1] || o.status === list[1]);
      const match = /^\/orders\/(\d+)$/.exec(path);
      if (!match) denied();
      const row = orders.find((o) => o.id === Number(match[1]));
      if (!row) throw new DemoError('NOT_FOUND', 'Заказ не найден.');
      return invoice(row, now);
    }
    const { next, result } = mutate(orders, path, body, requestId, now);
    if (!next) return result;
    const swap = await kv.compareAndSwap(key, previous, next, { ttl: TTL });
    if (swap.ok) return result;
    previous = swap.value;
  }
  throw new DemoError('BUSY', 'Смена обновилась. Попробуй ещё раз.');
}
