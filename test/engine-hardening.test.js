import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { CafeService, shopDayKey, shopPeriodStart } from '../src/services/orders.js';
import { assertChain, walletTipFresh, verifyPaidOutput } from '../src/zcash/devtool.js';
import { PaymentWatcher, RpcProvider } from '../src/zcash/watcher.js';
import { RateService } from '../src/zcash/rates.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';

const quiet = { info() {}, warn() {}, error() {} };
const cart = { items: [{ id: 1, qty: 1 }] };
function store(t, provider='devtool', file=':memory:') {
  const db=openDb(file), config={ fiat:'kzt', orderTtlMin:15, ownerIds:[], zcash:{ network:'test', provider,
    minConf:1, address:'utest1fixture', ufvk:'uviewtest1fixture', toleranceZat:0 }};
  let i=0, watcher;
  const cafe=new CafeService({config,db,paymentReady:()=>watcher.readyForPayment(),
    rates:{get:async()=>({rate:90000, source:'fixed'})}, allocator:{next:async()=>'utest1fixture'+(++i)}});
  const source={name:provider, received:async()=>[]};
  watcher=new PaymentWatcher({orders:cafe,provider:source,log:quiet});
  t.after(()=>db.close()); return {db,cafe,watcher,source};
}
const note=(o, n=1, ext={})=>({txid:n.toString(16).padStart(64,'0'),pool:'orchard',index:0,
  memo:o.code,address:o.address,zat:o.amount_zat,height:100,confirmations:1,...ext});

test('RPC readiness and reorg: invalid snapshot is not a withdrawal; disappearance rolls back; active order can recover',async t=>{
  const {cafe,watcher,source}=store(t,'rpc');
  await assert.rejects(cafe.createOrder(cart),{status:503});
  await watcher.tick();
  const a=await cafe.createOrder(cart), n=note(a);
  source.received=async()=>[n]; await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status,'paid');
  assert.equal(cafe.getOrder(a.id).payment_uri,null);
  source.received=async()=>[{...n,zat:NaN}]; await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status,'paid');
  assert.equal(watcher.readyForPayment(),false);
  source.received=async()=>[]; await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status,'pending');
  assert.equal(cafe.getOrder(a.id).seen_zat,0);
  source.received=async()=>[n]; await watcher.tick();
  assert.equal(cafe.getOrder(a.id).status,'paid');
  source.received=async()=>[{...n,height:null,confirmations:0}]; await watcher.tick();
  assert.equal(cafe.getOrder(a.id).phase,'confirming');
  source.received=async()=>[]; await watcher.tick();
  cafe.cancelOrder(a.id);
  assert.equal(cafe.getOrder(a.id).payment_uri,null);
});
test('RPC refuses unavailable initial sync or wrong network before returning snapshot',async()=>{
  const p=new RpcProvider({address:'unit',network:'test'}); const methods=[];
  p.call=async method=>{methods.push(method);return {chain:'main',blocks:25}};
  await assert.rejects(p.received(),/узел/);
  assert.deepEqual(methods,['getblockchaininfo']);
  p.call=async m=>m==='getblockchaininfo'?{chain:'test',blocks:25,headers:26}:[];
  assert.deepEqual(await p.received(),[]);
  p.call=async m=>m==='getblockchaininfo'?{chain:'test',blocks:25,headers:25}:
    [{txid:'a'.repeat(64),amountZat:1000,blockheight:24,outindex:0}];
  assert.equal((await p.received())[0].confirmations,2);
});
test('an enhanced conflicting memo removes pending credit and remains an active, single unresolved receipt',async t=>{
  const {cafe,watcher,source}=store(t); await watcher.tick();
  const a=await cafe.createOrder(cart), b=await cafe.createOrder(cart), n=note(a,1,{memo:'',height:null,confirmations:0});
  source.received=async()=>[n];await watcher.tick();assert.equal(cafe.getOrder(a.id).phase,'confirming');
  source.received=async()=>[{...n,height:101,confirmations:1,memo:b.memo}];
  await watcher.tick();await watcher.tick();
  assert.equal(cafe.getOrder(a.id).seen_zat,0);assert.equal(cafe.getOrder(b.id).seen_zat,0);
  const [u]=cafe.listPayments({unmatchedOnly:true});assert.equal(u.active,1);assert.equal(u.txid,n.txid);
  assert.equal(cafe.listPayments({unmatchedOnly:true}).length,1);
});
test('estimated height and timestamp must corroborate an apparently synced tip',async()=>{
  const now=1_900_000_000_000;
  assert.equal(walletTipFresh(now/1000-4*3600,'main',now),false);
  assert.equal(walletTipFresh(now/1000-4*3600,'test',now),true);
  assert.equal(walletTipFresh(now/1000-13*3600,'test',now),false);
  const info={chainName:'test',blockHeight:100,estimatedHeight:150};
  await assert.rejects(assertChain({getLightdInfo:async()=>info},'test'),/отстаёт/);
});
test('a pair of divergent sources cannot poison the last valid rate',async()=>{
  let t=1000, b=102;
  const rates=new RateService({now:()=>t, fiat:'usd', sources:{one:async()=>100,two:async()=>b}, refreshMs:10,maxAgeMs:100,log:quiet});
  assert.equal((await rates.get()).rate,101); const at=rates.cache.at;
  b=220; t+=11; assert.equal((await rates.get()).rate,101);assert.equal(rates.cache.at,at);
  t+=100; await assert.rejects(rates.get(),{status:503});assert.equal(rates.status().fresh,false);
});
test('USD conversion TTL applies even if both ZEC/USD exchanges are healthy; direct fiat source remains usable',async()=>{
  let now=0, down=false, direct=NaN;
  const s=new RateService({now:()=>now,fiat:'kzt',refreshMs:1,maxAgeMs:1000,fxMaxAgeMs:100,
    sources:{binance:async()=>10,kraken:async()=>10,coingecko:async()=>direct},
    fetchImpl:async()=>{if(down)throw Error('off');return {ok:true,json:async()=>({rates:{KZT:450}})}},log:quiet});
  assert.equal((await s.get()).rate,4500);down=true;now=101;
  await assert.rejects(s.get(),{status:503});assert.equal(s.status().fresh,false);
  direct=4510;assert.equal((await s.get()).rate,4510);
});
test('Almaty business day and movements distinguish an old paid sale from its later top-up',async t=>{
  assert.equal(shopDayKey('2026-12-19T19:05:00Z'),'2026-12-20');
  assert.equal(shopPeriodStart(1,new Date('2026-12-19T19:05:00Z')),'2026-12-19T19:00:00.000Z');
  assert.equal(shopPeriodStart(1,new Date('2026-03-08T18:00Z'),'America/New_York'),'2026-03-08T05:00:00.000Z');
  const {db,cafe,watcher,source}=store(t);await watcher.tick();const o=await cafe.createOrder(cart);
  const paid=note(o), extra=note(o,2,{zat:999});
  source.received=async()=>[paid];await watcher.tick();
  db.prepare("UPDATE orders SET paid_at='2026-12-18T20:00:00.000Z' WHERE id=?").run(o.id);
  db.prepare("UPDATE payments SET confirmed_at='2026-12-18T20:00:00.000Z' WHERE txid=?").run(paid.txid);
  source.received=async()=>[paid,extra];await watcher.tick();
  db.prepare("UPDATE payments SET confirmed_at='2026-12-19T20:00:00.000Z' WHERE txid=?").run(extra.txid);
  const prev=cafe.report({from:'2026-12-18T19:00:00.000Z',to:'2026-12-19T18:59:59.999Z'});
  const next=cafe.report({from:'2026-12-19T19:00:00.000Z',to:'2026-12-20T18:59:59.999Z'});
  assert.equal(prev.summary.zat,o.amount_zat);assert.equal(prev.summary.receipts_zat,o.amount_zat);
  assert.equal(prev.byDay[0].day,'2026-12-19');assert.equal(next.byDay[0].day,'2026-12-20');
  assert.equal(next.summary.orders,0);assert.equal(next.summary.receipts_zat,999);
});
test('TXID proof recalculates a multi-output invoice; stale paid flag alone is not evidence',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'zec-proof-coverage-')),file=join(folder,'ledger.db');
  const {cafe,watcher,source}=store(t,'devtool',file);
  t.after(()=>rmSync(folder,{recursive:true,force:true})); await watcher.tick();
  const o=await cafe.createOrder(cart), a=note(o,1,{zat:o.amount_zat-10}), b=note(o,2,{zat:10});
  source.received=async()=>[a,b]; await watcher.tick();assert.equal(cafe.getOrder(o.id).status,'paid');
  const verify=notes=>verifyPaidOutput(file,a.txid,{height:100},notes,100,1,'test');
  verify([a,b]);assert.throws(()=>verify([a]),/заказ/);
  assert.throws(()=>verify([a,{...b,memo:'ZB-AAAAAA'}]),/заказ/);
  assert.throws(()=>verify([a,b,b]),/Повтор/);
});
test('receipt/read API never returns internal txid suffix for a transfer covering two separate orders',async t=>{
  const {cafe,watcher,source}=store(t);await watcher.tick();const a=await cafe.createOrder(cart),b=await cafe.createOrder(cart);
  const n=note(a);source.received=async()=>[n,note(b,1,{index:1})];await watcher.tick();
  assert.equal(cafe.getOrder(a.id).txid,n.txid);assert.equal(cafe.getOrder(b.id).txid,n.txid);
});

test('admission rechecks on insert and a retried concurrent request returns the original invoice',async t=>{
  const {db,cafe,watcher}=store(t);await watcher.tick();
  db.exec('CREATE TABLE request_test(k TEXT PRIMARY KEY, bill INTEGER)');
  let released, started;const waiting=new Promise(r=>started=r), gate=new Promise(r=>released=r);
  let allocations=0;
  cafe.allocator.next=async()=>{const i=++allocations;if(i===1){started();await gate;}return 'utest1idemp'+i};
  let allowed=true;
  const admission={existing:()=>db.prepare('SELECT bill FROM request_test WHERE k=?').get('k')?.bill,
    check:()=>{if(!allowed)throw Error('closed')},record:id=>db.prepare('INSERT INTO request_test VALUES (?,?)').run('k',id)};
  const slow=cafe.createOrder({...cart,admission});await waiting;
  const fast=await cafe.createOrder({...cart,admission});allowed=false;released();
  assert.equal((await slow).id,fast.id);assert.equal((await cafe.createOrder({...cart,admission})).id,fast.id);
  assert.equal(cafe.listOrders().length,1);
  await assert.rejects(cafe.createOrder({...cart,admission:{...admission,existing:()=>null}}),/closed/);
  assert.equal(cafe.listOrders().length,1);
});

test('unchanged wallet snapshot can skip ledger sweep but an independent SQLite commit invalidates the shortcut',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'zec-cache-check-')),file=join(folder,'ledger.db');
  const {db,cafe,watcher,source}=store(t,'devtool',file);t.after(()=>rmSync(folder,{recursive:true,force:true}));
  await watcher.tick();const a=await cafe.createOrder(cart);const n=note(a);
  source.received=async()=>[n];await watcher.tick();
  const stamp=db.prepare('SELECT total_changes() AS c').get().c;
  await watcher.tick();assert.equal(db.prepare('SELECT total_changes() AS c').get().c,stamp);
  const external=new DatabaseSync(file);
  try {external.prepare('UPDATE payments SET zat=zat+1 WHERE txid=?').run(n.txid);}
  finally{external.close()}
  await watcher.tick();assert.equal(cafe.getOrder(a.id).status,'pending');
});
