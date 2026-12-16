import express from 'express';
import QRCode from 'qrcode';
import { authMiddleware, requireRole } from './auth.js';
import { HttpError } from './errors.js';
import { formatZec } from './zcash/zip321.js';
import { mountDisplayStaff } from './display.js';

const startOfDay = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
};

export async function withQr(order) {
  if (!order) return order;
  const qr = await QRCode.toDataURL(order.payment_uri, { margin: 1, width: 560, errorCorrectionLevel: 'Q' });
  return { ...order, qr };
}

export function createApi({ cafe, config, watcher, rates }) {
  const r = express.Router();
  const staff = requireRole('owner', 'barista');
  const books = requireRole('owner', 'accountant');
  const owner = requireRole('owner');
  const anyRole = requireRole('owner', 'barista', 'accountant');

  r.use(express.json({ limit: '64kb' }));
  r.use(authMiddleware({ cafe, config }));

  r.get('/me', (req, res) => {
    res.json({
      user: { id: req.user.id, first_name: req.user.first_name, username: req.user.username },
      role: req.role,
      cafe: {
        name: config.cafeName,
        fiat: config.fiat,
        network: config.zcash.network,
        provider: config.zcash.provider,
        address: config.zcash.address,
        dev: config.devAuth,
      },
    });
  });

  // ----- Меню -----
  r.get('/menu', anyRole, (req, res) => {
    res.json(cafe.listMenu({ all: req.role === 'owner' && req.query.all === '1' }));
  });
  r.post('/menu', owner, (req, res) => res.json(cafe.addMenuItem(req.body)));
  r.put('/menu/:id', owner, (req, res) => res.json(cafe.updateMenuItem(req.params.id, req.body)));

  // ----- Заказы -----
  r.post('/orders', staff, async (req, res) => {
    const order = await cafe.createOrder({ items: req.body?.items, baristaId: req.user.id });
    res.status(201).json(await withQr(order));
  });

  r.get('/orders', anyRole, (req, res) => {
    const opts = { status: req.query.status || undefined, limit: req.query.limit };
    if (req.role === 'barista') opts.since = startOfDay(); // бариста видит только текущую смену
    res.json(cafe.listOrders(opts));
  });

  r.get('/orders/:id', anyRole, async (req, res) => {
    const order = cafe.getOrder(req.params.id);
    // Бариста видит только заказы текущей смены — как и в списке заказов.
    if (!order || (req.role === 'barista' && order.created_at < startOfDay())) throw new HttpError(404, 'Заказ не найден');
    res.json(await withQr(order));
  });

  r.post('/orders/:id/cancel', staff, (req, res) => {
    const order = cafe.getOrder(req.params.id);
    if (!order || (req.role === 'barista' && order.created_at < startOfDay())) throw new HttpError(404, 'Заказ не найден');
    res.json(cafe.cancelOrder(req.params.id));
  });

  // Демо без сети: «клиент отправил платёж». Платёж идёт через тот же конвейер, что и настоящий:
  // мемпул → подтверждения → «оплачен». kind: full | under | over | nomemo
  r.post('/orders/:id/simulate', staff, async (req, res) => {
    if (config.zcash.provider !== 'mock') throw new HttpError(404, 'Доступно только в режиме mock');
    const order = cafe.getOrder(req.params.id);
    if (!order) throw new HttpError(404, 'Заказ не найден');
    const kind = req.body?.kind || 'full';
    const left = order.remaining_zat || order.amount_zat;
    const zat = { full: left, under: Math.floor(left / 2 / 1000) * 1000 || 1000, over: left + 50_000, nomemo: left }[kind];
    if (!zat) throw new HttpError(400, 'kind: full | under | over | nomemo');
    watcher.provider.pay({ zat, memo: kind === 'nomemo' ? '' : order.memo });
    await watcher.tick();
    res.json(await withQr(cafe.getOrder(order.id)));
  });

  // ----- Курс: что сейчас покажет новый счёт -----
  r.get('/rate', anyRole, (req, res) => res.json(rates.status()));

  // ----- Состояние подключения к Zcash -----
  r.get('/zcash/status', anyRole, (req, res) => {
    res.json({
      network: config.zcash.network,
      provider: config.zcash.provider,
      lightwalletd: config.zcash.provider === 'devtool' ? config.zcash.lightwalletd : null,
      minConf: config.zcash.minConf,
      ...watcher.status,
    });
  });

  // ----- Отчёты (бухгалтер / владелец) -----
  const period = (q) => {
    const days = Math.max(1, Math.min(Number(q.days) || 1, 366));
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - (days - 1));
    return { from: from.toISOString() };
  };

  r.get('/payments', books, (req, res) => {
    res.json(cafe.listPayments({ unmatchedOnly: req.query.unmatched === '1', limit: req.query.limit }));
  });

  r.get('/report', books, (req, res) => res.json(cafe.report(period(req.query))));

  r.get('/report.csv', books, (req, res) => {
    const rep = cafe.report(period(req.query));
    const rows = [['paid_at', 'code', `total_${rep.fiat}`, 'rate', 'rate_source', 'amount_zec', 'received_zec', 'paid_rate', `fx_diff_${rep.fiat}`, 'late', 'txid']];
    for (const p of rep.payments) {
      rows.push([p.paid_at, p.code, p.total_fiat, p.rate, p.rate_source, formatZec(p.amount_zat), formatZec(p.received_zat),
        p.paid_rate ?? '', p.fx_diff_fiat ?? '', p.paid_late ? 1 : 0, p.txid]);
    }
    res.type('text/csv; charset=utf-8')
      .attachment('zecbrew-report.csv')
      .send('﻿' + rows.map((r) => r.join(';')).join('\n'));
  });

  r.get('/viewing-key', books, async (req, res) => {
    const ufvk = cafe.viewingKey();
    const qr = ufvk ? await QRCode.toDataURL(ufvk, { margin: 1, width: 480, errorCorrectionLevel: 'L' }) : null;
    res.json({ ufvk, qr, network: config.zcash.network });
  });
  r.put('/viewing-key', owner, (req, res) => {
    const ufvk = String(req.body?.ufvk || '').trim();
    if (ufvk && !/^uview(test)?1[0-9a-z]+$/.test(ufvk)) throw new HttpError(400, 'Ожидается UFVK вида uview1… / uviewtest1…');
    cafe.setSetting('ufvk', ufvk);
    res.json({ ufvk: cafe.viewingKey() });
  });

  // ----- Экран клиента: ссылка и какой заказ на нём показать -----
  mountDisplayStaff(r, { cafe, config, staff, owner });

  // ----- Сотрудники (владелец) -----
  r.get('/staff', owner, (req, res) => res.json(cafe.listStaff()));
  r.post('/staff', owner, (req, res) => res.json(cafe.upsertStaff(req.body || {})));
  r.delete('/staff/:id', owner, (req, res) => {
    cafe.removeStaff(req.params.id);
    res.json({ ok: true });
  });

  r.use((err, req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: err.message || 'Ошибка сервера' });
  });

  return r;
}
