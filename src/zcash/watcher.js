// Отслеживание входящих платежей.
// Провайдер отдаёт список полученных нот (выходов) на адрес кассы в едином виде:
//   { txid, pool, index, zat, memo, height|null, confirmations }
// Провайдеры:
//   mock    — демо без сети: платёж «приходит» по кнопке, подтверждения растут каждый тик;
//   devtool — view-only кошелёк zcash-devtool (UFVK + lightwalletd), см. devtool.js;
//   rpc     — узел zcashd / zallet по JSON-RPC (z_listreceivedbyaddress), узлу нужен только ключ просмотра.
import { randomBytes } from 'node:crypto';

// Решение «оплачен / недоплата / ждём подтверждений» принимает CafeService.ingestPayments.

/** Memo: hex-строка или Buffer на 512 байт, дополненный нулями (ZIP-302). */
export function decodeMemo(memo) {
  if (!memo) return '';
  const buf = Buffer.isBuffer(memo) || memo instanceof Uint8Array ? Buffer.from(memo) : Buffer.from(memo, 'hex');
  if (buf.length === 0 || buf[0] === 0xf6) return ''; // 0xF6 = «пустой memo»
  if (buf[0] > 0xf4) return ''; // не текст
  let end = buf.length;
  while (end > 0 && buf[end - 1] === 0) end--;
  return buf.subarray(0, end).toString('utf8');
}

export const noteKey = (n) => `${n.txid}:${n.pool ?? ''}:${n.index ?? 0}`;

const CODE_RE = /ZB-[23456789A-HJKMNP-Z]{6}/i;

/** Код заказа из memo, если клиент его не стёр. */
export const codeFromMemo = (memo) => (memo || '').match(CODE_RE)?.[0].toUpperCase() ?? null;

/**
 * К какому заказу относится нота.
 *  1) по коду в memo — среди всех недавних заказов (даже отменённых: деньги нужно увидеть и вернуть);
 *  2) memo пустой — по точной сумме, если среди открытых заказов без оплат она ровно одна.
 * Возвращает { order, match: 'memo' | 'amount' } или { order: null, match: 'none' }.
 */
export function attributeNote(note, recentOrders) {
  const code = codeFromMemo(note.memo);
  if (code) {
    const order = recentOrders.find((o) => o.code === code);
    if (order) return { order, match: 'memo' };
    return { order: null, match: 'none' };
  }
  if (!note.memo) {
    const same = recentOrders.filter(
      (o) => ['pending', 'expired'].includes(o.status) && !o.seen_zat && o.amount_zat === note.zat,
    );
    if (same.length === 1) return { order: same[0], match: 'amount' };
  }
  return { order: null, match: 'none' };
}

export class RpcProvider {
  constructor({ url, user, password, address, network, fetchImpl = globalThis.fetch }) {
    this.name = 'rpc';
    this.url = url;
    this.address = address;
    this.network = network;
    this.auth = user ? `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` : null;
    this.fetch = fetchImpl;
    this.id = 0;
  }

  async call(method, params = []) {
    const headers = { 'content-type': 'application/json' };
    if (this.auth) headers.authorization = this.auth;
    const res = await this.fetch(this.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '1.0', id: ++this.id, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || !Object.hasOwn(body, 'result')) throw new Error(`RPC ${method}: HTTP ${res.status}`);
    if (body.error) throw new Error(`RPC ${method}: ${body.error.message}`);
    return body.result;
  }

  async tip() {
    return this.call('getblockcount');
  }

  async received() {
    const chain = await this.call('getblockchaininfo');
    if (!chain || chain.chain !== this.network || chain.initial_block_download_complete === false ||
        chain.initialblockdownload === true || !Number.isSafeInteger(chain.blocks) || chain.blocks < 1 ||
        (Number.isFinite(chain.headers) && chain.headers - chain.blocks > 2)) {
      throw new Error('RPC: узел не готов или подключён к другой сети');
    }
    // minconf 0: видим и неподтверждённые, решение по подтверждениям принимает касса.
    const rows = await this.call('z_listreceivedbyaddress', [this.address, 0]);
    if (!Array.isArray(rows)) throw new Error('RPC: нет полного списка поступлений');
    this.observedTip = chain.blocks;
    return rows
      .filter((r) => !r.change)
      .map((r) => ({
        txid: r.txid,
        pool: r.pool ?? '',
        index: r.outindex ?? r.actionidx ?? r.jsoutindex ?? 0,
        zat: r.amountZat ?? Math.round(r.amount * 1e8),
        memo: r.memoStr ?? decodeMemo(r.memo),
        height: r.blockheight ?? null,
        // Some node versions report only blockheight. Never trust a depth
        // larger than the validated node tip can actually support.
        confirmations: Number.isSafeInteger(r.blockheight) && r.blockheight > 0
          ? Math.min(r.confirmations ?? Infinity, Math.max(0, chain.blocks - r.blockheight + 1)) : 0,
      }));
  }
}

/** Демо-провайдер: «сеть» в памяти. Каждый опрос — новый блок. */
export class MockProvider {
  constructor() {
    this.name = 'mock';
    this.notes = [];
    this.height = 3_000_000;
  }

  /** Клиент «отправил» платёж. Попадает в мемпул (0 подтверждений). */
  pay({ zat, memo = '' }) {
    const txid = randomBytes(32).toString('hex');
    const note = { txid, pool: 'orchard', index: 0, zat, memo, height: null, confirmations: 0 };
    this.notes.push(note);
    return note;
  }

  async tip() {
    return this.height;
  }

  async received() {
    this.height++;
    const out = this.notes.map((n) => ({
      ...n,
      confirmations: n.height == null ? 0 : this.height - n.height + 1,
    }));
    // То, что сейчас в мемпуле, попадёт в следующий блок.
    for (const n of this.notes) if (n.height == null) n.height = this.height + 1;
    return out;
  }
}

export class PaymentWatcher {
  constructor({ orders, provider, minConf = 1, pollMs = 5000, log = console, now = Date.now }) {
    Object.assign(this, { orders, provider, minConf, pollMs, log, now });
    this.timer = null;
    this.busy = false;
    this.lastSuccessfulPoll = null;
    this.status = { provider: provider.name, lastSyncAt: null, lastError: null, tip: null, notes: 0 };
  }

  start() {
    this.tick();
    this.timer = setInterval(() => this.tick(), this.pollMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
  }

  readyForPayment() {
    if (this.provider.name === 'mock') return true;
    if (this.lastSuccessfulPoll == null || this.status.lastError !== null) return false;
    const age = this.now() - this.lastSuccessfulPoll;
    return age >= 0 && age <= Math.max(30_000, this.pollMs * 2);
  }

  /** A mempool sighting must not wait for the chain sync that may be running. */
  flash() {
    const notes = this.readyForPayment() ? this.provider.current?.() : null;
    if (!notes) return void this.tick();
    try {
      this.orders.ingestPayments(notes, { minConf: this.minConf, provider: this.provider.name, syncedAt: this.provider.lastSync });
    } catch {
      this.tick(); // the regular poll reports the reason
    }
  }

  tick() {
    if (this.inFlight) return this.inFlight;
    const work = this.#poll();
    this.inFlight = work.finally(() => { this.inFlight = null; });
    return this.inFlight;
  }

  async #poll() {
    this.busy = true;
    try {
      this.orders.expire();
      const notes = await this.provider.received();
      const changed = this.orders.ingestPayments(notes, {
        minConf: this.minConf, provider: this.provider.name, syncedAt: this.provider.lastSync,
      });
      for (const o of changed) this.log.info(`[watcher] ${o.code}: ${o.phase} (${o.seen_zat}/${o.amount_zat} zat)`);
      const tip = this.provider.observedTip ?? (await this.provider.tip?.().catch(() => null));
      this.status.tip = tip ?? this.status.tip;
      this.lastSuccessfulPoll = this.now();
      Object.assign(this.status, { lastSyncAt: new Date(this.lastSuccessfulPoll).toISOString(), lastError: null, notes: notes.length });
    } catch (e) {
      this.orders.invalidateSnapshot?.();
      const message = e?.message || 'Ошибка сверки';
      if (this.status.lastError !== message) this.log.error(`[watcher] ${message}`);
      this.status.lastError = message;
      this.lastSuccessfulPoll = null;
    } finally {
      this.busy = false;
    }
  }
}
