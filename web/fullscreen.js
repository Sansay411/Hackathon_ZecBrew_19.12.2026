// Telegram 8+: system insets protect hardware, content insets protect Telegram controls.
// The controls can overlay the WebView even in expanded (non-fullscreen) mode.
const sides = ['top', 'right', 'bottom', 'left'];
const inset = (x) => Number.isFinite(x) ? Math.min(256, Math.max(0, x)) : 0;

export function configureFullscreen(tg, root = document.documentElement) {
  if (!tg || (typeof tg.isVersionAtLeast === 'function' && !tg.isVersionAtLeast('8.0'))) return;
  if (typeof tg.requestFullscreen !== 'function' && !tg.contentSafeAreaInset) return;
  function fit() {
    const full = tg.isFullscreen === true;
    const mobile = /^(ios|android(?:_x)?)$/i.test(tg.platform || '');
    root.classList.toggle('tg-immersive', full);
    root.classList.toggle('tg-overlay-insets', true);
    for (const side of sides) {
      const area = inset(tg.safeAreaInset?.[side]);
      const controls = inset(tg.contentSafeAreaInset?.[side]);
      // In an expanded client, a hardware-only inset can already be outside the WebView.
      const total = full || controls ? area + controls : 0;
      // On phones, reserve breathing room until the native fullscreen inset event arrives.
      const px = full && mobile && side === 'top' && !controls ? Math.max(total, 64) : total;
      const key = '--zb-inset-' + side;
      if (root.style.getPropertyValue(key) !== px + 'px') root.style.setProperty(key, px + 'px');
    }
  }
  for (const event of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'fullscreenFailed']) {
    tg.onEvent?.(event, fit);
  }
  fit();
  if (!tg.isFullscreen) {
    try { tg.requestFullscreen?.(); } catch { /* stay in Telegram's expanded mode */ }
  }
}
