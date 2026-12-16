import { HttpError } from '../errors.js';

const active = new WeakMap();
export async function simulateDemoOrder({ cafe, watcher, id, kind = 'full' }) {
  if (!watcher || typeof watcher.provider?.pay !== 'function') throw new HttpError(404, 'Демо недоступно');
  if (!['full', 'under', 'over', 'nomemo'].includes(kind)) throw new HttpError(400, 'kind: full | under | over | nomemo');
  const lock = active.get(cafe) ?? new Set();
  active.set(cafe, lock);
  if (lock.has(id)) throw new HttpError(409, 'Демо-платёж уже обрабатывается');
  lock.add(id);
  try {
    while (watcher.inFlight) await watcher.inFlight;
    const order = cafe.getOrder(id);
    const left = order?.remaining_zat;
    if (!order || order.status !== 'pending' || !Number.isSafeInteger(left) || left <= 0) {
      throw new HttpError(409, 'Счёт уже оплачен или недоступен');
    }
    const zat = kind === 'under' ? Math.floor(left / 2) : kind === 'over' ? left + 50_000 : left;
    if (!zat) throw new HttpError(400, 'Остаток слишком мал для частичной оплаты');
    watcher.provider.pay({ zat, memo: kind === 'nomemo' ? '' : order.memo });
    await watcher.tick();
    return cafe.getOrder(id);
  } finally {
    lock.delete(id);
  }
}
