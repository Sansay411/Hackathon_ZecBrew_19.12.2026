import test from 'node:test';
import assert from 'node:assert/strict';
import { renderReconciliation, reconciliationExplorerUrl, poolLabel } from '../web/reconciliation.js';

const txid = 'a'.repeat(64);
const link = 'https://testnet.cipherscan.app/tx/' + txid;
test('reconciliation explorer permits only exact network, HTTPS and transaction', () => {
  assert.equal(reconciliationExplorerUrl('test', txid, link), link);
  for (const bad of [link + '?ref=other', link + '#t', link.replace('https','http'), link.replace('testnet.cipherscan.app','testnet.cipherscan.app.example.org'), 'javascript:alert(0)']) {
    assert.equal(reconciliationExplorerUrl('test', txid, bad), null);
  }
  assert.equal(reconciliationExplorerUrl('main', txid, link), null);
  assert.equal(reconciliationExplorerUrl('test', txid + '#2', link), null);
  assert.equal(reconciliationExplorerUrl('__proto__', txid, link), null);
});

test('reconciliation preserves evidence without linking simulated payments or raw memo HTML', () => {
  const view = (source, status, pool = 'ironwood') => renderReconciliation({network:'test',source,rows:[
    {code:'CAFE-001',txid,pool,explorer_url:link,zec:'0.013',memo:'<b>raw note</b>',status,height:48,confirmations:3},
  ]}, {esc:value=>String(value).replaceAll('<','&lt;').replaceAll('>','&gt;'),zecLabel:String,dateTime:String});
  assert.equal(poolLabel('ironwood'), 'Ironwood · NU6.3');
  assert.equal(poolLabel('orchard'), 'Orchard');
  assert.match(view('devtool','verified','ironwood'), /Ironwood · NU6\.3/);
  assert.match(view('devtool','verified','orchard'), /Orchard/);
  assert.match(view('devtool','verified'), /Сверено с цепочкой/);
  assert.match(view('devtool','verified'), /Открыть в обозревателе/);
  assert.match(view('devtool','verified'), /&lt;b&gt;raw note/);
  assert.doesNotMatch(view('devtool','verified'), /<b>raw note/);
  assert.doesNotMatch(view('mock','simulated'), /Открыть в обозревателе/);
});
