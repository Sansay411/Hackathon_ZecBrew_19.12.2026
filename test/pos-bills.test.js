// Optional headless Chromium regression. All HTTP is intercepted and supplied from
// this checkout or in-memory fixtures: no till, wallet, or external hosts are used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch {
  try {
    // Python's Playwright distribution bundles the same official Node driver.
    const dir = execFileSync('python', ['-c', "import pathlib,playwright;print(pathlib.Path(playwright.__file__).parent/'driver'/'package')"], { encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:5000 }).trim();
    ({ chromium } = require(join(dir, 'index.js')));
  } catch {}
}
const canRun = chromium && existsSync(chromium.executablePath());
const web = fileURLToPath(new URL('../web/', import.meta.url));
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'};
const iso = n => new Date(n).toISOString();
const base = id => ({id,code:'POS' + id,status:'pending',phase:'awaiting',payment_ready:true,payment_uri:'zcash:example' + id,address:'example' + id,
  qr:'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E',expires_at:iso(Date.now()+60000),created_at:iso(Date.now()-2000),amount_zec:'0.5',total_fiat:1.49,rate:3,remaining_zat:50,items:[],payments:[]});

test('POS: invoices are isolated, fail closed, settle on confirmation only; stable retries and books role', { skip:canRun ? false : 'install Playwright + Chromium to run synthetic UI paths' }, async t => {
  const browser = await chromium.launch({ headless:true, executablePath: chromium.executablePath() });
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion:'reduce',viewport:{width:390,height:844},serviceWorkers:'block' });
  const page = await context.newPage(), orders = new Map([1,2,3].map(id => [id,base(id)]));
  page.setDefaultTimeout(9000);
  const errors = [], keys = [];
  let role='barista', fail=false, stale=null, failPost=true, menuError=false, paysError=false, chainReady=true;
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url()), path=decodeURIComponent(url.pathname);
    if(url.hostname!=='pos.invalid') return route.abort();
    const json = (body,status=200)=>route.fulfill({status,json:body}).catch(()=>{});
    if(path==='/api/me') return json({role,user:{id:42},cafe:{name:'Fixture',network:'test',fiat:'kzt'}});
    if(path==='/api/menu') return menuError ? json({error:'offline menu'},503) : json([{id:1,name:'Эспрессо',price_fiat:1.49,active:1,category:'кофе'}]);
    if(path==='/api/zcash/status') return json({provider:'devtool',paymentReady:chainReady,lastSyncAt:iso(Date.now())});
    if(path==='/api/rate') return json({rate:100,fresh:true});
    if(path==='/api/payments') return paysError ? json({error:'offline payments'},503) : json([]);
    if(path==='/api/orders' && route.request().method()==='POST') {
      keys.push(route.request().postDataJSON().request_id);
      if(failPost) { failPost=false; return route.abort(); }
      return json(orders.get(2),201);
    }
    if(path==='/api/orders') return json([...orders.values()]);
    if(path.startsWith('/api/orders/')){
      const id=Number(path.split('/').at(-1));
      if(id===1 && stale) { const deferred = stale; await deferred; }
      return fail ? json({error:'offline'},503) : json(orders.get(id));
    }
    if(path.startsWith('/api/')) return json([],404);
    const file=resolve(web,'.'+path);
    if (!file.startsWith(resolve(web)+sep) || !existsSync(file)) return route.abort();
    return route.fulfill({body:readFileSync(file),contentType:mime[extname(file)]||'application/octet-stream'}).catch(()=>{});
  });
  const go = async route=>{ await page.evaluate(route=>{location.hash=route},route); };
  const check = async (expr,arg) => { await page.waitForFunction(expr,arg,{timeout:9000}); };
  const wallet = id => check(id=>document.querySelector('[data-wallet]')?.getAttribute('href')==='zcash:example'+id,id);
  let release; stale=new Promise(r=>{release=r});
  const slow=page.waitForRequest(req=>req.url().endsWith('/api/orders/1'));
  await page.goto('https://pos.invalid/app.html#/bill/1'); await slow;
  await go('/bill/2'); await wallet(2);
  release(); stale=null;
  assert.match(await page.locator('.bill').innerText(),/POS2/);
  fail=true;
  await check(()=>document.querySelector('.bill')&&!document.querySelector('[data-wallet]'));
  fail=false; await wallet(2);
  orders.get(2).payment_ready=false;
  await check(()=>!document.querySelector('[data-wallet]'));
  orders.get(2).payment_ready=true; await wallet(2);
  orders.get(2).expires_at=iso(Date.now()+2250);
  await check(()=>document.querySelector('[data-cd]')?.textContent==='0:01');
  await check(()=>!document.querySelector('[data-wallet]'));
  orders.get(2).phase='confirming';
  await check(()=>document.querySelector('.bill')?.dataset.phase==='confirming');
  assert.equal(await page.locator('.won, .check-mark, [data-guest], [data-wallet]').count(),0);
  orders.get(2).status='paid'; orders.get(2).phase='paid';
  await page.locator('.bill .won').waitFor();

  role='accountant';
  await page.reload();
  await page.locator('.bill [data-csv*="order_id=2"]').waitFor();
  assert.equal(await page.locator('[data-guest],[data-cancel],[data-wallet]').count(),0);
  paysError=true; await go('/zcash'); await page.locator('[data-retry-payments]').waitFor();
  paysError=false; await page.locator('[data-retry-payments]').click();
  await check(()=>document.querySelector('#view')?.textContent.includes('Пока нет платежей'));
  role='barista'; menuError=true; chainReady=false;
  await page.goto('https://pos.invalid/app.html?restart=1#/menu');
  await page.locator('[data-retry-menu]').waitFor();
  await page.locator('#chain .chain-pill span').waitFor({state:'visible'});
  menuError=false; await page.locator('[data-retry-menu]').click();
  await page.locator('[data-inc="1"]').first().click();
  assert.equal(await page.evaluate(()=>document.activeElement?.dataset.inc),'1');
  assert.match(await page.locator('.cb-sum').innerText(),/1,49/);
  await page.locator('[data-cartsheet]').click();
  await page.locator('#sheet [data-checkout]').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-close')),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement?.hasAttribute('data-cartsheet')),true);
  await page.locator('#sheet').waitFor({state:'hidden'});
  await page.locator('[data-cartsheet]').click();
  await page.locator('#sheet [data-checkout]').click();
  await check(()=>document.querySelector('#sheet [data-checkout]')?.disabled===false);
  await page.evaluate(()=>sessionStorage.clear()); // Simulate a fresh WebView with the persistent draft.
  await page.reload();
  await page.locator('[data-cartsheet]').click();
  await page.locator('#sheet [data-checkout]').click();
  await page.locator('.bill .won').waitFor();
  assert.equal(keys.length,2); assert.match(keys[0],/^[a-zA-Z0-9_-]{16,128}$/); assert.equal(keys[0],keys[1]);
  assert.deepEqual(errors,[]);
});

test('POS: Zcash tiles and administration fit compact Telegram windows', { skip:canRun ? false : 'install Playwright + Chromium to run synthetic UI paths' }, async t => {
  const browser = await chromium.launch({ headless:true, executablePath: chromium.executablePath() });
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion:'reduce', serviceWorkers:'block' });
  await context.addInitScript(() => {
    window.Telegram = { WebApp: {
      initData: 'in-memory-fixture', platform: 'tdesktop', ready() {}, expand() {},
      isVersionAtLeast: () => true, contentSafeAreaInset: {top:40,bottom:18},
      BackButton: {onClick() {},show() {},hide() {}},
    } };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const fixtures = [
    {id:1, name:'Эспрессо', category:'кофе', price_fiat:900, active:1},
    {id:2, name:'Американо', category:'кофе', price_fiat:1100, active:1},
    {id:3, name:'СверхдлинноеназваниеБезПробелов', category:'Фирменные напитки', price_fiat:1299.49, active:0},
    ...Array.from({length:7}, (_, i) => ({id:i+4, name:'Капучино с карамелью', category:'Фирменные напитки', price_fiat:1600, active:1})),
  ];
  const svg = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
  const profile = {id:42, status:'active', role:'barista', position:'Обжарщик в смене', name:'Анна', editable:true,
    stats:{fiat:0,zec:0,paid:0,orders:0,average:0,tips:0,cancelled:0,expired:0,pending:0,byDay:[],top:[],recent:[]}};
  const teamWrites = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url()), path = decodeURIComponent(url.pathname);
    if (url.hostname !== 'pos.invalid') return route.abort();
    const responses = {
      '/api/me':{role:'owner',user:{id:42},cafe:{name:'Fixture',network:'test',fiat:'kzt'}},
      '/api/menu':fixtures,
      '/api/zcash/status':{provider:'devtool',paymentReady:true,lastSyncAt:iso(Date.now()),tip:4242424,minConf:3,viewingKey:true,lightwalletd:'testnet.example-endpoint.com:443'},
      '/api/rate':{rate:100,fresh:true,mode:'live'},
      '/api/payments':[],
      '/api/team':[],
      '/api/team/42':profile,
      '/api/team/42/invite':{code:'local-fixture-invite'},
      '/api/guests':{mode:'open',guests:[]},
      '/api/display':{order_qr:svg,order_url:'https://pos.invalid/customer',display_url:'https://pos.invalid/display'},
    };
    if ((path === '/api/team' && route.request().method() === 'POST') ||
        (path === '/api/team/42' && route.request().method() === 'PATCH')) {
      const fields = route.request().postDataJSON();
      teamWrites.push(fields);
      if (route.request().method() === 'PATCH') Object.assign(profile,fields);
      return route.fulfill({json:profile});
    }
    if (path.startsWith('/api/')) return route.fulfill({ status: path in responses ? 200 : 404, json:responses[path] ?? {} });
    const file=resolve(web,'.'+path);
    if (!file.startsWith(resolve(web)+sep) || !existsSync(file)) return route.abort();
    return route.fulfill({body:readFileSync(file),contentType:mime[extname(file)]||'application/octet-stream'}).catch(()=>{});
  });
  await page.goto('https://pos.invalid/app.html#/zcash');
  for (const width of [320,375,430,470,768]) {
    await page.setViewportSize({width,height:620});
    await page.evaluate(()=>{location.hash='/zcash'});
    await page.locator('#zlive .kpi.ok b').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await page.locator('#zlive .kpi.ok b').textContent(), 'Сверка в норме');
    const overflow = await page.locator('#zlive .kpi').evaluateAll(tiles => tiles.flatMap(tile => {
      const card = tile.getBoundingClientRect();
      return [...tile.children].flatMap(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].filter(r => r.left < card.left - 1 || r.right > card.right + 1 || r.bottom > card.bottom + 1).map(() => node.textContent);
      });
    }));
    assert.deepEqual(overflow, [], `Zcash text within tiles at ${width}px`);

    await page.evaluate(()=>{location.hash='/manage'});
    await page.locator('.mgr-item').first().waitFor();
    const overlaps = await page.locator('.mgr li').evaluateAll(rows => rows.flatMap(row => {
      const item = row.querySelector('.mgr-item'), price = row.querySelector('.price').getBoundingClientRect(), toggle = row.querySelector('.switch').getBoundingClientRect();
      const box = row.getBoundingClientRect(), collisions = [];
      const range = document.createRange();
      range.selectNodeContents(item);
      const hit = (a,b) => a.right > b.left + 1 && a.left < b.right - 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
      for (const r of range.getClientRects()) {
        if (hit(r, price) || hit(r, toggle) || r.right > box.right + 1 || r.left < box.left - 1) collisions.push(item.textContent);
      }
      if (hit(price,toggle) || toggle.right > box.right + 1) collisions.push('price/toggle');
      return collisions;
    }));
    assert.deepEqual(overlaps, [], `admin title/category/price/toggle isolated at ${width}px`);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true,`no page overflow at ${width}px`);
    await page.locator('[data-rotate]').evaluate(el=>{
      el.focus();
      el.scrollIntoView({block:'end'});
    });
    assert.equal(await page.locator('[data-rotate]').evaluate(el=>
      document.activeElement === el && el.getBoundingClientRect().bottom < document.querySelector('#dock').getBoundingClientRect().top),true,`last admin action before dock at ${width}px`);
  }
  await page.setViewportSize({width:320,height:620});
  await page.locator('[data-tm-add]').click();
  const form = page.locator('form[data-tm-new]');
  const select = form.getByLabel('Должность',{exact:true});
  const custom = form.getByLabel('Название должности',{exact:true});
  assert.equal(await select.inputValue(),'');
  assert.equal(await custom.isVisible(),false);
  await select.selectOption('__custom__');
  await custom.fill('Специалист по зерну');
  assert.equal(await custom.evaluate(el => el.getBoundingClientRect().right <= innerWidth),true);
  await select.selectOption('Кассир');
  assert.equal(await form.locator('[name="role"]').inputValue(),'barista');
  await form.getByLabel('Имя',{exact:true}).fill('Сотрудник');
  await form.getByRole('button',{name:'Добавить и пригласить'}).click();
  await page.getByRole('heading',{name:'Приглашение: Анна'}).waitFor();
  assert.equal(teamWrites[0].position,'Кассир');
  assert.equal(teamWrites[0].role,'barista');
  assert.equal('position_custom' in teamWrites[0],false);
  await page.keyboard.press('Escape');
  await page.evaluate(()=>{location.hash='/manage/42'});
  const edit = page.locator('form[data-tm-profile]');
  const editSelect = edit.getByLabel('Должность',{exact:true});
  const editCustom = edit.getByLabel('Название должности',{exact:true});
  assert.equal(await editSelect.inputValue(),'__custom__');
  assert.equal(await editCustom.inputValue(),'Обжарщик в смене');
  await editCustom.fill('Наладчик эспрессо-машин');
  await edit.getByRole('button',{name:'Сохранить'}).click();
  await page.waitForFunction(()=>document.querySelector('.profile')?.textContent.includes('Наладчик эспрессо-машин'));
  assert.equal(teamWrites[1].position,'Наладчик эспрессо-машин');
  assert.equal(teamWrites[1].role,'barista');
  await editSelect.selectOption('');
  await edit.getByRole('button',{name:'Сохранить'}).click();
  await page.waitForFunction(()=>!document.querySelector('.profile')?.textContent.includes('Наладчик эспрессо-машин'));
  assert.equal(teamWrites[2].position,'');
});
