import { svg } from '/icons.js';
import { snow, mountAmbientSnow } from '/winter.js';

const menu = [
  ['espresso', 'Эспрессо', 'coffee', 900, 'Плотный двойной шот с ореховой крема.', 'Чёрный кофе', '60 мл', 'Средняя'],
  ['americano', 'Американо', 'coffee', 1100, 'Баланс эспрессо и горячей воды.', 'Чёрный кофе', '250 мл', 'Мягкий'],
  ['cappuccino', 'Капучино', 'coffee', 1400, 'Эспрессо, молоко, корица и цедра апельсина.', 'Хит зимы', '300 мл', 'С пряностями'],
  ['latte', 'Латте', 'coffee', 1500, 'Слои взбитого молока и эспрессо.', 'С молоком', '350 мл', 'Нежный'],
  ['flatwhite', 'Флэт уайт', 'coffee', 1600, 'Двойной эспрессо и тонкое микромолоко.', 'С молоком', '220 мл', 'Насыщенный'],
  ['raf', 'Раф цитрус', 'coffee', 1700, 'Сливки, ваниль и цедра апельсина.', 'Авторский', '300 мл', 'Сливочный'],
  ['matcha', 'Матча латте', 'other', 1800, 'Церемониальный зелёный чай матча с молоком.', 'Без кофе', '300 мл', 'Матча'],
  ['cocoa', 'Какао', 'other', 1300, 'Тёплый бельгийский шоколад с кремом.', 'Без кофе', '300 мл', 'Шоколад'],
  ['croissant', 'Круассан', 'food', 1200, 'Свежая слойка на сливочном масле.', 'Выпечка', '95 г', 'Хрустящий'],
  ['cheesecake', 'Чизкейк', 'food', 1900, 'Баскский чизкейк с карамелью и ежевикой.', 'Десерт', '140 г', 'Сливочный'],
];

const tabs = [
  ['all', 'Все', 'cappuccino'],
  ['coffee', 'Кофе', 'espresso'],
  ['other', 'Без кофе', 'matcha'],
  ['food', 'Десерты', 'croissant'],
];
const labels = Object.fromEntries(tabs.map(([id, label]) => [id, label]));
const telegram = 'https://t.me/ZecBrewDemoBot?startapp';
const price = value => value.toLocaleString('ru-RU') + '\u00a0₸';
const normalize = value => value.toLocaleLowerCase('ru').normalize('NFKC').replaceAll('ё', 'е').trim();
const img = id => `/assets/3d/${id}.webp`;
const ordered = ['cappuccino', 'raf', 'flatwhite', 'latte', 'espresso', 'americano', 'matcha', 'cocoa', 'croissant', 'cheesecake']
  .map(id => menu.find(item => item[0] === id));
const sampleRate = 100_000;
const zecFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 3, maximumFractionDigits: 5 });
const zec = amount => zecFormat.format(amount / sampleRate) + '\u00a0ZEC';
const first = ordered[0];
const linkToApp = (text = 'В Telegram') => `<a class="zb-site-cta" href="${telegram}">${text} ${svg('arrow', 16)}</a>`;

function card([id, name, category, amount, note]) {
  return `<article class="zb-site-card" data-recipe="${id}" data-kind="${category}">
    <button class="zb-site-card-info" type="button" data-product="${id}" aria-haspopup="dialog" aria-label="${name}, ${price(amount)}">
      <span class="zb-site-art"><img src="${img(id)}" width="240" height="240" alt="" loading="lazy" decoding="async"></span>
      <span class="zb-site-product">
        <strong>${name}</strong>
        <span>${note}</span>
        <span class="zb-site-price-row">
          <span class="zb-site-price"><b>${price(amount)}</b><span>${zec(amount)}</span></span>
          <span class="zb-site-open" aria-hidden="true">${svg('plus', 18)}</span>
        </span>
      </span>
    </button>
  </article>`;
}

function matchesSearch(query, [id, name, category, , note, kind]) {
  if (!query) return true;
  const haystack = normalize(`${id} ${name} ${labels[category]} ${note} ${kind}`);
  return query.split(/\s+/).every(token => haystack.includes(token));
}

export async function renderSite(host = document.getElementById('app')) {
  if (!host || host.dataset.publicSite) return;
  host.dataset.publicSite = 'true';
  document.title = 'ZecBrew · Кофе за ZEC';
  document.documentElement.lang = 'ru';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#f4f1ec');
  if (!document.querySelector('link[data-zb-site]')) {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = '/site.css';
    style.dataset.zbSite = '';
    document.head.append(style);
  }
  document.documentElement.classList.remove('zb-cloud');
  document.documentElement.classList.add('zb-public');
  document.body.classList.remove('till', 'has-main');
  mountAmbientSnow('light', 16);

  host.innerHTML = `<div class="zb-site" id="zb-site-start">
    <a class="zb-site-skip" href="#zb-site-menu">Перейти к меню</a>
    <header class="zb-site-head">
      <a class="zb-site-brand" href="#zb-site-start" aria-label="ZecBrew">
        <img src="/assets/brand.svg" alt="ZecBrew" width="140" height="29">
      </a>
      <nav aria-label="Навигация">
        <a href="#zb-site-menu">Меню</a>
        <a href="#zb-site-atelier">Оплата Zcash</a>
        <a href="#zb-site-faq">Вопросы</a>
      </nav>
      ${linkToApp('В Telegram')}
    </header>

    <section class="zb-site-hero-wrap" aria-labelledby="zb-site-hero-title">
      <div class="zb-site-hero">
        <img class="zb-site-hero-bg" src="/assets/hero-winter.webp" alt="" width="1344" height="756" fetchpriority="high">
        ${snow(24, 'dark')}
        <div class="zb-site-hero-copy">
          <span class="zb-site-hero-meta">Zcash · ZIP-321 · Orchard</span>
          <h1 id="zb-site-hero-title">Кофе<br>за ZEC</h1>
          <p>Закажи с телефона, отсканируй QR и оплати приватно через Zcash.</p>
          <div class="zb-site-hero-actions">
            <a href="#zb-site-menu" class="zb-site-hero-primary">К меню ${svg('arrow', 17)}</a>
            <a href="${telegram}" class="zb-site-hero-ghost">${svg('bag', 17)} Открыть в Telegram</a>
          </div>
        </div>
        <button type="button" class="zb-site-hero-spot" data-product="${first[0]}" aria-haspopup="dialog">
          <img src="${img(first[0])}" width="52" height="52" alt="">
          <span>
            <small>Сезонный хит</small>
            <strong>${first[1]}</strong>
            <b>${price(first[3])} · ${zec(first[3])}</b>
          </span>
        </button>
      </div>
    </section>

    <section class="zb-site-stories" aria-label="Категории меню">
      <div class="zb-site-circles" role="group" aria-label="Фильтр категорий">
        ${tabs.map(([id, label, pic]) => `
          <button type="button" class="zb-site-circle-btn" data-filter="${id}" aria-pressed="${id === 'all'}" aria-controls="zb-site-results">
            <span class="zb-site-circle-thumb"><img src="${img(pic)}" width="50" height="50" alt=""></span>
            <span>${label}</span>
          </button>`).join('')}
      </div>
      <div class="zb-site-rate-pill">
        <img src="/assets/3d/zec_coin.webp" width="20" height="20" alt="">
        <span>1 ZEC = ${price(sampleRate)}</span>
      </div>
    </section>

    <section class="zb-site-menu" id="zb-site-menu" aria-labelledby="zb-site-menu-title" tabindex="-1">
      <header class="zb-site-menu-head">
        <h2 id="zb-site-menu-title">Меню</h2>
        <form class="zb-site-search" role="search" aria-label="Поиск напитка или десерта">
          <label for="zb-site-q">${svg('search', 17)}<span class="sr">Найти в меню</span></label>
          <input id="zb-site-q" type="search" inputmode="search" autocomplete="off" placeholder="Поиск" aria-controls="zb-site-results">
          <button type="button" data-clear-search aria-label="Очистить поиск" hidden>${svg('close', 16)}</button>
        </form>
      </header>
      <p class="sr" data-menu-status role="status"></p>
      <div class="zb-site-grid" id="zb-site-results"></div>
    </section>

    <section class="zb-site-atelier" id="zb-site-atelier" aria-labelledby="zb-site-atelier-title">
      <figure class="zb-site-pour-card">
        <img src="/assets/hero-pour.webp" alt="Эспрессо с апельсином" width="864" height="1152" loading="lazy">
        <figcaption>
          <span>Фиксированный курс в каждом счёте</span>
          <b>ZIP-321</b>
        </figcaption>
      </figure>
      <div class="zb-site-story-panel">
        <div>
          <h2 id="zb-site-atelier-title">Оплата через Zcash</h2>
          <p>Гость платит из своего кошелька. Бариста сразу видит подтверждение, а владелец хранит ключи траты отдельно от кассы.</p>
        </div>
        <div class="zb-site-pillars">
          <div class="zb-site-pillar">
            <span class="zb-site-pillar-num">01</span>
            <div><strong>Свой адрес на каждый счёт</strong><span>Сумма в ZEC и код заказа в memo подставляются автоматически.</span></div>
          </div>
          <div class="zb-site-pillar">
            <span class="zb-site-pillar-num">02</span>
            <div><strong>Приватные переводы</strong><span>Сумма и отправитель защищены в блокчейне Orchard.</span></div>
          </div>
          <div class="zb-site-pillar">
            <span class="zb-site-pillar-num">03</span>
            <div><strong>Аудит без доступа к деньгам</strong><span>Бухгалтер сверяет поступления по ключу просмотра UFVK.</span></div>
          </div>
        </div>
      </div>
    </section>

    <section class="zb-site-faq" id="zb-site-faq">
      <h2>Вопросы</h2>
      <details>
        <summary>Как оплатить частями? ${svg('plus', 18)}</summary>
        <p>При неполной оплате касса сохраняет полученную сумму и пересчитывает остаток. Оба платежа отображаются в одном чеке.</p>
      </details>
      <details>
        <summary>Нужен ли отдельный терминал? ${svg('plus', 18)}</summary>
        <p>Нет. Касса работает в Telegram и на любом ноутбуке или планшете. Экран гостя и QR для столиков открываются по отдельной ссылке.</p>
      </details>
      <details>
        <summary>Как устроен учёт выручки? ${svg('plus', 18)}</summary>
        <p>В разделе «Выручка» собраны итоги в тенге и ZEC, топ позиций, CSV-выгрузка и сверка каждого поступления по UFVK.</p>
      </details>
    </section>

    <footer class="zb-site-foot">
      <span class="zb-site-foot-brand"><img src="/assets/brand-mark.svg" alt="" width="24" height="24"> ZecBrew</span>
      <a href="#zb-site-start">Наверх ${svg('arrow', 16)}</a>
    </footer>

    <dialog class="zb-site-detail" aria-labelledby="zb-site-product-name">
      <button type="button" data-close-product aria-label="Закрыть карточку">${svg('close', 20)}</button>
      <div data-product-details></div>
      <div class="zb-site-detail-actions">
        <span class="zb-site-detail-zec" data-detail-zec></span>
        ${linkToApp('Заказать')}
      </div>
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
    ${svg('cup', 30)}<b>Ничего не нашли</b><p>Попробуйте другой запрос.</p>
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
    countLabel.textContent = `${labels[active]}: ${count}`;
  }
  function filter(id) {
    active = id;
    for (const button of filters) button.setAttribute('aria-pressed', button.dataset.filter === id);
    refresh();
  }
  function openProduct(trigger) {
    const item = menu.find(line => line[0] === trigger.dataset.product);
    if (!item || dialog.open) return;
    const [id, name, , amount, desc, kind, volume, note] = item;
    returnFocus = trigger;
    dialog.querySelector('[data-product-details]').innerHTML = `
      <div class="zb-site-detail-head">
        <span>${kind}</span>
        <h2 id="zb-site-product-name">${name}</h2>
      </div>
      <div class="zb-site-detail-art">
        <img src="${img(id)}" width="250" height="250" alt="" decoding="async">
      </div>
      <div class="zb-site-detail-copy">
        <p>${desc}</p>
        <div class="zb-site-detail-notes">
          <div class="zb-site-detail-note"><b>${volume}</b><small>объём</small></div>
          <div class="zb-site-detail-note"><b>${price(amount)}</b><small>цена</small></div>
          <div class="zb-site-detail-note"><b>${note}</b><small>вкус</small></div>
        </div>
      </div>`;
    dialog.querySelector('[data-detail-zec]').textContent = zec(amount);
    dialog.showModal();
    dialog.querySelector('[data-close-product]').focus();
  }

  for (const button of filters) button.addEventListener('click', () => filter(button.dataset.filter));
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
  dialog.addEventListener('close', () => { returnFocus?.focus({ preventScroll: true }); returnFocus = null; });
  refresh();
}
export const renderPublicSite = renderSite;
