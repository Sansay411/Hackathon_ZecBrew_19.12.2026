// Экран гостя ZecBrew.
//   /customer?t=TOKEN             — дисплей у кассы: витрина, счёт с QR, «оплачено», приготовление.
//   /customer?t=TOKEN&mode=order  — самозаказ с телефона: выбор напитка в 3D-вырезе, чаевые, оплата, статус.
import { iconHtml, iconName, ui3d, svg, initTelegram } from '/icons.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SYM = { kzt: '₸', usd: '$', rub: '₽', eur: '€' };
const qs = new URLSearchParams(location.search);
const TOKEN = qs.get('t') || '';
const MODE = qs.get('mode') === 'order' ? 'order' : 'display';
const tg = await initTelegram();
const motion = matchMedia('(prefers-reduced-motion: reduce)');

const S = { cafe: null, menu: [], rate: null, order: null };
const money = (v) => `${Math.round(v).toLocaleString('ru-RU')} ${SYM[S.cafe?.fiat] || ''}`;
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

// The WebP stays visible until the first successful WebGL draw.
const SHIELD = `<span class="shield-badge">${ui3d('shield')}Сумма и адрес скрыты в блокчейне</span>`;
const network = () => `<span class="network">${S.cafe.demo ? 'Демо' : S.cafe.network === 'main' ? 'Mainnet' : 'Testnet'}</span>`;

function portal(item, stage, arrows = false, direction = 1) {
  const name = iconName(item) || (item?.category === 'Еда' ? 'croissant' : 'cappuccino');
  const image = ui3d(name, 'sculpture', stage);
  return `<div class="portal" id="portal" data-recipe="${name}">
    <div class="window" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    ${image.replace('aria-hidden=', `data-direction="${direction}" data-order="${esc(S.order?.code || '')}" aria-hidden=`)}
    ${arrows ? `<div class="swipe-hint">
      <button data-prev aria-label="Предыдущая позиция">${svg('back')}</button>
      <button data-next aria-label="Следующая позиция">${svg('back')}</button>
    </div>` : ''}
  </div>`;
}

function countdown(o) {
  const left = Math.max(0, new Date(o.expires_at) - Date.now());
  return `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
}

function statusPill(o) {
  if (o.status === 'paid') return '<span class="pill paid"><i class="dot"></i>Оплачено</span>';
  if (o.status === 'expired') return '<span class="pill off"><i class="dot"></i>Счёт истёк</span>';
  if (o.status === 'cancelled') return '<span class="pill off"><i class="dot"></i>Заказ отменён</span>';
  if (o.phase === 'confirming') return `<span class="pill confirming"><i class="dot"></i>Платёж в сети · ${Math.min(o.confirmations, o.min_conf)} из ${o.min_conf}</span>`;
  if (o.phase === 'underpaid') return `<span class="pill warn"><i class="dot"></i>Ждём доплату · <span data-cd>${countdown(o)}</span></span>`;
  return `<span class="pill"><i class="dot"></i>Ждём оплату · <span data-cd>${countdown(o)}</span></span>`;
}

function qrHtml(o) {
  const dim = o.status !== 'pending' || o.phase === 'confirming';
  return `<div class="qr ${dim ? 'dim' : ''}"><img class="code" src="${o.qr}" alt="QR-код оплаты ZIP-321" />
    </div>`;
}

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

// =====================================================================
// ДИСПЛЕЙ У КАССЫ
// =====================================================================
const D = { view: null, sig: '', showcaseI: 0, showcaseTimer: null, paidAt: 0 };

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

function renderError(text) {
  clearInterval(D.showcaseTimer);
  $('#app').innerHTML = `<div class="empty enter">${ui3d('shield')}<p>${esc(text)}</p></div>`;
}

function renderShowcase() {
  clearInterval(D.showcaseTimer);
  const drinks = S.menu.filter(m => m.category !== 'Еда');
  const list = drinks.length ? drinks : S.menu;
  D.view = 'showcase';
  D.showcaseI = Math.max(0, list.findIndex(m => iconName(m) === 'cappuccino'));
  $('#app').innerHTML = `
    <section class="display showcase">
      <div class="left" id="displayProduct"></div>
      <div class="right intro">
        ${header('')}
        <h1>Кофе за ZEC</h1>
        <p class="lead">Скажите бариста, что приготовить. Здесь появится QR-код для оплаты.</p>
        <div class="perks">
          <div class="perk">${ui3d('shield')}<div><b>Приватная оплата</b><span>Сумма и адрес скрыты в блокчейне</span></div></div>
          <div class="perk">${ui3d('zec_coin')}<div><b>${S.rate ? `1 ZEC ≈ ${money(S.rate)}` : 'Фиксированный курс'}</b><span>Курс не изменится до конца действия счёта</span></div></div>
        </div>
      </div>
    </section>`;
  const show = dir => {
    const it = list[D.showcaseI];
    const mount = $('#displayProduct');
    mount.innerHTML = it ? `${portal(it, 'showcase', list.length > 1, dir)}
      <div class="showcase-name"><b>${esc(it.name)}</b><strong class="num">${money(it.price_fiat)}</strong></div>
      <div class="dots">${list.map((_, i) => `<i class="${i === D.showcaseI ? 'on' : ''}"></i>`).join('')}</div>`
      : ui3d('vault', 'empty-gift', 'preview');
  };
  const advance = dir => {
    if (document.hidden || D.view !== 'showcase' || !list.length) return;
    D.showcaseI = (D.showcaseI + dir + list.length) % list.length;
    show(dir);
  };
  $('#displayProduct').addEventListener('click', e => {
    if (e.target.closest('button')) advance(e.target.closest('[data-prev]') ? -1 : 1);
  });
  show(1);
  if (list.length > 1) D.showcaseTimer = setInterval(() => {
    if (!motion.matches) advance(1);
  }, 6500);
}

function renderBill(o, isNew) {
  clearInterval(D.showcaseTimer);
  const it = mainItem(o);
  const lines = o.items.map((i) => `<div class="line">${iconHtml(i, esc)}<span class="n">${esc(i.name)} <span class="muted">× ${i.qty}</span></span><span class="p num">${money(i.price_fiat * i.qty)}</span></div>`).join('');
  const amount = o.phase === 'underpaid'
    ? `<div><div class="zec num">${esc(o.remaining_zec)}<small>ZEC</small></div><div class="muted">осталось доплатить · получено ${esc(o.seen_zec)} ZEC</div></div>`
    : `<div><div class="zec num">${esc(o.amount_zec)}<small>ZEC</small></div></div>`;
  const conf = o.phase === 'confirming' ? `<div class="progress"><i style="width:${Math.max(12, (Math.min(o.confirmations, o.min_conf) / Math.max(1, o.min_conf)) * 100)}%"></i></div>` : '';
  const help = o.phase === 'confirming'
    ? '<b>Платёж уже в сети</b><span>Ждём подтверждение блоком, обычно 1–2 минуты. Можно забирать кофе, касса сама отметит оплату.</span>'
    : `<b>Наведите камеру кошелька</b><span>Сумма и код заказа подставятся сами. Курс зафиксирован. 1 ZEC = ${money(o.rate)}.</span><div class="wallets"><span>Zashi</span><span>Zingo</span><span>Ywallet</span></div>`;
  D.view = 'bill';
  $('#app').innerHTML = `
    <section class="display billing">
      <div class="left">
        ${portal(it, 'bill')}
        <div class="showcase-name"><b>${esc(it?.name || S.cafe.name)}</b></div>
      </div>
      <div class="right bill glass ${isNew ? 'enter-2' : ''}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">${statusPill(o)}<span class="muted mono">${esc(o.code)}</span></div>
        <div class="items">${lines}</div>
        ${o.tip_fiat ? `<div class="line"><span class="n muted">Чаевые бариста</span><span class="p num">${money(o.tip_fiat)}</span></div>` : ''}
        <div class="sum">${amount}<div class="fiat num">${money(o.total_fiat)}</div></div>
        ${conf}
        <div class="qr-wrap">${qrHtml(o)}<div class="qr-help">${help}${SHIELD}</div></div>
      </div>
    </section>`;
}

function renderThanks(o, fresh) {
  clearInterval(D.showcaseTimer);
  const it = mainItem(o);
  D.view = 'thanks';
  $('#app').innerHTML = `
    <section class="display payment-success">
      <div class="left">${portal(it, fresh ? 'brew' : 'ready')}</div>
      <div class="right thanks">
        <div class="check pop">${svg('check', 44)}</div>
        <h2 class="enter">Оплачено!<br>Спасибо</h2>
        <p class="lead">Номер вашего заказа</p>
        <div class="code num">${esc(o.code)}</div>
        ${SHIELD}
      </div>
    </section>`;
}

// =====================================================================
// САМОЗАКАЗ С ТЕЛЕФОНА
// =====================================================================
const O = { cat: 'Все', i: 0, cart: new Map(), tipPct: 0, step: 'menu', poll: null, saved: null };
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
    tg.setHeaderColor?.('#eaf3ff');
    tg.setBackgroundColor?.('#eaf3ff');
  }
  // Если заказ уже создан (перезагрузили страницу), продолжаем с него.
  try { O.saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch { O.saved = null; }
  if (O.saved?.code) return resumeOrder();
  O.i = Math.max(0, S.menu.findIndex(m => iconName(m) === 'cappuccino'));
  renderMenu();
}

function header(sub) {
  return `<header><img src="/assets/logo.png" alt="" /><div class="t"><b>${esc(S.cafe.name)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>${network()}</header>`;
}

function renderMenu() {
  O.step = 'menu';
  const cats = ['Все', ...new Set(S.menu.map(m => m.category))];
  const items = visible();
  O.i = Math.min(O.i, Math.max(0, items.length - 1));
  const it = items[O.i];
  const q = it ? O.cart.get(it.id) || 0 : 0;
  const { sum, n } = cartSum();
  const previousScroll = $('#rail')?.scrollLeft || 0;
  $('#app').innerHTML = `<div class="order ordering">
    ${header('')}
    <div class="cats">${cats.map(c => `<button data-cat="${esc(c)}" aria-pressed="${c === O.cat}">${esc(c)}</button>`).join('')}</div>
    ${it ? portal(it, 'menu', items.length > 1, O.dir || 1) : ''}
    <div class="picked">${it ? `<h2>${esc(it.name)}</h2>
      <div class="price"><b class="num">${money(it.price_fiat)}</b>${S.rate ? `<span class="num">≈ ${(it.price_fiat / S.rate).toFixed(4)} ZEC</span>` : ''}</div>` : '<h2>Меню пусто</h2>'}
    </div>
    <div class="rail" id="rail">${items.map((m, i) => `<button data-i="${i}" aria-pressed="${i === O.i}" class="${i === O.i ? 'on' : ''}">
      ${O.cart.get(m.id) ? `<span class="q">${O.cart.get(m.id)}</span>` : ''}${iconHtml(m, esc)}${esc(m.name)}</button>`).join('')}</div>
  </div>
  <div class="dock"><div class="row">
    ${q ? `<span class="stepper"><button data-sub aria-label="Убрать">${svg('minus')}</button><span>${q}</span><button data-add aria-label="Добавить">${svg('plus')}</button></span>`
      : `<button class="${n ? 'btn-glass' : 'btn-gold'}" data-add ${it ? '' : 'disabled'}>${svg('plus')} ${n ? 'Добавить' : 'Добавить в заказ'}</button>`}
    ${n ? `<button class="btn-gold" data-cart>${svg('bag')} ${money(sum)}</button>` : ''}
  </div></div>`;
  const rail = $('#rail');
  rail.scrollLeft = previousScroll;
  const tile = $('.on', rail);
  if (tile) rail.scrollTo({ left: tile.offsetLeft - (rail.clientWidth - tile.offsetWidth) / 2,
    behavior: motion.matches || !O.dir ? 'instant' : 'smooth' });
  const selected = $('.cats [aria-pressed=true]');
  selected.parentElement.scrollLeft = selected.offsetLeft - (selected.parentElement.clientWidth - selected.offsetWidth) / 2;
  const windowEl = $('#portal');
  if (!windowEl) return;
  let x0;
  windowEl.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    x0 = e.clientX;
    windowEl.setPointerCapture(e.pointerId);
  });
  windowEl.addEventListener('pointercancel', () => { x0 = null; });
  windowEl.addEventListener('pointerup', e => {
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
  if (t.dataset.cat) { O.cat = t.dataset.cat; O.i = 0; return renderMenu(); }
  if (t.dataset.i != null) { const ni = Number(t.dataset.i); O.dir = ni >= O.i ? 1 : -1; O.i = ni; vibrate(8); return renderMenu(); }
  if (t.matches('[data-add]') && it) { O.cart.set(it.id, Math.min(20, (O.cart.get(it.id) || 0) + 1)); vibrate(12); return O.step === 'cart' ? renderCart() : renderMenu(); }
  if (t.matches('[data-sub]') && it) { const q = (O.cart.get(it.id) || 0) - 1; q > 0 ? O.cart.set(it.id, q) : O.cart.delete(it.id); vibrate(8); return renderMenu(); }
  if (t.matches('[data-cart]')) return renderCart();
  if (t.dataset.line) {
    const id = Number(t.dataset.line);
    const q = (O.cart.get(id) || 0) + Number(t.dataset.d);
    q > 0 ? O.cart.set(id, Math.min(20, q)) : O.cart.delete(id);
    vibrate(8);
    return cartSum().n ? renderCart() : renderMenu();
  }
  if (t.dataset.tip != null) { O.tipPct = Number(t.dataset.tip); vibrate(10); return renderCart(); }
  if (t.matches('[data-back]')) return renderMenu();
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
    S.order = null;
    return renderMenu();
  }
});

function tipFor(pct, sum) { return Math.round((sum * pct) / 100); }

function renderCart() {
  O.step = 'cart';
  const { sum } = cartSum();
  const tip = tipFor(O.tipPct, sum);
  const lines = S.menu.filter((m) => O.cart.get(m.id)).map((m) => `
    <div class="line">${iconHtml(m, esc)}<div class="n">${esc(m.name)}<small class="num">${money(m.price_fiat * O.cart.get(m.id))}</small></div>
      <span class="stepper"><button data-line="${m.id}" data-d="-1" aria-label="Убрать">${svg('minus', 18)}</button><span>${O.cart.get(m.id)}</span><button data-line="${m.id}" data-d="1" aria-label="Добавить">${svg('plus', 18)}</button></span></div>`).join('');
  $('#app').innerHTML = `<div class="order">
    ${header('Ваш заказ')}
    <div class="sheet glass enter">
      <h3>Заказ</h3>${lines}
      <h3 style="margin-top:6px">Чаевые бариста</h3>
      <div class="tips">${[0, 5, 10, 15].map((p) => `<button data-tip="${p}" class="${p === O.tipPct ? 'on' : ''}">${p ? `${p}%` : 'Нет'}<small class="num">${p ? money(tipFor(p, sum)) : '—'}</small></button>`).join('')}</div>
      <div class="total"><span class="muted">Итого</span><div style="text-align:right"><b class="num">${money(sum + tip)}</b>${S.rate ? `<div class="muted num" style="font-size:13px">≈ ${((sum + tip) / S.rate).toFixed(4)} ZEC</div>` : ''}</div></div>
    </div>
    <p class="muted enter-2" style="text-align:center;font-size:13px;margin:14px 8px">Курс зафиксируется на 15 минут, когда вы нажмёте «Оплатить».</p>
  </div>
  <div class="dock"><div class="row"><button class="btn-glass" data-back aria-label="Назад">${svg('back')}</button><button class="btn-gold shine" data-checkout>Оплатить в ZEC</button></div></div>`;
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
  $('#app').innerHTML = `<div class="order">
    ${header(`Заказ ${o.code}`)}
    <div class="pay">
      <div class="enter">${statusPill(o)}</div>
      <div class="amount enter"><div class="zec num gold-text">${esc(o.phase === 'underpaid' ? o.remaining_zec : o.amount_zec)}<small>ZEC</small></div>
        <div class="muted num">${money(o.total_fiat)}${o.tip_fiat ? ` · включая чаевые ${money(o.tip_fiat)}` : ''}</div></div>
      <div class="enter-2">${qrHtml(o)}</div>
      ${o.phase === 'confirming' ? `<div class="progress" style="width:80%"><i style="width:${Math.max(12, (Math.min(o.confirmations, o.min_conf) / Math.max(1, o.min_conf)) * 100)}%"></i></div>
        <p class="muted" style="margin:0">Платёж уже в сети. Подойдите к баристе, заказ начнут готовить.</p>` : ''}
      ${ended ? '' : `<div class="acts enter-3">
        <a class="btn-gold shine" href="${esc(o.payment_uri)}">Открыть в кошельке</a>
        <button class="btn-glass" data-copy="${esc(o.payment_uri)}">Ссылка</button>
        <button class="btn-glass" data-copy="${esc(o.memo)}">Memo</button>
      </div>`}
      ${S.cafe.demo && o.status === 'pending' && o.phase !== 'confirming' ? `<button class="btn-violet" data-sim style="width:100%">${svg('flask')} Демо: я оплатил</button>` : ''}
      ${ended ? '<button class="btn-gold" data-new style="width:100%">Новый заказ</button>' : ''}
      <div class="enter-3">${SHIELD}</div>
    </div></div>`;
}

function renderReady(o, fresh) {
  O.step = 'ready';
  const it = mainItem(o);
  const lines = o.items.map((i) => `<div class="r"><span>${esc(i.name)} × ${i.qty}</span><b class="num">${money(i.price_fiat * i.qty)}</b></div>`).join('');
  $('#app').innerHTML = `<div class="order ready">
    ${header('Оплачено')}
    ${portal(it, fresh ? 'brew' : 'ready')}
    <div class="brew-steps"><span class="done">Оплачено</span><span id="bs2" class="on">Готовим</span><span id="bs3">Код заказа</span></div>
    <h2 id="readyTitle">Готовим ваш заказ</h2>
    <div class="muted">Покажите код баристе</div>
    <div class="code gold-text mono">${esc(o.code)}</div>
    <div class="receipt glass">${lines}${o.tip_fiat ? `<div class="r"><span>Чаевые</span><b class="num">${money(o.tip_fiat)}</b></div>` : ''}
      <div class="r" style="border-top:1px solid var(--line);padding-top:8px"><span>Итого</span><b class="num">${money(o.total_fiat)} · ${esc(o.amount_zec)} ZEC</b></div>
      <div class="r"><span>Курс</span><b class="num">1 ZEC = ${money(o.rate)}</b></div>
      <div style="padding-top:6px">${SHIELD}</div></div>
  </div>
  <div class="dock"><div class="row"><button class="btn-glass" data-new>Заказать ещё</button></div></div>`;
  const done = () => {
    $('#bs2')?.classList.replace('on', 'done');
    $('#bs3')?.classList.add('on');
    const h = $('#readyTitle');
    if (h) h.textContent = 'Заказ оплачен';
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
if (!TOKEN) renderError('Откройте экран по ссылке из кассы: Настройки → Экран клиента.');
else if (MODE === 'order') orderBoot();
else {
  displayTick();
  setInterval(displayTick, 1500);
}
