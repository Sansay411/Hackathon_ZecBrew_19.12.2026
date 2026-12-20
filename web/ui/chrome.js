// Tints Telegram's header and bottom bar to whatever the screen shows at its top and bottom edge.
// Each rule is [selector, color]; the first element under the point that matches one wins.
const LIT = ['#f2f1ee', '#d8d6d0']; // the light product stage, shaded from its top to its foot
const DARK = '#0b0a08'; // the page

const RULES = {
  till: {
    top: [['body.scrolled:not(:has(#view .stage)) #top', DARK], ['.stage', LIT], ['.sheet-card', DARK],
      ['html:has(.pay.won) body', '#30260d'], ['body', DARK]],
    // Every screen keeps a dark foot, so Telegram's bar reads as part of it.
    bottom: [['.sheet-card', DARK], ['body', DARK]],
  },
  guest: {
    top: [['.feature', LIT], ['.invoice .qr-panel', LIT],
      ['.guest[data-step="ready"], .guest[data-step="payment-success"]', '#735815'], ['body', DARK]],
    bottom: [['body', DARK]],
  },
};

const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const toHex = rgb => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');

// A rule's color, taken at the sampled height when it is a gradient, then darkened by a backdrop.
function tone(color, el, y, shade) {
  let rgb;
  if (Array.isArray(color)) {
    const box = el.getBoundingClientRect();
    // Eight steps are smooth to the eye and keep Telegram from being repainted on every pixel.
    const at = Math.round(Math.min(1, Math.max(0, (y - box.top) / (box.height || 1))) * 8) / 8;
    const [from, to] = color.map(channels);
    rgb = from.map((v, i) => v + (to[i] - v) * at);
  } else rgb = channels(color);
  return toHex(rgb.map(v => v * shade));
}

function colorAt(x, y, rules) {
  let shade = 1;
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.matches('.scrim')) { shade = .34; continue; }
    const rule = rules.find(([selector]) => el.matches(selector));
    if (rule) return tone(rule[1], el, y, shade);
  }
  return DARK;
}

export function matchTelegramChrome(tg, screen) {
  const { top, bottom } = RULES[screen];
  const at = version => tg.isVersionAtLeast?.(version);
  const last = {};
  const set = (name, version, color) => {
    if (last[name] === color || !at(version)) return;
    last[name] = color;
    try { tg[name]?.(color); } catch { /* older clients keep their own color */ }
  };
  const paint = () => {
    const x = Math.round(window.innerWidth / 2);
    const root = document.documentElement;
    // In fullscreen Telegram's buttons float over the page, so read the color just below them.
    const inset = root.classList.contains('tg-immersive') ? parseFloat(root.style.getPropertyValue('--zb-inset-top')) || 0 : 0;
    // Until then the frame above the first block is what is at the top edge.
    const head = colorAt(x, window.scrollY > 4 ? inset + 6 : 6, top);
    root.style.setProperty('--zb-edge-top', head); // the backing under those buttons, motion.css
    root.classList.toggle('tg-scrolled', window.scrollY > 4); // needed only once content is under them
    const foot = colorAt(x, window.innerHeight - 3, bottom);
    set('setHeaderColor', '6.9', head);
    set('setBottomBarColor', '7.10', foot);
    set('setBackgroundColor', '6.1', foot);
  };
  // Paint on the next frame, and once more after screen and sheet animations have settled.
  let frame = 0, settle = 0;
  const schedule = () => {
    frame ||= requestAnimationFrame(() => { frame = 0; paint(); });
    clearTimeout(settle);
    settle = setTimeout(paint, 500);
  };
  new MutationObserver(schedule).observe(document.body, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'data-step', 'data-tab'],
  });
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule);
  for (const event of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged']) tg.onEvent?.(event, schedule);
  document.addEventListener('transitionend', schedule, true);
  document.addEventListener('animationend', schedule, true);
  schedule();
}
