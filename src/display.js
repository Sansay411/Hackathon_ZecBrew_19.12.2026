import crypto from 'node:crypto';
import express from 'express';
import QRCode from 'qrcode';
import { HttpError } from './errors.js';
import { withQr } from './api.js';
import { simulateDemoOrder } from './services/simulation.js';

/**
 * Экран клиента и самозаказ с телефона.
 *
 * Экран у кассы (/customer?t=…) и QR на столике (/customer?t=…&mode=order) открываются по токену кафе,
 * без входа в Telegram. Токен хранится в settings, владелец может его сменить: старые ссылки перестанут работать.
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

/** Ключ доступа к одному заказу самозаказа: без него по коду заказа нельзя подглядеть чужой счёт. */
function orderKey(cafe, token, order) {
  let secret = cafe.getSetting('self_order_secret');
  if (!secret) {
    secret = b64url(crypto.randomBytes(32));
    cafe.setSetting('self_order_secret', secret);
  }
  return b64url(crypto.createHmac('sha256', secret).update(JSON.stringify([token, order.id, order.code])).digest()).slice(0, 32);
}

const safeEq = (a, b) => {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const PUBLIC_FIELDS = [
  'code', 'status', 'phase', 'total_fiat', 'tip_fiat', 'fiat', 'rate', 'amount_zec', 'seen_zec', 'remaining_zec',
  'remaining_fiat', 'created_at', 'expires_at', 'paid_at', 'min_conf', 'payment_uri', 'qr', 'source', 'memo',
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
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return false;
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear();
    return true;
  };
}

/** Публичные маршруты: монтируются до авторизации Telegram. */
export function createPublicApi({ cafe, config, rates }) {
  const r = express.Router();
  r.use(express.json({ limit: '16kb' }));
  const allow = rateLimiter({ windowMs: 10 * 60_000, max: 6 });

  const checkToken = (req) => {
    const t = req.query.t || req.get('x-display-token');
    if (!safeEq(t, displayToken(cafe))) throw new HttpError(403, 'Ссылка экрана устарела. Попросите баристу показать новую.');
    return t;
  };

  const cafeInfo = () => ({ name: config.cafeName, fiat: config.fiat, network: config.zcash.network, demo: config.zcash.provider === 'mock' });
  const menu = () => cafe.listMenu().map(({ id, name, emoji, category, price_fiat }) => ({ id, name, emoji, category, price_fiat }));

  // Экран у кассы: меню для витрины и заказ, который бариста сейчас показывает клиенту.
  r.get('/display', async (req, res) => {
    checkToken(req);
    const id = Number(cafe.getSetting('display_order')) || null;
    const order = id ? cafe.getOrder(id) : null;
    // Экран забывает заказ через 2 минуты после оплаты/отмены, чтобы не висел чужой чек.
    const stale = order && order.status !== 'pending' && Date.now() - new Date(order.paid_at || order.expires_at) > 120_000;
    const rt = rates?.status?.() || {};
    res.json({ cafe: cafeInfo(), rate: rt.fresh ? rt.rate : null, menu: menu(), order: order && !stale ? publicOrder(await withQr(order)) : null });
  });

  // Самозаказ с телефона клиента.
  r.post('/orders', async (req, res) => {
    const token = checkToken(req);
    if (!allow(req.ip)) throw new HttpError(429, 'Слишком много заказов подряд. Подойдите к баристе.');
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 20) : [];
    const order = await cafe.createOrder({ items, tipFiat: req.body?.tip_fiat, source: 'self' });
    res.status(201).json({ ...publicOrder(await withQr(order)), key: orderKey(cafe, token, order) });
  });

  r.get('/orders/:code', async (req, res) => {
    const token = checkToken(req);
    const order = cafe.getOrderByCode(req.params.code);
    if (!order || order.source !== 'self' || !safeEq(req.query.k, orderKey(cafe, token, order))) throw new HttpError(404, 'Заказ не найден');
    res.json(publicOrder(await withQr(order)));
  });

  // Демо без сети: «клиент оплатил» прямо с экрана самозаказа (только mock).
  r.post('/orders/:code/simulate', async (req, res) => {
    const token = checkToken(req);
    if (config.zcash.provider !== 'mock') throw new HttpError(404, 'Доступно только в режиме mock');
    const order = cafe.getOrderByCode(req.params.code);
    if (!order || order.source !== 'self' || !safeEq(req.query.k, orderKey(cafe, token, order))) throw new HttpError(404, 'Заказ не найден');
    const updated = await simulateDemoOrder({ cafe, watcher: req.app.locals.watcher, id: order.id });
    res.json(publicOrder(await withQr(updated)));
  });

  r.use((err, req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.message || 'Ошибка сервера' });
  });
  return r;
}

/** Маршруты сотрудников для экрана клиента: подключаются в основной API после авторизации. */
export function mountDisplayStaff(r, { cafe, config, staff, owner }) {
  const link = (t) => ({
    token: t,
    display_url: `${config.publicUrl}/customer?t=${t}`,
    order_url: `${config.publicUrl}/customer?t=${t}&mode=order`,
  });
  r.get('/display', staff, async (req, res) => {
    const l = link(displayToken(cafe));
    // QR для столика: гость сканирует камерой телефона и заказывает сам.
    const order_qr = await QRCode.toDataURL(l.order_url, { margin: 1, width: 420, errorCorrectionLevel: 'M' });
    res.json({ ...l, order_qr, order_id: Number(cafe.getSetting('display_order')) || null });
  });
  r.post('/display/show', staff, (req, res) => {
    const id = req.body?.order_id == null ? '' : String(Number(req.body.order_id) || '');
    if (id) {
      const order = cafe.getOrder(id);
      // На общий экран можно вывести только тот чек, который доступен сотруднику в /orders/:id.
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (!order || (req.role === 'barista' && order.created_at < today.toISOString())) {
        throw new HttpError(404, 'Заказ не найден');
      }
    }
    cafe.setSetting('display_order', id);
    res.json({ order_id: Number(id) || null });
  });
  r.post('/display/rotate', owner, (req, res) => res.json(link(displayToken(cafe, { rotate: true }))));
}
