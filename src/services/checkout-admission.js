import { createHash } from 'node:crypto';
import { HttpError } from '../errors.js';

const digest = value => createHash('sha256').update(value).digest('hex');
const active = new WeakMap();

export function requestKey(req) {
  const h = req.get('Idempotency-Key');
  const b = req.body?.request_id;
  if (h === undefined && b === undefined) return null; // older clients
  const k = h ?? b;
  if (typeof k !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(k) || (h !== undefined && b !== undefined && h !== b))
    throw new HttpError(400, 'Неверный идентификатор попытки оплаты');
  return k;
}

// Persist only a digest, scoped by authenticated staff/guest identity or the anonymous table link.
// record() is invoked inside the same SQLite transaction that inserts the order and items.
export function checkout(cafe, { scope, key, items, tipFiat = 0, admit, check, create }) {
  const hashed = key && digest(key);
  const scopeId = digest(scope);
  const fingerprint = digest(JSON.stringify([[...items].sort((a,b) => a.id - b.id).map(i => [i.id, i.qty]), tipFiat]));
  const conflict = () => new HttpError(409, 'Эта попытка уже связана с другой корзиной');
  function existing() {
    if (!hashed) return null;
    const row = cafe.db.prepare('SELECT order_id, fingerprint FROM checkout_requests WHERE scope = ? AND key_hash = ?').get(scopeId, hashed);
    if (!row) return null;
    if (row.fingerprint !== fingerprint) throw conflict();
    return row.order_id;
  }
  const prior = existing();
  if (prior) return Promise.resolve(cafe.getOrder(prior));
  let inFlight = active.get(cafe);
  if (!inFlight) active.set(cafe, inFlight = new Map());
  const id = hashed && scopeId + ':' + hashed;
  const same = id && inFlight.get(id);
  if (same) {
    if (same.fingerprint !== fingerprint) throw conflict();
    return same.promise;
  }

  const release = admit?.();
  const admission = { existing, check: () => check?.(), record(orderId) {
    if (hashed) cafe.db.prepare('INSERT INTO checkout_requests (scope,key_hash,fingerprint,order_id) VALUES (?,?,?,?)')
      .run(scopeId, hashed, fingerprint, orderId);
  } };
  const promise = Promise.resolve().then(() => create(admission)).finally(() => {
    if (id) inFlight.delete(id);
    release?.();
  });
  if (id) inFlight.set(id, { fingerprint, promise });
  return promise;
}
