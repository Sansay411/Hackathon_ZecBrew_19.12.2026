import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, unsafeConfigError } from './config.js';
import { openDb } from './db.js';
import { CafeService } from './services/orders.js';
import { RateService } from './zcash/rates.js';
import { MockProvider, PaymentWatcher, RpcProvider } from './zcash/watcher.js';
import { DevtoolProvider } from './zcash/devtool.js';
import { LightwalletdClient } from './zcash/lightwalletd.js';
import { createApi } from './api.js';
import { createPublicApi } from './display.js';
import { createBot } from './bot.js';

const unsafe = unsafeConfigError();
if (unsafe) {
  console.error(`⛔ ${unsafe}`);
  process.exit(1);
}

const root = path.dirname(fileURLToPath(import.meta.url));

const db = openDb(config.dbPath);
const rates = new RateService({ fiat: config.fiat, fixedRate: config.fixedRate, ...config.rates });
rates.start();
const cafe = new CafeService({ db, rates, config });

if (config.devAuth) {
  // Тестовая команда для работы в браузере без Telegram.
  cafe.upsertStaff({ tg_id: 1001, name: 'Айгерим (владелец)', role: 'owner' });
  cafe.upsertStaff({ tg_id: 1002, name: 'Тимур (бариста)', role: 'barista' });
  cafe.upsertStaff({ tg_id: 1003, name: 'Сауле (бухгалтер)', role: 'accountant' });
}

const z = config.zcash;
function makeProvider() {
  if (z.provider === 'rpc') {
    return new RpcProvider({ url: z.rpcUrl, user: z.rpcUser, password: z.rpcPassword, address: z.address });
  }
  if (z.provider === 'devtool') {
    const lwd = new LightwalletdClient(z.lightwalletd);
    return new DevtoolProvider({ bin: z.devtoolBin, walletDir: z.walletDir, server: z.lightwalletd, lwd, syncMs: z.syncMs });
  }
  if (z.provider !== 'mock') throw new Error(`PAYMENT_PROVIDER: mock | devtool | rpc, а не «${z.provider}»`);
  return new MockProvider();
}
const watcher = new PaymentWatcher({ orders: cafe, provider: makeProvider(), minConf: z.minConf, pollMs: z.pollMs });
watcher.start();

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => { res.set('Referrer-Policy', 'no-referrer'); next(); });
app.locals.watcher = watcher;
app.use('/api/public', createPublicApi({ cafe, config, rates }));
app.use('/api', createApi({ cafe, config, watcher, rates }));
app.use(express.static(path.join(root, '..', 'web'), { extensions: ['html'] }));
// three.js для 3D-сцен экрана клиента: раздаём локально, чтобы касса работала без внешних CDN.
const three = path.join(root, '..', 'node_modules', 'three');
app.use('/vendor/three/build', express.static(path.join(three, 'build'), { maxAge: '7d' }));
app.use('/vendor/three/jsm', express.static(path.join(three, 'examples', 'jsm'), { maxAge: '7d' }));

app.listen(config.port, config.devAuth ? '127.0.0.1' : undefined, () => {
  console.log(`☕ ${config.cafeName}: http://localhost:${config.port}`);
  console.log(`   платежи: ${z.provider}${z.provider === 'devtool' ? ` (${z.lightwalletd})` : ''}, сеть: ${z.network}, подтверждений: ${z.minConf}, валюта: ${config.fiat.toUpperCase()}`);
  if (config.devAuth) console.log('   DEV_AUTH=1: вход без Telegram, роли переключаются вверху страницы');
});

if (config.botToken) {
  const { bot } = createBot({ cafe, config, watcher });
  bot.start({ onStart: (me) => console.log(`   бот: @${me.username}`) }).catch((e) => console.error('[bot]', e.message));
  const stop = () => bot.stop().finally(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} else {
  console.log('   BOT_TOKEN не задан — бот не запущен');
}
