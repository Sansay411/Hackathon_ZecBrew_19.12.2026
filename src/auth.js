import crypto from 'node:crypto';

/**
 * Проверка initData Telegram Mini App.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 * Возвращает объект user или null.
 */
export function validateInitData(initData, botToken, maxAgeSec = 24 * 3600) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  const authDate = Number(params.get('auth_date'));
  if (maxAgeSec && (!authDate || Date.now() / 1000 - authDate > maxAgeSec)) return null;
  try {
    return JSON.parse(params.get('user') || 'null');
  } catch {
    return null;
  }
}

/** Express-middleware: req.user и req.role. */
export function authMiddleware({ cafe, config }) {
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    let user = null;
    if (header.startsWith('tma ')) user = validateInitData(header.slice(4), config.botToken);
    if (!user && config.devAuth) {
      const devId = Number(req.get('x-dev-user'));
      if (devId) user = { id: devId, first_name: 'Dev' };
    }
    if (!user) return res.status(401).json({ error: 'Откройте кассу из Telegram' });
    req.user = user;
    req.role = cafe.roleOf(user.id);
    next();
  };
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.role) ? next() : res.status(403).json({ error: 'Недостаточно прав' });
