import * as THREE from 'three';

const V = THREE.Vector3;
const TAU = 2 * Math.PI;
const cache = new Map();

// Factories share immutable geometry and materials. Every caller owns the transforms.
function instance(key, build) {
  if (!cache.has(key)) cache.set(key, build());
  return cache.get(key).clone();
}

function mesh(parent, name, geometry, material) {
  const part = new THREE.Mesh(geometry, material);
  part.name = name;
  parent.add(part);
  return part;
}

// The lettering, two faces, rolled edges and flutes use one indexed draw per coin.
function combine(pieces) {
  const positions = [], normals = [], colors = [], uvs = [], indices = [];
  for (const [geometry, tint] of pieces) {
    const base = positions.length / 3;
    const { position, normal, uv } = geometry.attributes;
    const color = new THREE.Color(tint);
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      colors.push(color.r, color.g, color.b);
      uvs.push(uv.getX(i), uv.getY(i));
    }
    const index = geometry.index;
    for (let i = 0; i < (index?.count ?? position.count); i++) {
      indices.push(base + (index ? index.getX(i) : i));
    }
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  result.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  result.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  result.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  result.setIndex(indices);
  return result;
}

function brushedFinish() {
  // Fine, mostly parallel polishing marks in the roughness channel.
  const size = 256, pixels = new Uint8Array(size * size * 4);
  let seed = 145;
  const noise = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  for (let row = 0; row < size; row++) {
    const line = 146 + noise() * 72;
    for (let x = 0; x < size; x++) {
      const value = line + 35 * noise();
      pixels.set([value, value, value, 255], 4 * (row * size + x));
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

function mint(small) {
  const group = new THREE.Group();
  const segments = small ? 48 : 112;
  const profile = [
    [0, -.091], [.88, -.091], [.91, -.108], [.963, -.108], [.987, -.09],
    [.987, .09], [.963, .108], [.91, .108], [.88, .091], [0, .091],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const blank = new THREE.LatheGeometry(profile, segments).rotateX(Math.PI / 2);
  const pieces = [[blank, 0x242832]];
  const shape = new THREE.Shape([
    [-.421,.464], [-.099,.464], [-.099,.625], [.099,.625], [.099,.464],
    [.421,.464], [.421,.286], [-.125,-.256], [.421,-.256], [.421,-.464],
    [.099,-.464], [.099,-.625], [-.099,-.625], [-.099,-.464], [-.421,-.464],
    [-.421,-.286], [.125,.256], [-.421,.256],
  ].map(([x, y]) => new THREE.Vector2(x, y)));
  shape.closePath();
  const mark = new THREE.ExtrudeGeometry(shape, {
    depth: .048, bevelThickness: .017, bevelSize: .015, bevelSegments: small ? 1 : 3,
  });
  for (const side of [0, Math.PI]) {
    // A recessed bronze contour makes the bevel legible even at a grazing angle.
    pieces.push([mark.clone().scale(1.074, 1.064, .32).translate(0, -.009, .087).rotateY(side), 0x975320]);
    pieces.push([mark.clone().translate(0, 0, .103).rotateY(side), 0xffce68]);
    const rings = [[.951, .03, 0xffd575], [.808, .011, 0xffd360]];
    if (!small) rings.push([.778, .004, 0xc88617], [.889, .006, 0xb76a0c]);
    for (const [r, thickness, tint] of rings) {
      pieces.push([new THREE.TorusGeometry(r, thickness, small ? 5 : 8, segments)
        .translate(0, 0, .098).rotateY(side), tint]);
    }
    if (!small) {
      const tick = new THREE.BoxGeometry(.044, .014, .018).translate(.854, 0, .097);
      for (let i = 0; i < 88; i++) {
        pieces.push([tick.clone().rotateZ(i * TAU / 88).rotateY(side), 0xffcf55]);
      }
    }
  }
  const reeds = small ? 56 : 116;
  const rib = new THREE.BoxGeometry(.026, Math.PI / reeds, .172).translate(.988, 0, 0);
  for (let i = 0; i < reeds; i++) {
    pieces.push([rib.clone().rotateZ(i * TAU / reeds), 0xffcb56]);
  }
  const gold = new THREE.MeshPhysicalMaterial({
    vertexColors: true, metalness: .89, roughness: small ? .27 : .32,
    clearcoat: .28, clearcoatRoughness: .18, roughnessMap: small ? null : brushedFinish(),
  });
  mesh(group, 'zec', combine(pieces), gold);
  return group;
}

/** The coin has radius one, a Z-facing obverse and a matching reverse. */
export function createCoin({ small = false } = {}) {
  return instance('coin-' + small, () => mint(small));
}

// Project a cube onto a soft superellipsoid. Analytical normals keep all six
// faces seamless under strong specular highlights and through refraction.
function pillow(steps, power = 8) {
  const g = new THREE.BoxGeometry(2, 2, 2, steps, steps, steps);
  const { position, normal } = g.attributes;
  const point = new V(), n = new V();
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    const { x, y, z } = point;
    point.divideScalar((x ** power + y ** power + z ** power) ** (1 / power));
    n.set(x ** (power - 1), y ** (power - 1), z ** (power - 1)).normalize();
    position.setXYZ(i, point.x, point.y, point.z);
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return g;
}

// A deposit safe, not a wrapped present. The brass lock turns once the
// minted face drops below the top slot. Only the order UI sets "paid".
function safe(small) {
  const group = new THREE.Group();
  group.name = 'vault';
  const graphite = new THREE.MeshStandardMaterial({ color: 0x252a32, metalness: .26, roughness: .46 });
  const black = new THREE.MeshStandardMaterial({ color: 0x100f0e, roughness: .61 });
  const panel = new THREE.MeshStandardMaterial({ color: 0x414754, metalness: .31, roughness: .34 });
  const brass = new THREE.MeshStandardMaterial({
    color: 0xeaba76, metalness: .8, roughness: .37, roughnessMap: small ? null : brushedFinish(),
  });
  function block(name, material, x, y, z, w, h, d, steps = 6) {
    const part = mesh(group, name, pillow(steps, 12), material);
    part.position.set(x, y, z);
    part.scale.set(w / 2, h / 2, d / 2);
  }
  block('body', graphite, 0, 1.063, 0, 2.32, 1.96, 1.7, small ? 12 : 24);
  block('recess', black, 0, 1.084, .819, 2.09, 1.73, .12, 12);
  block('door', panel, 0, 1.084, .881, 1.98, 1.63, .146, 12);
  for (const x of [-.78, .78]) for (const z of [-.53, .53]) {
    block('rubber-foot', black, x, .104, z, .364, .208, .313);
  }
  for (const y of [.643, 1.511]) {
    block('hinge', graphite, -.992, y, .939, .136, .27, .176);
    block('pin', brass, -.992, y, .938, .14, .059, .182);
  }
  block('inlay', brass, 0, 2.044, 0, 1.48, .039, .332);
  block('slot', black, 0, 2.063, 0, 1.375, .026, .219);
  const dial = new THREE.Group();
  dial.name = 'dial';
  dial.position.set(-.12, 1.078, .958);
  group.add(dial);
  const n = small ? 48 : 92;
  const surround = mesh(dial, 'collar', new THREE.CylinderGeometry(.642, .669, .104, n), graphite);
  surround.rotation.x = Math.PI / 2;
  surround.position.z = .035;
  mesh(dial, 'knurl', new THREE.TorusGeometry(.594, .023, 8, n), brass).position.z = .083;
  const index = new THREE.InstancedMesh(new THREE.BoxGeometry(.047, .013, .009), brass, 36);
  const step = new THREE.Object3D();
  for (let i = 0; i < index.count; i++) {
    const a = i * TAU / index.count;
    step.rotation.z = a;
    step.position.set(.526 * Math.cos(a), .526 * Math.sin(a), .089);
    step.scale.x = i % 3 ? .53 : 1;
    step.updateMatrix();
    index.setMatrixAt(i, step.matrix);
  }
  dial.add(index);
  const face = createCoin({ small });
  face.scale.setScalar(.461);
  face.position.z = .143;
  dial.add(face);
  block('handle', brass, .767, 1.076, 1.024, .121, .68, .179);
  block('indicator-rim', graphite, .706, 1.659, .958, .34, .286, .044);
  const tick = new THREE.CurvePath();
  tick.add(new THREE.LineCurve3(new V(-.095, -.003, 0), new V(-.021, -.07, 0)));
  tick.add(new THREE.LineCurve3(new V(-.021, -.07, 0), new V(.095, .069, 0)));
  const lamp = mesh(group, 'indicator', new THREE.TubeGeometry(tick, 16, .022, 8),
    new THREE.MeshStandardMaterial({ color: 0x95ecb7, emissive: 0x53976d, roughness: .39 }));
  lamp.position.set(.706, 1.659, .99);
  return group;
}

export function createVault({ small = false, filled = true } = {}) {
  const group = instance('vault-' + small, () => safe(small));
  group.userData.lid = group.getObjectByName('dial');
  group.userData.light = group.getObjectByName('indicator');
  group.userData.light.visible = filled;
  return group;
}

// Existing model callers keep their transform and lid API.
export const createGift = createVault;

function shield(small) {
  const group = new THREE.Group();
  const outline = new THREE.Shape();
  outline.moveTo(0, 1.116);
  outline.bezierCurveTo(.266, 1.079, .612, .854, .923, .82);
  outline.bezierCurveTo(.947, .236, 1.01, -.689, 0, -1.095);
  outline.bezierCurveTo(-1.01, -.689, -.947, .236, -.923, .82);
  outline.bezierCurveTo(-.612, .854, -.266, 1.079, 0, 1.116);
  const shell = new THREE.ExtrudeGeometry(outline, {
    depth: .21, curveSegments: small ? 8 : 20, bevelSize: .084, bevelThickness: .095,
    bevelSegments: small ? 3 : 7,
  }).translate(0, 0, -.125);
  mesh(group, 'enamel', shell, new THREE.MeshStandardMaterial({
    color: 0x242b37, roughness: .32, metalness: .19,
  }));
  const ring = new THREE.CatmullRomCurve3(outline.getPoints(18).slice(0, -1)
    .map(p => new V(p.x, p.y, .178)), true);
  const frame = new THREE.MeshStandardMaterial({ color: 0xebb266, metalness: .79, roughness: .29 });
  mesh(group, 'bezel', new THREE.TubeGeometry(ring, small ? 72 : 144, .031, 8, true), frame);
  const coin = createCoin({ small });
  coin.scale.setScalar(.637);
  coin.position.set(0, .116, .232);
  group.add(coin);
  for (const part of group.children) part.position.y += 1.18;
  return group;
}

export function createShield({ small = false } = {}) {
  const group = instance('shield-' + small, () => shield(small));
  group.userData.coin = group.getObjectByName('zec').parent;
  return group;
}
