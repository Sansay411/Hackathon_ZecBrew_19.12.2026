// Public storefront. Reads only /api/public/storefront: menu, rate and chain height.
import { iconName } from '/icons.js';
import { LANGS, LANG_LABELS, CAT_LABELS, ITEM_LABELS, SITE_TEXT } from '/ui/site-i18n.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let data = { menu: [], rate: null, cafe: {}, chain: null };
let availability = 'loading', refreshing = false, requestSeq = 0;
let cat = 'all';
let lang = 'ru';
try {
  const saved = localStorage.getItem('zb.site.lang');
  if (LANGS.includes(saved)) lang = saved;
} catch { /* storage blocked */ }

const t = (key) => SITE_TEXT[lang]?.[key] ?? SITE_TEXT.ru[key] ?? '';
const locale = () => lang === 'en' ? 'en-US' : lang === 'kk' ? 'kk-KZ' : 'ru-RU';
const itemName = (name) => ITEM_LABELS[lang]?.[name] || name;
const fiatAmount = (v) => {
  const code = String(data.cafe.fiat || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return Number(v).toLocaleString(locale());
  return new Intl.NumberFormat(locale(), { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(v));
};

function applyLang(next) {
  lang = LANGS.includes(next) ? next : 'ru';
  try { localStorage.setItem('zb.site.lang', lang); } catch { /* storage blocked */ }
  document.documentElement.lang = lang;
  document.title = t('meta.title');
  for (const el of document.querySelectorAll('[data-i18n]')) {
    const val = t(el.dataset.i18n);
    if (val) el.textContent = val;
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    const val = t(el.dataset.i18nHtml);
    if (val) el.innerHTML = val;
  }
  const sw = $('#lang-switch');
  if (sw) {
    sw.innerHTML = LANGS.map((l) =>
      `<button type="button" data-lang="${l}" class="${l === lang ? 'on' : ''}" aria-pressed="${l === lang}">${LANG_LABELS[l]}</button>`).join('');
  }
  drawMenu();
  drawMarquee();
  drawLive();
}

function img(m, cls) {
  const n = iconName(m);
  return n ? `<img class="${cls}" src="/assets/studio/${n}.webp" alt="" decoding="async" />` : '';
}
function drawMenu() {
  const unit = data.cafe.network === 'main' ? 'ZEC' : 'TAZ';
  const labels = CAT_LABELS[lang] || CAT_LABELS.ru;
  const categories = ['all', ...new Set(data.menu.map(m => m.category))];
  if (!categories.includes(cat)) cat = 'all';
  const list = data.menu.filter((m) => cat === 'all' || m.category === cat);
  $('#tabs').innerHTML = (data.menu.length ? categories : []).map((k) =>
    `<button role="tab" aria-selected="${k === cat}" class="${k === cat ? 'on' : ''}" data-cat="${esc(k)}">${esc(labels[k] || k)}</button>`).join('');
  $('#menu-grid').innerHTML = list.map((m, i) => `<article class="dish" style="--i:${i}">
    <div class="dish-stage studio">${img(m, 'dish-ph')}</div>
    <div class="dish-body"><h3>${esc(itemName(m.name))}</h3><p><b>${esc(fiatAmount(m.price_fiat))}</b>${data.rate ? `<small>≈ ${(Math.ceil(Math.round(m.price_fiat / data.rate * 1e8) / 1000) / 1e5).toString().replace('.', lang === 'en' ? '.' : ',')} ${unit}</small>` : ''}</p></div>
  </article>`).join('') || `<p role="status">${esc(t('menu.' + (availability === 'ready' ? 'empty' : availability)))}</p>`;
}
function drawMarquee() {
  const items = data.menu.map((m) => `<span>${img(m, 'mq')}${esc(itemName(m.name))}</span>`).join('<i>✦</i>');
  $('#track').innerHTML = items ? items + '<i>✦</i>' + items + '<i>✦</i>' : '';
}
function drawLive() {
  const c = data.chain;
  const net = data.cafe.network === 'main' ? 'Mainnet' : 'Testnet';
  const el = $('#live');
  if (!el) return;
  const ok = c?.synced && c.tip && c.provider !== 'none';
  el.className = 'live ' + (ok ? 'ok' : c ? 'warn' : '');
  el.innerHTML = `<i></i><b>${data.cafe.network ? net : 'Zcash'}</b><span>${ok ? t('live.block') + ' ' + c.tip.toLocaleString(locale()) : c?.provider === 'none' ? t('live.none') : t('live.sync')}</span>`;
}
async function load() {
  if (document.hidden || refreshing) return;
  refreshing = true;
  const seq = ++requestSeq;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('/api/public/storefront', { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) throw new Error('menu unavailable');
    const d = await res.json();
    if (!Array.isArray(d.menu) || !d.cafe) throw new Error('incomplete menu');
    if (seq !== requestSeq) return;
    const unchanged = availability === 'ready' && JSON.stringify([data.menu, data.rate, data.cafe]) === JSON.stringify([d.menu, d.rate, d.cafe]);
    data = d; availability = 'ready';
    if (!unchanged) { drawMenu(); drawMarquee(); }
    drawLive();
  } catch {
    if (seq === requestSeq) offline();
  } finally { refreshing = false; clearTimeout(timer); }
}
function offline() {
  ++requestSeq;
  availability = 'offline'; data = { ...data, menu: [], rate: null, chain: null };
  drawMenu(); drawMarquee(); drawLive();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (b) { cat = b.dataset.cat; drawMenu(); return; }
  const l = e.target.closest('[data-lang]');
  if (l && LANGS.includes(l.dataset.lang)) applyLang(l.dataset.lang);
});

// Reveal on scroll.
const io = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
}, { rootMargin: '0px 0px -8% 0px' });
document.querySelectorAll('.reveal').forEach((el, i) => { el.style.setProperty('--d', (i % 4) * 70 + 'ms'); io.observe(el); });

// Sticky nav state.
const nav = $('#nav');
addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 20), { passive: true });

// Hero parallax: the light and the cup move against each other.
const art = $('#art');
if (!reduced && art && matchMedia('(pointer: fine)').matches) {
  addEventListener('pointermove', (e) => {
    const x = e.clientX / innerWidth - .5, y = e.clientY / innerHeight - .5;
    art.style.setProperty('--px', x.toFixed(3));
    art.style.setProperty('--py', y.toFixed(3));
  }, { passive: true });
}

applyLang(lang);
void load();
window.addEventListener('offline', offline);
window.addEventListener('online', load);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void load(); });
setInterval(() => { void load(); }, 20_000);
