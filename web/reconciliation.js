// Accountant-only report presentation. The JSON is still fetched using the
// existing signed API; this module never contacts the chain or an explorer.
const STATUS = Object.freeze({
  verified: 'Сверено с цепочкой',
  pending: 'Ждём подтверждения',
  mismatch: 'Данные расходятся',
  missing: 'Нет в последнем снимке',
  unavailable: 'Нет актуальной сверки',
  simulated: 'Симуляция',
  unverified: 'Не сверено',
});

export function reconciliationExplorerUrl(network, txid, proposed) {
  if (!/^[a-f0-9]{64}$/.test(txid || '') || !proposed) return null;
  const host = network === 'test' ? 'testnet.cipherscan.app' : network === 'main' ? 'cipherscan.app' : '';
  if (!host) return null;
  const expected = 'https://' + host + '/tx/' + txid;
  return proposed === expected ? expected : null;
}

const POOL_LABEL = Object.freeze({
  ironwood: 'Ironwood · NU6.3',
  orchard: 'Orchard',
  sapling: 'Sapling',
  transparent: 'Transparent',
});

export const poolLabel = (pool) => Object.hasOwn(POOL_LABEL, pool) ? POOL_LABEL[pool] : (pool ? String(pool) : '');

export function renderReconciliation(rep, { esc, zecLabel, dateTime }) {
  if (!rep || !Array.isArray(rep.rows)) return '';
  const sim = rep.source === 'mock';
  const unit = rep.network === 'test' && !sim ? 'TAZ' : 'ZEC';
  const synced = rep.synced_at ? new Date(rep.synced_at) : null;
  const labels = [];
  if (sim) labels.push('Локальные поступления без транзакций в блокчейне.');
  else if (synced && Number.isFinite(synced.getTime())) labels.push('Снимок провайдера: ' + dateTime(synced.toISOString()) + '.');
  else labels.push('Актуального снимка цепочки пока нет.');
  if (rep.network === 'test' && !sim) labels.push('Testnet · TAZ.');
  const rows = rep.rows.slice(0, 40).map(row => {
    const txid = /^[a-f0-9]{64}$/.test(row.txid || '') ? row.txid : '';
    const url = reconciliationExplorerUrl(rep.network, txid, row.explorer_url);
    const title = Object.hasOwn(STATUS, row.status) ? STATUS[row.status] : STATUS.unverified;
    const label = row.code || 'Без заказа';
    const pool = poolLabel(row.pool);
    const meta = [pool, Number.isSafeInteger(row.height) && row.height > 0 ? 'Блок ' + row.height : '',
      Number.isSafeInteger(row.confirmations) ? 'Подтверждений: ' + row.confirmations : ''].filter(Boolean).join(' · ');
    return '<details class="section" style="margin-bottom:8px"><summary class="cell tap">' +
      '<span class="body"><b>' + esc(label) + '</b><span class="desc" style="display:block">' + esc(title + (pool ? ' · ' + pool : '')) + '</span></span>' +
      '<b class="val num">' + zecLabel(row.zec) + ' ' + unit + '</b></summary>' +
      '<div class="cell"><div class="body"><span class="desc">txid</span><div class="mono">' +
      esc(txid || '—') + '</div><div class="desc" style="white-space:normal;overflow-wrap:anywhere">Memo: ' +
      esc(row.memo || '—') + '</div>' + (meta ? '<div class="desc">' + esc(meta) + '</div>' : '') + '</div></div>' +
      (url && !sim ? '<a class="cell action" target="_blank" rel="noopener noreferrer" href="' + url + '">Открыть в обозревателе</a>' : '') +
      '</details>';
  }).join('');
  return '<h2 class="section-title">Сверка с Zcash</h2><p class="section-foot">' + esc(labels.join(' ')) +
    '</p>' + (rows || '<div class="section"><div class="cell hint">Входящих платежей за период нет</div></div>') +
    (rep.rows.length > 40 ? '<p class="section-foot">Первые 40 позиций; остальные в CSV и JSON.</p>' : '') +
    '<p class="section-foot">Для shielded-платежа обозреватель подтверждает транзакцию, но не показывает её защищённые сумму и memo. Эти поля читает касса ключом просмотра.</p>';
}
