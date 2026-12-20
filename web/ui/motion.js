// Motion layer shared by the till and the guest screens.
// Every effect here answers a tap or a server event; nothing moves just to decorate.
const still = matchMedia('(prefers-reduced-motion: reduce)');
const fine = matchMedia('(hover: hover) and (pointer: fine)');
const EASE = 'cubic-bezier(.22, 1, .36, 1)';

/** Lets elements with a view-transition-name glide to their new place. */
export function transition(update) {
  if (still.matches || document.hidden || !document.startViewTransition) return update();
  document.startViewTransition(update);
}

/** Rolls the first number inside `el` up (or down) to its final text, which is restored exactly. */
export function countUp(el, from = 0, ms = 700) {
  const node = el?.firstChild;
  if (!node || node.nodeType !== 3 || still.matches || document.hidden) return;
  const final = node.nodeValue;
  const found = final.match(/\d(?:[\d\s\u00a0\u202f]*\d)?(?:[.,]\d+)?/);
  if (!found) return;
  const text = found[0];
  const sep = text.match(/[.,](?=\d+$)/)?.[0] || '';
  const decimals = sep ? text.length - text.lastIndexOf(sep) - 1 : 0;
  const to = Number(text.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'));
  if (from === to) return;
  const draw = (v) => {
    let s = v.toLocaleString('ru-RU', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
    if (sep === '.') s = s.replace(',', '.');
    node.nodeValue = final.replace(text, s);
  };
  const start = performance.now();
  let done = false;
  const finish = () => { done = true; node.nodeValue = final; };
  const tick = (now) => {
    if (done) return;
    const t = Math.min(1, (now - start) / ms);
    if (t >= 1) return finish();
    draw(from + (to - from) * (1 - (1 - t) ** 3));
    requestAnimationFrame(tick);
  };
  draw(from);
  requestAnimationFrame(tick);
  setTimeout(finish, ms + 150); // a throttled tab must never keep a half-counted amount
}

export function bump(el) {
  if (!el || still.matches) return;
  el.animate([{ scale: 1 }, { scale: 1.16 }, { scale: .95 }, { scale: 1 }], { duration: 420, easing: EASE });
}

/** Throws a copy of the drink photo along an arc into the order. */
export function fly(fromEl, toEl) {
  if (still.matches || !fromEl || !toEl) return;
  const a = fromEl.getBoundingClientRect(), b = toEl.getBoundingClientRect();
  if (!a.width || !b.width) return;
  const ghost = fromEl.cloneNode(true);
  ghost.className = 'fly';
  ghost.removeAttribute('style');
  Object.assign(ghost.style, { left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px' });
  document.body.append(ghost);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + Math.min(40, b.height / 2) - (a.top + a.height / 2);
  const end = () => { if (!ghost.isConnected) return; ghost.remove(); bump(toEl); };
  ghost.animate([
    { transform: 'translate(0,0) scale(1) rotate(0deg)' },
    { transform: `translate(${dx * .45}px, ${Math.min(0, dy) * .5 - 130}px) scale(1.15) rotate(-14deg)`, offset: .42 },
    { transform: `translate(${dx}px, ${dy}px) scale(.16) rotate(24deg)`, opacity: .4 },
  ], { duration: 720, easing: 'cubic-bezier(.45, 0, .25, 1)' }).finished.then(end, end);
  setTimeout(end, 1100);
}

/** Slides the active-tab background from the previous tab to the new one. */
export function glide(el, prev) {
  if (!el || !prev?.width || still.matches) return;
  const now = el.getBoundingClientRect();
  if (!now.width || (Math.abs(prev.left - now.left) < 1)) return;
  const dx = prev.left - now.left, sx = prev.width / now.width;
  el.animate([
    { transform: `translateX(${dx}px) scale(${sx}, 1)` },
    { transform: `translateX(${dx * .5}px) scale(${1.55 * (1 + sx) / 2}, .78)`, offset: .4 },
    { transform: 'translateX(0) scale(.92, 1.05)', offset: .8 },
    { transform: 'none' },
  ], { duration: 520, easing: 'cubic-bezier(.4, 0, .2, 1)' });
}

/** The QR comes into focus. */
export function assembleQR(img, ms = 620) {
  if (!img || still.matches || document.hidden) return;
  img.animate([
    { opacity: 0, transform: 'scale(.94)', filter: 'blur(9px)' },
    { opacity: 1, transform: 'none', filter: 'blur(0)' },
  ], { duration: ms, easing: EASE, fill: 'backwards' });
}

/** Feeds the receipt out of its slot, in short pulls like a thermal printer. */
export function printReceipt(root, delay = 0) {
  const printer = root?.querySelector('.printer');
  const paper = printer?.querySelector('.feed > *');
  if (!paper || still.matches || document.hidden) return;
  const pull = 'cubic-bezier(.45, 0, .4, 1)';
  const at = (offset, y) => ({ offset, transform: `translateY(${y}%)`, easing: pull });
  printer.classList.add('printing');
  const run = paper.animate([
    at(0, -101), at(.19, -74), at(.26, -74), at(.45, -47), at(.52, -47),
    at(.69, -21), at(.76, -21), at(.93, 1.4), at(1, 0),
  ], { duration: 1650, delay, fill: 'backwards' });
  const end = () => printer.classList.remove('printing');
  run.finished.then(end, end);
}

// Browsers only allow sound after a tap, so the context is created on the first one.
let audio;
window.addEventListener('pointerdown', () => {
  try { audio ??= new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch { /* no audio */ }
}, { passive: true });

/** The sound of a payment arriving. */
export function chime() {
  if (audio?.state !== 'running') return;
  [659.25, 830.61, 987.77, 1318.51].forEach((freq, i) => {
    const at = audio.currentTime + i * .09;
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(.16, at + .02);
    gain.gain.exponentialRampToValueAtTime(.0001, at + .75);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + .8);
  });
}

// Desktop: a menu card leans towards the pointer.
if (fine.matches && !still.matches) {
  let card;
  const rest = () => { card?.removeAttribute('data-tilt'); card = null; };
  document.addEventListener('pointermove', (e) => {
    const next = e.target.closest?.('.card, .qr-card');
    if (next !== card) rest();
    if (!next?.matches('.card')) return;
    card = next;
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    card.dataset.tilt = '';
    card.style.setProperty('--rx', (-y * 11).toFixed(2) + 'deg');
    card.style.setProperty('--ry', (x * 13).toFixed(2) + 'deg');
    card.style.setProperty('--px', (x * 16).toFixed(1) + 'px');
    card.style.setProperty('--py', (y * 12).toFixed(1) + 'px');
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', rest);
}
