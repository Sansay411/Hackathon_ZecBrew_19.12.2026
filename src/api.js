import express from 'express';
import QRCode from 'qrcode';
import { authMiddleware, devStaff, requireRole } from './auth.js';
import { HttpError } from './errors.js';
import { formatZec } from './zcash/zip321.js';
import { mountDisplayStaff } from './display.js';
import { simulateDemoOrder } from './services/simulation.js';

// Both the Telegram API and the QR endpoints return private, short-lived data.
export function privateResponse(_req, res, next) {
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
  next();
}

export function apiError(err, _req, res, next) {
  if (res.headersSent) return next(err);
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 500;
  // Only service-level client errors are suitable for display. Driver and parser
  // messages may contain request payloads, local paths and connection details.
  if (err instanceof HttpError && status < 500) return res.status(status).json({ error: err.message });
  const error = status === 503 ? 'Сервис временно недоступен. Проверьте курс и синхронизацию.'
    : status >= 500 ? 'Ошибка сервера' : status === 413 ? 'Слишком большой запрос' : 'Неверный запрос';
  res.status(status).json({ error });
}

export function checkedItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 20) throw new HttpError(400, 'В заказе от 1 до 20 позиций');
  const ids = new Set();
  return items.map((item) => {
    const { id, qty } = item ?? {};
    if (!Number.isSafeInteger(id) || id < 1 || ids.has(id) || !Number.isSafeInteger(qty) || qty < 1 || qty > 99) {
      throw new HttpError(400, 'Укажите неповторяющиеся позиции и целое количество от 1 до 99');
    }
    ids.add(id);
    return { id, qty };
  });
}

function positiveInt(value, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value <= 0 || value > max) throw new HttpError(400, 'Неверное целое число');
  return value;
}

function fieldText(value, max, emptyOK = false) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f]/u.test(value) || (!emptyOK && !value.trim())) {
    throw new HttpError(400, 'Проверьте текстовое поле');
  }
  return value.trim();
}

function menuFields(body, patch = false) {
  if (!body || Array.isArray(body) || typeof body !== 'object') throw new HttpError(400, 'Нужны данные позиции');
  const fields = {};
  if (!patch || body.name !== undefined) fields.name = fieldText(body.name, 80);
  if (body.category !== undefined) fields.category = fieldText(body.category, 40);
  if (body.emoji !== undefined) fields.emoji = fieldText(body.emoji, 16, true);
  if (!patch || body.price_fiat !== undefined) {
    const price = body.price_fiat;
    if (!['number', 'string'].includes(typeof price) || !/^\d{1,8}(\.\d{1,2})?$/.test(price) || !(Number(price) > 0)) {
      throw new HttpError(400, 'Цена должна быть положительной, до двух знаков после запятой');
    }
    fields.price_fiat = Number(price);
  }
  if (patch && body.active !== undefined) {
    if (![true, false, 1, 0].includes(body.active)) throw new HttpError(400, 'Неверное значение доступности');
    fields.active = Boolean(body.active);
  }
  if (!Object.keys(fields).length) throw new HttpError(400, 'Нет полей для изменения');
  return fields;
}

function staffOrder(order, role) {
  // Telegram routing IDs and full incoming wallet notes do not belong on the till.
  const { chat_id, message_id, barista_id, ...out } = order;
  if (role === 'barista' && out.payments) {
    out.payments = out.payments.map(({ txid, pool, zat, zec, match, confirmations, height, seen_at }) =>
      ({ txid, pool, zat, zec, match, confirmations, height, seen_at }));
  }
  return out;
}

export function csvCell(value) {
  let text = String(value ?? '');
  // Escape spreadsheet formulas in textual cells only. Negative numeric FX values stay numeric.
  if (typeof value === 'string' && /^\s*[=+\-@]/u.test(text)) text = "'" + text;
  return /[",;\n\r]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

const startOfDay = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
};

export async function withQr(order) {
  if (!order) return order;
  if (!order.payment_uri) return { ...order, qr: null };
  const qr = await QRCode.toDataURL(order.payment_uri, { margin: 1, width: 560, errorCorrectionLevel: 'Q' });
  return { ...order, qr };
}

export function createApi({ cafe, config, watcher, rates }) {
  const r = express.Router();
  const staff = requireRole('owner', 'barista');
  const books = requireRole('owner', 'accountant');
  const owner = requireRole('owner');
  const anyRole = requireRole('owner', 'barista', 'accountant');

  r.use(privateResponse);
  r.use(authMiddleware({ cafe, config }));
  r.use(express.json({ limit: '16kb', inflate: false }));

  r.get('/me', (req, res) => {
    res.json({
      user: { id: req.user.id, first_name: req.user.first_name, username: req.user.username },
      role: req.role,
      cafe: {
        name: config.cafeName,
        fiat: config.fiat,
        network: config.zcash.network,
        provider: config.zcash.provider,
        address: req.role === 'owner' ? config.zcash.address : undefined,
        dev: config.devAuth,
      },
    });
  });

  // ----- Меню -----
  r.get('/menu', anyRole, (req, res) => {
    res.json(cafe.listMenu({ all: req.role === 'owner' && req.query.all === '1' }));
  });
  r.post('/menu', owner, (req, res) => res.json(cafe.addMenuItem(menuFields(req.body))));
  r.put('/menu/:id', owner, (req, res) => res.json(cafe.updateMenuItem(positiveInt(req.params.id), menuFields(req.body, true))));

  // ----- Заказы -----
  r.post('/orders', staff, async (req, res) => {
    const order = await cafe.createOrder({ items: checkedItems(req.body?.items), baristaId: req.user.id });
    res.status(201).json(await withQr(staffOrder(order, req.role)));
  });

  r.get('/orders', anyRole, (req, res) => {
    const { status, limit } = req.query;
    if (status !== undefined && !['pending', 'paid', 'cancelled', 'expired'].includes(status)) throw new HttpError(400, 'Неверный статус');
    const opts = { status, limit: limit === undefined ? 50 : positiveInt(limit, 500) };
    if (req.role === 'barista') opts.since = startOfDay(); // бариста видит только текущую смену
    res.json(cafe.listOrders(opts).map((o) => staffOrder(o, req.role)));
  });

  r.get('/orders/:id', anyRole, async (req, res) => {
    const order = cafe.getOrder(positiveInt(req.params.id));
    // Бариста видит только заказы текущей смены — как и в списке заказов.
    if (!order || (req.role === 'barista' && order.created_at < startOfDay())) throw new HttpError(404, 'Заказ не найден');
    res.json(await withQr(staffOrder(order, req.role)));
  });

  r.post('/orders/:id/cancel', staff, (req, res) => {
    const order = cafe.getOrder(positiveInt(req.params.id));
    if (!order || (req.role === 'barista' && order.created_at < startOfDay())) throw new HttpError(404, 'Заказ не найден');
    res.json(staffOrder(cafe.cancelOrder(order.id), req.role));
  });

  // Демо без сети: «клиент отправил платёж». Платёж идёт через тот же конвейер, что и настоящий:
  // мемпул → подтверждения → «оплачен». kind: full | under | over | nomemo
  r.post('/orders/:id/simulate', staff, async (req, res) => {
    if (config.zcash.provider !== 'mock') throw new HttpError(404, 'Доступно только в режиме mock');
    const order = cafe.getOrder(positiveInt(req.params.id));
    if (!order || (req.role === 'barista' && order.created_at < startOfDay())) throw new HttpError(404, 'Заказ не найден');
    const updated = await simulateDemoOrder({ cafe, watcher, id: order.id, kind: req.body?.kind ?? 'full' });
    res.json(await withQr(staffOrder(updated, req.role)));
  });

  // ----- Курс: что сейчас покажет новый счёт -----
  r.get('/rate', anyRole, (req, res) => {
    const { lastError, ...quote } = rates.status();
    res.json({ ...quote, lastError: lastError ? 'Курс не обновлён' : null });
  });

  // ----- Состояние подключения к Zcash -----
  r.get('/zcash/status', anyRole, (req, res) => {
    res.json({
      network: config.zcash.network,
      provider: config.zcash.provider,
      lightwalletd: req.role === 'owner' && config.zcash.provider === 'devtool' ? config.zcash.lightwalletd : null,
      minConf: config.zcash.minConf,
      paymentReady: cafe.paymentAvailable(),
      lastSyncAt: watcher.status.lastSyncAt ?? null,
      tip: watcher.status.tip ?? null,
      lastError: watcher.status.lastError ? 'Нет синхронизации с сетью' : null,
    });
  });

  // ----- Отчёты (бухгалтер / владелец) -----
  const period = (q) => {
    const days = q.days === undefined ? 1 : positiveInt(q.days, 366);
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - (days - 1));
    return { from: from.toISOString() };
  };

  r.get('/payments', books, (req, res) => {
    const { unmatched, limit } = req.query;
    if (unmatched !== undefined && !['0', '1'].includes(unmatched)) throw new HttpError(400, 'Неверный фильтр');
    res.json(cafe.listPayments({ unmatchedOnly: unmatched === '1', limit: limit === undefined ? 200 : positiveInt(limit, 1000) }));
  });

  r.get('/report', books, (req, res) => {
    const report = cafe.report(period(req.query));
    for (const key of ['payments', 'attention']) report[key] = report[key].map((o) => staffOrder(o, req.role));
    res.json(report);
  });

  r.get('/report/reconciliation.csv', books, (req, res) => {
    const rep = cafe.report(period(req.query)).reconciliation;
    const fields = ['code', 'txid', 'pool', 'output_index', 'zat', 'zec', 'memo', 'height', 'confirmations', 'match', 'status', 'explorer_url'];
    const rows = [['provider', 'network', 'synced_at', ...fields]];
    for (const row of rep?.rows ?? []) rows.push([rep.source, rep.network, rep.synced_at, ...fields.map((field) => row[field])]);
    res.type('text/csv; charset=utf-8').attachment('zecbrew-reconciliation.csv')
      .send('\uFEFF' + rows.map(row => row.map(csvCell).join(';')).join('\r\n'));
  });

  r.get('/report.csv', books, (req, res) => {
    const rep = cafe.report(period(req.query));
    const rows = [['paid_at', 'code', `total_${rep.fiat}`, 'rate', 'rate_source', 'amount_zec', 'received_zec', 'paid_rate', `fx_diff_${rep.fiat}`, 'late', 'txid']];
    for (const p of rep.payments) {
      rows.push([p.paid_at, p.code, p.total_fiat, p.rate, p.rate_source, formatZec(p.amount_zat), formatZec(p.received_zat),
        p.paid_rate ?? '', p.fx_diff_fiat ?? '', p.paid_late ? 1 : 0, p.txid]);
    }
    res.type('text/csv; charset=utf-8')
      .attachment('zecbrew-report.csv')
      .send('﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\n'));
  });

  // A viewing key can reveal the entire shop history. Do not copy it to a
  // browser, a Telegram chat, a QR or SQLite, even for an authenticated owner.
  r.get('/viewing-key', books, (_req, res) => {
    res.json({ managed: true, configured: Boolean(config.zcash.ufvk), ufvk: null, qr: null, network: config.zcash.network });
  });
  r.put('/viewing-key', owner, (_req, res) => {
    res.status(403).json({ error: 'Ключ просмотра настраивается только на сервере' });
  });

  // ----- Экран клиента: ссылка и какой заказ на нём показать -----
  mountDisplayStaff(r, { cafe, config, staff, owner });

  // ----- Сотрудники (владелец) -----
  const fixtures = config.devAuth ? devStaff : [];
  function mutableStaffId(req, id) {
    id = positiveInt(id);
    if (id === req.user.id || config.ownerIds.includes(id) || fixtures.some((s) => s.tg_id === id)) {
      throw new HttpError(403, 'Свою или закреплённую роль нельзя менять через кассу');
    }
    return id;
  }
  r.get('/staff', owner, (req, res) => {
    const rows = cafe.listStaff().filter((s) => !fixtures.some((d) => d.tg_id === s.tg_id));
    res.json([...fixtures, ...rows.map((s) => config.ownerIds.includes(s.tg_id) ? { ...s, role: 'owner', fixed: true } : s)]);
  });
  r.post('/staff', owner, (req, res) => {
    const id = mutableStaffId(req, req.body?.tg_id);
    const { name = '', role } = req.body;
    res.json(cafe.upsertStaff({ tg_id: id, name: fieldText(name, 80, true), role }));
  });
  r.delete('/staff/:id', owner, (req, res) => {
    cafe.removeStaff(mutableStaffId(req, req.params.id));
    res.json({ ok: true });
  });

  r.use(apiError);

  return r;
}
