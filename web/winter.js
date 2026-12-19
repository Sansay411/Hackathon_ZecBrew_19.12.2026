// ZecBrew Winter Atelier — delicate snowfall, golden bokeh & ambient winter atmosphere.
// Pure CSS-driven transforms for smooth 60fps in desktop browsers & Telegram WebViews.

const CRYSTAL_PATH = 'M12 1v22M1 12h22M4.2 4.2l15.6 15.6M19.8 4.2L4.2 19.8M12 4l-2 2m2-2 2 2m-2 14-2-2m2 2 2-2M4 12l2-2m-2 2 2 2m14-2-2-2m2 2-2 2';

export const fx = (name) => `/assets/fx/${name}.webp`;

export function prop(name, cls, style = '') {
  return `<img class="prop ${cls}" src="${fx(name)}" alt="" aria-hidden="true" decoding="async" style="${style}" />`;
}

// Brushed-gold four-point winter star accent matching the ZecBrew emblem.
let starId = 0;
export function star(size = 24) {
  const id = `zbs${++starId}`;
  return `<svg class="zb-star" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="5" y1="3" x2="27" y2="29"><stop offset="0" stop-color="#FFF3D8"/><stop offset=".45" stop-color="#FFB544"/><stop offset="1" stop-color="#B9711E"/></linearGradient></defs>
    <path d="M16 1.5c1.3 8 6.5 13.2 14.5 14.5-8 1.3-13.2 6.5-14.5 14.5C14.7 22.5 9.5 17.3 1.5 16 9.5 14.7 14.7 9.5 16 1.5Z" fill="url(#${id})"/>
  </svg>`;
}

export function snowflakeIcon(size = 16) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" aria-hidden="true"><path d="${CRYSTAL_PATH}"/></svg>`;
}

/**
 * Render lightweight floating snowflakes & subtle golden dust motes.
 * @param {number} count Number of particles (default 22 for airy elegance)
 * @param {'dark'|'light'|'fixed'} tone Surface contrast mode
 */
export function snow(count = 22, tone = 'dark') {
  let html = '';
  for (let i = 0; i < count; i++) {
    const x = ((i * 37.7 + (i % 3) * 11.3) % 98) + 1;
    const isCrystal = i % 5 === 0;
    const isGold = !isCrystal && i % 7 === 0;
    const size = isCrystal ? 10 + (i % 4) * 3 : isGold ? 3 + (i % 3) * 1.5 : 2.5 + (i % 4) * 1.6;
    const dur = 11 + ((i * 5.3) % 13);
    const delay = -((i * 2.9) % dur);
    const drift = ((i % 2 === 0 ? 1 : -1) * (14 + (i % 5) * 9));
    const opacity = isGold ? (0.34 + (i % 3) * 0.14) : isCrystal ? (0.28 + (i % 4) * 0.11) : (0.22 + (i % 5) * 0.11);
    const cls = isCrystal ? 'zb-flake is-crystal' : isGold ? 'zb-flake is-gold' : 'zb-flake';
    const style = `left:${x.toFixed(1)}%;width:${size}px;height:${size}px;--zb-dur:${dur.toFixed(1)}s;--zb-delay:${delay.toFixed(1)}s;--zb-drift:${drift}px;--zb-op:${opacity.toFixed(2)}`;
    html += isCrystal
      ? `<i class="${cls}" style="${style}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="${CRYSTAL_PATH}"/></svg></i>`
      : `<i class="${cls}" style="${style}"></i>`;
  }
  return `<div class="zb-snow ${tone === 'light' ? 'is-light' : tone === 'fixed' ? 'is-fixed' : 'is-dark'}" aria-hidden="true">${html}</div>`;
}

/**
 * Mount a single subtle viewport-wide ambient snow overlay on document.body.
 * Safe across tab switches and never captures pointer events.
 */
export function mountAmbientSnow(tone = 'light', count = 20) {
  if (typeof document === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  let layer = document.getElementById('zb-ambient-snow');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'zb-ambient-snow';
    layer.setAttribute('aria-hidden', 'true');
    document.body.prepend(layer);
  }
  layer.className = `zb-ambient-snow ${tone === 'dark' ? 'is-dark' : 'is-light'}`;
  if (!layer.childElementCount) {
    layer.innerHTML = snow(count, tone === 'dark' ? 'dark' : 'light');
  }
}

export function driftEdge() {
  return '';
}

export function dashes() {
  return '';
}

export function zecAmount(zec, unit = 'ZEC') {
  const [int, frac = ''] = String(zec).split('.');
  const head = frac ? `${int},${frac.slice(0, 3)}` : int;
  return `<span class="big num">${head}<small>${frac.slice(3)}</small><span class="unit">${unit}</span></span>`;
}

export function fiatAmount(value, sym) {
  return `<span class="big num">${Math.round(value).toLocaleString('ru-RU')}<small> ${sym}</small></span>`;
}
