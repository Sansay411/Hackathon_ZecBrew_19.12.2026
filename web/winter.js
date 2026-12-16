// Декор «Зима» из референсов: снежный край, белые чёрточки, снег, золотая звезда,
// крупные суммы с мелкой дробью и 3D-реквизит (рендеры Codex в /assets/fx).

export const fx = (name) => `/assets/fx/${name}.webp`;

export function prop(name, cls, style = '') {
  return `<img class="prop ${cls}" src="${fx(name)}" alt="" aria-hidden="true" decoding="async" style="${style}" />`;
}

// Золотая четырёхлучевая звезда, как у «баланса» во втором референсе.
let starId = 0;
export function star(size = 30) {
  const id = `zs${++starId}`;
  return `<svg width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="5" y1="3" x2="27" y2="29"><stop offset="0" stop-color="#fff1b8"/><stop offset=".4" stop-color="#f6c033"/><stop offset=".75" stop-color="#dd9500"/><stop offset="1" stop-color="#a86a00"/></linearGradient></defs>
    <path d="M16 1.5c1.3 8 6.5 13.2 14.5 14.5-8 1.3-13.2 6.5-14.5 14.5C14.7 22.5 9.5 17.3 1.5 16 9.5 14.7 14.7 9.5 16 1.5Z" fill="url(#${id})"/>
    <path d="M16 5.5c.9 5 3.6 8.6 7.8 10.2" stroke="#fff" stroke-opacity=".75" stroke-width="1.4" fill="none" stroke-linecap="round"/>
  </svg>`;
}

// Снежный край: светлая тень и сам сугроб цвета листа под ним.
export function driftEdge() {
  return `<div class="drift-edge" aria-hidden="true"><svg viewBox="0 0 400 58" preserveAspectRatio="none">
    <path d="M0 27C30 11 62 8 96 19c30 10 54 17 90 7 36-10 64-24 106-16 38 7 64 22 108 10v38H0Z" fill="#cfe0ff" opacity=".75"/>
    <path d="M0 33c34-14 64-18 98-7 30 10 56 17 92 7 36-10 64-22 106-15 38 7 64 21 104 10v30H0Z" fill="var(--sheet)"/>
  </svg></div>`;
}

const DASHES = [[6, 12], [74, 7], [83, 44], [3, 58], [58, 26], [30, 80]];
export function dashes(list = DASHES) {
  return `<div class="dashes" aria-hidden="true">${list.map(([x, y], i) =>
    `<i style="left:${x}%;top:${y}%;animation-delay:${-i * 1.7}s"></i>`).join('')}</div>`;
}

export function snow(n = 26) {
  let html = '';
  for (let i = 0; i < n; i++) {
    const x = (i * 37.3) % 100, size = 3 + ((i * 7) % 5), dur = 9 + ((i * 13) % 11), delay = -((i * 3.7) % dur);
    html += `<i style="left:${x.toFixed(1)}%;width:${size}px;height:${size}px;animation-duration:${dur}s;animation-delay:${delay.toFixed(1)}s;opacity:${(.35 + (i % 5) * .12).toFixed(2)}"></i>`;
  }
  return `<div class="snow" aria-hidden="true">${html}</div>`;
}

// «0.02534» → крупно «0,025» и мелко «34», как «300,99 ₽» в референсе.
export function zecAmount(zec, unit = 'ZEC') {
  const [int, frac = ''] = String(zec).split('.');
  const head = frac ? `${int},${frac.slice(0, 3)}` : int;
  return `<span class="big num">${head}<small>${frac.slice(3)}</small><span class="unit">${unit}</span></span>`;
}

export function fiatAmount(value, sym) {
  return `<span class="big num">${Math.round(value).toLocaleString('ru-RU')}<small> ${sym}</small></span>`;
}
