import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import express from 'express';
import { openDb } from '../src/db.js';
import { CafeService } from '../src/services/orders.js';
import { createPublicApi, selfServiceToken, displayToken } from '../src/display.js';
import { createApi, withQr } from '../src/api.js';
import { setGuestMode } from '../src/services/guests.js';

const cart = [{ id: 1, qty: 1 }];
async function fixture(t) {
  const db = openDb(':memory:');
  const config = { cafeName:'test', fiat:'kzt', devAuth:true, botToken:'', publicUrl:'http://localhost', ownerIds:[1],
    orderTtlMin:15, zcash:{address:'utest1shop',minConf:1,provider:'mock',network:'test'} };
  const rates = { get:async()=>({rate:100000,source:'fixture'}), status:()=>({}) };
  const cafe = new CafeService({db,config,rates});
  const app = express();
  app.use('/guest', createPublicApi({cafe,config,rates}));
  app.use('/staff', createApi({cafe,config,rates,watcher:{status:{}}}));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(async()=>{ await new Promise(r=>server.close(r)); db.close(); });
  const token = selfServiceToken(cafe);
  async function api(path, body, headers={}) {
    const res = await fetch('http://127.0.0.1:'+server.address().port+path, {
      headers:{'Content-Type':'application/json',...headers},
      method:body?'POST':'GET', body:body?JSON.stringify(body):undefined,
    });
    return { status:res.status, data:res.headers.get('content-type')?.includes('application/json') ? await res.json() : await res.text() };
  }
  return {api,token,cafe,db,rates,config};
}

test('two concurrent attempts and a lost response produce a single receipt even across a link rotation', async t=>{
  const {api,token,cafe,db}=await fixture(t);
  const key=randomUUID();
  const body={items:cart,request_id:key};
  const post=()=>api('/guest/orders', body, {'X-Display-Token':token});
  const [a,b]=await Promise.all([post(),post()]);
  assert.equal(a.status,201); assert.equal(b.status,201);
  assert.equal(a.data.code,b.data.code); assert.equal(a.data.key,b.data.key);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM checkout_requests').all()).includes(key),false);
  assert.equal((await api('/guest/orders',{...body,tip_fiat:1},{'X-Display-Token':token})).status,409);
  displayToken(cafe,{rotate:true});
  const recovered=await post();
  assert.equal(recovered.data.key,a.data.key);
  assert.equal((await api('/guest/display',null,{'X-Display-Token':token})).status,403);
  const receipt='/guest/orders/'+a.data.code;
  assert.equal((await api(receipt,null,{'X-Order-Key':a.data.key})).data.network,'test');
  assert.equal((await api(receipt)).status,404);
  // A pre-upgrade key still requires its specific issuing token, not the current token.
  const stored=cafe.getOrderByCode(a.data.code);
  const old=createHmac('sha256',cafe.getSetting('self_order_secret')).update(JSON.stringify([token,stored.id,stored.code])).digest('base64url').slice(0,32);
  assert.equal((await api(receipt,null,{'X-Order-Key':old,'X-Display-Token':token})).status,200);
  assert.equal((await api(receipt,null,{'X-Order-Key':old})).status,404);
});

test('staff retries are scoped and bound to the same cart; authorization cannot silently downgrade', async t=>{
  const {api,token,cafe}=await fixture(t);
  const k=randomUUID();
  const header={'X-Dev-User':'1','Idempotency-Key':k};
  const a=await api('/staff/orders',{items:cart},header), b=await api('/staff/orders',{items:cart},header);
  assert.equal(a.status,201); assert.equal(a.data.id,b.data.id);
  assert.equal((await api('/guest/orders',{items:cart,request_id:k},{'X-Display-Token':token,Authorization:'tma expired'})).status,401);
  assert.equal(cafe.listOrders().length,1);
  const g=await api('/guest/orders',{items:cart,request_id:k},{'X-Display-Token':token});
  assert.equal(g.status,201); assert.notEqual(g.data.code,a.data.code);
});

test('a store closing while the invoice is being prepared leaves no order or replay record', async t=>{
  const {api,token,cafe,db,rates}=await fixture(t);
  let resolve, entered;
  const start=new Promise(r=>entered=r);
  const gate=new Promise(r=>resolve=r);
  rates.get=async()=>{ entered(); await gate; return {rate:100000,source:'fixture'}; };
  const pending=api('/guest/orders',{items:cart,request_id:randomUUID()},{'X-Display-Token':token});
  await start; setGuestMode(cafe,'closed'); resolve();
  const result=await pending;
  assert.equal(result.status,403); assert.equal(result.data.reason,'closed');
  assert.equal(cafe.listOrders().length,0); assert.equal(db.prepare('SELECT COUNT(*) n FROM checkout_requests').get().n,0);
});

test('cancelled order disappears from counter immediately, scoped proof omits every order code and other transactions', async t=>{
  const {api,cafe}=await fixture(t);
  const first=await cafe.createOrder({items:cart,baristaId:1});
  const second=await cafe.createOrder({items:cart,baristaId:1});
  const third=await cafe.createOrder({items:cart,baristaId:1});
  cafe.setSetting('display_order',String(third.id)); cafe.cancelOrder(third.id);
  assert.equal((await api('/guest/display',null,{'X-Display-Token':displayToken(cafe)})).data.order,null);
  const ids=['ab'.repeat(32),'cd'.repeat(32)];
  for (const [i,o] of [first,second].entries())
    cafe.ingestPayments([{txid:ids[i],index:0,pool:'orchard',memo:o.code,zat:o.amount_zat,confirmations:2,height:2400}]);
  const header={'X-Dev-User':'1'};
  assert.deepEqual((await api('/staff/report/proof.json',null,header)).data.rows,[]);
  const result=await api('/staff/report/proof.json?order_id='+first.id,null,header);
  assert.equal(result.status,200); assert.equal(result.data.rows.length,1); assert.equal(result.data.rows[0].txid,ids[0]);
  for (const hidden of [first.code,second.code,ids[1]]) assert.ok(!JSON.stringify(result.data).includes(hidden));
  assert.equal((await api('/staff/report/proof.json?order_id=99999',null,header)).status,404);
});

test('cached art is never served when an invoice no longer accepts funds',async()=>{
  const o={status:'pending',payment_ready:true,payment_uri:'zcash:utest1fixture?amount=0.1',expires_at:new Date(Date.now()+10000).toISOString()};
  const [a,b]=await Promise.all([withQr(o),withQr(o)]);
  assert.ok(a.qr); assert.equal(a.qr,b.qr); assert.equal(a.qr_art,b.qr_art);
  for(const patch of [{status:'cancelled'},{payment_ready:false},{expires_at:new Date(0).toISOString()}]) {
    const r=await withQr({...o,...patch});assert.equal(r.payment_uri,null);assert.equal(r.qr_art,null);assert.equal(r.qr,null);
  }
});

test('last available self-service slot is reserved before asynchronous allocation and released on failure',async t=>{
  const {api,token,cafe,rates}=await fixture(t);
  for(let i=0;i<39;i++) await cafe.createOrder({items:cart,source:'self'});
  let entered, release;
  const started=new Promise(r=>entered=r);
  const gate=new Promise(r=>release=r);
  const good=rates.get;
  rates.get=async()=>{entered();await gate; throw Error('fixture: no rate');};
  const post=()=>api('/guest/orders',{items:cart,request_id:randomUUID()},{'X-Display-Token':token});
  const first=post(); await started;
  const last=await post(); assert.equal(last.status,429);
  release(); assert.equal((await first).status,500);
  rates.get=good;
  assert.equal((await post()).status,201);
  assert.equal(cafe.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE source='self'").get().n,40);
});

test('sales CSV and proof preserve actual transaction id when one transfer pays two receipts',async t=>{
  const {api,cafe}=await fixture(t);
  const first=await cafe.createOrder({items:cart,baristaId:1});
  const second=await cafe.createOrder({items:cart,baristaId:1});
  const txid='ef'.repeat(32);
  cafe.ingestPayments([first,second].map((o,index)=>({txid,index,pool:'orchard',memo:o.code,zat:o.amount_zat,confirmations:2,height:2410})));
  const headers={'X-Dev-User':'1'};
  const csv=(await api('/staff/report.csv',null,headers)).data;
  const txids=csv.trim().split(/\r?\n/).slice(1).map(line=>line.split(';').at(-1));
  assert.deepEqual(txids,[txid,txid]);
  for(const o of [first,second]) {
    const data=(await api('/staff/report/proof.json?order_id='+o.id,null,headers)).data;
    assert.deepEqual(data.rows.map(row=>row.txid),[txid]);
    assert.equal(data.rows[0].output_index, o===first?0:1);
  }
});
