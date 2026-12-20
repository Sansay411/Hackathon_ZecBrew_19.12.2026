// Guest and countertop views use public endpoints only. Never bootstrap a staff session.
import { iconHtml, iconName, ui3d, svg, initTelegram } from '/icons.js';
import { matchTelegramChrome } from '/ui/chrome.js';
import { configureFullscreen } from '/fullscreen.js';
import { countUp, bump, fly, assembleQR, chime, printReceipt } from '/ui/motion.js';

const $ = (selector, el = document) => el.querySelector(selector);
const app = $('#app');
const qs = new URLSearchParams(location.search);
const TOKEN = qs.get('t') || '';
const selfOrder = qs.get('mode') === 'order';
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const storageKey = 'zb.self';
const tillScope = new URL(window.TILL || location.origin, location.origin).origin;
let viewGeneration = 0, attempt = null;
const telegramContext = () => !!(tg?.initData || window.TelegramWebviewProxy || /(?:^|[#?&])tgWebApp(?:Data|Version|Platform)=/.test(location.hash + location.search));
const ownerScope = () => telegramContext() ? 'tma:' + (tg?.initDataUnsafe?.user?.id ?? 'loading') : 'browser';
// Fingerprint the ordering link rather than storing it alongside retry data.
const scopeReady = (async () => {
  if (globalThis.crypto?.subtle) {
    try {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tillScope + '\n' + TOKEN));
      return [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, '0')).join('');
    } catch { /* use this history entry instead */ }
  }
  // LAN HTTP may not expose SubtleCrypto. A non-secret per-navigation ID survives reload
  // without persisting the table token or accidentally retrying under a different link.
  try { const state = history.state || {}; if (state.zbGuestView) return state.zbGuestView;
    const id = newRequestId(); history.replaceState({ ...state, zbGuestView: id }, ''); return id;
  } catch { return null; } // In-memory retry is still available when storage is blocked.
})();
function tabRead(key) { try { return JSON.parse(sessionStorage.getItem(key) || 'null'); } catch { return null; } }
function tabWrite(key, value) { try { if (value == null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* private browser */ } }
function setAttempt(value) { attempt = value; tabWrite('zb.guest.checkout', value); }
function newRequestId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map(n => n.toString(16).padStart(2, '0')).join('');
}
function retryScreen(auth = false) {
  if (auth && attempt) setAttempt({ ...attempt, needsAuth: true });
  const title = auth ? tr('Откройте Mini App заново', 'Reopen the Mini App') : tr('Проверить мой заказ', 'Recover my order');
  const hint = auth ? tr('Сеанс Telegram истёк. Откройте Mini App из чата с ботом, чтобы подтвердить аккаунт.', 'Your Telegram session expired. Reopen the Mini App from the bot chat to sign in again.')
    : tr('Ответ кассы не получен. Повтор вернёт тот же счёт, если он был создан.', 'The till did not answer. Retry to retrieve the same invoice if it was created.');
  screen('recover', header() + `<section class="guest-center"><h1>${title}</h1><p>${hint}</p>
    <button class="action" data-resume>${tr('Проверить заказ', 'Check order')}</button>
    <button class="qr-toggle" data-abandon>${tr('Оставить этот запрос и вернуться в меню', 'Leave this request and return to menu')}</button></section>`);
}
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const encode = encodeURIComponent;
const currency = { kzt: '₸', usd: '$', rub: '₽', eur: '€' };
const cart = new Map();
let cafe, rate, order, saved, tg, toastTimer, rotation, pollTimer, lastSignature;
let menu = [], category = null, index = 0, tip = 0, step = '', busy = false, polling = false;
let paymentStale = false, visibilityGeneration = 0;
let qrOpen = false, orderingOpen = true;
let en = qs.get('lang') === 'en';
if (!qs.has('lang')) {
  try { en = sessionStorage.getItem('zb.guest.language') === 'en'; } catch { /* storage disabled */ }
}
let paused = motion.matches;
const tr = (ru, english) => en ? english : ru;
const terms = new Map(Object.entries({
  'Кофе':'Coffee', 'Не кофе':'Other drinks', 'Еда':'Food', 'Эспрессо':'Espresso',
  'Американо':'Americano', 'Капучино':'Cappuccino', 'Латте':'Latte', 'Флэт уайт':'Flat white',
  'Раф':'Raf', 'Матча латте':'Matcha latte', 'Какао':'Cocoa', 'Круассан':'Croissant', 'Чизкейк':'Cheesecake',
}));
const labelText = value => en ? terms.get(value) || value : value;
const label = value => esc(labelText(value));
const format = (value, digits = 2) => Number(value).toLocaleString(tr('ru-RU', 'en-US'), { maximumFractionDigits: digits });
const money = (value, fiat = cafe.fiat) => `${format(value)} ${esc(currency[fiat] || fiat?.toUpperCase())}`;
const unit = () => (order?.network || cafe?.network) === 'test' ? 'TAZ' : (order?.network || cafe?.network) === 'main' ? 'ZEC' : 'Zcash';
const estimate = sum => rate > 0 ? `≈ ${format(sum / rate, 6)} ${unit()}` : '';
const items = () => category === null ? menu : menu.filter(m => m.category === category);
const qty = m => cart.get(m.id) || 0;
const pad = n => String(n).padStart(2, '0');
const total = () => menu.reduce((sum, m) => sum + qty(m) * m.price_fiat, 0);
const count = () => [...cart.values()].reduce((n, q) => n + q, 0);
const gratuity = (pct = tip) => Math.round(total() * pct / 100);
const live = () => order?.status === 'pending';
const confirming = () => live() && order.phase === 'confirming';
// A seen transfer is not yet a receipt or permission to collect an order.
const arrived = o => o?.status === 'paid';
const hasQr = o => o?.payment_ready !== false && Boolean(o?.qr);
const remainingTime = () => Math.max(0, Math.ceil((Date.parse(order?.expires_at) - Date.now()) / 1000)) || 0;
const clock = () => `${Math.floor(remainingTime() / 60)}:${pad(remainingTime() % 60)}`;

document.body.classList.add(selfOrder ? 'mode-order' : 'mode-display');
function toast(msg) {
  $('#toast').textContent = msg;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3300);
}

function vibrate(success = false) {
  try {
    if (tg?.HapticFeedback) {
      if (success) tg.HapticFeedback.notificationOccurred('success');
      else tg.HapticFeedback.impactOccurred('light');
    } else navigator.vibrate?.(10);
  } catch { /* optional hardware */ }
}

function syncTelegram() {
  if (!tg?.BackButton || !selfOrder) return;
  try {
    if (step === 'cart' && !busy) tg.BackButton.show();
    else tg.BackButton.hide();
  } catch { /* old Telegram */ }
}

// Slow or unsupported Telegram clients must not block access to the web menu.
const telegramReady = initTelegram().then(webApp => {
  if (!webApp) return;
  tg = webApp;
  tg.ready?.();
  tg.expand?.();
  if (selfOrder && tg.initData) {
    if (tg.isVersionAtLeast?.('7.7')) tg.disableVerticalSwipes?.();
    configureFullscreen(tg);
  }
  tg.BackButton?.onClick?.(() => { if (step === 'cart' && !busy) renderMenu(); });
  syncTelegram();
  matchTelegramChrome(tg, 'guest');
  // The bridge can load after the invoice is already on screen.
  if (step === 'pay' && order) renderInvoice();
  if (selfOrder && tg.initData && !saved && !attempt && ['menu', 'auth'].includes(step)) void boot();
}).catch(() => {});

async function api(path, body, key) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), body ? 30000 : 9000);
  try {
    const headers = { 'x-display-token': TOKEN };
    if (path.startsWith('/orders/') && (key || saved)) headers['x-order-key'] = key || saved.key;
    if (body) headers['content-type'] = 'application/json';
    // Signed Telegram data lets the café limit unpaid invoices per person, not per link.
    if (body && tg?.initData) headers.authorization = `tma ${tg.initData}`;
    const res = await fetch(`${window.TILL || ''}/api/public${path}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
    });
    if (!res.ok) throw Object.assign(new Error(), { status: res.status, reason: (await res.json().catch(() => ({}))).reason });
    return await res.json();
  } finally { clearTimeout(timer); }
}

function notice(active) {
  const el = $('#connection');
  el.hidden = !active;
  el.textContent = !active ? '' : tr('Связь прервалась. Проверяем статус…', 'Reconnecting to check status…');
}

// Never leave a payable QR visible after losing the current invoice state.
function suspendPayment() {
  if (!live() || paymentStale) return;
  paymentStale = true;
  renderInvoice();
}

// Reuse the active control when refreshing counts and filters; keep touch scroll position.
function screen(name, html, dock = '') {
  clearInterval(rotation);
  const current = step === name;
  const active = current && document.activeElement?.closest('button');
  const listY = current && $('#rail')?.scrollTop;
  const top = current ? window.scrollY : 0;
  if (!current) $('#toast').classList.remove('show');
  step = document.body.dataset.step = name;
  document.documentElement.lang = tr('ru', 'en');
  document.title = `${cafe?.name || 'ZecBrew'} · ${selfOrder ? tr('Заказ', 'Order') : tr('Витрина', 'Display')}`;
  app.innerHTML = `<div class="guest-page ${name}${current ? '' : ' enter'}">${html}${dock ? `<div class="guest-dock">${dock}</div>` : ''}</div>`;
  if (listY && $('#rail')) $('#rail').scrollTop = listY;
  if (active) {
    const data = JSON.stringify(active.dataset);
    const next = [...app.querySelectorAll('button')].find(b => !b.disabled && JSON.stringify(b.dataset) === data);
    (next || app).focus({ preventScroll: true });
  } else if (!current) app.focus({ preventScroll: true });
  window.scrollTo(0, top);
  syncTelegram();
}

function renderError(status) {
  clearTimeout(pollTimer);
  notice(false);
  const link = status === 403 || (!TOKEN && !saved && !tabRead(storageKey));
  const msg = link
    ? tr('Отправьте /start в чате с ботом или попросите у баристы новый QR-код.', 'Send /start in the bot chat or ask the barista for a new QR code.')
    : tr('Проверьте соединение и попробуйте снова.', 'Check your connection and try again.');
  screen('error', `<section class="guest-center">
    <img src="/assets/logo.png" width="72" height="72" alt="ZecBrew">
    <h1>${link ? tr('Нужна новая ссылка', 'New link needed') : tr('Нет связи с кафе', 'Café unavailable')}</h1>
    <p>${msg}</p>
    ${link ? '' : `<button data-retry class="action">${svg('refresh', 18)} ${tr('Повторить', 'Try again')}</button>`}
  </section>`);
}

function header(back = false) {
  return `<header class="guest-head">
    ${back ? `<button class="circle" data-back aria-label="${tr('Назад к меню','Back to menu')}">${svg('back')}</button>`
      : '<img src="/assets/brand-mark.svg" alt="" width="36" height="36">'}
    <strong>${esc(cafe.name)}</strong>
    ${selfOrder && !back ? `<button class="circle mine" data-mine aria-label="${tr('Мои заказы', 'My orders')}">${svg('receipt')}</button>` : ''}
    <button class="language" data-lang aria-label="${tr('Switch to English', 'Переключить на русский')}">${tr('EN','RU')}</button>
  </header>`;
}

function emptyMenu() {
  return `<div class="guest-center">${svg('cup', 42)}
    <h1>${tr('Пока нет позиций', 'No items yet')}</h1>
    <p>${tr('Уточните у баристы, что есть в наличии.', 'Ask the barista what’s available.')}</p>
    ${selfOrder ? `<button data-retry class="action">${svg('refresh', 18)} ${tr('Обновить меню', 'Refresh menu')}</button>` : ''}
  </div>`;
}

function product(m, stage, direction = 1, length = 1) {
  const name = iconName(m) || (m.category === 'Еда' ? 'croissant' : 'cappuccino');
  const model = ui3d(name, 'sculpture', stage).replace('aria-hidden=',
    `data-direction="${direction}" data-order="${esc(order?.code)}" aria-hidden=`);
  return `<div id="portal" class="portal" data-recipe="${esc(name)}">
    <div class="plinth" aria-hidden="true"></div>
    ${model}
    ${length > 1 ? `<button class="circle prev" data-prev aria-label="${tr('Предыдущая позиция', 'Previous item')}">${svg('back')}</button>
      <button class="circle next" data-next aria-label="${tr('Следующая позиция', 'Next item')}">${svg('back')}</button>` : ''}
  </div>`;
}

function feature(direction) {
  const list = items(), m = list[index];
  const pause = !selfOrder && list.length > 1 ? `<button data-pause aria-label="${paused ? tr('Запустить показ', 'Play carousel') : tr('Приостановить показ','Pause carousel')}">
    <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18" fill="currentColor"><path d="${paused ? 'M6 3v18l15-9z' : 'M5 4h5v16H5zm9 0h5v16h-5z'}"/></svg></button>` : '';
  return `<section class="feature">
    <div class="eyebrow"><span>${label(m.category)}</span>${pause}<span class="folio">${pad(index + 1)} <i></i> ${pad(list.length)}</span></div>
    ${product(m, selfOrder ? 'menu' : 'showcase', direction, list.length)}
    <div class="description" aria-live="${selfOrder ? 'polite' : 'off'}">
      <h2>${label(m.name)}</h2>
      <div><b>${money(m.price_fiat)}</b><small>${estimate(m.price_fiat)}</small></div>
    </div>
  </section>`;
}

function showcase(direction = 1) {
  screen('showcase', header() + (!menu.length ? emptyMenu() : `<div class="show-layout">
    <section class="introduction">
      <h1>${tr('Кофе за Zcash', 'Coffee for Zcash')}</h1>
      <p>${tr('Здесь появится QR вашего заказа.', 'Your payment QR will appear here.')}</p>
    </section>
    ${feature(direction)}
  </div>`));
  attachSwipe();
  if (!paused && menu.length > 1) {
    rotation = setInterval(() => {
      if (!document.hidden) advance(1);
    }, 7000);
  }
}

function advance(dir) {
  if (!['menu', 'showcase'].includes(step) || items().length < 2) return;
  index = (index + dir + items().length) % items().length;
  if (selfOrder) { vibrate(); renderMenu(dir); } else showcase(dir);
}

function stepper(m, inCart = false) {
  const action = d => inCart ? `data-line="${m.id}" data-d="${d}"` : d === 1 ? 'data-add' : 'data-sub';
  return `<div class="quantity">
    <button ${action(-1)} aria-label="${tr('Убрать','Remove')} ${label(m.name)}">${svg('minus',18)}</button>
    <b>${qty(m)}</b>
    <button ${action(1)} aria-label="${tr('Добавить','Add')} ${label(m.name)}" ${qty(m) >= 20 ? 'disabled' : ''}>${svg('plus',18)}</button>
  </div>`;
}

function renderClosed() {
  screen('closed', `${header()}<section class="guest-center">${svg('lock', 42)}
    <h1>${tr('Самозаказ выключен', 'Self-order is off')}</h1>
    <p>${tr('Закажите у баристы.', 'Please order at the counter.')}</p></section>`);
}

function renderMenu(direction = 1) {
  if (!orderingOpen) return renderClosed();
  if (!menu.length) return screen('menu', header() + emptyMenu());
  const list = items(), selected = list[index];
  const categories = [null, ...new Set(menu.map(m => m.category))];
  const tab = c => `<button data-cat="${esc(c ?? 'Все')}" ${c === null ? 'data-all' : ''} aria-pressed="${category === c}">${c === null ? tr('Все','All') : label(c)}</button>`;
  const row = (m, i) => `<button data-i="${i}" class="tile ${index === i ? 'on' : ''}" aria-pressed="${index === i}">
    ${iconHtml(m, esc)}<span>${label(m.name)}${qty(m) ? `<small>× ${qty(m)}</small>` : ''}</span>
    <b>${money(m.price_fiat)}</b>
  </button>`;
  const add = qty(selected)
    ? stepper(selected)
    : `<button class="action" data-add>${svg('plus',20)} ${tr('Добавить', 'Add')}${!cart.size ? `<span>${money(selected.price_fiat)}</span>` : ''}</button>`;
  const bag = cart.size ? `<button class="action bag" data-cart aria-label="${tr('Корзина', 'Cart')}: ${count()} · ${money(total())}">
    ${svg('bag',20)} <span>${count()}</span> ${money(total())}</button>` : '';
  screen('menu', `${header()}
    <div class="browse">
      ${feature(direction)}
      <section class="selection">
        <h1>${tr('Меню','Menu')}</h1>
        <div class="categories" role="group" aria-label="${tr('Категории', 'Categories')}">${categories.map(tab).join('')}</div>
        <div id="rail">${list.map(row).join('')}</div>
      </section>
    </div>`, add + bag);

  const filter = $('.categories [aria-pressed=true]');
  filter.parentElement.scrollLeft = filter.offsetLeft - (filter.parentElement.clientWidth - filter.offsetWidth) / 2;
  revealSelected();
  attachSwipe();
}

function revealSelected() {
  const rail = $('#rail');
  if (!rail) return;
  const selectedRow = $('.on', rail);
  const y = selectedRow.offsetTop;
  if (y < rail.scrollTop || y + selectedRow.offsetHeight > rail.scrollTop + rail.clientHeight) {
    rail.scrollTop = y - (rail.clientHeight - selectedRow.offsetHeight) / 2;
  }
}
window.addEventListener('resize', revealSelected, { passive: true });

function attachSwipe() {
  const portal = $('#portal');
  if (!portal) return;
  let start;
  portal.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0 || e.target.closest('button')) return;
    start = e.clientX;
    portal.setPointerCapture(e.pointerId);
  };
  portal.onpointercancel = () => { start = null; };
  portal.onpointerup = e => {
    if (!e.isPrimary || start == null) return;
    const dx = e.clientX - start;
    start = null;
    if (Math.abs(dx) > 45) advance(dx < 0 ? 1 : -1);
  };
}

function changeQuantity(m, delta) {
  if (delta > 0 && !qty(m) && cart.size >= 20) {
    return toast(tr('В заказе может быть до 20 разных позиций.', 'Up to 20 different items per order.'));
  }
  const n = Math.min(20, qty(m) + delta);
  if (n > 0) cart.set(m.id, n); else cart.delete(m.id);
  if (!cart.size) tip = 0;
  vibrate();
  const was = total() - delta * m.price_fiat;
  const photo = delta > 0 && step === 'menu' ? $('#rail .tile.on img') : null;
  if (step === 'cart' && cart.size) {
    renderCart();
    countUp($('.grand-total div'), was + gratuity(), 450);
  } else {
    renderMenu();
    const bag = $('.action.bag');
    if (photo && bag) fly($('#rail .tile.on img'), bag);
    else bump(bag);
  }
  $('#toast').textContent = `${labelText(m.name)} · ${n}`;
}

function renderCart() {
  const sum = total() + gratuity();
  const lines = menu.filter(qty).map(m => `<div class="item-line">
    ${iconHtml(m, esc)}<div>${label(m.name)}<small>${money(m.price_fiat * qty(m))}</small></div>${stepper(m, true)}
  </div>`).join('');
  const tips = [0, 5, 10, 15].map(p => `<button data-tip="${p}" aria-pressed="${tip === p}">
    ${p ? p + '%' : tr('Без','None')}<small>${money(gratuity(p))}</small></button>`).join('');
  screen('cart', `${header(true)}
    <div class="review">
      <h1>${tr('Ваш заказ','Your order')} <sup>${count()}</sup></h1>
      <section aria-label="${tr('Состав заказа','Order items')}">${lines}</section>
      <h2>${tr('Чаевые бариста','Tip your barista')}</h2>
      <div class="tips">${tips}</div>
      <div class="grand-total"><span>${tr('Итого','Total')}</span><div>${money(sum)}<small>${estimate(sum)}</small></div></div>
      <p>${tr('Курс фиксируется при создании счёта.', 'The rate locks when your invoice is issued.')}</p>
    </div>`, `<button class="action" data-checkout>${tr('Получить счёт','Create invoice')} ${svg('arrow',20)}</button>`);
}

// A receipt is a server snapshot; do not recompute totals, codes, QR data or payment links.
function receipt(o, paid = false) {
  const fiat = v => money(v, o.fiat || cafe.fiat);
  const line = (name, amount) => `<div><span>${name}</span><b>${amount}</b></div>`;
  return `<section class="receipt" aria-label="${tr('Чек', 'Receipt')}">
    <h2>${paid ? tr('Чек заказа','Receipt') : tr('Состав заказа','Order details')}</h2>
    ${o.items.map(m => line(`${label(m.name)} × ${m.qty}`, fiat(m.price_fiat * m.qty))).join('')}
    ${o.tip_fiat ? line(tr('Чаевые','Tip'), fiat(o.tip_fiat)) : ''}
    ${line(tr('Итого', 'Total'), fiat(o.total_fiat))}
    <small>1 ${unit()} = ${fiat(o.rate)}</small>
  </section>`;
}

function qrPanel(o, enabled) {
  if (live() && paymentStale) return `<div class="message" role="status">${svg('clock',38)}
    <h2>${tr('Проверяем статус счёта', 'Checking invoice status')}</h2>
    <p>${tr('Пока не отправляйте платёж. Счёт обновится автоматически.', 'Please do not pay yet. This invoice will update automatically.')}</p></div>`;
  if (!enabled) {
    if (confirming()) {
      const min = Math.max(1, Number(o.min_conf) || 1);
      const n = Math.min(Math.max(0, Number(o.confirmations) || 0), min);
      return `<div class="message" role="status">${svg('clock',38)}
        <h2>${tr('Платёж в сети','Payment detected')}</h2>
        <progress value="${n}" max="${min}" aria-label="${tr('Подтверждения', 'Confirmations')}"></progress>
        <p>${tr('Подтверждения','Confirmations')}: ${n} / ${min}<br>${tr('Не отправляйте платёж повторно.', 'Do not send a second payment.')}</p>
      </div>`;
    }
    if (live() && remainingTime() > 0 && !hasQr(o)) {
      return `<div class="message" role="status">${svg('clock', 30)}
        <h2>${tr('Касса проверяет сеть', 'The till is checking the network')}</h2>
        <p>${tr('QR появится после синхронизации.', 'The QR will appear after synchronization.')}</p></div>`;
    }
    const partial = Number(o.seen_zec) > 0;
    return `<div class="message" role="status">${svg('alert',38)}
      <h2>${o.status === 'cancelled' ? tr('Заказ отменён', 'Order cancelled') : tr('Счёт истёк','Invoice expired')}</h2>
      <p>${partial
        ? tr('Видим перевод. Назовите номер счёта баристе для сверки. Не платите повторно.', 'A transfer was detected. Ask the barista to check the invoice number. Do not pay again.')
        : tr('Не оплачивайте этот счёт. Если уже отправили платёж, обратитесь к баристе.', 'Do not pay this invoice. If you sent a payment, contact the barista.')}</p>
    </div>`;
  }
  return `<div class="qr-panel">
    <div class="qr"><img class="code" src="${esc(o.qr_art || o.qr)}" alt="${tr('QR-код оплаты ZIP-321','ZIP-321 payment QR code')}"><span class="qr-mid" aria-hidden="true"><img src="/assets/logo.png" alt=""></span></div>
    <p>${tr('Сканируйте кошельком Zcash.', 'Scan with a Zcash wallet.')}</p>
  </div>`;
}

// Оплата с того же телефона: сканировать свой экран нечем, поэтому всё копируется в одно касание.
function payHere(o) {
  const uri = new URL(o.payment_uri);
  const address = uri.pathname;
  const amount = uri.searchParams.get('amount') || o.remaining_zec || o.amount_zec;
  const chip = (value, name, done) => value
    ? `<button data-copy="${esc(value)}" data-done="${esc(done)}">${svg('copy', 16)} ${name}</button>` : '';
  const steps = [
    tg?.initData ? tr('Скопируйте ссылку или адрес', 'Copy the link or the address') : tr('Откройте кошелёк или скопируйте адрес', 'Open your wallet or copy the address'),
    tr('Оплатите в кошельке Zcash', 'Pay in your Zcash wallet'),
    tr('Вернитесь: статус обновится сам', 'Come back: the status updates by itself'),
  ];
  return `<section class="pay-here">
    <h2>${tr('Оплата с этого телефона', 'Pay from this phone')}</h2>
    <ol>${steps.map(s => `<li>${s}</li>`).join('')}</ol>
    <div class="pay-copy">
      ${chip(address, tr('Адрес', 'Address'), tr('Адрес скопирован', 'Address copied'))}
      ${chip(amount, tr('Сумма', 'Amount'), tr('Сумма скопирована', 'Amount copied'))}
      ${chip(o.memo, 'Memo', tr('Memo скопировано', 'Memo copied'))}
    </div>
  </section>
  <button class="qr-toggle" data-qr aria-expanded="${qrOpen}">${svg('qr', 18)} ${qrOpen
    ? tr('Скрыть QR', 'Hide QR') : tr('Показать QR (для другого телефона)', 'Show QR (for another phone)')}</button>`;
}

function renderInvoice() {
  const o = order;
  const partial = o.phase === 'underpaid';
  const enabled = live() && !paymentStale && !confirming() && remainingTime() > 0 && hasQr(o);
  const shownQr = $('.qr .code')?.getAttribute('src');
  const shownAmount = $('.invoice-main h1')?.textContent;
  // On the guest's own phone the QR is optional; the counter display always shows it large.
  const phone = selfOrder && enabled && /^zcash:/i.test(o.payment_uri);
  const title = partial ? tr('Осталось доплатить','Balance due')
    : enabled ? tr('К оплате', 'Amount due') : tr('Сумма счёта','Invoice amount');
  let dock = '';
  if (selfOrder) {
    if (!live()) dock = `${o.status === 'expired' ? `<button class="qr-toggle" data-refresh-order>${tr('Проверить оплату', 'Check payment')}</button>` : ''}<button class="action" data-new>${tr('Новый заказ', 'New order')}</button>`;
    else if (enabled && /^zcash:/i.test(o.payment_uri)) {
      // Telegram's WebView may block custom schemes. Always offer an exact ZIP-321 copy.
      dock = tg?.initData
        ? `<button class="action" data-copy="${esc(o.payment_uri)}">${svg('link', 20)} ${tr('Скопировать ссылку для кошелька', 'Copy wallet link')}</button>`
        : `<button class="circle" data-copy="${esc(o.payment_uri)}" aria-label="${tr('Скопировать ссылку', 'Copy payment link')}">${svg('link')}</button>
        <a class="action" href="${esc(o.payment_uri)}">${svg('wallet',20)} ${tr('Открыть в кошельке', 'Open wallet')}</a>`;
    }
  }
  screen(selfOrder ? 'pay' : 'billing', `${header()}<div class="invoice">
    <section class="invoice-main">
      <div class="invoice-meta"><span>${tr('Счёт', 'Invoice')} <b>${esc(o.code)}</b></span>
        ${enabled ? `<span class="deadline">${svg('clock',16)} <span data-cd>${clock()}</span></span>` : ''}</div>
      <p>${title}</p>
      <h1>${esc(partial ? o.remaining_zec : o.amount_zec)} <em>${unit()}</em></h1>
      <p class="invoice-fiat">${money(partial ? o.remaining_fiat : o.total_fiat, o.fiat || cafe.fiat)}</p>
      ${partial ? `<p>${tr('Получено','Received')}: ${esc(o.seen_zec)} ${unit()}</p>` : ''}
    </section>
    ${phone ? payHere(o) : ''}
    ${phone && !qrOpen ? '' : qrPanel(o, enabled)}
    ${receipt(o)}
  </div>`, dock);
  const qr = $('.qr .code');
  if (qr && qr.getAttribute('src') !== shownQr) assembleQR(qr);
  if (enabled && $('.invoice-main h1').textContent !== shownAmount) countUp($('.invoice-main h1'), 0, 900);
}

function renderPaid(fresh) {
  const o = order;
  const list = o.items.map(i => ({ ...i, category: menu.find(m => m.id === i.item_id)?.category }));
  const hero = list.find(m => m.category !== 'Еда') || list[0] || {};
  const prompt = o.phase === 'paid_late'
    ? tr('Платёж поступил после срока. Уточните заказ у баристы.', 'Payment arrived late. Check with your barista.')
    : tr('Покажите код баристе.', 'Show the code to your barista.');
  screen(selfOrder ? 'ready' : 'payment-success', `${header()}
    <div class="settled">
      <section class="feature">${product(hero, fresh ? 'brew' : 'ready')}</section>
      <section class="thanks" role="status">
        <div class="check-mark"><svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30"/><path d="M20.5 33.5l8 8 15.5-17"/></svg></div>
        <div class="eyebrow">${tr('Оплачено', 'Paid')}</div>
        <h1 aria-label="${tr('Код заказа','Order code')} ${esc(o.code)}">${esc(o.code)}</h1>
        <p>${prompt}</p>
        ${selfOrder ? `<div class="printer"><i class="slot" aria-hidden="true"></i><div class="feed">${receipt(o, true)}</div></div>` : ''}
      </section>
    </div>`, selfOrder ? `<button class="action" data-new>${tr('Заказать ещё','Order again')} ${svg('arrow',20)}</button>` : '');
  if (fresh) {
    chime();
    printReceipt($('.thanks'), 420);
  }
}

// «Мои заказы» живут только на этом устройстве: код и ключ, которые сервер уже выдал гостю.
const mineKey = 'zb.mine';
const privacyKey = 'zb.guest.sessionOnly';
let historyInTab = true;
try { historyInTab = localStorage.getItem(privacyKey) !== 'device'; } catch { /* session only */ }
function mine() {
  try {
    const store = historyInTab ? sessionStorage : localStorage;
    return JSON.parse(store.getItem(mineKey) || '[]')
      .filter(x => x?.scope === tillScope && x.owner === ownerScope() && typeof x.code === 'string' && typeof x.key === 'string' && Date.now() - x.at < 7 * 24 * 3600_000);
  } catch { return []; }
}
function keep(list) {
  try {
    const store = historyInTab ? sessionStorage : localStorage;
    const previous = JSON.parse(store.getItem(mineKey) || '[]');
    const other = previous.filter(x => x?.scope && (x.scope !== tillScope || x.owner !== ownerScope()) && Date.now() - x.at < 7 * 24 * 3600_000);
    store.setItem(mineKey, JSON.stringify([...list.slice(0, 10), ...other].slice(0, 50)));
  } catch { /* storage blocked */ }
}
function clearMine() {
  for (const name of ['localStorage', 'sessionStorage']) {
    try { window[name].removeItem(mineKey); } catch { /* storage blocked */ }
  }
}
function switchHistoryMode() {
  const list = mine();
  if (!historyInTab) clearMine(); // When turning durable storage off, actually erase the disk copy.
  historyInTab = !historyInTab;
  try { localStorage.setItem(privacyKey, historyInTab ? 'tab' : 'device'); } catch { /* optional */ }
  // On explicit opt-in, recover still-valid legacy browser entries from this origin.
  // Never automatically expose unscoped entries to a newly signed-in Telegram account.
  let legacy = [];
  if (!historyInTab && !window.TILL && !telegramContext()) {
    try { legacy = JSON.parse(localStorage.getItem(mineKey) || '[]')
      .filter(x => !x?.scope && typeof x?.key === 'string' && typeof x?.code === 'string' && Date.now() - x.at < 7 * 24 * 3600_000)
      .map(x => ({ ...x, scope: tillScope, owner: ownerScope() })); } catch { /* none */ }
  }
  const seen = new Set();
  keep([...list, ...mine(), ...legacy].filter(x => !seen.has(x.code) && seen.add(x.code)));
}
const phaseText = o => arrived(o) ? tr('Оплачен', 'Paid')
  : o.status === 'cancelled' ? tr('Отменён', 'Cancelled')
    : o.status === 'expired' ? tr('Истёк', 'Expired')
      : o.phase === 'confirming' ? tr('В сети · ждём подтверждения', 'Seen · awaiting confirmation')
        : o.phase === 'underpaid' ? tr('Нужно доплатить', 'Balance due') : tr('Ждёт оплаты', 'Awaiting payment');

async function showMine() {
  const generation = ++viewGeneration;
  clearTimeout(pollTimer);
  saved = order = lastSignature = null;
  screen('mine', `${header(true)}<div class="review"><h1>${tr('Мои заказы', 'My orders')}</h1><p>${tr('Загружаем…', 'Loading…')}</p></div>`);
  const stored = mine();
  const found = await Promise.all(stored.map(async x => {
    try { return { ...x, o: await api(`/orders/${encode(x.code)}`, undefined, x.key) }; }
    catch (e) { return e.status === 404 ? null : { ...x, o: null }; }
  }));
  if (generation !== viewGeneration || step !== 'mine') return;
  const list = found.filter(Boolean);
  keep(list.map(({ o, ...entry }) => entry));
  const rows = list.map(({ code, o }) => `<button class="mine-row" data-open="${esc(code)}">
    <span><b>${esc(code)}</b><small>${o ? esc(o.items.map(i => `${labelText(i.name)} × ${i.qty}`).join(', ')) : tr('Нет связи', 'Offline')}</small></span>
    ${o ? `<span><b>${money(o.total_fiat, o.fiat || cafe.fiat)}</b><small>${phaseText(o)}</small></span>` : ''}
  </button>`).join('');
  screen('mine', `${header(true)}<div class="review"><h1>${tr('Мои заказы', 'My orders')}</h1>
    ${rows || `<p>${tr('Здесь появятся ваши заказы.', 'Your orders will appear here.')}</p>`}
    <section class="history-options"><label><input type="checkbox" data-history-mode ${historyInTab ? '' : 'checked'}>
      ${tr('Хранить чеки на устройстве 7 дней', 'Remember receipts on this device for 7 days')}</label>
    <p>${historyInTab ? tr('Сейчас чеки доступны только в этой вкладке.', 'Receipts stay in this tab only.') : tr('Любой, кто откроет этот браузер, сможет увидеть эти чеки.', 'Anyone using this browser can read these receipts.')}</p>
    <button class="qr-toggle" data-clear-history>${tr('Очистить историю на устройстве', 'Clear history on this device')}</button></section></div>`);
}

async function openMine(code) {
  const entry = mine().find(x => x.code === code);
  if (!entry) return showMine();
  saved = { code: entry.code, key: entry.key, owner: entry.owner, scope: tillScope, cafe: entry.cafe };
  try { sessionStorage.setItem(storageKey, JSON.stringify(saved)); } catch { /* memory only */ }
  order = null;
  lastSignature = null;
  return boot();
}

function remember(o) {
  // A guest checkout is a bearer capability. Don't expose yesterday's receipt to a new WebView.
  saved = o ? { code: o.code, key: o.key, owner: ownerScope(), scope: tillScope, cafe: { name: cafe?.name, network: o.network || cafe?.network, fiat: o.fiat || cafe?.fiat } } : null;
  if (saved) keep([{ ...saved, at: Date.now() }, ...mine().filter(x => x.code !== saved.code)]);
  try {
    if (saved) sessionStorage.setItem(storageKey, JSON.stringify(saved));
    else sessionStorage.removeItem(storageKey);
  } catch { /* Telegram may restrict storage; the in-memory receipt still works. */ }
}

const orderPath = (action = '') => `/orders/${encode(saved.code)}${action}`;
function accept(o, force = false, generation = visibilityGeneration) {
  const stale = !!o && o.status === 'pending' && (generation !== visibilityGeneration || document.hidden || navigator.onLine === false);
  force ||= paymentStale !== stale;
  paymentStale = stale;
  const signature = JSON.stringify([o?.code, o?.status, o?.phase, o?.confirmations, o?.remaining_zec,
    o?.expires_at, hasQr(o), o?.payment_uri, cafe, !o && menu, !o && rate]);
  const changed = lastSignature !== signature;
  const fresh = arrived(o) && (!arrived(order) || order.code !== o.code);
  order = o;
  lastSignature = signature;
  if (!changed && !force) return;
  if (!o) {
    category = null;
    index = Math.max(0, menu.findIndex(m => iconName(m) === 'cappuccino'));
    return selfOrder ? renderMenu() : showcase();
  }
  if (fresh && selfOrder) vibrate(true);
  if (arrived(o)) renderPaid(fresh);
  else renderInvoice();
}

const mayArriveLate = () => order?.status === 'expired';
function schedule() {
  clearTimeout(pollTimer);
  if (document.hidden || !['menu', 'pay', 'billing', 'ready', 'payment-success', 'showcase'].includes(step)) return;
  const recentExpiry = mayArriveLate() && Date.now() - Date.parse(order.expires_at) < 30 * 60_000;
  if (!selfOrder || (saved && (live() || recentExpiry))) {
    pollTimer = setTimeout(poll, !selfOrder ? 1000 : live() ? 1200 : 15000);
  }
}

async function poll() {
  if (document.hidden || polling || busy || (selfOrder && !saved)) return;
  polling = true;
  const active = saved, snapshot = order, generation = visibilityGeneration, view = viewGeneration;
  try {
    if (selfOrder) {
      const result = await api(orderPath());
      // Replies from a previous selection or suspended tab must not change the current invoice.
      if (view !== viewGeneration || generation !== visibilityGeneration || active !== saved || busy || order !== snapshot || result.code !== active.code) return;
      accept(result);
    } else {
      const data = await api('/display');
      if (view !== viewGeneration || generation !== visibilityGeneration) return;
      ({ cafe, menu, rate } = data);
      accept(data.order);
    }
    notice(false);
  } catch (err) {
    if (view !== viewGeneration || generation !== visibilityGeneration || active !== saved || busy || (selfOrder && order !== snapshot)) return;
    if (err.status === 403) renderError(403);
    else if (selfOrder && err.status === 404) { remember(null); await boot(); }
    else { suspendPayment(); notice(true); }
  } finally {
    polling = false;
    if (generation !== visibilityGeneration && !document.hidden && !busy && step !== 'error') void poll();
    else schedule();
  }
}

async function boot() {
  const view = ++viewGeneration, generation = visibilityGeneration;
  const current = () => view === viewGeneration;
  clearTimeout(pollTimer);
  await Promise.race([telegramReady, new Promise(resolve => setTimeout(resolve, 600))]);
  if (!current()) return;
  try {
    if (selfOrder) {
      // Restore a receipt first. Rotating the table link should only prevent new orders.
      const entry = saved || tabRead(storageKey);
      if (typeof entry?.code === 'string' && typeof entry.key === 'string' && (entry.scope === tillScope && entry.owner === ownerScope() || !entry.scope && !window.TILL && !telegramContext())) {
        saved = entry;
        try {
          const result = await api(orderPath(), undefined, entry.key);
          if (!current() || saved !== entry || result.code !== entry.code) return;
          cafe = { name: entry.cafe?.name || 'ZecBrew', fiat: result.fiat, network: result.network || entry.cafe?.network };
          accept(result, true, generation);
          notice(false); schedule(); return;
        } catch (e) {
          if (!current()) return;
          if (e.status !== 404) throw e;
          remember(null);
        }
      }
    }
    if (!TOKEN) return renderError(403);
    const data = await api('/display');
    if (!current()) return;
    ({ cafe, menu, rate } = data);
    orderingOpen = data.self_order !== false;
    if (selfOrder) {
      const scope = await scopeReady;
      if (!current()) return;
      const previous = attempt || tabRead('zb.guest.checkout');
      if (scope && previous?.scope === scope && previous.owner === ownerScope() && previous.body && typeof previous.id === 'string') {
        attempt = previous; notice(false); return retryScreen(!!attempt.needsAuth);
      }
      saved = null; accept(null, true, generation);
    } else { accept(data.order, true, generation); }
    notice(false); schedule();
  } catch (e) { if (current()) renderError(e.status); }
}

async function submit(resume = false) {
  if (busy || (resume ? step !== 'recover' || !attempt : step !== 'cart' || !cart.size)) return;
  busy = true;
  const generation = visibilityGeneration;
  syncTelegram();
  app.setAttribute('aria-busy','true');
  app.querySelectorAll('button').forEach(b => { b.disabled = true; });
  const submitButton = $('[data-checkout], [data-resume]');
  submitButton.textContent = tr('Проверяем…', 'Checking…');
  try {
    if (telegramContext() && !tg?.initData) {
      screen('auth', header(true) + `<section class="guest-center"><h1>${tr('Не удалось подтвердить Telegram', 'Could not confirm your Telegram session')}</h1>
        <p>${tr('Откройте Mini App заново через чат с ботом. Заказ не отправлен.', 'Reopen the Mini App from the bot chat. No order was sent.')}</p>
        <button class="qr-toggle" data-back>${tr('В меню', 'Menu')}</button></section>`);
      return;
    }
    if (resume && attempt?.owner !== ownerScope()) return retryScreen(true);
    if (!resume) {
      setAttempt({ id: newRequestId(), scope: await scopeReady, owner: ownerScope(), body: {
        items: [...cart].map(([id, qty]) => ({ id, qty })), tip_fiat: gratuity(),
      } });
    }
    const o = await api('/orders', { ...attempt.body, request_id: attempt.id });
    if (!o?.code || !o.key) throw new Error();
    remember(o); setAttempt(null); cart.clear();
    accept(o, true, generation);
    notice(false);
  } catch (err) {
    if (err.status === 401) return retryScreen(true);
    if ((!err.status || err.status === 408 || err.status === 425 || err.status >= 500) && attempt) return retryScreen();
    if (err.status >= 400 && err.status < 500) setAttempt(null);
    if (err.status === 403 && !err.reason) return renderError(403);
    if (err.reason === 'closed') { orderingOpen = false; return renderClosed(); }
    if (cart.size) renderCart(); else renderMenu();
    if (err.reason === 'blocked') return toast(tr('Заказы с этого аккаунта отключены. Подойдите к баристе.', 'Ordering is off for this account. Please see the barista.'));
    if (err.reason === 'open_limit') return toast(tr('Сначала оплатите открытые счета: они в «Моих заказах».', 'Pay your open invoices first: see “My orders”.'));
    toast(err.status === 429
      ? tr('Слишком много заказов. Обратитесь к баристе.', 'Too many orders. Ask your barista.')
      : err.status === 400
        ? tr('Меню изменилось. Обновите страницу.', 'The menu changed. Reload this page.')
        : tr('Нет ответа. Проверьте заказ у баристы.', 'No response. Check your order with the barista.'));
  } finally {
    busy = false;
    app.removeAttribute('aria-busy');
    syncTelegram();
    schedule();
  }
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || busy || b.disabled) return;
  if (b.matches('[data-retry]')) { b.disabled = true; return boot(); }
  if (b.matches('[data-lang]')) {
    en = !en;
    try { sessionStorage.setItem('zb.guest.language', tr('ru','en')); } catch { /* storage disabled */ }
    if (step === 'menu') return renderMenu();
    if (step === 'cart') return renderCart();
    if (step === 'showcase') return showcase();
    if (step === 'mine') return showMine();
    if (step === 'recover') return retryScreen(!!attempt?.needsAuth);
    // Translation is a repaint, not a fresh server snapshot.
    if (arrived(order)) return renderPaid(false);
    if (order) return renderInvoice();
    return accept(null, true);
  }
  if (b.matches('[data-prev]')) return advance(-1);
  if (b.matches('[data-next]')) return advance(1);
  if (b.matches('[data-pause]')) { paused = !paused; return showcase(); }
  if (!selfOrder) return;
  const data = b.dataset;
  if (data.cat != null) {
    category = data.all != null ? null : data.cat;
    index = 0;
    return renderMenu();
  }
  if (data.i != null) {
    const dir = Number(data.i) >= index ? 1 : -1;
    index = Number(data.i);
    vibrate();
    return renderMenu(dir);
  }
  if (b.matches('[data-add], [data-sub]')) return changeQuantity(items()[index], b.matches('[data-add]') ? 1 : -1);
  if (b.matches('[data-cart]')) return renderCart();
  if (data.line != null) return changeQuantity(menu.find(m => m.id === Number(data.line)), Number(data.d));
  if (data.tip != null) { tip = Number(data.tip); vibrate(); return renderCart(); }
  if (b.matches('[data-back]')) return step === 'mine' ? boot() : renderMenu();
  if (b.matches('[data-mine]')) return showMine();
  if (b.matches('[data-refresh-order]')) return poll();
  if (b.matches('[data-resume]')) return submit(true);
  if (b.matches('[data-abandon]')) {
    if (!window.confirm(tr('Забыть этот запрос? Если заказ уже создан, он не будет отменён.', 'Forget this request? An order already created will not be cancelled.'))) return;
    setAttempt(null); return boot();
  }
  if (b.matches('[data-clear-history]')) {
    if (!window.confirm(tr('Удалить сохранённые чеки с этого устройства? В кассе они сохранятся.', 'Remove saved receipts from this device? The till retains its records.'))) return;
    clearMine(); remember(null); return showMine();
  }
  if (data.open) return openMine(data.open);
  if (b.matches('[data-qr]')) { qrOpen = !qrOpen; return renderInvoice(); }
  if (b.matches('[data-checkout]')) return submit(false);
  if (data.copy) {
    try { await navigator.clipboard.writeText(data.copy); toast(data.done || tr('Скопировано', 'Copied')); vibrate(); }
    catch {
      // Some WebViews deny navigator.clipboard even after a tap. Select the local text for manual copy.
      const field = document.createElement('textarea');
      field.value = data.copy;
      field.readOnly = true;
      field.setAttribute('aria-label', tr('Скопируйте текст', 'Copy this text'));
      b.replaceWith(field);
      field.focus({ preventScroll: true });
      field.select();
      field.addEventListener('blur', () => field.replaceWith(b), { once: true });
      toast(tr('Скопируйте выделенный текст', 'Copy the selected text'));
    }
  }
  if (b.matches('[data-new]')) {
    b.disabled = true;
    clearTimeout(pollTimer);
    remember(null);
    tip = 0;
    order = null;
    return boot();
  }
});

document.addEventListener('change', e => {
  if (e.target.matches('[data-history-mode]')) { switchHistoryMode(); void showMine(); }
});

document.addEventListener('keydown', e => {
  if (busy || e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.key === 'Escape' && step === 'cart') renderMenu();
  if (['menu', 'showcase'].includes(step) && ['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault();
    advance(e.key === 'ArrowLeft' ? -1 : 1);
  }
});

function tick() {
  const el = $('[data-cd]');
  if (!el || !live()) return;
  if (remainingTime()) el.textContent = clock();
  else if (!busy) renderInvoice(); // stop offering a stale QR while waiting for the server
}

setInterval(tick, 1000);
document.addEventListener('visibilitychange', () => {
  ++visibilityGeneration;
  if (step && step !== 'error') {
    suspendPayment();
    if (!document.hidden && (!selfOrder || (saved && (live() || mayArriveLate() || arrived(order))))) void poll();
  }
});
window.addEventListener('offline', () => { ++visibilityGeneration; suspendPayment(); });
window.addEventListener('online', () => {
  if (!document.hidden && step && step !== 'error' && (!selfOrder || (saved && (live() || mayArriveLate() || arrived(order))))) void poll();
});
motion.addEventListener('change', () => {
  if (motion.matches && step === 'showcase') { paused = true; showcase(); }
});
boot();
