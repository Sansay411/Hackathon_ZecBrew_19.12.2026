// 3D-сцена экрана клиента: стеклянный стакан с напитком, золотая мешалка, пар и монеты ZEC.
// Всё процедурное (three.js), без внешних моделей: грузится мгновенно и работает офлайн.
import * as THREE from 'three';
import { RoomEnvironment } from '/vendor/three/jsm/environments/RoomEnvironment.js';

const GOLD = 0xf4b728;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Слои напитка снизу вверх: [цвет, доля высоты]. Пена отдельно.
export const DRINKS = {
  espresso:   { layers: [[0x2a140a, 0.55]], foam: [0xc58a4a, 0.08], fill: 0.45 },
  americano:  { layers: [[0x24120a, 0.85]], foam: [0x9a6232, 0.04], fill: 0.85 },
  cappuccino: { layers: [[0x3b1f10, 0.35], [0xc99a6b, 0.3]], foam: [0xf4e7d4, 0.22], fill: 0.88, art: true },
  latte:      { layers: [[0x3b1f10, 0.2], [0xd8b48a, 0.25], [0xf1e1c8, 0.3]], foam: [0xfbf3e6, 0.12], fill: 0.9, art: true },
  flatwhite:  { layers: [[0x3b1f10, 0.4], [0xd2a676, 0.35]], foam: [0xf3e4cf, 0.08], fill: 0.85, art: true },
  raf:        { layers: [[0xc9955d, 0.45], [0xe8c99b, 0.3]], foam: [0xfaf0de, 0.12], fill: 0.9 },
  matcha:     { layers: [[0xf2ead8, 0.35], [0x6f9e3a, 0.35]], foam: [0xd7e8b5, 0.12], fill: 0.88 },
  cocoa:      { layers: [[0x4a2414, 0.6]], foam: [0xfffaf2, 0.22], fill: 0.85 },
  coin:       { coin: true },
};

/** Какой 3D-напиток показать для позиции меню. */
export function drinkFor(item) {
  const n = String(item?.name || '').toLowerCase();
  if (n.includes('эспрессо')) return 'espresso';
  if (n.includes('американо')) return 'americano';
  if (n.includes('капуч')) return 'cappuccino';
  if (n.includes('флэт') || n.includes('флет')) return 'flatwhite';
  if (n.includes('матча')) return 'matcha';
  if (n.includes('латте')) return 'latte';
  if (n.includes('раф')) return 'raf';
  if (n.includes('какао') || n.includes('шокол')) return 'cocoa';
  if (item?.category === 'Еда') return 'coin';
  return 'americano';
}

function canvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d'), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Латте-арт: сердце из молока на пене, вращается при помешивании.
const artTex = (foam) => canvasTex(256, (g, s) => {
  g.fillStyle = `#${foam.toString(16).padStart(6, '0')}`;
  g.fillRect(0, 0, s, s);
  const grd = g.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(1, 'rgba(120,70,30,0.55)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  g.fillStyle = 'rgba(255,253,248,0.95)';
  g.beginPath();
  const cx = s / 2, cy = s * 0.55, r = s * 0.17;
  g.moveTo(cx, cy + r * 1.3);
  g.bezierCurveTo(cx - r * 2.2, cy - r * 0.2, cx - r * 0.9, cy - r * 1.9, cx, cy - r * 0.7);
  g.bezierCurveTo(cx + r * 0.9, cy - r * 1.9, cx + r * 2.2, cy - r * 0.2, cx, cy + r * 1.3);
  g.fill();
  g.strokeStyle = 'rgba(255,253,248,0.7)';
  g.lineWidth = s * 0.012;
  g.beginPath();
  g.moveTo(cx, cy + r * 1.3);
  g.lineTo(cx, s * 0.12);
  g.stroke();
});

// Лицо монеты: стилизованная «Z» с двумя чертами, как у знака Zcash.
const coinFaceTex = () => canvasTex(256, (g, s) => {
  const grd = g.createRadialGradient(s * 0.4, s * 0.35, s * 0.05, s / 2, s / 2, s / 2);
  grd.addColorStop(0, '#ffe7a3');
  grd.addColorStop(0.6, '#f4b728');
  grd.addColorStop(1, '#b97a0f');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  g.strokeStyle = 'rgba(120,70,10,0.55)';
  g.lineWidth = s * 0.03;
  g.beginPath();
  g.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#6b4206';
  g.font = `900 ${s * 0.5}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('Z', s / 2, s / 2 + s * 0.02);
  g.fillRect(s * 0.44, s * 0.17, s * 0.12, s * 0.08);
  g.fillRect(s * 0.44, s * 0.75, s * 0.12, s * 0.08);
});

const steamTex = () => canvasTex(64, (g, s) => {
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
});

const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

export function createCupScene(canvas, { interactive = true } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  camera.position.set(0, 2.1, 8.4);
  camera.lookAt(0, 0.95, 0);

  const key = new THREE.DirectionalLight(0xfff1d6, 2.2);
  key.position.set(3, 5, 4);
  scene.add(key);
  const rim = new THREE.PointLight(0x8b5cf6, 26, 12);
  rim.position.set(-3, 2.2, -2);
  scene.add(rim);
  const warm = new THREE.PointLight(GOLD, 10, 8);
  warm.position.set(2.5, 0.2, 2);
  scene.add(warm);

  // Подиум: стеклянная фиолетовая шайба с золотой кромкой.
  const podium = new THREE.Group();
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(1.2, 1.28, 0.16, 96),
    new THREE.MeshPhysicalMaterial({ color: 0x1d1535, metalness: 0.15, roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.4, sheen: 1, sheenColor: 0x8b5cf6 }),
  );
  disc.position.y = -0.09;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.24, 0.022, 16, 128), new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.2 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.005;
  podium.add(disc, ring);
  scene.add(podium);

  // ---------- стакан ----------
  const H = 1.9, R0 = 0.62, R1 = 0.82; // высота, радиус дна и верха
  const radiusAt = (y) => R0 + (R1 - R0) * (y / H);
  const cup = new THREE.Group();
  scene.add(cup);

  const profile = [];
  for (let i = 0; i <= 24; i++) {
    const y = (i / 24) * H;
    profile.push(new THREE.Vector2(radiusAt(y), y));
  }
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xf6f0ff, metalness: 0, roughness: 0.04, transmission: 1, thickness: 0.35, ior: 1.45,
    transparent: true, opacity: 1, side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.05,
    attenuationColor: new THREE.Color(0xd9c8ff), attenuationDistance: 3,
  });
  const glass = new THREE.Mesh(new THREE.LatheGeometry(profile, 96), glassMat);
  const bottom = new THREE.Mesh(new THREE.CylinderGeometry(R0, R0, 0.12, 64), glassMat);
  bottom.position.y = 0.06;
  const rimRing = new THREE.Mesh(new THREE.TorusGeometry(R1, 0.028, 16, 128), new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.18 }));
  rimRing.rotation.x = Math.PI / 2;
  rimRing.position.y = H;
  cup.add(glass, bottom, rimRing);

  // Жидкость: набор усечённых конусов, высоту меняем через scale, чтобы анимировать налив.
  const liquid = new THREE.Group();
  cup.add(liquid);
  let surface = null;
  let artMat = null;

  // Мешалка: золотая ложка-палочка.
  const stirrer = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: GOLD, metalness: 1, roughness: 0.15 });
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 16), gold);
  stick.position.y = 1.2;
  const blade = new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 16), gold);
  blade.scale.set(1, 0.35, 1.4);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.06, 16, 12), gold);
  knob.position.y = 2.4;
  stirrer.add(stick, blade, knob);
  stirrer.rotation.z = 0.18;
  stirrer.visible = false;
  cup.add(stirrer);

  // Пар.
  const steamMat = new THREE.SpriteMaterial({ map: steamTex(), transparent: true, depthWrite: false, opacity: 0 });
  const steam = Array.from({ length: 14 }, (_, i) => {
    const s = new THREE.Sprite(steamMat.clone());
    s.userData.phase = i / 14;
    cup.add(s);
    return s;
  });

  // Монета-витрина (для еды и для экрана ожидания).
  const faceTex = coinFaceTex();
  faceTex.center.set(0.5, 0.5);
  faceTex.rotation = -Math.PI / 2; // UV крышки цилиндра повёрнуты: выравниваем «Z»
  const coinFace = new THREE.MeshStandardMaterial({ map: faceTex, metalness: 0.9, roughness: 0.25 });
  const coinEdge = new THREE.MeshStandardMaterial({ color: 0xd99a1e, metalness: 1, roughness: 0.3 });
  const coinGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.09, 64);
  const makeCoin = (scale = 1) => {
    const m = new THREE.Mesh(coinGeo, [coinEdge, coinFace, coinFace]);
    m.scale.setScalar(scale);
    return m;
  };
  const hero = makeCoin(1.6);
  hero.rotation.x = Math.PI / 2;
  hero.position.y = 1.2;
  hero.visible = false;
  scene.add(hero);

  // ---------- состояние ----------
  const st = {
    drink: null,
    fill: 1,
    fillTarget: 1,
    stirring: false,
    swirl: 0,
    spin: 0,
    dragV: 0,
    swap: null, // анимация смены напитка
    coins: [],
    steamOn: true,
  };

  function buildLiquid(kind) {
    liquid.clear();
    surface = null;
    artMat = null;
    const d = DRINKS[kind] || DRINKS.americano;
    cup.visible = !d.coin;
    hero.visible = Boolean(d.coin);
    if (d.coin) return;
    const inner = 0.94; // жидкость чуть уже стенок
    let y = 0.12;
    const top = H * d.fill;
    const parts = [...d.layers, d.foam];
    const total = parts.reduce((a, [, h]) => a + h, 0);
    for (const [color, h] of parts) {
      const hh = ((top - 0.12) * h) / total;
      const geo = new THREE.CylinderGeometry(radiusAt(y + hh) * inner, radiusAt(y) * inner, hh, 64, 1, true);
      const mat = new THREE.MeshPhysicalMaterial({ color, roughness: 0.35, clearcoat: 0.6, sheen: 0.4, side: THREE.DoubleSide });
      const m = new THREE.Mesh(geo, mat);
      m.position.y = y + hh / 2;
      liquid.add(m);
      y += hh;
    }
    const foam = d.foam[0];
    artMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: d.art ? artTex(foam) : null, roughness: 0.55, sheen: 0.6 });
    if (!d.art) artMat.color.setHex(foam);
    surface = new THREE.Mesh(new THREE.CircleGeometry(radiusAt(y) * inner, 64), artMat);
    surface.rotation.x = -Math.PI / 2;
    surface.position.y = y;
    liquid.add(surface);
    st.liquidTop = y;
  }

  function setDrink(kind, { animate = true, dir = 1 } = {}) {
    if (kind === st.drink) return;
    if (!animate || st.drink == null || reduceMotion) {
      st.drink = kind;
      buildLiquid(kind);
      return;
    }
    st.swap = { t: 0, to: kind, dir, swapped: false };
  }

  // Налив: fill 0..1 масштабирует жидкость по высоте.
  function setFill(v, { instant = false } = {}) {
    st.fillTarget = v;
    if (instant || reduceMotion) st.fill = v;
  }

  function stir(on) {
    st.stirring = on;
    stirrer.visible = on;
  }

  // Монеты ZEC падают в стакан: момент «оплачено».
  function coinsBurst(n = 14) {
    for (let i = 0; i < n; i++) {
      const c = makeCoin(0.34);
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.45;
      c.position.set(Math.cos(a) * r, 3.4 + Math.random() * 2.2, Math.sin(a) * r);
      c.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      c.userData = { vy: 0, spin: (Math.random() - 0.5) * 0.3, floor: 0.2 + i * 0.04, life: 0 };
      scene.add(c);
      st.coins.push(c);
    }
  }

  // Свайп/перетаскивание вращает стакан.
  let dragging = false, lastX = 0;
  if (interactive) {
    canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; });
    addEventListener('pointerup', () => (dragging = false));
    addEventListener('pointermove', (e) => {
      if (!dragging) return;
      st.dragV = (e.clientX - lastX) * 0.01;
      lastX = e.clientX;
    });
  }

  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // На узких экранах отодвигаем камеру, чтобы стакан целиком помещался.
    camera.position.z = w / h < 0.8 ? 10.5 : 8.4;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  let last = performance.now(), elapsed = 0;
  let running = true;
  function frame() {
    if (!running) return;
    requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    elapsed += dt;
    const t = elapsed;

    // Вращение: медленное само по себе + инерция от свайпа.
    st.dragV *= 0.92;
    st.spin += (reduceMotion ? 0 : dt * 0.35) + st.dragV;
    cup.rotation.y = st.spin;
    cup.position.y = reduceMotion ? 0 : Math.sin(t * 1.3) * 0.04;
    hero.rotation.z = Math.sin(t * 0.8) * 0.3;
    hero.rotation.y = st.spin * 1.5;
    hero.position.y = 1.2 + (reduceMotion ? 0 : Math.sin(t * 1.3) * 0.08);

    // Смена напитка: стакан уезжает в сторону и возвращается с новым.
    if (st.swap) {
      st.swap.t += dt / 0.55;
      const k = st.swap.t;
      if (k >= 0.5 && !st.swap.swapped) {
        st.drink = st.swap.to;
        buildLiquid(st.drink);
        st.swap.swapped = true;
      }
      const off = k < 0.5 ? ease(k * 2) : 1 - ease((k - 0.5) * 2);
      const x = (k < 0.5 ? -1 : 1) * st.swap.dir * off * 3.2;
      cup.position.x = hero.position.x = x;
      cup.rotation.z = hero.rotation.z = -x * 0.08;
      if (k >= 1) {
        cup.position.x = hero.position.x = 0;
        cup.rotation.z = 0;
        st.swap = null;
      }
    }

    // Налив.
    st.fill += (st.fillTarget - st.fill) * Math.min(1, dt * 2.2);
    liquid.scale.y = Math.max(0.001, st.fill);
    liquid.visible = st.fill > 0.01;

    // Мешалка ходит по кругу, пена закручивается.
    if (st.stirring) {
      st.swirl += dt * 4.2;
      stirrer.position.set(Math.cos(st.swirl) * 0.32, 0.25, Math.sin(st.swirl) * 0.32);
      stirrer.rotation.y = -st.swirl;
    }
    if (surface) surface.rotation.z = st.stirring ? -st.swirl * 0.6 : surface.rotation.z;

    // Пар над горячими напитками.
    const top = (st.liquidTop || H) * st.fill;
    for (const s of steam) {
      const p = (s.userData.phase + t * 0.18) % 1;
      s.position.set(Math.sin(p * 9 + s.userData.phase * 20) * 0.25, Math.max(top, H * 0.6) + 0.1 + p * 1.4, Math.cos(p * 7) * 0.2);
      s.scale.setScalar(0.35 + p * 0.9);
      s.material.opacity = st.steamOn && cup.visible && !reduceMotion ? Math.sin(p * Math.PI) * 0.35 : 0;
    }

    // Монеты: падение с отскоком внутрь стакана, потом тают.
    for (let i = st.coins.length - 1; i >= 0; i--) {
      const c = st.coins[i];
      const u = c.userData;
      u.life += dt;
      u.vy -= 9.8 * dt;
      c.position.y += u.vy * dt;
      c.rotation.x += u.spin;
      c.rotation.z += u.spin * 0.7;
      const floor = cup.visible ? u.floor + (st.liquidTop || 0) * st.fill * 0.6 : 0.1;
      if (c.position.y < floor) {
        c.position.y = floor;
        u.vy = Math.abs(u.vy) > 1 ? -u.vy * 0.32 : 0;
        u.spin *= 0.6;
      }
      if (u.life > 3.2) {
        c.scale.multiplyScalar(0.92);
        if (c.scale.x < 0.02) {
          scene.remove(c);
          st.coins.splice(i, 1);
        }
      }
    }

    rim.intensity = 22 + Math.sin(t * 2) * 4;
    renderer.render(scene, camera);
  }
  frame();

  return {
    setDrink,
    setFill,
    stir,
    coinsBurst,
    steam: (on) => (st.steamOn = on),
    debug: () => ({ drink: st.drink, swap: st.swap, x: cup.position.x, w: canvas.clientWidth, h: canvas.clientHeight, aspect: camera.aspect }),
    destroy() {
      running = false;
      renderer.dispose();
    },
  };
}

/** WebGL есть? Без него показываем 3D-иконки картинками. */
export function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return Boolean(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}
