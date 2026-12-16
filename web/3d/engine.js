import * as THREE from 'three';
import { frameSize } from './presentation.js';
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

// A single WebGL context renders the live stage and snapshots of each tile.
// Keeping the outputs inside their hosts lets the compositor scroll, clip and
// transform them with the buttons, even between two JavaScript frames.
export function startGallery(prepare) {
  const canvas = document.createElement('canvas');
  canvas.className = 'gallery-3d';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const slots = new Map(), buttons = new WeakMap();
  let renderer, studio, current, frame, prev, clock = 0, paused = false;
  let budget = 1, slowTime = 0, scrollTimer;

  function init() {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'default' });
    if (!gl) return false;
    renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
    renderer.autoClear = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = .92;
    studio = lighting(renderer);
    canvas.addEventListener('webglcontextlost', fallback);
    canvas.addEventListener('webglcontextrestored', () => {
      // Three has reset its GL resources; regenerate the environment texture too.
      try {
        studio = lighting(renderer);
        current = undefined;
        paused = false;
        invalidate();
      } catch (error) { fallback(error); }
    });
    return true;
  }

  function wake() {
    if (frame == null && !scrollTimer && !document.hidden && !paused) frame = requestAnimationFrame(draw);
  }
  function invalidate() {
    slots.forEach(slot => { slot.dirty = true; });
    wake();
  }
  function unpaint(slot) {
    if (slot.surface?.parentNode === slot.host) slot.surface.remove();
    slot.surface = null;
    slot.host.classList.remove('rendered');
    slot.dirty = true;
  }
  function fallback(error) {
    paused = true;
    prev = undefined;
    slots.forEach(unpaint);
    if (error instanceof Error) console.warn('Не удалось отрисовать витрину', error);
  }
  const sizes = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const slot = slots.get(target);
      if (!slot) continue;
      slot.box = contentRect;
      slot.dirty = true;
      if (contentRect.width < (slot.stage ? 2 : 54) || contentRect.height < 2) {
        slot.box = null;
        unpaint(slot);
      }
    }
    wake();
  });
  const visibility = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const slot = slots.get(target);
      if (!slot) continue;
      slot.visible = isIntersecting;
      if (slot.stage && !isIntersecting) unpaint(slot);
    }
    wake();
  });
  const app = document.getElementById('app');
  function collect() {
    for (const [host, slot] of slots) {
      if (app.contains(host) && host.dataset.model === slot.name && host.dataset.stage === slot.stage) continue;
      sizes.unobserve(host);
      visibility.unobserve(host);
      if (slot.button) buttons.delete(slot.button);
      slots.delete(host);
      unpaint(slot);
    }
    for (const host of app.querySelectorAll('[data-model]')) {
      const known = slots.get(host);
      if (known) {
        if (known.stage || known.button && known.on !== known.button.matches('.on, .in button, :focus-visible, :hover')) known.dirty = true;
        continue;
      }
      const button = host.closest('button');
      const slot = { host, button, name: host.dataset.model, stage: host.dataset.stage, dirty: true };
      slots.set(host, slot);
      if (button) buttons.set(button, slot);
      sizes.observe(host);
      visibility.observe(host);
    }
    wake();
  }
  new MutationObserver(records => {
    // Publishing our own canvas is not a menu change.
    if (records.some(r => r.type === 'attributes' ||
      [...r.addedNodes, ...r.removedNodes].some(n => n.nodeName !== 'CANVAS'))) collect();
  }).observe(app, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['data-model', 'data-stage', 'data-order', 'data-direction', 'hidden'],
  });
  for (const event of ['pointerover', 'pointerout', 'focusin', 'focusout', 'click', 'pointerdown']) {
    app.addEventListener(event, e => {
      const slot = buttons.get(e.target.closest?.('button'));
      if (!slot) return;
      if (e.type === 'pointerdown') slot.pressed = clock;
      slot.dirty = true;
      wake();
    }, { passive: true, capture: true });
  }
  // Don't compile a new material or copy a tile in the middle of a fling.
  // Existing poses scroll with the DOM; newly exposed cards already have a WebP.
  window.addEventListener('scroll', () => {
    cancelAnimationFrame(frame);
    frame = prev = undefined;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => { scrollTimer = undefined; wake(); }, 120);
  }, { passive: true, capture: true });
  motion.addEventListener('change', invalidate);
  window.addEventListener('resize', invalidate, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = prev = undefined; }
    else invalidate();
  });

  function paint(slot, time, dt) {
    const view = prepare(slot, slot.box, time, dt, motion.matches);
    if (!view) return;
    if (current !== view.root) {
      if (current) studio.remove(current);
      current = view.root;
      studio.add(current);
    }
    const w = slot.stage ? canvas.width : slot.width;
    const h = slot.stage ? canvas.height : slot.height;
    renderer.setViewport(0, 0, w, h);
    renderer.setScissorTest(!slot.stage);
    if (!slot.stage) renderer.setScissor(0, 0, w, h);
    renderer.clear();
    renderer.render(studio, view.camera);
    if (slot.stage) {
      slot.surface = canvas;
    } else {
      const tile = slot.surface ??= document.createElement('canvas');
      if (tile.width !== w) tile.width = w;
      if (tile.height !== h) tile.height = h;
      const ctx = tile.getContext('2d');
      if (!ctx) { unpaint(slot); return; }
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
    }
    if (slot.surface.parentNode !== slot.host) {
      slot.host.append(slot.surface);
      slot.host.classList.add('rendered');
    }
    slot.dirty = false;
    slot.moving = view.moving;
    return view.moving;
  }

  function draw(now) {
    frame = undefined;
    if (document.hidden || paused) return;
    const dt = prev == null ? 0 : Math.min(.13, (now - prev) / 1000);
    if (!motion.matches) clock += dt;
    let stage, width = 0, height = 0, animate = false;
    const tiles = [];
    for (const slot of slots.values()) {
      if (!slot.visible || !slot.box) continue;
      if (slot.stage) stage = slot;
      else if (slot.dirty || slot.moving) tiles.push(slot);
      if (slot.dirty) {
        [slot.width, slot.height] = frameSize(slot.box.width, slot.box.height, devicePixelRatio, slot.stage ? budget : 1);
      }
      width = Math.max(width, slot.width);
      height = Math.max(height, slot.height);
    }
    prev = undefined;
    if (!tiles.length && !stage?.dirty && !stage?.moving) return;
    try {
      if (!renderer && !init()) return fallback();
      if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false);
      for (const slot of tiles) {
        if (paint(slot, clock, dt)) animate = true;
      }
      // The live stage must be the final pass: only it owns the visible GL canvas.
      if (stage && paint(stage, clock, dt)) animate = true;
    } catch (error) { return fallback(error); }
    if (!animate || motion.matches) return;
    // Ignore brief shader compilation stalls. Reduce only the live stage,
    // never invalidate the rest of the menu to compensate for a slow device.
    slowTime = dt > .026 ? slowTime + dt : Math.max(0, slowTime - 2 * dt);
    if (stage && slowTime > 1.1 && budget > .55 && stage.width > stage.box.width * 1.1) {
      budget *= .85;
      stage.dirty = true;
      slowTime = 0;
    }
    prev = now;
    wake();
  }
  collect();
}
