// ZecBrew till: the Telegram Mini App and the browser till are the same page.
// No build step, no framework. Every «paid» state shown here comes from the
// server, which only marks an order paid after decrypting a real Zcash note.
import { svg, iconName, initTelegram } from '/icons.js';
import { configureFullscreen } from '/fullscreen.js';
import { readCartDraft, writeCartDraft } from '/draft.js';
import { renderReconciliation } from '/reconciliation.js';

const tg = await initTelegram();
const inTg = Boolean(tg?.initData);
if (tg) {
  tg.ready();
  tg.expand();
  if (tg.isVersionAtLeast?.('6.1')) tg.setBackgroundColor?.('#0a0807');
  if (tg.isVersionAtLeast?.('6.9')) tg.setHeaderColor?.('#0a0807');
  if (tg.isVersionAtLeast?.('7.10')) tg.setBottomBarColor?.('#0a0807');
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
    ? `<img class="${cls}" src="/assets/3d/${name}.webp" alt="" decoding="async" loading="lazy" />`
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
async function api(path, { method = 'GET', body, raw = false } = {}) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (inTg) headers.authorization = `tma ${tg.initData}`;
  else headers['x-dev-user'] = localStorage.getItem('zb.dev') || '1002';
  const res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Ошибка ${res.status}`); e.status = res.status; throw e; }
  return data;
}

// ---------- state ----------
const state = {
  me: null, role: null, fiat: 'kzt',
  menu: [], cart: new Map(), cat: 'all', query: '',
  rate: null, chain: null,
  bill: null, billId: Number(sessionStorage.getItem('zb.bill')) || null,
  orders: [], filter: '', period: 1,
};
const timers = { bill: null, tick: null, chain: null };

const TABS = {
  menu: { icon: 'cup', label: 'Меню', roles: ['owner', 'barista'] },
  bill: { icon: 'qr', label: 'Счёт', roles: ['owner', 'barista'] },
  orders: { icon: 'receipt', label: 'Заказы', roles: ['owner', 'barista', 'accountant'] },
  zcash: { icon: 'zec', label: 'Zcash', roles: ['owner', 'barista', 'accountant'] },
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
      ${svg(TABS[t].icon, 20)}<span>${cls === 'dtab' && TABS[t].short ? TABS[t].short : TABS[t].label}</span>${badge}</a>`;
  }).join('');
}
function renderChrome(current) {
  $('#top').hidden = false;
  $('#nav').innerHTML = navHtml(current, 'tab');
  const dock = $('#dock');
  dock.hidden = false;
  dock.innerHTML = navHtml(current, 'dtab');
  dock.style.setProperty('--n', tabs().length);
  renderChain();
}
function chainHealth() {
  const c = state.chain;
  if (!c) return { cls: 'idle', text: 'Проверяем сеть…' };
  if (c.provider === 'mock') return { cls: 'bad', text: 'Нет проверки сети' };
  if (c.lastError) return { cls: 'bad', text: 'Нет синхронизации' };
  if (c.paymentReady === false) return { cls: 'warn', text: 'Кошелёк догоняет сеть' };
  const fresh = c.lastSyncAt && Date.now() - Date.parse(c.lastSyncAt) < 120_000;
  return fresh ? { cls: 'ok', text: c.tip ? `Блок ${c.tip.toLocaleString('ru-RU')}` : 'Синхронизировано' }
    : { cls: 'warn', text: 'Синхронизация…' };
}
function renderChain() {
  const net = state.me?.cafe.network === 'main' ? 'Mainnet' : 'Testnet';
  const h = chainHealth();
  $('#chain').innerHTML = `<a href="#/zcash" class="chain-pill ${h.cls}" title="Состояние подключения к Zcash">
    <i class="pulse"></i><b>${net}</b><span>${esc(h.text)}</span></a>`;
}
async function loadChain() {
  try { state.chain = await api('/zcash/status'); } catch { state.chain = { lastError: true }; }
  renderChain();
  if (route().tab === 'zcash') updateZcashLive();
}
async function loadRate() {
  try { state.rate = await api('/rate'); } catch { state.rate = null; }
}

function renderDevbar() {
  if (!state.me?.cafe.dev || inTg) return;
  const bar = $('#devbar');
  bar.hidden = false;
  const cur = localStorage.getItem('zb.dev') || '1002';
  bar.innerHTML = `<span>${svg('lock', 14)} Локальный вход без Telegram</span>
    ${DEV_USERS.map((u) => `<button data-dev="${u.id}" class="${u.id === cur ? 'on' : ''}">${u.label}</button>`).join('')}`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-dev]');
  if (!b) return;
  localStorage.setItem('zb.dev', b.dataset.dev);
  sessionStorage.removeItem('zb.bill');
  location.hash = '';
  location.reload();
});

// ---------- routing ----------
function route() {
  const [, tab = '', id = ''] = location.hash.split('/');
  return { tab, id: Number(id) || null };
}
function go(hash) { if (location.hash !== hash) location.hash = hash; else render(); }
window.addEventListener('hashchange', render);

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
  return `<article class="card${q ? ' in' : ''}" style="--i:${i}" data-item="${m.id}">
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
function renderMenu() {
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер';
  const name = state.me.user.first_name && state.me.user.first_name !== 'Dev' ? `, ${esc(state.me.user.first_name)}` : '';
  view(`<div class="pos">
    <section class="pos-main">
      <header class="menu-head">
        <div><p class="eyebrow">${hello}${name}</p><h1 class="display">Меню <i class="italic">дня</i></h1></div>
        <label class="search">${svg('search', 18)}<input id="q" type="search" placeholder="Найти напиток" value="${esc(state.query)}" autocomplete="off" /></label>
      </header>
      <div class="chips" role="tablist" aria-label="Категории">${CATS.map(([k, l, ic]) =>
        `<button role="tab" class="chip${state.cat === k ? ' on' : ''}" data-cat="${esc(k)}" aria-selected="${state.cat === k}">${svg(ic, 17)}${l}</button>`).join('')}</div>
      <div class="grid" id="grid"></div>
    </section>
    <aside class="pos-cart" id="cart" aria-label="Заказ"></aside>
  </div>`, 'menu');
  drawGrid();
  refreshCart();
}
function drawGrid() {
  const list = filtered();
  $('#grid').innerHTML = list.length ? list.map(cardHtml).join('')
    : `<div class="empty small"><p>Ничего не нашли по запросу «${esc(state.query)}»</p></div>`;
}
function cartLines() {
  return [...state.cart].map(([id, q]) => {
    const m = state.menu.find((x) => x.id === id);
    if (!m) return '';
    return `<li class="line"><span class="line-ph studio">${photo(m, 'ph')}</span>
      <div class="line-body"><b>${esc(m.name)}</b><small class="num">${money(m.price_fiat)} × ${q}</small></div>
      <div class="stepper sm"><button data-dec="${id}" aria-label="Убрать ${esc(m.name)}">${svg('minus', 16)}</button><b class="num">${q}</b><button data-inc="${id}" aria-label="Добавить ${esc(m.name)}">${svg('plus', 16)}</button></div></li>`;
  }).join('');
}
function cartPanel() {
  const n = cartCount(), sum = cartSum();
  if (!n) return `<div class="cart-empty"><div class="coin-float"><img src="/assets/3d/zec_coin.webp" alt="" width="120" height="120" /></div>
    <h2>Новый заказ</h2><p>Добавьте напитки и десерты: сумма в ${unit()} рассчитается по живому курсу при выставлении счёта.</p></div>`;
  const rateOk = state.rate?.fresh;
  return `<header class="cart-head"><h2>Заказ</h2><button class="ghost sm" data-clear>${svg('trash', 16)} Очистить</button></header>
    <ul class="lines">${cartLines()}</ul>
    <div class="cart-total">
      <div><span>Итого</span><b class="num">${money(sum)}</b></div>
      <div class="muted"><span>К оплате в Zcash</span><span class="num">${rateOk ? zecHint(sum) : 'курс недоступен'}</span></div>
      <p class="fine">${svg('shield', 14)} Счёт придёт на новый shielded-адрес Orchard. Статус обновит только сеть Zcash.</p>
    </div>
    <button class="btn primary block" data-checkout ${rateOk ? '' : 'disabled'}>${svg('qr', 20)} Выставить счёт · ${money(sum)}</button>`;
}
function refreshCart() {
  const aside = $('#cart');
  if (aside) aside.innerHTML = cartPanel();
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
  if (sheetCart) sheetCart.innerHTML = cartPanel();
  renderCartbar(route().tab || 'menu');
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
function flyToCart(fromEl) {
  if (reduced.matches || !fromEl) return;
  const target = matchMedia('(min-width: 1100px)').matches ? $('#cart') : $('#cartbar .cartbar');
  if (!target) return;
  const a = fromEl.getBoundingClientRect(), b = target.getBoundingClientRect();
  const ghost = fromEl.cloneNode(true);
  ghost.className = 'fly';
  Object.assign(ghost.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' });
  document.body.append(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + 30 - (a.top + a.height / 2);
  ghost.animate([
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${dx * .5}px, ${dy * .5 - 80}px) scale(.55)`, opacity: .95, offset: .55 },
    { transform: `translate(${dx}px, ${dy}px) scale(.18)`, opacity: 0 },
  ], { duration: 700, easing: 'cubic-bezier(.5,0,.2,1)' }).finished.then(() => ghost.remove());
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
  let qty = Math.max(1, state.cart.get(id) || 1);
  const already = state.cart.get(id) || 0;
  const cat = CATS.find(([k]) => k === m.category)?.[1] || m.category;
  openSheet(`<div class="pd studio">
    <button class="icon-btn pd-close" data-close aria-label="Закрыть">${svg('close', 20)}</button>
    <header class="pd-head"><p class="eyebrow">${esc(cat)}</p><h2 class="display">${esc(m.name)}</h2></header>
    <div class="pd-stage">${photo(m, 'pd-ph')}<span class="pd-shadow"></span></div>
    <div class="pd-meta"><div><small>Цена</small><b class="num">${money(m.price_fiat)}</b></div><div><small>В Zcash</small><b class="num">${zecHint(m.price_fiat).replace('≈ ', '') || '—'}</b></div><div><small>Сеть</small><b>${state.me.cafe.network === 'main' ? 'Mainnet' : 'Testnet'}</b></div></div>
    <footer class="pd-bar">
      <div class="stepper lg"><button data-pq="-1" aria-label="Меньше">${svg('minus', 20)}</button><b class="num" id="pq">${qty}</b><button data-pq="1" aria-label="Больше">${svg('plus', 20)}</button></div>
      <button class="btn primary grow" data-padd>${svg('plus', 20)} <span id="pt">${already ? 'Обновить' : 'Добавить'} · ${money(m.price_fiat * qty)}</span></button>
    </footer></div>`, 'product');
  const s = $('#sheet');
  s.onclick = (e) => {
    const d = e.target.closest('[data-pq]');
    if (d) {
      qty = Math.max(1, Math.min(99, qty + Number(d.dataset.pq)));
      $('#pq').textContent = qty;
      $('#pt').textContent = `${already ? 'Обновить' : 'Добавить'} · ${money(m.price_fiat * qty)}`;
      haptic('soft');
    }
    if (e.target.closest('[data-padd]')) {
      const img = $('.pd-ph', s);
      flyToCart(img);
      state.cart.set(id, qty);
      saveCart();
      haptic('ok');
      closeSheet();
      refreshCart();
      announce(`${m.name} × ${qty} в заказе`);
    }
  };
}

// ---------- bill (payment) ----------
const PHASE = {
  awaiting: { cls: 'idle', title: 'Ожидаем перевод', note: 'Покажите QR гостю. Статус изменится, когда транзакция появится в сети.' },
  underpaid: { cls: 'warn', title: 'Получено частично', note: 'Сумма меньше счёта. QR уже обновлён на остаток.' },
  confirming: { cls: 'info', title: 'Транзакция найдена', note: 'Платёж в мемпуле или ждёт блока. Это ещё не оплата: не отдавайте заказ и не просите платить повторно.' },
  paid: { cls: 'ok', title: 'Оплачено в сети Zcash', note: 'Нота расшифрована ключом просмотра и набрала нужные подтверждения.' },
  paid_late: { cls: 'ok', title: 'Оплачено после срока', note: 'Платёж подтверждён в сети, но пришёл после истечения счёта. Помечен для бухгалтера.' },
  expired: { cls: 'mute', title: 'Срок счёта истёк', note: 'Перевод не поступил. Выставьте новый счёт.' },
  expired_partial: { cls: 'warn', title: 'Истёк с частичной оплатой', note: 'Часть суммы пришла. Бухгалтер видит заказ в разделе «Внимание».' },
  cancelled: { cls: 'mute', title: 'Счёт отменён', note: 'Если гость всё же переведёт, платёж попадёт в сверку.' },
  cancelled_paid: { cls: 'warn', title: 'Отменён, но платёж есть', note: 'Нужен возврат вручную: отправитель shielded-платежа не виден.' },
};
const minConfOf = (o) => (o.payments?.length ? Math.min(...o.payments.map((p) => p.confirmations || 0)) : 0);
const sig = (o) => [o.status, o.phase, o.seen_zat, o.remaining_zat, ...(o.payments || []).map((p) => `${p.txid}:${p.confirmations}`)].join('|');

function stepsHtml(o) {
  const seen = (o.payments || []).length > 0;
  const conf = minConfOf(o), need = o.min_conf || 1;
  const paid = o.status === 'paid';
  const steps = [
    ['Счёт выставлен', time(o.created_at), true],
    ['Транзакция в сети', seen ? 'найдена' : 'ожидаем', seen],
    [`Подтверждения`, `${Math.min(conf, need)} из ${need}`, seen && conf >= need],
    ['Оплачено', paid ? time(o.paid_at) : '—', paid],
  ];
  const at = paid ? 4 : seen && conf >= need ? 3 : seen ? 2 : 1;
  return `<ol class="steps" style="--at:${at}">${steps.map(([t, s, done], i) =>
    `<li class="${done ? 'done' : i === at ? 'now' : ''}"><i>${done ? svg('check', 14) : i + 1}</i><b>${t}</b><small class="num">${esc(s)}</small></li>`).join('')}</ol>`;
}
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
  const ph0 = PHASE[o.phase] || PHASE.awaiting;
  const open = o.status === 'pending';
  const payable = open && o.phase !== 'confirming' && Date.parse(o.expires_at) > Date.now()
    && o.payment_ready !== false && typeof o.payment_uri === 'string' && o.payment_uri.startsWith('zcash:') && Boolean(o.qr);
  const syncing = open && o.phase !== 'confirming' && !payable && Date.parse(o.expires_at) > Date.now();
  const ph = syncing ? { ...ph0, cls: 'warn', title: 'Касса сверяется с сетью' } : ph0;
  const net = state.me.cafe.network === 'main' ? 'Zcash Mainnet' : 'Zcash Testnet';
  const cd = countdown(o);
  const done = o.status === 'paid';
  const left = o.phase === 'underpaid' ? o.remaining_zec : o.amount_zec;
  const qr = payable ? `<div class="qr-card${o.phase === 'underpaid' ? ' warn' : ''}">
      <div class="qr-frame"><img src="${o.qr}" alt="QR-код ZIP-321: ${zecLabel(left)} ${unit()} на адрес кассы" width="280" height="280" /><span class="scan"></span><span class="qr-logo"><img src="/assets/logo.png" alt="" /></span></div>
      <div class="qr-meta"><span>${svg('shield', 14)} ZIP-321 · Orchard</span><span class="num" data-cd>${cd.text}</span></div>
    </div>` : done
    ? `<div class="paid-mark"><span class="ring"></span><span class="ring r2"></span><img src="/assets/3d/zec_coin.webp" alt="" width="180" height="180" /><i>${svg('check', 34)}</i></div>`
    : o.phase === 'confirming'
      ? `<div class="wait-mark"><svg viewBox="0 0 120 120" class="orbit" aria-hidden="true"><circle cx="60" cy="60" r="52"/><circle cx="60" cy="60" r="52" class="arc"/></svg><img src="/assets/3d/zec_coin.webp" alt="" width="120" height="120" /></div>`
      : syncing
        ? `<div class="wait-mark sync"><svg viewBox="0 0 120 120" class="orbit" aria-hidden="true"><circle cx="60" cy="60" r="52"/><circle cx="60" cy="60" r="52" class="arc"/></svg>${svg('node', 44)}</div>`
        : `<div class="wait-mark mute">${svg(o.status === 'cancelled' ? 'close' : 'clock', 48)}</div>`;

  return `<div class="bill ${ph.cls}" data-sig="${esc(sig(o))}">
    <section class="bill-main studio">
      <header class="bill-head">
        <div><p class="eyebrow">Счёт <span class="mono">${esc(o.code)}</span> · ${time(o.created_at)}</p>
        <h1 class="status-t"><i class="dot"></i>${ph.title}</h1></div>
        <span class="pill net">${net}</span>
      </header>
      <div class="bill-grid">
        <div class="bill-visual">${qr}</div>
        <div class="bill-amount">
          <p class="eyebrow">${o.phase === 'underpaid' ? 'Осталось оплатить' : done ? 'Получено' : o.phase === 'confirming' ? 'Отправлено гостем · ждёт подтверждения' : 'К оплате'}</p>
          <div class="amount num">${zecLabel(done ? (o.seen_zec || o.amount_zec) : left)}<small>${unit()}</small></div>
          <p class="fiat num">${money(o.phase === 'underpaid' ? o.remaining_fiat : o.total_fiat)} <span>· курс ${money(o.rate)} за 1 ${unit()}</span></p>
          ${o.phase === 'underpaid' ? `<div class="split"><div><small>Счёт</small><b class="num">${zecLabel(o.amount_zec)}</b></div><div><small>Получено</small><b class="num">${zecLabel(o.seen_zec)}</b></div><div><small>Остаток</small><b class="num">${zecLabel(o.remaining_zec)}</b></div></div>` : ''}
          <p class="ph-note">${syncing ? 'Кошелёк кассы догоняет сеть. QR появится, как только сверка дойдёт до последнего блока. Пока не отправляйте платёж.' : ph.note}</p>
          ${payable ? `<div class="pay-actions">
            <a class="btn primary" href="${esc(o.payment_uri)}" data-wallet>${svg('wallet', 19)} Открыть в кошельке</a>
            <button class="btn" data-copy="${esc(o.address)}" data-label="Адрес скопирован">${svg('copy', 18)} Адрес</button>
            <button class="btn" data-copy="${esc(left)}" data-label="Сумма скопирована">${svg('copy', 18)} Сумма</button>
          </div>` : ''}
          ${payable ? `<div class="timer" style="--f:${cd.frac.toFixed(3)}"><i></i><span>Счёт действует ещё <b class="num" data-cd>${cd.text}</b></span></div>` : ''}
        </div>
      </div>
      ${stepsHtml(o)}
    </section>
    <div class="bill-side">
      <section class="panel receipt"><h3 class="panel-t">${svg('receipt', 18)} Состав заказа</h3>${itemsHtml(o)}
        <div class="rc-total"><span>Итого</span><b class="num">${money(o.total_fiat)}</b></div></section>
      <section class="panel"><h3 class="panel-t">${svg('zec', 18)} Платёжные данные</h3>
        ${o.address ? `<div class="kv"><span>Адрес</span><button class="mono link" data-copy="${esc(o.address)}" data-label="Адрес скопирован">${esc(short(o.address, 14, 10))}</button></div>` : ''}
        <div class="kv"><span>Memo</span><b class="mono">${esc(o.memo)}</b></div>
        <div class="kv"><span>Сумма</span><b class="num">${zecLabel(o.amount_zec)} ${unit()}</b></div>
        <div class="kv"><span>Подтверждений</span><b class="num">${o.min_conf}</b></div>
        <div class="kv"><span>Действует до</span><b class="num">${time(o.expires_at)}</b></div>
        ${o.payment_uri ? `<details class="uri"><summary>Ссылка ZIP-321</summary><code class="mono">${esc(o.payment_uri)}</code><button class="ghost sm" data-copy="${esc(o.payment_uri)}" data-label="Ссылка скопирована">${svg('copy', 15)} Копировать</button></details>` : ''}
      </section>
      ${notesHtml(o)}
      ${canAct ? `<div class="bill-actions">
        ${open ? `<button class="btn" data-guest="${o.id}">${svg('monitor', 18)} На экран гостя</button>` : ''}
        ${open && o.phase !== 'confirming' ? `<button class="btn danger" data-cancel="${o.id}">${svg('close', 18)} Отменить счёт</button>` : ''}
        ${!open ? `<a class="btn primary" href="#/menu">${svg('plus', 18)} Новый заказ</a>` : ''}
      </div>` : ''}
    </div>
  </div>`;
}

async function renderBill(id) {
  const canAct = ['owner', 'barista'].includes(state.role);
  id = id || state.billId;
  if (!id) {
    const pending = await api('/orders?status=pending&limit=20');
    view(`<section class="empty"><div class="empty-ico">${svg('qr', 30)}</div><h2>Открытого счёта нет</h2>
      <p>Соберите заказ в меню. Счёт появится здесь с QR-кодом, адресом и ходом подтверждений в сети Zcash.</p>
      <a class="btn primary" href="#/menu">${svg('cup', 18)} Перейти в меню</a></section>
      ${pending.length ? `<section class="list-wrap"><h2 class="section-t">Ожидают оплаты</h2><ul class="orders">${pending.map(orderRow).join('')}</ul></section>` : ''}`, 'bill');
    return;
  }
  const o = await api('/orders/' + id);
  state.bill = o;
  if (o.status === 'pending') { state.billId = o.id; sessionStorage.setItem('zb.bill', o.id); }
  view(billHtml(o, canAct), 'bill');
  renderChrome('bill');
  stopBillTimers();
  if (o.status === 'pending') {
    timers.bill = setInterval(() => pollBill(o.id), 2500);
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
  const wasPaid = prev?.status === 'paid';
  const scroll = window.scrollY;
  view(billHtml(o, ['owner', 'barista'].includes(state.role)), 'bill');
  window.scrollTo({ top: scroll });
  renderChrome('bill');
  const ph = PHASE[o.phase] || PHASE.awaiting;
  announce(`${o.code}: ${ph.title}`);
  if (o.status === 'paid' && !wasPaid) {
    haptic('ok');
    celebrate();
    sessionStorage.removeItem('zb.bill');
    state.billId = null;
  } else if (o.phase === 'confirming' || o.phase === 'underpaid') haptic('soft');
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
function celebrate() {
  if (reduced.matches) return;
  const host = $('.paid-mark');
  if (!host) return;
  for (let i = 0; i < 18; i++) {
    const s = document.createElement('span');
    s.className = 'spark';
    const a = (i / 18) * Math.PI * 2, r = 110 + Math.random() * 70;
    s.style.setProperty('--x', Math.cos(a) * r + 'px');
    s.style.setProperty('--y', Math.sin(a) * r + 'px');
    s.style.animationDelay = Math.random() * 120 + 'ms';
    host.append(s);
    setTimeout(() => s.remove(), 1400);
  }
}

// ---------- orders ----------
const FILTERS = [['', 'Все'], ['pending', 'Ожидают'], ['paid', 'Оплачены'], ['expired', 'Истекли'], ['cancelled', 'Отменены']];
function orderRow(o) {
  const ph = PHASE[o.phase] || PHASE.awaiting;
  const items = (o.items || []).map((i) => `${i.name}${i.qty > 1 ? ' × ' + i.qty : ''}`).join(', ');
  return `<li><a class="orow" href="#/bill/${o.id}">
    <span class="orow-ph studio">${o.items?.[0] ? photo(o.items[0], 'ph') : `<img class="ph" src="/assets/3d/${o.status === 'paid' ? 'zec_coin' : 'receipt'}.webp" alt="" loading="lazy" />`}</span>
    <span class="orow-main"><b><span class="mono">${esc(o.code)}</span> · ${time(o.created_at)}</b><small>${esc(items)}</small></span>
    <span class="orow-sum"><b class="num">${money(o.total_fiat)}</b><small class="num">${zecLabel(o.amount_zec)} ${unit()}</small></span>
    <span class="pill ${ph.cls}">${ph.title}</span></a></li>`;
}
async function renderOrders() {
  const q = state.filter ? `?status=${state.filter}&limit=100` : '?limit=100';
  const list = await api('/orders' + q);
  const shiftNote = state.role === 'barista' ? '<p class="sub">Бариста видит заказы только текущей смены.</p>' : '';
  view(`<header class="page-head"><div><p class="eyebrow">История</p><h1 class="display">Заказы</h1>${shiftNote}</div>
    <div class="chips" role="tablist">${FILTERS.map(([k, l]) => `<button role="tab" class="chip${state.filter === k ? ' on' : ''}" data-filter="${k}" aria-selected="${state.filter === k}">${l}</button>`).join('')}</div></header>
    ${list.length ? `<ul class="orders">${list.map(orderRow).join('')}</ul>`
      : `<section class="empty"><div class="empty-ico">${svg('receipt', 30)}</div><h2>Пока пусто</h2><p>Здесь появятся счета и их статус в сети Zcash.</p></section>`}`, 'orders');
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
    <div class="kpi"><small>Проверка оплат</small><b>${esc(prov)}</b><span>${c.lightwalletd ? esc(c.lightwalletd) : state.me.cafe.network === 'main' ? 'Mainnet' : 'Testnet · TAZ'}</span></div>
  </div>`;
}
function updateZcashLive() { const el = $('#zlive'); if (el) el.innerHTML = zcashLiveHtml(); }
async function renderZcash() {
  await loadChain();
  const books = ['owner', 'accountant'].includes(state.role);
  const key = { configured: state.chain?.viewingKey === true };
  const pays = books ? await api('/payments?limit=12').catch(() => []) : [];
  const r = state.rate || {};
  const flow = [
    ['qr', 'Счёт ZIP-321', 'Касса выдаёт новый адрес Orchard и кладёт код заказа в зашифрованный memo.'],
    ['wallet', 'Гость платит', 'Zashi, Zingo или любой кошелёк считывает сумму и memo из QR.'],
    ['node', 'lightwalletd', 'Касса скачивает компактные блоки. Полный узел не нужен.'],
    ['key', 'Ключ просмотра', 'Viewing key расшифровывает входящие ноты. Потратить им нельзя.'],
    ['check', 'Подтверждение', `После ${state.chain?.minConf || 1} подтверждения заказ закрывается сам.`],
  ];
  view(`<header class="page-head"><div><p class="eyebrow">Интеграция</p><h1 class="display">Zcash <i class="italic">в реальном времени</i></h1>
    <p class="sub">Касса не верит кнопкам и скриншотам. Статус «Оплачено» появляется, только когда нота расшифрована ключом просмотра и набрала подтверждения.</p></div></header>
    <section id="zlive">${zcashLiveHtml()}</section>
    <section class="panel flow-panel"><h3 class="panel-t">${svg('bolt', 18)} Путь платежа</h3>
      <ol class="flow">${flow.map(([ic, t, d], i) => `<li style="--i:${i}"><span class="flow-ico">${svg(ic, 22)}</span><b>${t}</b><p>${d}</p></li>`).join('')}</ol></section>
    <div class="two">
      <section class="panel"><h3 class="panel-t">${svg('shield', 18)} Приватность</h3>
        <ul class="ticks">
          <li class="yes">Сумма и memo скрыты в shielded-пуле Orchard</li>
          <li class="yes">Новый адрес на каждый счёт: платежи не связываются между собой</li>
          <li class="yes">Сервер хранит только ключ просмотра, ключ траты остаётся у владельца</li>
          <li class="yes">Выручка кафе не публикуется в открытом блокчейне</li>
          <li class="no">Отправителя shielded-платежа не видно: возврат только вручную</li>
        </ul></section>
      <section class="panel"><h3 class="panel-t">${svg('key', 18)} Ключ просмотра · Unified Viewing Key</h3>
        ${books ? `<div class="kv"><span>Статус</span><b>${key?.configured ? '<span class="pill ok">Настроен на сервере</span>' : '<span class="pill bad">Не задан</span>'}</b></div>
        <p class="fine">Ключ раскрывает всю историю входящих платежей, поэтому никогда не передаётся в браузер, Telegram или QR. Бухгалтер получает сверку и CSV, а не сам ключ.</p>`
        : `<p class="fine">Ключ просмотра хранится только на сервере. Бариста не видит ни ключа, ни выручки.</p>`}
        <div class="kv"><span>Курс</span><b class="num">${r.rate ? money(r.rate) + ' / ' + unit() : 'нет свежего курса'}</b></div>
        <div class="kv"><span>Источник курса</span><b>${r.mode === 'fixed' ? 'фиксированный (testnet)' : 'медиана CoinGecko · Binance · Kraken'}</b></div>
      </section>
    </div>
    ${books ? `<section class="panel"><h3 class="panel-t">${svg('node', 18)} Последние входящие ноты</h3>
      ${pays.length ? `<ul class="notes">${pays.map((p) => `<li><div class="note-top"><b class="num">${zecLabel(p.zec)} ${unit()}</b><span class="pill ${p.order_id ? 'ok' : 'warn'}">${p.code ? esc(p.code) : 'без заказа'}</span></div>
        <div class="kv"><span>txid</span><button class="mono link" data-copy="${esc(p.txid)}" data-label="txid скопирован">${esc(short(p.txid, 12, 10))}</button></div>
        <div class="kv"><span>Блок · подтверждений</span><b class="num">${p.height || 'мемпул'} · ${p.confirmations}</b></div>
        ${explorer(p.txid) ? `<a class="ext" href="${explorer(p.txid)}" target="_blank" rel="noopener noreferrer" data-ext>${svg('external', 15)} Обозреватель</a>` : ''}</li>`).join('')}</ul>`
        : '<p class="fine">Входящих нот пока нет. Первая появится здесь сразу после синхронизации.</p>'}</section>` : ''}`, 'zcash');
}

// ---------- revenue ----------
const PERIODS = [[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней']];
async function renderRevenue() {
  const rep = await api('/report?days=' + state.period);
  const s = rep.summary;
  const avg = s.orders ? s.fiat / s.orders : 0;
  const maxDay = Math.max(1, ...rep.byDay.map((d) => d.fiat));
  const maxItem = Math.max(1, ...rep.byItem.map((i) => i.fiat));
  view(`<header class="page-head"><div><p class="eyebrow">Бухгалтерия</p><h1 class="display">Выручка</h1></div>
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
  view(`<header class="page-head"><div><p class="eyebrow">Владелец</p><h1 class="display">Управление</h1>
    <p class="sub">Цены, стоп-лист, команда и экраны для гостей.</p></div></header>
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
          <div><b>QR для столика</b><p class="fine">Гость сканирует, собирает заказ и платит со своего телефона.</p>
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
    if (card && !state.cart.get(id)) flyToCart($('.ph', card));
    return setQty(id, 1);
  }
  if ((b = el('[data-dec]'))) return setQty(Number(b.dataset.dec), -1);
  if ((b = el('[data-open]'))) return openProduct(Number(b.dataset.open));
  if ((b = el('[data-cat]'))) { state.cat = b.dataset.cat; $$('[data-cat]').forEach((c) => { c.classList.toggle('on', c === b); c.setAttribute('aria-selected', c === b); }); drawGrid(); haptic('soft'); return; }
  if (el('[data-clear]')) { state.cart.clear(); saveCart(); refreshCart(); return; }
  if (el('[data-cartsheet]')) { openSheet(`<aside class="pos-cart in-sheet">${cartPanel()}</aside>`, 'cart'); return; }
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
  if (e.target.id === 'q') { state.query = e.target.value; drawGrid(); }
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
  renderDevbar();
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
