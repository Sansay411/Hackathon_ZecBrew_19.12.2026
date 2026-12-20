// Public storefront. Reads only /api/public/storefront: menu, rate and chain height.
import { iconName } from '/icons.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const tenge = (v) => `${Math.round(v).toLocaleString('ru-RU')} ₸`;
const CATS = [['all', 'Всё'], ['Кофе', 'Кофе'], ['Не кофе', 'Без кофе'], ['Еда', 'Десерты']];
const FALLBACK = [
  ['Эспрессо', 'Кофе', 900], ['Американо', 'Кофе', 1100], ['Капучино', 'Кофе', 1400], ['Латте', 'Кофе', 1500],
  ['Флэт уайт', 'Кофе', 1600], ['Раф', 'Кофе', 1700], ['Матча латте', 'Не кофе', 1800], ['Какао', 'Не кофе', 1300],
  ['Круассан', 'Еда', 1200], ['Чизкейк', 'Еда', 1900],
].map(([name, category, price_fiat], id) => ({ id, name, category, price_fiat }));

let data = { menu: FALLBACK, rate: null, cafe: { network: 'test' }, chain: null };
let cat = 'all';

function img(m, cls) {
  const n = iconName(m);
  return n ? `<img class="${cls}" src="/assets/studio/${n}.webp" alt="" decoding="async" />` : '';
}
function drawMenu() {
  const unit = data.cafe.network === 'main' ? 'ZEC' : 'TAZ';
  const list = data.menu.filter((m) => cat === 'all' || m.category === cat);
  $('#tabs').innerHTML = CATS.map(([k, l]) => `<button role="tab" aria-selected="${k === cat}" class="${k === cat ? 'on' : ''}" data-cat="${esc(k)}">${l}</button>`).join('');
  $('#menu-grid').innerHTML = list.map((m, i) => `<article class="dish" style="--i:${i}">
    <div class="dish-stage studio">${img(m, 'dish-ph')}</div>
    <div class="dish-body"><h3>${esc(m.name)}</h3><p><b>${tenge(m.price_fiat)}</b>${data.rate ? `<small>≈ ${(Math.ceil(Math.round(m.price_fiat / data.rate * 1e8) / 1000) / 1e5).toString().replace('.', ',')} ${unit}</small>` : ''}</p></div>
  </article>`).join('');
}
function drawMarquee() {
  const items = data.menu.map((m) => `<span>${img(m, 'mq')}${esc(m.name)}</span>`).join('<i>✦</i>');
  $('#track').innerHTML = items + '<i>✦</i>' + items + '<i>✦</i>';
}
function drawLive() {
  const c = data.chain;
  const net = data.cafe.network === 'main' ? 'Mainnet' : 'Testnet';
  const el = $('#live');
  if (!el) return;
  const ok = c?.synced && c.tip && c.provider !== 'none';
  el.className = 'live ' + (ok ? 'ok' : c ? 'warn' : '');
  el.innerHTML = `<i></i><b>${net}</b><span>${ok ? 'блок ' + c.tip.toLocaleString('ru-RU') : c?.provider === 'none' ? 'нет проверки сети' : 'синхронизация'}</span>`;
}
async function load() {
  try {
    const res = await fetch('/api/public/storefront');
    if (res.ok) {
      const d = await res.json();
      data = { ...d, menu: d.menu?.length ? d.menu : FALLBACK };
    }
  } catch { /* static fallback */ }
  drawMenu();
  drawMarquee();
  drawLive();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (b) { cat = b.dataset.cat; drawMenu(); }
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

load();
setInterval(async () => {
  try { const r = await fetch('/api/public/storefront'); if (r.ok) { const d = await r.json(); data.chain = d.chain; drawLive(); } } catch {}
}, 20_000);
