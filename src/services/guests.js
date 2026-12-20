// Кто может заказывать сам. Режимы: open — любой гость бота; table — только по QR на столике;
// closed — самозаказ выключен. Гостя из Telegram узнаём по подписанному initData.
import { HttpError } from '../errors.js';

export const GUEST_MODES = ['open', 'table', 'closed'];
/** Столько неоплаченных счетов может висеть у одного гостя. */
export const OPEN_LIMIT = 2;
/** Общий потолок неоплаченных самозаказов: защита кошелька от тысяч пустых адресов. */
export const OPEN_TOTAL = 40;
const nowIso = () => new Date().toISOString();

export const guestMode = (cafe) => {
  const mode = cafe.getSetting('guest_mode');
  return GUEST_MODES.includes(mode) ? mode : 'open';
};

export function setGuestMode(cafe, mode) {
  if (!GUEST_MODES.includes(mode)) throw new HttpError(400, `Режим: ${GUEST_MODES.join(', ')}`);
  cafe.setSetting('guest_mode', mode);
  return mode;
}

export function seeGuest(cafe, user) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 80);
  cafe.db.prepare(`INSERT INTO guests (tg_id, name, username, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(tg_id) DO UPDATE SET name = excluded.name, username = excluded.username, last_seen_at = excluded.last_seen_at`)
    .run(user.id, name, user.username ?? '', nowIso(), nowIso());
}

export const isBlocked = (cafe, tgId) => Boolean(cafe.db.prepare('SELECT blocked FROM guests WHERE tg_id = ?').get(tgId)?.blocked);

export function setBlocked(cafe, tgId, blocked) {
  const { changes } = cafe.db.prepare('UPDATE guests SET blocked = ? WHERE tg_id = ?').run(blocked ? 1 : 0, tgId);
  if (!changes) throw new HttpError(404, 'Гость не найден');
}

const OPEN = `SELECT COUNT(*) AS n FROM orders WHERE source = 'self' AND status = 'pending' AND seen_zat = 0 AND expires_at > ?`;
export const openOrders = (cafe, guestId) => (guestId == null
  ? cafe.db.prepare(OPEN).get(nowIso())
  : cafe.db.prepare(`${OPEN} AND guest_id = ?`).get(nowIso(), guestId)).n;

export const listGuests = (cafe, limit = 50) => cafe.db.prepare(`
  SELECT g.tg_id, g.name, g.username, g.blocked, g.last_seen_at,
    COUNT(o.id) AS orders, COALESCE(SUM(o.status = 'paid'), 0) AS paid,
    COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.total_fiat END), 0) AS fiat
  FROM guests g LEFT JOIN orders o ON o.guest_id = g.tg_id
  GROUP BY g.tg_id ORDER BY g.blocked DESC, g.last_seen_at DESC LIMIT ?`).all(limit);
