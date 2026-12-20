// Telegram 8+: system insets protect hardware, content insets protect Telegram controls.
// The controls can overlay the WebView even in expanded (non-fullscreen) mode.
const sides = ['top', 'right', 'bottom', 'left'];
const inset = (x) => Number.isFinite(x) ? Math.min(256, Math.max(0, x)) : 0;

const isMobile = (tg) => /^(ios|android(?:_x)?)$/i.test(tg?.platform || '');
const isDesktop = (tg) => /^(tdesktop|macos|web[ak]?|unigram)$/i.test(tg?.platform || '');

export function configureFullscreen(tg, root = document.documentElement) {
  if (!tg || (typeof tg.isVersionAtLeast === 'function' && !tg.isVersionAtLeast('8.0'))) return;
  if (typeof tg.requestFullscreen !== 'function' && !tg.contentSafeAreaInset) return;
  const mobile = isMobile(tg);
  const desktop = isDesktop(tg);
  function fit() {
    const full = tg.isFullscreen === true;
    root.classList.toggle('tg-immersive', full);
    root.classList.toggle('tg-overlay-insets', true);
    for (const side of sides) {
      const area = inset(tg.safeAreaInset?.[side]);
      const controls = inset(tg.contentSafeAreaInset?.[side]);
      // In an expanded client, a hardware-only inset can already be outside the WebView.
      const total = full || controls ? area + controls : 0;
      // Telegram's own buttons sit below the notch. Until it reports their height, keep room for both.
      const px = full && mobile && side === 'top' && !controls ? Math.max(area + 48, 100) : total;
      const key = '--zb-inset-' + side;
      if (root.style.getPropertyValue(key) !== px + 'px') root.style.setProperty(key, px + 'px');
    }
  }
  for (const event of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'fullscreenFailed']) {
    tg.onEvent?.(event, fit);
  }
  fit();
  if (mobile && !tg.isFullscreen) {
    try { tg.requestFullscreen?.(); } catch { /* stay in Telegram's expanded mode */ }
  } else if (desktop && tg.isFullscreen) {
    try { tg.exitFullscreen?.(); } catch { /* let client manage window mode */ }
  }
}
