import * as T from 'three';

const { sin, cos, PI, pow } = Math;
const tau = 2 * PI;
const cache = new Map();
const color = hex => new T.Color(hex);
const vec = (x, y, z) => new T.Vector3(x, y, z);

// The two levels of detail have separate prototypes, but share texture storage.
function pastry(name, small, build) {
  const key = name + small;
  if (!cache.has(key)) {
    const group = new T.Group();
    group.name = name;
    let seed = 814;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    build(group, small, rand);
    plate(group, small, rand);
    cache.set(key, group);
  }
  return cache.get(key).clone();
}

let grain;
function pores() {
  if (grain) return grain;
  const size = 256, data = new Uint8Array(size * size);
  for (let i = 0; i < data.length; i++) {
    const n = Math.abs(sin(122.33 * i + 24.7) * 19304.82) % 1;
    data[i] = 74 + n * 161;
  }
  grain = new T.DataTexture(data, size, size, T.RedFormat);
  grain.wrapS = grain.wrapT = T.RepeatWrapping;
  grain.magFilter = T.LinearFilter;
  grain.minFilter = T.LinearMipmapLinearFilter;
  grain.generateMipmaps = true;
  grain.needsUpdate = true;
  return grain;
}

function add(root, name, geometry, material) {
  const mesh = new T.Mesh(geometry, material);
  mesh.name = name;
  root.add(mesh);
  return mesh;
}

// Shared indexed surface for the rolled dough, berry crowns and folded leaves.
function surface(cols, rows, sample) {
  const positions = [], colors = [], indices = [], uv = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols, v = j / rows;
      const [p, c] = sample(u, v);
      positions.push(p.x, p.y, p.z);
      colors.push(c.r, c.g, c.b);
      uv.push(u, v);
      if (i && j) {
        const d = j * (cols + 1) + i, a = d - cols - 2;
        indices.push(a, a + 1, d, a, d, d - 1);
      }
    }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Tiny flakes, crumbs and raspberry drupelets are batched by material.
function scatter(group, name, geometry, material, points) {
  const batch = new T.InstancedMesh(geometry, material, points.length);
  const part = new T.Object3D();
  points.forEach(([p, scale, tint, tilt = 0], i) => {
    part.position.copy(p);
    part.scale.copy(scale);
    part.rotation.set(tilt, i * 2.4, tilt * .24);
    part.updateMatrix();
    batch.setMatrixAt(i, part.matrix);
    batch.setColorAt(i, color(tint));
  });
  batch.name = name;
  group.add(batch);
}

// An oval dessert plate. Baked occlusion follows the actual footprint of
// the wedge / rolled crescent, not an unrelated shadow floating below it.
function plate(group, small, rand) {
  const roll = group.name === 'croissant';
  const width = roll ? 1.54 : 1.38, depth = roll ? 1.23 : 1.13;
  const profile = [
    [0, -.105], [.51, -.105], [.54, -.14], [.59, -.14], [.63, -.094],
    [.86, -.052], [.96, -.012], [.995, .018], [1, .037], [.997, .054],
    [.985, .061], [.953, .055], [.91, .032], [.85, .005],
  ];
  const rings = small ? 12 : 27;
  for (let i = 0; i <= rings; i++) profile.push([.82 * (1 - i / rings), -.004]);
  const enamel = color(roll ? 0xf5f2ea : 0x363941);
  const rim = color(0xb7af9f);
  const dish = surface(small ? 56 : 104, profile.length - 1, (u, v) => {
    const row = Math.round(v * (profile.length - 1));
    const [r, y] = profile[row];
    const x = width * sin(u * tau) * r, z = depth * cos(u * tau) * r;
    const shade = (row === 10 ? rim : enamel).clone();
    const d = roll
      ? Math.abs(Math.hypot(x, z - .52) - .915) - .48 * Math.max(0, .7 - z)
      : Math.max(Math.abs(z) - .36 * (x + 1.1), x - 1.09 + .265 * z * z);
    if (row >= 11) {
      const contact = 1 - T.MathUtils.smoothstep(d, -.1, .31);
      shade.multiplyScalar(1 - .76 * contact);
    }
    return [vec(x, y, z), shade];
  });
  add(group, 'stoneware', dish, new T.MeshStandardMaterial({
    vertexColors: true, roughness: .46, bumpMap: pores(), bumpScale: .0013,
  }));
  const crumbs = [];
  for (let i = 0; i < (small ? 10 : 32); i++) {
    const a = (i % 3 - 1) * .93 + (rand() - .5) * .42;
    const r = (.55 + .29 * rand()) * (roll ? 1 : 1.1);
    const span = .011 + .023 * rand() ** 2;
    crumbs.push([vec(r * sin(a), span * .43, r * cos(a)), vec(span, .48 * span, span * .7),
      [0x894221, 0xdca254, 0xc4792e][i % 3], rand()]);
  }
  scatter(group, 'crumbs', new T.IcosahedronGeometry(1), new T.MeshStandardMaterial({ roughness: .77 }), crumbs);
}

function roll(group, small, rand) {
  const toasted = color(0x742706), butter = color(0xf08820), edge = color(0xffcf7d);
  // Warping the angular cross-section pulls the ends of each layer forward.
  // Adjacent turns have a dark, compressed seam and a bright overhanging lip.
  const cuts = [-1, -.82, -.61, -.39, -.14, .14, .39, .61, .82, 1];
  function dough(u, v) {
    const a = tau * (u - .5), index = Math.min(8, Math.floor(v * 9));
    const t = v * 9 - index;
    const k = cuts[index] * (1 - t) + cuts[index + 1] * t;
    const s = k - .086 * sin(PI * k) * sin(a + .27) + .022 * cos(a * 2 + k * 5) * (1 - k * k);
    const angle = s * 1.83;
    const size = pow(Math.max(0, 1 - s * s), .75);
    const bump = pow(Math.max(0, sin(PI * t)), .43);
    const local = index < 4 ? t : 1 - t;
    const strands = cos(tau * (5 * local + .12 * sin(a * 5 + k) + .05 * sin(a * 11)));
    const crest = bump * (.93 + .07 * sin(a * 3 + index));
    const ripple = .018 * sin(a * 7 + k * 15) + .009 * sin(a * 13 - k * 42) + .014 * strands + .0034 * sin(74 * a + 181 * k);
    const r = size * (.422 + .153 * crest + ripple);
    const radial = sin(a) * r;
    const x = 1.015 * sin(angle) - radial * sin(angle);
    const z = .55 - .885 * cos(angle) + radial * cos(angle);
    const y = Math.max(.006, .047 + .39 * size + cos(a) * r * .897);
    const bake = .18 + .46 * (1 - cos(a)) + .1 * sin(7 * a + 21 * k) + .06 * strands;
    const tint = toasted.clone().lerp(butter, T.MathUtils.clamp(bake, 0, 1));
    tint.lerp(edge, .78 * Math.exp(-Math.abs(local - .095) * 23) + .1 * Math.max(0, strands));
    tint.multiplyScalar((.32 + .75 * crest) * (.94 + .06 * sin(43 * k + 13 * a)));
    return [vec(x, y, z), tint];
  }
  const geo = surface(small ? 24 : 84, 9 * (small ? 12 : 42), dough);
  add(group, 'butter-layers', geo, new T.MeshPhysicalMaterial({
    vertexColors: true, roughness: .54, clearcoat: .12, clearcoatRoughness: .36,
    bumpMap: pores(), bumpScale: .01,
  }));
  const flakes = [];
  for (let i = 0; i < (small ? 42 : 155); i++) {
    const u = .32 + rand() * .42;
    const [p] = dough(u, .08 + rand() * .84);
    const length = .006 + rand() ** 2 * .037;
    flakes.push([p, vec(length, .0045, length * .52), i % 4 ? 0xffb247 : 0xffdf86, (u - .5) * tau]);
  }
  scatter(group, 'flakes', new T.IcosahedronGeometry(1), new T.MeshStandardMaterial({ roughness: .56 }), flakes);
  group.rotation.y = -.245;
}

function cheesecake(group, small, rand) {
  const wedge = new T.Shape();
  wedge.moveTo(-1.072, -.025);
  wedge.lineTo(.889, -.746);
  wedge.quadraticCurveTo(.93, -.76, .95, -.704);
  wedge.bezierCurveTo(1.134, -.205, 1.134, .205, .95, .704);
  wedge.quadraticCurveTo(.93, .76, .889, .746);
  wedge.lineTo(-1.072, .025);
  wedge.quadraticCurveTo(-1.13, 0, -1.072, -.025);
  function layer(name, bottom, height, bevel, props) {
    const geo = new T.ExtrudeGeometry(wedge, {
      bevelSegments: small ? 2 : 4, bevelSize: bevel, bevelThickness: bevel,
      depth: height - 2 * bevel, curveSegments: small ? 5 : 12,
    }).rotateX(-PI / 2).translate(0, bottom + bevel, 0);
    return add(group, name, geo, new T.MeshStandardMaterial(props));
  }
  layer('biscuit', 0, .184, .025, {color: 0xad581c, roughness: .91, bumpMap: pores(), bumpScale: .032});
  const cream = layer('mascarpone', .169, .632, .032, {
    vertexColors: true, roughness: .61, bumpMap: pores(), bumpScale: .007,
  });
  const pos = cream.geometry.attributes.position, tints = [];
  for (let i = 0; i < pos.count; i++) {
    const amount = T.MathUtils.clamp((pos.getY(i) - .17) / .51, 0, 1);
    const tint = color(0xe9b672).lerp(color(0xffebcd), amount);
    tints.push(tint.r, tint.g, tint.b);
  }
  cream.geometry.setAttribute('color', new T.Float32BufferAttribute(tints, 3));
  layer('cream', .786, .066, .024, {color: 0xfff6e3, roughness: .44});
  const crumbs = [];
  for (let i = 0; i < (small ? 140 : 610); i++) {
    let x = rand() * 1.98 - 1.065;
    const r = .009 + rand() * .029;
    let z = ((x + 1.076) * .368 + .041) * (i % 5 ? 1 : -1);
    if (i % 4 === 1) {
      z = rand() * 1.4 - .7;
      x = 1.106 - .267 * z * z;
    }
    const p = vec(x, r * 1.2 + rand() * (.178 - 2.4 * r), z);
    crumbs.push([p, vec(r, .8 * r, r), [0xc57235, 0x7e3818, 0xefaa56, 0xe68d3d][i % 4], i]);
  }
  scatter(group, 'toasted-crumbs', new T.IcosahedronGeometry(1), new T.MeshStandardMaterial({roughness: .78}), crumbs);

  // Salted caramel travels across the top and clings to the cut face.
  const caramel = new T.MeshPhysicalMaterial({color: 0xd0640c, roughness: .22, clearcoat: .64});
  const syrup = new T.Group();
  syrup.name = 'caramel';
  group.add(syrup);
  for (const [x, h, width] of [[-.52, .09, .023], [-.205, .32, .043], [.103, .13, .032]]) {
    const z = .369 * (x + 1.077) + .046;
    const path = new T.CatmullRomCurve3([
      vec(x + .16, .802, -z - .05), vec(x + .2, .851, -z), vec(x + .18, .856, -.45 * z), vec(x + .05, .853, .48 * z),
      vec(x + .012, .85, z - .04), vec(x, .822, z), vec(x, .81 - h * .37, z), vec(x, .808 - h, z),
    ]);
    add(syrup, 'drizzle', new T.TubeGeometry(path, small ? 16 : 30, width, small ? 6 : 10), caramel);
    const drop = add(syrup, 'drop', new T.SphereGeometry(width, small ? 8 : 16, small ? 6 : 10), caramel);
    drop.position.copy(path.getPoint(1));
    drop.scale.set(1.29, 1.56, 1.15);
  }

  const fruit = new T.Group();
  fruit.name = 'berries';
  group.add(fruit);
  const blue = color(0x24345c);
  const berry = surface(small ? 14 : 24, small ? 12 : 20, (u, v) => {
    const a = u * tau, r = sin(v * PI);
    const crown = Math.exp(-((v - .89) ** 2) * 500);
    const height = -.9 * cos(PI * v) - .19 * v ** 12 + crown * (.11 + .066 * cos(5 * a));
    const tone = blue.clone().lerp(color(0x8593b9), v ** 2 * .66);
    tone.multiplyScalar(v > .91 ? .095 : 1);
    return [vec(r * cos(a), height, -r * sin(a)), tone];
  });
  const skin = new T.MeshStandardMaterial({vertexColors: true, roughness: .44});
  for (const [x, y, z, r] of [[.19,.986,.23,.17], [.83,1.023,.263,.202], [.37,1.04,-.255,.218], [.74,1.02,-.34,.195]]) {
    const m = add(fruit, 'blueberry', berry, skin);
    m.position.set(x, y, z);
    m.rotation.set(.54, .25, x - .65);
    m.scale.setScalar(r);
  }
  const ruby = [];
  for (const [cx, cy, cz, radius] of [[.517,1.091,.047,.252], [.05,1.012,-.06,.174]]) {
    const center = add(fruit, 'raspberry', new T.SphereGeometry(radius * .8, 12, 9),
      new T.MeshStandardMaterial({color: 0x9d0a21, roughness: .6}));
    center.position.set(cx, cy, cz);
    for (let row = 0; row < 6; row++) {
      const y = row * .307 - .72;
      const ring = Math.sqrt(1 - y * y) * .83 * (1 - .12 * y);
      const count = Math.round(ring * 15);
      for (let i = 0; i < count; i++) {
        const a = tau * i / count + row * .41;
        const p = vec(cx + radius * ring * cos(a), cy + radius * y, cz + radius * ring * sin(a));
        const r = radius * (.19 + rand() * .052);
        ruby.push([p, vec(r, 1.07 * r, r), [0xd61d32, 0x8d0e16, 0xb11222][i % 3]]);
      }
    }
  }
  scatter(fruit, 'drupelets', new T.SphereGeometry(1, small ? 6 : 10, small ? 4 : 7),
    new T.MeshPhysicalMaterial({roughness: .43, sheen: .22, sheenColor: 0xffabb7}), ruby);

  const mint = surface(8, small ? 10 : 24, (u, v) => {
    const side = 2 * u - 1, width = pow(sin(v * PI), .78);
    const p = vec(.47 * v, (.073 * sin(PI * v) + .026 * Math.abs(side)) * width, side * .124 * width * (1 + .065 * cos(24 * PI * v)));
    return [p, color(0x256518).lerp(color(0xabdc54), .18 + .42 * (side === 0) + .12 * sin(v * 33 - Math.abs(side) * 5))];
  });
  const green = new T.MeshStandardMaterial({vertexColors: true, side: T.DoubleSide, roughness: .43});
  for (const [a, tilt] of [[.56,.63], [-.56,.28], [2.31,.52]]) {
    const leaf = add(fruit, 'mint', mint, green);
    leaf.position.set(.53, 1.27, -.093);
    leaf.rotation.set(.13, a, tilt, 'YXZ');
  }
  group.rotation.y = -.15;
}

export function createCroissant({ small = false } = {}) {
  return pastry('croissant', small, roll);
}
export function createCheesecake({ small = false } = {}) {
  return pastry('cheesecake', small, cheesecake);
}
