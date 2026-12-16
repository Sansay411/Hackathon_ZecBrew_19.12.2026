import * as THREE from 'three';
import { startGallery } from './3d/engine.js';
import { newCoins, advanceCoins } from './3d/physics.js';
import {
  createEspresso, createAmericano, createCappuccino, createFlatWhite, createLatte,
  createRaf, createMatcha, createCocoa, createSpoon,
} from './3d/models/drinks.js';
import { createCheesecake, createCroissant } from './3d/models/pastries.js';
import { createCoin, createGift, createShield } from './3d/models/treasures.js';
import { createOrnaments, createBurst } from './3d/models/festive.js';

const factories = new Map(Object.entries({
  espresso: createEspresso, americano: createAmericano, cappuccino: createCappuccino,
  flatwhite: createFlatWhite, latte: createLatte, raf: createRaf, matcha: createMatcha,
  cocoa: createCocoa, croissant: createCroissant, cheesecake: createCheesecake,
  zec_coin: createCoin, vault: createGift, shield: createShield,
}));
const tilt = { espresso: .58, cappuccino: .6, flatwhite: .59, americano: .49, matcha: .42,
  cocoa: .35, raf: .28, latte: .33, croissant: .63, cheesecake: .43, zec_coin: .13, shield: .13, vault: .25 };
const { sin, cos, PI } = Math;
const smooth = (v, a, b) => THREE.MathUtils.smoothstep(v, a, b);
const cache = new Map();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 30);
camera.position.z = 10;

// A compact occlusion core and a broad penumbra. Shares one texture across
// the menu, even when several DOM elements show the same product.
function contactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [r, a] of [[0, .68], [.31, .58], [.49, .29], [.72, .12], [1, 0]]) {
    gradient.addColorStop(r, 'rgba(31,37,75,' + a + ')');
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
}
const shadow = contactShadow();

function build(name, small, rain) {
  const model = factories.get(name)({ small, filled: !rain });
  const root = new THREE.Group(), pivot = new THREE.Group(), spin = new THREE.Group();
  root.add(pivot);
  pivot.add(spin);
  spin.add(model);
  pivot.rotation.x = tilt[name] ?? .4;
  const yaw = { vault: -.46, zec_coin: -.35, shield: .24 }[name] ?? -.09;
  spin.rotation.y = yaw;
  // Project the actual mesh vertices once, excluding animated steam, so a
  // broad saucer, a high glass and a wedge can all fill the same aperture.
  const { steam, lid, radius } = model.userData;
  if (steam) model.remove(steam);
  const bounds = new THREE.Box3().setFromObject(root, true);
  if (steam) model.add(steam);
  const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
  const shade = shadow.clone();
  shade.position.set(.038 * size.x, bounds.min.y + size.y * .045, -2);
  shade.scale.set(size.x * 1.13, size.y * .24, 1);
  shade.visible = !['zec_coin', 'shield'].includes(name);
  root.add(shade);
  let spoon;
  if (!small && radius) {
    spoon = createSpoon();
    model.add(spoon);
    spoon.visible = false;
  }
  const coins = [];
  if (rain) {
    for (let i = 0; i < 10; i++) {
      const coin = createCoin({ small: i > 2 });
      coins.push(coin);
      model.add(coin);
    }
  }
  return { root, pivot, spin, yaw, model, shade, size, center, spoon, lid, coins };
}

function product(name, small, rain = false) {
  const key = name + (small ? '-tile' : rain ? '-payment' : '-hero');
  if (!cache.has(key)) cache.set(key, build(name, small, rain));
  return cache.get(key);
}

function pour(view, elapsed) {
  const { model, spoon, lid } = view;
  const u = model.userData;
  if (!spoon) return;
  const fill = smooth(elapsed, 0, 2.55);
  const stirring = smooth(elapsed, 0, .43) * (1 - smooth(elapsed, 2.42, 3.14));
  u.setFill(.09 + .91 * fill);
  u.foam.rotation.y = (1 - smooth(elapsed, 0, 3.22)) * PI * 3;
  spoon.visible = stirring > .002;
  const angle = -elapsed * 4.72;
  const r = u.radius * .42 * u.foam.scale.x;
  spoon.position.set(cos(angle) * r, Math.max(u.surfaceY - .42, u.floor) + (1 - stirring) * .48, sin(angle) * r);
  spoon.rotation.set(.31 * sin(angle), .23, -.31 * cos(angle));
  spoon.scale.setScalar(stirring * (u.height + .38 - spoon.position.y));
  if (lid) {
    const off = 1 - smooth(elapsed, 2.81, 3.42);
    lid.position.y = u.height + off * .48;
    lid.scale.setScalar(1 - off);
  }
}

const stageRoot = new THREE.Group(), ornaments = createOrnaments(), burst = createBurst();
const sequence = { stage: '', name: '', start: 0 };
function payment(view, dt, t) {
  if (!sequence.bodies) sequence.bodies = newCoins(view.coins.length);
  if (t < 4) advanceCoins(sequence.bodies, dt);
  sequence.bodies.forEach((b, i) => {
    const coin = view.coins[i];
    coin.visible = b.delay <= 0;
    coin.scale.setScalar(b.r);
    coin.position.set(b.x, b.y, b.z);
    coin.rotation.set(b.rx, b.ry, b.rz);
  });
  view.lid.rotation.z = .026 * sin(14 * t) * (1 - smooth(t, 1, 3));
}

// Coordinates in the orthographic stage are relative to half its height.
function pose(view, aspect, time, small, turn, jump, zoom, slide = 0) {
  const { root, spin, yaw, size, center, model, shade } = view;
  const a = Math.min(2 * aspect * (small ? .91 : .83) / size.x, (small ? 1.7 : 1.51) / size.y) * zoom;
  spin.rotation.y = yaw + turn;
  model.userData.update?.(time);
  root.rotation.z = (view.coins.length ? -.095 : 0) - .12 * jump;
  root.scale.setScalar(a);
  const dy = (small ? -.025 : -.075) + .115 * jump;
  root.position.set(-center.x * a + slide * aspect, dy - center.y * a, 0);
  shade.position.y = center.y - .455 * size.y - .11 * jump;
}

function hero(slot, aspect, time, dt, reduce) {
  const { stage, name, host } = slot;
  const brew = stage === 'brew';
  const paid = brew || stage === 'paid';
  const id = host.dataset.order;
  const changed = sequence.stage !== stage || id !== sequence.id || name !== sequence.name;
  if (changed) {
    const previous = sequence.stage === stage && !paid && !reduce ? sequence.name : null;
    Object.assign(sequence, { stage, name, start: time, previous, bodies: null, id });
  }
  const t = reduce ? 10 : time - sequence.start;
  const rain = paid && !reduce && (!brew || t < 3.24);
  const key = rain || stage === 'paid' ? 'vault' : name;
  const view = product(key, false, rain);
  const prep = t - 3.24;
  const transition = smooth(t, 0, .58);
  const dir = Number(host.dataset.direction) || 1;
  const pan = transition < 1 && sequence.previous;
  stageRoot.clear();
  if (pan) {
    const other = product(sequence.previous, false);
    pose(other, aspect, time, false, -.55 * transition * dir, 0, 1 - .62 * transition, -2 * transition * dir);
    stageRoot.add(other.root);
  }
  let zoom = pan ? .78 + .22 * transition : 1;
  if (rain) {
    payment(view, changed ? 0 : dt, t);
    zoom = .69 + .27 * smooth(t, .55, 2.93);
    if (brew) zoom *= 1 - smooth(t, 2.92, 3.24);
  } else if (brew && !reduce) {
    zoom = smooth(prep, 0, .39) * (.8 + .2 * smooth(prep, 2.4, 3.46));
    pour(view, prep);
  } else if (view.spoon) {
    pour(view, 4);
  }
  const turn = reduce ? 0 : .155 * sin(time * .77) + (pan ? dir * (1 - transition) * .8 : 0);
  pose(view, aspect, time, false, turn, 0, Math.max(.001, zoom), pan ? dir * 2 * (1 - transition) : 0);
  if (rain) view.root.position.y -= .22 * (1 - smooth(t, 1.55, 3));
  stageRoot.add(view.root);
  if (stage !== 'paid' || aspect > 1) {
    ornaments.userData.move(time, aspect);
    stageRoot.add(ornaments);
  }
  if (rain) {
    burst.userData.move(t - .73, aspect);
    stageRoot.add(burst);
  }
  return stageRoot;
}

function prepare(slot, box, time, dt, reduce) {
  if (!factories.has(slot.name)) return;
  const aspect = box.width / box.height;
  camera.left = -aspect;
  camera.right = aspect;
  camera.updateProjectionMatrix();
  if (slot.stage) return { root: hero(slot, aspect, time, dt, reduce), camera };
  const view = product(slot.name, true);
  const selected = slot.button?.matches('.on, .in button, :focus-visible, :hover');
  if (selected && !slot.on) slot.pressed = time;
  slot.on = selected;
  slot.turn = THREE.MathUtils.damp(slot.turn || 0, selected ? .44 : 0, 10, dt);
  const pulse = Math.max(0, Math.min(1, (time - (slot.pressed ?? -10)) / .53));
  const jump = reduce ? 0 : sin(PI * pulse);
  const turn = reduce ? 0 : slot.turn + .22 * jump + .145 * sin(time * .72 + box.left * .003);
  pose(view, aspect, time, true, turn, jump, 1 + .045 * jump);
  return { root: view.root, camera };
}

try { startGallery(prepare); }
catch (error) { console.warn('3D недоступно. Используем изображения меню.', error); }
