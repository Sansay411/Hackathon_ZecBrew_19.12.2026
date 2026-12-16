// Провайдер платежей на view-only кошельке zcash-devtool (https://github.com/zcash/zcash-devtool).
//
// Как это работает:
//   1. Кошелёк создаётся один раз из UFVK кассы: `wallet init-fvk` (spend-ключа нет, тратить нельзя).
//   2. Каждые SYNC_MS касса запускает `wallet sync`: кошелёк скачивает компактные блоки с lightwalletd
//      и сам расшифровывает ноты ключом просмотра. Ключ не покидает машину кассы.
//   3. Касса читает результат напрямую из SQLite кошелька (представления v_tx_outputs / v_transactions
//      библиотеки zcash_client_sqlite) — без разбора текстового вывода.
//   4. Подтверждения = вершина цепочки (GetLatestBlock у lightwalletd) − высота блока + 1.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decodeMemo } from './watcher.js';

const POOL = { 0: 'transparent', 2: 'sapling', 3: 'orchard' };

export const txidHex = (bytes) => Buffer.from(bytes).reverse().toString('hex');

/** Полученные кассой выходы (не сдача и не наши же переводы). */
export function readWalletNotes(dbFile) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const rows = db
      .prepare(
        `SELECT o.txid, o.output_pool, o.output_index, o.value, o.memo,
                MAX(t.mined_height) AS mined_height, MAX(COALESCE(t.expired_unmined, 0)) AS expired
         FROM v_tx_outputs o
         JOIN v_transactions t ON t.txid = o.txid
         WHERE o.to_account_uuid IS NOT NULL
           AND o.from_account_uuid IS NULL
           AND COALESCE(o.is_change, 0) = 0
         GROUP BY o.txid, o.output_pool, o.output_index`,
      )
      .all();
    return rows
      .filter((r) => !r.expired)
      .map((r) => ({
        txid: txidHex(r.txid),
        pool: POOL[r.output_pool] ?? String(r.output_pool),
        index: Number(r.output_index),
        zat: Number(r.value),
        memo: decodeMemo(r.memo),
        height: r.mined_height == null ? null : Number(r.mined_height),
      }));
  } finally {
    db.close();
  }
}

function run(bin, args, { timeoutMs }) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      if (err) {
        const tail = String(stderr || stdout || err.message).trim().split('\n').slice(-3).join(' | ');
        return reject(new Error(`zcash-devtool ${args[3]}: ${tail}`));
      }
      resolve(stdout);
    });
  });
}

export class DevtoolProvider {
  /**
   * @param {object} o
   * @param {string} o.bin        путь к zcash-devtool
   * @param {string} o.walletDir  папка view-only кошелька
   * @param {string} o.server     lightwalletd host:port
   * @param {import('./lightwalletd.js').LightwalletdClient} o.lwd
   * @param {number} o.syncMs     не чаще одного sync за этот интервал
   */
  constructor({ bin, walletDir, server, lwd, syncMs = 15_000, timeoutMs = 10 * 60_000, runImpl = run }) {
    this.name = 'devtool';
    Object.assign(this, { bin, walletDir, server, lwd, syncMs, timeoutMs, run: runImpl });
    this.dbFile = path.join(walletDir, 'data.sqlite');
    this.lastSync = 0;
    this.syncing = null;
  }

  ready() {
    return fs.existsSync(this.dbFile);
  }

  async sync() {
    if (Date.now() - this.lastSync < this.syncMs) return;
    this.syncing ||= this.run(this.bin, ['wallet', '-w', this.walletDir, 'sync', '-s', this.server], {
      timeoutMs: this.timeoutMs,
    }).finally(() => {
      this.lastSync = Date.now();
      this.syncing = null;
    });
    await this.syncing;
  }

  async tip() {
    return (await this.lwd.getLatestBlock()).height;
  }

  async received() {
    if (!this.ready()) {
      throw new Error(`view-only кошелёк не создан: ${this.dbFile}. Запустите npm run wallet:init`);
    }
    await this.sync();
    const tip = await this.tip();
    return readWalletNotes(this.dbFile).map((n) => ({
      ...n,
      confirmations: n.height == null ? 0 : Math.max(0, tip - n.height + 1),
    }));
  }
}
