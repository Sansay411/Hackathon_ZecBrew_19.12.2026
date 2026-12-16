// Экран гостя ZecBrew.
//   /customer?t=TOKEN             — дисплей у кассы: витрина, счёт с QR, «оплачено», приготовление.
//   /customer?t=TOKEN&mode=order  — самозаказ с телефона: выбор напитка в 3D-вырезе, чаевые, оплата, статус.
import { iconHtml, iconName, ui3d, svg, initTelegram } from '/icons.js';
import { prop, star, driftEdge, dashes, snow, zecAmount, fiatAmount } from '/winter.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SYM = { kzt: '₸', usd: '$', rub: '₽', eur: '€' };
const qs = new URLSearchParams(location.search);
const TOKEN = qs.get('t') || '';
const MODE = qs.get('mode') === 'order' ? 'order' : 'display';
const tg = await initTelegram();
const motion = matchMedia('(prefers-reduced-motion: reduce)');
document.body.classList.add(MODE === 'order' ? 'mode-order' : 'mode-display');

const S = { cafe: null, menu: [], rate: null, order: null };
const sym = () => SYM[S.cafe?.fiat] || '';
const money = (v) => `${Math.round(v).toLocaleString('ru-RU')} ${sym()}`;
const zecOf = (fiat) => (S.rate ? (fiat / S.rate).toFixed(4).replace('.', ',') : null);
const vibrate = (p) => { try { tg?.HapticFeedback?.impactOccurred?.('light') ?? navigator.vibrate?.(p); } catch { /* нет вибро */ } };

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

async function api(path, { method = 'GET', body } = {}) {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`/api/public${path}${sep}t=${encodeURIComponent(TOKEN)}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Ошибка ${res.status}`), { status: res.status });
  return data;
}

// Сцена из референса: синий фон, боке, чёрточки, снег. Один раз на страницу, под всем остальным.
document.body.insertAdjacentHTML('afterbegin', `<div class="backdrop stage" aria-hidden="true">${dashes()}${snow(MODE === 'order' ? 18 : 34)}</div>`);

const SHIELD = `<span class="shield-badge"><img src="/assets/fx/shield.webp" alt="" onerror="this.src='/assets/3d/shield.webp'" />Сумма и адрес скрыты в блокчейне</span>`;
const network = () => (S.cafe.demo ? 'Демо' : S.cafe.network === 'main' ? 'Mainnet' : 'Testnet');
const rateChip = () => (S.rate ? `<span class="star-chip num">1 ZEC · ${money(S.rate)}${star()}</span>` : `<span class="star-chip">${network()}${star()}</span>`);

// «Вырез» в духе Drinkit: окно в синюю сцену, из которого 3D-напиток выходит наружу.
function cutout(item, stage, { arrows = false, direction = 1 } = {}) {
  const name = iconName(item) || (item?.category === 'Еда' ? 'croissant' : 'cappuccino');
  const model = ui3d(name, 'sculpture', stage)
    .replace('aria-hidden=', `data-direction="${direction}" data-order="${esc(S.order?.code || '')}" aria-hidden=`);
  return `<div class="portal" id="portal" data-recipe="${name}">
    <div class="window" aria-hidden="true"><b></b><b></b><b></b></div>
    ${model}
    ${arrows ? `<button class="round sm light nav prev" data-prev aria-label="Предыдущая позиция">${svg('back', 20)}</button>
      <button class="round sm light nav next" data-next aria-label="Следующая позиция">${svg('back', 20)}</button>` : ''}
  </div>`;
}

// Кластер праздничных объектов, как на первом референсе: подарок с монетами в центре.
const cluster = (cls = '') => `<div class="cluster ${cls}" aria-hidden="true">
  ${prop('velvet_trees', 'c-tree')}${prop('chrome_star', 'c-star float')}${prop('candy_cane', 'c-cane float d2')}
  ${prop('gift_zec', 'c-gift float d3')}${prop('bauble', 'c-ball float')}${prop('snowflake', 'c-flake float d2')}${prop('zec_coin', 'c-coin float d3')}
</div>`;

function countdown(o) {
  const left = Math.max(0, new Date(o.expires_at) - Date.now());
  return `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
}

function statusPill(o) {
  if (o.status === 'paid') return '<span class="pill paid"><i class="dot"></i>Оплачено</span>';
  if (o.status === 'expired') return '<span class="pill off"><i class="dot"></i>Счёт истёк</span>';
  if (o.status === 'cancelled') return '<span class="pill off"><i class="dot"></i>Заказ отменён</span>';
  if (o.phase === 'confirming') return `<span class="pill confirming"><i class="dot"></i><span>Платёж в сети · ${Math.min(o.confirmations, o.min_conf)} из ${o.min_conf}</span></span>`;
  if (o.phase === 'underpaid') return `<span class="pill warn"><i class="dot"></i><span>Ждём доплату · <span data-cd>${countdown(o)}</span></span></span>`;
  return `<span class="pill"><i class="dot"></i><span>Ждём оплату · <span data-cd>${countdown(o)}</span></span></span>`;
}

function qrHtml(o) {
  const dim = o.status !== 'pending' || o.phase === 'confirming';
  return `<div class="qr ${dim ? 'dim' : ''}"><img class="code" src="${o.qr}" alt="QR-код оплаты ZIP-321" /><i class="scan"></i></div>`;
}

const progressHtml = (o) => `<div class="progress"><i style="width:${Math.max(12, (Math.min(o.confirmations, o.min_conf) / Math.max(1, o.min_conf)) * 100)}%"></i></div>`;

const mainItem = (o) => {
  // В вырезе показываем напиток (а не еду), самый дорогой из заказа.
  const cat = (i) => S.menu.find((m) => m.id === i.item_id)?.category;
  const list = (o.items || []).map((i) => ({ ...i, category: cat(i) }));
  const drinks = list.filter((i) => i.category !== 'Еда');
  return (drinks.length ? drinks : list).sort((a, b) => b.price_fiat * b.qty - a.price_fiat * a.qty)[0] || null;
};

// Обратный отсчёт тикает в DOM без перерисовки.
setInterval(() => {
  if (!S.order || S.order.status !== 'pending') return;
  document.querySelectorAll('[data-cd]').forEach((el) => (el.textContent = countdown(S.order)));
}, 1000);

function brand() {
  return `<div class="brand"><span class="logo"><img src="/assets/icon-192.png" alt="" /></span><b>${esc(S.cafe.name)}</b></div>`;
}

function renderError(text) {
  clearInterval(D.showcaseTimer);
  $('#app').innerHTML = `<div class="empty enter">${prop('mascot_peek', 'err-mascot')}<div class="pearl bubble"><p>${esc(text)}</p></div></div>`;
}

// =====================================================================
// ДИСПЛЕЙ У КАССЫ
// =====================================================================
const D = { view: null, sig: '', showcaseI: 0, showcaseTimer: null };

async function displayTick() {
  let data;
  try {
    data = await api('/display');
  } catch (e) {
    if (e.status === 403) return renderError(e.message);
    return; // сеть моргнула
  }
  S.cafe = data.cafe;
  S.menu = data.menu;
  S.rate = data.rate;
  const o = data.order;
  const sig = o ? [o.code, o.status, o.phase, o.confirmations, o.remaining_zec].join('|') : 'idle';
  if (sig === D.sig) return;
  const prev = S.order;
  D.sig = sig;
  S.order = o;
  if (!o) return renderShowcase();
  if (o.status === 'paid') {
    const fresh = !prev || prev.code !== o.code || prev.status !== 'paid';
    return renderThanks(o, fresh);
  }
  renderBill(o, !prev || prev.code !== o.code);
}

const sceneProps = () => `${prop('velvet_trees', 'd-tree')}${prop('coffee_house', 'd-house')}${prop('mascot_zebra', 'd-zebra')}
  ${prop('chrome_star', 'd-star float')}${prop('bauble', 'd-ball float d2')}${prop('snowflake', 'd-flake float d3')}`;

function renderShowcase() {
  clearInterval(D.showcaseTimer);
  const drinks = S.menu.filter((m) => m.category !== 'Еда');
  const list = drinks.length ? drinks : S.menu;
  D.view = 'showcase';
  D.showcaseI = Math.max(0, list.findIndex((m) => iconName(m) === 'cappuccino'));
  $('#app').innerHTML = `
    <section class="display showcase">
      <div class="d-copy">
        <div class="d-top">${brand()}${rateChip()}</div>
        <h1 class="poster enter">Зимний кофе<br>за <em>ZEC</em></h1>
        <p class="lead enter-2">Скажите бариста, что приготовить. QR для оплаты появится здесь.</p>
        <div class="perks enter-3">
          <span class="pill-w">${svg('shield', 20)}Приватная оплата</span>
          <span class="pill-w">${svg('clock', 20)}Курс замораживаем на 15 минут</span>
        </div>
      </div>
      <div class="d-feature" id="displayProduct"></div>
      <div class="d-scene" aria-hidden="true">${sceneProps()}</div>
      ${driftEdge()}
    </section>`;
  const show = (dir) => {
    const it = list[D.showcaseI];
    const mount = $('#displayProduct');
    mount.innerHTML = it ? `<div class="feature pearl">${cutout(it, 'showcase', { arrows: list.length > 1, direction: dir })}
        <div class="f-info"><div><h2>${esc(it.name)}</h2><span class="muted num">${zecOf(it.price_fiat) ? `≈ ${zecOf(it.price_fiat)} ZEC` : ''}</span></div>${fiatAmount(it.price_fiat, sym())}</div></div>
      <div class="dots">${list.map((_, i) => `<i class="${i === D.showcaseI ? 'on' : ''}"></i>`).join('')}</div>` : '';
  };
  const advance = (dir) => {
    if (document.hidden || D.view !== 'showcase' || !list.length) return;
    D.showcaseI = (D.showcaseI + dir + list.length) % list.length;
    show(dir);
  };
  $('#displayProduct').addEventListener('click', (e) => {
    if (e.target.closest('button')) advance(e.target.closest('[data-prev]') ? -1 : 1);
  });
  show(1);
  if (list.length > 1) D.showcaseTimer = setInterval(() => { if (!motion.matches) advance(1); }, 6500);
}

function renderBill(o, isNew) {
  clearInterval(D.showcaseTimer);
  const lines = o.items.map((i) => `<div class="line">${iconHtml(i, esc)}<span class="n">${esc(i.name)}<small>× ${i.qty}</small></span><span class="p num">${money(i.price_fiat * i.qty)}</span></div>`).join('');
  const zec = o.phase === 'underpaid' ? o.remaining_zec : o.amount_zec;
  const sub = o.phase === 'underpaid'
    ? `осталось доплатить · получено ${esc(o.seen_zec)} ZEC`
    : `${money(o.total_fiat)} · курс 1 ZEC = ${money(o.rate)}`;
  const help = o.phase === 'confirming'
    ? '<h3>Платёж уже в сети</h3><p>Ждём подтверждение блоком, обычно 1–2 минуты. Можно забирать кофе.</p>'
    : '<h3>Наведите камеру кошелька</h3><p>Сумма и код заказа подставятся сами</p><div class="wallets"><span>Zashi</span><span>Zingo</span><span>Ywallet</span></div>';
  D.view = 'bill';
  $('#app').innerHTML = `
    <section class="display billing">
      <div class="d-copy">
        <div class="d-top">${brand()}${statusPill(o)}</div>
        <div class="amount-card pearl ${isNew ? 'enter' : ''}">
          <span class="cap">К оплате · ${esc(o.code)}</span>
          ${zecAmount(zec)}
          <span class="muted num">${sub}</span>
          ${o.phase === 'confirming' ? progressHtml(o) : ''}
          <div class="items">${lines}${o.tip_fiat ? `<div class="line tip"><span class="n">Чаевые бариста</span><span class="p num">${money(o.tip_fiat)}</span></div>` : ''}</div>
        </div>
        ${cluster('bill-cluster')}
      </div>
      <div class="d-pay">
        <div class="pearl bubble qr-bubble ${isNew ? 'enter-2' : ''}">${qrHtml(o)}${help}${SHIELD}</div>
        ${prop('mascot_peek', 'mascot-peek d-peek')}
      </div>
      ${driftEdge()}
    </section>`;
}

function renderThanks(o, fresh) {
  clearInterval(D.showcaseTimer);
  const it = mainItem(o);
  D.view = 'thanks';
  $('#app').innerHTML = `
    <section class="display payment-success">
      <div class="d-feature"><div class="feature pearl tall">${cutout(it, fresh ? 'brew' : 'ready')}</div></div>
      <div class="d-copy thanks">
        <div class="d-top">${brand()}${statusPill(o)}</div>
        <h1 class="poster enter">Оплачено!<br><em>Спасибо</em></h1>
        <p class="lead enter-2">Номер вашего заказа</p>
        <div class="code-pill num pop">${esc(o.code)}</div>
        <div class="enter-3">${SHIELD}</div>
      </div>
      <div class="d-scene" aria-hidden="true">${prop('velvet_trees', 'd-tree')}${prop('chrome_star', 'd-star float')}${prop('snowflake', 'd-flake float d3')}</div>
      ${driftEdge()}
    </section>`;
}

// =====================================================================
// САМОЗАКАЗ С ТЕЛЕФОНА
// =====================================================================
const O = { cat: 'Все', i: 0, cart: new Map(), tipPct: 0, step: 'menu', poll: null, saved: null, dir: 0 };
const SAVE_KEY = 'zb.self';

const visible = () => S.menu.filter((m) => O.cat === 'Все' || m.category === O.cat);
const cartSum = () => {
  let sum = 0, n = 0;
  for (const m of S.menu) {
    const q = O.cart.get(m.id) || 0;
    sum += q * m.price_fiat;
    n += q;
  }
  return { sum, n };
};

async function orderBoot() {
  try {
    const data = await api('/display');
    S.cafe = data.cafe;
    S.menu = data.menu;
    S.rate = data.rate;
  } catch (e) {
    return renderError(e.message);
  }
  if (tg) {
    tg.ready();
    tg.expand();
    tg.setHeaderColor?.('#0b33e0');
    tg.setBackgroundColor?.('#0b33e0');
    tg.setBottomBarColor?.('#f3f6ff');
  }
  // Если заказ уже создан (перезагрузили страницу), продолжаем с него.
  try { O.saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch { O.saved = null; }
  if (O.saved?.code) return resumeOrder();
  O.i = Math.max(0, S.menu.findIndex((m) => iconName(m) === 'cappuccino'));
  renderMenu();
}

function screen(cls, html, dock = '') {
  document.body.dataset.step = O.step;
  $('#app').innerHTML = `<div class="order ${cls}">${html}</div>${dock ? `<div class="dock">${dock}</div>` : ''}`;
  window.scrollTo(0, 0);
}

function renderMenu() {
  O.step = 'menu';
  const cats = ['Все', ...new Set(S.menu.map((m) => m.category))];
  const items = visible();
  O.i = Math.min(O.i, Math.max(0, items.length - 1));
  const it = items[O.i];
  const q = it ? O.cart.get(it.id) || 0 : 0;
  const { sum, n } = cartSum();
  const previousScroll = $('#rail')?.scrollLeft || 0;
  const keepScroll = O.step === 'menu' ? window.scrollY : 0;
  const cta = q
    ? `<button class="cta" data-cart>Оформить заказ <span class="sum num">· ${money(sum)}</span></button>`
    : `<button class="cta" data-add ${it ? '' : 'disabled'}>${svg('plus', 22)} Добавить <span class="sum num">· ${it ? money(it.price_fiat) : ''}</span></button>`;
  screen('ordering', `
    <section class="hero stage">
      <div class="hero-top">${brand()}${rateChip()}</div>
      <h1 class="poster">Зимний кофе<br>за <em>ZEC</em></h1>
      ${prop('velvet_trees', 'h-tree')}${prop('mascot_zebra', 'h-zebra')}${prop('coffee_house', 'h-house')}
      ${prop('chrome_star', 'h-star float')}${prop('bauble', 'h-ball float d2')}
      ${driftEdge()}
    </section>
    <section class="sheet-area">
      <div class="cats">${cats.map((c) => `<button class="pill-w" data-cat="${esc(c)}" aria-pressed="${c === O.cat}">${esc(c)}</button>`).join('')}</div>
      ${it ? `<div class="feature pearl">
        ${cutout(it, 'menu', { arrows: items.length > 1, direction: O.dir || 1 })}
        <div class="f-info">
          <div><h2>${esc(it.name)}</h2><span class="muted num">${zecOf(it.price_fiat) ? `≈ ${zecOf(it.price_fiat)} ZEC` : esc(it.category)}</span></div>
          ${q ? `<span class="stepper"><button data-sub aria-label="Убрать">${svg('minus', 20)}</button><b class="num">${q}</b><button data-add aria-label="Добавить">${svg('plus', 20)}</button></span>`
            : fiatAmount(it.price_fiat, sym())}
        </div>
      </div>` : '<div class="pearl empty-card"><h2>Меню пусто</h2></div>'}
      <div class="sec-head"><h2>Меню<sup>${items.length}</sup></h2><span class="more">листайте ›</span></div>
      <div class="rail" id="rail">${items.map((m, i) => `<button data-i="${i}" aria-pressed="${i === O.i}" class="tile ${i === O.i ? 'on' : ''}">
        ${O.cart.get(m.id) ? `<span class="q num">${O.cart.get(m.id)}</span>` : ''}${iconHtml(m, esc)}<b>${esc(m.name)}</b><span class="num">${money(m.price_fiat)}</span></button>`).join('')}</div>
    </section>`,
  `${n ? `<button class="round light bag" data-cart aria-label="Корзина: ${n}">${svg('bag', 24)}<span class="badge num">${n}</span></button>` : ''}${cta}`);
  window.scrollTo(0, keepScroll);
  const rail = $('#rail');
  rail.scrollLeft = previousScroll;
  const tile = $('.on', rail);
  if (tile) rail.scrollTo({ left: tile.offsetLeft - (rail.clientWidth - tile.offsetWidth) / 2, behavior: motion.matches || !O.dir ? 'instant' : 'smooth' });
  const selected = $('.cats [aria-pressed=true]');
  if (selected) selected.parentElement.scrollLeft = selected.offsetLeft - (selected.parentElement.clientWidth - selected.offsetWidth) / 2;
  const windowEl = $('#portal');
  if (!windowEl) return;
  let x0;
  windowEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    x0 = e.clientX;
    windowEl.setPointerCapture(e.pointerId);
  });
  windowEl.addEventListener('pointercancel', () => { x0 = null; });
  windowEl.addEventListener('pointerup', (e) => {
    if (x0 == null) return;
    const dx = e.clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 45) step(dx < 0 ? 1 : -1);
  });
}

function step(d) {
  const items = visible();
  if (!items.length) return;
  O.i = (O.i + d + items.length) % items.length;
  O.dir = d;
  vibrate(8);
  renderMenu();
}

document.addEventListener('click', async (e) => {
  if (MODE !== 'order') return;
  const t = e.target.closest('button');
  if (!t) return;
  const items = visible();
  const it = items[O.i];
  if (t.matches('[data-prev]')) return step(-1);
  if (t.matches('[data-next]')) return step(1);
  if (t.dataset.cat) { O.cat = t.dataset.cat; O.i = 0; O.dir = 0; return renderMenu(); }
  if (t.dataset.i != null) { const ni = Number(t.dataset.i); O.dir = ni >= O.i ? 1 : -1; O.i = ni; vibrate(8); return renderMenu(); }
  if (t.matches('[data-add]') && it) { O.cart.set(it.id, Math.min(20, (O.cart.get(it.id) || 0) + 1)); vibrate(12); O.dir = 0; return renderMenu(); }
  if (t.matches('[data-sub]') && it) { const q = (O.cart.get(it.id) || 0) - 1; q > 0 ? O.cart.set(it.id, q) : O.cart.delete(it.id); vibrate(8); O.dir = 0; return renderMenu(); }
  if (t.matches('[data-cart]')) return renderCart();
  if (t.dataset.line) {
    const id = Number(t.dataset.line);
    const q = (O.cart.get(id) || 0) + Number(t.dataset.d);
    q > 0 ? O.cart.set(id, Math.min(20, q)) : O.cart.delete(id);
    vibrate(8);
    return cartSum().n ? renderCart() : renderMenu();
  }
  if (t.dataset.tip != null) { O.tipPct = Number(t.dataset.tip); vibrate(10); return renderCart(); }
  if (t.matches('[data-back]')) { O.dir = 0; return renderMenu(); }
  if (t.matches('[data-checkout]')) return checkout(t);
  if (t.matches('[data-copy]')) {
    try { await navigator.clipboard.writeText(t.dataset.copy); toast('Скопировано'); } catch { toast('Не удалось скопировать'); }
    return;
  }
  if (t.matches('[data-sim]')) {
    try { renderOrderState(await api(`/orders/${O.saved.code}/simulate?k=${O.saved.key}`, { method: 'POST' })); } catch (err) { toast(err.message); }
    return;
  }
  if (t.matches('[data-new]')) {
    localStorage.removeItem(SAVE_KEY);
    O.saved = null;
    O.cart.clear();
    O.tipPct = 0;
    O.dir = 0;
    S.order = null;
    return renderMenu();
  }
});

function tipFor(pct, sum) { return Math.round((sum * pct) / 100); }

function renderCart() {
  O.step = 'cart';
  const { sum, n } = cartSum();
  const tip = tipFor(O.tipPct, sum);
  const lines = S.menu.filter((m) => O.cart.get(m.id)).map((m) => `
    <div class="line">${iconHtml(m, esc)}<div class="n"><b>${esc(m.name)}</b><small class="num">${money(m.price_fiat * O.cart.get(m.id))}</small></div>
      <span class="stepper"><button data-line="${m.id}" data-d="-1" aria-label="Убрать">${svg('minus', 18)}</button><b class="num">${O.cart.get(m.id)}</b><button data-line="${m.id}" data-d="1" aria-label="Добавить">${svg('plus', 18)}</button></span></div>`).join('');
  screen('on-stage cart', `
    <div class="bar"><button class="round sm" data-back aria-label="Назад к меню">${svg('back', 22)}</button><h1>Ваш заказ<sup class="num">${n}</sup></h1></div>
    <div class="pearl sheet enter">
      ${lines}
      <div class="sec-head"><h2>Чаевые бариста</h2></div>
      <div class="tips">${[0, 5, 10, 15].map((p) => `<button class="pill-w" data-tip="${p}" aria-pressed="${p === O.tipPct}">${p ? `${p}%` : 'Без'}<small class="num">${p ? money(tipFor(p, sum)) : '—'}</small></button>`).join('')}</div>
      <div class="total"><span>Итого</span><div>${fiatAmount(sum + tip, sym())}${zecOf(sum + tip) ? `<div class="muted num">≈ ${zecOf(sum + tip)} ZEC</div>` : ''}</div></div>
    </div>
    <p class="note enter-2">Курс зафиксируется на 15 минут, когда вы нажмёте «Оплатить».</p>
    ${prop('mascot_peek', 'mascot-peek dock-peek')}`,
  `<button class="round" data-back aria-label="Закрыть">${svg('close', 24)}</button><button class="cta" data-checkout>Оплатить в ZEC</button>`);
}

async function checkout(btn) {
  btn.disabled = true;
  btn.textContent = 'Выставляем счёт…';
  const { sum } = cartSum();
  try {
    const o = await api('/orders', {
      method: 'POST',
      body: { items: [...O.cart].map(([id, qty]) => ({ id, qty })), tip_fiat: tipFor(O.tipPct, sum) },
    });
    O.saved = { code: o.code, key: o.key };
    localStorage.setItem(SAVE_KEY, JSON.stringify(O.saved));
    O.cart.clear();
    tg?.HapticFeedback?.notificationOccurred?.('success');
    renderOrderState(o);
    startPoll();
  } catch (e) {
    toast(e.message);
    renderCart();
  }
}

async function resumeOrder() {
  try {
    const o = await api(`/orders/${O.saved.code}?k=${O.saved.key}`);
    renderOrderState(o);
    if (o.status === 'pending') startPoll();
  } catch {
    localStorage.removeItem(SAVE_KEY);
    O.saved = null;
    renderMenu();
  }
}

function startPoll() {
  clearInterval(O.poll);
  O.poll = setInterval(async () => {
    try {
      const o = await api(`/orders/${O.saved.code}?k=${O.saved.key}`);
      const sig = (x) => [x.status, x.phase, x.confirmations, x.remaining_zec].join('|');
      if (O.step !== 'pay' || o.code !== S.order?.code) return;
      if (sig(o) !== sig(S.order)) renderOrderState(o);
      if (o.status !== 'pending') clearInterval(O.poll);
    } catch { /* повторим */ }
  }, 2000);
}

function renderOrderState(o) {
  const prev = S.order;
  S.order = o;
  if (o.status === 'paid') return renderReady(o, prev?.status !== 'paid');
  O.step = 'pay';
  const ended = o.status !== 'pending';
  const zec = o.phase === 'underpaid' ? o.remaining_zec : o.amount_zec;
  const demo = S.cafe.demo && o.status === 'pending' && o.phase !== 'confirming';
  screen('on-stage pay', `
    <div class="bar center enter">${statusPill(o)}</div>
    <div class="amount-card pearl enter">
      ${zecAmount(zec)}
      <span class="muted num">${o.phase === 'underpaid' ? `доплата · получено ${esc(o.seen_zec)} ZEC` : `≈ ${money(o.total_fiat)} · заказ ${esc(o.code)}`}</span>
    </div>
    ${cluster('pay-cluster')}
    <div class="pearl bubble qr-bubble enter-2">
      ${qrHtml(o)}
      ${o.phase === 'confirming'
        ? `${progressHtml(o)}<h3>Платёж уже в сети</h3><p>Подойдите к баристе, заказ начнут готовить.</p>`
        : '<h3>Наведите камеру кошелька<br>или нажмите кнопку ниже</h3><p>Сумма и memo подставятся сами</p>'}
      <div class="mini-acts">
        <button class="pill-w" data-copy="${esc(o.memo)}">${svg('copy', 18)}Memo</button>
        ${demo ? `<button class="pill-w demo" data-sim>${svg('flask', 18)}Демо: я оплатил</button>` : ''}
      </div>
    </div>
    ${prop('mascot_peek', 'mascot-peek dock-peek')}`,
  ended ? '<button class="cta" data-new>Новый заказ</button>'
    : `<button class="round" data-copy="${esc(o.payment_uri)}" aria-label="Скопировать ссылку на оплату">${svg('link', 24)}</button><a class="cta" href="${esc(o.payment_uri)}">${svg('wallet', 22)} Открыть в кошельке</a>`);
}

function renderReady(o, fresh) {
  O.step = 'ready';
  const it = mainItem(o);
  const lines = o.items.map((i) => `<div class="r"><span>${esc(i.name)} × ${i.qty}</span><b class="num">${money(i.price_fiat * i.qty)}</b></div>`).join('');
  screen('on-stage ready', `
    <div class="feature pearl">${cutout(it, fresh ? 'brew' : 'ready')}</div>
    <h1 class="poster" id="readyTitle">Оплачено!<br><em>Готовим</em></h1>
    <div class="brew-steps"><span class="done">Оплачено</span><span id="bs2" class="on">Готовим</span><span id="bs3">Заберите</span></div>
    <div class="code-pill num">${esc(o.code)}</div>
    <p class="note">Покажите код баристе</p>
    <div class="receipt pearl">${lines}${o.tip_fiat ? `<div class="r"><span>Чаевые</span><b class="num">${money(o.tip_fiat)}</b></div>` : ''}
      <div class="r total-r"><span>Итого</span><b class="num">${money(o.total_fiat)} · ${esc(o.amount_zec)} ZEC</b></div>
      <div class="r"><span>Курс</span><b class="num">1 ZEC = ${money(o.rate)}</b></div>
      <div class="r">${SHIELD}</div></div>`,
  '<button class="cta" data-new>Заказать ещё</button>');
  const done = () => {
    $('#bs2')?.classList.replace('on', 'done');
    $('#bs3')?.classList.add('on');
    const h = $('#readyTitle');
    if (h) h.innerHTML = 'Готово!<br><em>Заберите</em>';
  };
  clearInterval(O.poll);
  if (!fresh || motion.matches) return done();
  const host = $('#portal');
  setTimeout(() => {
    if (!host.isConnected) return;
    done();
    tg?.HapticFeedback?.notificationOccurred?.('success');
  }, 6800);
}

// =====================================================================
if (!TOKEN) renderError('Откройте экран по ссылке из кассы: Настройки → Экран гостя.');
else if (MODE === 'order') orderBoot();
else {
  displayTick();
  setInterval(displayTick, 1500);
}
