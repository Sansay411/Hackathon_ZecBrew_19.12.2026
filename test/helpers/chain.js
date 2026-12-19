// Test-only: a note "arrives on chain" in the MockProvider double, then the
// watcher runs its normal reconciliation tick. Not reachable from the app.
export async function payOnChain({ cafe, watcher, id, kind = 'full' }) {
  const order = cafe.getOrder(id);
  const left = order.remaining_zat;
  const zat = kind === 'under' ? Math.floor(left / 2) : kind === 'over' ? left + 50_000 : left;
  watcher.provider.pay({ zat, memo: kind === 'nomemo' ? '' : order.memo });
  await watcher.tick();
  return cafe.getOrder(id);
}
