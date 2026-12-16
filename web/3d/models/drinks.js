import * as THREE from 'three';
import { clay, crema, grain, layers, random, sleeve } from './drink-maps.js';

const tau = 2 * Math.PI;
const { sin, cos, pow } = Math;
const clamp = THREE.MathUtils.clamp;
const mix = THREE.MathUtils.lerp;
const prototypes = new Map(), materials = new Map();
const V = THREE.Vector3;

function finish(key, color, roughness, properties) {
  if (!materials.has(key)) {
    materials.set(key, new THREE.MeshPhysicalMaterial({ color, roughness, ...properties }));
  }
  return materials.get(key);
}
function glaze(color, shaded = false) {
  return finish('glaze-' + color + shaded, color, .28, {
    clearcoat: .4, clearcoatRoughness: .19, vertexColors: shaded,
    map: clay(), bumpMap: grain(), bumpScale: .0013,
  });
}
const gold = () => finish('gold', 0xc8bcac, .23, { metalness: .88, clearcoat: .09 });
const bisque = () => finish('foot', 0xae7651, .79, { bumpMap: grain(), bumpScale: .006 });
const porcelain = () => glaze(0xfff6e7);

function add(parent, geometry, material, name = '') {
  const object = geometry ? new THREE.Mesh(geometry, material) : new THREE.Group();
  object.name = name;
  parent.add(object);
  return object;
}
function ring(parent, r, y, tube, mat = gold(), n = 88) {
  const edge = add(parent, new THREE.TorusGeometry(r, tube, 8, n), mat);
  edge.rotation.x = Math.PI / 2;
  edge.position.y = y;
  return edge;
}

// Profiles run up the outside and down the inside; the lip and foot have
// their own sections so the glints move continuously across both edges.
function lathe(parent, profile, mat, n, name, sculpt) {
  const geo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), n, -Math.PI);
  if (sculpt || mat.vertexColors) {
    const p = geo.attributes.position;
    const colors = [];
    for (let i = 0; i < p.count; i++) {
      const row = i % profile.length;
      const [r, y, shade = 1] = profile[row];
      // The stamped band lives on a tall uninterrupted wall, not the
      // tightly spaced fillet rings. Keep the bean mark true to its UVs.
      if (name === 'sleeve') geo.attributes.uv.setY(i, (y - profile[0][1]) / (profile[profile.length - 1][1] - profile[0][1]));
      if (sculpt) {
        const a = Math.floor(i / profile.length) * tau / n - Math.PI;
        const d = r + sculpt(a, row, y);
        p.setXYZ(i, d * sin(a), y, d * cos(a));
      }
      if (mat.vertexColors) colors.push(shade, shade, shade);
    }
    if (sculpt) geo.computeVertexNormals();
    if (mat.vertexColors) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  return add(parent, geo, mat, name);
}

function surface(columns, rows, sample) {
  const points = [], uvs = [], indices = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
    const u = i / columns, v = j / rows;
    const p = sample(u * tau, v);
    points.push(p.x, p.y, p.z);
    uvs.push(u, v);
    if (j < rows && i < columns) {
      const a = j * (columns + 1) + i, b = a + columns + 1;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // UVs must wrap but normals should be continuous at the seam.
  const normal = geo.attributes.normal, a = new V(), b = new V();
  for (let j = 0; j <= rows; j++) {
    const i = j * (columns + 1);
    a.fromBufferAttribute(normal, i).add(b.fromBufferAttribute(normal, i + columns)).normalize();
    normal.setXYZ(i, a.x, a.y, a.z);
    normal.setXYZ(i + columns, a.x, a.y, a.z);
  }
  return geo;
}

// A hollow elliptical bowl with a rolled, continuous edge and a spreading
// handle. The local tip is at y=0 and the end of the handle at y=1.
export function createSpoon() {
  if (!prototypes.has('spoon')) {
    const spoon = new THREE.Group();
    const bowl = surface(44, 24, (a, t) => {
      const d = Math.sin(Math.PI * t);
      const y = cos(a) * d;
      return new V(.096 * sin(a) * d * (1 - .17 * y), .148 + .148 * y,
        .053 * d ** 2 + .007 * cos(Math.PI * t));
    });
    // Positive angular direction on this bowl goes clockwise as viewed
    // from the concave side.
    add(spoon, bowl, gold(), 'bowl');
    const handle = surface(14, 42, (a, t) => {
      const w = .017 + .024 * Math.exp(-(((t - .91) / .17) ** 2)) + .011 * (1 - t) ** 7;
      const tip = Math.sqrt(1 - clamp((t - .95) / .05, 0, 1) ** 2);
      return new V(sin(a) * w * tip, .276 + t * .724,
        .044 + .017 * sin(t * Math.PI) + t * .029 + .0105 * cos(a) * tip);
    });
    add(spoon, handle, gold(), 'handle');
    prototypes.set('spoon', spoon);
  }
  return prototypes.get('spoon').clone();
}

// Start with a rim, shape the cap with a broad crown, then curl it up against
// the wall. Planar UVs keep the milk pattern undistorted at the centre.
function foamCap(root, kind, radius, small) {
  const foam = add(root, null, null, 'foam');
  const dark = ['americano', 'espresso', 'cocoa'].includes(kind);
  const rise = dark ? .011 : kind === 'latte' ? .087 : .054;
  const geo = surface(small ? 56 : 96, small ? 12 : 24, (a, t) => {
    const d = 1 - t, r = radius * d;
    const y = rise * (1 - d * d) + .019 * d ** 19;
    return new V(sin(a) * r, y + .003 * sin(a * 5 + d * 9) * d, cos(a) * r);
  });
  const { position: p, uv } = geo.attributes;
  for (let i = 0; i < p.count; i++) uv.setXY(i, .5 + .5 * p.getX(i) / radius, .5 - .5 * p.getZ(i) / radius);
  const mat = finish('foam-' + kind, 0xffffff, dark ? .43 : .75, {
    map: crema(kind), bumpMap: grain(), bumpScale: dark ? .0015 : .0035,
    clearcoat: dark ? .13 : .03, clearcoatRoughness: .36,
  });
  add(foam, geo, mat, 'meniscus');
  if (!small) {
    const rand = random();
    const count = dark ? 86 : 54;
    const bubbles = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 5),
      finish('air', 0xfff1ce, .19, { transparent: true, opacity: .48, depthWrite: false }), count);
    for (let i = 0; i < count; i++) {
      const a = i * 2.4 + .11 * rand(), d = .92 + rand() * .064;
      const r = (.004 + .012 * rand() ** 4) * radius;
      const y = rise * (1 - d * d) + .019 * d ** 19;
      bubbles.setMatrixAt(i, new THREE.Matrix4().makeScale(r, r * .66, r)
        .setPosition(radius * d * sin(a), y, radius * d * cos(a)));
    }
    foam.add(bubbles);
  }
  return foam;
}

// Each section is perpendicular to the handle centreline and slightly
// flattened where a thumb would rest. The roots flare into the cup.
function handle(group, r, h, base, mat, small, wide) {
  const reach = wide ? .56 : .49;
  const points = [
    [r - .049, .8], [r + .124, .866], [r + reach * .78, .844],
    [r + reach, .692], [r + reach * .94, .515], [r + .254, .32],
    [r - (wide ? .193 : .058), .263],
  ].map(([x, y]) => new V(x, base + y * h, 0));
  const curve = new THREE.CatmullRomCurve3(points);
  const geo = surface(small ? 10 : 20, small ? 27 : 50, (a, t) => {
    const p = curve.getPoint(t), tangent = curve.getTangent(t);
    const d = .09 + .041 * pow(Math.abs(t * 2 - 1), 5);
    return p.add(new V(sin(a) * tangent.y * d, -sin(a) * tangent.x * d, cos(a) * d * 1.21));
  });
  add(group, geo, mat, 'handle').rotation.y = -.18;
}

function saucer(group, r, foot, color, small, spoon) {
  const n = small ? 64 : 108;
  const profile = [
    [0, .033], [.4, .033], [.43, .006], [.46, 0], [.51, 0], [.54, .037],
    [r * .73, .085], [r * .9, .153], [r - .04, .214], [r, .238],
    [r, .257], [r - .021, .27], [r - .043, .269], [r * .89, .22],
    [r * .74, .16, .88], [foot + .3, .14, .67], [foot + .15, .128, .44], [foot + .073, .127, .25],
    [foot + .05, .11, .21], [foot, .105, .15], [0, .105, .13],
  ];
  lathe(group, profile, glaze(color, true), n, 'saucer');
  ring(group, r - .018, .263, .009, gold(), n);
  if (spoon) {
    const tool = createSpoon();
    tool.name = 'teaspoon';
    tool.rotation.set(-Math.PI / 2 + .103, 0, -1.48, 'YXZ');
    tool.position.set(-r * .59, .198, r * .68);
    tool.scale.setScalar(r * 1.16);
    group.add(tool);
  }
}

const cups = {
  // radius, height, foot radius, glazed shell, saucer diameter / 2
  espresso:   { r: .694, h: 1.034, foot: .397, color: 0x24262d, plate: 1.201, level: .831 },
  americano:  { r: .782, h: 1.458, foot: .552, color: 0xa88c77, plate: 0, level: .893 },
  cappuccino: { r: 1.012, h: 1.139, foot: .522, color: 0x3c4651, plate: 1.469, level: .955 },
  flatwhite:  { r: .936, h: .985, foot: .498, color: 0xf6f2ec, plate: 1.339, level: .952 },
  cocoa:      { r: .857, h: 1.43, foot: .624, color: 0x80483b, plate: 0, level: .937 },
};
function ceramic(group, kind, small) {
  const { r, h, foot, color, plate, level } = cups[kind];
  const wide = kind === 'cappuccino' || kind === 'flatwhite';
  const base = plate ? .105 : 0;
  const flutes = kind === 'cappuccino' || kind === 'americano' || kind === 'cocoa';
  const n = flutes ? (small ? 96 : 240) : (small ? 52 : 104);
  if (plate) saucer(group, plate, foot, kind === 'flatwhite' ? 0x343941 : 0xf9f6f1, small, wide);
  const body = add(group, null, null, 'cup');
  body.position.y = base;
  const contour = wide
    ? [[.61, .08], [.716, .143], [.819, .237], [.909, .38], [.967, .56], [.993, .73], [1, .88]]
    : [[.834, .076], [.88, .113], [.91, .176], [.94, .29], [.963, .46], [.984, .672], [1, .888]];
  if (kind === 'cocoa') contour.forEach(p => p[0] += .166 * sin(Math.PI * p[1]));
  if (kind === 'espresso') contour.forEach(p => p[0] -= .135 * sin(Math.PI * p[1]));
  const profile = [
    [0, .02], [foot - .067, .009, .5], [foot - .047, 0, .56], [foot, .004, .59],
    [foot + .014, .028, .68], [foot + .013, .067, .78],
    ...contour.map(([d, v]) => [d * r, v * h, .72 + .28 * Math.min(1, 3 * v)]),
    [r, h - .056], [r - .005, h - .021], [r - .014, h - .009], [r - .029, h],
  ];
  const shell = lathe(body, profile, glaze(color, true), n, 'glaze', flutes ? (a, i, y) =>
    i >= 6 && i <= 12 ? (kind === 'americano' ? .016 : .011) * (1 + cos(a * (kind === 'cocoa' ? 16 : 30))) * sin(Math.PI * y / (.89 * h)) : 0 : null);
  if (kind === 'espresso' && typeof document !== 'undefined') {
    shell.material = finish('espresso-stamped', 0xffffff, .39, {
      vertexColors: true, map: clay(true), clearcoat: .18, clearcoatRoughness: .29,
    });
  }
  const inside = [
    [r - .029, h], [r - .052, h - .003], [r - .071, h - .023], [r - .08, h - .055],
    ...contour.slice().reverse().map(([d, v]) => [r * d - .08, .079 + v * (h - .11), .8 * v + .2]),
    [foot * .8, .118, .35], [0, .118, .35],
  ];
  lathe(body, inside, glaze(0xfff7e4, true), n, 'porcelain');
  ring(body, r - .029, h - .007, .011, gold(), n);
  ring(body, foot + .005, .035, .025, bisque(), n);
  handle(body, r, h, 0, glaze(color), small, wide);
  // Follow the inner wall as the barista pours the drink.
  const section = inside.slice().reverse();
  const radius = r - .077;
  const foam = foamCap(group, kind, radius, small);
  if (kind === 'cocoa') whippedCream(foam, small);
  return { height: base + h, radius, floor: base + .118, top: base + h * level,
    wall: section.map(([d, y]) => [d, base + y]) };
}

function glass(group, matcha, small) {
  const h = matcha ? 1.79 : 2.268, foot = matcha ? .751 : .596, rim = matcha ? .849 : .829;
  const n = small ? 96 : 216;
  const floor = .153, top = h - .112;
  const profile = [
    [0, .049], [foot - .167, .046], [foot - .112, .039], [foot - .084, .006], [foot - .062, 0],
    [foot - .031, .008], [foot - .011, .024], [foot, .064], [foot + .006, .112],
    [foot + .01, floor], [mix(foot + .01, rim, .71), mix(floor, h, .71)], [rim, h - .029],
    [rim - .004, h - .011], [rim - .016, h], [rim - .034, h], [rim - .047, h - .009],
    [rim - .052, h - .027], [foot - .042, floor + .076], [foot - .058, floor + .03],
    [foot - .088, floor + .009], [foot - .132, floor], [0, floor],
  ];
  // Thin, polished rim. Use Fresnel specular without refracting the
  // entire shared UI framebuffer for each drink in a menu.
  const crystal = finish('crystal-' + small, 0xf1ebe1, .14, {
    transparent: true, opacity: .075, depthWrite: false,
    ior: 1.47, specularIntensity: 1, clearcoat: .56, clearcoatRoughness: .15,
    side: THREE.DoubleSide, envMapIntensity: 1.2,
  });
  const fluting = (a, i) => i >= 7 && i <= 10 ? (.5 + .5 * cos(24 * a)) * (i === 10 ? .008 : .018) : 0;
  lathe(group, profile, crystal, n, 'glass', matcha ? fluting : ((a, i) => i >= 7 && i <= 10 ? .0038 * (1 + cos(a * 36)) : 0));
  const highlight = finish('cut glass', 0xe3dccf, .165, {
    metalness: .45, transparent: true, opacity: .79, depthWrite: false, clearcoat: .58,
  });
  ring(group, rim - .026, h - .019, .021, highlight, n);
  ring(group, foot - .04, .027, .022, highlight, n);
  ring(group, foot - .034, floor - .022, .012, highlight, n);
  // Long studio reflections anchor the milk inside the glass, especially
  // on low-power WebViews without a transmission pass. The bands taper
  // with the wall and fade toward the thick base and the polished lip.
  const strip = surface(n, 18, (a, t) => {
    const r = mix(foot + .014, rim + .002, t) + (matcha ? .015 : 0);
    return new V(r * sin(a), mix(floor, h - .045, t), r * cos(a));
  });
  const { uv } = strip.attributes;
  const colors = [];
  for (let i = 0; i < uv.count; i++) {
    const a = uv.getX(i) * tau, t = uv.getY(i);
    const falloff = sin(t * Math.PI) ** .56;
    const softbox = (center, span) => Math.exp(-(((a - center) / span) ** 4));
    const shine = softbox(5.24, .17) * .21 + softbox(5.5, .036) * .28
      + softbox(1.02, .051) * .25 + softbox(1.22, .093) * .11;
    colors.push(1, .97, .91, shine * falloff);
  }
  strip.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  add(group, strip, new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, vertexColors: true, toneMapped: false,
  }), 'window-glint');
  const radius = mix(foot - .043, rim - .053, (top - floor) / (h - floor));
  const bottom = foot - .041;
  const drink = surface(n, 14, (a, t) => {
    const r = mix(bottom, radius, t) - pow(1 - t, 38) * .038;
    return new V(r * sin(a), floor + (top - floor) * t, r * cos(a));
  });
  // Morph, rather than scale, to keep the lower liquid touching the tapered
  // walls throughout the pour. Each instance gets its own influence.
  const p = drink.attributes.position, empty = p.clone();
  for (let i = 0; i < p.count; i++) {
    const a = (i % (n + 1)) / n * tau;
    empty.setXYZ(i, bottom * sin(a), floor, bottom * cos(a));
  }
  drink.morphAttributes.position = [empty];
  const liquidMat = finish('milk-' + matcha, 0xffffff, .4, {
    map: layers(matcha), clearcoat: .15, clearcoatRoughness: .22,
  });
  add(group, drink, liquidMat, 'liquid');
  const foam = foamCap(group, matcha ? 'matcha' : 'latte', radius + .002, small);
  if (!matcha) {
    // A small central twist marks where the foam was poured.
    const cream = finish('froth', 0xffeed0, .67, { bumpMap: grain(), bumpScale: .003 });
    const peak = surface(32, 15, (a, t) => {
      const r = .4 * (1 - t) ** 1.86;
      return new V(sin(a) * r + .076 * t ** 2, .065 + .117 * t, cos(a) * r - .07 * t);
    });
    add(foam, peak, cream);
  }
  return { height: h, floor, top, radius, wall: [[bottom, floor], [radius, top]] };
}

function takeaway(group, small) {
  const n = small ? 56 : 104, h = 2.013, radius = .786;
  const paper = finish('paper', 0xfff7ed, .53, { bumpMap: grain(), bumpScale: .001 });
  lathe(group, [[0, .062], [.53, .062], [.53, .008], [.56, 0], [.578, .012],
    [.591, .042], [.823, h - .081], [.834, h - .028], [.82, h], [.794, h],
    [.786, h - .02], [.56, .082], [0, .082]], paper, n, 'paper-cup');
  ring(group, .816, h - .028, .039, porcelain(), n);
  const kraft = finish('sleeve', 0xffffff, .605, { map: sleeve(), bumpMap: grain(), bumpScale: .006 });
  lathe(group, [[.657,.49],[.665,.506],[.667,.524],[.774,1.374],[.782,1.398],[.775,1.408]], kraft, small ? 80 : 240, 'sleeve', (a, i) => i > 0 && i < 5 ? .0035 * (1 + cos(a * 80)) : 0);
  ring(group, .662, .491, .01, gold(), n);
  ring(group, .781, 1.41, .01, gold(), n);
  const lid = add(group, null, null, 'lid');
  const plastic = finish('lid', 0x22262b, .32, { clearcoat: .17, clearcoatRoughness: .32 });
  lathe(lid, [[.81, -.134], [.852, -.134], [.872, -.122], [.875, -.025],
    [.86, -.011], [.828, .012], [.796, .014], [.769, .046], [.743, .135], [.727, .161],
    [.706, .171], [.521, .17], [.5, .158], [.473, .119], [.468, .103], [.445, .094], [0, .094]],
  plastic, n, 'snap-fit');
  ring(lid, .757, .09, .009, plastic, n);
  ring(lid, .871, -.108, .009, plastic, n);
  const slot = add(lid, new THREE.SphereGeometry(1, 24, 12), finish('slot', 0x090605, .44), 'opening');
  slot.scale.set(.137, .009, .048);
  slot.position.set(0, .17, .609);
  const opening = ring(lid, .109, .169, .012, plastic, 36);
  opening.scale.set(1.32, .51, 1);
  opening.position.z = .609;
  const pinhole = add(lid, new THREE.SphereGeometry(.019, 12, 8), slot.material);
  pinhole.position.set(0, .16, -.63);
  foamCap(group, 'raf', radius, small);
  return { height: h, floor: .082, top: h - .109, radius, wall: [[.56, .082], [radius, h - .109]] };
}

// Pipe a star-shaped section along a narrowing spiral. The centreline curves
// up at the very end where the pastry bag lifts away from the cream.
function whippedCream(foam, small) {
  const cream = finish('chantilly', 0xffefd9, .57, { sheen: .21, sheenColor: 0xffd9af });
  const path = t => {
    const a = tau * (t * 2.59 + .59), r = .438 * (1 - t) ** 1.03;
    return new V(r * cos(a) + .094 * t ** 16, .078 + .605 * t + .123 * t ** 12, -r * sin(a));
  };
  const pipe = surface(small ? 18 : 48, small ? 76 : 166, (a, t) => {
    const p = path(t), d = path(Math.min(1, t + .001)).sub(path(Math.max(0, t - .001))).normalize();
    const x = new V(0, 1, 0).cross(d).normalize(), y = d.clone().cross(x).normalize();
    const radius = .245 * (1 - t ** 2.3) ** .65 * (1 + .172 * sin(a * 8 + t * 14));
    return p.addScaledVector(x, radius * cos(a)).addScaledVector(y, radius * sin(a));
  });
  add(foam, pipe, cream, 'chantilly');
  // Short cylinders with round pelleted edges instead of hard cubes.
  const puffs = [
    [-.46, .165, .316, .72, -.41, 0xe1b88b], [.424, .214, .35, -.41, -.37, 0xfffcf4],
    [.416, .248, -.267, .32, .74, 0xe1b88b], [-.233, .366, -.25, -.44, .14, 0xfffbf7],
  ];
  for (const [x, y, z, rx, rz, color] of puffs) {
    const m = finish('puff-' + color, color, .77, { bumpMap: grain(), bumpScale: .004 });
    const puff = lathe(foam, [[0, -.137], [.102, -.137], [.129, -.127], [.146, -.104], [.149, .105],
      [.139, .128], [.117, .138], [0, .14]], m, small ? 16 : 32, 'marshmallow');
    puff.position.set(x, y, z);
    puff.rotation.set(rx, .2, rz);
  }
  const rand = random(1989), count = small ? 40 : 115;
  const flakes = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1),
    finish('chocolate', 0x5b200c, .48), count);
  const obj = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const t = rand() * .95, a = tau * (t * 2.59 + .59), angle = .24 + 1.56 * rand();
    const d = .247 * (1 - t ** 2.3) ** .65;
    obj.position.copy(path(t)).addScaledVector(new V(cos(a) * cos(angle), sin(angle), -sin(a) * cos(angle)), d);
    obj.scale.set(.034 * rand() + .008, .009, .018);
    obj.rotation.set(rand(), rand() * 4, rand());
    obj.updateMatrix();
    flakes.setMatrixAt(i, obj.matrix);
  }
  foam.add(flakes);
}

// Steam is a translucent ribbon of moving vapour, not part of the product
// bounds. The shader runs only for the large version of a drink.
const steamPlane = new THREE.PlaneGeometry(1.2, 1.24);
function addSteam(root, top) {
  const steam = add(root, steamPlane, new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 st;
      void main() {
        st = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 st;
      uniform float time;
      void main() {
        float y = st.y, x = st.x, a = 0.;
        for (int i = 0; i < 3; ++i) {
          float k = float(i), t = time * .95 + k * 2.36;
          float axis = .29 + k * .2 + sin(y * 7. - t) * (.035 + y * .048)
                          + .013 * cos(y * 17. - t * 1.5);
          float d = (x - axis) / (.024 + y * .074);
          a += exp(-d * d) * (.55 + .35 * sin(y * 6. - 1.4 * t));
        }
        gl_FragColor = vec4(1., .986, .958, .28 * a * sin(y * 3.14159265) * (1. - y));
      }`,
  }), 'steam');
  steam.position.y = top + .609;
  return steam;
}

function createDrink(kind, { small = false } = {}) {
  const key = kind + (small ? '-tile' : '-hero');
  if (!prototypes.has(key)) {
    const root = new THREE.Group();
    root.name = kind;
    if (cups[kind]) root.userData = ceramic(root, kind, small);
    else if (kind === 'raf') root.userData = takeaway(root, small);
    else root.userData = glass(root, kind === 'matcha', small);
    prototypes.set(key, root);
  }
  const root = prototypes.get(key).clone();
  const { height, radius, top, floor, wall } = root.userData;
  const foam = root.getObjectByName('foam');
  const lid = root.getObjectByName('lid'), liquid = root.getObjectByName('liquid');
  const steam = small || kind === 'matcha' ? null : addSteam(root, height);
  Object.assign(root.userData, {
    foam, lid, steam,
    setFill(amount) {
      const f = clamp(amount, 0, 1), y = mix(floor, top, f);
      root.userData.surfaceY = foam.position.y = y;
      foam.visible = f > .002;
      if (steam) steam.visible = f > .85;
      if (liquid) {
        liquid.visible = foam.visible;
        liquid.morphTargetInfluences[0] = 1 - f;
      }
      const index = wall.findIndex(([, level]) => level > y);
      const i = index < 0 ? wall.length - 1 : Math.max(1, index);
      const [r0, y0] = wall[i - 1], [r1, y1] = wall[i];
      const scale = mix(r0, r1, clamp((y - y0) / Math.max(.0001, y1 - y0), 0, 1)) / radius;
      foam.scale.set(scale, kind === 'cocoa' ? clamp((f - .68) / .32, .003, 1) : 1, scale);
    },
    update(time) {
      if (steam) steam.material.uniforms.time.value = time;
    },
  });
  root.userData.setFill(1);
  if (lid) lid.position.y = height;
  if (steam && lid) steam.position.z = .59;
  return root;
}

export const createEspresso = options => createDrink('espresso', options);
export const createAmericano = options => createDrink('americano', options);
export const createCappuccino = options => createDrink('cappuccino', options);
export const createFlatWhite = options => createDrink('flatwhite', options);
export const createLatte = options => createDrink('latte', options);
export const createRaf = options => createDrink('raf', options);
export const createMatcha = options => createDrink('matcha', options);
export const createCocoa = options => createDrink('cocoa', options);
