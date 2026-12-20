// View-only backend: compact blocks → local decryption → full transaction memos.
// No private key or UFVK is sent to lightwalletd. The server sees requests for txids.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { decodeMemo, codeFromMemo, noteKey } from './watcher.js';
import { assertViewOnly, withWalletLock } from './diversified.js';

const POOL = { 0: 'transparent', 2: 'sapling', 3: 'orchard', 4: 'ironwood' };
// Pools that pay a per-bill Orchard receiver. Since Ironwood (NU6.3) a wallet paying that
// same address puts the note in the Ironwood pool instead of Orchard.
export const BILL_POOLS = new Set(['orchard', 'ironwood']);
export const txidHex = (bytes) => Buffer.from(bytes).reverse().toString('hex');

function inspect(dbFile, ufvk, select) {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 3000; BEGIN');
    assertViewOnly(db, ufvk);
    return select(db);
  } finally { db.close(); }
}

function incoming(db) {
  // Obtain the *stored* UA of this receiver. Neither a shared memo nor an
  // amount is evidence that a note was sent to a particular order's address.
  const rows = db.prepare(`
    SELECT o.txid, o.output_pool, o.output_index, o.value, o.memo, t.mined_height, a.address
    FROM v_tx_outputs o
    JOIN v_transactions t ON t.txid = o.txid AND t.account_uuid = o.to_account_uuid
    JOIN v_received_outputs r ON r.transaction_id = o.transaction_id
      AND r.pool = o.output_pool AND r.output_index = o.output_index
    JOIN accounts c ON c.id = r.account_id AND c.uuid = o.to_account_uuid
    LEFT JOIN addresses a ON a.id = r.address_id AND a.account_id = r.account_id AND a.key_scope = 0
    WHERE o.from_account_uuid IS NULL AND COALESCE(o.is_change, 0) = 0
      AND COALESCE(t.expired_unmined, 0) = 0
    ORDER BY o.txid, o.output_pool, o.output_index`).all();
  return rows.map((r) => {
    if (r.txid?.length !== 32 || !Number.isSafeInteger(r.value) || r.value < 0 ||
        !Number.isSafeInteger(r.output_index) || r.output_index < 0 ||
        (r.mined_height != null && (!Number.isSafeInteger(r.mined_height) || r.mined_height <= 0))) {
      throw new Error('Некорректная нота в кошельке');
    }
    return {
      txid: txidHex(r.txid), pool: POOL[r.output_pool] ?? String(r.output_pool),
      index: r.output_index, zat: r.value, memo: decodeMemo(r.memo), height: r.mined_height,
      address: r.address,
    };
  });
}

// zcash_client_sqlite 0.23 scan_queue ranges are half-open; priority 10
// means Scanned. MAX(blocks.height) alone can be past an unscanned gap.
// Only coverage from this account's birthday through the read tip matters.
function hasScanCoverage(db, height) {
  const { birthday } = db.prepare('SELECT MIN(birthday_height) AS birthday FROM accounts').get();
  if (!Number.isSafeInteger(height) || !Number.isSafeInteger(birthday) || birthday > height) return false;
  const ranges = db.prepare(`SELECT block_range_start AS start, block_range_end AS end, priority
    FROM scan_queue WHERE block_range_start <= ? AND block_range_end > ?
    ORDER BY block_range_start`).all(height, birthday);
  let next = birthday;
  for (const { start, end, priority } of ranges) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start > next || end <= next || priority !== 10) return false;
    next = end;
  }
  return next > height;
}

export function readWalletState(dbFile, ufvk) {
  return inspect(dbFile, ufvk, (db) => {
    const hasTime = db.prepare('PRAGMA table_info(blocks)').all().some(c => c.name === 'time');
    const tip = db.prepare('SELECT height, ' + (hasTime ? 'time' : 'NULL') + ' AS blockTime FROM blocks ORDER BY height DESC LIMIT 1').get();
    const height = tip?.height;
    return { height, blockTime: tip?.blockTime, complete: hasScanCoverage(db, height), notes: incoming(db) };
  });
}

export function readWalletNotes(dbFile, ufvk) {
  return inspect(dbFile, ufvk, incoming);
}

export function walletScanReady(tip, height) {
  return Number.isSafeInteger(tip) && Number.isSafeInteger(height) &&
    height > 0 && height <= tip && tip - height <= 2;
}

export function walletTipFresh(blockTime, network, now = Date.now()) {
  // Older wallet schemas expose height only. Their provider also requires a progressing tip.
  if (blockTime == null) return true;
  const age = now / 1000 - blockTime;
  return Number.isSafeInteger(blockTime) && blockTime > 0 && age >= -2 * 3600 &&
    age <= (network === 'test' ? 12 : 3) * 3600;
}

// A public TxID alone does not establish that the café received this payment.
export function verifyPaidOutput(file, txid, tx, notes, tip, minConf, network, toleranceZat = 0) {
  if (!tx) throw new Error('Транзакция отсутствует в основной цепочке этой сети');
  if (!['test', 'main'].includes(network) || !Number.isSafeInteger(tip) ||
      !Number.isSafeInteger(minConf) || minConf < 1 || !Number.isSafeInteger(tx.height) ||
      tx.height < 1 || tip - tx.height + 1 < minConf) throw new Error('Недостаточно подтверждений в сети');
  const matching = notes.filter((n) => n.txid === txid && BILL_POOLS.has(n.pool) && n.height === tx.height && n.address);
  if (!matching.length) throw new Error('Нет входящей ноты с таким txid и высотой у кассы. Дождитесь sync.');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (!Number.isSafeInteger(toleranceZat) || toleranceZat < 0) throw new Error('Некорректный допуск оплаты');
    db.exec('BEGIN');
    const paid = db.prepare(`SELECT o.id,o.code,o.address,o.amount_zat FROM payments p JOIN orders o ON o.id = p.order_id
      WHERE p.txid = ? AND p.pool = ? AND p.output_index = ? AND p.zat = ? AND p.height = ?
        AND p.confirmations >= ? AND p.active = 1 AND p.match = 'address'
        AND p.provider = 'devtool' AND p.network = ?
        AND o.address = ? AND o.status = 'paid' AND o.payment_provider = 'devtool' AND o.payment_network = ?`);
    const candidates = matching.map(n => paid.get(n.txid, n.pool, n.index, n.zat, n.height, minConf, network, n.address, network)).filter(Boolean);
    const snapshot = new Map(notes.map(n => [noteKey(n), n]));
    if (snapshot.size !== notes.length) throw new Error('Повтор выхода в снимке кошелька');
    const ledger = db.prepare(`SELECT txid, pool, output_index AS idx, zat, height, memo FROM payments
      WHERE order_id=? AND active=1 AND match='address' AND provider='devtool' AND network=? AND confirmations>=?`);
    if (!candidates.some(o => {
      if (!Number.isSafeInteger(o.amount_zat) || o.amount_zat <= 0) return false;
      let covered = 0, includesRequested = false;
      for (const row of ledger.all(o.id, network, minConf)) {
        const n = snapshot.get(noteKey({ ...row, index: row.idx }));
        const code = codeFromMemo(n?.memo);
        if (!n || !BILL_POOLS.has(n.pool) || n.address !== o.address || (code && code !== o.code) ||
            n.zat !== row.zat || !Number.isSafeInteger(n.zat) || n.zat <= 0 ||
            (n.memo || '') !== (row.memo || '') || n.height !== row.height || !Number.isSafeInteger(n.height) ||
            n.height <= 0 || tip - n.height + 1 < minConf) continue;
        covered += n.zat;
        if (n.txid === txid && n.height === tx.height) includesRequested = true;
      }
      return includesRequested && Number.isSafeInteger(covered) && covered > 0 && covered + toleranceZat >= o.amount_zat;
    })) {
      throw new Error('Выход получен, но соответствующий заказ ещё не отмечен «Оплачено».');
    }
  } finally { db.close(); }
}

export function requireDevtool(z, testnet = false) {
  if (z.provider !== 'devtool' || !['main', 'test'].includes(z.network) || (testnet && z.network !== 'test')) {
    throw new Error('Проверьте PAYMENT_PROVIDER=devtool и ZCASH_NETWORK' + (testnet ? '=test в env.testnet' : ''));
  }
  const prefix = z.network === 'test' ? 'uviewtest1' : 'uview1';
  if (!z.ufvk?.startsWith(prefix) || !/^[a-z0-9]{100,4096}$/.test(z.ufvk)) {
    throw new Error('Нужен ZCASH_UFVK для выбранной сети. Не вводите seed или ключ траты.');
  }
  if (!/^[a-z0-9.-]+:[0-9]{1,5}$/i.test(z.lightwalletd)) throw new Error('LIGHTWALLETD: нужен host:port');
  if (testnet && (!Number.isSafeInteger(z.minConf) || z.minConf < 1 || z.toleranceZat !== 0)) {
    throw new Error('Testnet: ZCASH_MINCONF >= 1, ZCASH_TOLERANCE_ZAT=0');
  }
}

// For legacy config only. A per-order UA must come from the address allocator.
export function walletAddress(z) {
  return inspect(path.join(z.walletDir, 'data.sqlite'), z.ufvk, (db) => {
    const supplied = z.address && !z.address.startsWith('utest1devplaceholder');
    const address = supplied ? z.address : db.prepare(
      'SELECT address FROM addresses WHERE key_scope = 0 AND address LIKE ? ORDER BY id LIMIT 1',
    ).get(z.network === 'test' ? 'utest1%' : 'u1%')?.address;
    if (!(z.network === 'test' ? /^utest1[a-z0-9]+$/ : /^u1[a-z0-9]+$/).test(address ?? '')) {
      throw new Error('Нет Unified Address нужной сети. Проверьте ZCASH_ADDRESS и кошелёк.');
    }
    return address;
  });
}

// Never log argv or forward either output stream. init-fvk takes a viewing key
// in argv; find-account can print it, and even an execFile error can repeat it.
export const devtoolEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(path|systemroot|windir|temp|tmp|tmpdir|home|userprofile|localappdata|appdata|lang|ssl_cert_file|ssl_cert_dir)$/i.test(key)));

export function runDevtool(bin, args, { timeoutMs = 600_000 } = {}) {
  const env = devtoolEnv();
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true, env, maxBuffer: 16 << 20 }, (err) => {
      if (!err) return resolve();
      const reason = err.code === 'ENOENT' ? 'проверьте DEVTOOL_BIN'
        : err.killed ? 'таймаут или превышен лимит вывода' : 'ошибка запуска или данных кошелька';
      reject(new Error(`zcash-devtool ${args[3]}: ${reason}`));
    });
  });
}

export async function assertChain(lwd, network) {
  const info = await lwd.getLightdInfo();
  if (!['main', 'test'].includes(network) || info.chainName !== network || !(info.blockHeight > 0)) {
    throw new Error('lightwalletd: сеть не совпадает с ZCASH_NETWORK или высота недоступна');
  }
  if (info.estimatedHeight > info.blockHeight + (network === 'test' ? 24 : 8)) {
    throw new Error('lightwalletd: узел отстаёт от ожидаемой вершины');
  }
  return info;
}

export class DevtoolProvider {
  constructor({ bin, walletDir, server, lwd, network, ufvk, address, syncMs = 15_000, timeoutMs = 600_000, runImpl = runDevtool }) {
    this.name = 'devtool';
    Object.assign(this, { bin, walletDir, server, lwd, network, ufvk, address, syncMs, timeoutMs, run: runImpl });
    this.dbFile = path.join(walletDir, 'data.sqlite');
    this.lastSync = 0;
    this.observedTip = null;
    this.syncing = null;
    this.walletNotes = null;
    this.mempool = null;
  }

  /** Last complete wallet read plus what is still in the mempool, without waiting for a sync. */
  current() {
    if (!this.walletNotes) return null;
    return [...this.walletNotes, ...(this.mempool?.pending(this.walletNotes) ?? [])];
  }

  ready() { return fs.existsSync(this.dbFile); }

  async sync() {
    if (this.syncing) return this.syncing;
    if (Date.now() - this.lastSync < this.syncMs) return;
    this.syncing = withWalletLock(this.walletDir, async () => {
      inspect(this.dbFile, this.ufvk, () => {});
      await assertChain(this.lwd, this.network);
      const invoke = (...cmd) => this.run(this.bin, ['wallet', '-w', this.walletDir, ...cmd], { timeoutMs: this.timeoutMs });
      if (!this.lastSync && this.address) await invoke('find-account', this.address);
      await invoke('sync', '-s', this.server);
      // A compact block contains no complete ZIP-302 memo. Fetch the full
      // transactions when needed; only the wallet on this machine decrypts them.
      const needsData = inspect(this.dbFile, this.ufvk, (db) =>
        db.prepare('SELECT 1 FROM transactions WHERE mined_height IS NOT NULL AND raw IS NULL LIMIT 1').get());
      if (needsData) await invoke('enhance', '-s', this.server);
      this.lastSync = Date.now(); // a failed attempt must not open the cache
    }).finally(() => { this.syncing = null; });
    return this.syncing;
  }

  async tip() { return (await this.lwd.getLatestBlock()).height; }

  async received() {
    if (!this.ready()) throw new Error('Нет view-only кошелька: npm run testnet:init или npm run wallet:init');
    await this.sync();
    const tip = await this.tip();
    const { height, blockTime, complete, notes } = readWalletState(this.dbFile, this.ufvk);
    // An incomplete or regressed wallet snapshot is not evidence that outputs
    // disappeared. Do not send it to the ledger or advertise payable invoices.
    if (!complete || !walletScanReady(tip, height) || !walletTipFresh(blockTime, this.network)) throw new Error('Кошелёк ещё синхронизируется или сеть недоступна');
    if (this.observedTip !== tip) this.lastTipChange = Date.now();
    if (Date.now() - this.lastTipChange > (this.network === 'test' ? 12 : 3) * 3600_000) throw new Error('Вершина цепочки давно не менялась');
    this.observedTip = tip;
    this.walletNotes = notes.map((n) => ({
      ...n,
      confirmations: n.height == null ? 0 : Math.max(0, height - n.height + 1),
    }));
    return this.current();
  }
}
