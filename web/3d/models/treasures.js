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
  const pieces = [[blank, 0xf1a32c]];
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
    pieces.push([mark.clone().scale(1.074, 1.064, .32).translate(0, -.009, .087).rotateY(side), 0x995005]);
    pieces.push([mark.clone().translate(0, 0, .103).rotateY(side), 0xffdf84]);
    const rings = [[.941, .036, 0xffd575], [.8, .014, 0xffd360]];
    if (!small) rings.push([.768, .006, 0xc88617], [.889, .006, 0xb76a0c]);
    for (const [r, thickness, tint] of rings) {
      pieces.push([new THREE.TorusGeometry(r, thickness, small ? 5 : 8, segments)
        .translate(0, 0, .098).rotateY(side), tint]);
    }
    if (!small) {
      const tick = new THREE.BoxGeometry(.042, .014, .011).translate(.847, 0, .095);
      for (let i = 0; i < 88; i++) {
        pieces.push([tick.clone().rotateZ(i * TAU / 88).rotateY(side), 0xffcf55]);
      }
    }
  }
  const reeds = small ? 56 : 116;
  const rib = new THREE.BoxGeometry(.024, Math.PI / reeds, .152).translate(.988, 0, 0);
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

// A closed, flattened fabric section swept along a twisted spine. The convex
// crown and rolled selvedge are actual geometry, visible on the reverse too.
function ribbon(rows, sides, frame, folded = false) {
  const verts = [], uvs = [], indices = [];
  const v = new V();
  const spow = (x, p) => Math.sign(x) * Math.abs(x) ** p;
  for (let i = 0; i <= rows; i++) {
    const fraction = i / rows;
    const { center, across, up, width } = frame(fraction);
    for (let j = 0; j < sides; j++) {
      const t = TAU * j / sides;
      const a = spow(Math.cos(t), .53);
      const hem = .018 * spow(Math.sin(t), .62);
      const fold = folded ? .024 * Math.sin(4.5 * a + 8 * fraction) : 0;
      const lift = hem + .018 * (1 - a * a) + fold;
      v.copy(center).addScaledVector(across, a * width).addScaledVector(up, lift);
      verts.push(v.x, v.y, v.z);
      uvs.push(fraction, .5 + a / 2);
      if (i < rows) {
        const p = i * sides + j, q = i * sides + (j + 1) % sides;
        indices.push(p, q, p + sides, q, q + sides, p + sides);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

function band(small, lift) {
  return ribbon(small ? 56 : 112, small ? 12 : 24, t => {
    const a = t * TAU;
    const y = Math.cos(a), z = Math.sin(a);
    const center = new V(0, y, z).divideScalar((y ** 8 + z ** 8) ** .125);
    const up = new V(0, y ** 7, z ** 7).normalize();
    center.addScaledVector(up, lift).y += 1;
    return { center, across: new V(1, 0, 0), up, width: .169 };
  });
}

function bowLoop(small, sign) {
  // The free end rolls back towards the knot. The twist exposes the silk's
  // underside at the opening, with the cross-section pinched at both ends.
  const path = new THREE.CatmullRomCurve3([
    [.035, 2.155, -.05], [.34, 2.42, -.07], [.71, 2.64, -.04],
    [.95, 2.61, -.015], [1.065, 2.407, .012], [.958, 2.236, .05],
    [.609, 2.183, .101], [.31, 2.197, .11], [.04, 2.137, .09],
  ].map(([x, y, z]) => new V(sign * x, y + (sign < 0 ? .08 * x : 0), z - .092 * sign * x)));
  return ribbon(small ? 36 : 64, small ? 16 : 32, t => {
    const center = path.getPoint(t), tangent = path.getTangent(t);
    const across = new V(0, 0, 1).projectOnPlane(tangent).normalize();
    across.applyAxisAngle(tangent, sign * (.39 + .82 * Math.cos(t * TAU + .21)));
    const up = new V().crossVectors(tangent, across).normalize();
    return { center, across, up, width: .091 + .167 * Math.sin(t * Math.PI) ** .69 };
  }, true);
}

function crystal(small, purple = false) {
  return new THREE.MeshPhysicalMaterial({
    color: purple ? 0x9357ff : 0xf4f5ff, transparent: true, opacity: small ? (purple ? .54 : .17) : .93,
    roughness: purple ? .12 : .16, metalness: .02, ior: 1.46,
    transmission: small ? 0 : (purple ? .76 : .965), thickness: purple ? .32 : .17,
    attenuationColor: new THREE.Color(purple ? 0x9b72ff : 0xeddaff), attenuationDistance: 1.7,
    clearcoat: 1, clearcoatRoughness: .055, iridescence: small ? 0 : .17,
    iridescenceIOR: 1.38, iridescenceThicknessMinimum: 160, iridescenceThicknessMaximum: 410,
    depthWrite: false,
  });
}

function present(small, filled) {
  const group = new THREE.Group();
  const glass = crystal(small);
  mesh(group, 'crystal-shell', pillow(small ? 12 : 28), glass).position.y = 1;
  const satin = new THREE.MeshPhysicalMaterial({
    color: 0x7641e6, roughness: .336, sheen: .94,
    sheenColor: 0xddc9ff, sheenRoughness: .34,
    metalness: .13, clearcoat: .09, clearcoatRoughness: .24, side: THREE.DoubleSide,
  });
  mesh(group, 'ribbon', band(small, .023), satin);
  mesh(group, 'cross-ribbon', band(small, .063).rotateY(Math.PI / 2), satin);
  const bow = new THREE.Group();
  bow.name = 'bow';
  group.add(bow);
  for (const side of [-1, 1]) mesh(bow, 'loop', bowLoop(small, side), satin);
  const knot = pillow(small ? 6 : 12, 4).scale(.218, .189, .238);
  mesh(bow, 'knot', knot, satin).position.set(0, 2.223, .042);
  if (filled) {
    // Position faces just behind the crystal so the minting remains visible.
    const contents = [
      [-.46, .50, .52, .44, -.18, -.24, -.36], [.468, .52, .51, .43, -.22, -.38, .34],
      [-.437, 1.298, .48, .38, .37, .47, -.12], [.485, 1.352, .48, .44, -.48, -.21, -.27],
      [-.43, .37, -.32, .45, 1.12, .07, .4], [.4, .505, -.49, .4, -.62, 1.03, .26],
      [-.51, 1.15, -.44, .446, -.17, -1.2, -.42], [.474, 1.288, -.475, .43, -.18, 1.16, .3],
      [-.08, 1.735, -.158, .4, -1.04, -.2, -.72],
    ];
    for (const [x, y, z, radius, rx, ry, rz] of contents) {
      const coin = createCoin({ small: true });
      coin.position.set(x, y, z);
      coin.rotation.set(rx, ry, rz);
      coin.scale.setScalar(radius);
      group.add(coin);
    }
  }
  return group;
}

/** A two-unit gift box, centred on the floor. The bow is independently movable. */
export function createGift({ small = false, filled = true } = {}) {
  const group = instance('gift-' + small + '-' + filled, () => present(small, filled));
  group.userData.lid = group.getObjectByName('bow');
  return group;
}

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
  mesh(group, 'amethyst', shell, crystal(small, true));
  const ring = new THREE.CatmullRomCurve3(outline.getPoints(18).slice(0, -1)
    .map(p => new V(p.x, p.y, .178)), true);
  const frame = new THREE.MeshPhysicalMaterial({
    color: 0xc0acff, metalness: .71, roughness: .18, clearcoat: .87, iridescence: .64,
  });
  mesh(group, 'bezel', new THREE.TubeGeometry(ring, small ? 72 : 144, .031, 8, true), frame);
  const coin = createCoin({ small });
  coin.scale.setScalar(.637);
  coin.position.set(0, .116, .026);
  group.add(coin);
  for (const part of group.children) part.position.y += 1.18;
  return group;
}

export function createShield({ small = false } = {}) {
  const group = instance('shield-' + small, () => shield(small));
  group.userData.coin = group.getObjectByName('zec').parent;
  return group;
}
