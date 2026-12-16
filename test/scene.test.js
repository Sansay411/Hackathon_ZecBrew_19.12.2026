import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3 } from 'three';
import { frameSize, tileMotion } from '../web/3d/presentation.js';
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

test('Галерея ограничивает размер буфера областью модели и бюджетом мобильного GPU', () => {
  assert.deepEqual(frameSize(54, 50, 3), [108, 100]);
  assert.deepEqual(frameSize(298, 226, 2), [596, 452]);
  const [w, h] = frameSize(2300, 1300, 3);
  assert.ok(w * h <= 2_300_000);
  assert.ok(Math.abs(w / h - 23 / 13) < .002);
  assert.deepEqual(frameSize(300, 240, 2, .75), [450, 360]);
});

test('Карточка засыпает после поворота, а смена reduced motion не оставляет отложенный прыжок', () => {
  const tile = {};
  assert.equal(tileMotion(tile, false, 0, 0, false).moving, false);
  assert.equal(tileMotion(tile, true, 1, 0, false).moving, true);
  assert.ok(tileMotion(tile, true, 1.26, .26, false).jump > .99);
  const rest = tileMotion(tile, true, 2, .74, false);
  assert.deepEqual(rest, { moving: false, turn: .19, jump: 0 });
  tile.pressed = 2;
  for (const reduce of [true, false]) {
    const pose = tileMotion(tile, true, 2, 0, reduce);
    assert.deepEqual(pose, { moving: false, turn: reduce ? 0 : .19, jump: 0 });
  }
  assert.equal(tileMotion(tile, false, 2.2, .2, false).moving, true);
  assert.deepEqual(tileMotion(tile, false, 3, .8, false), { moving: false, jump: 0, turn: 0 });
});
