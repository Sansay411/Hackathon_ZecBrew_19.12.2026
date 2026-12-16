import crypto from 'node:crypto';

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

/** Express-middleware: req.user и req.role. */
export function authMiddleware({ cafe, config }) {
  return (req, res, next) => {
    const header = req.get('authorization') || '';
    let user = null;
    if (header.startsWith('tma ')) user = validateInitData(header.slice(4), config.botToken);
    // Local dev identities are not accepted from remote peers or forwarded clients.
    if (!user && config.devAuth && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      && !req.get('forwarded') && !req.get('x-forwarded-for') && !req.get('x-forwarded-host')) {
      const devId = Number(req.get('x-dev-user'));
      if (Number.isSafeInteger(devId) && devId > 0) user = { id: devId, first_name: 'Dev' };
    }
    if (!user) return res.status(401).json({ error: 'Откройте кассу из Telegram' });
    req.user = user;
    req.role = cafe.roleOf(user.id);
    next();
  };
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.role) ? next() : res.status(403).json({ error: 'Недостаточно прав' });
