import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createApi } from '../src/api.js';

test('reconciliation CSV is accountant-only and escapes evidence cells', async (t) => {
  const cafe = { report: () => ({ reconciliation: {
    source: 'devtool', network: 'test', synced_at: '2026-12-17T00:00:00.000Z',
    rows: [{ code:'ZB-000001', txid:'a'.repeat(64), pool:'orchard', output_index:0,
      zat:123000, zec:'0.00123', memo:'Order; "double"\nline', height:1234,
      confirmations:1, match:'address', status:'verified',
      explorer_url:'https://testnet.cipherscan.app/tx/' + 'a'.repeat(64) }],
  } }) };
  const app = express().use('/api', createApi({
    cafe, config:{ devAuth:true, botToken:'' }, watcher:{}, rates:{},
  }));
  const server = app.listen(0,'127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening',resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/report/reconciliation.csv';
  assert.equal((await fetch(url)).status,401);
  assert.equal((await fetch(url,{headers:{'x-dev-user':'1002'}})).status,403);
  const x = await fetch(url,{headers:{'x-dev-user':'1003'}});
  assert.equal(x.status,200);
  assert.match(x.headers.get('content-type'),/^text\/csv/);
  assert.match(x.headers.get('cache-control'),/no-store/);
  const csv = await x.text();
  assert.match(csv,/explorer_url/);
  assert.match(csv,/a{64}/);
  assert.match(csv,/"Order; ""double""\nline"/);
  assert.match(csv,/verified/);
});
