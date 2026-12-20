// Read-only preflight. Never prints private addresses, balances, memos, UFVK or RPC credentials.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { assertLedgerScope } from '../src/db.js';
import { telegramLedger } from './telegram-runtime.mjs';
import { config, unsafeConfigError } from '../src/config.js';
import { LightwalletdClient, txidToBytes } from '../src/zcash/lightwalletd.js';
import { assertChain, readWalletState, requireDevtool, runDevtool, verifyPaidOutput, walletAddress, walletScanReady, walletTipFresh } from '../src/zcash/devtool.js';
import { RpcProvider } from '../src/zcash/watcher.js';

async function preflight({ tx, testnet, networkOnly, telegram }) {
  const z = config.zcash;
  if (tx !== undefined) txidToBytes(tx);
  if (!testnet && !networkOnly && z.provider === 'rpc') {
    if (tx !== undefined) throw new Error('Сверка --tx доступна для devtool');
    const rpc = new RpcProvider({ network: z.network, url: z.rpcUrl, user: z.rpcUser, password: z.rpcPassword, address: z.address });
    const info = await rpc.call('getblockchaininfo').catch(() => { throw new Error('Узел RPC недоступен'); });
    if (info.chain !== z.network || info.initial_block_download_complete === false) throw new Error('Проверьте сеть и синхронизацию узла RPC');
    await rpc.received().catch(() => { throw new Error('Не удалось проверить входящие RPC'); });
    console.log('RPC: сеть и доступ к поступлениям проверены');
    return;
  }
  if (!networkOnly) requireDevtool(z, testnet);
  const lwd = new LightwalletdClient(networkOnly ? 'testnet.zec.rocks:443' : z.lightwalletd);
  try {
    await assertChain(lwd, networkOnly ? 'test' : z.network);
    const { height: tip } = await lwd.getLatestBlock();
    console.log(`lightwalletd: сеть ${networkOnly ? 'test' : z.network}, высота ${tip}.`);
    if (networkOnly) return;
    const file = path.join(z.walletDir, 'data.sqlite');
    if (!fs.existsSync(file)) throw new Error('Нет view-only кошелька: npm run ' + (testnet ? 'testnet:init' : 'wallet:init'));
    z.address = walletAddress(z);
    await runDevtool(z.devtoolBin, ['wallet', '-w', z.walletDir, 'find-account', z.address], { timeoutMs: 15_000 });
    const { height, complete, notes, blockTime } = readWalletState(file, z.ufvk);
    const ready = complete && walletScanReady(tip, height) && walletTipFresh(blockTime, z.network);
    console.log(`Локальный view-only аккаунт и адрес проверены. Последний блок: ${height ?? 'нет'}.`);
    if (tx !== undefined) {
      if (!ready) throw new Error('Дождитесь актуальной синхронизации кошелька перед сверкой платежа.');
      const ledger = telegram ? telegramLedger(process.env) : config.dbPath;
      const scope = [telegram || !config.devAuth ? 'telegram' : 'local', z.network, z.provider].join(':');
      assertLedgerScope(ledger, scope);
      const mined = await lwd.getTransaction(tx);
      verifyPaidOutput(ledger, tx.toLowerCase(), mined, notes, tip, z.minConf, z.network, z.toleranceZat);
      console.log(`Оплачено: блок ${mined.height}, подтверждений в сети: ${tip - mined.height + 1}. Адрес, выход и сумма совпали.`);
    }
    if (!ready) {
      console.warn('Кошелёк отстаёт. При запуске кассы начнётся sync. До завершения не принимайте оплату.');
    }
  } finally { lwd.close(); }
}

try {
  const { values } = parseArgs({ options: {
    telegram: { type: 'boolean' }, tx: { type: 'string' }, start: { type: 'boolean' }, testnet: { type: 'boolean' }, networkOnly: { type: 'boolean' },
  } });
  if ((values.telegram && (!values.testnet || values.start || values.networkOnly)) || (values.start && (!values.testnet || values.tx !== undefined)) ||
      (values.networkOnly && (values.start || values.testnet || values.tx !== undefined))) throw new Error('Несовместимые параметры');
  await preflight(values);
  if (values.start) {
    const unsafe = unsafeConfigError();
    if (unsafe) throw new Error(unsafe);
    await import('../src/server.js');
  }
} catch (e) {
  console.error(e.code ? 'Проверьте аргументы, сеть, доступ к кошельку и SQLite кассы.' : e.message);
  process.exitCode = 1;
}
