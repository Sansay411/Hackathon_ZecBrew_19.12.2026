// Команда кофейни: профили, приглашения по ссылке, отключение и статистика по каждому.
// Доступ даёт только строка с Telegram ID, active = 1 и grants = 1 (см. CafeService.roleOf).
import crypto from 'node:crypto';
import { tx } from '../db.js';
import { HttpError } from '../errors.js';
import { formatZec } from '../zcash/zip321.js';
import { ROLES, shopDayKey, shopPeriodStart } from './orders.js';

export const INVITE_HOURS = 48;
const nowIso = () => new Date().toISOString();
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const zone = cafe => cafe.config.shopTimeZone || 'Asia/Almaty';
const since = (cafe, days) => shopPeriodStart(days, new Date(), zone(cafe));

function salesByDay(cafe, tgId, from) {
  const rows = cafe.db.prepare("SELECT paid_at,total_fiat FROM orders WHERE barista_id = ? AND status = 'paid' AND paid_at >= ? ORDER BY paid_at").all(tgId, from);
  const days = new Map();
  for (const row of rows) {
    const day = shopDayKey(row.paid_at, zone(cafe));
    const sum = days.get(day) || { day, orders: 0, fiat: 0 };
    sum.orders++;
    sum.fiat = Math.round((sum.fiat + row.total_fiat) * 100) / 100;
    days.set(day, sum);
  }
  return [...days.values()];
}

const row = (cafe, id) => cafe.db.prepare('SELECT * FROM staff WHERE id = ?').get(id);
const byTg = (cafe, tgId) => cafe.db.prepare('SELECT * FROM staff WHERE tg_id = ?').get(tgId);

// Владельцы из .env получают карточку профиля без права доступа из БД (grants = 0):
// уберите ID из OWNER_TG_IDS, и доступ пропадёт.
function ensureEnvOwners(cafe) {
  for (const id of cafe.config.ownerIds) {
    cafe.db.prepare(`INSERT OR IGNORE INTO staff (tg_id, name, role, grants, created_at) VALUES (?, 'Владелец', 'owner', 0, ?)`)
      .run(id, nowIso());
  }
}

// Фикстуры DEV_AUTH в БД не пишутся: у них отрицательный id и только просмотр.
const fixtureRow = (f) => ({ id: -f.tg_id, tg_id: f.tg_id, name: f.name, role: f.role, position: '', phone: '', note: '',
  avatar: null, username: '', active: 1, grants: 1, fixture: true, last_seen_at: null, created_at: null });

const isEnvOwner = (cafe, r) => r.tg_id != null && cafe.config.ownerIds.includes(r.tg_id);

function findRow(cafe, id, fixtures) {
  const fixture = fixtures.find((f) => -f.tg_id === id);
  if (fixture) return fixtureRow(fixture);
  const r = row(cafe, id);
  if (!r || (!r.grants && !isEnvOwner(cafe, r))) throw new HttpError(404, 'Сотрудник не найден');
  return r;
}

function view(cafe, r, actorId) {
  const env = isEnvOwner(cafe, r);
  const self = r.tg_id != null && r.tg_id === actorId;
  const invited = r.invite_hash && r.invite_expires_at > nowIso();
  return {
    id: r.id, tg_id: r.tg_id, name: r.name, role: env ? 'owner' : r.role, position: r.position, phone: r.phone, note: r.note,
    avatar: r.avatar, username: r.username, created_at: r.created_at, last_seen_at: r.last_seen_at,
    status: !r.active ? 'disabled' : r.tg_id == null ? 'invited' : r.last_seen_at ? 'active' : 'new',
    invite_expires_at: invited ? r.invite_expires_at : null,
    // fixed — роль и доступ менять нельзя; editable — можно ли править профиль.
    fixed: Boolean(env || self || r.fixture),
    editable: !r.fixture,
    invitable: !env && !self && !r.fixture && Boolean(r.active),
  };
}

function totals(cafe, tgId, from) {
  if (tgId == null) return { orders: 0, paid: 0, fiat: 0, zat: 0, receipts_zat: 0, tips: 0, cancelled: 0, expired: 0, pending: 0 };
  const made = cafe.db.prepare(`SELECT COUNT(*) AS orders,
      COALESCE(SUM(status = 'cancelled'), 0) AS cancelled, COALESCE(SUM(status = 'expired'), 0) AS expired,
      COALESCE(SUM(status = 'pending'), 0) AS pending
    FROM orders WHERE barista_id = ? AND created_at >= ?`).get(tgId, from);
  const paid = cafe.db.prepare(`SELECT COUNT(*) AS paid, COALESCE(SUM(total_fiat), 0) AS fiat,
      COALESCE(SUM(received_zat), 0) AS zat, COALESCE(SUM(tip_fiat), 0) AS tips
    FROM orders WHERE barista_id = ? AND status = 'paid' AND paid_at >= ?`).get(tgId, from);
  const receipts = cafe.db.prepare(`SELECT COALESCE(SUM(p.zat),0) AS receipts_zat FROM payments p
      JOIN orders o ON o.id = p.order_id
      WHERE o.barista_id = ? AND p.active = 1 AND p.confirmed_at >= ? AND p.confirmations >= ?
        AND p.provider = ? AND p.network = ?`).get(tgId, from, cafe.config.zcash.minConf ?? 1, cafe.provider, cafe.network);
  return { ...made, ...paid, ...receipts };
}

export function listTeam(cafe, { days = 1, actorId, fixtures = [] } = {}) {
  ensureEnvOwners(cafe);
  const from = since(cafe, days);
  const rows = cafe.db.prepare('SELECT * FROM staff ORDER BY active DESC, role, name, id').all()
    .filter((r) => (r.grants || isEnvOwner(cafe, r)) && !fixtures.some((f) => f.tg_id === r.tg_id));
  return [...fixtures.map(fixtureRow), ...rows].map((r) => ({ ...view(cafe, r, actorId), stats: totals(cafe, r.tg_id, from) }));
}

export function getMember(cafe, id, { days = 7, actorId, fixtures = [] } = {}) {
  ensureEnvOwners(cafe);
  const r = findRow(cafe, id, fixtures);
  const from = since(cafe, days);
  const stats = totals(cafe, r.tg_id, from);
  const tgId = r.tg_id ?? -1;
  return {
    ...view(cafe, r, actorId),
    stats: {
      ...stats,
      zec: formatZec(stats.zat), receipts_zec: formatZec(stats.receipts_zat),
      average: stats.paid ? Math.round(stats.fiat / stats.paid) : 0,
      byDay: salesByDay(cafe, tgId, from),
      top: cafe.db.prepare(`SELECT oi.name, oi.emoji, SUM(oi.qty) AS qty, SUM(oi.qty * oi.price_fiat) AS fiat
        FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.barista_id = ? AND o.status = 'paid' AND o.paid_at >= ? GROUP BY oi.name, oi.emoji ORDER BY qty DESC LIMIT 5`).all(tgId, from),
      recent: cafe.db.prepare(`SELECT id, code, status, total_fiat, created_at FROM orders
        WHERE barista_id = ? AND created_at >= ? ORDER BY id DESC LIMIT 8`).all(tgId, from),
    },
  };
}

export function createMember(cafe, { tg_id = null, name = '', role, position = '', phone = '', note = '' }) {
  if (!ROLES.includes(role)) throw new HttpError(400, `Роль: ${ROLES.join(', ')}`);
  if (tg_id == null && !name) throw new HttpError(400, 'Укажите имя сотрудника');
  // Ссылка без ID достаётся первому, кто её откроет. Для владельца это слишком много прав.
  if (tg_id == null && role === 'owner') throw new HttpError(400, 'Владельца можно добавить только по Telegram ID');
  const old = tg_id == null ? null : byTg(cafe, tg_id);
  if (old?.grants) throw new HttpError(409, 'Этот Telegram ID уже в команде');
  const { lastInsertRowid } = tx(cafe.db, () => {
    if (old) cafe.db.prepare('DELETE FROM staff WHERE id = ?').run(old.id);
    return cafe.db.prepare(`INSERT INTO staff (tg_id, name, role, position, phone, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(tg_id, name, role, position, phone, note, nowIso());
  });
  return view(cafe, row(cafe, Number(lastInsertRowid)));
}

export function updateMember(cafe, id, patch, { actorId, fixtures = [] } = {}) {
  const r = findRow(cafe, id, fixtures);
  const v = view(cafe, r, actorId);
  if (!v.editable) throw new HttpError(403, 'Тестовый профиль нельзя менять');
  const access = (patch.role !== undefined && patch.role !== v.role) || (patch.active !== undefined && patch.active !== Boolean(r.active));
  if (access && v.fixed) throw new HttpError(403, 'Свою или закреплённую роль нельзя менять');
  if (patch.role !== undefined && !ROLES.includes(patch.role)) throw new HttpError(400, `Роль: ${ROLES.join(', ')}`);
  if (access && patch.role === 'owner' && r.tg_id == null) throw new HttpError(400, 'Владельца можно добавить только по Telegram ID');
  const next = { ...r };
  for (const key of ['name', 'position', 'phone', 'note']) if (patch[key] !== undefined) next[key] = patch[key];
  if (access) {
    if (patch.role !== undefined) next.role = patch.role;
    if (patch.active !== undefined) next.active = patch.active ? 1 : 0;
  }
  // Отключение гасит и выданное приглашение: по старой ссылке не вернуться.
  cafe.db.prepare(`UPDATE staff SET name = ?, position = ?, phone = ?, note = ?, role = ?, active = ?,
      invite_hash = CASE WHEN ? THEN invite_hash END, invite_expires_at = CASE WHEN ? THEN invite_expires_at END WHERE id = ?`)
    .run(next.name, next.position, next.phone, next.note, next.role, next.active, next.active, next.active, r.id);
  return view(cafe, row(cafe, r.id), actorId);
}

const IMAGE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAGIC = {
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8,
  png: (b) => b.readUInt32BE(0) === 0x89504e47,
  webp: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
};

export function setAvatar(cafe, id, image, { actorId, fixtures = [] } = {}) {
  const r = findRow(cafe, id, fixtures);
  if (r.fixture) throw new HttpError(403, 'Тестовый профиль нельзя менять');
  if (image !== null) {
    const m = typeof image === 'string' && image.length <= 140_000 && IMAGE.exec(image);
    const bytes = m && Buffer.from(m[2], 'base64');
    if (!m || bytes.length < 16 || !MAGIC[m[1]](bytes)) throw new HttpError(400, 'Нужна картинка JPEG, PNG или WebP до 100 КБ');
  }
  cafe.db.prepare('UPDATE staff SET avatar = ? WHERE id = ?').run(image, r.id);
  return view(cafe, row(cafe, r.id), actorId);
}

/** Одноразовое приглашение. В БД лежит только хеш; новая ссылка отменяет прежнюю. */
export function createInvite(cafe, id, { actorId, fixtures = [], botName } = {}) {
  const r = findRow(cafe, id, fixtures);
  if (!r.active) throw new HttpError(409, 'Сначала включите сотрудника');
  if (!view(cafe, r, actorId).invitable) throw new HttpError(403, 'Этому сотруднику приглашение не нужно');
  const code = `inv_${crypto.randomBytes(18).toString('base64url')}`;
  const expires = new Date(Date.now() + INVITE_HOURS * 3600_000).toISOString();
  cafe.db.prepare('UPDATE staff SET invite_hash = ?, invite_expires_at = ? WHERE id = ?').run(hash(code), expires, r.id);
  return { code, link: botName ? `https://t.me/${botName}?start=${code}` : null, expires_at: expires, member: view(cafe, row(cafe, r.id), actorId) };
}

/** Сотрудник открыл ссылку. error: invalid | other_id | already. */
export function acceptInvite(cafe, code, user) {
  const r = cafe.db.prepare('SELECT * FROM staff WHERE invite_hash = ?').get(hash(String(code)));
  if (!r || !r.active || !(r.invite_expires_at > nowIso())) return { error: 'invalid' };
  if (r.tg_id != null && r.tg_id !== user.id) return { error: 'other_id' };
  const other = byTg(cafe, user.id);
  if (cafe.config.ownerIds.includes(user.id) || (other && other.id !== r.id && other.grants)) return { error: 'already' };
  const name = r.name || [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 80);
  tx(cafe.db, () => {
    if (other && other.id !== r.id) cafe.db.prepare('DELETE FROM staff WHERE id = ?').run(other.id);
    cafe.db.prepare(`UPDATE staff SET tg_id = ?, name = ?, username = ?, last_seen_at = ?, invite_hash = NULL, invite_expires_at = NULL
      WHERE id = ?`).run(user.id, name, user.username ?? '', nowIso(), r.id);
  });
  return { member: view(cafe, row(cafe, r.id)) };
}

export function removeMember(cafe, id, { actorId, fixtures = [] } = {}) {
  const r = findRow(cafe, id, fixtures);
  if (view(cafe, r, actorId).fixed) throw new HttpError(403, 'Свою или закреплённую роль нельзя менять');
  cafe.db.prepare('DELETE FROM staff WHERE id = ?').run(r.id);
}

/** Отметка «был в кассе»; не чаще раза в минуту. */
export function touchStaff(cafe, user) {
  const stale = new Date(Date.now() - 60_000).toISOString();
  cafe.db.prepare(`UPDATE staff SET last_seen_at = ?, username = COALESCE(?, username)
    WHERE tg_id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`).run(nowIso(), user.username ?? null, user.id, stale);
}
