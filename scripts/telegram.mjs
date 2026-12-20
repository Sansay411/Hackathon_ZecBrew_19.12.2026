// npm run telegram: temporary HTTPS tunnel with a loopback-only till and a distinct ledger.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import net from 'node:net';
import { buildMiniApp } from './tg-build.mjs';
import { helperEnv, tillEnv, childResult, tunnelAddress, superviseSession } from './telegram-runtime.mjs';

const PORT = 3001;
const children = new Set();
let staging;
const closeChildren = () => { for (const child of children) if (child.exitCode === null && !child.killed) child.kill(); };
const start = (bin, args, options) => {
  const child = spawn(bin, args, { windowsHide: true, ...options });
  children.add(child);
  const exited = childResult(child).then(code => { children.delete(child); return code; });
  return { child, exited };
};
process.once('exit', closeChildren);
let stop;
const interrupted = new Promise(resolve => { stop = resolve; });
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

async function main() {
  const env = process.env;
  if (!env.BOT_TOKEN || !env.OWNER_TG_IDS) throw new Error('Set BOT_TOKEN and OWNER_TG_IDS in env.telegram first.');
  await new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', () => reject(new Error('Local port 3001 is busy.')))
      .listen(PORT, '127.0.0.1', () => probe.close(resolve));
  });
  const tunnel = start('cloudflared', ['tunnel', '--url', 'http://127.0.0.1:' + PORT],
    { env: helperEnv(env), stdio: ['ignore', 'ignore', 'pipe'] });
  const session = async isStopping => {
    const url = await tunnelAddress(tunnel.child, tunnel.exited);
    if (isStopping()) return;
    console.log('Public address:', url);
    let miniAppUrl = '';
    if (env.ZECBREW_TGCLOUD_TOKEN) {
      staging = await mkdtemp(join(tmpdir(), 'zb-telegram-'));
      const bundle = join(staging, 'tg-app');
      await buildMiniApp(url, bundle);
      if (isStopping()) return;
      // No shell interpolation/ambient npm secrets. Use the npx JS entry of our npm installation.
      const npx = env.npm_execpath && join(dirname(env.npm_execpath), 'npx-cli.js');
      if (npx && existsSync(npx)) {
        const deploy = start(process.execPath, [npx, '--yes', '@tgcloud/cli@0.3.0', 'push', bundle],
          { stdio: ['ignore', 'inherit', 'inherit'], env: { ...helperEnv(env), TGCLOUD_TOKEN: env.ZECBREW_TGCLOUD_TOKEN } });
        const timer = setTimeout(() => deploy.child.kill(), 90000);
        let code;
        try { code = await deploy.exited; } finally { clearTimeout(timer); }
        if (isStopping()) return;
        if (code === 0) miniAppUrl = 'https://app' + env.BOT_TOKEN.split(':')[0] + '.tgcloud.ai';
      }
      if (!miniAppUrl) console.warn('Hosted screens not updated: using this session’s tunnel directly.');
    }
    if (isStopping()) return;
    const till = start(process.execPath, ['scripts/zcash-check.mjs', '--testnet', '--start'],
      { stdio: 'inherit', env: tillEnv(env, url, miniAppUrl, PORT) });
    const code = await till.exited;
    if (code) throw new Error('Till process stopped. Check the preflight/startup diagnostic above.');
  };
  await superviseSession({ run: session, tunnelExited: tunnel.exited, interrupted, stop: closeChildren });
}
try { await main(); }
catch (e) { console.error(e.message); process.exitCode = 1; }
finally {
  closeChildren();
  if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {});
}
