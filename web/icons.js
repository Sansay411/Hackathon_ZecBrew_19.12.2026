// Menu names are supplied by each café. Model IDs identify assets and WebGL treasures.
const BY_NAME = [
  [/эспрессо/i, 'espresso'],
  [/американо/i, 'americano'],
  [/фл[эе]т/i, 'flatwhite'],
  [/капуч/i, 'cappuccino'],
  [/матча/i, 'matcha'],
  [/латте/i, 'latte'],
  [/раф/i, 'raf'],
  [/какао|шокол/i, 'cocoa'],
  [/круассан|выпеч|булоч/i, 'croissant'],
  [/чизкейк|торт|десерт|пирож/i, 'cheesecake'],
];

export function iconName(item) {
  const name = String(item?.name || '');
  for (const [re, file] of BY_NAME) if (re.test(name)) return file;
  if (item?.category === 'Кофе') return 'espresso';
  return null;
}

export function ui3d(name, cls = 'i3d', stage = '') {
  return `<span class="${cls}" data-model="${name}"${stage ? ` data-stage="${stage}"` : ''} aria-hidden="true">
    <img src="/assets/3d/${name}.webp" alt="" decoding="async" />
  </span>`;
}

export function iconHtml(item, _esc, cls = 'i3d') {
  const name = iconName(item);
  if (cls === 'mini' && name) return `<img class="mini" src="/assets/3d/${name}.webp" alt="" decoding="async" />`;
  return name ? ui3d(name, cls) : `<span class="${cls} custom" aria-hidden="true">${svg('cup')}</span>`;
}

// Ordinary browsers never request Telegram's bridge.
export async function initTelegram() {
  if (window.Telegram?.WebApp) return window.Telegram.WebApp;
  if (!/(?:^|[#?&])tgWebApp(?:Data|Version|Platform)=/.test(location.hash + location.search)
    && !window.TelegramWebviewProxy) return;
  await new Promise((resolve) => {
    const bridge = document.createElement('script');
    bridge.src = 'https://telegram.org/js/telegram-web-app.js';
    bridge.onload = bridge.onerror = resolve;
    document.head.append(bridge);
  });
  return window.Telegram?.WebApp;
}

// Refined single-stroke icon system aligned across site, Mini App, POS & guest display.
const paths = {
  zec: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8.5 8h7l-7 8h7M12 5.5V8m0 8v2.5',
  node: 'M12 3 20 7.5v9L12 21l-8-4.5v-9ZM12 12l8-4.5M12 12v9M12 12 4 7.5',
  users: 'M16 20v-1.5a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4V20M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm13 9v-1.5a4 4 0 0 0-3-3.9M16 4.1a3.5 3.5 0 0 1 0 6.8',
  grid: 'M4 4h6v6H4Zm10 0h6v6h-6ZM4 14h6v6H4Zm10 0h6v6h-6Z',
  external: 'M14 4h6v6m0-6-9 9M18 14v4q0 2-2 2H6q-2 0-2-2V8q0-2 2-2h4',
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7Z',
  search: 'M15.5 15.5 21 21M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 0 1 15 0Z',
  cup: 'M3 9h14v4a7 7 0 0 1-14 0ZM17 10h1.5a2.75 2.75 0 0 1 0 5.5h-2M3 21h15M7 6c-2-2 2-2 0-4M12 6c-2-2 2-2 0-4',
  receipt: 'M4.5 3.5 7 5l2.5-1.5L12 5l2.5-1.5L17 5l2.5-1.5v17L17 19l-2.5 1.5L12 19l-2.5 1.5L7 19l-2.5 1.5ZM8 9h8m-8 4h5',
  chart: 'M3 19.5V5m0 14.5h18M7.5 16v-5m5 5V5m5 11V8',
  key: 'M14.5 14a6 6 0 1 0-4.5-4.5L3 16.5V21h4v-3h3v-2ZM16 8h.01',
  settings: 'M9.5 4.6 10.6 2h2.8l1.1 2.6 2 .9 2.6-.9 2 2-1 2.5.8 2.1 2.1 1v2.4l-2.5 1-.8 1.9.8 2.4-2 2-2.5-.9-2 .8-.8 2h-2.4l-1-2.5-2-.9-2.6.9-2-2 1-2.6-.8-2-2.2-.9v-2.8l2.5-1 .8-2-1-2.4 2-2 2.6.8ZM15.8 12a3.8 3.8 0 1 1-7.6 0 3.8 3.8 0 0 1 7.6 0Z',
  monitor: 'M5 4h14q2 0 2 2v9q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM12 17v3m-4 0h8',
  wallet: 'M20 8H5a2 2 0 0 1-.4-4l12.9-2v6M3 6v12a2 2 0 0 0 2 2h15V8m0 4h-4a2 2 0 0 0 0 4h4',
  link: 'M13 7l1.5-1.5a4.24 4.24 0 0 1 6 6L17 15a4.2 4.2 0 0 1-6 0m0 2-1.5 1.5a4.24 4.24 0 0 1-6-6L7 9a4.2 4.2 0 0 1 6 0',
  copy: 'M11 9h8q2 0 2 2v8q0 2-2 2h-8q-2 0-2-2v-8q0-2 2-2Zm-6 6q-2 0-2-2V5q0-2 2-2h8q2 0 2 2',
  plus: 'M5 12h14M12 5v14',
  minus: 'M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  check: 'm4 12 5 5L20 6',
  back: 'm14 5-7 7 7 7',
  chevron: 'm6 9 6 6 6-6',
  chevronRight: 'm9 5 7 7-7 7',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  bag: 'M5 8h14l1.5 11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2ZM8 10V7a4 4 0 0 1 8 0v3',
  shield: 'm12 2 8 3v7q-.5 6-8 10-7.5-4-8-10V5Zm-4 10 3 3 5-6',
  trash: 'M3 6h18M9 6V3h6v3m-10 0 1 13q0 2 2 2h8q2 0 2-2l1-13m-9 4v7m4-7v7',
  clock: 'M21 12A9 9 0 1 1 3 12a9 9 0 0 1 18 0Zm-9-5v5l3 2',
  alert: 'M10.25 4a2 2 0 0 1 3.5 0l8 13.5A2 2 0 0 1 20 20.5H4a2 2 0 0 1-1.75-3ZM12 9v4m0 3.5v.01',
  heart: 'M12 20S2.5 14.5 2.5 8.5a5.3 5.3 0 0 1 9.5-3 5.3 5.3 0 0 1 9.5 3C21.5 14.5 12 20 12 20Z',
  flask: 'M8 3h8m-7 0v6l-6 9a2 2 0 0 0 2 3h14a2 2 0 0 0 2-3l-6-9V3M6 14h12',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v3q0 2 2 2h12q2 0 2-2v-3',
  refresh: 'M20 10a8 8 0 0 0-14-4L3 9V4m0 5h5m-4 5a8 8 0 0 0 14 4l3-3v5m0-5h-5',
  sparkle: 'M12 2q0 10 10 10-10 0-10 10 0-10-10-10Q12 12 12 2Z',
  snow: 'M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1M12 5l-2 2m2-2 2 2m-2 12-2-2m2 2 2-2M5 12l2-2m-2 2 2 2m12-2-2-2m2 2-2 2',
  cake: 'M3 12h18v8H3Zm0 0 12-7 6 7M3 16h18M11 7a2.5 2.5 0 1 0-4 1',
  cold: 'M5 7h14l-2 14H7ZM4 7h16m-8 0 1-4 4-1M6 12q3-2 6 0t6 0',
  lock: 'M6 11h12v9H6ZM8 11V7a4 4 0 0 1 8 0v4',
  qr: 'M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h3v3h-3ZM19 14v3m-5 3h6v-2',
  checkCircle: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-13 0 3 3 5-6',
};

export function svg(name, size = 22) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.cup}"/></svg>`;
}
