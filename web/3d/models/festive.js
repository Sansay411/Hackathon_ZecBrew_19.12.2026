import * as THREE from 'three';

// Convex front/back seams of a little foil Christmas ornament.
function paddedStar() {
  const path = new THREE.Shape();
  const v = (i, r) => new THREE.Vector2(Math.sin(i * Math.PI / 5) * r, Math.cos(i * Math.PI / 5) * r);
  const corners = Array.from({ length: 10 }, (_, i) => v(i, i % 2 ? .56 : 1));
  for (let i = 0; i < 10; i++) {
    const p = corners[i], a = p.clone().lerp(corners[(i + 9) % 10], .18);
    const b = p.clone().lerp(corners[(i + 1) % 10], .18);
    if (!i) path.moveTo(a.x, a.y);
    else path.lineTo(a.x, a.y);
    path.quadraticCurveTo(p.x, p.y, b.x, b.y);
  }
  path.closePath();
  const edge = path.getSpacedPoints(100).slice(0, -1);
  const points = [], triangles = [];
  for (let j = 0; j <= 16; j++) {
    const t = Math.PI * j / 16;
    edge.forEach((p, i) => {
      points.push(p.x * Math.sin(t), p.y * Math.sin(t), .31 * Math.cos(t));
      const a = j * edge.length + i, b = j * edge.length + (i + 1) % edge.length;
      if (j) triangles.push(a - edge.length, b - edge.length, a, a, b - edge.length, b);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setIndex(triangles);
  g.computeVertexNormals();
  return g;
}

const star = paddedStar(), bauble = new THREE.SphereGeometry(1, 32, 20);
const gold = new THREE.MeshPhysicalMaterial({
  color: 0xffb731, roughness: .21, metalness: .79, clearcoat: .65,
});
const pearl = new THREE.MeshPhysicalMaterial({
  color: 0xc2d9ff, roughness: .145, metalness: .57, iridescence: .95,
  iridescenceIOR: 1.37, clearcoat: .94,
});

export function createOrnaments() {
  const group = new THREE.Group();
  const parts = [
    [star, gold, -.72, .5, .157, -.33], [bauble, pearl, .67, .68, .092, 0],
    [star, pearl, .8, -.21, .113, .33], [bauble, gold, -.79, -.36, .054, 0],
  ].map(([geometry, material, x, y, r, angle]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.scale.setScalar(r);
    group.add(mesh);
    return { mesh, x, y, angle };
  });
  group.userData.move = (time, aspect) => {
    for (const { mesh, x, y, angle } of parts) {
      const t = time * .85 + 9 * x;
      mesh.position.set(x * Math.min(aspect, 1.24), y + .037 * Math.sin(t), -.76);
      mesh.rotation.set(-.23, .41 + .4 * Math.sin(t), angle + .17 * Math.cos(t));
    }
  };
  return group;
}

export function createBurst() {
  const batch = new THREE.InstancedMesh(star, gold, 26);
  const particle = new THREE.Object3D();
  batch.frustumCulled = false;
  batch.userData.move = (time, aspect) => {
    batch.visible = time >= 0 && time < 1.85;
    if (!batch.visible) return;
    for (let i = 0; i < batch.count; i++) {
      const a = i * 2.39996, age = Math.max(0, time - (i % 5) * .125);
      const d = (1 - Math.exp(-age * 3.75)) * (.6 + .48 * ((i * 17) % 13) / 13);
      particle.position.set(Math.cos(a) * d * Math.min(1.1, aspect), .16 + Math.sin(a) * d + age * .34 - age * age * .47, .94);
      particle.rotation.set(a + age * 4, a * .2 + age * 4.4, age * 4 + a);
      particle.scale.setScalar(Math.max(0, Math.sin(Math.PI * Math.min(1, age / 1.35))) * (.025 + .014 * (i % 4)));
      particle.updateMatrix();
      batch.setMatrixAt(i, particle.matrix);
    }
    batch.instanceMatrix.needsUpdate = true;
  };
  return batch;
}
