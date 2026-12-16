import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3 } from 'three';
import { advanceCoins, newCoins } from '../web/3d/physics.js';
import { createCheesecake, createCroissant } from '../web/3d/models/pastries.js';

test('Монеты появляются по очереди, отскакивают, остаются в сейфе даже при редких кадрах', () => {
  const bodies = newCoins(10);
  let bounced = false;
  let started = 0;
  for (let i = 0; i < 35; i++) {
    advanceCoins(bodies, 0.16);
    const falling = bodies.filter(b => b.delay <= 0);
    if (!i) started = falling.length;
    for (const b of falling) {
      assert.ok(b.y >= b.r - 1e-5);
      assert.ok(Math.abs(b.x) + b.r <= 1 && Math.abs(b.z) + b.r <= 1);
      if (b.vy > 0.5) bounced = true;
    }
  }
  assert.ok(started > 0 && started < bodies.length);
  assert.ok(bounced);
  assert.ok(bodies.every(b => b.y < 2 && Math.abs(b.vy) < 0.1));
});

test('Десерты имеют объём и повторно используют геометрию и материалы', () => {
  for (const make of [createCroissant, createCheesecake]) {
    const a = make(), b = make();
    const bounds = new Box3().setFromObject(a);
    assert.ok(a.isGroup && a !== b);
    assert.ok(bounds.max.y - bounds.min.y > 0.4 && bounds.max.x - bounds.min.x > 1);
    const meshes = group => {
      const result = [];
      group.traverse(o => { if (o.isMesh) result.push(o); });
      return result;
    };
    const first = meshes(a), second = meshes(b);
    assert.ok(first.length > 1);
    first.forEach((mesh, i) => {
      assert.equal(mesh.geometry, second[i].geometry);
      assert.equal(mesh.material, second[i].material);
    });
  }
});
