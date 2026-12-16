import { svg } from '/icons.js';

// Public catalogue mirrors the default Cloud menu. A web visit needs no session
// and never creates an invoice: Telegram owns the actual ordering interaction.
const menu = [
  ['espresso', 'Эспрессо', 'coffee', 900, 'Плотный шот с насыщенным вкусом.', 'Чёрный кофе'],
  ['americano', 'Американо', 'coffee', 1100, 'Эспрессо с горячей водой.', 'Чёрный кофе'],
  ['cappuccino', 'Капучино', 'coffee', 1400, 'Эспрессо под плотной молочной пеной.', 'С молоком'],
  ['latte', 'Латте', 'coffee', 1500, 'Много молока и один шот эспрессо.', 'С молоком'],
  ['flatwhite', 'Флэт уайт', 'coffee', 1600, 'Крепче латте: двойной эспрессо и молоко.', 'С молоком'],
  ['raf', 'Раф', 'coffee', 1700, 'Эспрессо и сливки, взбитые вместе.', 'Со сливками'],
  ['matcha', 'Матча латте', 'other', 1800, 'Зелёный чай матча с молоком.', 'Без кофе'],
  ['cocoa', 'Какао', 'other', 1300, 'Горячий шоколадный напиток.', 'Без кофе'],
  ['croissant', 'Круассан', 'food', 1200, 'Слоёное тесто с хрустящей корочкой.', 'Выпечка'],
  ['cheesecake', 'Чизкейк', 'food', 1900, 'Сливочная начинка на песочной основе.', 'Десерт'],
];
const tabs = [['all', 'Все'], ['coffee', 'Кофе'], ['other', 'Без кофе'], ['food', 'Десерты']];
const labels = Object.fromEntries(tabs);
const telegram = 'https://t.me/ZecBrewDemoBot?startapp';
const price = value => value.toLocaleString('ru-RU') + ' ₸';
const normalize = value => value.toLocaleLowerCase('ru').normalize('NFKC').replaceAll('ё', 'е').trim();
const linkToApp = () => `<a class="zb-site-cta" href="${telegram}">Заказ в Telegram ${svg('arrow', 16)}</a>`;
const img = id => `/assets/3d/${id}.webp`;
const ordered = ['cappuccino', 'latte', 'espresso', 'americano', 'flatwhite', 'raf', 'matcha', 'cocoa', 'croissant', 'cheesecake']
  .map(id => menu.find(item => item[0] === id));
// Same illustrative fixed conversion as tgcloud/lib/demo.js. Never a live quote.
const sampleRate = 100_000;
const zecFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 3, maximumFractionDigits: 5 });
const zec = amount => zecFormat.format(amount / sampleRate) + ' ZEC';
const first = ordered[0];
const currencies = amount => `<span class="zb-site-price"><b>${zec(amount)}</b><span>${price(amount)}</span></span>`;

const countText = n => `${n} ${n % 100 >= 11 && n % 100 <= 14 || n % 10 === 0 || n % 10 >= 5 ? 'позиций' : n % 10 === 1 ? 'позиция' : 'позиции'}`;

function card([id, name, category, amount, note]) {
  return `<article class="zb-site-card" data-recipe="${id}" data-kind="${category}">
    <button class="zb-site-card-info" type="button" data-product="${id}" aria-haspopup="dialog" aria-label="${name}, ${zec(amount)}, ${price(amount)}. Подробнее">
      <span class="zb-site-art"><img src="${img(id)}" width="108" height="108" alt="" loading="lazy" decoding="async"></span>
      <span class="zb-site-product">
        <strong>${name}</strong>
        <span>${note}</span>
        ${currencies(amount)}
      </span>
      <span class="zb-site-open">${svg('arrow', 16)}</span>
    </button>
  </article>`;
}

function matchesSearch(query, [id, name, category, , note, kind]) {
  const haystack = normalize(`${id} ${name} ${labels[category]} ${note} ${kind}`);
  return query.split(/\s+/).every(token => haystack.includes(token));
}

export async function renderSite(host = document.getElementById('app')) {
  if (!host || host.dataset.publicSite) return;
  host.dataset.publicSite = 'true';
  document.title = 'ZecBrew · Кофе и Zcash';
  document.documentElement.lang = 'ru';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#f5f5f7');
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = '/site.css';
  style.dataset.zbSite = '';
  if (!document.querySelector('link[data-zb-site]')) document.head.append(style);
  document.documentElement.classList.remove('zb-cloud');
  document.documentElement.classList.add('zb-public');
  document.body.classList.remove('till', 'has-main');
  host.innerHTML = `<div class="zb-site" id="zb-site-start">
    <a class="zb-site-skip" href="#zb-site-menu">Перейти к меню</a>
    <header class="zb-site-head">
      <a class="zb-site-brand" href="#zb-site-start" aria-label="ZecBrew · к началу страницы"><img src="/assets/brand.svg" alt="ZecBrew" width="138" height="29"></a>
      <nav aria-label="Страница ZecBrew"><a href="#zb-site-menu">Меню</a><a href="#zb-site-about">Как работает ZEC</a></nav>
      ${linkToApp()}
    </header>
    <section class="zb-site-intro" aria-labelledby="zb-site-hero-title">
      <div class="zb-site-feature-copy">
        <h1 id="zb-site-hero-title">Кофе<br>за ZEC</h1>
        <p>Попробуй оплату в Zcash без кошелька и списаний.</p>
        <a href="#zb-site-menu" class="zb-site-jump">К меню ${svg('arrow', 17)}</a>
      </div>
      <button type="button" class="zb-site-feature" data-product="${first[0]}" aria-haspopup="dialog" aria-label="${first[1]}, ${zec(first[3])}. Подробнее">
        <img class="zb-site-feature-cup" src="${img(first[0])}" alt="" width="420" height="420" fetchpriority="high">
        <img class="zb-site-feature-coin" src="${img('zec_coin')}" alt="" width="142" height="142" fetchpriority="high">
        <span class="zb-site-spotlight">${first[1]} <b>${zec(first[3])}</b> ${svg('arrow', 16)}</span>
      </button>
    </section>
    <section class="zb-site-menu" id="zb-site-menu" aria-labelledby="zb-site-menu-title" tabindex="-1">
      <header class="zb-site-menu-head">
        <h2 id="zb-site-menu-title">Меню</h2>
        <form class="zb-site-search" role="search" aria-label="Поиск напитка или десерта">
          <label for="zb-site-q">${svg('search', 19)}<span class="sr">Найти в меню</span></label>
          <input id="zb-site-q" type="search" inputmode="search" autocomplete="off" placeholder="Найти в меню" aria-controls="zb-site-results">
          <button type="button" data-clear-search aria-label="Очистить поиск" hidden>${svg('close', 18)}</button>
        </form>
      </header>
      <div class="zb-site-toolbar">
        <div class="zb-site-tabs" role="group" aria-label="Категории меню">
          ${tabs.map(([id, label]) => `<button type="button" data-filter="${id}" aria-pressed="${id === 'all'}" aria-controls="zb-site-results">${label}</button>`).join('')}
        </div>
        <a class="zb-site-rate" href="#zb-site-about" aria-label="Об условном курсе ZEC">Условный курс: 1 ZEC = ${price(sampleRate)} ${svg('arrow',15)}</a>
      </div>
      <p class="sr" data-menu-status role="status"></p>
      <div class="zb-site-grid" id="zb-site-results"></div>
    </section>
    <section class="zb-site-about" id="zb-site-about">
      <h2>Как работает ZEC</h2>
      <p>ZEC — единица криптовалюты Zcash. Здесь мы используем условный курс, а не рыночную цену: <b>1 ZEC = ${price(sampleRate)}.</b></p>
      <details>
        <summary>Как оплатить кофе двумя частями? ${svg('plus', 18)}</summary>
        <p>В Telegram добавь капучино за ${price(first[3])} и оформи заказ. В вариантах оплаты выбери «Внести половину». После первого взноса останется ${zec(first[3] / 2)}. Нажми «Внести остаток», и оба взноса появятся в одном чеке.</p>
      </details>
      <details>
        <summary>Нужен ли кошелёк? ${svg('plus', 18)}</summary>
        <p>Нет. Это пример расчёта без реальных переводов и выдачи напитков. Подключать кошелёк или отправлять криптовалюту не нужно.</p>
      </details>
    </section>
    <footer class="zb-site-foot"><span>ZecBrew</span><a href="#zb-site-start">Наверх ${svg('arrow',16)}</a></footer>
    <dialog class="zb-site-detail" aria-labelledby="zb-site-product-name">
      <button type="button" data-close-product aria-label="Закрыть карточку">${svg('close', 21)}</button>
      <div data-product-details></div>
      <div class="zb-site-detail-actions">${linkToApp()}<small>Без списания средств.</small></div>
    </dialog>
  </div>`;

  let active = 'all', returnFocus = null;
  const grid = host.querySelector('.zb-site-grid');
  const input = host.querySelector('#zb-site-q');
  const clear = host.querySelector('[data-clear-search]');
  const countLabel = host.querySelector('[data-menu-status]');
  const filters = Array.from(host.querySelectorAll('[data-filter]'));
  const dialog = host.querySelector('dialog');
  grid.innerHTML = ordered.map(card).join('') + `<div class="zb-site-empty" hidden>
    ${svg('cup', 29)}<b>Ничего не нашли</b><p>Измени запрос или посмотри всё меню.</p>
    <button type="button" data-reset-filters>Показать всё</button></div>`;
  const cards = [...grid.querySelectorAll('.zb-site-card')];
  const empty = grid.querySelector('.zb-site-empty');
  function refresh() {
    const q = normalize(input.value);
    let count = 0;
    cards.forEach((el, i) => {
      const item = ordered[i];
      const visible = (active === 'all' || active === item[2]) && matchesSearch(q, item);
      el.hidden = !visible;
      if (visible) count++;
    });
    empty.hidden = count > 0;
    clear.hidden = input.value === '';
    const next = `${q ? 'Поиск' : 'Меню'} · ${labels[active]} · ${countText(count)}`;
    if (countLabel.textContent !== next) countLabel.textContent = next;
  }
  function filter(id) {
    active = id;
    for (const button of filters) {
      button.setAttribute('aria-pressed', button.dataset.filter === id);
    }
    refresh();
  }
  function openProduct(trigger) {
    const item = menu.find(line => line[0] === trigger.dataset.product);
    if (!item || dialog.open) return;
    const [id, name, category, amount, desc, kind] = item;
    returnFocus = trigger;
    dialog.dataset.kind = category;
    dialog.querySelector('[data-product-details]').innerHTML = `<div class="zb-site-detail-art">
      <img src="${img(id)}" width="300" height="180" alt="" decoding="async">
    </div>
    <div class="zb-site-detail-copy">
      <span>${kind}</span><h2 id="zb-site-product-name">${name}</h2><p>${desc}</p>${currencies(amount)}
      <details><summary>Пример оплаты в два шага ${svg('plus',18)}</summary>
        <p>Два взноса по ${zec(amount / 2)} (${price(amount / 2)}) при условном курсе 1 ZEC = ${price(sampleRate)}.</p>
      </details>
    </div>`;
    dialog.showModal();
    dialog.querySelector('[data-close-product]').focus();
  }
  for (const button of filters) button.addEventListener('click', () => {
    filter(button.dataset.filter);
  });
  input.addEventListener('input', refresh);
  input.form.addEventListener('submit', e => { e.preventDefault(); refresh(); });
  clear.addEventListener('click', () => { input.value = ''; refresh(); input.focus(); });
  empty.querySelector('button').addEventListener('click', () => { input.value = ''; filter('all'); input.focus(); });
  host.addEventListener('click', event => {
    const trigger = event.target.closest('[data-product]');
    if (trigger) openProduct(trigger);
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog || event.target.closest('[data-close-product]')) dialog.close();
  });
  dialog.addEventListener('close', () => { returnFocus?.focus({ preventScroll:true }); returnFocus = null; });
  refresh();
  if (['#zb-site-menu', '#zb-site-about'].includes(location.hash)) {
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }
}
export const renderPublicSite = renderSite;
