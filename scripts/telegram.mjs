// npm run telegram: temporary HTTPS tunnel with a loopback-only till and a distinct ledger.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import net from 'node:net';
import { buildMiniApp } from './tg-build.mjs';
import { helperEnv, tillEnv, childResult, tunnelAddress, superviseSession, stageStaticProject, staticPublishSpec, rememberStaticPublish, waitForTill, beginBot } from './telegram-runtime.mjs';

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
  const root = process.cwd();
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
    const botId = env.BOT_TOKEN.split(':')[0];
    const publish = Boolean(env.ZECBREW_TGCLOUD_TOKEN);
    if (publish && (!/^\d+$/.test(botId) || !env.ZECBREW_TGCLOUD_TOKEN.startsWith('app'+botId+':'))) {
      throw new Error('Bot and hosted Mini App credentials identify different destinations.');
    }
    const miniAppUrl = publish ? 'https://app' + botId + '.tgcloud.ai' : '';
    const npx = env.npm_execpath && join(dirname(env.npm_execpath), 'npx-cli.js');
    if (publish && (!npx || !existsSync(npx))) throw new Error('Run npm run telegram to use the configured hosted Mini App.');
    if (publish) {
      staging = await mkdtemp(join(tmpdir(), 'zb-telegram-'));
      const bundle = await stageStaticProject(root, staging);
      await buildMiniApp(url, bundle);
      if (isStopping()) return;
    }
    const till = start(process.execPath, ['scripts/zcash-check.mjs', '--testnet', '--start'],
      { stdio: publish ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit',
        env: { ...tillEnv(env, url, miniAppUrl, PORT), ZECBREW_WAIT_TO_POLL: publish ? '1' : '0' } });
    await waitForTill({ url, miniAppUrl, exited: till.exited, isStopping });
    if (isStopping()) return;
    if (publish) {
      const { args, options } = staticPublishSpec(npx, staging, env);
        const deploy = start(process.execPath, args, options);
        const timer = setTimeout(() => deploy.child.kill(), 90000);
        let code;
        try { code = await deploy.exited; } finally { clearTimeout(timer); }
        if (isStopping()) return;
        if (code !== 0) throw new Error('Hosted Mini App update failed. No replacement public destination was selected.');
        try { await rememberStaticPublish(root, staging); }
        catch { console.warn('Hosted screens updated, but their revision metadata could not be saved locally.'); }
        if (!isStopping() && !await beginBot(till.child, till.exited)) {
          console.warn('Hosted screens and till are live, but Telegram polling was not confirmed. Check the bot.');
        }
    }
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
