// ZecBrew in Telegram: opens an HTTPS tunnel to this PC and starts the till with the bot.
// Run with `npm run telegram`. Needs cloudflared, and BOT_TOKEN and OWNER_TG_IDS in env.telegram (or env.testnet).
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { buildMiniApp } from './tg-build.mjs';

const PORT = 3001;
const stop = (message) => {
  console.error(message);
  process.exit(1);
};

const missing = ['BOT_TOKEN', 'OWNER_TG_IDS'].filter((name) => !process.env[name]);
if (missing.length) stop(`Add ${missing.join(' and ')} to env.telegram first (the token comes from @BotFather).`);

await new Promise((resolve) => {
  const probe = net.createServer()
    .once('error', () => stop(`Port ${PORT} is busy: stop the local till first.`))
    .listen(PORT, '127.0.0.1', () => probe.close(resolve));
});

const tunnel = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${PORT}`], { stdio: ['ignore', 'ignore', 'pipe'] });
tunnel.on('error', () => stop('cloudflared is not installed or not on PATH.'));
process.on('exit', () => tunnel.kill());

const url = await new Promise((resolve) => {
  const timer = setTimeout(() => stop('The tunnel did not start within 40 seconds.'), 40_000);
  let log = '';
  tunnel.stderr.on('data', (chunk) => {
    if (log === null) return; // keep draining once the address is known
    log += chunk;
    const hit = log.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
    if (!hit) return;
    log = null;
    clearTimeout(timer);
    resolve(hit[0]);
  });
});
console.log(`Public address: ${url}`);

// Publish the Mini App to the bot's own address on Telegram Serverless, calling the till through
// this tunnel. It has to run there: Telegram ignores Mini App methods (bar colors, Back button)
// from any origin but the one that was opened. This happens before the bot starts: long polling then takes the updates, whatever webhook the CLI may have set.
let miniAppUrl = '';
const key = process.env.ZECBREW_TGCLOUD_TOKEN;
if (key) {
  await buildMiniApp(url);
  const push = spawnSync('npx --yes @tgcloud/cli@0.3.0 push tg-app', {
    shell: true, stdio: ['ignore', 'inherit', 'inherit'], timeout: 90_000,
    env: { ...process.env, TGCLOUD_TOKEN: key },
  });
  if (push.status === 0) miniAppUrl = `https://app${process.env.BOT_TOKEN.split(':')[0]}.tgcloud.ai`;
  else console.warn('Telegram Serverless was not updated: the bot will use the tunnel address directly.');
}

const till = spawn(process.execPath, ['scripts/zcash-check.mjs', '--testnet', '--start'], {
  stdio: 'inherit',
  env: { ...process.env, PUBLIC_URL: url, MINI_APP_URL: miniAppUrl, DEV_AUTH: '0', POLL_MS: '2000', SYNC_MS: '4000', PORT: String(PORT), DB_PATH: './data/telegram.db' },
});
till.on('exit', (code) => process.exit(code ?? 0));
