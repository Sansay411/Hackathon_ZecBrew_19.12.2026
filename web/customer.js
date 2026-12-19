// Guest and countertop views use public endpoints only. Never bootstrap a staff session.
import { iconHtml, iconName, ui3d, svg, initTelegram } from '/icons.js';
import { configureFullscreen } from '/fullscreen.js';
import { snow, mountAmbientSnow, snowflakeIcon } from '/winter.js';

const $ = (selector, el = document) => el.querySelector(selector);
const app = $('#app');
const qs = new URLSearchParams(location.search);
const TOKEN = qs.get('t') || '';
const selfOrder = qs.get('mode') === 'order';
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const storageKey = 'zb.self';
const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const encode = encodeURIComponent;
const currency = { kzt: '₸', usd: '$', rub: '₽', eur: '€' };
const cart = new Map();
let cafe, rate, order, saved, tg, toastTimer, rotation, pollTimer, lastSignature;
let menu = [], category = null, index = 0, tip = 0, step = '', busy = false, polling = false;
let paymentStale = false, visibilityGeneration = 0;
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
const unit = () => !cafe?.demo && cafe?.network === 'test' ? 'TAZ' : 'ZEC';
const estimate = sum => rate > 0 ? `≈ ${format(sum / rate, 6)} ${unit()}` : '';
const items = () => category === null ? menu : menu.filter(m => m.category === category);
const qty = m => cart.get(m.id) || 0;
const pad = n => String(n).padStart(2, '0');
const total = () => menu.reduce((sum, m) => sum + qty(m) * m.price_fiat, 0);
const count = () => [...cart.values()].reduce((n, q) => n + q, 0);
const gratuity = (pct = tip) => Math.round(total() * pct / 100);
const live = () => order?.status === 'pending';
const confirming = () => live() && order.phase === 'confirming';
const hasQr = o => o?.payment_ready !== false && Boolean(o?.qr);
const remainingTime = () => Math.max(0, Math.ceil((Date.parse(order?.expires_at) - Date.now()) / 1000)) || 0;
const clock = () => `${Math.floor(remainingTime() / 60)}:${pad(remainingTime() % 60)}`;

document.body.classList.add(selfOrder ? 'mode-order' : 'mode-display');
mountAmbientSnow(selfOrder ? 'light' : 'dark', selfOrder ? 14 : 26);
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
initTelegram().then(webApp => {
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
  for (const setter of ['setHeaderColor', 'setBackgroundColor', 'setBottomBarColor']) {
    try { tg[setter]?.(selfOrder ? '#f7f3ec' : '#0f221a'); } catch { /* version-specific */ }
  }
}).catch(() => {});

async function api(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), body ? 30000 : 9000);
  try {
    const headers = { 'x-display-token': TOKEN };
    if (saved && path.startsWith('/orders/')) headers['x-order-key'] = saved.key;
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch(`/api/public${path}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal,
    });
    if (!res.ok) throw Object.assign(new Error(), { status: res.status });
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
  app.innerHTML = `<div class="guest-page ${name}">${html}${dock ? `<div class="guest-dock">${dock}</div>` : ''}</div>`;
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
  const link = !TOKEN || status === 403;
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
  const mode = unit() === 'TAZ' ? 'Zcash · TAZ' : 'Zcash · ZEC';
  return `<header class="guest-head">
    ${back ? `<button class="circle" data-back aria-label="${tr('Назад к меню','Back to menu')}">${svg('back')}</button>`
      : '<img src="/assets/brand-mark.svg" alt="" width="36" height="36">'}
    <strong>${esc(cafe.name)}</strong>
    <span class="network">${mode}</span>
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
  const snowLayer = !selfOrder ? snow(22, 'dark') : '';
  return `<section class="feature">
    ${snowLayer}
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
      <div class="eyebrow">${esc(cafe.name)}</div>
      <h1>${tr('Кофе за', 'Coffee for')} ${unit()}</h1>
      <p>${tr('Скажите баристе, что приготовить. Здесь появится QR-код вашего заказа.', 'Order with your barista. Your payment QR will appear here.')}</p>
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

function renderMenu(direction = 1) {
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
  if (step === 'cart' && cart.size) renderCart(); else renderMenu();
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
    if (live() && !cafe.demo && remainingTime() > 0 && !hasQr(o)) {
      return `<div class="message" role="status">${svg('clock', 30)}
        <h2>${tr('Касса проверяет сеть', 'The till is checking the network')}</h2>
        <p>${tr('QR появится после синхронизации.', 'The QR will appear after synchronization.')}</p></div>`;
    }
    const partial = Number(o.seen_zec) > 0;
    return `<div class="message" role="status">${svg('alert',38)}
      <h2>${o.status === 'cancelled' ? tr('Заказ отменён', 'Order cancelled') : tr('Счёт истёк','Invoice expired')}</h2>
      <p>${partial
        ? tr('Видим перевод. Покажите код баристе, не платите повторно.', 'A payment was detected. Show your code to the barista. Do not pay again.')
        : tr('Не оплачивайте этот счёт. Если уже отправили платёж, обратитесь к баристе.', 'Do not pay this invoice. If you sent a payment, contact the barista.')}</p>
    </div>`;
  }
  // A mock provider must not present a scannable address even if the server has one.
  if (cafe.demo) return `<div class="message" role="status">${ui3d('shield', 'demo-coin')}
    <h2>${tr('Счёт готов к оплате', 'Invoice ready')}</h2>
    <p>${tr('Нажмите кнопку ниже для подтверждения заказа.', 'Tap below to confirm your order.')}</p></div>`;
  return `<div class="qr-panel">
    <div class="qr"><img class="code" src="${esc(o.qr)}" alt="${tr('QR-код оплаты ZIP-321','ZIP-321 payment QR code')}"></div>
    <p>${unit() === 'TAZ' ? tr('Сканируйте кошельком Zcash (TAZ).', 'Scan with a Zcash TAZ wallet.')
      : tr('Сканируйте кошельком Zcash.', 'Scan with a Zcash wallet.')}</p>
    ${selfOrder && o.memo ? `<button data-copy="${esc(o.memo)}">${svg('copy', 16)} ${tr('Скопировать memo', 'Copy memo')}</button>` : ''}
  </div>`;
}

function renderInvoice() {
  const o = order;
  const partial = o.phase === 'underpaid';
  const enabled = live() && !paymentStale && !confirming() && remainingTime() > 0 && (cafe.demo || hasQr(o));
  const title = partial ? tr('Осталось доплатить','Balance due')
    : enabled ? tr('К оплате', 'Amount due') : tr('Сумма счёта','Invoice amount');
  let dock = '';
  if (selfOrder) {
    if (!live()) dock = `<button class="action" data-new>${tr('Новый заказ', 'New order')}</button>`;
    else if (enabled && cafe.demo) dock = `<button class="action" data-sim>${svg('wallet', 19)} ${tr('Оплатить заказ','Pay order')}</button>`;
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
    ${qrPanel(o, enabled)}
    ${receipt(o)}
  </div>`, dock);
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
      <section class="feature">${snow(16, 'dark')}${product(hero, fresh ? 'brew' : 'ready')}</section>
      <section class="thanks" role="status">
        <div class="eyebrow">${svg('check',20)} ${tr('Оплачено', 'Paid')}</div>
        <h1 aria-label="${tr('Код заказа','Order code')} ${esc(o.code)}">${esc(o.code)}</h1>
        <p>${prompt}</p>
        ${selfOrder ? receipt(o, true) : ''}
      </section>
    </div>`, selfOrder ? `<button class="action" data-new>${tr('Заказать ещё','Order again')} ${svg('arrow',20)}</button>` : '');
}

function remember(o) {
  // A guest checkout is a bearer capability. Don't expose yesterday's receipt to a new WebView.
  saved = o ? { code: o.code, key: o.key } : null;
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
  const fresh = o?.status === 'paid' && (order?.status !== 'paid' || order.code !== o.code);
  order = o;
  lastSignature = signature;
  if (!changed && !force) return;
  if (!o) {
    category = null;
    index = Math.max(0, menu.findIndex(m => iconName(m) === 'cappuccino'));
    return selfOrder ? renderMenu() : showcase();
  }
  if (fresh && selfOrder) vibrate(true);
  if (o.status === 'paid') renderPaid(fresh);
  else renderInvoice();
}

function schedule() {
  clearTimeout(pollTimer);
  if (step !== 'error' && (!selfOrder || (saved && live()))) {
    pollTimer = setTimeout(poll, selfOrder ? 2000 : 1500);
  }
}

async function poll() {
  if (document.hidden || polling || busy || (selfOrder && !saved)) return;
  polling = true;
  const active = saved, snapshot = order, generation = visibilityGeneration;
  try {
    if (selfOrder) {
      const result = await api(orderPath());
      // A response started before a fresh simulation must not bring back the old QR.
      if (generation !== visibilityGeneration || active !== saved || busy || order !== snapshot || result.code !== active.code) return;
      accept(result);
    } else {
      const data = await api('/display');
      if (generation !== visibilityGeneration) return;
      ({ cafe, menu, rate } = data);
      accept(data.order);
    }
    notice(false);
  } catch (err) {
    if (active !== saved || busy || (selfOrder && order !== snapshot)) return;
    if (err.status === 403) renderError(403);
    else if (selfOrder && err.status === 404) { remember(null); accept(null, true); }
    else { suspendPayment(); notice(true); }
  } finally {
    polling = false;
    if (generation !== visibilityGeneration && !document.hidden && !busy && step !== 'error') void poll();
    else schedule();
  }
}

async function boot() {
  if (!TOKEN) return renderError();
  const generation = visibilityGeneration;
  try {
    const data = await api('/display');
    ({ cafe, menu, rate } = data);
    if (!selfOrder) {
      accept(data.order, true, generation);
    } else {
      // Never adopt another customer's order from the public countertop feed.
      try { saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { saved = null; }
      if (typeof saved?.code === 'string' && typeof saved.key === 'string') {
        try { accept(await api(orderPath()), true, generation); }
        catch (err) {
          if (err.status !== 404) throw err;
          remember(null);
          accept(null, true);
        }
      } else { saved = null; accept(null, true); }
    }
    notice(false);
    schedule();
  } catch (e) { renderError(e.status); }
}

async function submit(simulate) {
  if (busy || (simulate && (!cafe.demo || !live() || paymentStale || confirming() || !remainingTime()))) return;
  if (!simulate && (step !== 'cart' || !cart.size)) return;
  busy = true;
  const generation = visibilityGeneration;
  syncTelegram();
  app.setAttribute('aria-busy','true');
  app.querySelectorAll('button').forEach(b => { b.disabled = true; });
  const submitButton = $(simulate ? '[data-sim]' : '[data-checkout]');
  submitButton.textContent = tr('Проверяем…', 'Checking…');
  try {
    const o = simulate ? await api(orderPath('/simulate'), {}) : await api('/orders', {
      items: [...cart].map(([id, qty]) => ({ id, qty })), tip_fiat: gratuity(),
    });
    if (!o?.code || (!simulate && !o.key)) throw new Error();
    if (!simulate) { remember(o); cart.clear(); }
    accept(o, true, generation);
    notice(false);
  } catch (err) {
    if (err.status === 403) return renderError(403);
    if (simulate) { suspendPayment(); notice(true); } else renderCart();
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
    // Translation is a repaint, not a fresh server snapshot.
    if (order?.status === 'paid') return renderPaid(false);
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
  if (b.matches('[data-back]')) return renderMenu();
  if (b.matches('[data-checkout]')) return submit(false);
  if (data.copy) {
    try { await navigator.clipboard.writeText(data.copy); toast(tr('Скопировано', 'Copied')); }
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
  if (b.matches('[data-sim]')) return submit(true);
  if (b.matches('[data-new]')) {
    b.disabled = true;
    clearTimeout(pollTimer);
    remember(null);
    tip = 0;
    order = null;
    return boot();
  }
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
    if (!document.hidden && (!selfOrder || live())) void poll();
  }
});
window.addEventListener('offline', () => { ++visibilityGeneration; suspendPayment(); });
window.addEventListener('online', () => {
  if (!document.hidden && step && step !== 'error' && (!selfOrder || live())) void poll();
});
motion.addEventListener('change', () => {
  if (motion.matches && step === 'showcase') { paused = true; showcase(); }
});
boot();
