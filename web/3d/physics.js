// World units match the vault. Staggered release and fixed substeps keep fast
// coins inside the box when the GPU drops frames during shader warm-up.
export function newCoins(count = 10) {
  return Array.from({ length: count }, (_, i) => ({
    x: (i % 2 ? 1 : -1) * (.32 + .17 * Math.sin(i * 5)),
    z: (i % 4 < 2 ? 1 : -1) * .41,
    y: 4.45 + .16 * (i % 3), r: .37 + .028 * Math.sin(i * 7),
    vx: Math.cos(1.9 * i) * 1.12, vy: -.3, vz: Math.sin(i * 3.7) * .86,
    rx: .36 * Math.cos(i), ry: i * 1.75, rz: -.32 + .17 * (i % 4),
    spin: (i % 2 ? -1 : 1) * (4.4 + i * .39), delay: .18 * i,
    impact: false,
  }));
}

function integrate(b, dt) {
  b.vy -= 10.8 * dt;
  b.y += b.vy * dt;
  b.x += b.vx * dt;
  b.z += b.vz * dt;
  b.ry += b.spin * dt;
  b.rx += .35 * b.spin * dt;
  b.rz += .13 * b.spin * dt;
  const limit = .97 - b.r;
  if (Math.abs(b.x) > limit) {
    b.x = Math.sign(b.x) * limit;
    b.vx *= -.62;
  }
  if (Math.abs(b.z) > limit) {
    b.z = Math.sign(b.z) * limit;
    b.vz *= -.62;
  }
}

// A contact envelope per coin approximates a loose, tilted stack. Keep the
// minted faces visible as the coins lose angular momentum.
function contact(b, floor, dt) {
  if (b.y > floor) return;
  b.y = floor;
  if (b.vy < -2.5) b.impact = true;
  b.vy = b.vy < -.8 ? -b.vy * .29 : 0;
  b.spin *= .52;
  b.vx *= .63;
  b.vz *= .63;
  const k = 1 - Math.exp(-6 * dt);
  b.ry += (Math.round(b.ry / Math.PI) * Math.PI - .16 + b.x * .48 - b.ry) * k;
  b.rx += (Math.round(b.rx / Math.PI) * Math.PI - .22 + b.z * .38 - b.rx) * k;
}

export function advanceCoins(bodies, elapsed) {
  for (const b of bodies) b.impact = false;
  for (let left = elapsed; left > 1e-6; left -= 1 / 120) {
    const dt = Math.min(left, 1 / 120);
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      b.delay -= dt;
      if (b.delay > 0) continue;
      integrate(b, dt);
      let floor = b.r;
      for (let j = 0; j < i; j++) {
        const a = bodies[j];
        if (a.y > b.y || a.y > 1.45) continue;
        const dx = a.x - b.x, dz = a.z - b.z;
        const overlap = (a.r + b.r) ** 2 - dx * dx - dz * dz;
        if (overlap > 0) floor = Math.max(floor, a.y + .7 * Math.sqrt(overlap));
      }
      contact(b, Math.min(floor, 1.94 - b.r), dt);
    }
  }
}
