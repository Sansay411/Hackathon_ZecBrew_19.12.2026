import * as THREE from 'three';
import { startGallery } from './3d/engine.js';
import { newCoins, advanceCoins } from './3d/physics.js';
import {
  createEspresso, createAmericano, createCappuccino, createFlatWhite, createLatte,
  createRaf, createMatcha, createCocoa, createSpoon,
} from './3d/models/drinks.js';
import { createCheesecake, createCroissant } from './3d/models/pastries.js';
import { createCoin, createVault, createShield } from './3d/models/treasures.js';

const factories = new Map(Object.entries({
  espresso: createEspresso, americano: createAmericano, cappuccino: createCappuccino,
  flatwhite: createFlatWhite, latte: createLatte, raf: createRaf, matcha: createMatcha,
  cocoa: createCocoa, croissant: createCroissant, cheesecake: createCheesecake,
  zec_coin: createCoin, vault: createVault, shield: createShield,
}));
const tilt = { espresso: .68, cappuccino: .7, flatwhite: .69, americano: .51, matcha: .48,
  cocoa: .42, raf: .28, latte: .41, croissant: .75, cheesecake: .53, zec_coin: .13, shield: .13, vault: .28 };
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
  for (const [r, a] of [[0, .51], [.34, .39], [.5, .24], [.71, .09], [1, 0]]) {
    gradient.addColorStop(r, 'rgba(53,25,11,' + a + ')');
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }));
}
let shadow;

function build(name, small, rain) {
  const model = factories.get(name)({ small, filled: !rain });
  const root = new THREE.Group(), pivot = new THREE.Group(), spin = new THREE.Group();
  root.add(pivot);
  pivot.add(spin);
  spin.add(model);
  pivot.rotation.x = tilt[name] ?? .4;
  const yaw = { vault: -.38, zec_coin: -.35, shield: .24, americano: -.32, cocoa: -.32 }[name] ?? -.09;
  spin.rotation.y = yaw;
  // Project the actual mesh vertices once, excluding animated steam, so a
  // broad saucer, a high glass and a wedge can all fill the same aperture.
  const { steam, lid, radius } = model.userData;
  if (steam) model.remove(steam);
  const bounds = new THREE.Box3().setFromObject(root, true);
  if (steam) model.add(steam);
  const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
  const shade = (shadow ??= contactShadow()).clone();
  const handled = name === 'cocoa' || name === 'americano';
  shade.position.set((handled ? -.11 : .014) * size.x, bounds.min.y + size.y * .045, -2);
  shade.scale.set(size.x * (handled ? .82 : 1.02), size.y * .24, 1);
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
    const coin = createCoin();
    coins.push(coin);
    model.add(coin);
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
  u.foam.rotation.y = (1 - smooth(elapsed, 0, 3.22)) * PI * .75;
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

const stageRoot = new THREE.Group();
const sequence = { stage: '', name: '', start: 0 };
function payment(view, dt, t) {
  if (!sequence.bodies) sequence.bodies = newCoins(1);
  if (t < 1.3) advanceCoins(sequence.bodies, dt * 1.38);
  const [body] = sequence.bodies, [coin] = view.coins;
  // Lock the falling coin to the slot before it reaches the top plate.
  const face = 1 - smooth(t, .09, .42);
  coin.visible = body.y > 1.54 && t < 1;
  coin.position.set(body.x * face, body.y, 0);
  coin.scale.setScalar(.477);
  coin.rotation.y = -.49 * face;
  coin.rotation.z = -.26 * face;
  const lock = smooth(t, .49, .98);
  view.lid.rotation.z = -.84 * (1 - lock) + .04 * sin(PI * lock);
  view.model.userData.light.visible = lock > .94;
}

// Coordinates in the orthographic stage are relative to half its height.
function pose(view, aspect, time, small, turn, jump, zoom, slide = 0) {
  const { root, spin, yaw, size, center, model, shade } = view;
  const a = Math.min(2 * aspect * (small ? .895 : .86) / size.x, (small ? 1.68 : 1.58) / size.y) * zoom;
  spin.rotation.y = yaw + turn;
  model.userData.update?.(time);
  root.rotation.z = -.028 * jump;
  root.scale.setScalar(a);
  const dy = (small ? -.003 : -.052) + .044 * jump;
  root.position.set(-center.x * a + slide * aspect, dy - center.y * a, 0);
  shade.position.y = center.y - .455 * size.y - .055 * jump;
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
  const rain = stage === 'paid' && !reduce;
  const key = rain || stage === 'paid' ? 'vault' : name;
  const view = product(key, false, rain);
  const prep = t * 2.38;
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
    zoom = .76 + .24 * smooth(t, .44, 1.26);
  } else if (brew && !reduce) {
    zoom = .87 + .13 * smooth(prep, .05, 3.46);
    pour(view, prep);
  } else if (view.spoon) {
    pour(view, 4);
  }
  const turn = reduce ? 0 : .084 * sin(time * .77) + (pan ? dir * (1 - transition) * .48 : 0);
  pose(view, aspect, time, false, turn, 0, Math.max(.001, zoom), pan ? dir * 2 * (1 - transition) : 0);
  if (rain) view.root.position.y -= .24 * (1 - smooth(t, .41, 1.2));
  stageRoot.add(view.root);
  return stageRoot;
}

function prepare(slot, box, time, dt, reduce) {
  if (!factories.has(slot.name)) return;
  const aspect = box.width / box.height;
  camera.left = -aspect;
  camera.right = aspect;
  camera.updateProjectionMatrix();
  if (slot.stage) return { root: hero(slot, aspect, time, dt, reduce), camera, moving: !reduce };
  const view = product(slot.name, true);
  const selected = slot.button?.matches('.on, .in button, :focus-visible, :hover');
  if (selected && !slot.on) slot.pressed = time;
  slot.on = selected;
  const target = selected ? .19 : 0;
  slot.turn = THREE.MathUtils.damp(slot.turn || 0, target, 11, dt);
  const pulse = Math.max(0, Math.min(1, (time - (slot.pressed ?? -10)) / .53));
  const jump = reduce ? 0 : sin(PI * pulse);
  const turn = reduce ? 0 : slot.turn + .077 * jump;
  pose(view, aspect, time, true, turn, jump, 1 + .022 * jump);
  return { root: view.root, camera, moving: pulse < 1 || Math.abs(slot.turn - target) > .001 };
}

// Telegram scrolls its menu asynchronously in the compositor. A shared
// fixed canvas reading DOM positions per frame cannot follow that scroll
// exactly, so every cloud art slot keeps its in-flow WebP for its lifetime.
// The cloud build doesn't load this module; this guard also protects an
// older HTML shell that still references it. Local showcase remains live.
if (!/^app\d+\.tgcloud\.ai$/.test(location.hostname)) {
  try { startGallery(prepare); }
  catch (error) { console.warn('3D недоступно. Используем изображения меню.', error); }
}
