const env = process.env;

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const port = Number(env.PORT || 3000);

export const config = {
  botToken: env.BOT_TOKEN || '',
  port,
  listenAddress: env.LISTEN_HOST || '',
  shopTimeZone: env.SHOP_TIME_ZONE || 'Asia/Almaty',
  publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  miniAppUrl: (env.MINI_APP_URL || '').replace(/\/$/, ''),
  ownerIds: list(env.OWNER_TG_IDS).map((id) => /^[1-9]\d*$/.test(id) ? Number(id) : NaN),
  devAuth: env.DEV_AUTH === '1',
  dbPath: env.DB_PATH || './data/zecbrew.db',
  cafeName: env.CAFE_NAME || 'ZecBrew Coffee',
  fiat: (env.FIAT || 'kzt').toLowerCase(),
  // Курс: пусто = живой (медиана CoinGecko / Binance / Kraken), число = фиксированный (воспроизводимый testnet-прогон).
  fixedRate: env.ZEC_RATE ? Number(env.ZEC_RATE) : null,
  rates: {
    refreshMs: Number(env.RATE_REFRESH_MS || 60_000),
    maxAgeMs: Number(env.RATE_MAX_AGE_MS || 10 * 60_000),
    fxMaxAgeMs: Number(env.FX_MAX_AGE_MS || 24 * 3600_000),
    maxSpreadPct: Number(env.RATE_MAX_SPREAD_PCT || 3),
    markupPct: Number(env.RATE_MARKUP_PCT || 0),
  },
  orderTtlMin: Number(env.ORDER_TTL_MIN || 15),
  zcash: {
    network: env.ZCASH_NETWORK || 'test',
    address: env.ZCASH_ADDRESS || '',
    ufvk: env.ZCASH_UFVK || '',
    provider: env.PAYMENT_PROVIDER || 'devtool',
    rpcUrl: env.ZCASH_RPC_URL || 'http://127.0.0.1:18232',
    rpcUser: env.ZCASH_RPC_USER || '',
    rpcPassword: env.ZCASH_RPC_PASSWORD || '',
    // Сколько подтверждений ждать. Блок Zcash ~75 с; 1 подтверждение — разумный минимум для кофейни.
    minConf: Number(env.ZCASH_MINCONF ?? 1),
    // Недоплата до стольких zat считается оплатой (0 = строго). 1000 zat = шаг округления суммы.
    toleranceZat: Number(env.ZCASH_TOLERANCE_ZAT || 0),
    pollMs: Number(env.POLL_MS || 2000),
    lightwalletd: env.LIGHTWALLETD || (env.ZCASH_NETWORK === 'main' ? 'zec.rocks:443' : 'testnet.zec.rocks:443'),
    devtoolBin: env.DEVTOOL_BIN || 'zcash-devtool',
    walletDir: env.DEVTOOL_WALLET_DIR || './data/viewonly-wallet',
    syncMs: Number(env.SYNC_MS || 4000),
  },
};

const isLocal = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(url);

// A local URL must not accidentally expose the till on the LAN.
export const listenHost = (c = config) => (c.devAuth || isLocal(c.publicUrl)) ? '127.0.0.1' : (c.listenAddress || '127.0.0.1');

const positive = (v) => Number.isSafeInteger(v) && v > 0;
const validPublicUrl = (v) => {
  try {
    const url = new URL(v);
    return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
};

// Called before opening the database, polling the wallet or connecting to Telegram.
export function unsafeConfigError(c = config) {
  if (c.devAuth && (c.botToken || !isLocal(c.publicUrl) || c.zcash?.network === 'main')) {
    return 'DEV_AUTH=1 допустим только локально, в testnet, без BOT_TOKEN. Для Telegram задайте DEV_AUTH=0.';
  }
  if (c.listenAddress && !['127.0.0.1', '0.0.0.0', '::1'].includes(c.listenAddress)) return 'LISTEN_HOST: 127.0.0.1, ::1 or 0.0.0.0.';
  if (c.shopTimeZone) {
    try { new Intl.DateTimeFormat('en', { timeZone: c.shopTimeZone }); }
    catch { return 'SHOP_TIME_ZONE: unknown IANA time zone.'; }
  }
  if (c.miniAppUrl && !validPublicUrl(c.miniAppUrl)) return 'MINI_APP_URL должен использовать HTTPS без учётных данных.';
  if (!isLocal(c.publicUrl) && !validPublicUrl(c.publicUrl)) return 'Внешний PUBLIC_URL должен использовать HTTPS без учётных данных.';
  if (c.ownerIds && !c.ownerIds.every(positive)) return 'OWNER_TG_IDS: нужны положительные целые Telegram ID.';
  if (c.port != null && (!positive(c.port) || c.port > 65535)) return 'PORT: ожидается 1–65535.';
  if (c.rates?.fxMaxAgeMs != null && !positive(c.rates.fxMaxAgeMs)) return 'FX_MAX_AGE_MS: ожидается положительное число миллисекунд.';
  if (c.orderTtlMin != null && (!positive(c.orderTtlMin) || c.orderTtlMin > 1440)) return 'ORDER_TTL_MIN: ожидается 1–1440.';
  if (c.fixedRate != null && (!Number.isFinite(c.fixedRate) || c.fixedRate <= 0)) return 'ZEC_RATE: нужен положительный курс.';
  const z = c.zcash;
  if (!z) return null;
  if (!['mock', 'devtool', 'rpc'].includes(z.provider)) return 'PAYMENT_PROVIDER: mock | devtool | rpc.';
  if (!['main', 'test'].includes(z.network) || (z.network === 'main' && z.provider === 'mock')) {
    return 'ZCASH_NETWORK: test | main. Mock разрешён только в test.';
  }
  if (!Number.isSafeInteger(z.minConf) || z.minConf < (z.provider === 'mock' ? 0 : 1)) {
    return 'ZCASH_MINCONF: в сети нужно минимум одно подтверждение.';
  }
  if (!Number.isSafeInteger(z.toleranceZat) || z.toleranceZat < 0) return 'ZCASH_TOLERANCE_ZAT: ожидается целое число от 0.';
  if (z.pollMs != null && (!positive(z.pollMs) || z.pollMs < 250 || z.pollMs > 2_147_483_647)) {
    return 'POLL_MS: интервал должен быть не меньше 250 мс и помещаться в таймер.';
  }
  if (z.provider === 'mock') return null;

  // Prefix and length are only a preflight: wallet tools must validate actual key/address encoding.
  const test = z.network === 'test';
  const addressPrefix = test ? /^(utest1|ztestsapling1)/ : /^(u1|zs1)/;
  if (!addressPrefix.test(z.address) || !/^[a-z0-9]{60,1024}$/.test(z.address) || z.address.includes('placeholder')) {
    return 'ZCASH_ADDRESS: нужен настоящий shielded-адрес выбранной сети.';
  }
  if (z.provider === 'devtool') {
    if (!z.ufvk?.startsWith(test ? 'uviewtest1' : 'uview1') || !/^[a-z0-9]{100,2048}$/.test(z.ufvk)) {
      return 'ZCASH_UFVK: нужен ключ просмотра для выбранной сети.';
    }
    if (!/^[a-zA-Z0-9.-]+:[0-9]{1,5}$/.test(z.lightwalletd)) return 'LIGHTWALLETD: ожидается host:port.';
    if (!positive(Number(z.lightwalletd.split(':')[1])) || Number(z.lightwalletd.split(':')[1]) > 65535) {
      return 'LIGHTWALLETD: неверный номер порта.';
    }
  }
  if (z.provider === 'rpc' && !isLocal(z.rpcUrl) && !validPublicUrl(z.rpcUrl)) {
    return 'ZCASH_RPC_URL: используйте localhost или HTTPS без встроенных учётных данных.';
  }
  return null;
}
