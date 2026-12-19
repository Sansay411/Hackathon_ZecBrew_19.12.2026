import * as THREE from 'three';
import { tileMotion } from './3d/presentation.js';
import { startGallery } from './3d/engine.js';
import { newCoins, advanceCoins } from './3d/physics.js';
import { createCoin, createVault, createShield } from './3d/models/treasures.js';

// Photorealistic studio WebP photography owns all menu drinks & pastries so
// every cup looks editorial rather than procedural. Live WebGL focuses solely
// on the brushed-gold Zcash 3D treasures (coin, shield, vault) and subtle
// depth motion on interactive stages.
const factories = new Map(Object.entries({
  zec_coin: createCoin,
  vault: createVault,
  shield: createShield,
}));
const tilt = { zec_coin: .13, shield: .13, vault: .26 };
const { sin, PI } = Math;
const smooth = (v, a, b) => THREE.MathUtils.smoothstep(v, a, b);
const cache = new Map();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 30);
camera.position.z = 10;

function contactShadow() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [r, a] of [[0, .42], [.38, .26], [.64, .1], [1, 0]]) {
    gradient.addColorStop(r, 'rgba(18,14,10,' + a + ')');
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
  pivot.rotation.x = tilt[name] ?? .2;
  const yaw = { vault: -.38, zec_coin: -.32, shield: .22 }[name] ?? -.2;
  spin.rotation.y = yaw;
  const bounds = new THREE.Box3().setFromObject(root, true);
  const size = bounds.getSize(new THREE.Vector3()), center = bounds.getCenter(new THREE.Vector3());
  const shade = (shadow ??= contactShadow()).clone();
  shade.position.set(0, bounds.min.y + size.y * .045, -2);
  shade.scale.set(size.x * 1.02, size.y * .24, 1);
  shade.visible = name === 'vault';
  root.add(shade);
  const coins = [];
  if (rain) {
    const coin = createCoin();
    coins.push(coin);
    model.add(coin);
  }
  return { root, pivot, spin, yaw, model, shade, size, center, lid: model.userData.lid, coins };
}

function product(name, small, rain = false) {
  const key = name + (small ? '-tile' : rain ? '-payment' : '-hero');
  if (!cache.has(key)) cache.set(key, build(name, small, rain));
  return cache.get(key);
}

const stageRoot = new THREE.Group();
const sequence = { stage: '', name: '', start: 0 };
function payment(view, dt, t) {
  if (!sequence.bodies) sequence.bodies = newCoins(1);
  if (t < 1.3) advanceCoins(sequence.bodies, dt * 1.38);
  const [body] = sequence.bodies, [coin] = view.coins;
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

function pose(view, aspect, time, small, turn, jump, zoom) {
  const { root, spin, yaw, size, center, model, shade } = view;
  const a = Math.min(2 * aspect * (small ? .89 : .86) / size.x, (small ? 1.66 : 1.56) / size.y) * zoom;
  spin.rotation.y = yaw + turn;
  model.userData.update?.(time);
  root.rotation.z = -.025 * jump;
  root.scale.setScalar(a);
  const dy = (small ? -.003 : -.045) + .04 * jump;
  root.position.set(-center.x * a, dy - center.y * a, 0);
  shade.position.y = center.y - .455 * size.y - .05 * jump;
}

function hero(slot, aspect, time, dt, reduce) {
  const { stage, name, host } = slot;
  const id = host.dataset.order;
  const changed = sequence.stage !== stage || id !== sequence.id || name !== sequence.name;
  if (changed) Object.assign(sequence, { stage, name, start: time, bodies: null, id });
  const t = reduce ? 10 : time - sequence.start;
  const rain = stage === 'paid' && !reduce;
  const key = rain || stage === 'paid' ? 'vault' : name;
  if (!factories.has(key)) return null;
  const view = product(key, false, rain);
  if (stageRoot.children.length !== 1 || stageRoot.children[0] !== view.root) {
    stageRoot.clear();
    stageRoot.add(view.root);
  }
  let zoom = 1;
  if (rain) {
    payment(view, changed ? 0 : dt, t);
    zoom = .78 + .22 * smooth(t, .44, 1.26);
  }
  const turn = reduce ? 0 : .18 * sin(time * .85);
  pose(view, aspect, time, false, turn, 0, Math.max(.001, zoom));
  if (rain) view.root.position.y -= .2 * (1 - smooth(t, .41, 1.2));
  return stageRoot;
}

function prepare(slot, box, time, dt, reduce) {
  if (!factories.has(slot.name)) return;
  const aspect = box.width / box.height;
  camera.left = -aspect;
  camera.right = aspect;
  camera.updateProjectionMatrix();
  if (slot.stage) {
    const root = hero(slot, aspect, time, dt, reduce);
    return root ? { root, camera, moving: !reduce } : undefined;
  }
  const view = product(slot.name, true);
  const selected = slot.button?.matches('.on, .in button, :focus-visible, :hover');
  const { turn, jump, moving } = tileMotion(slot, selected, time, dt, reduce);
  pose(view, aspect, time, true, turn, jump, 1 + .022 * jump);
  return { root: view.root, camera, moving };
}

if (!/^app\d+\.tgcloud\.ai$/.test(location.hostname)) {
  try { startGallery(prepare); }
  catch (error) { console.warn('WebGL недоступен, используем статичные рендеры.', error); }
}
