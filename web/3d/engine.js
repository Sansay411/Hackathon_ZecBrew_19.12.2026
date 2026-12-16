import * as THREE from 'three';
import { RoomEnvironment } from '/vendor/three/jsm/environments/RoomEnvironment.js';
// A warm key, narrow bounce and a lower, cooler sky leave the clay's
// shadow side intact. Keep reflections on the tableware, not the UI.
function lighting(renderer) {
  const scene = new THREE.Scene();
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, .055, .1, 100, { size: 128 });
  room.dispose();
  pmrem.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = .42;
  scene.environmentRotation.y = -.94;
  const key = new THREE.DirectionalLight(0xfff1dc, 2.03);
  const edge = new THREE.DirectionalLight(0xffe9c6, 1.25);
  key.position.set(-5.8, 5.4, 3.3);
  edge.position.set(4.2, 2.6, -4.5);
  scene.add(key, edge, new THREE.HemisphereLight(0xe4eeff, 0x967352, .43));
  return scene;
}

function clipAncestors(host) {
  const list = [];
  for (let el = host.parentElement; el && el !== document.body; el = el.parentElement) {
    const css = getComputedStyle(el);
    if (css.overflowX !== 'visible' || css.overflowY !== 'visible') list.push(el);
  }
  return list;
}

function region(slot, width, height) {
  const box = slot.host.getBoundingClientRect();
  if (box.width < 2 || box.height < 2) return;
  // Small receipt icons stay on the prerendered version of this model.
  if (!slot.stage && box.width < 54) {
    slot.host.classList.remove('rendered');
    return;
  }
  let x = Math.max(0, box.left), x2 = Math.min(width, box.right);
  let y = Math.max(0, box.top), y2 = Math.min(height, box.bottom);
  for (const el of slot.clips) {
    const edge = el.getBoundingClientRect();
    x = Math.max(x, edge.left);
    x2 = Math.min(x2, edge.right);
    y = Math.max(y, edge.top);
    y2 = Math.min(y2, edge.bottom);
  }
  if (x2 > x && y2 > y) return { box, x, y, x2, y2 };
}

export function startGallery(prepare) {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'default' });
  if (!gl) return;
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  renderer.autoClear = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = .92;
  // Transparent canvas, no postprocessing or transmission render target.
  // Context restoration also needs a fresh prefiltered environment texture.
  let studio = lighting(renderer);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  canvas.className = 'gallery-3d';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', zIndex: '8', pointerEvents: 'none' });
  document.body.append(canvas);
  const style = document.createElement('style');
  style.textContent = '[data-model].rendered > img { visibility:hidden }';
  document.head.append(style);

  let slots = [], current, frame, prev, clock = 0, width, height, dpr;
  let dirty = true, paused = false, budget = 1, slow = 0;
  const observe = new ResizeObserver(wake);
  const active = new WeakMap();
  const known = new WeakMap();
  function collect() {
    observe.disconnect();
    slots = [];
    for (const host of document.querySelectorAll('[data-model]')) {
      const button = host.closest('button');
      observe.observe(host);
      const slot = known.get(host) || { host };
      Object.assign(slot, { button, clips: clipAncestors(host), name: host.dataset.model, stage: host.dataset.stage });
      known.set(host, slot);
      if (button) active.set(button, slot);
      slots.push(slot);
    }
    dirty = false;
  }
  function wake() {
    if (!frame && !document.hidden && !paused) frame = requestAnimationFrame(draw);
  }
  function refresh() { dirty = true; wake(); }
  const observer = new MutationObserver(refresh);
  observer.observe(document.getElementById('app'), {
    childList: true, subtree: true, attributes: true, attributeFilter: ['data-model', 'data-stage', 'data-order', 'data-direction', 'hidden'],
  });
  for (const event of ['resize', 'scroll', 'transitionend', 'animationend']) {
    window.addEventListener(event, wake, { passive: true, capture: true });
  }
  // The menu sleeps between gestures. Hover/focus and selection changes
  // wake only the short, damped turn, not a perpetual animation loop.
  for (const event of ['pointerover', 'pointerout', 'focusin', 'focusout', 'click']) {
    document.addEventListener(event, wake, { passive: true, capture: true });
  }
  motion.addEventListener('change', wake);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = prev = undefined; }
    else wake();
  });
  document.addEventListener('pointerdown', e => {
    const slot = active.get(e.target.closest?.('button'));
    if (slot) { slot.pressed = clock; wake(); }
  });
  function fallback() {
    paused = true;
    canvas.hidden = true;
    document.querySelectorAll('[data-model].rendered').forEach(el => el.classList.remove('rendered'));
  }
  canvas.addEventListener('webglcontextlost', fallback);
  canvas.addEventListener('webglcontextrestored', () => {
    // Lost-context objects are already invalidated by the browser. Never
    // issue deletes against the replacement context for those old handles.
    studio = lighting(renderer);
    current = undefined;
    paused = canvas.hidden = false;
    prev = undefined;
    refresh();
  });

  function draw(now) {
    frame = undefined;
    if (document.hidden || paused) return;
    const dt = prev == null ? 0 : Math.min(.13, (now - prev) / 1000);
    prev = now;
    if (!motion.matches) clock += dt;
    if (dirty) collect();
    // Cap the total framebuffer as well as DPR on high-density tablets.
    const scale = Math.min(2, devicePixelRatio, Math.sqrt(2300000 / (innerWidth * innerHeight))) * budget;
    if (width !== innerWidth || height !== innerHeight || dpr !== scale) {
      width = innerWidth;
      height = innerHeight;
      dpr = scale;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height);
    }
    const visible = slots.map(s => region(s, width, height));
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    let animate = false;
    try {
      for (let i = 0; i < slots.length; i++) {
        if (!visible[i]) continue;
        const { box, x, y, x2, y2 } = visible[i];
        const slot = slots[i];
        const view = prepare(slot, box, clock, dt, motion.matches);
        if (!view) continue;
        if (current !== view.root) {
          if (current) studio.remove(current);
          current = view.root;
          studio.add(current);
        }
        renderer.setViewport(box.left, height - box.bottom, box.width, box.height);
        renderer.setScissor(x, height - y2, x2 - x, y2 - y);
        renderer.render(studio, view.camera);
        slot.host.classList.add('rendered');
        animate ||= view.moving;
      }
    } catch (error) {
      console.warn('Не удалось отрисовать витрину', error);
      fallback();
      return;
    }
    // Sustained load, not one shader compilation, triggers a resolution step.
    slow = dt > .026 ? slow + 1 : Math.max(0, slow - 2);
    if (slow > 45 && dpr > 1.1) { budget *= .85; slow = 0; }
    if (!motion.matches && animate) wake();
    else prev = undefined;
  }
  wake();
}
