// Создаёт view-only кошелёк кассы из UFVK: npm run wallet:init [-- --birthday <высота>]
// Spend-ключ здесь не участвует: этим кошельком можно только видеть входящие платежи.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { config } from '../src/config.js';

const z = config.zcash;
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : null;
};
if (!z.ufvk) {
  console.error('Задайте ZCASH_UFVK (uviewtest1… для testnet) в .env');
  process.exit(1);
}
if (fs.existsSync(path.join(z.walletDir, 'data.sqlite'))) {
  console.log(`Кошелёк уже есть: ${z.walletDir}. Чтобы пересоздать, удалите папку вручную.`);
  process.exit(0);
}
fs.mkdirSync(z.walletDir, { recursive: true });
// Высота «рождения»: с неё начнётся сканирование. По умолчанию devtool берёт вершину − 100.
// Если на адрес уже приходили платежи, укажите высоту чуть раньше первого из них.
const birthday = arg('--birthday');
const args = ['wallet', '-w', z.walletDir, 'init-fvk', '--name', 'zecbrew', '--fvk', z.ufvk, '-s', z.lightwalletd];
if (birthday) args.push('--birthday', birthday);
console.log(`> ${z.devtoolBin} wallet -w ${z.walletDir} init-fvk --name zecbrew --fvk uview… -s ${z.lightwalletd}${birthday ? ` --birthday ${birthday}` : ''}`);
const r = spawnSync(z.devtoolBin, args, { stdio: 'inherit', windowsHide: true });
if (r.error) {
  console.error(`Не удалось запустить ${z.devtoolBin}: ${r.error.message}. Укажите путь в DEVTOOL_BIN`);
  process.exit(1);
}
if (r.status !== 0) process.exit(r.status);
console.log('\nПервая синхронизация…');
const s = spawnSync(z.devtoolBin, ['wallet', '-w', z.walletDir, 'sync', '-s', z.lightwalletd], { stdio: 'inherit', windowsHide: true });
process.exit(s.status ?? 1);
