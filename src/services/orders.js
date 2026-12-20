import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { tx } from '../db.js';
import { HttpError } from '../errors.js';
import { buildPaymentUri, formatZec, zatFromFiat } from '../zcash/zip321.js';
import { DevtoolAllocator } from '../zcash/diversified.js';
import { applySnapshot, reconciliationReport, sameWalletOutputs, walletSnapshot } from '../zcash/reconciliation.js';
import { attributeNote, noteKey } from '../zcash/watcher.js';

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const ROLES = ['owner', 'barista', 'accountant'];

export function genCode() {
  let s = '';
  for (const b of crypto.randomBytes(6)) s += ALPHABET[b % ALPHABET.length];
  return `ZB-${s}`;
}

const nowIso = () => new Date().toISOString();

// Business dates must be independent from the machine hosting the till.
const dayFormats = new Map();
export function shopDayKey(timestamp, timeZone = 'Asia/Almaty') {
  if (!dayFormats.has(timeZone)) dayFormats.set(timeZone, new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }));
  const parts = Object.fromEntries(dayFormats.get(timeZone).formatToParts(new Date(timestamp)).map(x => [x.type, x.value]));
  return parts.year + '-' + parts.month + '-' + parts.day;
}
export function shopPeriodStart(days = 1, now = new Date(), timeZone = 'Asia/Almaty') {
  const day = new Date(shopDayKey(now, timeZone) + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() - Math.max(0, Math.trunc(days) - 1));
  const key = day.toISOString().slice(0, 10);
  let lo = day.getTime() - 36 * 3600_000, hi = day.getTime() + 36 * 3600_000;
  // Find the first instant of this local date, including DST midnight transitions.
  while (lo < hi) {
    const at = lo + Math.floor((hi - lo) / 2);
    if (shopDayKey(at, timeZone) < key) lo = at + 1; else hi = at;
  }
  return new Date(lo).toISOString();
}

/**
 * Бизнес-логика кассы: меню, заказы, сотрудники, отчёты.
 * События: 'paid', 'payment' (частичная оплата / подтверждения / доплата сверху), 'expired', 'cancelled' — с заказом;
 *          'unmatched' — с платежом, который не удалось привязать ни к одному заказу.
 */
export class CafeService extends EventEmitter {
  constructor({ db, rates, config, allocator, paymentReady }) {
    super();
    this.db = db;
    this.rates = rates;
    this.paymentReady = paymentReady;
    this.config = config;
    this.provider = config.zcash.provider ?? 'mock';
    this.network = config.zcash.network ?? 'test';
    if (this.provider === 'devtool') this.allocator = allocator ?? new DevtoolAllocator(config.zcash);
  }

  // ---------- Меню ----------
  listMenu({ all = false } = {}) {
    const where = all ? '' : 'WHERE active = 1';
    return this.db.prepare(`SELECT * FROM menu_items ${where} ORDER BY sort, id`).all();
  }

  addMenuItem({ name, emoji = '☕', category = 'Кофе', price_fiat }) {
    if (!name || !(Number(price_fiat) > 0)) throw new HttpError(400, 'Нужны название и цена');
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO menu_items (name, emoji, category, price_fiat, sort) VALUES (?, ?, ?, ?, 999)')
      .run(String(name), String(emoji), String(category), Number(price_fiat));
    return this.db.prepare('SELECT * FROM menu_items WHERE id = ?').get(lastInsertRowid);
  }

  updateMenuItem(id, patch) {
    const cur = this.db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(id));
    if (!cur) throw new HttpError(404, 'Позиция не найдена');
    const next = { ...cur, ...pick(patch, ['name', 'emoji', 'category', 'price_fiat', 'active']) };
    if (!(Number(next.price_fiat) > 0)) throw new HttpError(400, 'Цена должна быть больше нуля');
    this.db
      .prepare('UPDATE menu_items SET name=?, emoji=?, category=?, price_fiat=?, active=? WHERE id=?')
      .run(String(next.name), String(next.emoji), String(next.category), Number(next.price_fiat), next.active ? 1 : 0, cur.id);
    return this.db.prepare('SELECT * FROM menu_items WHERE id = ?').get(cur.id);
  }

  // ---------- Сотрудники и роли ----------
  roleOf(tgId) {
    if (tgId == null) return null;
    if (this.config.ownerIds.includes(Number(tgId))) return 'owner';
    return this.db.prepare('SELECT role FROM staff WHERE tg_id = ? AND active = 1 AND grants = 1').get(Number(tgId))?.role ?? null;
  }

  listStaff() {
    // Только те, у кого есть доступ: приглашения без Telegram ID и отключённые сюда не входят.
    const rows = this.db.prepare(`SELECT tg_id, name, role, created_at FROM staff
      WHERE tg_id IS NOT NULL AND active = 1 AND grants = 1 ORDER BY role, name`).all();
    const envOwners = this.config.ownerIds
      .filter((id) => !rows.some((r) => r.tg_id === id))
      .map((id) => ({ tg_id: id, name: 'Владелец (из .env)', role: 'owner', fixed: true }));
    return [...envOwners, ...rows];
  }

  upsertStaff({ tg_id, name = '', role }) {
    if (!ROLES.includes(role)) throw new HttpError(400, `Роль: ${ROLES.join(', ')}`);
    const id = Number(tg_id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Неверный Telegram ID');
    this.db
      .prepare(
        `INSERT INTO staff (tg_id, name, role, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(tg_id) DO UPDATE SET name = excluded.name, role = excluded.role, active = 1, grants = 1`,
      )
      .run(id, String(name), role, nowIso());
    return { tg_id: id, name, role };
  }

  removeStaff(tgId) {
    this.db.prepare('DELETE FROM staff WHERE tg_id = ?').run(Number(tgId));
  }

  // ---------- Настройки ----------
  getSetting(key) {
    return this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null;
  }

  setSetting(key, value) {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value);
  }

  viewingKey() {
    return this.getSetting('ufvk') || this.config.zcash.ufvk || null;
  }

  // Закрепляем кассу за проверенным кошельком только внутри транзакции после успешного
  // generate-address или sync. Иначе пустой снимок другого UFVK выглядел бы как откат сети.
  #bindWallet() {
    const key = 'devtool_wallet_fingerprint';
    const ufvk = this.config.zcash.ufvk;
    if (!ufvk) throw new HttpError(503, 'Для привязки кассы нужен UFVK');
    const digest = crypto.createHash('sha256').update(this.network + ':' + ufvk).digest('hex');
    this.db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, digest);
    if (this.getSetting(key) !== digest) {
      throw new HttpError(503, 'Эта база кассы привязана к другому кошельку. Укажите отдельный DB_PATH.');
    }
  }

  paymentAvailable() {
    return this.provider === 'mock' || this.paymentReady?.() === true;
  }

  #ensurePaymentReady() {
    if (!this.paymentAvailable()) throw new HttpError(503, 'Касса сверяется с сетью. Не оплачивайте счёт, пока не появится QR.');
  }

  // ---------- Заказы ----------
  async createOrder({ items, baristaId = null, chatId = null, tipFiat = 0, source = 'till', guestId = null, admission }) {
    const existingId = admission?.existing();
    if (existingId != null) return this.getOrder(existingId);
    if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, 'Пустой заказ');
    const menu = new Map(this.listMenu().map((m) => [m.id, m]));
    const lines = [];
    let total = 0;
    for (const { id, qty } of items) {
      const m = menu.get(Number(id));
      const q = Math.floor(Number(qty));
      if (!m) throw new HttpError(400, `Нет позиции #${id}`);
      if (!(q > 0 && q <= 99)) throw new HttpError(400, 'Количество 1–99');
      total += m.price_fiat * q;
      lines.push({ ...m, qty: q });
    }
    // Чаевые: от 0 до половины чека, целыми единицами валюты. Входят в сумму счёта.
    const tip = Math.round(Number(tipFiat) || 0);
    if (tip < 0 || tip > total / 2) throw new HttpError(400, 'Чаевые: от 0 до 50% чека');
    total += tip;
    if (!['till', 'self'].includes(source)) throw new HttpError(400, 'source: till | self');
    this.#ensurePaymentReady();
    // Курс фиксируется в счёте на всё время его жизни: клиент платит ровно то, что на QR.
    const { rate, market = rate, source: rateSource, at = null } = await this.rates.get();
    const amountZat = zatFromFiat(total, rate);

    this.#ensurePaymentReady();
    // Без нового проверенного receiver нет счёта. Нельзя тихо откатиться к общему адресу.
    const address = this.allocator ? await this.allocator.next() : this.config.zcash.address;
    if (!address) throw new HttpError(500, 'Не задан ZCASH_ADDRESS');

    this.#ensurePaymentReady();
    const code = genCode();
    const memo = code; // short: every byte makes the QR denser
    const created = new Date();
    const expires = new Date(created.getTime() + this.config.orderTtlMin * 60_000);

    const id = tx(this.db, () => {
      const replay = admission?.existing();
      if (replay != null) return replay;
      admission?.check();
      if (this.allocator) this.#bindWallet();
      if (this.allocator && (address === this.config.zcash.address ||
          this.db.prepare('SELECT 1 FROM orders WHERE address = ?').get(address))) {
        throw new HttpError(503, 'Кошелёк вернул уже использованный адрес');
      }
      const { lastInsertRowid } = this.db
        .prepare(
          `INSERT INTO orders (code, barista_id, total_fiat, fiat, rate, rate_market, rate_at, rate_source, amount_zat,
             address, memo, status, created_at, expires_at, chat_id, tip_fiat, source, payment_provider, payment_network, guest_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(code, baristaId, total, this.config.fiat, rate, market, at, rateSource, amountZat, address, memo,
          created.toISOString(), expires.toISOString(), chatId, tip, source, this.provider, this.network, guestId);
      const ins = this.db.prepare(
        'INSERT INTO order_items (order_id, item_id, name, emoji, qty, price_fiat) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const l of lines) ins.run(lastInsertRowid, l.id, l.name, l.emoji, l.qty, l.price_fiat);
      admission?.record(Number(lastInsertRowid));
      return Number(lastInsertRowid);
    });
    return this.getOrder(id);
  }

  getOrder(id) {
    const o = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(id));
    if (!o) return null;
    o.items = this.db.prepare('SELECT item_id, name, emoji, qty, price_fiat FROM order_items WHERE order_id = ?').all(o.id);
    o.payments = this.db
      .prepare('SELECT txid, pool, zat, memo, match, confirmations, height, seen_at FROM payments WHERE active = 1 AND order_id = ? ORDER BY id')
      .all(o.id)
      .map((p) => ({ ...p, zec: formatZec(p.zat) }));
    return decorate(o, this.config, this.paymentAvailable());
  }

  getOrderByCode(code) {
    const row = this.db.prepare('SELECT id FROM orders WHERE code = ?').get(String(code));
    return row ? this.getOrder(row.id) : null;
  }

  listOrders({ status, baristaId, since, limit = 50 } = {}) {
    const where = [];
    const args = [];
    if (status) { where.push('status = ?'); args.push(status); }
    if (baristaId != null) { where.push('barista_id = ?'); args.push(Number(baristaId)); }
    if (since) { where.push('created_at >= ?'); args.push(since); }
    const sql = `SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
                 ORDER BY id DESC LIMIT ?`;
    return this.db.prepare(sql).all(...args, Math.min(Number(limit) || 50, 500)).map((o) => decorate(o, this.config, this.paymentAvailable()));
  }

  invalidateSnapshot() {
    this.snapshot = null;
  }

  /** Devtool передаёт полный снимок; RPC и mock работают с общим адресом и memo. */
  ingestPayments(notes, { minConf = this.config.zcash.minConf ?? 1, provider, syncedAt } = {}) {
    const previous = this.snapshot;
    this.invalidateSnapshot();
    if ((provider && provider !== this.provider) || (this.provider === 'devtool' && !provider)) {
      throw new Error('Провайдер платежей не совпадает с настройкой кассы');
    }
    const snapshot = this.provider === 'devtool' ? walletSnapshot(notes, minConf, syncedAt) : null;
    const touched = new Set();
    const unmatched = [];
    const events = [];
    let syncStamp = null;
    const stamp = () => this.db.prepare('SELECT total_changes() AS local').get().local + ':' +
      this.db.prepare('PRAGMA data_version').get().data_version;
    tx(this.db, () => {
      if (snapshot) {
        // Same connection: total_changes catches local writes; data_version
        // catches other connections. Inspect within a read transaction so a
        // racing commit can never be stamped as already reconciled.
        if (previous && stamp() === this.syncStamp && sameWalletOutputs(previous, snapshot)) {
          syncStamp = this.syncStamp;
          return;
        }
        this.#bindWallet();
        applySnapshot(this.db, this.network, snapshot, touched, unmatched);
      } else {
        this.ingestSharedAddress(notes, touched, unmatched, provider === 'rpc');
      }
      for (const id of touched) this.recompute(id, minConf, events);
      const at = nowIso();
      this.db.prepare(`UPDATE payments SET confirmed_at=? WHERE provider=? AND network=?
        AND active=1 AND confirmations>=? AND confirmed_at IS NULL`).run(at, this.provider, this.network, minConf);
      this.db.prepare(`UPDATE payments SET confirmed_at=NULL WHERE provider=? AND network=?
        AND confirmed_at IS NOT NULL AND (active=0 OR confirmations<?)`).run(this.provider, this.network, minConf);
      if (snapshot) syncStamp = stamp();
    });
    this.snapshot = snapshot;
    this.syncStamp = syncStamp;
    for (const [event, order] of events) this.emit(event, order);
    for (const p of unmatched) this.emit('unmatched', p);
    return events.map(([, order]) => order);
  }

  ingestSharedAddress(notes, touched, unmatched, authoritative = false) {
    // z_listreceivedbyaddress(minconf=0) is a full, not incremental, listing.
    // Validate the entire reply before treating absence as a reorg.
    const present = new Set();
    if (authoritative) for (const n of notes) {
      const k = noteKey(n);
      if (present.has(k) || !/^[a-f0-9]{64}$/i.test(n.txid) || !Number.isSafeInteger(n.zat) || n.zat < 0 ||
          !Number.isSafeInteger(n.index ?? 0) || (n.index ?? 0) < 0 || !Number.isSafeInteger(n.confirmations) ||
          n.confirmations < 0 || (n.confirmations > 0 && !(Number.isSafeInteger(n.height) && n.height > 0))) {
        throw new Error('RPC: неполный или некорректный снимок поступлений');
      }
      present.add(k);
    }
    const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
    const recent = this.db.prepare('SELECT * FROM orders WHERE created_at >= ? AND payment_provider = ? AND payment_network = ? ORDER BY id DESC').all(since, this.provider, this.network);
    const find = this.db.prepare('SELECT id, order_id, confirmations, height, active, zat, memo FROM payments WHERE note_key = ? AND provider = ? AND network = ?');
    const ins = this.db.prepare(
      `INSERT INTO payments (note_key, txid, pool, output_index, zat, memo, order_id, match, confirmations, height, seen_at, provider, network)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const upd = this.db.prepare('UPDATE payments SET active = 1, confirmations = ?, height = ? WHERE id = ?');
    for (const n of notes) {
      if (!(n.zat > 0)) continue;
      const key = noteKey(n);
      const conf = Math.max(0, Number(n.confirmations) || 0);
      const height = n.height ?? null;
      const row = find.get(key, this.provider, this.network);
      if (row) {
        if (authoritative && (row.zat !== n.zat || row.memo !== (n.memo || ''))) throw new Error('RPC: состав входящего выхода изменился');
        if (!row.active || row.confirmations !== conf || row.height !== height) {
          upd.run(conf, height, row.id);
          if (row.order_id) touched.add(row.order_id);
        }
        continue;
      }
      const { order, match } = attributeNote(n, recent);
      ins.run(key, n.txid, n.pool ?? '', n.index ?? 0, n.zat, n.memo || '', order?.id ?? null, match, conf, height, nowIso(), this.provider, this.network);
      if (order) {
        touched.add(order.id);
        order.seen_zat = (order.seen_zat || 0) + n.zat; // чтобы вторая нота без memo не «угадала» тот же заказ
      } else unmatched.push({ ...n, zec: formatZec(n.zat) });
    }
    if (authoritative) {
      const old = this.db.prepare("SELECT id, order_id, note_key FROM payments WHERE active=1 AND provider='rpc' AND network=?").all(this.network);
      const off = this.db.prepare('UPDATE payments SET active=0, confirmations=0 WHERE id=?');
      for (const row of old) if (!present.has(row.note_key)) {
        off.run(row.id);
        if (row.order_id) touched.add(row.order_id);
      }
    }
  }

  /** Пересчитывает состояние заказа по его платежам. Возвращает заказ, если что-то поменялось. */
  recompute(id, minConf = 1, events = null) {
    const before = this.db.prepare('SELECT * FROM orders WHERE id = ?').get(Number(id));
    if (!before) return null;
    const { seen, confirmed, first } = this.db
      .prepare(
        `SELECT COALESCE(SUM(zat),0) AS seen,
                COALESCE(SUM(CASE WHEN confirmations >= ? THEN zat ELSE 0 END),0) AS confirmed,
                (SELECT txid FROM payments WHERE order_id = ? AND active = 1 AND confirmations >= ? ORDER BY id LIMIT 1) AS first
         FROM payments WHERE order_id = ? AND active = 1`,
      )
      .get(minConf, before.id, minConf, before.id);

    let event = null;
    const tol = this.config.zcash.toleranceZat || 0;
    const covered = confirmed > 0 && confirmed + tol >= before.amount_zat;
    if (['devtool', 'rpc'].includes(before.payment_provider) && before.status === 'paid' && !covered) {
      // Реорганизация цепочки: чек перестаёт считаться выручкой.
      const status = before.expires_at <= nowIso() ? 'expired' : 'pending';
      this.db.prepare(`UPDATE orders SET status=?, received_zat=?, seen_zat=?, txid=NULL,
        paid_at=NULL, paid_rate=NULL, paid_late=0 WHERE id=?`).run(status, confirmed, seen, before.id);
      event = 'payment';
    } else if (['pending', 'expired'].includes(before.status) && covered) {
      this.db
        .prepare(
          `UPDATE orders SET status = 'paid', txid = ?, received_zat = ?, seen_zat = ?, paid_at = ?, paid_late = ?, paid_rate = ?
           WHERE id = ? AND status IN ('pending','expired')`,
        )
        .run(this.txidFor(before.id, first), confirmed, seen, nowIso(),
          before.status === 'expired' || (before.expires_at <= nowIso() && before.seen_zat + tol < before.amount_zat) ? 1 : 0,
          this.rates.peek?.() ?? null, before.id);
      event = 'paid';
    } else {
      const received = before.status === 'paid' ? confirmed : before.received_zat;
      const primary = before.status === 'paid' ? this.txidFor(before.id, first) : before.txid;
      if (seen === before.seen_zat && received === before.received_zat && primary === before.txid) return null;
      this.db.prepare('UPDATE orders SET seen_zat = ?, received_zat = ?, txid = ? WHERE id = ?')
        .run(seen, received, primary, before.id);
      event = 'payment';
    }
    const order = this.getOrder(before.id);
    if (events) events.push([event, order]);
    else this.emit(event, order);
    return order;
  }

  /** txid в orders уникален; если одна транзакция оплатила два заказа, второй хранит его с суффиксом. */
  txidFor(orderId, txid) {
    const clash = this.db.prepare('SELECT id FROM orders WHERE txid = ? AND id != ?').get(txid, orderId);
    return clash ? `${txid}#${orderId}` : txid;
  }

  listPayments({ since, unmatchedOnly = false, limit = 200 } = {}) {
    const where = [];
    const args = [];
    if (since) { where.push('p.seen_at >= ?'); args.push(since); }
    if (unmatchedOnly) where.push('p.order_id IS NULL AND p.active = 1');
    return this.db
      .prepare(
        `SELECT p.*, o.code, o.status AS order_status FROM payments p LEFT JOIN orders o ON o.id = p.order_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY p.id DESC LIMIT ?`,
      )
      .all(...args, Math.min(Number(limit) || 200, 1000))
      .map((p) => ({ ...p, zec: formatZec(p.zat) }));
  }

  cancelOrder(id) {
    const { changes } = this.db
      .prepare(`UPDATE orders SET status = 'cancelled', cancelled_at=? WHERE id = ? AND status = 'pending' AND seen_zat + ? < amount_zat`)
      .run(nowIso(), Number(id), this.config.zcash.toleranceZat || 0);
    if (!changes) throw new HttpError(409, 'Заказ уже оплачен или оплата в пути');
    const order = this.getOrder(id);
    this.emit('cancelled', order);
    return order;
  }

  expire() {
    const now = nowIso();
    // Если вся сумма уже пришла и ждёт подтверждений — счёт не истекает.
    const rows = this.db
      .prepare(`SELECT id FROM orders WHERE status = 'pending' AND expires_at < ? AND seen_zat + ? < amount_zat`)
      .all(now, this.config.zcash.toleranceZat || 0);
    for (const { id } of rows) {
      this.db.prepare(`UPDATE orders SET status = 'expired' WHERE id = ? AND status = 'pending'`).run(id);
      this.emit('expired', this.getOrder(id));
    }
    return rows.length;
  }

  setOrderMessage(id, chatId, messageId) {
    this.db.prepare('UPDATE orders SET chat_id = ?, message_id = ? WHERE id = ?').run(chatId, messageId, Number(id));
  }

  // ---------- Отчёты ----------
  proofForOrder(order) {
    const id = Number(order?.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Нужен конкретный заказ для сверки');
    return reconciliationReport(this.db, {
      orderId: id, source: this.provider, network: this.network, snapshot: this.snapshot,
      maxAgeMs: Math.max(120_000, 2 * (this.config.zcash.syncMs ?? 0) + 2 * (this.config.zcash.pollMs ?? 0)),
    });
  }

  report({ from, to = nowIso() }) {
    const args = [from, to];
    const base = `FROM orders WHERE status = 'paid' AND paid_at >= ? AND paid_at <= ?`;
    const summary = this.db
      .prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(total_fiat),0) AS fiat, COALESCE(SUM(MIN(COALESCE(received_zat,0),amount_zat)),0) AS zat ${base}`)
      .get(...args);
    const byItem = this.db
      .prepare(
        `SELECT oi.name, oi.emoji, SUM(oi.qty) AS qty, SUM(oi.qty * oi.price_fiat) AS fiat
         FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE o.status = 'paid' AND o.paid_at >= ? AND o.paid_at <= ?
         GROUP BY oi.name, oi.emoji ORDER BY fiat DESC`,
      )
      .all(...args);
    const payments = this.db
      .prepare(`SELECT * ${base} ORDER BY paid_at DESC`)
      .all(...args)
      .map((o) => decorate(o, this.config, this.paymentAvailable()));
    const zone = this.config.shopTimeZone || 'Asia/Almaty';
    const days = new Map();
    const dayRow = at => {
      const day = shopDayKey(at, zone);
      if (!days.has(day)) days.set(day, { day, orders: 0, fiat: 0, zat: 0, receipts_zat: 0 });
      return days.get(day);
    };
    for (const order of payments) {
      const day = dayRow(order.paid_at);
      day.orders++; day.fiat += order.total_fiat;
      day.zat += Math.min(order.received_zat || 0, order.amount_zat);
    }
    // Sales belong to their settlement date. New, partial, or excess receipts on
    // an already closed sale belong to the date that output was confirmed here.
    const flows = this.db.prepare(`SELECT confirmed_at AS at, zat FROM payments
      WHERE active=1 AND order_id IS NOT NULL AND confirmed_at BETWEEN ? AND ?
        AND provider=? AND network=? AND confirmations>=? ORDER BY confirmed_at,id`)
      .all(from, to, this.provider, this.network, this.config.zcash.minConf ?? 1);
    let receiptsZat = 0;
    for (const { at, zat } of flows) { receiptsZat += zat; dayRow(at).receipts_zat += zat; }
    const byDay = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
    // Требуют внимания бухгалтера: деньги пришли, но не туда или не столько.
    const attention = this.db
      .prepare(
        `SELECT * FROM orders WHERE created_at >= ? AND created_at <= ? AND (
           (status IN ('expired','cancelled') AND seen_zat > 0) OR
           (status = 'paid' AND (paid_late = 1 OR received_zat > amount_zat)) OR
           (status = 'pending' AND seen_zat > 0 AND seen_zat < amount_zat))
         ORDER BY id DESC`,
      )
      .all(...args)
      .map((o) => decorate(o, this.config, this.paymentAvailable()));
    const unmatched = this.listPayments({ since: from, unmatchedOnly: true });
    // Сумма курсовых разниц: ZEC по курсу на момент зачисления минус сумма чеков.
    const fxDiff = payments.reduce((acc, p) => acc + (p.paid_rate
      ? fiatOf(Math.min(p.received_zat || 0, p.amount_zat), p.paid_rate) - p.total_fiat : 0), 0);
    return {
      from, to, fiat: this.config.fiat,
      summary: { ...summary, zec: formatZec(summary.zat), receipts_zat: receiptsZat,
        receipts_zec: formatZec(receiptsZat), fx_diff: Math.round(fxDiff * 100) / 100 },
      byItem, byDay, payments, attention, unmatched,
      reconciliation: reconciliationReport(this.db, {
        from, to, source: this.provider, network: this.network, snapshot: this.snapshot,
        maxAgeMs: Math.max(120_000, 2 * (this.config.zcash.syncMs ?? 0) + 2 * (this.config.zcash.pollMs ?? 0)),
      }),
    };
  }
}

/**
 * Фаза заказа для интерфейса и бота:
 *   awaiting · underpaid · confirming · paid · paid_late · expired · expired_partial · cancelled · cancelled_paid
 * Плюс сколько осталось доплатить и ссылка ZIP-321 на остаток (тот же memo — доплата приклеится к заказу).
 */
export function phaseOf(o, tol = 0) {
  const seen = o.seen_zat || 0;
  if (o.status === 'paid') return o.paid_late ? 'paid_late' : 'paid';
  if (o.status === 'expired') return seen > 0 ? 'expired_partial' : 'expired';
  if (o.status === 'cancelled') return seen > 0 ? 'cancelled_paid' : 'cancelled';
  if (seen + (tol || 0) >= o.amount_zat) return 'confirming';
  return seen > 0 ? 'underpaid' : 'awaiting';
}

/** Фиатный эквивалент суммы в zat по курсу счёта. */
export const fiatOf = (zat, rate) => Math.round((zat / 1e8) * rate * 100) / 100;

function decorate(o, config, paymentReady = true) {
  const tol = config.zcash.toleranceZat || 0;
  const seen = o.seen_zat || 0;
  const phase = phaseOf(o, tol);
  const payable = paymentReady && ['awaiting', 'underpaid'].includes(phase) && Date.parse(o.expires_at) > Date.now();
  // Остаток и переплата — в ZEC относительно суммы счёта; фиат показываем по зафиксированному курсу.
  const remaining = phase === 'confirming' ? 0 : Math.max(0, o.amount_zat - seen);
  const over = Math.max(0, (o.status === 'paid' ? o.received_zat || 0 : seen) - o.amount_zat);
  // Курсовая разница: сколько стоили полученные ZEC по курсу на момент зачисления против суммы чека.
  const paidValue = o.status === 'paid' && o.paid_rate ? fiatOf(o.received_zat || 0, o.paid_rate) : null;
  return {
    ...o,
    txid: o.txid?.replace(/#[0-9]+$/, '') ?? null,
    phase,
    amount_zec: formatZec(o.amount_zat),
    amount_fiat: fiatOf(o.amount_zat, o.rate), // ZEC округлён вверх, поэтому ≥ total_fiat на копейки
    seen_zec: formatZec(seen),
    seen_fiat: fiatOf(seen, o.rate),
    remaining_zat: remaining,
    remaining_zec: formatZec(remaining),
    remaining_fiat: fiatOf(remaining, o.rate),
    overpaid_zat: over,
    overpaid_zec: formatZec(over),
    overpaid_fiat: fiatOf(over, o.rate),
    paid_value_fiat: paidValue,
    fx_diff_fiat: paidValue == null ? null : Math.round((paidValue - o.total_fiat) * 100) / 100,
    min_conf: config.zcash.minConf,
    payment_ready: paymentReady,
    payment_uri: payable ? buildPaymentUri({
      address: o.address,
      amountZat: remaining || o.amount_zat,
      memo: o.memo,
    }) : null,
  };
}

function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (obj?.[k] !== undefined) out[k] = obj[k];
  return out;
}
