import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import * as i18n from '../web/ui/site-i18n.js';
import * as guestI18n from '../web/customer-i18n.js';

// Run the shipped entry scripts, replacing only their browser/asset imports and the fetch transport.
// No real network, Telegram sessions, wallets, timers, or database are involved.
const page = async path => (await readFile(new URL('../web/' + path, import.meta.url), 'utf8')).replace(/^import [^\n]+;$/gm, '');
const guest = await page('customer.js'), site = await page('ui/site.js');
const tick = () => new Promise(resolve => setImmediate(resolve));
const waitFor = async fn => {
  for (let i = 0; i < 300; i++) { await tick(); if (fn()) return; }
  assert.ok(fn(), 'fixture did not settle');
};
const memory = () => { const map = new Map(); return {
  getItem: k => map.get(k) ?? null, setItem: (k,v) => map.set(k, String(v)), removeItem: k => map.delete(k),
}; };
const ok = value => ({ ok: true, status: 200, json: async () => value });
const menu = { cafe: { name: 'Fixture café', network: 'test', fiat: 'kzt' }, menu: [], rate: 100000, self_order: true };
const invoice = (status, phase, more = {}) => ({
  code: 'ZB-TEST', key: 'synthetic-receipt', fiat: 'kzt', network: 'test', status, phase, amount_zec: 0.01,
  total_fiat: 100, rate: 10000, seen_zec: 0.01, min_conf: 2, confirmations: 1, expires_at: new Date(Date.now() + 60000).toISOString(),
  items: [{ item_id: 1, name: 'Tea', qty: 1, price_fiat: 100 }], ...more,
});
function browser({ url = 'https://fixture.example/customer?t=fixture&mode=order&lang=en', fetch,
  sessionStorage = memory(), localStorage = memory(), telegram, source = guest }) {
  const nodes = new Map(), events = new Map(), timers = new Map(); let handle = 0;
  function node(key) {
    if (!nodes.has(key)) nodes.set(key, { dataset: {}, style: { setProperty() {} }, parentElement: {},
      classList: { add() {}, remove() {}, toggle() {} }, textContent: '', innerHTML: '', querySelectorAll: () => [],
      getAttribute: () => null, focus() {}, setAttribute() {}, removeAttribute() {}, querySelector: s => node(s),
    });
    return nodes.get(key);
  }
  const doc = { body: node('body'), documentElement: {}, hidden: false, activeElement: null,
    querySelector: s => ['#portal','.qr .code'].includes(s) ? null : node(s), querySelectorAll: () => [],
    addEventListener: (k,f) => events.set('doc:'+k,f),
  };
  const w = { sessionStorage, localStorage, confirm: () => true, addEventListener: (k,f) => events.set(k,f), scrollTo() {} };
  const ctx = vm.createContext({ window: w, document: doc, location: new URL(url), fetch, navigator: { onLine: true },
    setTimeout: (f,d) => { timers.set(++handle, {f,d}); return handle; }, clearTimeout: k => timers.delete(k),
    setInterval: (f,d) => {timers.set(++handle,{f,d}); return handle;}, clearInterval: k => timers.delete(k),
    matchMedia: () => ({ matches: true, addEventListener() {} }), addEventListener: w.addEventListener,
    IntersectionObserver: class { observe() {} }, URLSearchParams, URL, AbortController, TextEncoder, crypto: webcrypto,
    sessionStorage, localStorage, ...i18n, ...guestI18n,
    iconHtml: () => '', iconName: () => '', ui3d: () => '', svg: () => '', initTelegram: async () => telegram,
    matchTelegramChrome() {}, configureFullscreen() {}, countUp() {}, bump() {}, fly() {}, assembleQR() {}, chime(){}, printReceipt(){},
  });
  vm.runInContext(source, ctx);
  const run = expr => vm.runInContext(expr, ctx);
  return { run, node, events, timers, sessionStorage, localStorage, step: () => doc.body.dataset.step,
    html: () => node('#app').innerHTML,
    click: async (selector,dataset={}) => {
      const btn = { dataset, matches: s => s.split(',').some(v => v.trim() === selector) };
      await events.get('doc:click')({target:{closest: () => btn}});
    },
  };
}
function stored(code = 'ZB-TEST') {
  const ss = memory(); ss.setItem('zb.self', JSON.stringify({ code, key: 'fixture-read-key', scope: 'https://fixture.example', owner: 'browser' }));
  return ss;
}

test('a rotated link still restores the receipt; mempool alone never offers pickup or a final receipt', async () => {
  const urls = []; let current = invoice('pending','confirming');
  const b = browser({sessionStorage:stored(), fetch: async (url, init) => {
    urls.push(url); assert.match(url, /orders\/ZB-TEST$/); assert.equal(init.headers['x-order-key'], 'fixture-read-key'); return ok(current);
  }});
  await waitFor(() => b.step() === 'pay');
  assert.match(b.html(), /Payment detected/); assert.doesNotMatch(b.html(), /Show the code|check-mark|printer|Open wallet/);
  assert.notEqual(b.run('phaseText(order)'), 'Paid');
  current = invoice('paid','paid'); await b.run('poll()');
  assert.match(b.html(), /Show the code/); assert.match(b.html(), /printer/);
  assert.equal(b.run('phaseText(order)'), 'Paid'); assert.equal(urls.length, 2);
});

test('expired order never reopens payment, but supports bounded polling and a manual late update', async () => {
  let current = invoice('expired','expired',{expires_at:new Date(Date.now()-5000).toISOString()});
  const b = browser({ sessionStorage: stored(), fetch: async () => ok(current) });
  await waitFor(() => b.step() === 'pay');
  assert.match(b.html(), /Check payment/); assert.doesNotMatch(b.html(), /Open wallet/);
  assert.ok([...b.timers.values()].some(t=>t.d===15000));
  current = invoice('expired','expired',{expires_at:new Date(Date.now()-7200000).toISOString()});
  await b.click('[data-refresh-order]'); assert.ok(![...b.timers.values()].some(t=>t.d===15000));
  current = invoice('paid','paid_late'); await b.click('[data-refresh-order]');
  assert.match(b.html(), /Payment arrived late/);
});

test('lost POST reply survives reload; only an explicit retry submits the same body and same id', async () => {
  const ss = memory(), ls = memory(), sent = [];
  const fetch = async (url,init) => {
    if (init.method === 'GET') return ok(menu);
    sent.push(JSON.parse(init.body)); if (sent.length === 1) throw new TypeError('offline');
    return ok(invoice('pending','confirming'));
  };
  const first = browser({ fetch, sessionStorage:ss, localStorage:ls }); await waitFor(() => first.step() === 'menu');
  first.run("cart.set(1, 1); renderCart();"); await first.click('[data-checkout]'); assert.equal(first.step(), 'recover');
  const second = browser({ fetch, sessionStorage:ss, localStorage:ls }); await waitFor(() => second.step() === 'recover');
  assert.equal(sent.length, 1);
  await second.click('[data-resume]'); assert.equal(second.step(),'pay'); assert.deepEqual(sent[0], sent[1]);
  assert.match(sent[0].request_id,/^[a-f0-9]{32}$/); assert.equal(ss.getItem('zb.guest.checkout'),null);
  assert.equal(ls.getItem('zb.mine'),null); assert.match(ss.getItem('zb.mine'),/ZB-TEST/);
});

test('provided invalid Telegram authorization explains re-entry and does not retry anonymously', async () => {
  const sent=[]; const b = browser({ telegram:{initData:'signed-fixture',initDataUnsafe:{user:{id:123}}},
    fetch: async (url,init) => {
      if(init.method==='GET') return ok(menu); sent.push(init.headers.authorization);
      return {ok:false,status:401,json:async()=>({reason:'invalid_telegram'})};
    } });
  await waitFor(() => b.step()==='menu');
  b.run('cart.set(1,1); renderCart()'); await b.click('[data-checkout]');
  assert.match(b.html(),/Reopen the Mini App from the bot chat/); assert.deepEqual(sent,['tma signed-fixture']);
});

test('late response from a previous receipt never replaces the selected invoice', async () => {
  let resolveSlow, calls=0;
  const current=invoice('pending','confirming'), next=invoice('paid','paid',{code:'ZB-NEXT'});
  const b=browser({sessionStorage:stored(),fetch:async url => {
    if(url.endsWith('/ZB-NEXT')) return ok(next);
    if(++calls>1) return new Promise(resolve=>{resolveSlow=resolve;});
    return ok(current);
  }});
  await waitFor(()=>b.step()==='pay'); const earlier=b.run('poll()'); await waitFor(()=>resolveSlow);
  await b.run("saved = {code:'ZB-NEXT', key:'k2', scope:tillScope, owner:ownerScope()}; boot()");
  resolveSlow(ok(current)); await earlier;
  assert.equal(b.step(),'ready'); assert.match(b.html(),/ZB-NEXT/); assert.doesNotMatch(b.html(),/ZB-TEST/);
});

test('private history defaults to tab, can opt in to or back out of device storage and clear active receipt', async () => {
  const b=browser({fetch:async url=>ok(url.includes('/orders/')?invoice('paid','paid'):menu)});
  await waitFor(()=>b.step()==='menu');
  b.run("remember({code:'ZB-TEST',key:'fixture',fiat:'kzt'});");
  assert.equal(b.localStorage.getItem('zb.mine'),null);
  await b.click('[data-mine]'); await b.events.get('doc:change')({target:{matches:()=>true}});
  await waitFor(()=>!!b.localStorage.getItem('zb.mine')); assert.match(b.localStorage.getItem('zb.mine'), /fixture/);
  await b.events.get('doc:change')({target:{matches:()=>true}}); assert.equal(b.localStorage.getItem('zb.mine'),null);
  await b.click('[data-clear-history]'); assert.equal(b.sessionStorage.getItem('zb.self'),null); assert.doesNotMatch(b.sessionStorage.getItem('zb.mine')||'',/fixture/);
});

test('storefront distinguishes empty/offline and recovers changed menu, amount and currency', async () => {
  let data={...menu, chain:null}, down=false;
  const b=browser({source:site, fetch: async ()=>{ if(down) throw new TypeError('offline'); return ok(data); }});
  await waitFor(()=>b.node('#menu-grid').innerHTML.includes('Пока нет позиций')); assert.doesNotMatch(b.node('#menu-grid').innerHTML,/Эспрессо/);
  data={ ...menu,cafe:{...menu.cafe,fiat:'usd'},menu:[{id:7,name:'Custom tea',price_fiat:2.49,category:'Tea'}] };
  await b.run('load()'); b.run("applyLang('en')"); assert.match(b.node('#menu-grid').innerHTML,/\$2\.49/); assert.match(b.node('#tabs').innerHTML,/Tea/);
  down=true; await b.run('load()'); assert.match(b.node('#menu-grid').innerHTML,/menu is offline/); assert.doesNotMatch(b.node('#menu-grid').innerHTML,/Custom tea/);
  down=false; data={ ...data,menu:[] }; await b.events.get('online')(); assert.match(b.node('#menu-grid').innerHTML,/No items/);
});

test('guest screen switches RU / KZ / EN consistently, shares zb.site.lang, and accepts lang=kz', async () => {
  const keys = Object.keys(guestI18n.GUEST_TEXT.ru).sort();
  assert.deepEqual(Object.keys(guestI18n.GUEST_TEXT.kk).sort(), keys);
  assert.deepEqual(Object.keys(guestI18n.GUEST_TEXT.en).sort(), keys);
  const ls = memory();
  const sample = { ...menu, menu: [{ id: 1, name: 'Капучино', category: 'Кофе', price_fiat: 1400 }] };
  const b = browser({ url: 'https://fixture.example/customer?t=fixture&mode=order&lang=kz', localStorage: ls, fetch: async () => ok(sample) });
  await waitFor(() => b.step() === 'menu');
  assert.equal(b.run('document.documentElement.lang'), 'kk');
  assert.match(b.html(), /Мәзір/); assert.match(b.html(), /Бәрі/);
  await b.click('[data-lang]', { lang: 'en' });
  assert.equal(ls.getItem('zb.site.lang'), 'en');
  assert.equal(b.run('document.documentElement.lang'), 'en');
  assert.match(b.html(), /Cappuccino/); assert.match(b.html(), /Menu/);
  await b.click('[data-lang]', { lang: 'ru' });
  assert.equal(ls.getItem('zb.site.lang'), 'ru');
  assert.equal(b.run('document.documentElement.lang'), 'ru');
  assert.match(b.html(), /Меню/); assert.match(b.html(), /Капучино/);
});
