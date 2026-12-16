// ZecBrew Mini App — касса кофейни. Без сборки и фреймворков.
import { iconHtml, ui3d, svg, initTelegram } from '/icons.js';
import { prop, star, driftEdge, dashes, snow, zecAmount } from '/winter.js';

const tg = await initTelegram();
const inTg = Boolean(tg?.initData);
if (tg) {
  tg.ready();
  tg.expand();
  tg.setHeaderColor?.('#0b33e0');
  tg.setBackgroundColor?.('#f3f6ff');
  tg.setBottomBarColor?.('#f3f6ff');
}
document.documentElement.classList.toggle('no-tg', !inTg);
// Синее небо со снегом за шапкой кассы; на счёте оно растягивается на весь экран.
document.body.insertAdjacentHTML('afterbegin', `<div class="till-sky stage" aria-hidden="true">${dashes([[8, 30], [70, 18], [88, 52], [44, 66]])}${snow(22)}
  ${prop('velvet_trees', 'sky-tree')}${prop('chrome_star', 'sky-star float')}${prop('bauble', 'sky-ball float d2')}${prop('snowflake', 'sky-flake float d3')}${driftEdge()}</div>`);

// ---------- утилиты ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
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
  { id: '9999', label: 'Гость' },
];

async function api(path, { method = 'GET', body, raw = false } = {}) {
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

// ---------- MainButton / BackButton (нативные в Telegram, свои — в браузере) ----------
const main = {
  handler: null,
  set(text, onClick, { color, disabled = false, progress = false } = {}) {
    this.handler = onClick;
    if (inTg) {
      const mb = tg.MainButton;
      mb.setParams({ text, color: color || '#285bff', text_color: '#ffffff', is_active: !disabled, is_visible: true });
      progress ? mb.showProgress(false) : mb.hideProgress();
    } else {
      const b = $('#mainbtn');
      b.textContent = progress ? '…' : text;
      b.disabled = disabled || progress;
      b.style.background = color || '';
      b.hidden = false;
      document.body.classList.add('has-main');
    }
  },
  hide() {
    this.handler = null;
    if (inTg) tg.MainButton.hide();
    else $('#mainbtn').hidden = true;
    document.body.classList.remove('has-main');
  },
};
if (inTg) tg.MainButton.onClick(() => main.handler?.());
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
};
let pollTimer = null;
let tickTimer = null;

const TABS = {
  pos: { icon: 'cup', label: 'Касса', roles: ['owner', 'barista'] },
  orders: { icon: 'receipt', label: 'Заказы', roles: ['owner', 'barista', 'accountant'] },
  report: { icon: 'chart', label: 'Выручка', roles: ['owner', 'accountant'] },
  key: { icon: 'key', label: 'Ключ', roles: ['accountant'] },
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
  $('#brand').innerHTML = `<img src="/assets/logo.png" alt="" /><b>${esc(state.me.cafe.name)}</b>`;
  $('#quick').innerHTML = `
    ${['owner', 'barista'].includes(state.role) ? `<button class="chip guest" data-guest aria-label="Открыть экран гостя">${svg('monitor', 19)}<span class="lbl">Экран гостя</span></button>` : ''}
    <span class="chip net">${state.me.cafe.network === 'main' ? 'Mainnet' : 'Testnet'}</span>`;
  bar.hidden = !visible;
  document.body.classList.toggle('no-tabs', !visible);
  if (!visible) return;
  bar.innerHTML = tabs
    .map((t) => `<button data-tab="${t}" aria-current="${t === state.tab ? 'page' : 'false'}" class="${t === state.tab ? 'on' : ''}">${svg(TABS[t].icon)}${TABS[t].label}</button>`)
    .join('');
}
$('#tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b || b.dataset.tab === state.tab) return;
  haptic('select');
  go(b.dataset.tab);
});

function renderDevbar() {
  const bar = $('#devbar');
  if (inTg || !state.me?.cafe.dev) return (bar.hidden = true);
  const cur = localStorage.getItem('zb.dev') || '1002';
  bar.hidden = false;
  bar.innerHTML = `<span>DEV</span>${DEV_USERS.map((u) => `<button data-dev="${u.id}" class="${u.id === cur ? 'on' : ''}">${u.label}</button>`).join('')}`;
}
$('#devbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-dev]');
  if (!b) return;
  localStorage.setItem('zb.dev', b.dataset.dev);
  state.cart.clear();
  state.order = null;
  boot();
});

function go(tab) {
  stopTimers();
  document.body.classList.remove('on-pos', 'on-invoice');
  state.tab = tab;
  state.order = null;
  back.hide();
  main.hide();
  renderTabbar();
  ({ pos: renderPos, orders: renderOrders, report: renderReport, key: renderKey, settings: renderSettings })[tab]();
}

function view(html) {
  const app = $('#app');
  app.innerHTML = `<div class="view">${html}</div>`;
  window.scrollTo(0, 0);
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

// ---------- Курс: предпросмотр суммы в ZEC до выставления счёта ----------
// Сервер всё равно пересчитает по своему курсу и зафиксирует его в счёте; здесь — подсказка бариста.
const zatPreview = (fiat, rate) => Math.ceil(Math.round((fiat / rate) * 1e8 * 1000) / 1000 / 1000) * 1000;
const zecStr = (zat) => (zat / 1e8).toFixed(8).replace(/\.?0+$/, '');

async function loadRate() {
  try {
    state.rate = await api('/rate');
    state.rateAt = Date.now();
  } catch { /* покажем, что курса нет */ }
  updateRateCell();
}

function updateRateCell() {
  const el = $('#rateCell');
  if (!el) return;
  const r = state.rate;
  const { sum } = cartTotal();
  if (!r) { el.innerHTML = '<div class="body hint">Курс загружается…</div>'; return; }
  if (!r.fresh || !r.rate) {
    el.innerHTML = `<div class="body"><div class="label" style="color:var(--danger)">Курс ZEC недоступен</div>
      <div class="desc">Счёт не выставится, пока источники курса не ответят</div></div>`;
    return;
  }
  const ago = r.ageS == null ? '' : r.ageS < 60 ? `${r.ageS} с назад` : `${Math.round(r.ageS / 60)} мин назад`;
  el.innerHTML = `<div class="body"><div class="label">≈ ${zecStr(zatPreview(sum, r.rate))} ZEC</div>
    <div class="desc">1 ZEC = ${money(r.rate)}${r.mode === 'fixed' ? ' · фиксированный курс' : ` · ${Object.keys(r.sources).length} источн. · ${ago}`}</div></div>`;
}

const categoryIcons = { 'Кофе': 'cup', 'Не кофе': 'cold', 'Еда': 'cake' };

function renderPos() {
  document.body.classList.add('on-pos');
  const cats = ['Все', ...new Set(state.menu.map((m) => m.category))];
  if (!cats.includes(state.category)) state.category = 'Все';
  const el = view(`
    <div class="pos">
      <section class="pos-main">
        <div class="menu-head">
          <h1>Меню</h1>
          <div class="chips">${cats.map((c) => `
            <button data-cat="${esc(c)}" aria-pressed="${c === state.category}">
              ${categoryIcons[c] ? svg(categoryIcons[c], 18) : ''}${esc(c)}
            </button>`).join('')}
          </div>
        </div>
        <div class="grid"></div>
      </section>
      <aside class="pos-cart" aria-label="Заказ"></aside>
    </div>
  `);
  renderMenu();
  renderCart();

  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-checkout]')) return checkout();
    const t = e.target.closest('[data-add],[data-sub],[data-cat],[data-clear]');
    if (!t) return;
    haptic('tap');
    if (t.hasAttribute('data-cat')) {
      state.category = t.dataset.cat;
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
    renderCart();
  });
}

function renderMenu() {
  const items = state.menu.filter((m) => state.category === 'Все' || m.category === state.category);
  $('.grid').innerHTML = items.map((m) => {
    const q = state.cart.get(m.id) || 0;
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
  }).join('') || '<div class="empty">В меню пока нет позиций</div>';
}

function renderCart() {
  const inCart = state.menu.filter((m) => state.cart.get(m.id));
  const { sum, n } = cartTotal();
  $('.pos').classList.toggle('has-cart', n > 0);
  $('.pos-cart').innerHTML = `
    <div class="cart-top">
      <h2>Заказ${n ? ` <span>${n}</span>` : ''}</h2>
      ${n ? `<button data-clear aria-label="Очистить заказ">${svg('trash', 17)} Очистить</button>` : svg('receipt', 23)}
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
      <button class="cta checkout-wide" data-checkout>Выставить счёт ${svg('arrow', 20)}</button>`
    : `<div class="cart-empty">
         <div class="gift-stage">${prop('gift_zec', 'gift float')}${star(34)}${star(20)}${star(16)}${prop('zec_coin', 'coin float d2')}</div>
         <b>Заказ пока пуст</b><p>Выберите напиток или десерт в меню</p>
       </div>`}
  `;
  updateRateCell();
  if (n && (!state.rate || Date.now() - state.rateAt > 30_000)) loadRate();
  if (n) main.set(`Выставить счёт · ${money(sum)}`, checkout);
  else main.hide();
}

async function checkout() {
  const items = [...state.cart].map(([id, qty]) => ({ id, qty }));
  const { sum } = cartTotal();
  const submit = $('[data-checkout]');
  if (submit) submit.disabled = true;
  main.set(`Выставить счёт · ${money(sum)}`, null, { progress: true });
  try {
    const order = await api('/orders', { method: 'POST', body: { items } });
    state.cart.clear();
    haptic('success');
    openInvoice(order);
  } catch (e) {
    haptic('error');
    toast(e.message);
    renderPos();
  }
}

// ================= Счёт =================
function openInvoice(order) {
  stopTimers();
  state.order = order;
  document.body.classList.remove('on-pos');
  renderTabbar();
  const returnTab = state.tab;
  back.show(() => go(returnTab));
  renderInvoice();
  // Показать счёт на экране гостя (если он подключён). Ошибку не показываем: экрана может и не быть.
  if (['owner', 'barista'].includes(state.role) && order.status === 'pending') {
    api('/display/show', { method: 'POST', body: { order_id: order.id } }).catch(() => {});
  }
  if (order.status === 'pending') {
    pollTimer = setInterval(pollOrder, 2000);
    tickTimer = setInterval(updateCountdown, 1000);
  }
}

// Отпечаток состояния: перерисовываем, только когда что-то поменялось.
// Подтверждения выше порога на экране не важны — иначе каждый новый блок перерисовывал бы счёт.
const sig = (o) => [o.status, o.phase, o.seen_zat, ...(o.payments || []).map((p) => Math.min(p.confirmations, o.min_conf))].join('|');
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
  if (!state.order) return stopTimers();
  try {
    const fresh = await api(`/orders/${state.order.id}`);
    if (sig(fresh) !== sig(state.order)) {
      const was = state.order.phase;
      state.order = fresh;
      if (fresh.status !== 'pending') stopTimers();
      if (fresh.status === 'paid') { haptic('success'); }
      else if (fresh.phase !== was) haptic('warning');
      renderInvoice();
    }
  } catch { /* сеть моргнула — попробуем на следующем тике */ }
}

function countdownText() {
  const left = Math.max(0, new Date(state.order.expires_at) - Date.now());
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  const o = state.order;
  if (o.phase === 'confirming') return `Платёж в сети · подтверждений ${minConfOf(o)} из ${o.min_conf}`;
  const head = o.phase === 'underpaid' ? 'Ждём доплату' : 'Ожидаем оплату';
  return `${head} · ${m}:${String(s).padStart(2, '0')}`;
}
function updateCountdown() {
  const el = $('#countdown');
  if (el && state.order?.status === 'pending') el.textContent = countdownText();
}

function paymentsHtml(o) {
  if (!o.payments?.length) return '';
  return `<div class="section-title">Поступления</div><div class="section">${o.payments.map((p) => `
    <button class="cell tap" data-copy="${esc(p.txid)}" data-label="txid скопирован">
      <div class="body"><div class="label">${esc(p.zec)} ZEC <span class="hint">· ${esc(p.pool)}${p.match === 'amount' ? ' · по сумме' : ''}</span></div>
      <div class="desc mono">${esc(short(p.txid, 10, 8))}</div></div>
      <span class="val">${p.confirmations ? `${p.confirmations} подтв.` : 'мемпул'}</span></button>`).join('')}</div>`;
}

function alertHtml(o) {
  const refund = (z, f) => `<div class="alert warn">${svg('wallet', 18)} Нужен возврат клиенту: <b>${esc(z)} ZEC</b> (≈ ${money(f)} по курсу счёта). Адрес отправителя в shielded-платеже не виден — спросите его у клиента.</div>`;
  const fx = o.fx_diff_fiat != null && Math.abs(o.fx_diff_fiat) >= 1
    ? ` По курсу на момент зачисления это ${money(o.paid_value_fiat)} (${o.fx_diff_fiat > 0 ? '+' : ''}${money(o.fx_diff_fiat)}).` : '';
  if (o.phase === 'paid_late') return `<div class="alert warn">${svg('clock', 18)} Деньги пришли после истечения счёта. Убедитесь, что клиент ещё ждёт заказ.${fx}</div>${o.overpaid_zat ? refund(o.overpaid_zec, o.overpaid_fiat) : ''}`;
  if (o.overpaid_zat) return refund(o.overpaid_zec, o.overpaid_fiat);
  if (o.phase === 'expired_partial' || o.phase === 'cancelled_paid') return refund(o.seen_zec, o.seen_fiat);
  return '';
}

function renderInvoice() {
  const o = state.order;
  const canAct = ['owner', 'barista'].includes(state.role);
  const itemsHtml = o.items.map((i) => `<div class="cell"><div class="body"><div class="label">${esc(i.name)} <span class="hint">× ${i.qty}</span></div></div><span class="val">${money(i.price_fiat * i.qty)}</span></div>`).join('');

  document.body.classList.add('on-invoice');
  const backBtn = inTg ? '' : `<button class="round sm light back" data-back aria-label="Назад">${svg('back', 22)}</button>`;
  if (o.status === 'paid') {
    const fresh = Date.now() - new Date(o.paid_at) < 20_000;
    const receipt = view(`
      ${backBtn}
      <div class="invoice paid-invoice">
        <section class="success">
          <div class="vault-wrap pearl">
            <div class="window" aria-hidden="true"></div>
            ${ui3d('vault', 'vault', fresh ? 'paid' : 'ready')}
            <div class="check">${svg('check', 30)}</div>
          </div>
          <h1 class="poster">Оплачено!</h1>
          <div class="amount pearl">${zecAmount(o.seen_zec)}<div class="fiat num">${money(o.total_fiat)} · ${esc(o.code)} · ${time(o.paid_at)}</div></div>
        </section>
        <section class="invoice-details">
          ${alertHtml(o)}
          <div class="section-title">Детали заказа</div>
          <div class="section">${itemsHtml}${o.tip_fiat ? `<div class="cell"><div class="body"><div class="label">Чаевые</div></div><span class="val">${money(o.tip_fiat)}</span></div>` : ''}</div>
          ${paymentsHtml(o)}
          <div class="privacy"><span class="shield-badge"><img src="/assets/fx/shield.webp" alt="" />Сумма и отправитель скрыты в блокчейне</span></div>
        </section>
      </div>
    `);
    receipt.addEventListener('click', onCopyClick);
    $('[data-back]', receipt)?.addEventListener('click', () => back.handler?.());
    if (canAct) main.set('Новый заказ', () => go('pos'));
    else main.hide();
    return;
  }

  const pending = o.status === 'pending';
  const ph = PHASE[o.phase] || PHASE.awaiting;
  const pill = pending ? countdownText() : ph.text;
  const payable = pending && o.phase !== 'confirming';
  const amountHtml = o.phase === 'underpaid'
    ? `${zecAmount(o.remaining_zec)}
       <div class="fiat">доплата ≈ ${money(o.remaining_fiat)} · получено ${esc(o.seen_zec)} из ${esc(o.amount_zec)} ZEC</div>
       <div class="fiat small">по курсу счёта 1 ZEC = ${money(o.rate)}</div>`
    : `${zecAmount(o.amount_zec)}
       <div class="fiat">${money(o.total_fiat)} · 1 ZEC = ${money(o.rate)}</div>
       <div class="fiat small">курс зафиксирован до ${time(o.expires_at)}</div>`;
  const hint = o.phase === 'confirming'
    ? 'Платёж уже в сети. Ждём подтверждение блоком — обычно 1–2 минуты.'
    : o.phase === 'underpaid'
      ? 'QR содержит сумму доплаты и тот же код заказа.'
      : 'Отсканируйте в Zashi, Zingo или Ywallet. Сумма и memo подставятся сами.';
  const el = view(`
    ${backBtn}
    <div class="invoice">
      <section class="payment">
      <div class="center"><span class="pill ${ph.pill}"><i class="dot"></i><span id="countdown">${pill}</span></span></div>
      <div class="amount pearl">${amountHtml}</div>
      <div class="cluster pay-cluster" aria-hidden="true">${prop('velvet_trees', 'c-tree')}${prop('gift_zec', 'c-gift float d3')}${prop('chrome_star', 'c-star float')}${prop('candy_cane', 'c-cane float d2')}${prop('snowflake', 'c-flake float d2')}${prop('zec_coin', 'c-coin float')}</div>
      <div class="qr-bubble pearl bubble">
        <div class="qr-card ${payable ? '' : 'dim'}"><img src="${o.qr}" alt="QR-код оплаты" /></div>
        <p>${hint}</p>
      </div>
      ${prop('mascot_peek', 'mascot-peek till-peek')}
      </section>
      <section class="invoice-details">
      ${alertHtml(o)}
      <div class="actions">
        <a class="pill-w" href="${esc(o.payment_uri)}">${svg('wallet', 20)}В кошельке</a>
        <button class="pill-w" data-copy="${esc(o.payment_uri)}" data-label="Ссылка на оплату скопирована">${svg('link', 20)}Ссылка</button>
        <button class="pill-w" data-copy="${esc(o.address)}" data-label="Адрес скопирован">${svg('copy', 20)}Адрес</button>
      </div>
      <div class="section">
        <button class="cell tap" data-copy="${esc(o.code)}"><div class="body"><div class="label">Заказ</div></div><span class="val"><b>${esc(o.code)}</b></span></button>
        <button class="cell tap" data-copy="${esc(o.memo)}"><div class="body"><div class="label">Memo</div><div class="desc">${esc(o.memo)}</div></div></button>
        ${itemsHtml}
        ${o.tip_fiat ? `<div class="cell"><div class="body"><div class="label">Чаевые</div></div><span class="val">${money(o.tip_fiat)}</span></div>` : ''}
      </div>
      ${paymentsHtml(o)}
      ${payable && canAct ? `<div class="section" style="margin-top:12px">
        ${state.me.cafe.provider === 'mock' ? `
          <button class="cell action" data-sim="full">${svg('flask', 18)} Демо: клиент оплатил${o.phase === 'underpaid' ? ' остаток' : ''}</button>
          ${o.phase === 'awaiting' ? `<button class="cell action" data-sim="under">${svg('flask', 18)} Демо: недоплата (половина)</button>
          <button class="cell action" data-sim="nomemo">${svg('flask', 18)} Демо: оплата без memo</button>` : ''}` : ''}
        <button class="cell danger" data-cancel>Отменить заказ</button>
      </div>` : ''}
      </section>
    </div>
  `);

  el.addEventListener('click', async (e) => {
    if (onCopyClick(e)) return;
    if (e.target.closest('[data-back]')) return back.handler?.();
    const sim = e.target.closest('[data-sim]');
    if (sim) {
      try {
        state.order = await api(`/orders/${o.id}/simulate`, { method: 'POST', body: { kind: sim.dataset.sim } });
        haptic('tap');
        renderInvoice();
      } catch (err) { toast(err.message); }
    }
    if (e.target.closest('[data-cancel]')) {
      const ok = await confirmDialog('Отменить заказ?');
      if (!ok) return;
      try {
        state.order = await api(`/orders/${o.id}/cancel`, { method: 'POST' }).then(() => api(`/orders/${o.id}`));
        api('/display/show', { method: 'POST', body: { order_id: null } }).catch(() => {});
        stopTimers();
        renderInvoice();
      } catch (err) { toast(err.message); }
    }
  });

  if (!payable && canAct) main.set('Новый заказ', () => go('pos'));
  else main.hide();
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
async function renderOrders() {
  const filters = [['', 'Все'], ['pending', 'Ожидают'], ['paid', 'Оплачены']];
  const head = `${topbar(state.role === 'barista' ? 'Заказы смены' : 'Все заказы')}
    <div class="segmented">${filters.map(([v, l]) => `<button data-f="${v}" class="${v === state.ordersFilter ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  view(`${head}<div class="splash" style="padding-top:12vh"><div class="spinner"></div></div>`);
  let list;
  try {
    list = await api(`/orders?limit=100${state.ordersFilter ? `&status=${state.ordersFilter}` : ''}`);
  } catch (e) {
    return view(`${head}<div class="empty"><div class="e">${svg('alert', 42)}</div>${esc(e.message)}</div>`);
  }
  if (state.tab !== 'orders') return;
  const el = view(`${head}
    ${list.length ? `<div class="section">${list.map((o) => `
      <button class="cell icon" data-open="${o.id}">
        <span class="ico ${(PHASE[o.phase] || PHASE.awaiting).pill}">${(PHASE[o.phase] || PHASE.awaiting).ico}</span>
        <div class="body"><div class="label">${esc(o.code)}${o.source === 'self' ? ' <span class="tag">самозаказ</span>' : ''}${o.tip_fiat ? ` <span class="tag violet">чаевые ${money(o.tip_fiat)}</span>` : ''}</div><div class="desc">${dateTime(o.created_at)}${['awaiting', 'paid', 'expired', 'cancelled'].includes(o.phase) ? '' : ` · ${PHASE[o.phase].text.toLowerCase()}`}</div></div>
        <span class="val"><b>${money(o.total_fiat)}</b>${esc(o.amount_zec)} ZEC</span>
      </button>`).join('')}</div>` : `<div class="empty"><div class="e">${svg('receipt', 42)}</div>Заказов пока нет</div>`}
  `);
  el.addEventListener('click', async (e) => {
    const f = e.target.closest('[data-f]');
    if (f) {
      state.ordersFilter = f.dataset.f;
      haptic('select');
      return renderOrders();
    }
    const b = e.target.closest('[data-open]');
    if (b) {
      haptic('tap');
      try { openInvoice(await api(`/orders/${b.dataset.open}`)); } catch (err) { toast(err.message); }
    }
  });
}

// ================= Выручка =================
async function renderReport() {
  const periods = [[1, 'Сегодня'], [7, '7 дней'], [30, '30 дней']];
  const head = `${topbar('Выручка')}
    <div class="segmented">${periods.map(([d, l]) => `<button data-d="${d}" class="${d === state.reportDays ? 'on' : ''}">${l}</button>`).join('')}</div>`;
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
      <div class="cap">Поступило в ZEC</div>
      <div class="big">${money(rep.summary.fiat)}</div>
      <div class="row"><span>${esc(rep.summary.zec)} ZEC</span><span>${rep.summary.orders} заказ(ов)</span></div>
      ${Math.abs(rep.summary.fx_diff) >= 1 ? `<div class="row"><span>Курсовая разница</span><span>${rep.summary.fx_diff > 0 ? '+' : ''}${money(rep.summary.fx_diff)}</span></div>` : ''}
    </div>
    ${state.reportDays > 1 && rep.byDay.length ? `<div class="section-title">По дням</div>
      <div class="section"><div class="bars">${rep.byDay.map((d) => `<div title="${d.day}: ${money(d.fiat)}" style="height:${(d.fiat / maxDay) * 100}%"></div>`).join('')}</div></div>` : ''}
    <div class="section-title">Позиции</div>
    <div class="section">${rep.byItem.length ? rep.byItem.map((i) => `
      <div class="cell icon"><span class="ico">${iconHtml(i, esc, 'mini')}</span><div class="body"><div class="label">${esc(i.name)}</div><div class="desc">${i.qty} шт.</div></div><span class="val"><b>${money(i.fiat)}</b></span></div>`).join('') : '<div class="cell hint">Продаж за период нет</div>'}
    </div>
    ${rep.attention.length ? `<div class="section-title">Требуют внимания</div>
    <div class="section">${rep.attention.map((o) => `
      <button class="cell icon" data-open="${o.id}"><span class="ico">${PHASE[o.phase].ico}</span>
        <div class="body"><div class="label">${esc(o.code)} · ${esc(PHASE[o.phase].text.toLowerCase())}</div>
        <div class="desc">${o.overpaid_zat ? `переплата ${esc(o.overpaid_zec)} ZEC` : `получено ${esc(o.seen_zec)} из ${esc(o.amount_zec)} ZEC`}</div></div>
        <span class="val">${dateTime(o.created_at)}</span></button>`).join('')}</div>` : ''}
    ${rep.unmatched.length ? `<div class="section-title">Без привязки к заказу</div>
    <div class="section">${rep.unmatched.map((p) => `
      <button class="cell tap" data-copy="${esc(p.txid)}" data-label="txid скопирован"><div class="body"><div class="label">${esc(p.zec)} ZEC</div>
        <div class="desc">memo: ${esc(p.memo || '—')}</div></div><span class="val">${dateTime(p.seen_at)}</span></button>`).join('')}</div>
    <p class="section-foot">Пришли без кода заказа и не совпали по сумме. Например, чаевые или ошибка клиента.</p>` : ''}
    <div class="section-title">Платежи</div>
    <div class="section">${rep.payments.slice(0, 50).map((p) => `
      <button class="cell tap" data-copy="${esc(p.txid)}" data-label="txid скопирован"><div class="body"><div class="label">${esc(p.code)}</div><div class="desc mono">${esc(short(p.txid, 10, 6))}</div></div>
      <span class="val"><b>${money(p.total_fiat)}</b>${dateTime(p.paid_at)}</span></button>`).join('') || '<div class="cell hint">Пока пусто</div>'}
    </div>
    <div class="section" style="margin-top:12px"><button class="cell action" data-csv>${svg('download', 18)} Выгрузить CSV</button></div>
    <p class="section-foot">Суммы считаются по зачисленным платежам. Сверить их с блокчейном можно по ключу просмотра.</p>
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
      try { openInvoice(await api(`/orders/${op.dataset.open}`)); } catch (err) { toast(err.message); }
      return;
    }
    if (e.target.closest('[data-csv]')) {
      try {
        const res = await api(`/report.csv?days=${state.reportDays}`, { raw: true });
        const url = URL.createObjectURL(await res.blob());
        Object.assign(document.createElement('a'), { href: url, download: `zecbrew-${state.reportDays}d.csv` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) { toast(err.message); }
    }
  });
}

// ================= Ключ просмотра =================
async function renderKey() {
  const { ufvk, qr } = await api('/viewing-key').catch((e) => ({ error: e.message }));
  const el = view(`${topbar('Ключ просмотра')}
    <div class="section-title">Unified Full Viewing Key</div>
    ${ufvk ? `
      <div class="qr-card" style="width:min(64vw,240px)"><img src="${qr}" alt="QR ключа просмотра" /></div>
      <div class="section"><button class="cell tap" data-copy="${esc(ufvk)}" data-label="Ключ скопирован"><div class="body mono">${esc(ufvk)}</div></button></div>
      <p class="section-foot">Импортируйте ключ в кошелёк в режиме «только просмотр». Вы увидите все поступления кофейни, но потратить средства с ним нельзя.</p>`
    : `<div class="empty"><div class="e">${svg('key', 42)}</div>Владелец ещё не добавил ключ просмотра</div>`}
  `);
  el.addEventListener('click', onCopyClick);
}

// ================= Настройки (владелец) =================
async function renderSettings() {
  const [staff, menu, key, zs, disp] = await Promise.all([
    api('/staff'), api('/menu?all=1'), api('/viewing-key'), api('/zcash/status').catch(() => ({})),
    api('/display').catch(() => ({})),
  ]);
  const rt = await api('/rate').catch(() => ({ sources: {}, dropped: [] }));
  if (state.tab !== 'settings') return;
  const roleName = { owner: 'Владелец', barista: 'Бариста', accountant: 'Бухгалтер' };
  const c = state.me.cafe;
  const el = view(`${topbar('Настройки')}
    <div class="section-title">Команда</div>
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

    <div class="section-title">Меню</div>
    <div class="section">
      ${menu.map((m) => `<div class="cell icon" data-item="${m.id}"><span class="ico">${iconHtml(m, esc, 'mini')}</span>
        <div class="body"><div class="label">${esc(m.name)}</div><div class="desc">${esc(m.category)}</div></div>
        <input class="price" type="number" min="1" step="1" value="${m.price_fiat}" data-price aria-label="Цена" />
        <input type="checkbox" class="switch" data-active ${m.active ? 'checked' : ''} aria-label="В продаже" /></div>`).join('')}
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

    <div class="section-title">Курс ZEC</div>
    <div class="section">
      <div class="cell"><div class="body">Курс в счетах</div><span class="val"><b>${rt.rate ? money(rt.rate) : '—'}</b></span></div>
      ${rt.mode === 'fixed' ? '<div class="cell"><div class="body">Режим</div><span class="val">Фиксированный (ZEC_RATE)</span></div>' : `
      ${Object.entries(rt.sources).map(([n, v]) => `<div class="cell"><div class="body">${esc(n)}</div><span class="val">${money(v)}</span></div>`).join('')}
      ${rt.dropped.length ? `<div class="cell"><div class="body">Отброшены (расхождение)</div><span class="val">${esc(rt.dropped.join(', '))}</span></div>` : ''}
      <div class="cell"><div class="body">Обновлён</div><span class="val">${rt.updatedAt ? time(rt.updatedAt) : '—'}${rt.fresh ? '' : ' · устарел'}</span></div>
      ${rt.markupPct ? `<div class="cell"><div class="body">Наценка на волатильность</div><span class="val">${rt.markupPct}%</span></div>` : ''}`}
    </div>
    <p class="section-foot">Медиана источников, обновление раз в минуту. Курс фиксируется в каждом счёте на время его жизни.</p>

    <div class="section-title">Приём платежей</div>
    <div class="section">
      <div class="cell"><div class="body">Сеть</div><span class="val">${c.network === 'main' ? 'Mainnet' : 'Testnet'}</span></div>
      <div class="cell"><div class="body">Проверка оплат</div><span class="val">${{ rpc: 'Узел (RPC)', devtool: 'View-only кошелёк', mock: 'Демо (mock)' }[c.provider] || esc(c.provider)}</span></div>
      ${zs.lightwalletd ? `<div class="cell"><div class="body">lightwalletd</div><span class="val mono">${esc(zs.lightwalletd)}</span></div>` : ''}
      <div class="cell"><div class="body">Подтверждений до «оплачен»</div><span class="val">${zs.minConf}</span></div>
      <div class="cell"><div class="body">Состояние</div><span class="val">${zs.lastError
        ? `<span style="color:var(--danger)">${svg('alert', 16)} ${esc(zs.lastError.slice(0, 80))}</span>`
        : zs.lastSyncAt ? `${svg('check', 16)} Блок ${zs.tip ?? '—'} · ${time(zs.lastSyncAt)}` : '…'}</span></div>
      <button class="cell tap" data-copy="${esc(c.address)}" data-label="Адрес скопирован"><div class="body"><div class="label">Адрес</div><div class="desc mono">${esc(short(c.address, 16, 10))}</div></div></button>
    </div>
    <p class="section-foot">Адрес и узел задаются в .env на сервере. Спенд-ключ на сервере не хранится.</p>

    <div class="section-title">Экран гостя и самозаказ</div>
    <div class="section guest-links">
      ${disp.order_qr ? `<div class="cell guest-qr"><img src="${disp.order_qr}" alt="QR самозаказа" />
        <div class="body"><div class="label">QR на столик</div><div class="desc" style="white-space:normal">Гость сканирует камерой, выбирает напиток в 3D и сам платит ZEC. Заказ появится во вкладке «Заказы».</div></div></div>` : ''}
      <button class="cell action" data-guest>${svg('monitor', 18)} Открыть экран у кассы</button>
      <button class="cell tap" data-copy="${esc(disp.display_url)}" data-label="Ссылка экрана скопирована"><div class="body"><div class="label">Ссылка экрана у кассы</div><div class="desc mono">${esc(short(disp.display_url, 30, 6))}</div></div></button>
      <button class="cell tap" data-copy="${esc(disp.order_url)}" data-label="Ссылка самозаказа скопирована"><div class="body"><div class="label">Ссылка самозаказа</div><div class="desc mono">${esc(short(disp.order_url, 30, 6))}</div></div></button>
      <button class="cell danger" data-rotate>Сменить ссылки (старые перестанут работать)</button>
    </div>
    <p class="section-foot">Экран гостя открывается без входа в Telegram по секретной ссылке. Он видит только текущий счёт: позиции, сумму и QR.</p>

    <div class="section-title">Ключ просмотра для бухгалтера</div>
    <div class="section"><div class="cell"><textarea id="ufvk" placeholder="uview1… или uviewtest1…">${esc(key.ufvk || '')}</textarea></div>
      <button class="cell action" data-savekey>Сохранить ключ</button></div>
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
    if (e.target.closest('[data-savekey]')) {
      try {
        await api('/viewing-key', { method: 'PUT', body: { ufvk: $('#ufvk').value } });
        haptic('success');
        toast('Ключ сохранён');
      } catch (err) { haptic('error'); toast(err.message); }
    }
  });
  el.addEventListener('change', async (e) => {
    const row = e.target.closest('[data-item]');
    if (!row) return;
    const body = e.target.matches('[data-price]') ? { price_fiat: Number(e.target.value) } : { active: e.target.checked };
    try {
      await api(`/menu/${row.dataset.item}`, { method: 'PUT', body });
      state.menu = await api('/menu');
      haptic('select');
      toast('Сохранено');
    } catch (err) { toast(err.message); }
  });
  const submit = (id, path) => $(id).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(path, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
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
  main.hide();
  back.hide();
  try {
    state.me = await api('/me');
  } catch (e) {
    $('#workspace').hidden = true;
    return view(`<div class="empty"><div class="e">${svg('cup', 42)}</div>${esc(e.message)}</div>`);
  }
  state.role = state.me.role;
  state.fiat = state.me.cafe.fiat;
  renderDevbar();
  if (!state.role) {
    renderTabbar();
    return view(`<div class="empty"><img src="/assets/logo.png" alt="" style="width:88px;margin:0 auto 16px" />
      <b>Вы пока не в команде</b><br/>Ваш Telegram ID: <span class="mono">${state.me.user.id}</span><br/>Передайте его владельцу кофейни.</div>`);
  }
  state.menu = await api('/menu').catch(() => []);
  go(tabsForRole()[0]);
}

boot();
