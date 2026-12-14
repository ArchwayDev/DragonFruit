import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import {
  analyzeModelBottom,
  BASE_OVERLAP_MM,
  buildBaseGeometry,
  joinBaseToModel,
  MINIATURE_BASE_SIZES,
  suggestBaseSize,
  worldTrianglePositions,
  type BaseModelInput,
  type MiniatureBaseSize,
} from '@/features/miniature-base/miniatureBase';

const MEDIUM = MINIATURE_BASE_SIZES[0];

function input(
  geometry: THREE.BufferGeometry,
  position = new THREE.Vector3(),
  rotation = new THREE.Euler(),
): BaseModelInput {
  return { geometry, transform: { position, rotation, scale: new THREE.Vector3(1, 1, 1) } };
}

/** A Z-up disc standing on Z = 0, like a miniature's existing base. */
function disc(diameter: number, height: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(diameter / 2, diameter / 2, height, 64)
    .rotateX(Math.PI / 2)
    .translate(0, 0, height / 2);
}

function bounds(geometry: THREE.BufferGeometry): THREE.Box3 {
  geometry.computeBoundingBox();
  return geometry.boundingBox as THREE.Box3;
}

function analyze(geometry: THREE.BufferGeometry, position?: THREE.Vector3) {
  return analyzeModelBottom(worldTrianglePositions(input(geometry, position)));
}

test('a base is a closed solid with the size table dimensions', () => {
  for (const size of MINIATURE_BASE_SIZES) {
    const geometry = buildBaseGeometry(size);
    const box = bounds(geometry);
    assert.ok(Math.abs(box.max.x - box.min.x - size.diameterMm) < 1e-3, `${size.id} width`);
    assert.ok(Math.abs(box.min.z) < 1e-6, `${size.id} sits on Z = 0`);
    assert.ok(Math.abs(box.max.z - size.heightMm) < 1e-6, `${size.id} height`);

    // Closed: every edge is shared by exactly two triangles, once in each direction.
    const p = geometry.getAttribute('position').array;
    const key = (i: number) => `${p[i * 3].toFixed(4)},${p[i * 3 + 1].toFixed(4)},${p[i * 3 + 2].toFixed(4)}`;
    const edges = new Map<string, number>();
    for (let t = 0; t < p.length / 9; t += 1) {
      for (let e = 0; e < 3; e += 1) {
        const a = key(t * 3 + e);
        const b = key(t * 3 + ((e + 1) % 3));
        edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1);
      }
    }
    for (const [edge, count] of edges) {
      const [a, b] = edge.split('>');
      assert.equal(count, 1, `${size.id} edge ${edge} used once`);
      assert.equal(edges.get(`${b}>${a}`), 1, `${size.id} edge ${edge} has its opposite`);
    }
  }
});

test('a base faces outwards: its signed volume is positive', () => {
  const p = buildBaseGeometry(MEDIUM).getAttribute('position').array;
  let volume = 0;
  for (let t = 0; t < p.length; t += 9) {
    const a = new THREE.Vector3(p[t], p[t + 1], p[t + 2]);
    const b = new THREE.Vector3(p[t + 3], p[t + 4], p[t + 5]);
    const c = new THREE.Vector3(p[t + 6], p[t + 7], p[t + 8]);
    volume += a.dot(b.cross(c)) / 6;
  }
  // Between the inset top cylinder and the full bottom cylinder.
  const topR = MEDIUM.diameterMm / 2 - 1;
  assert.ok(volume > Math.PI * topR * topR * MEDIUM.heightMm);
  assert.ok(volume < Math.PI * (MEDIUM.diameterMm / 2) ** 2 * MEDIUM.heightMm);
});

test('a model standing on a round flat bottom already has a base', () => {
  const analysis = analyze(disc(32, 3), new THREE.Vector3(10, -4, 1.5));
  assert.ok(analysis.existingBase, 'base found');
  assert.ok(Math.abs(analysis.existingBase.widthMm - 32) < 0.1);
  assert.ok(Math.abs(analysis.minZ) < 1e-6);
});

test('feet are not a base', () => {
  const analysis = analyze(new THREE.BoxGeometry(10, 6, 30));
  assert.equal(analysis.existingBase, null);
  assert.ok(Math.abs(analysis.footprint.widthMm - 10) < 1e-6);
  assert.ok(Math.abs(analysis.footprint.depthMm - 6) < 1e-6);
});

test('a thin rod is not a base even when long', () => {
  assert.equal(analyze(new THREE.BoxGeometry(60, 4, 4)).existingBase, null);
});

test('the suggestion is the smallest base at least as wide as the footprint', () => {
  const suggestFor = (width: number, depth: number): MiniatureBaseSize => suggestBaseSize({
    minZ: 0,
    maxZ: 40,
    footprint: { centerX: 0, centerY: 0, widthMm: width, depthMm: depth },
    existingBase: null,
  });
  assert.equal(suggestFor(17, 7).id, 'medium');
  assert.equal(suggestFor(25, 12).id, 'medium');
  assert.equal(suggestFor(12, 38).id, 'large');
  assert.equal(suggestFor(70, 30).id, 'huge');
  assert.equal(suggestFor(140, 90).id, 'gargantuan');
});

test('joining keeps the lowest point, centres the base under the feet and sinks them in', () => {
  const feet = new THREE.BoxGeometry(10, 6, 30);
  const position = new THREE.Vector3(5, 7, 20); // lowest point at Z = 5
  const joined = joinBaseToModel(input(feet, position), MEDIUM);
  const box = bounds(joined.geometry);

  assert.ok(Math.abs(box.min.z - 5) < 1e-4, 'base bottom where the feet were');
  assert.ok(Math.abs(box.max.z - (5 + MEDIUM.heightMm - BASE_OVERLAP_MM + 30)) < 1e-4, 'model lifted by the base');
  assert.ok(Math.abs(box.max.x - box.min.x - MEDIUM.diameterMm) < 1e-3, 'base is the widest part');
  assert.ok(Math.abs((box.min.x + box.max.x) / 2 - 5) < 1e-3 && Math.abs((box.min.y + box.max.y) / 2 - 7) < 1e-3, 'base under the feet');

  // Shown as-is: the transform is identity and lands the bbox centre in place.
  assert.deepEqual(joined.transform.rotation.toArray().slice(0, 3), [0, 0, 0]);
  assert.deepEqual(joined.transform.scale.toArray(), [1, 1, 1]);
  assert.ok(joined.transform.position.equals(box.getCenter(new THREE.Vector3())));
  assert.equal(joined.geometry.getAttribute('position').count, feet.toNonIndexed().getAttribute('position').count
    + buildBaseGeometry(MEDIUM).getAttribute('position').count);
});

test('joining bakes the model rotation, so the base goes under the rotated pose', () => {
  const tall = new THREE.BoxGeometry(10, 6, 30);
  const lyingDown = joinBaseToModel(input(tall, new THREE.Vector3(0, 0, 0), new THREE.Euler(Math.PI / 2, 0, 0)), MEDIUM);
  const box = bounds(lyingDown.geometry);
  // Rotated 90° about X the box is 6 mm tall, so the result is 6 + base − overlap.
  assert.ok(Math.abs(box.max.z - box.min.z - (6 + MEDIUM.heightMm - BASE_OVERLAP_MM)) < 1e-3);
});
