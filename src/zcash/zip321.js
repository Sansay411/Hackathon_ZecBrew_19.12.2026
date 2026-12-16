// Платёжные ссылки по ZIP-321: https://zips.z.cash/zip-0321
export const ZAT_PER_ZEC = 100_000_000;

/** 150000000 -> "1.5" (без экспоненты и лишних нулей). */
export function formatZec(zat) {
  const n = BigInt(zat);
  if (n < 0n) throw new Error('Отрицательная сумма');
  const s = n.toString().padStart(9, '0');
  const int = s.slice(0, -8);
  const frac = s.slice(-8).replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

/** Сумма в фиате -> затоши, с округлением вверх до 0.00001 ZEC (1000 зат). */
export function zatFromFiat(fiat, rate) {
  if (!(rate > 0)) throw new Error('Некорректный курс');
  const raw = Math.round((fiat / rate) * ZAT_PER_ZEC * 1000) / 1000; // гасим погрешность float
  return Math.ceil(raw / 1000) * 1000;
}

/** Прозрачные адреса (t1/t3/tm/t2) не поддерживают memo. */
export function isTransparent(address) {
  return /^t[1-3m]/.test(address) || /^tex1/.test(address);
}

export function buildPaymentUri({ address, amountZat, memo, label, message }) {
  if (!address) throw new Error('Нет адреса');
  const params = [];
  if (amountZat != null) params.push(`amount=${formatZec(amountZat)}`);
  if (memo && !isTransparent(address)) {
    params.push(`memo=${Buffer.from(memo, 'utf8').toString('base64url')}`);
  }
  if (label) params.push(`label=${encodeURIComponent(label)}`);
  if (message) params.push(`message=${encodeURIComponent(message)}`);
  return `zcash:${address}${params.length ? `?${params.join('&')}` : ''}`;
}
