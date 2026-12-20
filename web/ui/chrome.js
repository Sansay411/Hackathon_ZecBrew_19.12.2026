// Tints Telegram's header and bottom bar to whatever the screen shows at its top and bottom edge.
// Each rule is [selector, color]; the first element under the point that matches one wins.
const LIT = '#f1f0ed'; // the light product stage
const DARK = '#0b0a08'; // the page
const GLOW = '#1f190b'; // the amber glow at the foot of a panel

const RULES = {
  till: {
    top: [['body.scrolled #top', DARK], ['.stage', LIT], ['.sheet-card', '#100f0c'],
      ['html:has(.pay.won) body', '#30260d'], ['body', DARK]],
    bottom: [['.pd-panel', GLOW], ['.sheet-card', '#100f0c'], ['.pay-panel', '#0f0e0b'], ['.stage', LIT],
      ['html:has(.pay.won) body', DARK], ['body', GLOW]],
  },
  guest: {
    top: [['.feature', LIT], ['.invoice .qr-panel', LIT],
      ['.guest[data-step="ready"], .guest[data-step="payment-success"]', '#735815'], ['body', DARK]],
    bottom: [['.guest-dock', DARK],
      ['.guest[data-step="ready"], .guest[data-step="payment-success"]', DARK], ['body', GLOW]],
  },
};

// The sheet backdrop darkens what is behind it.
const dim = (hex, k) => '#' + [1, 3, 5]
  .map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');

function colorAt(x, y, rules) {
  let shade = 1;
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.matches('.scrim')) { shade = .34; continue; }
    const rule = rules.find(([selector]) => el.matches(selector));
    if (rule) return dim(rule[1], shade);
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
    const foot = colorAt(x, window.innerHeight - 3, bottom);
    set('setHeaderColor', '6.9', colorAt(x, 6, top));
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
  document.addEventListener('transitionend', schedule, true);
  document.addEventListener('animationend', schedule, true);
  schedule();
}
