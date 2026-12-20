import { cp, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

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

const STATIC_METADATA = ['state.json', 'static.json'];
// 0.3.x recognizes a static-only push only when the argument *exactly* matches
// static.source. Stage a separate project with its own config and relative tg-app.
export async function stageStaticProject(root, stage) {
  const dir = join(stage, '.tgcloud');
  await mkdir(dir);
  await cp(join(root, 'tgcloud.jsonc'), join(stage, 'tgcloud.jsonc'));
  for (const name of STATIC_METADATA) {
    try { await cp(join(root, '.tgcloud', name), join(dir, name)); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
  }
  return join(stage, 'tg-app');
}

export const staticPublishSpec = (npx, stage, env) => ({
  args: [npx, '--yes', '@tgcloud/cli@0.3.0', 'push', 'tg-app'],
  options: { cwd: stage, stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...helperEnv(env), TGCLOUD_TOKEN: env.ZECBREW_TGCLOUD_TOKEN } },
});

// Non-secret comparison metadata only. Carry server revisions back so the
// next normal launch keeps optimistic concurrency; never copy credentials.
export async function rememberStaticPublish(root, stage) {
  const dir = join(root, '.tgcloud');
  await mkdir(dir, { recursive: true });
  for (const name of STATIC_METADATA) {
    const scratch = join(dir, '.' + name + '-' + randomUUID());
    try { await cp(join(stage, '.tgcloud', name), scratch); }
    catch (err) { if (err.code === 'ENOENT') continue; throw err; }
    await rename(scratch, join(dir, name));
  }
}

// Publish a hosted bundle only after both the API URL and its auth boundary
// are reachable from the tunnel. App response bodies and error details stay local.
export async function waitForTill({ url, miniAppUrl, exited, isStopping, fetchImpl = fetch, waitMs = 60000, retryMs = 750 }) {
  const deadline = Date.now() + waitMs;
  async function probe() {
    while (!isStopping() && Date.now() < deadline) {
      let publicResult, staffResult;
      try {
        const headers = miniAppUrl ? { origin: miniAppUrl } : {};
        const options = { headers, signal: AbortSignal.timeout(5000), redirect: 'error' };
        publicResult = await fetchImpl(new URL('/api/public/storefront',url), options);
        if (publicResult.ok && (await publicResult.json()).chain?.provider === 'devtool') {
          staffResult = await fetchImpl(new URL('/api/me',url), options);
          if (staffResult.status === 200) throw new Error('Open staff API');
          if (staffResult.status === 401 && (!miniAppUrl ||
              staffResult.headers.get('access-control-allow-origin') === miniAppUrl)) return;
        }
      } catch (err) {
        if (err.message === 'Open staff API') throw new Error('Staff authentication did not hold through the tunnel; hosted screens not updated.');
      } finally {
        await publicResult?.body?.cancel().catch(() => {});
        await staffResult?.body?.cancel().catch(() => {});
      }
      if (!isStopping()) await new Promise(resolve => setTimeout(resolve, retryMs));
    }
    if (!isStopping()) throw new Error('Till did not become reachable and protected through the tunnel; hosted screens not updated.');
  }
  await Promise.race([probe(), exited.then(() => { if (!isStopping()) throw new Error('Till stopped before it was ready.'); })]);
}

// Static publication may attach Telegram Serverless's webhook again. Keep
// grammY idle until the static-only push completes, then let it acquire
// polling itself without dropping pending user updates.
export const BEGIN_BOT = 'zecbrew:begin-bot';
export const BOT_READY = 'zecbrew:bot-ready';
export const BOT_FAILED = 'zecbrew:bot-failed';
export function whenBotAllowed(channel, deferred, start) {
  if (!deferred) { start(); return true; }
  if (!channel.connected) return false;
  function receive(message) {
    if (message !== BEGIN_BOT) return;
    channel.off('message', receive);
    start();
  }
  channel.on('message', receive);
  return true;
}
export async function beginBot(child, exited, timeoutMs = 60000) {
  let receive, timer;
  try {
    return await Promise.race([
      exited.then(() => false),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(false), timeoutMs);
        receive = value => {
          if (value === BOT_READY) resolve(true);
          else if (value === BOT_FAILED) resolve(false);
        };
        child.on('message', receive);
        if (!child.connected) { resolve(false); return; }
        child.send(BEGIN_BOT, err => { if (err) resolve(false); });
      }),
    ]);
  } finally { clearTimeout(timer); if (receive) child.off('message', receive); }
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
