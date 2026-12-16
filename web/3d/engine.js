import * as THREE from 'three';
import { RoomEnvironment } from '/vendor/three/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from '/vendor/three/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '/vendor/three/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '/vendor/three/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from '/vendor/three/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from '/vendor/three/jsm/postprocessing/OutputPass.js';
import { FXAAShader } from '/vendor/three/jsm/shaders/FXAAShader.js';

function lighting(renderer) {
  const scene = new THREE.Scene();
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(room, .035, .1, 100, { size: 128 });
  room.dispose();
  pmrem.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = .86;
  scene.environmentRotation.y = -.67;
  const key = new THREE.DirectionalLight(0xfff1db, 1.9);
  const edge = new THREE.DirectionalLight(0xe2f2ff, 2.2);
  key.position.set(-4, 6, 4);
  edge.position.set(3, 3, -4);
  scene.add(key, edge, new THREE.HemisphereLight(0xffffff, 0xb5aacf, .48));
  return scene;
}

// Postprocess only the large cutout. The last pass writes directly into its
// viewport. Preserving the scene alpha avoids a black rectangle on white UI.
function effects(renderer, scene, camera) {
  const buffer = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
  const composer = new EffectComposer(renderer, buffer);
  composer.setPixelRatio(1);
  const render = new RenderPass(scene, camera);
  const bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), .105, .25, 1.12);
  Object.assign(bloom.blendMaterial, {
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const fxaa = new ShaderPass(FXAAShader);
  composer.addPass(render);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  composer.addPass(fxaa);
  let w, h;
  return (view, width, height, dt) => {
    render.camera = view;
    if (w !== width || h !== height) {
      w = width;
      h = height;
      composer.setSize(w, h);
      bloom.setSize(Math.ceil(w * .5), Math.ceil(h * .5));
      fxaa.uniforms.resolution.value.set(1 / w, 1 / h);
    }
    composer.render(dt);
  };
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
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' });
  if (!gl) return;
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
  renderer.autoClear = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;
  renderer.transmissionResolutionScale = .7;
  const studio = lighting(renderer);
  // Пост-обработка на части GPU отдаёт непрозрачный кадр: белый прямоугольник поверх UI. Рисуем напрямую.
  const canCompose = false;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  canvas.className = 'gallery-3d';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { position: 'fixed', inset: '0', zIndex: '8', pointerEvents: 'none' });
  document.body.append(canvas);
  const style = document.createElement('style');
  style.textContent = '[data-model].rendered > img { visibility:hidden }';
  document.head.append(style);

  let slots = [], current, post, frame, prev, clock = 0, width, height, dpr;
  let dirty = true, paused = false, budget = 1, slow = 0;
  const observe = new ResizeObserver(wake);
  const active = new WeakMap();
  function collect() {
    observe.disconnect();
    slots = [];
    for (const host of document.querySelectorAll('[data-model]')) {
      const button = host.closest('button');
      const slot = { host, button, clips: clipAncestors(host), name: host.dataset.model, stage: host.dataset.stage };
      if (button) active.set(button, slot);
      slots.push(slot);
      observe.observe(host);
    }
    dirty = false;
  }
  function wake() {
    if (!frame && !document.hidden && !paused) frame = requestAnimationFrame(draw);
  }
  function refresh() { dirty = true; wake(); }
  const observer = new MutationObserver(refresh);
  observer.observe(document.getElementById('app'), {
    childList: true, subtree: true, attributes: true, attributeFilter: ['data-model', 'data-stage'],
  });
  for (const event of ['resize', 'scroll', 'transitionend', 'animationend']) {
    window.addEventListener(event, wake, { passive: true, capture: true });
  }
  motion.addEventListener('change', wake);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame = prev = undefined; }
    else wake();
  });
  document.addEventListener('pointerdown', e => {
    const slot = active.get(e.target.closest('button'));
    if (slot) { slot.pressed = clock; wake(); }
  });
  function fallback() {
    paused = true;
    canvas.hidden = true;
    document.querySelectorAll('[data-model].rendered').forEach(el => el.classList.remove('rendered'));
  }
  canvas.addEventListener('webglcontextlost', fallback);
  canvas.addEventListener('webglcontextrestored', () => {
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
        if (slot.stage && canCompose) {
          post ??= effects(renderer, studio, view.camera);
          const ratio = Math.min(dpr * 1.12, 850 / Math.max(box.width, box.height));
          post(view.camera, Math.round(box.width * ratio), Math.round(box.height * ratio), dt);
        } else {
          renderer.render(studio, view.camera);
        }
        slot.host.classList.add('rendered');
        animate = true;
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
