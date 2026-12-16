// Local view-only setup. Never accepts a seed or a spending key.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { config } from '../src/config.js';
import { assertChain, DevtoolProvider, requireDevtool, runDevtool, walletAddress } from '../src/zcash/devtool.js';
import { LightwalletdClient } from '../src/zcash/lightwalletd.js';

async function main() {
  const { values: { birthday, testnet } } = parseArgs({ options: {
    birthday: { type: 'string' }, testnet: { type: 'boolean' },
  } });
  const z = config.zcash;
  requireDevtool(z, testnet);
  if (birthday != null && !/^[1-9]\d{0,9}$/.test(birthday)) throw new Error('Проверьте --birthday');
  const lwd = new LightwalletdClient(z.lightwalletd);
  try {
    const info = await assertChain(lwd, z.network);
    if (birthday != null && (Number(birthday) < info.saplingActivationHeight || Number(birthday) > info.blockHeight)) {
      throw new Error('Укажите --birthday между активацией Sapling и текущей высотой сети');
    }
    const dir = z.walletDir;
    if (!fs.existsSync(path.join(dir, 'data.sqlite'))) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (fs.readdirSync(dir).length) throw new Error('DEVTOOL_WALLET_DIR не пуст. Возьмите отдельную папку.');
      console.log('Создаю view-only аккаунт кассы…');
      await runDevtool(z.devtoolBin, [
        'wallet', '-w', dir, 'init-fvk', '--name', 'zecbrew', '--fvk', z.ufvk, '-s', z.lightwalletd,
        ...(birthday ? ['--birthday', birthday] : []),
      ]);
    } else {
      if (birthday != null) throw new Error('--birthday не меняет существующий кошелёк. Используйте новую папку.');
      console.log('Существующий кошелёк: проверяю аккаунт и продолжаю синхронизацию.');
    }
    const provider = new DevtoolProvider({
      bin: z.devtoolBin, walletDir: dir, server: z.lightwalletd, lwd,
      network: z.network, ufvk: z.ufvk, address: walletAddress(z),
    });
    console.log('Проверяю адрес, синхронизирую блоки и memo…');
    await provider.received();
    console.log('Готово. Следующий шаг: npm run ' + (testnet ? 'testnet:check' : 'zcash:check'));
  } finally { lwd.close(); }
}

try { await main(); }
catch (e) {
  console.error(e.code ? 'Проверьте аргументы, папку кошелька и сеть.' : e.message);
  process.exitCode = 1;
}
