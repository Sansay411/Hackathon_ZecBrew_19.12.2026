import { BILL_POOLS } from './devtool.js';
import { codeFromMemo, noteKey } from './watcher.js';
import { formatZec } from './zip321.js';

const TXID = /^[0-9a-f]{64}$/;
const positive = (n) => Number.isSafeInteger(n) && n > 0;

// The only input here is a complete read of devtool's local, UFVK-scanned wallet.
// No HTTP/client-supplied receipt, explorer lookup, amount or memo can substitute for it.
export function walletSnapshot(notes, minConf, syncedAt = Date.now()) {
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
  return { outputs, minConf, syncedAt: new Date(syncedAt).toISOString() };
}

// Ignore only the observation time, never a field used for identity, credit or audit.
export function sameWalletOutputs(a, b) {
  if (!a || !b || a.minConf !== b.minConf || a.outputs.size !== b.outputs.size) return false;
  for (const [key, n] of b.outputs) {
    const prev = a.outputs.get(key);
    if (!prev || n.address !== prev.address || n.zat !== prev.zat || n.memo !== prev.memo ||
        n.height !== prev.height || n.confirmations !== prev.confirmations) return false;
  }
  return true;
}

// Each snapshot is authoritative for the current network. Keep the historical row
// on disappearance/reorg, but remove that output from seen and confirmed balances.
export function applySnapshot(db, network, snapshot, touched, unmatched) {
  const seenAt = new Date().toISOString();
  const prior = new Map(db.prepare("SELECT * FROM payments WHERE provider = 'devtool' AND network = ?")
    .all(network).map((row) => [row.note_key, row]));
  const invoice = db.prepare("SELECT id, code FROM orders WHERE payment_provider = 'devtool' AND payment_network = ? AND address = ?");
  const insert = db.prepare(
    "INSERT INTO payments (note_key, txid, pool, output_index, zat, memo, order_id, match, confirmations, height, seen_at, provider, network) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'devtool', ?)",
  );
  const update = db.prepare('UPDATE payments SET active = 1, height = ?, confirmations = ?, memo = ?, order_id = ?, match = ? WHERE id = ?');
  const deactivate = db.prepare('UPDATE payments SET active = 0, confirmations = 0 WHERE id = ?');
  const recipients = new Map();

  for (const [key, n] of snapshot.outputs) {
    if (BILL_POOLS.has(n.pool) && n.address && !recipients.has(n.address)) {
      recipients.set(n.address, invoice.get(network, n.address) ?? null);
    }
    const recipient = BILL_POOLS.has(n.pool) && n.address ? recipients.get(n.address) : null;
    const code = codeFromMemo(n.memo);
    const orderId = recipient && (!code || code === recipient.code) ? recipient.id : null;
    const match = orderId ? 'address' : 'none';
    const row = prior.get(key);
    if (!row) {
      insert.run(key, n.txid, n.pool, n.index, n.zat, n.memo, orderId, match, n.confirmations, n.height, seenAt, network);
      if (orderId) touched.add(orderId);
      else unmatched.push({ txid: n.txid, zat: n.zat, zec: formatZec(n.zat), memo: n.memo });
      continue;
    }
    // Never reassign an already matched output. Full transaction enhancement may
    // fill a memo previously unavailable in the compact block.
    // A later wallet enhancement can reveal a conflicting memo on a previously
    // attributed mempool note. Keep the actual received money in the unmatched
    // queue while releasing its old order, instead of treating it as missing.
    if (row.order_id && !orderId && recipient?.id === row.order_id && code && code !== recipient.code &&
        row.zat === n.zat && (!row.memo || row.memo === n.memo)) {
      prior.delete(key);
      update.run(n.height, n.confirmations, n.memo, null, 'none', row.id);
      touched.add(row.order_id);
      unmatched.push({ txid: n.txid, zat: n.zat, zec: formatZec(n.zat), memo: n.memo });
      continue;
    }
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

function statusOf(p, snapshot) {
  if (p.provider === 'mock') return 'simulated';
  if (p.provider !== 'devtool' || !p.order_id || p.match !== 'address') return 'unverified';
  if (!snapshot) return 'unavailable';
  const n = snapshot.outputs.get(p.note_key);
  if (!n) return 'missing';
  const code = codeFromMemo(n.memo);
  if (!p.active || n.txid !== p.txid || !BILL_POOLS.has(n.pool) || n.pool !== p.pool ||
      n.index !== p.output_index || !n.address || n.address !== p.address || (code && code !== p.code) ||
      p.payment_provider !== p.provider || p.payment_network !== p.network ||
      n.zat !== p.zat || n.memo !== p.memo || n.height !== p.height || n.confirmations !== p.confirmations) {
    return 'mismatch';
  }
  return positive(n.height) && n.confirmations >= snapshot.minConf ? 'verified' : 'pending';
}

// Verify each output independently (one tx can pay multiple orders or only part
// of one). Explorer links contain only a public txid; the server never visits them.
export function reconciliationReport(db, { from, to, source, network, snapshot, maxAgeMs, orderId = null }) {
  const age = snapshot ? Date.now() - Date.parse(snapshot.syncedAt) : Infinity;
  const fresh = age >= 0 && age <= maxAgeMs ? snapshot : null;
  const entries = db.prepare(
    'SELECT p.*, o.code, o.address, o.payment_provider, o.payment_network ' +
    'FROM payments p LEFT JOIN orders o ON o.id = p.order_id ' +
    (orderId == null ? 'WHERE p.seen_at <= ? AND (p.seen_at >= ? OR o.paid_at BETWEEN ? AND ?)' : 'WHERE p.order_id=? AND p.provider=? AND p.network=?') +
    ' ORDER BY p.id DESC',
  ).all(...(orderId == null ? [to, from, from, to] : [orderId, source, network]));
  const rows = entries.map((p) => {
    const status = statusOf(p, p.network === network && p.provider === source ? fresh : null);
    const host = p.network === 'test' ? 'testnet.cipherscan.app' : p.network === 'main' ? 'cipherscan.app' : null;
    const link = host && TXID.test(p.txid) && ['verified', 'pending'].includes(status);
    return {
      code: p.code, txid: p.txid, pool: p.pool, output_index: p.output_index,
      zat: p.zat, zec: formatZec(p.zat), memo: p.memo, height: p.height, confirmations: p.confirmations,
      match: p.match, status, explorer_url: link ? 'https://' + host + '/tx/' + p.txid : null,
    };
  });
  return { source, network, synced_at: fresh?.syncedAt ?? null, rows };
}
