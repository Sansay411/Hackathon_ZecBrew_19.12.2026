// Проверка подключения к Zcash: npm run zcash:check [-- --tx <txid>]
// Ничего не меняет, только читает: lightwalletd, view-only кошелёк или узел RPC.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../src/config.js';
import { LightwalletdClient } from '../src/zcash/lightwalletd.js';
import { readWalletNotes } from '../src/zcash/devtool.js';
import { RpcProvider } from '../src/zcash/watcher.js';
import { formatZec } from '../src/zcash/zip321.js';

const z = config.zcash;
const ok = (m) => console.log(`  ✅ ${m}`);
const bad = (m) => { console.log(`  ❌ ${m}`); process.exitCode = 1; };
const warn = (m) => console.log(`  ⚠️  ${m}`);
const txArg = process.argv.indexOf('--tx');
const txid = txArg > 0 ? process.argv[txArg + 1] : null;

console.log(`Zcash: сеть ${z.network}, провайдер ${z.provider}, подтверждений ${z.minConf}`);

console.log('\nКлючи и адрес');
const test = z.network !== 'main';
const addrOk = test ? /^(utest1|ztestsapling1|tm)/.test(z.address) : /^(u1|zs1|t1|t3)/.test(z.address);
if (!z.address || z.address.startsWith('utest1devplaceholder')) bad('ZCASH_ADDRESS не задан (нужен адрес кассы)');
else if (!addrOk) bad(`адрес ${z.address.slice(0, 12)}… не из сети ${z.network}`);
else ok(`адрес кассы ${z.address.slice(0, 16)}…`);
if (/^(t1|t3|tm)/.test(z.address)) warn('прозрачный адрес: memo не будет, сопоставление только по сумме');
const ufvkOk = test ? z.ufvk.startsWith('uviewtest1') : z.ufvk.startsWith('uview1');
if (!z.ufvk) (z.provider === 'devtool' ? bad : warn)('ZCASH_UFVK не задан');
else if (!ufvkOk) bad(`UFVK не из сети ${z.network}`);
else ok('UFVK задан (ключ просмотра, тратить им нельзя)');

let tip = null;
if (z.provider !== 'rpc') {
  console.log(`\nlightwalletd ${z.lightwalletd}`);
  const lwd = new LightwalletdClient(z.lightwalletd);
  try {
    const info = await lwd.getLightdInfo();
    tip = info.blockHeight;
    const want = test ? 'test' : 'main';
    (info.chainName === want ? ok : bad)(`${info.vendor} ${info.version}, сеть ${info.chainName}, высота ${info.blockHeight}`);
    if (txid) {
      const t = await lwd.getTransaction(txid);
      if (!t) bad(`tx ${txid.slice(0, 12)}… сервер не знает`);
      else if (!t.height) warn(`tx ${txid.slice(0, 12)}… в мемпуле`);
      else ok(`tx ${txid.slice(0, 12)}… в блоке ${t.height}, подтверждений ${tip - t.height + 1}`);
    }
  } catch (e) {
    bad(e.message);
  } finally {
    lwd.close();
  }
}

if (z.provider === 'devtool') {
  console.log(`\nview-only кошелёк ${z.walletDir}`);
  try {
    execFileSync(z.devtoolBin, ['--help'], { stdio: 'ignore', windowsHide: true });
    ok(`zcash-devtool найден: ${z.devtoolBin}`);
  } catch {
    bad(`zcash-devtool не найден (${z.devtoolBin}). Укажите DEVTOOL_BIN`);
  }
  const dbFile = path.join(z.walletDir, 'data.sqlite');
  if (!fs.existsSync(dbFile)) bad('кошелёк не создан: npm run wallet:init');
  else {
    const db = new DatabaseSync(dbFile, { readOnly: true });
    const scanned = db.prepare('SELECT MAX(height) AS h FROM blocks').get()?.h;
    db.close();
    const notes = readWalletNotes(dbFile);
    const total = notes.reduce((s, n) => s + n.zat, 0);
    ok(`просканировано до ${scanned ?? '—'}${tip ? ` (вершина ${tip}, отставание ${tip - (scanned ?? 0)})` : ''}`);
    ok(`входящих нот: ${notes.length}, всего ${formatZec(total)} ZEC`);
    for (const n of notes.slice(-5)) console.log(`     ${n.txid.slice(0, 12)}… ${formatZec(n.zat)} ZEC  memo: ${n.memo || '—'}  блок ${n.height ?? 'мемпул'}`);
  }
}

if (z.provider === 'rpc') {
  console.log(`\nузел ${z.rpcUrl}`);
  const rpc = new RpcProvider({ url: z.rpcUrl, user: z.rpcUser, password: z.rpcPassword, address: z.address });
  try {
    const info = await rpc.call('getblockchaininfo');
    ok(`сеть ${info.chain}, блоков ${info.blocks}${info.initial_block_download_complete === false ? ' (ещё синхронизируется)' : ''}`);
    const notes = await rpc.received();
    ok(`входящих нот на адрес: ${notes.length}`);
  } catch (e) {
    bad(e.message);
  }
}

if (z.provider === 'mock') warn('PAYMENT_PROVIDER=mock — это демо, настоящие платежи не отслеживаются');
console.log(process.exitCode ? '\nЕсть проблемы ↑' : '\nВсё готово');
