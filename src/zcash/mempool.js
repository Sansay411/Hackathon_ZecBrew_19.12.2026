// Payments seen in the mempool, before a block includes them.
// `zcash-devtool wallet watch-mempool` (tools/zcash-devtool-watch-mempool.patch) reads the
// lightwalletd mempool stream, decrypts it locally with the viewing key and prints one JSON
// line per incoming output. These notes carry zero confirmations: the till shows them at
// once, the ledger counts the money only after a block.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { noteKey } from './watcher.js';

const TXID = /^[0-9a-f]{64}$/;

export function parseSighting(line) {
  let n;
  try { n = JSON.parse(line); } catch { return null; }
  if (!TXID.test(n?.txid) || !['orchard', 'ironwood'].includes(n.pool) ||
      !Number.isSafeInteger(n.index) || n.index < 0 || !Number.isSafeInteger(n.zat) || n.zat <= 0 ||
      !/^u(test)?1[a-z0-9]+$/.test(n.address)) return null;
  // The memo is left to the wallet: the order is matched by its own address.
  return { txid: n.txid, pool: n.pool, index: n.index, zat: n.zat, address: n.address, memo: '', height: null, confirmations: 0 };
}

export class MempoolWatch {
  constructor({ bin, args, env, onPayment, spawnImpl = spawn, ttlMs = 10 * 60_000, retryMs = 2000, now = Date.now, log = console }) {
    Object.assign(this, { bin, args, env, onPayment, spawnImpl, ttlMs, retryMs, now, log });
    this.seen = new Map();
    this.child = null;
    this.timer = null;
    this.failures = 0;
    this.stopped = false;
  }

  start() {
    if (this.stopped) return;
    const child = this.spawnImpl(this.bin, this.args, { env: this.env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    this.child = child;
    let ended = false;
    const retry = () => {
      if (ended || this.stopped) return;
      ended = true;
      this.failures++;
      // A devtool without this command exits at once: back off instead of spinning.
      if (this.failures === 3) this.log.error('[mempool] Нет связи с мемпулом. Оплата появится после блока.');
      this.timer = setTimeout(() => this.start(), Math.min(this.retryMs * 2 ** Math.min(this.failures - 1, 5), 60_000));
      this.timer.unref?.();
    };
    child.on('error', retry);
    child.on('exit', retry);
    createInterface({ input: child.stdout }).on('line', (line) => this.accept(line));
  }

  accept(line) {
    if (line.startsWith('{')) this.failures = 0;
    const note = parseSighting(line);
    if (!note) return;
    const key = noteKey(note);
    const fresh = !this.seen.has(key);
    this.seen.set(key, { note, at: this.now() });
    if (fresh) this.onPayment?.(note);
  }

  /** Sightings the wallet does not hold yet. The server re-sends the mempool after every block. */
  pending(walletNotes) {
    const known = new Set(walletNotes.map(noteKey));
    const out = [];
    for (const [key, { note, at }] of this.seen) {
      if (this.now() - at > this.ttlMs) this.seen.delete(key);
      else if (!known.has(key)) out.push(note);
    }
    return out;
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.child?.kill();
  }
}
