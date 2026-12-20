import crypto from 'node:crypto';
import { touchStaff } from './services/team.js';

/**
 * Проверка initData Telegram Mini App.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 * Возвращает объект user или null.
 */
export function validateInitData(initData, botToken, maxAgeSec = 24 * 3600) {
  if (typeof initData !== 'string' || !initData || initData.length > 16_384 || !botToken) return null;
  const params = new URLSearchParams(initData);
  const names = [...params.keys()];
  if (new Set(names).size !== names.length) return null;
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  if (!/^[1-9]\d+$/.test(params.get('auth_date'))) return null;
  const authDate = Number(params.get('auth_date'));
  const age = Math.floor(Date.now() / 1000) - authDate;
  if (!Number.isSafeInteger(authDate) || authDate <= 0 || age < -60 || (maxAgeSec && age > maxAgeSec)) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    return Number.isSafeInteger(user?.id) && user.id > 0 ? user : null;
  } catch {
    return null;
  }
}

// Local fixtures are never persisted as Telegram staff.
export const devStaff = [
  { tg_id: 1001, name: 'Айгерим (владелец)', role: 'owner', fixed: true },
  { tg_id: 1002, name: 'Тимур (бариста)', role: 'barista', fixed: true },
  { tg_id: 1003, name: 'Сауле (бухгалтер)', role: 'accountant', fixed: true },
];

export function bindAccessScope(cafe, config) {
  const scope = [config.devAuth ? 'local' : 'telegram', config.zcash.network, config.zcash.provider].join(':');
  const current = cafe.getSetting('access_scope');
  if (!current) {
    // Pre-migration dev databases used to store the three fixtures permanently.
    const oldStaff = cafe.listStaff();
    if (!config.devAuth && oldStaff.some((s) => devStaff.some((d) => s.tg_id === d.tg_id && s.name === d.name))) {
      throw new Error('В БД остались локальные тестовые роли. Укажите отдельный DB_PATH для Telegram.');
    }
    // Never let a second startup race silently rebind an already-owned DB.
    cafe.db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('access_scope', ?)").run(scope);
  }
  if (cafe.getSetting('access_scope') !== scope) {
    throw new Error('Для другой авторизации, сети или провайдера задайте отдельный DB_PATH.');
  }
}

function localClient(req) {
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return false;
  const host = req.get('host');
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/i.test(host)) return false;
  if (Object.keys(req.headers).some((k) => /^(forwarded$|x-forwarded-|x-real-ip$|cf-connecting-ip$|via$)/.test(k))) return false;
  const origin = req.get('origin');
  return !origin || origin === req.protocol + '://' + host;
}

/** Express-middleware: req.user и req.role. */
export function authMiddleware({ cafe, config }) {
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    let user = null;
    if (header.startsWith('tma ')) user = validateInitData(header.slice(4), config.botToken);
    if (!header && config.devAuth && !config.botToken && localClient(req)) {
      const raw = req.get('x-dev-user');
      if (/^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw))) user = { id: Number(raw), first_name: 'Dev' };
    }
    if (!user) return res.status(401).json({ error: 'Откройте кассу из Telegram' });
    req.user = user;
    const fixture = config.devAuth && devStaff.find((s) => s.tg_id === user.id);
    req.role = fixture?.role ?? cafe.roleOf(user.id);
    if (req.role && !fixture) touchStaff(cafe, user);
    next();
  };
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.role) ? next() : res.status(403).json({ error: 'Недостаточно прав' });
