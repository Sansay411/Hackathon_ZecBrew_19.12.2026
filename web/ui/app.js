// ZecBrew till: the Telegram Mini App and the browser till are the same page.
// No build step, no framework. Every «paid» state shown here comes from the
// server, which only marks an order paid after decrypting a real Zcash note.
import { svg, iconName, initTelegram } from '/icons.js';
import { matchTelegramChrome } from '/ui/chrome.js';
import { configureFullscreen } from '/fullscreen.js';
import { readCartDraft, writeCartDraft } from '/draft.js';
import { renderReconciliation } from '/reconciliation.js';
import { transition, countUp, bump, fly, glide, assembleQR, chime, printReceipt } from '/ui/motion.js';

const tg = await initTelegram();
const inTg = Boolean(tg?.initData);
if (tg) {
  tg.ready();
  tg.expand();
  matchTelegramChrome(tg, 'till');
  if (tg.isVersionAtLeast?.('7.7')) tg.disableVerticalSwipes?.();
  tg.MainButton?.hide();
  if (inTg) configureFullscreen(tg);
}
document.documentElement.classList.toggle('in-tg', inTg);

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SYM = { kzt: '₸', usd: '$', rub: '₽', eur: '€' };
const money = (v) => `${Math.round(Number(v) || 0).toLocaleString('ru-RU')} ${SYM[state.fiat] || String(state.fiat).toUpperCase()}`;
const zecLabel = (v) => esc(String(v ?? '0')).replace('.', ',');
const unit = () => state.me?.cafe.network === 'main' ? 'ZEC' : 'TAZ';
const time = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dateTime = (iso) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const short = (s, a = 10, b = 8) => (s && s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s || '');
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? few : many;
};
const ago = (iso) => {
  if (!iso) return 'нет данных';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 5 ? 'только что' : s < 60 ? `${s} с назад` : s < 3600 ? `${Math.round(s / 60)} мин назад` : dateTime(iso);
};
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const explorer = (txid) => state.chain?.provider !== 'mock' && /^[a-f0-9]{64}$/.test(txid || '')
  ? `https://${state.me?.cafe.network === 'main' ? '' : 'testnet.'}cipherscan.app/tx/${txid}` : null;
const zatPreview = (fiat, rate) => Math.ceil(Math.round((fiat / rate) * 1e8 * 1000) / 1000 / 1000) * 1000;
const zecStr = (zat) => (zat / 1e8).toFixed(8).replace(/\.?0+$/, '').replace('.', ',');
const photo = (item, cls = 'ph') => {
  const name = iconName(item);
  return name
    ? `<img class="${cls}" src="/assets/studio/${name}.webp" alt="" />`
    : `<span class="${cls} ph-emoji" aria-hidden="true">${esc(item.emoji || '☕')}</span>`;
};

function haptic(type) {
  if (!tg?.HapticFeedback) return;
  if (type === 'ok') tg.HapticFeedback.notificationOccurred('success');
  else if (type === 'err') tg.HapticFeedback.notificationOccurred('error');
  else tg.HapticFeedback.impactOccurred(type === 'soft' ? 'soft' : 'light');
}
let toastTimer;
function toast(text, kind = '') {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), 2600);
}
function announce(text) { $('#live').textContent = text; }
async function copy(text, label = 'Скопировано') {
  try { await navigator.clipboard.writeText(text); toast(label); haptic('soft'); } catch { toast('Не удалось скопировать'); }
}
function openExternal(url) {
  if (inTg && tg.openLink) tg.openLink(url);
  else window.open(url, '_blank', 'noopener,noreferrer');
}

const DEV_USERS = [
  { id: '1002', label: 'Бариста' },
  { id: '1001', label: 'Владелец' },
  { id: '1003', label: 'Бухгалтер' },
];
const asRole = { barista: '1002', owner: '1001', accountant: '1003' }[new URLSearchParams(location.search).get('as')];
if (asRole) {
  localStorage.setItem('zb.dev', asRole);
  sessionStorage.removeItem('zb.bill');
  history.replaceState(null, '', location.pathname + location.hash);
}
async function api(path, { method = 'GET', body, raw = false } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (inTg) headers.authorization = `tma ${tg.initData}`;
  else if (!window.TILL) headers['x-dev-user'] = localStorage.getItem('zb.dev') || '1002'; // local sign-in only
  const res = await fetch(`${window.TILL || ''}/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Ошибка ${res.status}`); e.status = res.status; throw e; }
  return data;
}

// ---------- state ----------
const state = {
  me: null, role: null, fiat: 'kzt',
  menu: [], cart: new Map(), cat: 'all', query: '', feature: null,
  rate: null, chain: null,
  bill: null, billId: Number(sessionStorage.getItem('zb.bill')) || null,
  orders: [], filter: '', period: 1,
};
const timers = { bill: null, tick: null, chain: null };

const TABS = {
  menu: { icon: 'cup', label: 'Меню', roles: ['owner', 'barista'] },
  bill: { icon: 'qr', label: 'Счёт', roles: ['owner', 'barista'] },
  orders: { icon: 'receipt', label: 'Заказы', roles: ['owner', 'barista', 'accountant'] },
  zcash: { icon: 'zec', label: 'Zcash', roles: ['owner', 'accountant'] },
  revenue: { icon: 'chart', label: 'Выручка', roles: ['owner', 'accountant'] },
  manage: { icon: 'settings', label: 'Управление', short: 'Админ', roles: ['owner'] },
};
const tabs = () => Object.keys(TABS).filter((t) => TABS[t].roles.includes(state.role));
const ROLE = { owner: 'Владелец', barista: 'Бариста', accountant: 'Бухгалтер' };

// ---------- chrome: nav, dock, chain status ----------
function navHtml(current, cls) {
  return tabs().map((t) => {
    const badge = t === 'bill' && state.bill?.status === 'pending' ? '<i class="badge" aria-label="открыт счёт"></i>' : '';
    return `<a class="${cls}${t === current ? ' on' : ''}" href="#/${t}"${t === current ? ' aria-current="page"' : ''}>
      ${t === current ? '<i class="ind"></i>' : ''}${svg(TABS[t].icon, 20)}<span>${cls === 'dtab' && TABS[t].short ? TABS[t].short : TABS[t].label}</span>${badge}</a>`;
  }).join('');
}
function renderChrome(current) {
  $('#top').hidden = false;
  const from = ['#nav', '#dock'].map((s) => $(s + ' .ind')?.getBoundingClientRect());
  $('#nav').innerHTML = navHtml(current, 'tab');
  const dock = $('#dock');
  dock.hidden = false;
  dock.innerHTML = navHtml(current, 'dtab');
  dock.style.setProperty('--n', tabs().length);
  ['#nav', '#dock'].forEach((s, i) => glide($(s + ' .ind'), from[i]));
  renderChain();
}
function chainHealth() {
  const c = state.chain;
  if (!c) return { cls: 'idle', text: 'Проверяем сеть…' };
  if (c.provider === 'mock') return { cls: 'bad', text: 'Нет проверки сети' };
  if (c.lastError) return { cls: 'bad', text: 'Нет синхронизации' };
  if (c.paymentReady === false) return { cls: 'warn', text: 'Кошелёк догоняет сеть' };
  const fresh = c.lastSyncAt && Date.now() - Date.parse(c.lastSyncAt) < 120_000;
  return fresh ? { cls: 'ok', text: 'Синхронизировано' }
    : { cls: 'warn', text: 'Синхронизация…' };
}
function renderChain() {
  // Silent while everything works; speaks up only when payments cannot be checked.
  const h = chainHealth();
  $('#chain').innerHTML = h.cls === 'bad' || state.chain?.paymentReady === false
    ? `<div class="chain-pill ${h.cls}" role="alert"><i class="pulse"></i><span>${esc(h.text)}</span></div>` : '';
}
async function loadChain() {
  try { state.chain = await api('/zcash/status'); } catch { state.chain = { lastError: true }; }
  renderChain();
  if (route().tab === 'zcash') updateZcashLive();
}
async function loadRate() {
  try { state.rate = await api('/rate'); } catch { state.rate = null; }
}

// ---------- routing ----------
function route() {
  const [, tab = '', id = ''] = location.hash.split('?')[0].split('/');
  return { tab, id: Number(id) || null };
}
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }
window.addEventListener('hashchange', render);
window.addEventListener('scroll', () => document.body.classList.toggle('scrolled', window.scrollY > 8), { passive: true });

function stopBillTimers() { clearInterval(timers.bill); clearInterval(timers.tick); timers.bill = timers.tick = null; }
let lastTab = '';
function view(html, tab) {
  const v = $('#view');
  const animate = tab !== lastTab && !reduced.matches;
  v.innerHTML = html;
  v.dataset.tab = tab;
  if (animate) { v.classList.remove('enter'); void v.offsetWidth; v.classList.add('enter'); }
  if (tab !== lastTab) window.scrollTo({ top: 0 });
  lastTab = tab;
}

async function render() {
  closeSheet(true);
  let { tab, id } = route();
  const allowed = tabs();
  if (!allowed.includes(tab)) { tab = allowed[0]; history.replaceState(null, '', '#/' + tab); }
  if (tab !== 'bill') stopBillTimers();
  renderChrome(tab);
  renderCartbar(tab);
  try {
    if (tab === 'menu') renderMenu();
    else if (tab === 'bill') await renderBill(id);
    else if (tab === 'orders') await renderOrders();
    else if (tab === 'zcash') await renderZcash();
    else if (tab === 'revenue') await renderRevenue();
    else if (tab === 'manage') await renderManage();
  } catch (e) {
    view(`<section class="empty"><div class="empty-ico bad">${svg('alert', 30)}</div><h2>Не удалось загрузить</h2><p>${esc(e.message)}</p>
      <button class="btn" onclick="location.reload()">${svg('refresh', 18)} Повторить</button></section>`, tab);
  }
}

// ---------- menu & cart ----------
const CATS = [['all', 'Всё', 'grid'], ['Кофе', 'Кофе', 'cup'], ['Не кофе', 'Без кофе', 'cold'], ['Еда', 'Десерты', 'cake']];
const cartCount = () => [...state.cart.values()].reduce((a, b) => a + b, 0);
const cartSum = () => [...state.cart].reduce((s, [id, q]) => s + (state.menu.find((m) => m.id === id)?.price_fiat || 0) * q, 0);
const zecHint = (fiat) => state.rate?.fresh && state.rate.rate ? `≈ ${zecStr(zatPreview(fiat, state.rate.rate))} ${unit()}` : '';
const saveCart = () => writeCartDraft(state.me?.user.id, state.cart);

function setQty(id, delta) {
  const q = Math.max(0, Math.min(99, (state.cart.get(id) || 0) + delta));
  if (q) state.cart.set(id, q); else state.cart.delete(id);
  if (delta > 0) { bumped = id; state.feature = id; }
  saveCart();
  haptic('soft');
  const item = state.menu.find((m) => m.id === id);
  announce(`${item?.name}: ${q}. В заказе ${cartCount()} ${plural(cartCount(), 'позиция', 'позиции', 'позиций')}`);
  refreshCart();
}
function filtered() {
  const q = state.query.trim().toLowerCase();
  return state.menu.filter((m) => (state.cat === 'all' || m.category === state.cat) && (!q || m.name.toLowerCase().includes(q)));
}
function cardHtml(m, i) {
  const q = state.cart.get(m.id) || 0;
  return `<article class="card${q ? ' in' : ''}" style="--i:${i};view-transition-name:item-${m.id}" data-item="${m.id}">
    <button class="card-stage studio" data-open="${m.id}" aria-label="${esc(m.name)}: подробнее">${photo(m)}<span class="card-glow"></span></button>
    <div class="card-body">
      <h3>${esc(m.name)}</h3>
      <div class="card-price"><b class="num">${money(m.price_fiat)}</b><small class="num">${zecHint(m.price_fiat)}</small></div>
    </div>
    <div class="card-act">${q
      ? `<div class="stepper"><button data-dec="${m.id}" aria-label="Убрать">${svg('minus', 18)}</button><b class="num" aria-live="polite">${q}</b><button data-inc="${m.id}" aria-label="Добавить ещё">${svg('plus', 18)}</button></div>`
      : `<button class="add" data-inc="${m.id}" aria-label="Добавить ${esc(m.name)}">${svg('plus', 20)}</button>`}</div>
  </article>`;
}
const dots = (at) => `<div class="dots" aria-hidden="true">${[1, 2, 3].map((n) => `<i${n <= at ? ' class="on"' : ''}></i>`).join('')}</div>`;
// The drink on the lit stage: the last one added, otherwise a cappuccino.
const featured = () => state.menu.find((m) => m.id === state.feature)
  || state.menu.find((m) => iconName(m) === 'cappuccino') || state.menu[0];
function stageHtml(m) {
  const zec = zecHint(m.price_fiat).replace('≈ ', '');
  return `<button class="stage-open" data-open="${m.id}" aria-label="${esc(m.name)}: подробнее">${photo(m, 'stage-img')}</button>
    <div class="stage-pills"><span><small>${esc(m.name)}</small><b class="num">${money(m.price_fiat)}</b></span>${zec ? `<span><small>Zcash</small><b class="num">${zec}</b></span>` : ''}</div>`;
}
function drawStage() {
  const el = $('#stage'), m = featured();
  if (!el || !m || el.dataset.id === String(m.id)) return;
  const first = !el.dataset.id;
  el.dataset.id = m.id;
  el.innerHTML = stageHtml(m);
  if (!first) $('.stage-img', el)?.classList.add('swap');
}
function renderMenu() {
  view(`<div class="pos">
    <div class="pos-side">
      <section class="stage" id="stage" aria-label="Напиток крупным планом"></section>
      <aside class="pos-cart" id="cart" aria-label="Заказ"></aside>
    </div>
    <section class="pos-main">
      <header class="menu-head">
        ${dots(1)}
        <h1 class="display">Меню</h1>
        <label class="search">${svg('search', 18)}<input id="q" type="search" placeholder="Найти напиток" value="${esc(state.query)}" autocomplete="off" /></label>
      </header>
      <div class="chips" role="tablist" aria-label="Категории">${CATS.map(([k, l, ic]) =>
        `<button role="tab" class="chip${state.cat === k ? ' on' : ''}" data-cat="${esc(k)}" aria-selected="${state.cat === k}">${svg(ic, 17)}${l}</button>`).join('')}</div>
      <div class="grid" id="grid"></div>
    </section>
  </div>`, 'menu');
  drawStage();
  drawGrid();
  refreshCart();
}
function drawGrid() {
  const list = filtered();
  $('#grid').innerHTML = list.length ? list.map(cardHtml).join('')
    : `<div class="empty small"><p>Ничего не нашли по запросу «${esc(state.query)}»</p></div>`;
}
let bumped = 0, shownSum = 0;
function cartLines() {
  return [...state.cart].map(([id, q]) => {
    const m = state.menu.find((x) => x.id === id);
    if (!m) return '';
    return `<li class="line${id === bumped ? ' bumped' : ''}"><span class="line-ph studio">${photo(m, 'ph')}</span>
      <div class="line-body"><b>${esc(m.name)}</b><small class="num">${money(m.price_fiat)} × ${q}</small></div>
      <div class="stepper sm"><button data-dec="${id}" aria-label="Убрать ${esc(m.name)}">${svg('minus', 16)}</button><b class="num">${q}</b><button data-inc="${id}" aria-label="Добавить ${esc(m.name)}">${svg('plus', 16)}</button></div></li>`;
  }).join('');
}
const printer = (inner) => `<div class="printer"><i class="slot" aria-hidden="true"></i><div class="feed"><div class="ticket">${inner}</div></div></div>`;

function cartPanel(inSheet = false) {
  const n = cartCount(), sum = cartSum();
  const back = inSheet ? `<button class="back" data-close aria-label="Назад">${svg('back', 22)}</button>` : '';
  if (!n) return `<header class="flow-head">${back}<h2>Заказ</h2></header><div class="cart-empty">${svg('cup', 40)}<h2>Добавьте напиток</h2></div>`;
  const rateOk = state.rate?.fresh;
  return `${dots(2)}
    <header class="flow-head">${back}<h2>Заказ</h2><button class="back clear" data-clear aria-label="Очистить заказ">${svg('trash', 20)}</button></header>
    ${printer(`<div class="tk-body"><ul class="lines">${cartLines()}</ul></div>
      <div class="tk-total"><span>Итого</span><div class="tk-sum"><b class="num">${money(sum)}</b></div></div>`)}
    <div class="row-pill"><span>К оплате в Zcash</span><b class="num">${rateOk ? zecHint(sum) : 'курс недоступен'}</b></div>
    <button class="btn primary block" data-checkout ${rateOk ? '' : 'disabled'}>Выставить счёт · ${money(sum)}</button>`;
}
function refreshCart() {
  drawStage();
  const aside = $('#cart');
  if (aside) {
    const had = aside.querySelector('.ticket');
    aside.innerHTML = cartPanel();
    if (!had) printReceipt(aside);
  }
  if ($('#grid')) {
    for (const el of $$('.card', $('#grid'))) {
      const m = state.menu.find((x) => x.id === Number(el.dataset.item));
      const fresh = document.createElement('div');
      fresh.innerHTML = cardHtml(m, 0);
      const next = fresh.firstElementChild;
      el.classList.toggle('in', next.classList.contains('in'));
      el.querySelector('.card-act').replaceWith(next.querySelector('.card-act'));
    }
  }
  const sheetCart = $('#sheet .pos-cart');
  if (sheetCart) sheetCart.innerHTML = cartPanel(true);
  renderCartbar(route().tab || 'menu');
  const sum = cartSum();
  if (sum !== shownSum) for (const el of $$('.tk-sum b, .cb-sum')) countUp(el, shownSum, 450);
  if (bumped) bump($('.cb-count'));
  shownSum = sum;
  bumped = 0;
}
function renderCartbar(tab) {
  const bar = $('#cartbar');
  const n = cartCount();
  const show = tab === 'menu' && n > 0;
  bar.hidden = !show;
  document.body.classList.toggle('has-cartbar', show);
  if (!show) return;
  bar.innerHTML = `<button class="cartbar" data-cartsheet aria-label="Открыть заказ">
    <span class="cb-count num">${n}</span><span class="cb-text"><b>${n} ${plural(n, 'позиция', 'позиции', 'позиций')}</b><small class="num">${zecHint(cartSum())}</small></span>
    <span class="cb-sum num">${money(cartSum())}</span>${svg('arrow', 18)}</button>`;
}
function flyToCart(img) {
  const wide = matchMedia('(min-width: 1100px)').matches;
  fly(img, wide ? $('#cart') : $('#cartbar .cartbar'));
}

async function checkout(btn) {
  if (!cartCount()) return;
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span> Создаём счёт…';
  try {
    const order = await api('/orders', { method: 'POST', body: { items: [...state.cart].map(([id, qty]) => ({ id, qty })) } });
    state.cart.clear();
    saveCart();
    state.bill = order;
    state.billId = order.id;
    sessionStorage.setItem('zb.bill', order.id);
    haptic('ok');
    closeSheet(true);
    go('#/bill/' + order.id);
  } catch (e) {
    btn.disabled = false;
    btn.textContent = 'Выставить счёт';
    toast(e.message, 'bad');
    haptic('err');
  }
}

// ---------- product sheet ----------
function openSheet(html, cls = '') {
  const s = $('#sheet');
  s.className = cls;
  s.innerHTML = `<div class="scrim" data-close></div><div class="sheet-card" role="dialog" aria-modal="true">${html}</div>`;
  s.hidden = false;
  document.body.classList.add('locked');
  requestAnimationFrame(() => s.classList.add('open'));
  if (inTg) { tg.BackButton.show(); }
  $('.sheet-card [autofocus], .sheet-card button', s)?.focus({ preventScroll: true });
}
function closeSheet(instant = false) {
  const s = $('#sheet');
  if (s.hidden) return;
  document.body.classList.remove('locked');
  if (inTg) tg.BackButton.hide();
  if (instant || reduced.matches) { s.hidden = true; s.innerHTML = ''; s.classList.remove('open'); return; }
  s.classList.remove('open');
  setTimeout(() => { if (!s.classList.contains('open')) { s.hidden = true; s.innerHTML = ''; } }, 320);
}
if (tg) tg.BackButton.onClick(() => closeSheet());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

function openProduct(id) {
  const m = state.menu.find((x) => x.id === id);
  if (!m) return;
  const already = state.cart.get(id) || 0;
  let qty = already || 1;
  const zec = zecHint(m.price_fiat).replace('≈ ', '');
  const action = () => `${already ? 'Обновить' : 'Добавить'} · ${money(m.price_fiat * qty)}`;
  openSheet(`<div class="pd">
    <div class="stage">
      ${photo(m, 'pd-ph')}
      <div class="stage-pills"><span><small>Цена</small><b class="num">${money(m.price_fiat)}</b></span>${zec ? `<span><small>Zcash</small><b class="num">${zec}</b></span>` : ''}</div>
    </div>
    <div class="pd-panel">
      ${dots(1)}
      <header class="flow-head"><button class="back" data-close aria-label="Назад">${svg('back', 22)}</button><h2>${esc(m.name)}</h2></header>
      <div class="row-pill"><span>Количество</span>
        <div class="stepper"><button data-pq="-1" aria-label="Меньше">${svg('minus', 18)}</button><b class="num" id="pq" aria-live="polite">${qty}</b><button data-pq="1" aria-label="Больше">${svg('plus', 18)}</button></div>
      </div>
      <button class="btn primary block" data-padd><span id="pt">${action()}</span></button>
    </div></div>`, 'product');
  const s = $('#sheet');
  s.onclick = (e) => {
    const d = e.target.closest('[data-pq]');
    if (d) {
      qty = Math.max(1, Math.min(99, qty + Number(d.dataset.pq)));
      $('#pq').textContent = qty;
      $('#pt').textContent = action();
      bump($('.pd-ph', s));
      haptic('soft');
    }
    if (e.target.closest('[data-padd]')) {
      const img = $('.pd-ph', s);
      const from = img.cloneNode(true), box = img.getBoundingClientRect();
      state.cart.set(id, qty);
      state.feature = id;
      bumped = id;
      saveCart();
      haptic('ok');
      closeSheet();
      refreshCart();
      // The sheet is closing: fly from a stand-in pinned where the big photo was.
      Object.assign(from.style, { position: 'fixed', left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
      from.className = 'fly';
      document.body.append(from);
      flyToCart(from);
      from.remove();
      announce(`${m.name} × ${qty} в заказе`);
    }
  };
}

// ---------- bill (payment) ----------
const PHASE = {
  awaiting: { cls: 'idle', title: 'Сканируйте и платите', note: '' },
  underpaid: { cls: 'warn', title: 'Получено частично', note: 'Сумма меньше счёта. QR уже обновлён на остаток.' },
  confirming: { cls: 'ok', title: 'Оплата получена', note: 'Сеть подтвердит её в ближайшем блоке. Повторно платить не нужно.' },
  paid: { cls: 'ok', title: 'Оплачено', note: '' },
  paid_late: { cls: 'ok', title: 'Оплачено после срока', note: 'Платёж подтверждён в сети, но пришёл после истечения счёта. Помечен для бухгалтера.' },
  expired: { cls: 'mute', title: 'Срок счёта истёк', note: 'Перевод не поступил. Выставьте новый счёт.' },
  expired_partial: { cls: 'warn', title: 'Истёк с частичной оплатой', note: 'Часть суммы пришла. Бухгалтер видит заказ в разделе «Внимание».' },
  cancelled: { cls: 'mute', title: 'Счёт отменён', note: 'Если гость всё же переведёт, платёж попадёт в сверку.' },
  cancelled_paid: { cls: 'warn', title: 'Отменён, но платёж есть', note: 'Нужен возврат вручную: отправитель shielded-платежа не виден.' },
};
const minConfOf = (o) => (o.payments?.length ? Math.min(...o.payments.map((p) => p.confirmations || 0)) : 0);
// The payment is in the network: the screen celebrates at once, revenue waits for a block.
const arrived = (o) => o?.status === 'paid' || (o?.status === 'pending' && o.phase === 'confirming');
const sig = (o) => [o.status, o.phase, o.seen_zat, o.remaining_zat, ...(o.payments || []).map((p) => `${p.txid}:${p.confirmations}`)].join('|');

function notesHtml(o) {
  if (!o.payments?.length) return '';
  return `<section class="panel"><h3 class="panel-t">${svg('node', 18)} Транзакции в сети</h3><ul class="notes">${o.payments.map((p) => {
    const url = explorer(p.txid);
    const need = o.min_conf || 1;
    return `<li><div class="note-top"><b class="num">${zecLabel(p.zec)} ${unit()}</b><span class="pill ${p.confirmations >= need ? 'ok' : 'info'}">${p.confirmations >= need ? 'подтверждено' : 'ждёт блока'} · ${p.confirmations} ${plural(p.confirmations, 'блок', 'блока', 'блоков')}</span></div>
      <div class="kv"><span>txid</span><button class="mono link" data-copy="${esc(p.txid)}" data-label="txid скопирован">${esc(short(p.txid, 12, 10))}</button></div>
      <div class="kv"><span>Пул</span><b>${esc(p.pool || '—')}</b></div>
      <div class="kv"><span>Блок</span><b class="num">${p.height ? p.height.toLocaleString('ru-RU') : 'мемпул'}</b></div>
      ${url ? `<a class="ext" href="${url}" target="_blank" rel="noopener noreferrer" data-ext>${svg('external', 15)} Открыть в обозревателе</a>` : ''}</li>`;
  }).join('')}</ul><p class="fine">Обозреватель подтверждает, что транзакция есть в блоке. Сумму и memo shielded-платежа видит только касса по ключу просмотра.</p></section>`;
}
function itemsHtml(o) {
  return `<ul class="rc-items">${(o.items || []).map((i) => `<li><span>${esc(i.name)} <small>× ${i.qty}</small></span><b class="num">${money(i.price_fiat * i.qty)}</b></li>`).join('')}
    ${o.tip_fiat ? `<li><span>Чаевые</span><b class="num">${money(o.tip_fiat)}</b></li>` : ''}</ul>`;
}
function countdown(o) {
  const left = Math.max(0, Date.parse(o.expires_at) - Date.now());
  const total = Math.max(1, Date.parse(o.expires_at) - Date.parse(o.created_at));
  const m = Math.floor(left / 60000), s = Math.floor(left / 1000) % 60;
  return { text: `${m}:${String(s).padStart(2, '0')}`, frac: left / total };
}

function billHtml(o, canAct) {
  const ph = PHASE[o.phase] || PHASE.awaiting;
  const open = o.status === 'pending';
  const alive = Date.parse(o.expires_at) > Date.now();
  const payable = open && o.phase !== 'confirming' && alive
    && o.payment_ready !== false && typeof o.payment_uri === 'string' && o.payment_uri.startsWith('zcash:') && Boolean(o.qr);
  const syncing = open && o.phase !== 'confirming' && !payable && alive;
  const cd = countdown(o);
  const done = arrived(o);
  const left = o.phase === 'underpaid' ? o.remaining_zec : o.amount_zec;
  const title = syncing ? 'Готовим QR-код' : ph.title;
  const note = syncing ? 'Пока не отправляйте платёж.' : ph.note;
  const sum = `${zecLabel(done ? (o.seen_zec || o.amount_zec) : left)}<small>${unit()}</small>`;
  const fiat = money(o.phase === 'underpaid' ? o.remaining_fiat : o.total_fiat);
  const main = !canAct ? ''
    : open && !done ? `<button class="btn primary block" data-guest="${o.id}">Показать гостю</button>`
    : `<a class="btn primary block" href="#/menu">Новый заказ</a>`;
  const links = [
    payable ? `<a href="${esc(o.payment_uri)}" data-wallet>${svg('wallet', 17)} Кошелёк</a>` : '',
    payable ? `<button data-copy="${esc(o.address)}" data-label="Адрес скопирован">${svg('copy', 17)} Адрес</button>` : '',
    canAct && open && o.phase !== 'confirming' ? `<button class="danger" data-cancel="${o.id}">${svg('close', 17)} Отменить</button>` : '',
  ].join('');
  const details = (withItems) => `<details class="pay-more"><summary>${withItems ? 'Состав и детали' : 'Детали платежа'}</summary>
      ${withItems ? itemsHtml(o) : ''}
      <div class="kv"><span>Memo</span><b class="mono">${esc(o.memo)}</b></div>
      <div class="kv"><span>Курс</span><b class="num">${money(o.rate)} за 1 ${unit()}</b></div>
      <div class="kv"><span>Действует до</span><b class="num">${time(o.expires_at)}</b></div>
      ${notesHtml(o)}
    </details>`;
  const wrap = (inner) => `<div class="bill ${ph.cls}" data-phase="${esc(o.phase)}" data-sig="${esc(sig(o))}">${inner}</div>`;

  if (done) {
    const tx = o.payments?.[0]?.txid;
    return wrap(`<section class="pay won">
      <div class="won-bar"><a class="round" href="#/menu" aria-label="Закрыть">${svg('close', 20)}</a></div>
      <div class="check-mark"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30"/><path d="M20.5 33.5l8 8 15.5-17"/></svg></div>
      <header class="pay-head"><h2>${title}</h2><div class="amount num">${sum}</div><p class="fiat num">${fiat}</p></header>
      <div class="pay-foot">
        ${printer(`<div class="tk-body">${itemsHtml(o)}</div>
          <div class="tk-total"><span>Итого</span><div class="tk-sum"><b class="num">${money(o.total_fiat)}</b></div></div>
          <div class="tk-meta num"><span>Заказ ${esc(o.code)}</span><span>${dateTime(o.paid_at || o.created_at)}</span></div>
          ${tx ? `<div class="tk-meta num"><span>Транзакция</span><button class="mono link" data-copy="${esc(tx)}" data-label="txid скопирован">${esc(short(tx, 8, 8))}</button></div>` : ''}`)}
        ${note ? `<p class="ph-note">${note}</p>` : ''}
        ${main}
        ${details(false)}
      </div>
    </section>`);
  }

  const visual = payable ? `<div class="qr-card">
      <div class="qr-frame"><img src="${o.qr_art || o.qr}" alt="QR-код оплаты: ${zecLabel(left)} ${unit()}" width="320" height="320" /><span class="qr-logo"><img src="/assets/logo.png" alt="" /></span></div>
    </div>`
    : `<div class="wait-mark${syncing || o.phase === 'confirming' ? ' busy' : ''}"><img src="/assets/studio/takeaway.webp" alt="" /></div>`;

  const count = (o.items || []).reduce((n, i) => n + i.qty, 0);
  return wrap(`<section class="pay">
      <div class="pay-visual stage">
        ${visual}
        <div class="stage-pills">
          <span><small>Заказ</small><b class="num">${esc(o.code)}</b></span>
          <span><small>Позиций</small><b class="num">${count}</b></span>
          ${payable ? `<span><small>Осталось</small><b class="num" data-cd>${cd.text}</b></span>` : ''}
        </div>
      </div>
      <div class="pay-panel">
        <header class="pay-head">
          ${dots(3)}
          <div class="flow-head"><a class="back" href="#/menu" aria-label="Назад в меню">${svg('back', 22)}</a><h2>Оплата</h2></div>
        </header>
        <div class="pay-foot">
          ${printer(`<div class="tk-body">${itemsHtml(o)}</div>
            <div class="tk-total"><span>${o.phase === 'underpaid' ? 'Осталось' : 'Итого'}</span><div class="tk-sum">
              ${payable ? `<button class="amount num" data-copy="${esc(left)}" data-label="Сумма скопирована" aria-label="Скопировать сумму">${sum}</button>` : `<div class="amount num">${sum}</div>`}
              <p class="fiat num">${fiat}</p>
            </div></div>`)}
          <p class="pay-status row-pill"><i class="dot"></i><span>${title}</span></p>
          ${note ? `<p class="ph-note">${note}</p>` : ''}
          ${o.phase === 'underpaid' ? `<p class="ph-note num">Получено ${zecLabel(o.seen_zec)} из ${zecLabel(o.amount_zec)} ${unit()}</p>` : ''}
          ${main}
          ${links ? `<div class="pay-links">${links}</div>` : ''}
          ${details(false)}
        </div>
      </div>
    </section>`);
}

async function renderBill(id) {
  const canAct = ['owner', 'barista'].includes(state.role);
  id = id || state.billId;
  if (!id) {
    const pending = await api('/orders?status=pending&limit=20');
    view(`<section class="empty"><div class="empty-ico">${svg('qr', 30)}</div><h2>Открытого счёта нет</h2>
      <p>Соберите заказ в меню.</p>
      <a class="btn primary" href="#/menu">${svg('cup', 18)} Перейти в меню</a></section>
      ${pending.length ? `<section class="list-wrap"><h2 class="section-t">Ожидают оплаты</h2><ul class="orders">${pending.map(orderRow).join('')}</ul></section>` : ''}`, 'bill');
    return;
  }
  const o = await api('/orders/' + id);
  state.bill = o;
  if (o.status === 'pending') { state.billId = o.id; sessionStorage.setItem('zb.bill', o.id); }
  view(billHtml(o, canAct), 'bill');
  renderChrome('bill');
  animateBill(o);
  printReceipt($('.bill'), 160);
  stopBillTimers();
  if (o.status === 'pending') {
    timers.bill = setInterval(() => pollBill(o.id), 1200);
    timers.tick = setInterval(tickBill, 1000);
  }
}
async function pollBill(id) {
  if (route().tab !== 'bill' || document.hidden) return;
  let o;
  try { o = await api('/orders/' + id); } catch { return; }
  const prev = state.bill;
  state.bill = o;
  const el = $('.bill');
  if (!el || el.dataset.sig === sig(o)) return;
  const wasPaid = arrived(prev);
  const scroll = window.scrollY;
  const before = { qr: $('.qr-frame img', el)?.src, phase: el.dataset.phase };
  view(billHtml(o, ['owner', 'barista'].includes(state.role)), 'bill');
  window.scrollTo({ top: scroll });
  renderChrome('bill');
  $('.bill').classList.add('static'); // a status update must not replay the entrance
  if (before.phase !== o.phase) $('.pay-visual')?.classList.add('turn');
  const qr = $('.qr-frame img');
  if (qr && qr.src !== before.qr) assembleQR(qr);
  const ph = PHASE[o.phase] || PHASE.awaiting;
  announce(`${o.code}: ${ph.title}`);
  if (arrived(o) && !wasPaid) {
    haptic('ok');
    chime();
    printReceipt($('.bill'), 420);
    countUp($('.pay .amount'), 0, 900);
    sessionStorage.removeItem('zb.bill');
    state.billId = null;
  } else if (o.phase === 'underpaid') haptic('soft');
  if (o.status !== 'pending') stopBillTimers();
}
function tickBill() {
  const o = state.bill;
  if (!o || o.status !== 'pending') return;
  const cd = countdown(o);
  for (const el of $$('[data-cd]')) el.textContent = cd.text;
  $('.timer')?.style.setProperty('--f', cd.frac.toFixed(3));
  if (cd.frac <= 0) pollBill(o.id);
}
// ---------- orders ----------
const FILTERS = [['', 'Все'], ['pending', 'Ожидают'], ['paid', 'Оплачены'], ['expired', 'Истекли'], ['cancelled', 'Отменены']];
function orderRow(o) {
  const ph = PHASE[o.phase] || PHASE.awaiting;
  const items = (o.items || []).map((i) => `${i.name}${i.qty > 1 ? ' × ' + i.qty : ''}`).join(', ');
  return `<li><a class="orow" href="#/bill/${o.id}">
    <span class="orow-ph studio">${o.items?.[0] ? photo(o.items[0], 'ph') : `<img class="ph" src="/assets/studio/takeaway.webp" alt="" />`}</span>
    <span class="orow-main"><b><span class="mono">${esc(o.code)}</span> · ${time(o.created_at)}</b><small>${esc(items)}</small></span>
    <span class="orow-sum"><b class="num">${money(o.total_fiat)}</b><small class="num">${zecLabel(o.amount_zec)} ${unit()}</small></span>
    <span class="pill ${ph.cls}">${o.phase === 'awaiting' ? 'Ожидает оплаты' : ph.title}</span></a></li>`;
}
function animateBill(o) {
  if (o.status !== 'pending') return;
  assembleQR($('.qr-frame img'));
  countUp($('.pay .amount'), 0, 900);
  countUp($('.pay .fiat'), 0, 900);
}
async function renderOrders() {
  const q = state.filter ? `?status=${state.filter}&limit=100` : '?limit=100';
  const list = await api('/orders' + q);
  const shiftNote = state.role === 'barista' ? '<p class="sub">Текущая смена</p>' : '';
  view(`<header class="page-head"><div><h1 class="display">Заказы</h1>${shiftNote}</div>
    <div class="chips" role="tablist">${FILTERS.map(([k, l]) => `<button role="tab" class="chip${state.filter === k ? ' on' : ''}" data-filter="${k}" aria-selected="${state.filter === k}">${l}</button>`).join('')}</div></header>
    ${list.length ? `<ul class="orders">${list.map(orderRow).join('')}</ul>`
      : `<section class="empty"><div class="empty-ico">${svg('receipt', 30)}</div><h2>Пока пусто</h2></section>`}`, 'orders');
}

// ---------- zcash ----------
function zcashLiveHtml() {
  const c = state.chain || {};
  const h = chainHealth();
  const prov = { devtool: 'View-only кошелёк + lightwalletd', rpc: 'Полный узел (JSON-RPC)', mock: 'Не подключено' }[c.provider] || '—';
  return `<div class="kpis">
    <div class="kpi ${h.cls}"><small>Состояние</small><b>${esc(h.text)}</b><span>${c.lastSyncAt ? 'сверка ' + ago(c.lastSyncAt) : 'сверки ещё не было'}</span></div>
    <div class="kpi"><small>Высота сети</small><b class="num">${c.tip ? c.tip.toLocaleString('ru-RU') : '—'}</b><span>блок ≈ 75 секунд</span></div>
    <div class="kpi"><small>Подтверждений для оплаты</small><b class="num">${c.minConf ?? '—'}</b><span>≈ ${Math.max(1, (c.minConf || 1)) * 75} с после попадания в блок</span></div>
    <div class="kpi"><small>Проверка оплат</small><b>${esc(prov)}</b><span>${c.lightwalletd ? esc(c.lightwalletd) : 'lightwalletd'}</span></div>
  </div>`;
}
function updateZcashLive() { const el = $('#zlive'); if (el) el.innerHTML = zcashLiveHtml(); }
async function renderZcash() {
  await loadChain();
  const books = ['owner', 'accountant'].includes(state.role);
  const key = { configured: state.chain?.viewingKey === true };
  const pays = books ? await api('/payments?limit=12').catch(() => []) : [];
  const r = state.rate || {};
  view(`<header class="page-head"><h1 class="display">Zcash</h1></header>
    <section id="zlive">${zcashLiveHtml()}</section>
    <section class="panel"><h3 class="panel-t">${svg('key', 18)} Ключ просмотра</h3>
        ${books ? `<div class="kv"><span>Статус</span><b>${key?.configured ? '<span class="pill ok">Настроен на сервере</span>' : '<span class="pill bad">Не задан</span>'}</b></div>` : ''}
        <div class="kv"><span>Курс</span><b class="num">${r.rate ? money(r.rate) + ' / ' + unit() : 'нет свежего курса'}</b></div>
        <div class="kv"><span>Источник курса</span><b>${r.mode === 'fixed' ? 'фиксированный' : 'медиана CoinGecko · Binance · Kraken'}</b></div>
      </section>
    ${books ? `<section class="panel"><h3 class="panel-t">${svg('node', 18)} Последние входящие ноты</h3>
      ${pays.length ? `<ul class="notes">${pays.map((p) => `<li><div class="note-top"><b class="num">${zecLabel(p.zec)} ${unit()}</b><span class="pill ${p.order_id ? 'ok' : 'warn'}">${p.code ? esc(p.code) : 'без заказа'}</span></div>
        <div class="kv"><span>txid</span><button class="mono link" data-copy="${esc(p.txid)}" data-label="txid скопирован">${esc(short(p.txid, 12, 10))}</button></div>
        <div class="kv"><span>Блок · подтверждений</span><b class="num">${p.height || 'мемпул'} · ${p.confirmations}</b></div>
        ${explorer(p.txid) ? `<a class="ext" href="${explorer(p.txid)}" target="_blank" rel="noopener noreferrer" data-ext>${svg('external', 15)} Обозреватель</a>` : ''}</li>`).join('')}</ul>`
        : '<p class="fine">Пока нет платежей.</p>'}</section>` : ''}`, 'zcash');
}

// ---------- revenue ----------
const PERIODS = [[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней']];
async function renderRevenue() {
  const rep = await api('/report?days=' + state.period);
  const s = rep.summary;
  const avg = s.orders ? s.fiat / s.orders : 0;
  const maxDay = Math.max(1, ...rep.byDay.map((d) => d.fiat));
  const maxItem = Math.max(1, ...rep.byItem.map((i) => i.fiat));
  view(`<header class="page-head"><h1 class="display">Выручка</h1>
    <div class="chips">${PERIODS.map(([d, l]) => `<button class="chip${state.period === d ? ' on' : ''}" data-period="${d}">${l}</button>`).join('')}</div></header>
    <div class="kpis">
      <div class="kpi hero"><small>Выручка</small><b class="num">${money(s.fiat)}</b><span>только подтверждённые в сети</span></div>
      <div class="kpi"><small>Получено</small><b class="num">${zecLabel(s.zec)} ${unit()}</b><span>по нотам кошелька</span></div>
      <div class="kpi"><small>Заказов</small><b class="num">${s.orders}</b><span>средний чек ${money(avg)}</span></div>
      <div class="kpi ${s.fx_diff < 0 ? 'bad' : ''}"><small>Курсовая разница</small><b class="num">${s.fx_diff > 0 ? '+' : ''}${money(s.fx_diff)}</b><span>курс оплаты против курса счёта</span></div>
    </div>
    <div class="two">
      <section class="panel"><h3 class="panel-t">${svg('chart', 18)} По дням</h3>
        ${rep.byDay.length ? `<div class="bars">${rep.byDay.map((d, i) => `<div class="bar" style="--h:${(d.fiat / maxDay).toFixed(3)};--i:${i}" title="${esc(d.day)}: ${money(d.fiat)}"><i></i><small>${esc(d.day.slice(8))}.${esc(d.day.slice(5, 7))}</small></div>`).join('')}</div>`
          : '<p class="fine">Оплаченных заказов за период нет.</p>'}</section>
      <section class="panel"><h3 class="panel-t">${svg('cup', 18)} Популярное</h3>
        ${rep.byItem.length ? `<ul class="tops">${rep.byItem.slice(0, 6).map((it) => `<li><span class="studio">${photo(it, 'ph')}</span><div><b>${esc(it.name)}</b><i style="--w:${(it.fiat / maxItem).toFixed(3)}"></i></div><span class="num">${it.qty} шт · ${money(it.fiat)}</span></li>`).join('')}</ul>`
          : '<p class="fine">Появится после первых оплат.</p>'}</section>
    </div>
    ${rep.attention.length || rep.unmatched.length ? `<section class="panel attention"><h3 class="panel-t">${svg('alert', 18)} Требует внимания</h3>
      <ul class="orders">${rep.attention.map(orderRow).join('')}</ul>
      ${rep.unmatched.length ? `<p class="fine">Платежей без заказа: ${rep.unmatched.length}. Они есть в сверке ниже и в CSV.</p>` : ''}</section>` : ''}
    <section class="panel recon">${renderReconciliation(rep.reconciliation, { esc, zecLabel, dateTime })}</section>
    <div class="row-actions">
      <button class="btn" data-csv="/report.csv?days=${state.period}">${svg('download', 18)} Выручка CSV</button>
      <button class="btn" data-csv="/report/reconciliation.csv?days=${state.period}">${svg('download', 18)} Сверка CSV</button>
    </div>`, 'revenue');
  for (const el of $$('#view .kpi b')) countUp(el, 0, 800);
}
async function downloadCsv(path) {
  try {
    const res = await api(path, { raw: true });
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = path.includes('reconciliation') ? 'zecbrew-reconciliation.csv' : 'zecbrew-report.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch (e) { toast(e.message, 'bad'); }
}

// ---------- manage ----------
async function renderManage() {
  const [menu, staff, screen] = await Promise.all([api('/menu?all=1'), api('/staff'), api('/display')]);
  view(`<header class="page-head"><h1 class="display">Управление</h1></header>
    <section class="panel"><h3 class="panel-t">${svg('cup', 18)} Меню и стоп-лист</h3>
      <ul class="mgr">${menu.map((m) => `<li class="${m.active ? '' : 'off'}"><span class="studio">${photo(m, 'ph')}</span>
        <b>${esc(m.name)}<small>${esc(m.category)}</small></b>
        <label class="price"><input type="number" inputmode="decimal" min="1" value="${m.price_fiat}" data-price="${m.id}" aria-label="Цена ${esc(m.name)}" /><span>${SYM[state.fiat] || ''}</span></label>
        <label class="switch" title="В продаже"><input type="checkbox" data-active="${m.id}" ${m.active ? 'checked' : ''} /><i></i><span class="sr">В продаже</span></label></li>`).join('')}</ul></section>
    <div class="two">
      <section class="panel"><h3 class="panel-t">${svg('users', 18)} Команда</h3>
        <ul class="staff">${staff.map((s) => `<li><span class="avatar">${esc((s.name || '?').slice(0, 1))}</span><b>${esc(s.name || 'ID ' + s.tg_id)}<small class="num">${ROLE[s.role] || s.role} · ${s.tg_id}</small></b>
          ${s.fixed ? '<span class="pill mute">закреплён</span>' : `<button class="icon-btn" data-unstaff="${s.tg_id}" aria-label="Удалить">${svg('trash', 17)}</button>`}</li>`).join('')}</ul>
        <form class="add-staff" data-staffform>
          <input name="tg_id" inputmode="numeric" placeholder="Telegram ID" required pattern="[1-9][0-9]{0,15}" />
          <input name="name" placeholder="Имя" maxlength="80" />
          <select name="role"><option value="barista">Бариста</option><option value="accountant">Бухгалтер</option><option value="owner">Владелец</option></select>
          <button class="btn">${svg('plus', 18)} Добавить</button>
        </form></section>
      <section class="panel"><h3 class="panel-t">${svg('monitor', 18)} Экраны гостя</h3>
        <div class="screen-qr"><img src="${screen.order_qr}" alt="QR самозаказа для столика" width="160" height="160" />
          <div><b>QR для столика</b>
          <button class="ghost sm" data-copy="${esc(screen.order_url)}" data-label="Ссылка скопирована">${svg('copy', 15)} Ссылка самозаказа</button></div></div>
        <div class="kv"><span>Экран у кассы</span><button class="ghost sm" data-openurl="${esc(screen.display_url)}">${svg('external', 15)} Открыть</button></div>
        <button class="btn danger sm" data-rotate>${svg('refresh', 16)} Сменить ссылки экранов</button>
      </section>
    </div>`, 'manage');
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const t = e.target;
  const el = (s) => t.closest(s);
  let b;
  if ((b = el('[data-inc]'))) {
    const id = Number(b.dataset.inc);
    const card = b.closest('.card');
    const img = card && $('.ph', card);
    setQty(id, 1);
    return flyToCart(img);
  }
  if ((b = el('[data-dec]'))) return setQty(Number(b.dataset.dec), -1);
  if ((b = el('[data-open]'))) return openProduct(Number(b.dataset.open));
  if ((b = el('[data-cat]'))) { state.cat = b.dataset.cat; $$('[data-cat]').forEach((c) => { c.classList.toggle('on', c === b); c.setAttribute('aria-selected', c === b); }); $('#grid').classList.add('static'); transition(drawGrid); haptic('soft'); return; }
  if (el('[data-clear]')) { state.cart.clear(); saveCart(); refreshCart(); return; }
  if (el('[data-cartsheet]')) { openSheet(`<aside class="pos-cart in-sheet">${cartPanel(true)}</aside>`, 'cart'); printReceipt($('#sheet'), 240); return; }
  if ((b = el('[data-checkout]'))) return checkout(b);
  if (el('[data-close]')) return closeSheet();
  if ((b = el('[data-copy]'))) return copy(b.dataset.copy, b.dataset.label);
  if ((b = el('[data-ext]')) && inTg) { e.preventDefault(); return openExternal(b.href); }
  if ((b = el('[data-wallet]')) && inTg) { e.preventDefault(); return openExternal(b.href); }
  if ((b = el('[data-openurl]'))) return openExternal(b.dataset.openurl);
  if ((b = el('[data-filter]'))) { state.filter = b.dataset.filter; return renderOrders(); }
  if ((b = el('[data-period]'))) { state.period = Number(b.dataset.period); return renderRevenue(); }
  if ((b = el('[data-csv]'))) return downloadCsv(b.dataset.csv);
  if ((b = el('[data-guest]'))) {
    try {
      const d = await api('/display');
      await api('/display/show', { method: 'POST', body: { order_id: Number(b.dataset.guest) } });
      toast('Счёт на экране гостя');
      if (!inTg) window.open(d.display_url, 'zecbrew-guest', 'popup,width=1280,height=800');
    } catch (err) { toast(err.message, 'bad'); }
    return;
  }
  if ((b = el('[data-cancel]'))) {
    if (!confirm('Отменить счёт? Если гость уже отправил платёж, он попадёт в сверку.')) return;
    try { await api(`/orders/${b.dataset.cancel}/cancel`, { method: 'POST' }); sessionStorage.removeItem('zb.bill'); state.billId = null; toast('Счёт отменён'); render(); } catch (err) { toast(err.message, 'bad'); }
    return;
  }
  if ((b = el('[data-unstaff]'))) {
    try { await api('/staff/' + b.dataset.unstaff, { method: 'DELETE' }); renderManage(); } catch (err) { toast(err.message, 'bad'); }
    return;
  }
  if (el('[data-rotate]')) {
    if (!confirm('Старые ссылки и QR столиков перестанут работать. Продолжить?')) return;
    try { await api('/display/rotate', { method: 'POST' }); toast('Ссылки обновлены'); renderManage(); } catch (err) { toast(err.message, 'bad'); }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') { state.query = e.target.value; $('#grid').classList.add('static'); transition(drawGrid); }
});
document.addEventListener('change', async (e) => {
  const t = e.target;
  try {
    if (t.dataset.price) { await api('/menu/' + t.dataset.price, { method: 'PUT', body: { price_fiat: t.value } }); toast('Цена сохранена'); await loadMenu(); }
    if (t.dataset.active) { await api('/menu/' + t.dataset.active, { method: 'PUT', body: { active: t.checked } }); t.closest('li').classList.toggle('off', !t.checked); toast(t.checked ? 'Снова в продаже' : 'В стоп-листе'); await loadMenu(); }
  } catch (err) { toast(err.message, 'bad'); }
});
document.addEventListener('submit', async (e) => {
  if (!e.target.matches('[data-staffform]')) return;
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await api('/staff', { method: 'POST', body: { tg_id: Number(f.get('tg_id')), name: String(f.get('name') || ''), role: f.get('role') } });
    toast('Сотрудник добавлен');
    renderManage();
  } catch (err) { toast(err.message, 'bad'); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadChain(); if (state.bill?.status === 'pending' && route().tab === 'bill') pollBill(state.bill.id); } });

// ---------- boot ----------
async function loadMenu() {
  if (!['owner', 'barista'].includes(state.role)) return;
  state.menu = await api('/menu');
}
async function boot() {
  try {
    state.me = await api('/me');
  } catch (e) {
    view(`<section class="empty"><div class="empty-ico">${svg('lock', 30)}</div><h2>Откройте кассу из Telegram</h2><p>${esc(e.message)}</p></section>`, 'auth');
    return;
  }
  state.role = state.me.role;
  state.fiat = state.me.cafe.fiat;
  if (!state.role && state.me.order_path) return location.replace(state.me.order_path + location.hash);
  if (!state.role) {
    view(`<section class="empty"><div class="empty-ico">${svg('users', 30)}</div><h2>Нет доступа к кассе</h2>
      <p>Попросите владельца добавить ваш Telegram ID: <b class="mono">${esc(state.me.user.id)}</b></p></section>`, 'auth');
    return;
  }
  await Promise.all([loadMenu(), loadRate(), loadChain()]);
  if (state.menu.length) state.cart = readCartDraft(state.me.user.id, state.menu);
  timers.chain = setInterval(loadChain, 10_000);
  setInterval(loadRate, 60_000);
  render();
}
boot();
