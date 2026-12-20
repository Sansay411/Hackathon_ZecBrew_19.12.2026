// Only the till should see wallet/bot settings. Helpers receive OS essentials;
// only the publishing CLI additionally receives its own Telegram Serverless token.
const osKeys = /^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|home|userprofile|appdata|localappdata|lang|lc_all|ssl_cert_file|ssl_cert_dir)$/i;
export const helperEnv = env => Object.fromEntries(Object.entries(env).filter(([k]) => osKeys.test(k)));
const tillKeys = /^(BOT_TOKEN|OWNER_TG_IDS|CAFE_NAME|FIAT|SHOP_TIME_ZONE|FX_MAX_AGE_MS|ZEC_RATE|RATE_(?:REFRESH_MS|MAX_AGE_MS|MAX_SPREAD_PCT|MARKUP_PCT)|ORDER_TTL_MIN|ZCASH_(?:NETWORK|ADDRESS|UFVK|RPC_URL|RPC_USER|RPC_PASSWORD|MINCONF|TOLERANCE_ZAT)|PAYMENT_PROVIDER|LIGHTWALLETD|DEVTOOL_BIN|DEVTOOL_WALLET_DIR)$/;
export const telegramLedger = env => env.TELEGRAM_DB_PATH || './data/telegram.db';
export function tillEnv(env, url, miniAppUrl, port) {
  return { ...helperEnv(env), ...Object.fromEntries(Object.entries(env).filter(([k]) => tillKeys.test(k))),
    PUBLIC_URL: url, MINI_APP_URL: miniAppUrl, LISTEN_HOST: '127.0.0.1', DEV_AUTH: '0', POLL_MS: '2000', SYNC_MS: '4000',
    PORT: String(port), DB_PATH: telegramLedger(env) };
}

// Capture exit/error even between reading the URL and spawning the till.
export const childResult = child => new Promise(resolve => {
  child.once('error', () => resolve(1));
  child.once('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)));
});

// Supervises both halves of the session, including setup after the URL was emitted.
export async function superviseSession({ run, tunnelExited, interrupted, stop }) {
  let stopping = false;
  const running = Promise.resolve().then(() => run(() => stopping));
  try {
    await Promise.race([running, interrupted, tunnelExited.then(() => {
      throw new Error('HTTPS tunnel stopped. Till and bot stopped; restart npm run telegram for a new address.');
    })]);
  } finally {
    stopping = true;
    stop();
    await running.catch(() => {});
  }
}

export async function tunnelAddress(child, exited, waitMs = 40000) {
  let timer, collect;
  try {
    return await Promise.race([
      exited.then(() => { throw new Error('The HTTPS tunnel exited before becoming ready.'); }),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('The HTTPS tunnel did not become ready in time.')), waitMs);
        let log = '';
        collect = chunk => {
          log = (log + chunk).slice(-8192);
          const found = log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com\b/);
          if (found) resolve(found[0]);
        };
        child.stderr.on('data', collect);
      }),
    ]);
  } finally { clearTimeout(timer); if (collect) child.stderr.off('data', collect); child.stderr.resume(); }
}
