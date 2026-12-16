import { codeFromMemo, noteKey } from './watcher.js';
import { formatZec } from './zip321.js';

const TXID = /^[0-9a-f]{64}$/;
const positive = (n) => Number.isSafeInteger(n) && n > 0;

// The only input here is a complete read of devtool's local, UFVK-scanned wallet.
// No HTTP/client-supplied receipt, explorer lookup, amount or memo can substitute for it.
export function walletSnapshot(notes, minConf) {
  if (!positive(minConf)) throw new Error('Для devtool нужно хотя бы одно подтверждение');
  const outputs = new Map();
  for (const n of notes) {
    if (n.zat === 0) continue;
    if (!TXID.test(n.txid) || !positive(n.zat) || n.zat > 2_100_000_000_000_000 ||
        !Number.isSafeInteger(n.index) || n.index < 0 || !Number.isSafeInteger(n.confirmations) ||
        n.confirmations < 0 || (n.height != null && !positive(n.height)) ||
        (n.confirmations > 0 && n.height == null)) {
      throw new Error('Некорректная нота в кошельке');
    }
    const key = noteKey(n);
    if (outputs.has(key)) throw new Error('Повтор выхода в снимке кошелька');
    outputs.set(key, { ...n, memo: n.memo ?? '', height: n.height ?? null });
  }
  return { outputs, minConf, syncedAt: new Date().toISOString() };
}

// Each snapshot is authoritative for the current network. Keep the historical row
// on disappearance/reorg, but remove that output from seen and confirmed balances.
export function applySnapshot(db, network, snapshot, touched, unmatched) {
  const prior = new Map(db.prepare("SELECT * FROM payments WHERE provider = 'devtool' AND network = ?")
    .all(network).map((row) => [row.note_key, row]));
  const invoice = db.prepare("SELECT id, code FROM orders WHERE payment_provider = 'devtool' AND payment_network = ? AND address = ?");
  const insert = db.prepare(
    "INSERT INTO payments (note_key, txid, pool, output_index, zat, memo, order_id, match, confirmations, height, seen_at, provider, network) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'devtool', ?)",
  );
  const update = db.prepare('UPDATE payments SET active = 1, height = ?, confirmations = ?, memo = ?, order_id = ?, match = ? WHERE id = ?');
  const deactivate = db.prepare('UPDATE payments SET active = 0, confirmations = 0 WHERE id = ?');

  for (const [key, n] of snapshot.outputs) {
    const recipient = n.pool === 'orchard' && n.address ? invoice.get(network, n.address) : null;
    const code = codeFromMemo(n.memo);
    const orderId = recipient && (!code || code === recipient.code) ? recipient.id : null;
    const match = orderId ? 'address' : 'none';
    const row = prior.get(key);
    if (!row) {
      insert.run(key, n.txid, n.pool, n.index, n.zat, n.memo, orderId, match, n.confirmations, n.height, snapshot.syncedAt, network);
      if (orderId) touched.add(orderId);
      else unmatched.push({ txid: n.txid, zat: n.zat, zec: formatZec(n.zat), memo: n.memo });
      continue;
    }
    // Never reassign an already matched output. Full transaction enhancement may
    // fill a memo previously unavailable in the compact block.
    if (row.txid !== n.txid || row.pool !== n.pool || row.output_index !== n.index ||
        row.zat !== n.zat || (row.memo && row.memo !== n.memo) ||
        (row.order_id && row.order_id !== orderId)) continue;
    prior.delete(key);
    if (row.active && row.confirmations === n.confirmations && row.height === n.height &&
        row.memo === n.memo && row.order_id === orderId && row.match === match) continue;
    update.run(n.height, n.confirmations, n.memo, orderId, match, row.id);
    if (orderId) touched.add(orderId);
  }
  for (const row of prior.values()) {
    if (!row.active) continue;
    deactivate.run(row.id);
    if (row.order_id) touched.add(row.order_id);
  }
}
