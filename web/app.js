// ZecBrew Mini App — касса кофейни. Без сборки и фреймворков.
import { iconHtml, ui3d, svg, initTelegram } from '/icons.js';
import { configureFullscreen } from '/fullscreen.js';
import { readCartDraft, writeCartDraft } from '/draft.js';
import { renderReconciliation } from './reconciliation.js';
import { snow, mountAmbientSnow, snowflakeIcon } from '/winter.js';

const cloudMode = /^app\d+\.tgcloud\.ai$/.test(location.hostname);
if (cloudMode) document.documentElement.classList.add('zb-cloud');
const tg = await initTelegram();
const inTg = Boolean(tg?.initData);
const nativeMain = inTg && !cloudMode;
const CHROME = {
  light: { header: '#f4f1ec', bg: '#f4f1ec', bottom: '#f4f1ec' },
  drink: { header: '#0b0806', bg: '#0b0806', bottom: '#0b0806' },
  invoice: { header: '#090b0d', bg: '#090b0d', bottom: '#090b0d' },
  basket: { header: '#555351', bg: '#f4f1ec', bottom: '#f4f1ec' },
};
let activeChrome = '';
function syncChrome(mode = 'light') {
  const palette = CHROME[mode] || CHROME.light;
  const key = `${palette.header}|${palette.bg}|${palette.bottom}`;
  if (activeChrome === key) return;
  activeChrome = key;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', palette.header);
  if (cloudMode) {
    document.documentElement.style.backgroundColor = palette.bg;
    document.body.style.backgroundColor = palette.bg;
  }
  if (!tg) return;
  try { if (tg.isVersionAtLeast?.('6.9')) tg.setHeaderColor?.(palette.header); } catch {}
  try { if (tg.isVersionAtLeast?.('6.1')) tg.setBackgroundColor?.(palette.bg); } catch {}
  try { if (tg.isVersionAtLeast?.('7.10')) tg.setBottomBarColor?.(palette.bottom); } catch {}
}
const activePageChrome = () => (cloudMode && state?.order ? 'invoice' : 'light');

if (tg) {
  tg.ready();
  tg.expand();
  if (cloudMode) {
    if (tg.isVersionAtLeast?.('7.7')) tg.disableVerticalSwipes?.();
    // In Telegram, the native MainButton changes the WebView height.
    // A reserved HTML dock leaves both the document and the WebView the same size.
    tg.MainButton?.hide();
  }
}
syncChrome('light');
if (cloudMode && inTg) configureFullscreen(tg);
document.documentElement.classList.toggle('no-tg', !inTg);

// ---------- утилиты ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isDemo = () => state.role === 'demo' || state.me?.cafe.sandbox || cloudMode;
const isTrial = () => isDemo() || state.me?.cafe.provider === 'mock';
const unit = () => !isTrial() && state.me?.cafe.network === 'test' ? 'TAZ' : 'ZEC';
const orderCode = (o) => cloudMode && /^DEMO-\d+$/.test(o.code)
  ? `№ ${esc(o.code.slice(5))}` : esc(o.code);
const zecLabel = (v) => esc(v).replace('.', ',');
const zecAmount = (v) => {
  const [whole, fraction = ''] = String(v).split('.');
  return `<span class="big num">${esc(whole)}${fraction ? ',' + esc(fraction.slice(0, 3)) : ''}<small>${esc(fraction.slice(3))}</small><span class="unit">${unit()}</span></span>`;
};
const plural = (n, one, few, many) => {
  if (n % 100 >= 11 && n % 100 <= 14) return many;
  const last = n % 10;
  return last === 1 ? one : last >= 2 && last <= 4 ? few : many;
};
const SYM = { kzt: '₸', usd: '$', rub: '₽', eur: '€' };
const money = (v) => `${Math.round(v).toLocaleString('ru-RU')} ${SYM[state.fiat] || state.fiat.toUpperCase()}`;
const time = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dateTime = (iso) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const short = (s, a = 10, b = 8) => (s && s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s || '');

const haptic = (type) => {
  const h = tg?.HapticFeedback;
  if (!h) return;
  if (type === 'tap') h.impactOccurred('light');
  else if (type === 'select') h.selectionChanged();
  else h.notificationOccurred(type); // success | error | warning
};

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

async function copy(text, label = 'Скопировано') {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  haptic('success');
  toast(label);
}

// Экран гостя: ссылку берём у сервера (в ней токен кафе) и открываем во втором окне / на втором дисплее.
async function openGuestScreen() {
  try {
    const d = await api('/display');
    haptic('tap');
    if (inTg && tg.openLink) tg.openLink(d.display_url);
    else window.open(d.display_url, 'zecbrew-guest', 'popup,width=1280,height=800');
  } catch (e) { toast(e.message); }
}
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-guest]')) openGuestScreen();
});

const DEV_USERS = [
  { id: '1002', label: 'Бариста' },
  { id: '1001', label: 'Владелец' },
  { id: '1003', label: 'Бухгалтер' },
];

async function api(path, { method = 'GET', body, raw = false } = {}) {
  if (cloudMode) {
    const { cloudApi } = await import('/cloud.js');
    return cloudApi(tg, path, { method, body });
  }
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (inTg) headers.authorization = `tma ${tg.initData}`;
  else headers['x-dev-user'] = localStorage.getItem('zb.dev') || '1002';
  const res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

// A single phone dock keeps the cart in the same place when switching tabs.
if (cloudMode && inTg) {
  const dock = document.createElement('footer');
  dock.id = 'coffeedock';
  document.body.append(dock);
  dock.append($('#tabbar'), $('#mainbtn'));
  document.body.insertAdjacentHTML('beforeend', '<dialog id="basket" aria-label="Корзина"><aside class="pos-cart"></aside></dialog>');
}

// ---------- MainButton / BackButton (нативные в Telegram, свои — в браузере) ----------
const main = {
  handler: null,
  set(text, onClick, { color, disabled = false, progress = false } = {}) {
    this.handler = onClick;
    if (cloudMode) {
      const control = $('#mainbtn');
      control.removeAttribute('aria-haspopup');
      control.removeAttribute('aria-controls');
      control.removeAttribute('aria-label');
      delete control.dataset.cartToggle;
    }
    if (nativeMain) {
      const mb = tg.MainButton;
      mb.setParams({ text, color: color || '#ffbd54', text_color: '#261b0d', is_active: !disabled && !progress, is_visible: true });
      progress ? mb.showProgress(false) : mb.hideProgress();
    } else {
      const b = $('#mainbtn');
      b.textContent = progress ? 'Создаём счёт…' : text;
      b.disabled = disabled || progress;
      b.style.background = color || '';
      b.hidden = false;
      document.body.classList.add('has-main');
    }
  },
  hide() {
    this.handler = null;
    if (nativeMain) tg.MainButton.hide();
    else $('#mainbtn').hidden = true;
    document.body.classList.remove('has-main');
  },
};
if (nativeMain) tg.MainButton.onClick(() => main.handler?.());
$('#mainbtn').addEventListener('click', () => main.handler?.());

const back = {
  handler: null,
  show(fn) {
    this.handler = fn;
    if (inTg) tg.BackButton.show();
  },
  hide() {
    this.handler = null;
    if (inTg) tg.BackButton.hide();
  },
};
if (inTg) tg.BackButton.onClick(() => back.handler?.());

// ---------- состояние ----------
const state = {
  me: null,
  role: null,
  fiat: 'kzt',
  menu: [],
  cart: new Map(),
  category: 'Все',
  tab: null,
  order: null, // открытый счёт
  ordersFilter: '',
  reportDays: 1,
  search: '',
  submitting: false,
  cartError: null,
  tabScroll: {},
  restoreScroll: 0,
};
let pollTimer = null;
let tickTimer = null;

const TABS = {
  pos: { icon: 'cup', label: 'Касса', roles: ['owner', 'barista', 'demo'] },
  orders: { icon: 'receipt', label: 'Заказы', roles: ['owner', 'barista', 'accountant', 'demo'] },
  report: { icon: 'chart', label: 'Выручка', roles: ['owner', 'accountant'] },
  settings: { icon: 'settings', label: 'Настройки', roles: ['owner'] },
};
const tabsForRole = () => Object.keys(TABS).filter((t) => TABS[t].roles.includes(state.role));

function stopTimers() {
  clearInterval(pollTimer);
  clearInterval(tickTimer);
  pollTimer = tickTimer = null;
}

function renderTabbar() {
  const bar = $('#tabbar');
  const tabs = tabsForRole();
  const visible = tabs.length > 1 && !state.order;
  $('#workspace').hidden = !state.role || Boolean(state.order);
  $('#brand').innerHTML = cloudMode
    ? '<img class="wordmark" src="/assets/brand.svg" width="490" height="100" alt="ZecBrew" />'
    : '<span class="brand-mark-wrap"><img class="wordmark" src="/assets/brand.svg" width="490" height="100" alt="ZecBrew" /></span>';
  $('#quick').innerHTML = `
    ${['owner', 'barista'].includes(state.role) ? `<button class="chip guest" data-guest aria-label="Открыть экран гостя">${svg('monitor', 18)}<span class="lbl">Экран гостя</span></button>` : ''}
    ${cloudMode
      ? '<span class="menu-chain"><img src="/assets/3d/zec_coin.webp" width="22" height="22" alt="" />Zcash <span>· ZEC</span></span>'
      : `<span class="chip net"><img src="/assets/3d/zec_coin.webp" width="22" height="22" alt="" />${unit() === 'TAZ' ? 'Zcash · TAZ' : 'Zcash · ZEC'}</span>`}`;
  bar.hidden = !visible;
  $('#coffeedock')?.classList.toggle('has-nav', visible);
  document.body.classList.toggle('no-tabs', !visible);
  if (!visible) return;
  if (cloudMode) {
    // Keep both actual tabs mounted. Only the active one expands its title.
    const keys = tabs.join(',');
    if (bar.dataset.items !== keys) {
      bar.dataset.items = keys;
      bar.innerHTML = tabs.map((t) => {
        const label = t === 'pos' ? 'Меню' : TABS[t].label;
        return `<button data-tab="${t}" aria-label="${label}" title="${label}">${svg(TABS[t].icon)}
          <span class="tab-title">${label}</span></button>`;
      }).join('');
    }
    bar.dataset.active = state.tab;
    for (const button of bar.querySelectorAll('button[data-tab]')) {
      const current = button.dataset.tab === state.tab;
      button.setAttribute('aria-current', current ? 'page' : 'false');
      button.classList.toggle('on', current);
    }
    return;
  }
  bar.innerHTML = tabs
    .map((t) => `<button data-tab="${t}" aria-current="${t === state.tab ? 'page' : 'false'}" class="${t === state.tab ? 'on' : ''}">${svg(TABS[t].icon)}${TABS[t].label}</button>`)
    .join('');
}
$('#tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b || b.dataset.tab === state.tab || state.submitting) return;
  haptic('select');
  go(b.dataset.tab);
  if (!e.detail) $(`[data-tab="${state.tab}"]`)?.focus({ preventScroll: true });
});

function renderDevbar() {
  const bar = $('#devbar');
  if (inTg || !state.me?.cafe.dev) return (bar.hidden = true);
  const cur = localStorage.getItem('zb.dev') || '1002';
  bar.hidden = false;
  bar.innerHTML = `${DEV_USERS.map((u) => `<button aria-pressed="${u.id === cur}" data-dev="${u.id}" class="${u.id === cur ? 'on' : ''}">${u.label}</button>`).join('')}`;
}
$('#devbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dev]');
  if (!b || state.submitting || b.classList.contains('on')) return;
  localStorage.setItem('zb.dev', b.dataset.dev);
  state.cart.clear();
  state.order = null;
  state.category = 'Все';
  state.rate = null;
  state.ordersFilter = state.search = '';
  boot();
});

function go(tab, { restore = true } = {}) {
  stopTimers();
  if (cloudMode && !state.order && state.tab) state.tabScroll[state.tab] = $('#app').scrollTop;
  state.restoreScroll = cloudMode && restore ? state.tabScroll[tab] || 0 : 0;
  document.body.classList.remove('on-pos', 'on-invoice');
  document.body.classList.remove('has-cart');
  state.tab = tab;
  state.order = null;
  syncChrome('light');
  back.hide();
  main.hide();
  renderTabbar();
  ({ pos: renderPos, orders: renderOrders, report: renderReport, settings: renderSettings })[tab]();
  if (cloudMode && tab === 'orders') setCloudCartButton(showCloudBasket);
}

function view(html, { keepScroll = false, restoreScroll = 0 } = {}) {
  const app = $('#app');
  const scroll = keepScroll ? app.scrollTop : restoreScroll;
  app.innerHTML = `<div class="view">${html}</div>`;
  const title = $('h1', app)?.textContent || (state.order && 'Счёт') || TABS[state.tab]?.label;
  if (title) document.title = `${title} · ZecBrew`;
  if (cloudMode) app.scrollTop = scroll;
  else window.scrollTo(0, 0);
  return app.firstElementChild;
}

function topbar(sub) {
  return `<h1 class="page-title">${esc(sub)}</h1>`;
}

// ================= Касса =================
function cartTotal() {
  let sum = 0;
  let n = 0;
  for (const m of state.menu) {
    const q = state.cart.get(m.id) || 0;
    sum += q * m.price_fiat;
    n += q;
  }
  return { sum, n };
}

function setCloudCartButton(showBasket) {
  const { n, sum } = cartTotal();
  main.set('', showBasket);
  const control = $('#mainbtn');
  control.dataset.cartToggle = n ? 'filled' : 'empty';
  control.setAttribute('aria-haspopup', 'dialog');
  if ($('#basket')) control.setAttribute('aria-controls', 'basket');
  control.setAttribute('aria-label', n
    ? `Корзина: ${n} ${plural(n, 'позиция', 'позиции', 'позиций')}, ${money(sum)}`
    : 'Корзина пуста');
  control.innerHTML = `<span class="dock-bag" aria-hidden="true">${svg('bag', 24)}${n ? `<b>${n > 99 ? '99+' : n}</b>` : ''}</span>
    <span class="dock-amount sr"><span>Корзина</span><b class="num">${n ? money(sum) : 'Пусто'}</b></span>`;
}

// ---------- Курс: предпросмотр суммы в ZEC до выставления счёта ----------
// Сервер всё равно пересчитает по своему курсу и зафиксирует его в счёте; здесь — подсказка бариста.
const zatPreview = (fiat, rate) => Math.ceil(Math.round((fiat / rate) * 1e8 * 1000) / 1000 / 1000) * 1000;
const zecStr = (zat) => (zat / 1e8).toFixed(8).replace(/\.?0+$/, '');

async function loadRate() {
  if (state.fetchingRate) return;
  state.fetchingRate = true;
  try {
    state.rate = await api('/rate');
    state.rateAt = Date.now();
  } catch { state.rate = { fresh: false }; }
  finally { state.fetchingRate = false; }
  updateRateCell();
}

function updateRateCell() {
  const el = $('#rateCell');
  if (!el) return;
  const r = state.rate;
  const { sum } = cartTotal();
  if (!r) { el.innerHTML = '<div class="body hint">Курс загружается…</div>'; return; }
  if (!r.fresh || !r.rate) {
    el.innerHTML = `<div class="body"><div class="label" style="color:var(--danger)">Курс ${unit()} недоступен</div>
      <div class="desc">Не удалось получить курс. Попробуйте ещё раз.</div></div>`;
    return;
  }
  if (cloudMode) {
    el.innerHTML = '<div class="body"><div class="label num">' +
      zecLabel(zecStr(zatPreview(sum, r.rate))) + ' ZEC</div>' +
      '<div class="desc">Курс счёта<br>1 ZEC = ' + money(r.rate) + '</div></div>';
    return;
  }
  const ago = r.ageS == null ? 'сейчас' : r.ageS < 60 ? `${r.ageS} с назад` : `${Math.round(r.ageS / 60)} мин назад`;
  el.innerHTML = `<div class="body"><div class="label">≈ ${zecLabel(zecStr(zatPreview(sum, r.rate)))} ${unit()}</div>
    <div class="desc">1 ${unit()} = ${money(r.rate)}${r.mode === 'fixed' ? ' · курс фиксирован' : ` · ${ago}`}</div></div>`;
}

const categoryIcons = { 'Кофе': 'cup', 'Не кофе': 'cold', 'Еда': 'cake' };
const categoryThumbs = { 'Все': 'cappuccino', 'Кофе': 'espresso', 'Не кофе': 'matcha', 'Еда': 'croissant' };
const cafeCategories = { 'Не кофе': 'Без кофе', 'Еда': 'Десерты' };
function cloudMenuTop(cats) {
  return `<div class="v11-hero">
      <img class="v11-hero-bg" src="/assets/hero-winter.webp" alt="" width="1344" height="756" />
      ${snow(14, 'dark')}
      <div class="v11-hero-copy">
        <strong>Кофе за ZEC</strong>
        <small>Зимнее меню · приватная оплата</small>
      </div>
    </div>
    <div class="v11-heading">
      <h1>Меню</h1>
      <div class="search v11-search" role="search">${svg('search', 18)}
        <input type="search" aria-label="Поиск по меню" placeholder="Найти напиток" value="${esc(state.search)}" autocomplete="off" enterkeyhint="search" />
        <button data-clear-search aria-label="Очистить поиск" ${state.search ? '' : 'hidden'}>${svg('close', 16)}</button>
      </div>
    </div>
    <div class="v11-categories" role="group" aria-label="Категории">
      <button class="v11-show-all" data-cat="Все" aria-label="Все позиции" aria-pressed="${state.category === 'Все'}">
        <span class="v11-cat-circle"><img src="/assets/3d/cappuccino.webp" width="44" height="44" alt="" /></span>
        <span class="v11-tile-name">Все</span>
      </button>
      <div class="v11-deck">${cats.filter(c => c !== 'Все').map(c =>
        `<button class="v11-tile" data-cat="${esc(c)}" aria-pressed="${c === state.category}">
          <span class="v11-cat-circle"><img src="/assets/3d/${categoryThumbs[c] || 'espresso'}.webp" width="44" height="44" alt="" /></span>
          <span class="v11-tile-name">${esc(cafeCategories[c] || c)}</span>
        </button>`).join('')}</div>
    </div>
    <div class="v11-catalog-head">
      <h2 class="sr" id="v11-catalog-title" aria-live="polite">Напитки и десерты</h2>
    </div>`;
}

const tasting = {
  'Эспрессо': 'Плотный двойной шот с бархатистой ореховой крема.',
  'Американо': 'Мягкий баланс эспрессо и горячей воды в матовой керамике.',
  'Капучино': 'Эспрессо под шёлковой молочной пеной с нотами корицы и цедры.',
  'Латте': 'Нежные слои взбитого молока и эспрессо в ребристом стекле.',
  'Флэт уайт': 'Двойной эспрессо и тонкий слой глянцевого микромолока.',
  'Раф': 'Сливочная текстура, ваниль и карамелизованная цедра апельсина.',
  'Матча латте': 'Церемониальный зелёный чай матча с бархатистым молоком.',
  'Какао': 'Тёплый бельгийский шоколад под шапкой ванильного крема.',
  'Круассан': 'Воздушная французская слойка с лёгкой сахарной пудрой.',
  'Чизкейк': 'Баскский сливочный чизкейк с солёной карамелью и ежевикой.',
};
const storeDraft = () => {
  if (cloudMode) writeCartDraft(state.me?.user?.id, state.cart);
};
function changeQuantity(id, delta) {
  if (!state.menu.some((m) => m.id === id)) return false;
  const prev = state.cart.get(id) || 0;
  const q = Math.min(99, Math.max(0, prev + delta));
  if (q === prev) return false;
  q ? state.cart.set(id, q) : state.cart.delete(id);
  storeDraft();
  return true;
}
function announceCart() {
  const { n, sum } = cartTotal();
  $('#updates').textContent = n ? `В заказе ${n} ${plural(n, 'позиция', 'позиции', 'позиций')}, ${money(sum)}` : 'Корзина пуста';
}

function renderPos() {
  document.body.classList.add('on-pos');
  // A manager might take an item off sale mid-order.
  const active = new Set(state.menu.map(item => item.id));
  let pruned = false;
  for (const id of state.cart.keys()) if (!active.has(id)) pruned = state.cart.delete(id) || pruned;
  if (pruned) storeDraft();
  const cats = ['Все', ...new Set(state.menu.map((m) => m.category))];
  if (!cats.includes(state.category)) state.category = 'Все';
  const el = view(`
    <div class="pos">
      <section class="pos-main ${cloudMode ? 'v11-menu' : ''}">
        ${cloudMode ? cloudMenuTop(cats) : `<div class="pos-hero">
          <img class="pos-hero-bg" src="/assets/hero-winter.webp" alt="" width="1344" height="756" />
          ${snow(14, 'dark')}
          <div class="pos-hero-copy">
            <h1>Касса</h1>
            <p>Соберите заказ — сумма в ${unit()} и QR-счёт сформируются сразу.</p>
          </div>
        </div>
        <div class="menu-head">
          <div class="chips" role="group" aria-label="Категории">${cats.map((c) => `
            <button data-cat="${esc(c)}" aria-pressed="${c === state.category}">
              <span class="cat-dot"><img src="/assets/3d/${categoryThumbs[c] || 'espresso'}.webp" width="28" height="28" alt="" /></span>
              ${esc(c)}
            </button>`).join('')}
          </div>
          <label class="search">${svg('search', 17)}<input type="search" aria-label="Поиск по меню" placeholder="Найти в меню…" value="${esc(state.search)}" autocomplete="off" enterkeyhint="search" /></label>
        </div>`}
        <div class="grid"></div>
      </section>
      ${cloudMode ? '<dialog id="drink" aria-labelledby="drink-name"></dialog>'
        : `<aside class="pos-cart" aria-label="Заказ"></aside>
        <button data-review aria-haspopup="dialog" aria-controls="basket" hidden></button>
        <dialog id="basket" aria-label="Ваш заказ"></dialog>`}
    </div>
  `, { restoreScroll: 0 });
  renderMenu();

  const basket = $('#basket', el);
  const search = $('.search input', el);
  const drink = $('#drink', el);
  const syncMenu = () => {
    $('[data-clear-search]', el)?.toggleAttribute('hidden', !state.search);
    for (const chip of el.querySelectorAll('[data-cat]')) chip.setAttribute('aria-pressed', chip.dataset.cat === state.category);
    renderMenu();
  };
  search.addEventListener('input', () => {
    state.search = search.value;
    syncMenu();
  });
  if (cloudMode) {
    const detail = wireDrinkSheet(drink, () => refreshCloudCart());
    setCloudCartButton(showCloudBasket);
    $('#app').scrollTop = state.restoreScroll;
    el.addEventListener('click', (e) => {
      if (state.submitting) return;
      const info = e.target.closest('[data-detail]');
      if (info) return detail(Number(info.dataset.detail));
      const add = e.target.closest('[data-add]');
      if (add) {
        if (changeQuantity(Number(add.dataset.add), 1)) {
          haptic('tap');
          refreshCloudCart();
        } else toast('Больше 99 штук в одном заказе нельзя.');
        return;
      }
      const cat = e.target.closest('[data-cat]');
      if (cat) {
        haptic('select');
        state.category = cat.dataset.cat;
      } else if (e.target.closest('[data-expand-search]')) state.category = 'Все';
      else if (e.target.closest('[data-clear-search],[data-reset]')) {
        state.search = search.value = '';
        search.focus({ preventScroll: true });
      } else return;
      syncMenu();
      if (cat?.closest('.v11-deck')) {
        const frame = $('#app');
        const first = $('.menu-card', el);
        if (first && first.getBoundingClientRect().bottom > frame.getBoundingClientRect().bottom + 4) {
          $('.v11-catalog-head', el).scrollIntoView({ block: 'start', behavior: 'instant' });
        }
      }
    });
    return;
  }
  basket.addEventListener('close', () => {
    if (!el.isConnected) return;
    const lostFocus = document.activeElement === document.body || basket.contains(document.activeElement);
    $('.pos', el).append($('.pos-cart', el));
    back.hide();
    if (cloudMode && lostFocus && !state.submitting) $('#mainbtn').focus({ preventScroll: true });
    else if (!cloudMode && !state.cart.size) $('.pickup', el)?.focus({ preventScroll: true });
  });
  const showBasket = () => {
    if (state.submitting || basket.open) return;
    basket.append($('.pos-cart', el));
    basket.showModal();
    back.show(() => basket.close());
  };
  renderCart(showBasket);
  el.addEventListener('click', (e) => {
    if (state.submitting) return;
    if (e.target.closest('[data-review]')) return showBasket();
    if (e.target.closest('[data-dismiss],[data-empty-menu]') || e.target === basket) return basket.close();
    if (e.target.closest('[data-reset]')) {
      search.value = state.search = '';
      renderMenu();
      search.focus();
      return;
    }
    if (e.target.closest('[data-checkout]')) return checkout();
    const t = e.target.closest('[data-add],[data-sub],[data-cat],[data-clear]');
    if (!t) return;
    haptic('tap');
    if (t.hasAttribute('data-cat')) {
      state.category = t.dataset.cat;
      search.value = state.search = '';
      for (const chip of el.querySelectorAll('[data-cat]')) {
        chip.setAttribute('aria-pressed', chip === t);
      }
      renderMenu();
      return;
    }
    if (t.hasAttribute('data-clear')) state.cart.clear();
    else {
      const id = Number(t.dataset.add || t.dataset.sub);
      const q = (state.cart.get(id) || 0) + (t.dataset.add ? 1 : -1);
      q > 0 ? state.cart.set(id, Math.min(q, 99)) : state.cart.delete(id);
    }
    // Keep the rest of the gallery, its WebGL viewports and the scroll position intact.
    for (const tile of el.querySelectorAll('[data-product]')) {
      const q = state.cart.get(Number(tile.dataset.product)) || 0;
      tile.classList.toggle('in', q > 0);
      const badge = $('.qty', tile);
      badge.hidden = !q;
      $('b', badge).textContent = q;
    }
    const qId = t.dataset.add || t.dataset.sub;
    const fromCart = t.closest('.pos-cart');
    const previousScroll = $('.cart-lines', el)?.scrollTop;
    renderCart(showBasket);
    if (previousScroll && $('.cart-lines', el)) $('.cart-lines', el).scrollTop = previousScroll;
    const { n, sum } = cartTotal();
    $('#updates').textContent = n ? `В заказе ${n} ${plural(n, 'позиция', 'позиции', 'позиций')}, ${money(sum)}` : 'Заказ очищен';
    if (!n && basket.open && !cloudMode) basket.close();
    else if (fromCart) {
      const control = $(`.pos-cart [data-${t.dataset.sub ? 'sub' : 'add'}="${qId}"]`, el);
      (control || $('.stepper button', el) || (cloudMode && basket.open ? $('[data-dismiss]', el) : $('[data-add]', el)))?.focus({ preventScroll: true });
    } else if (t.hidden) $(`[data-add="${qId}"]`, el)?.focus({ preventScroll: true });
  });
}

window.addEventListener('resize', () => {
  if (!cloudMode && window.innerWidth >= 900) $('#basket[open]')?.close();
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.repeat) return;
  if (e.target.matches('input, select, textarea, [contenteditable]') || $('#basket[open]')) return;
  if (e.key === '/' && $('.search input')) {
    e.preventDefault();
    $('.search input').focus();
  }
  if (e.key === 'Escape' && state.order && !state.submitting) back.handler?.();
});

function renderMenu() {
  const normalize = value => value.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const query = normalize(state.search);
  const matched = state.menu.filter((m) => normalize(m.name).includes(query));
  const items = matched.filter((m) => state.category === 'Все' || m.category === state.category);
  const catalog = $('#v11-catalog-title');
  if (catalog) {
    catalog.classList.toggle('sr', !query);
    catalog.textContent = query ? `Найдено: ${items.length}`
      : state.category === 'Все' ? 'Напитки и десерты' : cafeCategories[state.category] || state.category;
  }
  $('.grid').innerHTML = items.map((m) => {
    const q = state.cart.get(m.id) || 0;
    if (cloudMode) return `<article class="item menu-card ${q ? 'in' : ''}" data-product="${m.id}">
      <button class="menu-discover" data-detail="${m.id}" aria-haspopup="dialog" aria-controls="drink" aria-label="${esc(m.name)}, подробнее">
        ${iconHtml(m, esc, 'art')}
        <span class="name">${esc(m.name)}</span>
      </button>
      <div class="item-order">
        <button class="quick-add pickup" data-add="${m.id}" aria-label="Добавить ${esc(m.name)} за ${money(m.price_fiat)}">
          <span class="v11-price num">${money(m.price_fiat)}</span>
          <span class="v11-add-sign">${svg('plus', 20)}<span data-item-count ${q ? '' : 'hidden'}>${q}</span></span>
        </button>
      </div>
    </article>`;
    return `<div class="item ${q ? 'in' : ''}" data-product="${m.id}">
      <button class="pickup" data-add="${m.id}" aria-label="Добавить ${esc(m.name)}, ${money(m.price_fiat)}">
        ${iconHtml(m, esc, 'art')}
        <span class="name">${esc(m.name)}</span>
        <span class="price num">${money(m.price_fiat)}</span>
        <span class="add">${svg('plus', 20)}</span>
      </button>
      <button class="qty" data-sub="${m.id}" aria-label="Убрать ${esc(m.name)}" ${q ? '' : 'hidden'}>
        ${svg('minus', 17)}<b>${q}</b>
      </button>
    </div>`;
  }).join('') || (query
    ? `<div class="empty">Ничего не нашлось.${cloudMode && matched.length && state.category !== 'Все'
      ? '<button class="pill-w" data-expand-search>Искать во всём меню</button>'
      : '<button class="pill-w" data-reset>Очистить поиск</button>'}</div>`
    : '<div class="empty">В меню пока нет позиций</div>');
}

function wireDrinkSheet(drink, onAdd) {
  const available = () => Math.max(0, 99 - (state.cart.get(product.id) || 0));
  let product, count, origin;
  const showCount = () => {
    const max = available();
    count = max ? Math.min(max, Math.max(1, count)) : 0;
    $('[data-picked]', drink).textContent = count;
    $('[data-pick=less]', drink).disabled = count <= 1;
    $('[data-pick=more]', drink).disabled = count >= max;
    const add = $('[data-detail-submit]', drink);
    add.disabled = count === 0;
    $('span', add).textContent = count ? 'Добавить' : 'Лимит в корзине';
    $('.num', add).textContent = count ? money(product.price_fiat * count) : '';
    add.setAttribute('aria-label', count ? 'Добавить ' + count + ' шт. за ' + money(product.price_fiat * count) : 'Лимит 99 штук в корзине');
  };
  const close = () => { if (drink.open) drink.close(); };
  drink.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  drink.addEventListener('click', (event) => {
    if (event.target === drink || event.target.closest('[data-detail-close]')) return close();
    const step = event.target.closest('[data-pick]');
    if (step && !step.disabled) {
      count += step.dataset.pick === 'more' ? 1 : -1;
      showCount();
      haptic('select');
      return;
    }
    const add = event.target.closest('[data-detail-submit]');
    if (add && !add.disabled && count > 0 && changeQuantity(product.id, count)) {
      haptic('success');
      onAdd();
      close();
    }
  });
  drink.addEventListener('close', () => {
    syncChrome($('#basket[open]') ? 'basket' : activePageChrome());
    if (!drink.isConnected || $('#basket[open]')) return;
    back.hide();
    const previous = origin?.isConnected ? origin : $('[data-detail="' + product.id + '"]');
    previous?.focus({ preventScroll: true });
  });
  return (id) => {
    if (drink.open) return;
    product = state.menu.find((m) => m.id === id);
    if (!product) return;
    const q = state.cart.get(id) || 0;
    origin = $('[data-detail="' + id + '"]');
    count = q < 99 ? 1 : 0;
    const category = cafeCategories[product.category] || product.category || 'Меню';
    const description = Object.hasOwn(tasting, product.name) ? tasting[product.name] : '';
    drink.classList.add('product-v11');
    drink.innerHTML =
      '<div class="drink-sheet">' +
        '<header class="drink-bar">' +
          '<div class="drink-meta"><span>' + esc(category) + '</span>' +
            (q ? '<span class="drink-in-cart">' + q + ' шт. в корзине</span>' : '') + '</div>' +
          '<button class="drink-close" data-detail-close aria-label="Закрыть карточку" autofocus>' + svg('close', 21) + '</button></header>' +
        '<div class="drink-main">' +
          '<div class="drink-image">' + iconHtml(product, esc, 'drink-render') + '</div>' +
          '<section class="drink-info">' +
            '<h2 id="drink-name">' + esc(product.name) + '</h2>' +
            (description ? '<p>' + esc(description) + '</p>' : '') +
          '</section></div>' +
        '<footer class="drink-actions">' +
          '<div class="stepper" role="group" aria-label="Количество, за штуку ' + money(product.price_fiat) + '">' +
            '<button type="button" data-pick="less" aria-label="Уменьшить количество">' + svg('minus', 18) + '</button>' +
            '<output data-picked aria-live="polite"></output>' +
            '<button type="button" data-pick="more" aria-label="Увеличить количество">' + svg('plus', 18) + '</button></div>' +
          '<button type="button" class="cta" data-detail-submit><span>Добавить</span><b class="num"></b></button>' +
        '</footer></div>';
    showCount();
    drink.showModal();
    syncChrome('drink');
    $('.drink-main', drink).scrollTop = 0;
    $('[data-detail-close]', drink)?.focus({ preventScroll: true });
    back.show(close);
  };
}

function refreshCloudCart() {
  for (const tile of document.querySelectorAll('.menu-card[data-product]')) {
    const q = state.cart.get(Number(tile.dataset.product)) || 0;
    tile.classList.toggle('in', q > 0);
    const count = $('[data-item-count]', tile);
    count.hidden = !q;
    count.textContent = q;
  }
  if ($('#basket[open]')) drawCloudBasket();
  setCloudCartButton(showCloudBasket);
  announceCart();
}

function drawCloudBasket() {
  const lines = $('#basket .cart-lines');
  const top = lines?.scrollTop;
  const { sum, n } = cartTotal();
  $('#basket .pos-cart').innerHTML = cartContents(n, sum);
  if (top && $('#basket .cart-lines')) $('#basket .cart-lines').scrollTop = top;
  updateRateCell();
  if (n && (!state.rate || Date.now() - state.rateAt > 30_000)) loadRate();
}

function showCloudBasket() {
  const basket = $('#basket');
  if (basket.open || state.submitting) return;
  drawCloudBasket();
  basket.showModal();
  syncChrome('basket');
  back.show(() => basket.close());
}

if (cloudMode && inTg) {
  const basket = $('#basket');
  basket.addEventListener('close', () => {
    syncChrome($('#drink[open]') ? 'drink' : activePageChrome());
    if (state.order || $('#drink[open]')) return;
    back.hide();
    if (document.activeElement === document.body && !state.submitting) $('#mainbtn').focus({ preventScroll: true });
  });
  basket.addEventListener('click', (e) => {
    if (state.submitting) return;
    if (e.target.closest('[data-empty-menu]')) {
      basket.close();
      if (state.tab !== 'pos') go('pos');
      return;
    }
    if (e.target === basket || e.target.closest('[data-dismiss]')) return basket.close();
    if (e.target.closest('[data-check-orders]')) {
      basket.close();
      state.ordersFilter = '';
      go('orders');
      return;
    }
    if (e.target.closest('[data-checkout]')) return checkout();
    const control = e.target.closest('[data-add],[data-sub],[data-clear]');
    if (!control) return;
    const key = control.hasAttribute('data-add') ? 'add' : 'sub';
    const id = Number(control.dataset[key]);
    if (control.hasAttribute('data-clear')) {
      state.cart.clear();
      storeDraft();
    } else if (!changeQuantity(id, key === 'add' ? 1 : -1)) return;
    if (state.cartError?.code !== 'RESULT_UNKNOWN') state.cartError = null;
    haptic('tap');
    refreshCloudCart();
    ($(`[data-${key}="${id}"]`, basket) || $('.stepper button', basket)
      || $('[data-dismiss]', basket))?.focus({ preventScroll: true });
  });
}

function renderCart(showBasket) {
  const { sum, n } = cartTotal();
  $('.pos').classList.toggle('has-cart', n > 0);
  document.body.classList.toggle('has-cart', n > 0);
  const review = $('[data-review]');
  review.hidden = !n;
  review.setAttribute('aria-label', `Посмотреть заказ: ${n} ${plural(n, 'позиция', 'позиции', 'позиций')}, ${money(sum)}`);
  review.innerHTML = `${svg('bag', 21)}<span>Заказ</span><b>${n}</b>`;
  $('.pos-cart').innerHTML = cartContents(n, sum);
  updateRateCell();
  if (n && (!state.rate || Date.now() - state.rateAt > 30_000)) loadRate();
  if (n) main.set(`${inTg ? 'Выставить счёт' : 'Счёт'} · ${money(sum)}`, checkout);
  else main.hide();
}

function orderThumb(item) {
  const art = iconHtml(item, esc, 'mini').replace('decoding="async"', 'loading="eager" decoding="sync" width="56" height="56"');
  return '<span class="v11-thumb">' + art + '</span>';
}

function cloudCartContents(n, sum) {
  const items = state.menu.filter((m) => state.cart.get(m.id));
  const count = n + ' ' + plural(n, 'позиция', 'позиции', 'позиций');
  const header = `<div class="cart-top v11-cart-head">
    <div><h2>Корзина</h2>${n ? `<p>${count}</p>` : ''}</div>
    ${n ? `<button data-clear aria-label="Очистить заказ">${svg('trash', 17)} <span>Очистить</span></button>` : ''}
    <button data-dismiss aria-label="Закрыть корзину">${svg('close', 21)}</button>
  </div>`;
  if (!n) return header + `<div class="cart-empty coffee-basket-empty">
    <span aria-hidden="true">${svg('bag', 28)}</span>
    <b>Корзина пока пуста</b><p>Добавь напиток или десерт из меню.</p>
    <button class="pill-w" data-empty-menu>К меню</button>
  </div>`;
  return header + `<ul class="cart-lines v11-cart-lines" aria-label="Состав корзины">
    ${items.map((m) => {
      const qty = state.cart.get(m.id);
      return `<li class="cell icon v11-order-line">
        ${orderThumb(m)}
        <div class="body"><div class="label">${esc(m.name)}</div><div class="desc">${money(m.price_fiat * qty)}</div></div>
        <span class="stepper" role="group" aria-label="Количество: ${esc(m.name)}">
          <button data-sub="${m.id}" aria-label="Убрать ${esc(m.name)}">${svg('minus', 16)}</button><span class="num">${qty}</span>
          <button data-add="${m.id}" aria-label="Добавить ${esc(m.name)}" ${qty >= 99 ? 'disabled' : ''}>${svg('plus', 16)}</button>
        </span>
      </li>`;
    }).join('')}
  </ul>
  <div class="v11-cart-summary">
    <div class="cart-total"><span>Итого в тенге</span><b class="num">${money(sum)}</b></div>
    <div class="zec-cart-row"><img src="/assets/3d/zec_coin.webp" width="46" height="46" loading="eager" decoding="sync" alt=""><div class="cell" id="rateCell" aria-live="polite"></div></div>
    ${state.cartError ? `<p class="cart-error" role="alert">${esc(state.cartError.message)}</p>` : ''}
    ${state.cartError?.code === 'RESULT_UNKNOWN'
      ? `<button class="cta checkout-wide" data-check-orders>Проверить заказы ${svg('arrow', 18)}</button>`
      : `<button class="cta checkout-wide" data-checkout>Создать счёт в ZEC ${svg('arrow', 18)}</button>`}
    <p class="v11-nocharge">${svg('shield', 14)} Приватный счёт Zcash</p>
  </div>`;
}

function cartContents(n, sum) {
  if (cloudMode) return cloudCartContents(n, sum);
  const inCart = state.menu.filter((m) => state.cart.get(m.id));
  return `
    <div class="cart-top">
      <h2>Заказ${n ? ` <span>${n}</span>` : ''}</h2>
      ${n ? `<button data-clear aria-label="Очистить заказ">${svg('trash', 17)} <span>Очистить</span></button>` : svg('receipt', 23)}
      <button data-dismiss aria-label="Вернуться к меню">${svg('close', 23)}</button>
    </div>
    ${n ? `
      <div class="cart-lines">
        ${inCart.map((m) => `<div class="cell icon">
          <span class="ico">${iconHtml(m, esc, 'mini')}</span>
          <div class="body"><div class="label">${esc(m.name)}</div><div class="desc">${money(m.price_fiat * state.cart.get(m.id))}</div></div>
          <span class="stepper"><button data-sub="${m.id}" aria-label="Убрать ${esc(m.name)}">${svg('minus', 18)}</button><span>${state.cart.get(m.id)}</span><button data-add="${m.id}" aria-label="Добавить ${esc(m.name)}">${svg('plus', 18)}</button></span>
        </div>`).join('')}
      </div>
      <div class="cart-total"><span>Итого</span><b class="num">${money(sum)}</b></div>
      <div class="cell" id="rateCell"></div>
      <button class="cta checkout-wide" data-checkout>Выставить счёт</button>`
    : `<div class="cart-empty">
         <div class="receipt-art">${ui3d('zec_coin', 'coin')}</div>
         <b>Новый заказ</b><p>Нажмите на напиток или десерт, чтобы добавить его в заказ.</p>
       </div>`}
  `;
}

async function checkout() {
  if (state.submitting || !state.cart.size || (cloudMode && state.cartError?.code === 'RESULT_UNKNOWN')) return;
  state.submitting = true;
  state.cartError = null;
  const items = [...state.cart].map(([id, qty]) => ({ id, qty }));
  const { sum } = cartTotal();
  const submit = $('[data-checkout]');
  if (submit) {
    submit.disabled = true;
    submit.textContent = 'Создаём счёт…';
  }
  if (!cloudMode) $('#basket[open]')?.close();
  if ($('.pos')) $('.pos').inert = true;
  main.set(`Выставить счёт · ${money(sum)}`, null, { progress: true });
  try {
    const order = await api('/orders', { method: 'POST', body: { items } });
    state.cart.clear();
    storeDraft();
    if (cloudMode) $('#basket[open]')?.close();
    haptic('success');
    openInvoice(order);
  } catch (e) {
    haptic('error');
    toast(e.message);
    if (cloudMode) {
      state.cartError = e;
      if ($('.pos')) $('.pos').inert = false;
      refreshCloudCart();
      $('[data-check-orders],[data-checkout]', $('#basket'))?.focus({ preventScroll: true });
    } else renderPos();
  } finally { state.submitting = false; }
}

// ================= Счёт =================
function openInvoice(order) {
  stopTimers();
  if (cloudMode) state.tabScroll[state.tab] = $('#app').scrollTop;
  state.order = order;
  document.body.classList.remove('on-pos', 'has-cart');
  renderTabbar();
  const returnTab = state.tab;
  back.show(() => go(returnTab));
  renderInvoice();
  // Показать счёт на экране гостя (если он подключён). Ошибку не показываем: экрана может и не быть.
  if (['owner', 'barista'].includes(state.role) && order.status === 'pending' && order.source !== 'self') {
    api('/display/show', { method: 'POST', body: { order_id: order.id } }).catch(() => {});
  }
  if (order.status === 'pending') {
    pollTimer = setInterval(pollOrder, 2000);
    tickTimer = setInterval(updateCountdown, 1000);
  }
}

// Отпечаток состояния: перерисовываем, только когда что-то поменялось.
// Подтверждения выше порога на экране не важны — иначе каждый новый блок перерисовывал бы счёт.
const sig = (o) => [o.status, o.phase, o.seen_zat, o.payment_ready, Boolean(o.qr), o.payment_uri,
  ...(o.payments || []).map((p) => Math.min(p.confirmations, o.min_conf))].join('|');
const minConfOf = (o) => (o.payments?.length ? Math.min(...o.payments.map((p) => p.confirmations)) : 0);

const PHASE = {
  awaiting: { pill: 'pending', ico: svg('clock', 20), text: 'Ожидаем оплату' },
  underpaid: { pill: 'warn', ico: svg('alert', 20), text: 'Недоплата' },
  confirming: { pill: 'confirming', ico: svg('refresh', 20), text: 'Платёж в сети' },
  paid: { pill: 'paid', ico: svg('check', 20), text: 'Оплачен' },
  paid_late: { pill: 'paid', ico: svg('check', 20), text: 'Оплачен после срока' },
  expired: { pill: 'expired', ico: svg('clock', 20), text: 'Счёт истёк' },
  expired_partial: { pill: 'warn', ico: svg('wallet', 20), text: 'Истёк с недоплатой' },
  cancelled: { pill: 'cancelled', ico: svg('close', 20), text: 'Заказ отменён' },
  cancelled_paid: { pill: 'warn', ico: svg('wallet', 20), text: 'Отменён, деньги пришли' },
};

async function pollOrder() {
  const current = state.order;
  if (!current) return stopTimers();
  if (state.submitting) return;
  try {
    const fresh = await api(`/orders/${current.id}`);
    if (state.order !== current || state.submitting) return;
    if (sig(fresh) !== sig(state.order)) {
      const was = state.order.phase;
      state.order = fresh;
      if (fresh.status !== 'pending') stopTimers();
      if (fresh.status === 'paid') { haptic('success'); }
      else if (fresh.phase !== was) haptic('warning');
      renderInvoice({keepScroll: true});
    }
  } catch {
    if (state.order === current && !state.submitting && !isTrial() && current.qr) {
      // Keep the order visible, but never offer a stale payment instruction.
      state.order = { ...current, payment_ready: false, qr: null, payment_uri: null };
      renderInvoice({ keepScroll: true });
    }
  }
}

function countdownText() {
  const left = Math.max(0, new Date(state.order.expires_at) - Date.now());
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  const o = state.order;
  if (o.phase === 'confirming' && isTrial()) return 'Ожидаем подтверждение';
  if (o.phase === 'confirming') return `Платёж в сети · подтверждений ${minConfOf(o)} из ${o.min_conf}`;
  if (cloudMode) return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  const head = o.phase === 'underpaid' ? 'Ждём доплату' : 'Ожидаем оплату';
  return `${head} · ${m}:${String(s).padStart(2, '0')}`;
}
function updateCountdown() {
  const el = $('#countdown');
  if (!el || state.order?.status !== 'pending') return;
  if (!cloudMode && state.order.phase !== 'confirming' && Date.parse(state.order.expires_at) <= Date.now()) {
    // Don't leave a stale QR or wallet link on screen during an offline/reconnect window.
    if (!el.dataset.closed) renderInvoice({ keepScroll: true });
    return;
  }
  el.textContent = countdownText();
}

function paymentsHtml(o) {
  if (!o.payments?.length) return '';
  if (isDemo()) {
    const byAmount = o.payments.some((p) => p.match === 'amount');
    const title = byAmount ? 'Как нашёлся платёж без memo?' : o.payments.length > 1 ? 'Два платежа, один заказ' : 'Как касса узнала заказ?';
    const note = byAmount
      ? 'Сумма совпала только с одним открытым счётом. Если таких счетов два, нужен код заказа.'
      : o.payments.length > 1 ? cloudMode && o.status !== 'paid'
        ? 'Касса сложила платежи с одним кодом заказа. Ей осталось получить подтверждение.'
        : 'В обоих платежах был один код заказа. Касса сложила суммы и дождалась подтверждения каждой.'
      : 'В memo платежа указан код заказа. По нему касса сопоставляет платёж со счётом.';
    return `<div class="receipt-note"><b>${title}</b>${note}</div>`;
  }
  return `<div class="section-title">Поступления</div><div class="section">${o.payments.map((p) => `
    <button class="cell tap" data-copy="${esc(p.txid)}" data-label="txid скопирован">
      <div class="body"><div class="label">${zecLabel(p.zec)} ${unit()} <span class="hint">· ${esc(p.pool)}${p.match === 'address' ? ' · по адресу заказа' : p.match === 'memo' ? ' · по коду заказа' : p.match === 'amount' ? ' · по сумме' : ''}</span></div>
      <div class="desc mono">${esc(short(p.txid, 10, 8))}</div></div>
      <span class="val">${p.confirmations ? `${p.confirmations} подтв.` : 'мемпул'}</span></button>`).join('')}</div>`;
}

function alertHtml(o) {
  if (isDemo()) {
    if (o.overpaid_zat) return `<div class="alert">Переплата ${zecLabel(o.overpaid_zec)} ${unit()}.</div>`;
    return '';
  }
  const refund = (z, f) => `<div class="alert warn">${svg('wallet', 18)} Нужен возврат клиенту: <b>${zecLabel(z)} ${unit()}</b> (≈ ${money(f)} по курсу счёта). Адрес отправителя в shielded-платеже не виден — спросите его у клиента.</div>`;
  const fx = o.fx_diff_fiat != null && Math.abs(o.fx_diff_fiat) >= 1
    ? ` По курсу на момент зачисления это ${money(o.paid_value_fiat)} (${o.fx_diff_fiat > 0 ? '+' : ''}${money(o.fx_diff_fiat)}).` : '';
  if (o.phase === 'paid_late') return `<div class="alert warn">${svg('clock', 18)} Деньги пришли после истечения счёта. Убедитесь, что клиент ещё ждёт заказ.${fx}</div>${o.overpaid_zat ? refund(o.overpaid_zec, o.overpaid_fiat) : ''}`;
  if (o.overpaid_zat) return refund(o.overpaid_zec, o.overpaid_fiat);
  if (o.phase === 'expired_partial' || o.phase === 'cancelled_paid') return refund(o.seen_zec, o.seen_fiat);
  return '';
}

// Keep the receipt and its disclosures mounted. Only the pieces whose
// data changed are patched as Telegram reports a real payment transition.
function cloudInvoice(o, { canAct, itemsHtml }) {
  const paid = o.status === 'paid', pending = o.status === 'pending';
  const split = o.phase === 'underpaid', checking = o.phase === 'confirming';
  const amount = split ? o.remaining_zec : paid || checking ? o.seen_zec : o.amount_zec;
  const fiat = split ? o.remaining_fiat : paid || checking ? o.seen_fiat : o.total_fiat;
  const received = Math.min(100, Math.max(0, (Number(o.seen_zat) || 0) * 100 / (Number(o.amount_zat) || 1)));
  const phase = PHASE[o.phase] || PHASE.awaiting;
  const title = paid ? 'Оплата подтверждена' : split ? 'Остаток к оплате' : checking ? 'Подтверждаем платёж'
    : pending ? 'Сумма к оплате' : phase.text;
  const rate = Number(o.rate) > 0 ? '<span>Курс счёта · 1 ZEC = ' + money(o.rate) + '</span>' : '';
  const canPay = pending && !checking && canAct;
  const status = paid ? 'Оплачено' : split ? 'Частичная оплата' : checking ? 'Проверяем' : pending ? 'Ждём оплату' : phase.text;
  const number = /^DEMO-\d+$/.test(o.code) ? o.code.slice(5) : String(o.id);
  const numberButton = '<button type="button" class="zec-copy" data-order-number="' + esc(number) +
    '" data-focus="order-number" aria-label="Скопировать номер заказа ' + esc(number) + '">Счёт № ' +
    esc(number) + svg('copy', 15) + '</button>';
  const actions = canPay ? '<section class="pay-choices" aria-label="Оплата заказа">' +
    '<button class="cta sim-primary pay-primary" data-sim="full" data-focus="pay-full">' + svg('wallet', 19) +
    '<span>' + (split ? 'Внести остаток в ZEC' : 'Оплатить заказ') + '</span>' + svg('arrow', 18) + '</button>' +
    '<p class="pay-choice-note">' + svg('shield', 13) + ' Защищённая оплата Zcash</p>' +
    (!split ? '<details class="invoice-disclosure pay-scenarios" data-disclosure="scenarios"><summary data-focus="pay-scenarios"><span>Другие варианты оплаты</span>' + svg('chevron', 16) +
      '</summary><div class="pay-secondary">' +
      '<button type="button" data-sim="under" data-focus="pay-under"><span class="opt-ico">' + svg('sparkle', 16) + '</span><span><b>Внести половину</b><small>Остаток вторым платежом</small></span>' + svg('chevronRight', 15) + '</button>' +
      '<button type="button" data-sim="nomemo" data-focus="pay-nomemo"><span class="opt-ico">' + svg('receipt', 16) + '</span><span><b>Оплатить без memo</b><small>Сопоставление по точной сумме</small></span>' + svg('chevronRight', 15) + '</button>' +
      '</div></details>' : '') + '</section>' : '';
  const payments = (o.payments || []).map((payment, i) =>
    '<li><div><b>Платёж ' + (i + 1) + ' · ' + zecLabel(payment.zec) + ' ZEC</b>' +
    '<span>' + (payment.match === 'amount' ? 'По сумме · без кода' : 'По коду заказа') + '</span></div><small>' +
    (payment.confirmations > 0 ? 'Подтверждён' : 'Проверяется') + '</small></li>').join('');
  const step = pending ? 1 : 2;
  const steps = ['Заказ', 'Оплата', pending || paid ? 'Чек' : 'Итог'].map((label, i) =>
    '<li' + (i === step ? ' aria-current="step"' : i < step && (paid || i === 0) ? ' class="done"' : '') + '>' +
    '<span>' + (i < step && (paid || i === 0) ? svg('check', 12) : '0' + (i + 1)) +
    '</span><b>' + label + '</b></li>').join('');
  const moneyLine = '<div><span>Внесено</span><b>' + zecLabel(o.seen_zec) + ' из ' + zecLabel(o.amount_zec) + ' ZEC</b></div>';
  const movement = checking ? '<p class="pay-note">Ждём подтверждение. Не платите повторно.</p>'
    : paid ? '<p class="pay-note">Оплата получена. Спасибо за заказ.</p>'
    : !pending ? '<p class="pay-note">Счёт закрыт. Чтобы продолжить, создайте новый заказ.</p>' : '';
  const details = '<div class="section receipt-lines">' + itemsHtml +
    (o.tip_fiat ? '<div class="cell"><div class="body">Чаевые</div><span class="val">' + money(o.tip_fiat) + '</span></div>' : '') +
    '<div class="cell receipt-total"><div class="body">Итого по заказу</div><strong class="val num">' + money(o.total_fiat) + '</strong></div></div>';
  return '<div class="invoice demo-invoice" data-order-id="' + esc(o.id) + '" data-phase="' + esc(o.phase) + '">' +
    '<ol class="checkout-steps" aria-label="Этапы заказа" data-invoice-piece="steps">' + steps + '</ol>' +
    '<div class="pay-flow"><section class="pay-ticket" aria-labelledby="demo-charge">' +
      '<div class="pay-top" data-invoice-piece="status">' + numberButton + '<span class="pill ' + phase.pill + '"><i class="dot"></i>' + status + '</span></div>' +
      '<div class="pay-stream">' +
        '<div class="pay-visual" aria-hidden="true"><video data-pay-motion src="/assets/zecpay.mp4" poster="/assets/zecpay.webp" width="512" height="280" muted playsinline preload="none" disablepictureinpicture tabindex="-1"></video></div>' +
        '<div class="pay-amount" data-invoice-piece="amount"><h1 id="demo-charge" tabindex="-1" data-focus="pay-title">' + title + '</h1>' +
        '<strong class="big num">' + zecLabel(amount) + ' <span class="zec-unit">ZEC</span></strong>' +
        '<p class="pay-fiat"><b>' + money(fiat) + '</b>' + (rate ? '<span>·</span>' + rate : '') + '</p></div></div>' +
      '<div class="pay-meta"><div data-invoice-piece="progress">' +
        (split || checking || paid ? '<div class="pay-progress">' + moneyLine + '<progress value="' + received + '" max="100" aria-label="Доля полученной суммы"></progress></div>' : '') + movement + '</div>' +
      '<p class="pay-expiry" data-invoice-piece="expiry"' + (pending && !checking ? '' : ' hidden') + '>' +
      (pending && !checking ? '<span>' + svg('clock', 14) + ' До закрытия счёта</span><time id="countdown">' + countdownText() + '</time>' : '') + '</p></div>' +
      '<div data-invoice-piece="actions">' + actions + '</div></section></div>' +
    '<section class="invoice-details demo-receipt" aria-labelledby="demo-check">' +
      '<header class="receipt-head" data-invoice-piece="receipt-title"><h2 id="demo-check">' + (paid ? 'Чек заказа' : 'Состав заказа') +
      '</h2><time datetime="' + esc(paid ? o.paid_at || o.created_at : o.created_at) + '">' + dateTime(paid ? o.paid_at || o.created_at : o.created_at) + '</time></header>' +
      details +
      '<div data-invoice-piece="payments">' + (payments ? '<details class="invoice-disclosure receipt-payments" data-disclosure="payments">' +
        '<summary data-focus="receipt-payments"><span>Детали платежей · ' + o.payments.length + '</span>' + svg('chevron', 16) + '</summary>' +
        '<ol class="pay-transfers">' + payments + '</ol>' + paymentsHtml(o) + '</details>' : '') + alertHtml(o) + '</div>' +
      '<div data-invoice-piece="receipt-action">' + (canPay ? '<button type="button" class="receipt-cancel" data-cancel data-focus="receipt-cancel">Отменить счёт</button>' :
        !pending && canAct ? '<button type="button" class="cta receipt-next" data-new-order data-focus="new-order">Новый заказ ' + svg('arrow', 18) + '</button>' : '') + '</div></section></div>';
}

function renderCloudInvoice(o, options, { keepScroll, focusKey }) {
  const app = $('#app'), current = $('.demo-invoice', app);
  const nextHtml = cloudInvoice(o, options);
  if (keepScroll && current?.dataset.orderId === String(o.id)) {
    const template = document.createElement('template');
    template.innerHTML = nextHtml;
    const incoming = template.content.firstElementChild;
    const y = app.scrollTop;
    const active = document.activeElement;
    const focused = focusKey || (current.contains(active) && active.dataset.focus);
    const receipt = $('.demo-receipt', current);
    const before = receipt.getBoundingClientRect().top;
    const below = y > 4 && before < app.getBoundingClientRect().top + 60;
    for (const piece of incoming.querySelectorAll('[data-invoice-piece]')) {
      const old = $('[data-invoice-piece="' + piece.dataset.invoicePiece + '"]', current);
      if (old.hidden !== piece.hidden) old.hidden = piece.hidden;
      if (old.innerHTML === piece.innerHTML) continue;
      const open = new Set(Array.from(old.querySelectorAll('details[open]'), node => node.dataset.disclosure));
      for (const detail of piece.querySelectorAll('details')) detail.open = open.has(detail.dataset.disclosure);
      old.replaceChildren(...piece.childNodes);
    }
    current.dataset.phase = incoming.dataset.phase;
    const headTitle = $('.cloud-bill-head .bill-head-title', app);
    if (headTitle) headTitle.textContent = o.status === 'paid' ? 'Чек заказа' : 'Оплата Zcash';
    const adjusted = below ? y + receipt.getBoundingClientRect().top - before : y;
    app.scrollTop = Math.max(0, adjusted);
    if (focused && (focusKey || !active.isConnected)) {
      const control = $('[data-focus="' + focused + '"]', current);
      (control && !control.hidden ? control : $('#demo-charge', current))?.focus({ preventScroll: true });
    }
  } else {
    const el = view('<div class="bill-head cloud-bill-head"><button type="button" class="round sm back" data-back aria-label="Назад">' +
      svg('back', 20) + '</button><span class="bill-head-title">' + (o.status === 'paid' ? 'Чек заказа' : 'Оплата Zcash') + '</span>' +
      '<span class="bill-head-net"><img src="/assets/3d/zec_coin.webp" width="18" height="18" alt="">ZEC</span></div>' + nextHtml);
    el.addEventListener('click', (event) => handleInvoiceClick(event, el));
    $('#demo-charge', el)?.focus({ preventScroll: true });
  }
  main.hide();
}

function renderInvoice({ keepScroll = false, focusKey = null } = {}) {
  const o = state.order;
  const canAct = ['owner', 'barista', 'demo'].includes(state.role);
  const itemsHtml = o.items.map((i) => cloudMode
    ? `<div class="cell v11-receipt-line">${orderThumb(i)}<div class="body">
        <div class="label">${esc(i.name)}</div><div class="desc">${i.qty} шт. · ${money(i.price_fiat)} за шт.</div>
      </div><b class="val num">${money(i.price_fiat * i.qty)}</b></div>`
    : `<div class="cell"><div class="body"><div class="label">${esc(i.name)} <span class="hint">× ${i.qty}</span></div></div><span class="val">${money(i.price_fiat * i.qty)}</span></div>`).join('');

  document.body.classList.add('on-invoice');
  if (cloudMode) syncChrome('invoice');
  const announcement = cloudMode && o.phase === 'confirming' ? 'Проверяем платёж. Не плати повторно.' : PHASE[o.phase]?.text || '';
  if ($('#updates').textContent !== announcement) $('#updates').textContent = announcement;
  if (cloudMode) return renderCloudInvoice(o, { canAct, itemsHtml }, { keepScroll, focusKey });
  const backBtn = `<div class="bill-head">
      ${!inTg ? `<button class="round sm light back" data-back aria-label="Назад">${svg('back', 22)}</button>` : ''}
      <span>Счёт <b>${orderCode(o)}</b></span>
      <span class="chip net"><img src="/assets/3d/zec_coin.webp" width="20" height="20" alt="" />${unit() === 'TAZ' ? 'Zcash · TAZ' : 'Zcash · ZEC'}</span>
    </div>`;
  if (o.status === 'paid') {
    const fresh = Date.now() - new Date(o.paid_at) < 20_000;
    const receipt = view(`
      ${backBtn}
      <div class="invoice paid-invoice">
        <section class="success">
          <div class="vault-wrap">${ui3d('vault', 'vault', fresh ? 'paid' : 'ready')}</div>
          <h1 class="poster">Оплачено</h1>
          <div class="amount pearl">${zecAmount(o.seen_zec)}<div class="fiat num">${money(o.total_fiat)} · ${esc(o.code)} · ${time(o.paid_at)}</div></div>
        </section>
        <section class="invoice-details">
          ${alertHtml(o)}
          <div class="section-title">Детали заказа</div>
          <div class="section">${itemsHtml}${o.tip_fiat ? `<div class="cell"><div class="body"><div class="label">Чаевые</div></div><span class="val">${money(o.tip_fiat)}</span></div>` : ''}</div>
          ${paymentsHtml(o)}
          <div class="privacy">${svg('shield', 18)} Платёж подтверждён. Детали доступны в истории заказов.</div>
        </section>
      </div>
    `, { keepScroll });
    receipt.addEventListener('click', onCopyClick);
    $('[data-back]', receipt)?.addEventListener('click', () => back.handler?.());
    if (canAct) main.set('Новый заказ', () => go('pos', { restore: false }));
    else main.hide();
    return;
  }

  const pending = o.status === 'pending';
  const ph = PHASE[o.phase] || PHASE.awaiting;
  const timedOut = pending && o.phase !== 'confirming' && Date.parse(o.expires_at) <= Date.now();
  const active = pending && !timedOut && o.phase !== 'confirming';
  const waitingForNetwork = active && !isTrial() && (o.payment_ready === false || !o.qr);
  const payable = active && !waitingForNetwork;
  const pill = timedOut ? 'Срок истёк · проверяем статус'
    : waitingForNetwork ? 'Касса проверяет сеть' : pending ? countdownText() : ph.text;
  const amountHtml = o.phase === 'underpaid'
    ? `${zecAmount(o.remaining_zec)}
       <div class="fiat">К доплате ≈ ${money(o.remaining_fiat)}</div>
       <div class="fiat small">Получено ${zecLabel(o.seen_zec)} из ${zecLabel(o.amount_zec)} ${unit()}</div>`
    : `${zecAmount(o.amount_zec)}
       <div class="fiat">${money(o.total_fiat)} · 1 ${unit()} = ${money(o.rate)}</div>
       <div class="fiat small">курс зафиксирован до ${time(o.expires_at)}</div>`;
  const hint = timedOut ? 'Не отправляйте платёж. Ожидаем ответ кассы.'
    : !pending ? 'Счёт закрыт. Для оплаты создайте новый заказ.'
    : o.phase === 'confirming' ? 'Ждём подтверждения. Повторная оплата не нужна.'
    : waitingForNetwork ? 'QR появится после синхронизации. Пока не отправляйте платёж.'
    : isTrial() && o.phase === 'underpaid' ? 'Внесите оставшуюся сумму, чтобы закрыть заказ.'
    : isTrial() ? 'Выберите способ подтверждения оплаты.'
    : o.phase === 'underpaid' ? 'В QR указаны сумма доплаты и прежний код заказа.'
    : unit() === 'TAZ' ? 'Отсканируйте в кошельке Zcash (сеть TAZ).'
    : 'Отсканируйте в кошельке Zcash. Сумма и код заказа подставятся автоматически.';
  const el = view(`
    ${backBtn}
    <div class="invoice">
      <section class="payment">
      <div class="center"><span class="pill ${ph.pill}"><i class="dot"></i><span ${waitingForNetwork ? 'role="status"' : 'id="countdown"'} ${timedOut ? 'data-closed="1"' : ''}>${pill}</span></span></div>
      <div class="amount pearl">${amountHtml}</div>
      <div class="bill-code">
        ${payable && !isTrial() && o.qr
          ? `<div class="qr-card"><img src="${esc(o.qr)}" alt="QR-код оплаты ZIP-321" /></div>`
          : payable ? ui3d('zec_coin', 'demo-coin') : `<div class="bill-status ${ph.pill}">${ph.ico}</div>`}
        <p>${hint}</p>
      </div>
      </section>
      <section class="invoice-details">
      ${payable && canAct && isTrial() ? `<div class="section invoice-scenarios">
          <button class="cell action sim-primary" data-sim="full">${svg('wallet', 18)} ${o.phase === 'underpaid' ? 'Внести остаток' : 'Подтвердить оплату'}</button>
          ${o.phase === 'awaiting' ? `<button class="cell action" data-sim="under">${svg('sparkle', 17)} Внести половину</button>
          <button class="cell action" data-sim="nomemo">${svg('receipt', 17)} Без кода заказа (memo)</button>` : ''}
      </div>` : ''}
      ${alertHtml(o)}
      ${payable && !isTrial() && /^zcash:/i.test(o.payment_uri) ? `<div class="actions">
        <a class="pill-w" href="${esc(o.payment_uri)}">${svg('wallet', 20)}В кошельке</a>
        <button class="pill-w" data-copy="${esc(o.payment_uri)}" data-label="Ссылка на оплату скопирована">${svg('link', 20)}Ссылка</button>
        <button class="pill-w" data-copy="${esc(o.address)}" data-label="Адрес скопирован">${svg('copy', 20)}Адрес</button>
      </div>` : ''}
      <div class="section-title">Детали заказа</div>
      <div class="section">
        ${isDemo() ? '' : `<button class="cell tap" data-copy="${esc(o.code)}"><div class="body"><div class="label">Заказ</div></div><span class="val"><b>${esc(o.code)}</b></span></button>`}
        ${payable && !isTrial() && o.memo ? `<button class="cell tap" data-copy="${esc(o.memo)}"><div class="body"><div class="label">Memo</div><div class="desc">${esc(o.memo)}</div></div></button>` : ''}
        ${itemsHtml}
        ${o.tip_fiat ? `<div class="cell"><div class="body"><div class="label">Чаевые</div></div><span class="val">${money(o.tip_fiat)}</span></div>` : ''}
      </div>
      ${paymentsHtml(o)}
      ${active && canAct ? `<div class="section" style="margin-top:12px">
        <button class="cell danger" data-cancel>Отменить заказ</button>
      </div>` : ''}
      </section>
    </div>
  `, { keepScroll });

  el.addEventListener('click', (event) => handleInvoiceClick(event, el));

  $('#mainbtn').removeAttribute('aria-haspopup');
  $('#mainbtn').removeAttribute('aria-controls');
  if (payable && canAct && isDemo()) {
    main.set(o.phase === 'underpaid' ? 'Внести остаток' : 'Оплатить заказ', () => $('[data-sim="full"]', el)?.click());
  } else if (!pending && canAct) {
    main.set('Новый заказ', () => go('pos', { restore: false }));
  } else main.hide();
}

// The visual is a consequence of a newly recorded amount. Polling, receipts
// opened from history, cancelled/rejected calls and inert pages do not play it.
function playZecDeposit(el, previous, next) {
  if (!cloudMode || !el.isConnected || previous.id !== next.id
      || !(Number(next.seen_zat) > Number(previous.seen_zat))
      || document.visibilityState === 'hidden'
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const video = $('video[data-pay-motion]', el);
  if (!video) return;
  try {
    video.muted = true;
    video.currentTime = 0;
    // iOS low power / reduced data policies can decline playback. The poster
    // and all statuses remain usable without video.
    const playing = video.play();
    playing?.catch(() => {});
  } catch { /* decorative only */ }
}

async function handleInvoiceClick(e, el) {
  const num = cloudMode && e.target.closest('[data-order-number]')?.dataset.orderNumber;
  if (num && /^\d+$/.test(num)) {
    try {
      await navigator.clipboard.writeText(num);
      if (el.isConnected) { haptic('select'); toast('Номер заказа скопирован'); }
    } catch { if (el.isConnected) toast('Скопировать не удалось. Заказ № ' + num); }
    return;
  }
  if (onCopyClick(e)) return;
  if (e.target.closest('[data-back]')) return back.handler?.();
  if (e.target.closest('[data-new-order]')) return go('pos', { restore: false });
  const o = state.order;
  const sim = e.target.closest('[data-sim]');
  const cancel = e.target.closest('[data-cancel]');
  if (!o || state.submitting || (!sim && !cancel)) return;
  if (cancel && !await confirmDialog('Отменить заказ?')) return;
  if (state.order !== o || state.submitting) return;
  state.submitting = true;
  const focusKey = cloudMode && e.detail === 0 ? (sim || cancel).dataset.focus : null;
  for (const b of el.querySelectorAll('[data-sim], [data-cancel]')) b.disabled = true;
  try {
    const fresh = sim
      ? await api('/orders/' + o.id + '/simulate', { method: 'POST', body: { kind: sim.dataset.sim } })
      : await api('/orders/' + o.id + '/cancel', { method: 'POST' }).then(() => api('/orders/' + o.id));
    if (state.order !== o) return;
    state.order = fresh;
    if (cancel && !isDemo() && o.source !== 'self') api('/display/show', { method: 'POST', body: { order_id: null } }).catch(() => {});
    if (fresh.status !== 'pending') stopTimers();
    haptic('tap');
    renderInvoice({ keepScroll: true, focusKey });
    if (cloudMode && sim && Number(fresh.seen_zat) > Number(o.seen_zat)) {
      clearTimeout(toastTimer);
      $('#toast').classList.remove('show');
      playZecDeposit(el, o, fresh);
    }
  } catch (err) { toast(err.message); }
  finally {
    state.submitting = false;
    for (const b of el.querySelectorAll('[data-sim], [data-cancel]')) b.disabled = false;
    if (focusKey && state.order === o && el.isConnected) $('[data-focus="' + focusKey + '"]', el)?.focus({ preventScroll: true });
  }
}

function onCopyClick(e) {
  const c = e.target.closest('[data-copy]');
  if (!c) return false;
  copy(c.dataset.copy, c.dataset.label);
  return true;
}

function confirmDialog(text) {
  if (inTg && tg.showConfirm) return new Promise((r) => tg.showConfirm(text, r));
  return Promise.resolve(window.confirm(text));
}

// ================= Заказы =================
let historyLoad = 0;
let receiptReturn = null;

const historyFilters = [['', 'Все'], ['pending', 'В работе'], ['paid', 'Оплачены']];
function historyCard(o) {
  const phase = o.phase === 'confirming' ? { ...PHASE.confirming, text: 'Проверяем' } : PHASE[o.phase] || PHASE.awaiting;
  const paid = o.status === 'paid';
  const number = orderCode(o);
  return '<li><button class="cell history-card" data-open="' + esc(o.id) + '" aria-label="' +
    (paid ? 'Открыть чек ' : 'Открыть заказ ') + number + ', ' + esc(phase.text) + ', ' + zecLabel(o.amount_zec) + ' ZEC, ' + money(o.total_fiat) +
    '"><span class="ico ' + phase.pill + '" aria-hidden="true">' + phase.ico + '</span>' +
    '<span class="body"><b>Заказ ' + number + '</b>' +
    '<time class="desc" datetime="' + esc(o.created_at) + '">' + dateTime(o.created_at) + '</time>' +
    '<span class="history-status ' + phase.pill + '">' + esc(phase.text) + '</span></span>' +
    '<span class="val"><b>' + zecLabel(o.amount_zec) + ' ZEC</b><small>' + money(o.total_fiat) + '</small></span>' +
    '<span class="history-open" aria-hidden="true">' + svg('chevronRight', 17) + '</span></button></li>';
}

async function renderCloudOrders() {
  const run = ++historyLoad;
  const app = $('#app');
  let shell = $('.order-history.cloud-history', app);
  const freshShell = !shell;
  if (!shell) {
    const el = view('<div class="order-history cloud-history"><header class="history-head"><h1>Твои заказы</h1>' +
      '<p>Здесь можно доплатить по счёту или посмотреть чек.</p></header>' +
      '<div class="segmented" role="group" aria-label="Фильтр заказов">' +
      historyFilters.map(([v, label]) => '<button data-f="' + v + '">' + label + '</button>').join('') +
      '</div><div class="history-results" aria-busy="true"></div></div>');
    shell = $('.cloud-history', el);
    shell.addEventListener('click', async (e) => {
      const filter = e.target.closest('[data-f]');
      const retry = e.target.closest('[data-history-retry]');
      if (filter || retry) {
        if (filter && filter.dataset.f === state.ordersFilter) return;
        if (filter) state.ordersFilter = filter.dataset.f;
        state.restoreScroll = 0;
        return renderCloudOrders();
      }
      if (e.target.closest('[data-history-reset]')) {
        state.ordersFilter = '';
        state.restoreScroll = 0;
        return renderCloudOrders();
      }
      if (e.target.closest('[data-history-order]')) return go('pos');
      const button = e.target.closest('[data-open]');
      if (!button || button.hasAttribute('aria-busy') || button.closest('.history-results[aria-busy="true"]')) return;
      button.setAttribute('aria-busy', 'true');
      try {
        const order = await api('/orders/' + button.dataset.open);
        if (button.isConnected && state.tab === 'orders') {
          receiptReturn = e.detail === 0 ? order.id : null;
          openInvoice(order);
        }
      } catch (error) { toast(error.message); }
      finally { button.removeAttribute('aria-busy'); }
    });
  }
  for (const filter of shell.querySelectorAll('[data-f]')) {
    const selected = filter.dataset.f === state.ordersFilter;
    filter.classList.toggle('on', selected);
    filter.setAttribute('aria-pressed', selected);
  }
  const results = $('.history-results', shell);
  results.setAttribute('aria-busy', 'true');
  const current = () => run === historyLoad && shell.isConnected && state.tab === 'orders' && !state.order;
  if (freshShell) results.innerHTML = '<p class="history-loading" role="status">Загружаем заказы…</p>';
  let list;
  try {
    list = await api('/orders?limit=100' + (state.ordersFilter ? '&status=' + state.ordersFilter : ''));
  } catch (e) {
    if (!current()) return;
    results.innerHTML = '<div class="history-empty"><p>' + esc(e.message) +
      '</p><button class="pill-w" data-history-retry>Повторить</button></div>';
    return results.removeAttribute('aria-busy');
  }
  if (!current()) return;
  if (state.cartError?.code === 'RESULT_UNKNOWN' && !state.ordersFilter) state.cartError = null;
  const empty = state.ordersFilter
    ? '<span class="empty-badge" aria-hidden="true">' + svg('receipt', 24) + '</span><b>В этом разделе пусто</b><p>Выбери «Все», чтобы посмотреть полную историю.</p><button type="button" class="pill-w" data-history-reset>Показать все</button>'
    : '<div class="empty-stage" aria-hidden="true"><img class="empty-cup" src="/assets/3d/cappuccino.webp" width="96" height="96" alt="" /><img class="empty-coin" src="/assets/3d/zec_coin.webp" width="38" height="38" alt="" /></div>' +
      '<b>Пока нет заказов</b><p>Первый чек и статус оплаты в ZEC появятся здесь сразу после оформления.</p>' +
      '<button type="button" class="cta empty-cta" data-history-order>Перейти в меню ' + svg('arrow', 17) + '</button>';
  results.innerHTML = list.length ? '<ul class="section history-list">' + list.map(historyCard).join('') + '</ul>' :
    '<div class="history-empty">' + empty + '</div>';
  results.removeAttribute('aria-busy');
  if (freshShell) app.scrollTop = state.restoreScroll;
  else app.scrollTop = 0;
  if (receiptReturn != null) {
    $('[data-open="' + receiptReturn + '"]', shell)?.focus({ preventScroll: true });
    receiptReturn = null;
  }
}

async function renderOrders(focusFilter = false) {
  if (cloudMode) return renderCloudOrders();
  const run = ++historyLoad;
  const filters = [['', 'Все'], ['pending', 'Ожидают'], ['paid', 'Оплачены']];
  const title = state.role === 'barista' ? 'Заказы смены' : 'Все заказы';
  const head = `${cloudMode ? '<header class="history-head"><h1>Заказы</h1></header>' : topbar(title)}
    <div class="segmented" role="group" aria-label="Фильтр заказов">${filters.map(([v, l]) => `<button aria-pressed="${v === state.ordersFilter}" data-f="${v}" class="${v === state.ordersFilter ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const wrap = body => cloudMode ? `<div class="order-history">${head}${body}</div>` : head + body;
  const update = () => run === historyLoad && state.tab === 'orders' && !state.order;
  const load = view(wrap('<div class="splash history-loading" role="status" aria-label="Загружаем заказы" style="padding-top:12vh"><div class="spinner"></div></div>'));
  let list;
  try {
    list = await api(`/orders?limit=100${state.ordersFilter ? `&status=${state.ordersFilter}` : ''}`);
  } catch (e) {
    if (!update() || !load.isConnected) return;
    const err = view(wrap(`<div class="empty history-empty"><div class="e">${svg('alert', 42)}</div>${esc(e.message)}
      ${cloudMode ? '<button class="pill-w" data-history-retry>Повторить</button>' : ''}</div>`));
    $('[data-history-retry]', err)?.addEventListener('click', () => renderOrders(), { once: true });
    return;
  }
  if (!update() || !load.isConnected) return;
  const el = view(wrap(list.length ? `<div class="section history-list">${list.map((o) => `
      <button class="cell icon" data-open="${o.id}">
        <span class="ico ${(PHASE[o.phase] || PHASE.awaiting).pill}">${(PHASE[o.phase] || PHASE.awaiting).ico}</span>
        <div class="body"><div class="label">${orderCode(o)}${o.source === 'self' ? ' <span class="tag">самозаказ</span>' : ''}${o.tip_fiat ? ` <span class="tag violet">чаевые ${money(o.tip_fiat)}</span>` : ''}</div>
        ${cloudMode ? `<span class="history-status ${(PHASE[o.phase] || PHASE.awaiting).pill}">${(PHASE[o.phase] || PHASE.awaiting).text}</span>
          <div class="desc">${dateTime(o.created_at)}</div>` : `<div class="desc">${dateTime(o.created_at)} · ${(PHASE[o.phase] || PHASE.awaiting).text.toLowerCase()}</div>`}</div>
        <span class="val"><b>${money(o.total_fiat)}</b>${zecLabel(o.amount_zec)} ${unit()}</span>
      </button>`).join('')}</div>` : `<div class="empty history-empty"><div class="e">${svg('receipt', 42)}</div>
        ${cloudMode ? `<b>${state.ordersFilter ? 'Таких заказов нет' : 'Чеков ещё нет'}</b>
          <p>${state.ordersFilter ? 'Попробуй другой фильтр.' : 'Добавь напиток и оформи первый заказ.'}</p>
          ${state.ordersFilter ? '' : '<button class="pill-w" data-history-order>К меню</button>'}` : 'Заказов пока нет'}</div>`),
    { restoreScroll: state.restoreScroll });
  if (cloudMode && focusFilter) $('[data-f][aria-pressed=true]', el)?.focus({ preventScroll: true });
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-history-order]')) return go('pos');
    const f = e.target.closest('[data-f]');
    if (f) {
      state.ordersFilter = f.dataset.f;
      state.restoreScroll = 0;
      haptic('select');
      return renderOrders(e.detail === 0);
    }
    const b = e.target.closest('[data-open]');
    if (b) {
      haptic('tap');
      try {
        const order = await api(`/orders/${b.dataset.open}`);
        if (el.isConnected) openInvoice(order);
      } catch (err) { toast(err.message); }
    }
  });
}

// ================= Выручка =================
async function renderReport() {
  const periods = [[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней']];
  const head = `${topbar('Выручка')}
    <div class="segmented">${periods.map(([d, l]) => `<button aria-pressed="${d === state.reportDays}" data-d="${d}" class="${d === state.reportDays ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  view(`${head}<div class="splash" style="padding-top:12vh"><div class="spinner"></div></div>`);
  let rep;
  try {
    rep = await api(`/report?days=${state.reportDays}`);
  } catch (e) {
    return view(`${head}<div class="empty"><div class="e">${svg('alert', 42)}</div>${esc(e.message)}</div>`);
  }
  if (state.tab !== 'report') return;
  const maxDay = Math.max(1, ...rep.byDay.map((d) => d.fiat));
  const el = view(`${head}
    <div class="balance">
      <div class="cap">Выручка · ${unit()}</div>
      <div class="big">${money(rep.summary.fiat)}</div>
      <div class="row"><span>${zecLabel(rep.summary.zec)} ${unit()}</span><span>${rep.summary.orders} ${plural(rep.summary.orders, 'заказ', 'заказа', 'заказов')}</span></div>
      ${Math.abs(rep.summary.fx_diff) >= 1 ? `<div class="row"><span>Курсовая разница</span><span>${rep.summary.fx_diff > 0 ? '+' : ''}${money(rep.summary.fx_diff)}</span></div>` : ''}
    </div>
    ${state.reportDays > 1 && rep.byDay.length ? `<div class="section-title">По дням</div>
      <div class="section bars">${rep.byDay.map((d) => `
        <div class="day-bar">
          <time datetime="${esc(d.day)}">${new Date(d.day).toLocaleDateString('ru-RU', {day: 'numeric', month: 'short', timeZone: 'UTC'})}</time>
          <div class="day-volume"><i style="width:${(d.fiat / maxDay) * 100}%"></i></div>
          <span class="num">${money(d.fiat)}</span>
        </div>`).join('')}</div>` : ''}
    <div class="section-title">Позиции</div>
    <div class="section">${rep.byItem.length ? rep.byItem.map((i) => `
      <div class="cell icon"><span class="ico">${iconHtml(i, esc, 'mini')}</span><div class="body"><div class="label">${esc(i.name)}</div><div class="desc">${i.qty} шт.</div></div><span class="val"><b>${money(i.fiat)}</b></span></div>`).join('') : '<div class="cell hint">Продаж за период нет</div>'}
    </div>
    ${rep.attention.length ? `<div class="section-title">Требуют внимания</div>
    <div class="section">${rep.attention.map((o) => `
      <button class="cell icon" data-open="${o.id}"><span class="ico">${PHASE[o.phase].ico}</span>
        <div class="body"><div class="label">${esc(o.code)} · ${esc(PHASE[o.phase].text.toLowerCase())}</div>
        <div class="desc">${o.overpaid_zat ? `переплата ${zecLabel(o.overpaid_zec)} ${unit()}` : `получено ${zecLabel(o.seen_zec)} из ${zecLabel(o.amount_zec)} ${unit()}`}</div></div>
        <span class="val">${dateTime(o.created_at)}</span></button>`).join('')}</div>` : ''}
    ${rep.unmatched.length ? `<div class="section-title">Без привязки к заказу</div>
    <div class="section">${rep.unmatched.map((p) => `
      <button class="cell tap" data-copy="${esc(p.txid)}" data-label="txid скопирован"><div class="body"><div class="label">${zecLabel(p.zec)} ${unit()}</div>
        <div class="desc">memo: ${esc(p.memo || '—')}</div></div><span class="val">${dateTime(p.seen_at)}</span></button>`).join('')}</div>
    <p class="section-foot">Касса не смогла сопоставить эти поступления с заказами. Проверьте их вручную.</p>` : ''}
    <div class="section-title">Платежи</div>
    <div class="section">${rep.payments.slice(0, 50).map((p) => `
      <button class="cell tap" data-copy="${esc(p.txid)}" data-label="txid скопирован"><div class="body"><div class="label">${esc(p.code)}</div><div class="desc mono">${esc(short(p.txid, 10, 6))}</div></div>
      <span class="val"><b>${money(p.total_fiat)}</b>${dateTime(p.paid_at)}</span></button>`).join('') || '<div class="cell hint">Пока пусто</div>'}
    </div>
    <div class="section" style="margin-top:12px"><button class="cell action" data-csv>${svg('download', 18)} Выгрузить CSV</button></div>
    ${renderReconciliation(rep.reconciliation, { esc, zecLabel, dateTime })}
    ${rep.reconciliation ? '<div class="section" style="margin-top:12px"><button class="cell action" data-reconciliation-csv>Выгрузить сверку CSV</button></div>' : ''}
  `);
  el.addEventListener('click', async (e) => {
    if (onCopyClick(e)) return;
    const d = e.target.closest('[data-d]');
    if (d) {
      state.reportDays = Number(d.dataset.d);
      haptic('select');
      return renderReport();
    }
    const op = e.target.closest('[data-open]');
    if (op) {
      try {
        const order = await api(`/orders/${op.dataset.open}`);
        if (el.isConnected) openInvoice(order);
      } catch (err) { toast(err.message); }
      return;
    }
    const reconcileCsv = e.target.closest('[data-reconciliation-csv]');
    if (reconcileCsv || e.target.closest('[data-csv]')) {
      try {
        const endpoint = reconcileCsv ? '/report/reconciliation.csv' : '/report.csv';
        const res = await api(endpoint + '?days=' + state.reportDays, { raw: true });
        const url = URL.createObjectURL(await res.blob());
        Object.assign(document.createElement('a'), { href: url, download: `zecbrew-${reconcileCsv ? 'reconciliation-' : ''}${state.reportDays}d.csv` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) { toast(err.message); }
    }
  });
}

// ================= Настройки (владелец) =================
async function renderSettings() {
  view(`${topbar('Настройки')}<div class="splash"><div class="spinner"></div></div>`);
  const results = await Promise.all([
    api('/staff'), api('/menu?all=1'), api('/zcash/status').catch(() => ({})),
    api('/display').catch(() => ({})),
  ]).catch((error) => {
    if (state.tab === 'settings') view(`${topbar('Настройки')}<div class="empty">${esc(error.message)}</div>`);
  });
  if (!results) return;
  const [staff, menu, zs, disp] = results;
  const rt = await api('/rate').catch(() => ({ sources: {}, dropped: [] }));
  if (state.tab !== 'settings') return;
  const roleName = { owner: 'Владелец', barista: 'Бариста', accountant: 'Бухгалтер' };
  const c = state.me.cafe;
  const el = view(`${topbar('Настройки')}
    <nav class="settings-jump" aria-label="Разделы настроек">
      <a href="#staff">Команда</a><a href="#menu">Меню</a><a href="#rate">Курс</a><a href="#payments">Оплата</a><a href="#screen">Экран гостя</a>
    </nav>
    <h2 class="section-title" id="staff">Команда</h2>
    <div class="section">
      ${staff.map((s) => `<div class="cell"><div class="body"><div class="label">${esc(s.name || 'Без имени')}</div><div class="desc">ID ${s.tg_id} · ${roleName[s.role]}</div></div>
        ${s.fixed || s.tg_id === state.me.user.id ? '' : `<button class="btn ghost" data-rm="${s.tg_id}" style="color:var(--danger)">Удалить</button>`}</div>`).join('')}
    </div>
    <div class="section" style="margin-top:12px">
      <form id="staffForm">
        <label class="cell field"><span>ID</span><input name="tg_id" inputmode="numeric" placeholder="Telegram ID" required /></label>
        <label class="cell field"><span>Имя</span><input name="name" placeholder="Как подписать" /></label>
        <label class="cell field"><span>Роль</span><select name="role"><option value="barista">Бариста</option><option value="accountant">Бухгалтер</option><option value="owner">Владелец</option></select></label>
        <button class="cell action">${svg('plus', 18)} Добавить сотрудника</button>
      </form>
    </div>
    <p class="section-foot">Сотрудник узнаёт свой ID, отправив /start боту.</p>

    <h2 class="section-title" id="menu">Меню</h2>
    <div class="section">
      ${menu.map((m) => `<div class="cell icon" data-item="${m.id}"><span class="ico">${iconHtml(m, esc, 'mini')}</span>
        <div class="body"><div class="label">${esc(m.name)}</div><div class="desc">${esc(m.category)}</div></div>
        <input class="price" type="number" min="1" step="1" value="${m.price_fiat}" data-price aria-label="Цена: ${esc(m.name)}" />
        <input type="checkbox" class="switch" data-active ${m.active ? 'checked' : ''} aria-label="В продаже: ${esc(m.name)}" /></div>`).join('')}
    </div>
    <div class="section" style="margin-top:12px">
      <form id="menuForm">
        <label class="cell field"><span>Эмодзи</span><input name="emoji" value="☕" maxlength="4" /></label>
        <label class="cell field"><span>Название</span><input name="name" required /></label>
        <label class="cell field"><span>Категория</span><input name="category" value="Кофе" /></label>
        <label class="cell field"><span>Цена, ${SYM[state.fiat] || state.fiat}</span><input name="price_fiat" type="number" min="1" required /></label>
        <button class="cell action">${svg('plus', 18)} Добавить позицию</button>
      </form>
    </div>

    <h2 class="section-title" id="rate">Курс ${unit()}</h2>
    <div class="section">
      <div class="cell"><div class="body">Курс в счетах</div><span class="val"><b>${rt.rate ? money(rt.rate) : '—'}</b></span></div>
      ${rt.mode === 'fixed' ? '<div class="cell"><div class="body">Режим</div><span class="val">Фиксированный (ZEC_RATE)</span></div>' : `
      ${Object.entries(rt.sources).map(([n, v]) => `<div class="cell"><div class="body">${esc(n)}</div><span class="val">${money(v)}</span></div>`).join('')}
      ${rt.dropped.length ? `<div class="cell"><div class="body">Отброшены (расхождение)</div><span class="val">${esc(rt.dropped.join(', '))}</span></div>` : ''}
      <div class="cell"><div class="body">Обновлён</div><span class="val">${rt.updatedAt ? time(rt.updatedAt) : '—'}${rt.fresh ? '' : ' · устарел'}</span></div>
      ${rt.markupPct ? `<div class="cell"><div class="body">Наценка на волатильность</div><span class="val">${rt.markupPct}%</span></div>` : ''}`}
    </div>
    <p class="section-foot">${rt.mode === 'fixed' ? 'Используется заданный курс.' : 'Используется медиана доступных источников.'} В каждом счёте курс фиксируется до истечения срока оплаты.</p>

    <h2 class="section-title" id="payments">Приём платежей</h2>
    <div class="section">
      <div class="cell"><div class="body">Сеть</div><span class="val">${c.network === 'main' ? 'Mainnet' : 'Testnet'}</span></div>
      <div class="cell"><div class="body">Проверка оплат</div><span class="val">${{ rpc: 'Узел (RPC)', devtool: 'View-only кошелёк', mock: 'Встроенный процессор' }[c.provider] || esc(c.provider)}</span></div>
      ${zs.lightwalletd ? `<div class="cell"><div class="body">lightwalletd</div><span class="val mono">${esc(zs.lightwalletd)}</span></div>` : ''}
      <div class="cell"><div class="body">Подтверждений до «оплачен»</div><span class="val">${zs.minConf ?? '—'}</span></div>
      <div class="cell"><div class="body">Состояние</div><span class="val">${zs.lastError
        ? `<span class="val-inline" style="color:var(--danger)">${svg('alert', 16)} ${esc(zs.lastError.slice(0, 80))}</span>`
        : zs.lastSyncAt ? `<span class="val-inline">${svg('check', 16)} Блок ${zs.tip ?? '—'} · ${time(zs.lastSyncAt)}</span>` : '…'}</span></div>
    </div>
    <p class="section-foot">Для оплаты используйте QR конкретного заказа. Ключи настраиваются только на сервере.</p>

    <h2 class="section-title" id="screen">Экран гостя и самозаказ</h2>
    <div class="section guest-links">
      ${disp.order_qr ? `<div class="cell guest-qr"><img src="${disp.order_qr}" alt="QR самозаказа" />
        <div class="body"><div class="label">QR на столик</div><div class="desc" style="white-space:normal">Гость сканирует камерой, выбирает напиток и получает счёт в ${unit()}. Заказ появится во вкладке «Заказы».</div></div></div>` : ''}
      <button class="cell action" data-guest>${svg('monitor', 18)} Открыть экран у кассы</button>
      <button class="cell tap" data-copy="${esc(disp.display_url)}" data-label="Ссылка экрана скопирована"><div class="body"><div class="label">Ссылка экрана у кассы</div><div class="desc mono">${esc(short(disp.display_url, 30, 6))}</div></div></button>
      <button class="cell tap" data-copy="${esc(disp.order_url)}" data-label="Ссылка самозаказа скопирована"><div class="body"><div class="label">Ссылка самозаказа</div><div class="desc mono">${esc(short(disp.order_url, 30, 6))}</div></div></button>
      <button class="cell danger" data-rotate>Сменить ссылки (старые перестанут работать)</button>
    </div>
    <p class="section-foot">Экран гостя открывается без входа в Telegram по секретной ссылке. Он видит только текущий счёт: позиции, сумму и QR.</p>

  `);

  el.addEventListener('click', async (e) => {
    if (onCopyClick(e)) return;
    const rm = e.target.closest('[data-rm]');
    if (rm && (await confirmDialog('Удалить сотрудника?'))) {
      await api(`/staff/${rm.dataset.rm}`, { method: 'DELETE' }).catch((err) => toast(err.message));
      return renderSettings();
    }
    if (e.target.closest('[data-rotate]') && (await confirmDialog('Сменить ссылки экрана гостя? Старые QR на столиках перестанут работать.'))) {
      await api('/display/rotate', { method: 'POST' }).catch((err) => toast(err.message));
      return renderSettings();
    }
  });
  el.addEventListener('change', async (e) => {
    const row = e.target.closest('[data-item]');
    if (!row) return;
    const input = e.target;
    const price = input.matches('[data-price]');
    const body = price ? { price_fiat: Number(input.value) } : { active: input.checked };
    input.disabled = true;
    try {
      await api(`/menu/${row.dataset.item}`, { method: 'PUT', body });
      if (price) input.defaultValue = input.value;
      else input.defaultChecked = input.checked;
      state.menu = await api('/menu');
      haptic('select');
      toast('Сохранено');
    } catch (err) {
      if (price) input.value = input.defaultValue;
      else input.checked = input.defaultChecked;
      toast(err.message);
    } finally { input.disabled = false; }
  });
  const submit = (id, path) => $(id).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const body = Object.fromEntries(new FormData(e.target));
      if (path === '/staff') body.tg_id = Number(body.tg_id);
      if (path === '/menu') body.price_fiat = Number(body.price_fiat);
      await api(path, { method: 'POST', body });
      state.menu = await api('/menu');
      haptic('success');
      renderSettings();
    } catch (err) { haptic('error'); toast(err.message); }
  });
  submit('#staffForm', '/staff');
  submit('#menuForm', '/menu');
}

// ================= Запуск =================
async function boot() {
  stopTimers();
  state.tab = null;
  document.body.classList.remove('on-pos', 'on-invoice', 'has-cart');
  main.hide();
  back.hide();
  try {
    state.me = await api('/me');
  } catch (e) {
    $('#workspace').hidden = true;
    const transient = cloudMode && e.code === 'CONNECTION';
    const el = view(`<div class="empty"><div class="e">${svg('cup', 42)}</div>${esc(e.message)}${transient ? '<button class="pill-w" data-retry>Повторить</button>' : ''}</div>`);
    $('[data-retry]', el)?.addEventListener('click', boot, { once: true });
    return;
  }
  state.role = state.me.role;
  state.fiat = state.me.cafe.fiat;
  renderDevbar();
  if (!state.role) {
    renderTabbar();
    return view(`<div class="empty"><img src="/assets/logo.png" alt="" style="width:88px;margin:0 auto 16px" />
      <b>Для заказа отправьте /start в чате с ботом.</b><br/>Для доступа к кассе передайте владельцу свой Telegram ID: <span class="mono">${state.me.user.id}</span>.</div>`);
  }
  try { state.menu = await api('/menu'); }
  catch (err) {
    const el = view(`<div class="empty">${esc(err.message)}<button class="pill-w" data-retry>Обновить меню</button></div>`);
    $('[data-retry]', el).addEventListener('click', boot, { once: true });
    return;
  }
  if (cloudMode) state.cart = readCartDraft(state.me.user.id, state.menu);
  go(tabsForRole()[0]);
}

if (cloudMode && !inTg) {
  import('/site.js').then(({ renderSite }) => renderSite($('#app'))).catch(() => {
    view('<div class="empty">Не удалось открыть сайт. Обнови страницу.</div>');
  });
} else {
  mountAmbientSnow('light', 16);
  boot();
}
