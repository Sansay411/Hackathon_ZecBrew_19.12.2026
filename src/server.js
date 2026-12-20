import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindAccessScope } from './auth.js';
import { config, unsafeConfigError, listenHost } from './config.js';
import { openDb } from './db.js';
import { CafeService } from './services/orders.js';
import { RateService } from './zcash/rates.js';
import { MockProvider, PaymentWatcher, RpcProvider } from './zcash/watcher.js';
import { DevtoolProvider, devtoolEnv } from './zcash/devtool.js';
import { MempoolWatch } from './zcash/mempool.js';
import { LightwalletdClient } from './zcash/lightwalletd.js';
import { createApi } from './api.js';
import { createPublicApi } from './display.js';
import { createBot } from './bot.js';
import { miniAppCors } from './cors.js';
import { whenBotAllowed, BOT_READY, BOT_FAILED } from '../scripts/telegram-runtime.mjs';

// MockProvider is a unit-test double only. The running till never simulates payments:
// every «paid» status comes from a note decrypted with the shop's viewing key.
if (config.zcash.provider === 'mock' && process.env.NODE_ENV !== 'test') {
  console.error('⛔ PAYMENT_PROVIDER=mock отключён: касса принимает только настоящие платежи Zcash (devtool или rpc). См. docs/TESTNET.md.');
  process.exit(1);
}
const unsafe = unsafeConfigError();
if (unsafe) {
  console.error(`⛔ ${unsafe}`);
  process.exit(1);
}

const root = path.dirname(fileURLToPath(import.meta.url));

const scope = [config.devAuth ? 'local' : 'telegram', config.zcash.network, config.zcash.provider].join(':');
const db = openDb(config.dbPath, { scope, minConf: config.zcash.minConf });
const rates = new RateService({ fiat: config.fiat, fixedRate: config.fixedRate, ...config.rates,
  log: { warn: () => console.warn('[rates] Нет свежего курса ZEC.') },
});
let watcher;
const cafe = new CafeService({ db, rates, config, paymentReady: () => watcher?.readyForPayment() ?? false });

try {
  bindAccessScope(cafe, config);
} catch {
  console.error('⛔ Проверьте DB_PATH. Для каждой сети, провайдера и режима входа нужна отдельная БД.');
  db.close();
  process.exit(1);
}
rates.start();

const z = config.zcash;
function makeProvider() {
  if (z.provider === 'rpc') {
    return new RpcProvider({ network: z.network, url: z.rpcUrl, user: z.rpcUser, password: z.rpcPassword, address: z.address });
  }
  if (z.provider === 'devtool') {
    const lwd = new LightwalletdClient(z.lightwalletd);
    return new DevtoolProvider({ bin: z.devtoolBin, walletDir: z.walletDir, server: z.lightwalletd, lwd, network: z.network, ufvk: z.ufvk, address: z.address, syncMs: z.syncMs });
  }
  if (z.provider !== 'mock') throw new Error(`PAYMENT_PROVIDER: devtool | rpc, а не «${z.provider}»`);
  return new MockProvider();
}
watcher = new PaymentWatcher({ orders: cafe, provider: makeProvider(), minConf: z.minConf, pollMs: z.pollMs,
  // Provider errors can contain wallet paths, viewing data or RPC URLs.
  log: { info() {}, error: () => console.error('[watcher] Ошибка сверки. Проверьте подключение к сети и настройки кошелька.') },
});
watcher.start();

// Zcash blocks take over a minute; the mempool shows a payment within seconds.
if (z.provider === 'devtool') {
  const { provider } = watcher;
  provider.mempool = new MempoolWatch({
    bin: z.devtoolBin, args: ['wallet', '-w', z.walletDir, 'watch-mempool', '-s', z.lightwalletd],
    env: devtoolEnv(), onPayment: () => watcher.flash(),
  });
  provider.mempool.start();
  process.once('exit', () => provider.mempool.stop());
}

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({ 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
  next();
});
app.locals.watcher = watcher;
if (config.miniAppUrl) app.use('/api', miniAppCors(config.miniAppUrl));
app.use('/api/public', createPublicApi({ cafe, config, rates }));
let bot;
// Имя бота известно после подключения к Telegram; нужно для ссылок-приглашений.
const botName = () => { try { return bot?.botInfo.username ?? null; } catch { return null; } };
app.use('/api', createApi({ cafe, config, watcher, rates, botName }));
app.use(express.static(path.join(root, '..', 'web'), { extensions: ['html'] }));
// three.js для 3D-сцен экрана клиента: раздаём локально, чтобы касса работала без внешних CDN.
const three = path.join(root, '..', 'node_modules', 'three');
app.use('/vendor/three/build', express.static(path.join(three, 'build'), { maxAge: '7d' }));
app.use('/vendor/three/jsm', express.static(path.join(three, 'examples', 'jsm'), { maxAge: '7d' }));

app.listen(config.port, listenHost(config), () => {
  console.log(`☕ ${config.cafeName}: http://localhost:${config.port}`);
  console.log(`   платежи: ${z.provider}${z.provider === 'devtool' ? ` (${z.lightwalletd})` : ''}, сеть: ${z.network}, подтверждений: ${z.minConf}, валюта: ${config.fiat.toUpperCase()}`);
  if (config.devAuth) console.log('   DEV_AUTH=1: вход без Telegram, роли переключаются вверху страницы');
});

if (config.botToken) {
  const signal = value => { if (process.connected) process.send(value, () => {}); };
  const startBot = () => {
    ({ bot } = createBot({ cafe, config, watcher }));
    let polled = false;
    bot.api.config.use(async (send, method, payload, abort) => {
      const outcome = await send(method, payload, abort);
      if (!polled && method === 'getUpdates' && outcome.ok) {
        polled = true;
        signal(BOT_READY);
      }
      return outcome;
    });
    bot.start({ drop_pending_updates: false, onStart: me => {
      console.log(`   бот: @${me.username}`);
    } }).catch(() => {
      console.error('[bot] Не удалось запустить бота; проверьте BOT_TOKEN и подключение.');
      signal(BOT_FAILED);
    });
    const stop = () => bot.stop().finally(() => process.exit(0));
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  };
  if (!whenBotAllowed(process, process.env.ZECBREW_WAIT_TO_POLL === '1', startBot)) {
    console.error('[bot] Ожидается запуск через Telegram launcher с IPC.');
  }
} else {
  console.log('   BOT_TOKEN не задан — бот не запущен');
}
