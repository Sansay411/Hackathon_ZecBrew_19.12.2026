import * as THREE from 'three';

// Generated once per recipe. Small and large models share the same maps.
const maps = new Map();
const tau = Math.PI * 2;
export function random(seed = 741) {
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
}

function canvas(key, w, h, draw, color = true) {
  if (maps.has(key)) return maps.get(key);
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h, random());
  const map = new THREE.CanvasTexture(c);
  if (color) map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  maps.set(key, map);
  return map;
}

// Periodic gradient noise keeps the seam at the back of a glass invisible.
const rng = random(58701);
const field = Float32Array.from({ length: 4096 }, () => rng() * 2 - 1);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = t => t < 0 ? 0 : t > 1 ? 1 : t * t * (3 - 2 * t);
function noise(x, y, wrap = 64) {
  const i = Math.floor(x), j = Math.floor(y);
  const u = smooth(x - i), v = smooth(y - j);
  const a = (i + wrap) % wrap, b = (a + 1) % wrap;
  const y0 = (j & 63) * 64, y1 = ((j + 1) & 63) * 64;
  return mix(mix(field[y0 + a], field[y0 + b], u), mix(field[y1 + a], field[y1 + b], u), v);
}

export function grain() {
  return canvas('grain', 256, 256, (ctx, w, h, rand) => {
    const image = ctx.createImageData(w, h);
    for (let i = 0; i < image.data.length; i += 4) {
      const g = 110 + 60 * rand();
      image.data.set([g, g, g, 255], i);
    }
    ctx.putImageData(image, 0, 0);
  }, false);
}

function bubbles(ctx, w, h, rand, count, edge) {
  for (let i = 0; i < count; i++) {
    const a = rand() * tau, d = .495 - .16 * rand() ** 2;
    const x = edge ? w * (.5 + d * Math.cos(a)) : w * rand();
    const y = edge ? h * (.5 + d * Math.sin(a)) : h * rand() * .16;
    const r = .3 + 2.8 * rand() ** 5;
    ctx.fillStyle = 'rgba(87,42,11,' + (.08 + rand() * .26) + ')';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, tau);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,251,220,.62)';
    ctx.beginPath();
    ctx.arc(x + r * .2, y - r * .4, r * .47, 0, tau);
    ctx.fill();
  }
}

// The milk follows the moving tip of a pitcher. Each leaf is a curved pour
// tapering to a point and the last, thinner stream draws the stem through it.
function latteArt(ctx, heart) {
  ctx.save();
  ctx.translate(256, 256);
  ctx.rotate(heart ? -.19 : .23);
  ctx.scale(heart ? 1.03 : .97, heart ? 1.03 : .97);
  const cream = '#fffae8';
  if (!heart) {
    for (const side of [1, -1]) {
      ctx.save();
      ctx.scale(side, 1);
      for (let i = 0; i < 9; i++) {
        const j = i / 8, y = 152 - 199 * j;
        const x = 192 - 98 * j ** 1.4;
        ctx.fillStyle = i % 2 ? '#fff9e5' : '#ffeed0';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(x * .45, y - 12, x * 1.07, y - 18, x, y - 164 + j * 90);
        ctx.bezierCurveTo(x * .92, y - 52 + j * 24, x * .36, y - 64 + j * 28, 0, y - 7);
        ctx.fill();
      }
      ctx.restore();
    }
  }
  ctx.save();
  ctx.translate(0, heart ? 4 : -106);
  ctx.scale(heart ? 1 : .42, heart ? 1 : .44);
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = i % 2 ? '#d89b57' : cream;
    ctx.beginPath();
    ctx.moveTo(0, 173);
    ctx.bezierCurveTo(-33, 105, -183, 84, -179, -46);
    ctx.bezierCurveTo(-174, -175, -29, -157, 0, -72);
    ctx.bezierCurveTo(33, -168, 186, -171, 179, -37);
    ctx.bezierCurveTo(175, 84, 27, 106, 0, 173);
    ctx.fill();
    ctx.scale(i % 2 ? .965 : .869, i % 2 ? .974 : .872);
  }
  ctx.restore();
  ctx.fillStyle = cream;
  ctx.beginPath();
  ctx.moveTo(-8, -122);
  ctx.quadraticCurveTo(11, -14, 1, 192);
  ctx.quadraticCurveTo(-6, 133, -8, -122);
  ctx.fill();
  ctx.restore();
}

const foamColors = {
  americano: ['#391707', '#140703', '#763510', '#daa867'],
  espresso: ['#c47c36', '#94400d', '#edb966', '#70320e'],
  cocoa: ['#7d3b22', '#4a170b', '#ae6944', '#4b180c'],
  matcha: ['#8bb644', '#5d942e', '#b7cc67', '#4a781f'],
  latte: ['#fbe8c5', '#efc78d', '#fff9dd', '#b97236'],
  raf: ['#f3ca8a', '#d3934f', '#fff6d7', '#aa672d'],
  cappuccino: ['#c3732a', '#a34410', '#e8a451', '#864014'],
  flatwhite: ['#cf8437', '#ae582b', '#de994e', '#743112'],
};

export function crema(kind) {
  return canvas('crema-' + kind, 512, 512, (ctx, w, h, rand) => {
    const palette = foamColors[kind];
    const gradient = ctx.createRadialGradient(256, 256, 45, 256, 256, 256);
    for (const [i, t] of [0, .71, .947, 1].entries()) gradient.addColorStop(t, palette[i]);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 95; i++) {
      const s = rand() * tau, r = 80 + rand() * 166;
      ctx.strokeStyle = i % 3 ? '#fff4c622' : '#55210b11';
      ctx.lineWidth = .5 + 5 * rand() ** 3;
      ctx.beginPath();
      ctx.ellipse(255, 255, r, r * (.9 + rand() * .2), s, 0, rand() * 2);
      ctx.stroke();
    }
    if (['cappuccino', 'flatwhite', 'matcha'].includes(kind)) latteArt(ctx, kind !== 'cappuccino');
    // Small flow variations soften the pours without a repeating texture.
    const image = ctx.getImageData(0, 0, w, h);
    const src = new Uint8ClampedArray(image.data);
    const dark = kind === 'americano' || kind === 'espresso';
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = noise(x / 58, y / 60), b = noise(x / 21, y / 25);
      const X = Math.min(w - 1, Math.max(0, Math.round(x + 5 * a + 2 * b)));
      const Y = Math.min(h - 1, Math.max(0, Math.round(y + 6 * b + 3 * a)));
      const i = (y * w + x) * 4, j = (Y * w + X) * 4;
      const shade = (dark ? 20 : 7) * (a + b) + (rand() - .5) * 17;
      for (let k = 0; k < 3; k++) image.data[i + k] = src[j + k] + shade;
    }
    ctx.putImageData(image, 0, 0);
    bubbles(ctx, w, h, rand, dark ? 2800 : 1480, true);
  });
}

// The visible layers are one continuous volume. Warp the boundary of milk
// with progressively finer filaments, then cap it with a microfoam band.
export function layers(matcha) {
  return canvas(matcha ? 'tea' : 'latte', 768, 384, (ctx, w, h, rand) => {
    const image = ctx.createImageData(w, h);
    const milk = [255, 240, 209], foam = matcha ? [225, 240, 177] : [255, 241, 216];
    const dark = matcha ? [68, 126, 15] : [103, 41, 13];
    const light = matcha ? [166, 199, 66] : [218, 145, 75];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      const a = noise(u * 9, v * 4, 9);
      const b = noise(u * 21 + a * 1.9, v * 6, 21);
      const n = noise(u * 35 - b * 2 + a, v * 16 + a, 35);
      const level = v + a * .092 + b * .062 + n * .017;
      const head = smooth((.165 + .015 * b + .009 * n - v) * 90);
      const cloud = smooth((level - (matcha ? .39 : .35)) * 4);
      const strength = smooth((level - .22) * 2.9 + .16 * n + b * .16);
      const shade = (rand() - .5) * 8 + a * 4 - smooth((v - .86) * 7) * 19;
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        const tea = mix(dark[k], light[k], strength);
        image.data[i + k] = mix(mix(tea, milk[k], cloud), foam[k], head) + shade;
      }
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    bubbles(ctx, w, h, rand, 2500, false);
  });
}

export function sleeve() {
  return canvas('sleeve', 1024, 192, (ctx, w, h) => {
    ctx.fillStyle = '#3831a3';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#4d47ba';
    for (let i = 0; i < w; i += 4) ctx.fillRect(i, 0, 1, h);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const x of [0, 512, 1024]) {
      ctx.font = '900 57px Arial, sans-serif';
      ctx.fillStyle = '#fff5dc';
      ctx.fillText('ZecBrew', x, 99);
      ctx.fillStyle = '#ffc967';
      for (const dx of [-141, 141]) {
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = k * tau / 8, r = k % 2 ? 5 : 17;
          ctx.lineTo(x + dx + r * Math.cos(a), 95 + 1.6 * r * Math.sin(a));
        }
        ctx.fill();
      }
    }
  });
}
