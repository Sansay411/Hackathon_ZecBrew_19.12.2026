import crypto from 'node:crypto';
import express from 'express';
import QRCode from 'qrcode';
import { HttpError } from './errors.js';
import { apiError, checkedItems, privateResponse, withQr } from './api.js';
import { validateInitData } from './auth.js';
import { checkout, requestKey } from './services/checkout-admission.js';
import { shopPeriodStart } from './services/orders.js';
import { guestMode, isBlocked, openOrders, OPEN_LIMIT, OPEN_TOTAL, seeGuest } from './services/guests.js';

/**
 * Экран клиента и самозаказ с телефона.
 *
 * Экран кассы и самозаказ на столике открываются без входа в Telegram, с разными токенами.
 * Владелец меняет оба токена одной операцией. QR меню не открывает чужой текущий счёт.
 * Клиент видит только публичные поля заказа: позиции, сумму, QR и статус. Ни txid, ни ID сотрудников, ни чатов.
 */

const b64url = (buf) => buf.toString('base64url');

export function displayToken(cafe, { rotate = false } = {}) {
  let t = cafe.getSetting('display_token');
  if (!t || rotate) {
    t = b64url(crypto.randomBytes(18));
    cafe.setSetting('display_token', t);
  }
  return t;
}

// The menu QR and /start link must never reveal the till's display token.
// Derive the scoped token so one rotation invalidates both kinds of link.
export function selfServiceToken(cafe) {
  return crypto.createHmac('sha256', displayToken(cafe)).update('zecbrew:self-order:v1').digest('base64url');
}

/** Код столика для ссылки t.me/бот?start=table_…; меняется вместе с токенами экранов. */
export function tableCode(cafe) {
  return crypto.createHmac('sha256', displayToken(cafe)).update('zecbrew:table:v1').digest('base64url').slice(0, 24);
}

// За туннелем все запросы приходят с localhost: настоящий адрес гостя — в заголовке Cloudflare.
const clientIp = (req) => /^(127\.|::1$|::ffff:127\.)/.test(req.ip) ? req.get('cf-connecting-ip') || req.ip : req.ip;

/** Ключ доступа к одному заказу самозаказа: без него по коду заказа нельзя подглядеть чужой счёт. */
function orderKey(cafe, token, order, create = false) {
  let secret = cafe.getSetting('self_order_secret');
  if (!secret && create) {
    cafe.db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)').run('self_order_secret', b64url(crypto.randomBytes(32)));
    secret = cafe.getSetting('self_order_secret');
  }
  if (!secret) return null;
  return b64url(crypto.createHmac('sha256', secret).update(JSON.stringify([token, order.id, order.code])).digest()).slice(0, 32);
}
// Never depend on the rotating table/menu credential when issuing a new read-only receipt.
const receiptKey = (cafe, order, create) => orderKey(cafe, 'zecbrew:guest-receipt:v2', order, create);

const safeEq = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || a.length > 128) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const PUBLIC_FIELDS = [
  'code', 'status', 'phase', 'total_fiat', 'tip_fiat', 'fiat', 'rate', 'amount_zec', 'seen_zec', 'remaining_zec',
  'remaining_fiat', 'created_at', 'expires_at', 'paid_at', 'min_conf', 'payment_ready', 'payment_uri', 'qr', 'qr_art', 'source', 'memo',
];

export function publicOrder(o) {
  if (!o) return null;
  const out = {};
  for (const k of PUBLIC_FIELDS) out[k] = o[k] ?? null;
  out.items = (o.items || []).map(({ item_id, name, emoji, qty, price_fiat }) => ({ item_id, name, emoji, qty, price_fiat }));
  // Сколько подтверждений набрал самый «молодой» платёж: для полосы прогресса на экране.
  out.confirmations = o.payments?.length ? Math.min(...o.payments.map((p) => p.confirmations)) : 0;
  out.in_mempool = Boolean(o.payments?.length);
  return out;
}

/** Простой лимит на IP: самозаказ открыт без входа, поэтому не даём завалить кассу счетами. */
function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    if (!hits.has(key) && hits.size >= 5000) {
      for (const [stored, times] of hits) if (now - times[times.length - 1] >= windowMs) hits.delete(stored);
      if (hits.size >= 5000) return false;
    }
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return false;
    list.push(now);
    hits.set(key, list);
    return true;
  };
}

/** Публичные маршруты: монтируются до авторизации Telegram. */
export function createPublicApi({ cafe, config, rates }) {
  const r = express.Router();
  r.use(privateResponse);
  r.use(express.json({ limit: '16kb', inflate: false }));
  const held = new Map();
  let heldTotal = 0;
  const allow = rateLimiter({ windowMs: 10 * 60_000, max: 6 });

  const checkToken = (req) => {
    const t = req.query.t ?? req.get('x-display-token');
    if (!safeEq(t, displayToken(cafe)) && !safeEq(t, selfServiceToken(cafe))) throw new HttpError(403, 'Ссылка экрана устарела. Попросите баристу показать новую.');
    return t;
  };

  const cafeInfo = () => ({ name: config.cafeName, fiat: config.fiat, network: config.zcash.network, });
  const menu = () => cafe.listMenu().map(({ id, name, emoji, category, price_fiat }) => ({ id, name, emoji, category, price_fiat }));

  // Открытая витрина сайта: меню, курс и высота сети. Без заказов, адресов и токенов.
  r.get('/storefront', (req, res) => {
    const rt = rates?.status?.() || {};
    const w = req.app.locals.watcher;
    res.json({
      cafe: cafeInfo(), menu: menu(), rate: rt.fresh ? rt.rate : null,
      chain: { tip: w?.status?.tip ?? null, synced: Boolean(w?.readyForPayment?.()), provider: config.zcash.provider === 'mock' ? 'none' : config.zcash.provider },
    });
  });

  // Экран у кассы: меню для витрины и заказ, который бариста сейчас показывает клиенту.
  r.get('/display', async (req, res) => {
    const token = checkToken(req);
    const id = safeEq(token, displayToken(cafe)) ? Number(cafe.getSetting('display_order')) : null;
    const order = id ? cafe.getOrder(id) : null;
    // Экран забывает заказ через 2 минуты после оплаты/отмены, чтобы не висел чужой чек.
    const stale = order && (order.status === 'cancelled' || (order.status !== 'pending' && Date.now() - Date.parse(order.paid_at || order.expires_at) > 120_000));
    const rt = rates?.status?.() || {};
    res.json({ cafe: cafeInfo(), rate: rt.fresh ? rt.rate : null, menu: menu(), self_order: guestMode(cafe) !== 'closed',
      order: order && !stale ? publicOrder(await withQr(order)) : null });
  });

  // A missing Telegram credential means browser mode; a provided, invalid credential never does.
  r.post('/orders', async (req, res) => {
    const token = req.query.t ?? req.get('x-display-token');
    if (typeof token !== 'string' || !token || token.length > 128) return res.status(403).json({ error: 'Нужна ссылка на меню' });
    const header = req.get('authorization');
    const guest = header?.startsWith('tma ') ? validateInitData(header.slice(4), config.botToken) : null;
    if (header !== undefined && !guest) return res.status(401).json({ reason: 'reopen', error: 'Откройте Mini App заново: сеанс Telegram истёк.' });
    const items = checkedItems(req.body?.items);
    const { tip_fiat: tipFiat = 0 } = req.body;
    if (!Number.isSafeInteger(tipFiat) || tipFiat < 0) throw new HttpError(400, 'Чаевые должны быть целыми и неотрицательными');
    const key = requestKey(req);
    const scope = guest ? 'self:tg:' + guest.id : 'self:table:' + token;
    const refused = (status, reason, message) => Object.assign(new HttpError(status, message), { guestReason: reason });
    const check = (includeHeld = false) => {
      checkToken(req);
      if (guestMode(cafe) === 'closed') throw refused(403, 'closed', 'Самозаказ выключен. Закажите у баристы.');
      if (guest && isBlocked(cafe, guest.id)) throw refused(403, 'blocked', 'Заказы с этого аккаунта отключены. Подойдите к баристе.');
      if (guest && openOrders(cafe, guest.id) + (includeHeld ? held.get(guest.id) || 0 : 0) >= OPEN_LIMIT)
        throw refused(409, 'open_limit', 'Сначала оплатите открытые счета.');
      if (openOrders(cafe) + (includeHeld ? heldTotal : 0) >= OPEN_TOTAL)
        throw new HttpError(429, 'Слишком много открытых заказов. Подойдите к баристе.');
    };
    try {
      const order = await checkout(cafe, { scope, key, items, tipFiat,
        admit() {
          check(true);
          if (!allow(guest ? 'tg:' + guest.id : 'ip:' + clientIp(req))) throw new HttpError(429, 'Слишком много заказов подряд.');
          if (guest) { seeGuest(cafe, guest); held.set(guest.id, (held.get(guest.id) || 0) + 1); }
          heldTotal++;
          return () => {
            heldTotal--;
            if (guest) { const n = held.get(guest.id) - 1; if (n) held.set(guest.id, n); else held.delete(guest.id); }
          };
        },
        check, create: admission => cafe.createOrder({ items, tipFiat, source: 'self', guestId: guest?.id ?? null, admission }),
      });
      res.status(201).json({ ...publicOrder(await withQr(order)), network: config.zcash.network, key: receiptKey(cafe, order, true) });
    } catch (err) {
      if (err instanceof HttpError && err.guestReason) return res.status(err.status).json({ error: err.message, reason: err.guestReason });
      throw err;
    }
  });

  r.get('/orders/:code', async (req, res) => {
    const token = req.query.t ?? req.get('x-display-token');
    const key = req.query.k ?? req.get('x-order-key');
    const order = cafe.getOrderByCode(req.params.code);
    // Legacy receipts use the originally issued link *and* order-specific read key, not the current table token.
    if (!order || order.source !== 'self' || !(safeEq(key, receiptKey(cafe, order)) ||
        (typeof token === 'string' && token.length <= 128 && safeEq(key, orderKey(cafe, token, order)))))
      throw new HttpError(404, 'Заказ не найден');
    res.json({ ...publicOrder(await withQr(order)), network: config.zcash.network });
  });

  r.use(apiError);
  return r;
}

/** Маршруты сотрудников для экрана клиента: подключаются в основной API после авторизации. */
export function mountDisplayStaff(r, { cafe, config, staff, owner, botName = () => null }) {
  const link = (t) => ({
    token: t,
    display_url: `${config.publicUrl}/customer?t=${t}`,
    order_url: `${config.publicUrl}/customer?t=${selfServiceToken(cafe)}&mode=order`,
  });
  r.get('/display', staff, async (req, res) => {
    const l = link(displayToken(cafe));
    // QR для столика: гость сканирует камерой телефона и заказывает сам.
    const order_qr = await QRCode.toDataURL(l.order_url, { margin: 1, width: 420, errorCorrectionLevel: 'M' });
    const bot = botName();
    res.json({ ...l, order_qr, table_link: bot ? `https://t.me/${bot}?start=table_${tableCode(cafe)}` : null,
      order_id: Number(cafe.getSetting('display_order')) || null });
  });
  r.post('/display/show', staff, (req, res) => {
    const value = req.body?.order_id;
    if (value !== null && (!Number.isSafeInteger(value) || value <= 0)) throw new HttpError(400, 'Неверный номер заказа');
    const id = value === null ? '' : String(value);
    if (id) {
      const order = cafe.getOrder(id);
      // На общий экран можно вывести только тот чек, который доступен сотруднику в /orders/:id.
      const today = shopPeriodStart(1, new Date(), config.shopTimeZone || 'Asia/Almaty');
      if (!order || (req.role === 'barista' && order.created_at < today)) {
        throw new HttpError(404, 'Заказ не найден');
      }
    }
    cafe.setSetting('display_order', id);
    res.json({ order_id: Number(id) || null });
  });
  r.post('/display/rotate', owner, (req, res) => res.json(link(displayToken(cafe, { rotate: true }))));
}
