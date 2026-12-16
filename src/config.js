const env = process.env;

const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const port = Number(env.PORT || 3000);

export const config = {
  botToken: env.BOT_TOKEN || '',
  port,
  publicUrl: (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  ownerIds: list(env.OWNER_TG_IDS).map(Number),
  devAuth: env.DEV_AUTH === '1',
  dbPath: env.DB_PATH || './data/zecbrew.db',
  cafeName: env.CAFE_NAME || 'ZecBrew Coffee',
  fiat: (env.FIAT || 'kzt').toLowerCase(),
  // Курс: пусто = живой (медиана CoinGecko / Binance / Kraken), число = фиксированный (демо, офлайн).
  fixedRate: env.ZEC_RATE ? Number(env.ZEC_RATE) : null,
  rates: {
    refreshMs: Number(env.RATE_REFRESH_MS || 60_000),
    maxAgeMs: Number(env.RATE_MAX_AGE_MS || 10 * 60_000),
    maxSpreadPct: Number(env.RATE_MAX_SPREAD_PCT || 3),
    markupPct: Number(env.RATE_MARKUP_PCT || 0),
  },
  orderTtlMin: Number(env.ORDER_TTL_MIN || 15),
  zcash: {
    network: env.ZCASH_NETWORK || 'test',
    address: env.ZCASH_ADDRESS || '',
    ufvk: env.ZCASH_UFVK || '',
    provider: env.PAYMENT_PROVIDER || 'mock',
    rpcUrl: env.ZCASH_RPC_URL || 'http://127.0.0.1:18232',
    rpcUser: env.ZCASH_RPC_USER || '',
    rpcPassword: env.ZCASH_RPC_PASSWORD || '',
    // Сколько подтверждений ждать. Блок Zcash ~75 с; 1 подтверждение — разумный минимум для кофейни.
    minConf: Number(env.ZCASH_MINCONF ?? 1),
    // Недоплата до стольких zat считается оплатой (0 = строго). 1000 zat = шаг округления суммы.
    toleranceZat: Number(env.ZCASH_TOLERANCE_ZAT || 0),
    pollMs: Number(env.POLL_MS || 5000),
    lightwalletd: env.LIGHTWALLETD || (env.ZCASH_NETWORK === 'main' ? 'zec.rocks:443' : 'testnet.zec.rocks:443'),
    devtoolBin: env.DEVTOOL_BIN || 'zcash-devtool',
    walletDir: env.DEVTOOL_WALLET_DIR || './data/viewonly-wallet',
    syncMs: Number(env.SYNC_MS || 15000),
  },
};

// В dev-режиме без адреса подставляем заглушку, чтобы касса запускалась «из коробки».
if (config.devAuth && !config.zcash.address) {
  config.zcash.address = 'utest1devplaceholderaddressreplacewithyourownunifiedaddress';
}

const isLocal = (url) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(url);

/**
 * DEV_AUTH=1 пускает любого по заголовку x-dev-user (в том числе владельцем).
 * Это нормально на localhost, но опасно, если касса открыта наружу через туннель для бота.
 * Возвращает текст ошибки или null.
 */
export function unsafeConfigError(c = config, env = process.env) {
  if (c.devAuth && (c.botToken || !isLocal(c.publicUrl)) && env.DEV_AUTH_I_KNOW !== '1') {
    return 'DEV_AUTH=1 вместе с BOT_TOKEN или публичным PUBLIC_URL: любой сможет войти владельцем. '
      + 'Поставьте DEV_AUTH=0 (или DEV_AUTH_I_KNOW=1, если это осознанно).';
  }
  return null;
}
