import * as THREE from 'three';

import type { ModelTransform } from '@/hooks/useModelTransform';
import { quaternionFromGlobalEuler } from '@/utils/rotation';

/**
 * Tabletop miniature bases (D&D creature sizes) and the geometry rules for
 * adding one under a model. Pure functions over plain geometry: the scene
 * action that applies the result lives in the scene manager.
 *
 * Z is up and units are millimetres, like the rest of the scene.
 */

export type MiniatureBaseSizeId = 'medium' | 'large' | 'huge' | 'gargantuan';

export type MiniatureBaseSize = {
  id: MiniatureBaseSizeId;
  /** Diameter of the base's bottom face. */
  diameterMm: number;
  heightMm: number;
};

/** Tiny and Small creatures also stand on the Medium (25 mm) base. */
export const MINIATURE_BASE_SIZES: readonly MiniatureBaseSize[] = [
  { id: 'medium', diameterMm: 25, heightMm: 3 },
  { id: 'large', diameterMm: 50, heightMm: 4 },
  { id: 'huge', diameterMm: 75, heightMm: 4 },
  { id: 'gargantuan', diameterMm: 100, heightMm: 4 },
];

/** How far the top face is inset from the bottom edge, all round. */
export const BASE_BEVEL_INSET_MM = 1;
/** Straight wall at the bottom of the base before the bevel starts. */
export const BASE_FOOT_WALL_MM = 0.6;
/** How deep the model's lowest point sinks into the base, so the two fuse when sliced. */
export const BASE_OVERLAP_MM = 0.5;

/** Vertices this close above the model's lowest point count as its footprint. */
const FOOTPRINT_BAND_MM = 2;
/** Downward faces this close to the lowest point count as a flat bottom. */
const FLAT_BOTTOM_TOLERANCE_MM = 0.05;
/** A flat bottom narrower than this is a foot, not a base. */
const MIN_EXISTING_BASE_WIDTH_MM = 20;
/** A flat bottom must fill this share of its bounding ellipse to count as a base. */
const MIN_EXISTING_BASE_FILL = 0.75;

export type ModelBottomAnalysis = {
  minZ: number;
  maxZ: number;
  /** XY box of the vertices within FOOTPRINT_BAND_MM of the lowest point. */
  footprint: { centerX: number; centerY: number; widthMm: number; depthMm: number };
  /** Set when the model already stands on a flat base-like bottom. */
  existingBase: { widthMm: number; depthMm: number } | null;
};

export type BaseModelInput = {
  geometry: THREE.BufferGeometry;
  transform: ModelTransform;
};

/** The matrix the scene draws a model with: world = T(position) · R · S · T(−bboxCenter). */
export function modelWorldMatrix(input: BaseModelInput): THREE.Matrix4 {
  const { geometry, transform } = input;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const center = (geometry.boundingBox ?? new THREE.Box3()).getCenter(new THREE.Vector3());
  return new THREE.Matrix4()
    .makeTranslation(transform.position.x, transform.position.y, transform.position.z)
    .multiply(new THREE.Matrix4().compose(
      new THREE.Vector3(),
      quaternionFromGlobalEuler(transform.rotation),
      transform.scale,
    ))
    .multiply(new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z));
}

/** World-space triangle soup (9 floats per triangle) of a model as the scene shows it. */
export function worldTrianglePositions(input: BaseModelInput): Float32Array {
  const source = input.geometry.index ? input.geometry.toNonIndexed() : input.geometry;
  const attribute = source.getAttribute('position');
  const matrix = modelWorldMatrix(input);
  const out = new Float32Array(attribute.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < attribute.count; i += 1) {
    v.fromBufferAttribute(attribute, i).applyMatrix4(matrix);
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  return out;
}

/** Finds the model's lowest point, its footprint there, and whether it already has a base. */
export function analyzeModelBottom(triangles: ArrayLike<number>): ModelBottomAnalysis {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 2; i < triangles.length; i += 3) {
    const z = triangles[i];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minZ)) {
    return {
      minZ: 0,
      maxZ: 0,
      footprint: { centerX: 0, centerY: 0, widthMm: 0, depthMm: 0 },
      existingBase: null,
    };
  }

  const band = minZ + FOOTPRINT_BAND_MM;
  let fx0 = Infinity; let fx1 = -Infinity; let fy0 = Infinity; let fy1 = -Infinity;
  for (let i = 0; i < triangles.length; i += 3) {
    if (triangles[i + 2] > band) continue;
    const x = triangles[i]; const y = triangles[i + 1];
    if (x < fx0) fx0 = x; if (x > fx1) fx1 = x;
    if (y < fy0) fy0 = y; if (y > fy1) fy1 = y;
  }

  const flatLimit = minZ + FLAT_BOTTOM_TOLERANCE_MM;
  let flatArea = 0;
  let bx0 = Infinity; let bx1 = -Infinity; let by0 = Infinity; let by1 = -Infinity;
  for (let t = 0; t + 8 < triangles.length; t += 9) {
    const az = triangles[t + 2]; const bz = triangles[t + 5]; const cz = triangles[t + 8];
    if (az > flatLimit || bz > flatLimit || cz > flatLimit) continue;
    const ax = triangles[t]; const ay = triangles[t + 1];
    const bx = triangles[t + 3]; const by = triangles[t + 4];
    const cx = triangles[t + 6]; const cy = triangles[t + 7];
    // Signed XY area: negative when the face points down (counter-clockwise seen from below).
    const signedArea = ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
    if (signedArea >= 0) continue;
    flatArea += -signedArea;
    bx0 = Math.min(bx0, ax, bx, cx); bx1 = Math.max(bx1, ax, bx, cx);
    by0 = Math.min(by0, ay, by, cy); by1 = Math.max(by1, ay, by, cy);
  }

  let existingBase: ModelBottomAnalysis['existingBase'] = null;
  if (flatArea > 0) {
    const widthMm = bx1 - bx0;
    const depthMm = by1 - by0;
    const ellipseArea = (Math.PI / 4) * widthMm * depthMm;
    if (
      Math.min(widthMm, depthMm) >= MIN_EXISTING_BASE_WIDTH_MM
      && flatArea >= MIN_EXISTING_BASE_FILL * ellipseArea
    ) {
      existingBase = { widthMm, depthMm };
    }
  }

  return {
    minZ,
    maxZ,
    footprint: {
      centerX: (fx0 + fx1) / 2,
      centerY: (fy0 + fy1) / 2,
      widthMm: fx1 - fx0,
      depthMm: fy1 - fy0,
    },
    existingBase,
  };
}

export function baseTopDiameterMm(size: MiniatureBaseSize): number {
  return size.diameterMm - 2 * BASE_BEVEL_INSET_MM;
}

/**
 * The smallest base at least as wide as the footprint's longer side. Only a
 * suggestion: scale varies between sculptors, so the user confirms it.
 */
export function suggestBaseSize(analysis: ModelBottomAnalysis): MiniatureBaseSize {
  const footprint = Math.max(analysis.footprint.widthMm, analysis.footprint.depthMm);
  return MINIATURE_BASE_SIZES.find((size) => footprint <= size.diameterMm)
    ?? MINIATURE_BASE_SIZES[MINIATURE_BASE_SIZES.length - 1];
}

/**
 * A closed, bevelled disc: straight foot wall, then a slope up to the inset top
 * face. Centred on the origin in XY, bottom at Z = 0. Non-indexed, position only.
 */
export function buildBaseGeometry(size: MiniatureBaseSize, segments = 128): THREE.BufferGeometry {
  const bottomR = size.diameterMm / 2;
  const topR = baseTopDiameterMm(size) / 2;
  const wall = Math.min(BASE_FOOT_WALL_MM, size.heightMm);
  // Profile from the bottom edge to the top edge: [radius, z].
  const profile: Array<[number, number]> = [
    [bottomR, 0],
    [bottomR, wall],
    [topR, size.heightMm],
  ];

  const positions: number[] = [];
  const push = (x: number, y: number, z: number) => positions.push(x, y, z);
  const ring = (r: number, k: number): [number, number] => {
    const a = (k / segments) * Math.PI * 2;
    return [r * Math.cos(a), r * Math.sin(a)];
  };

  for (let k = 0; k < segments; k += 1) {
    const k1 = (k + 1) % segments;
    // Bottom cap, facing down.
    const [b0x, b0y] = ring(bottomR, k);
    const [b1x, b1y] = ring(bottomR, k1);
    push(0, 0, 0); push(b1x, b1y, 0); push(b0x, b0y, 0);
    // Top cap, facing up.
    const [t0x, t0y] = ring(topR, k);
    const [t1x, t1y] = ring(topR, k1);
    push(0, 0, size.heightMm); push(t0x, t0y, size.heightMm); push(t1x, t1y, size.heightMm);
    // Side bands, facing out.
    for (let p = 0; p + 1 < profile.length; p += 1) {
      const [rLow, zLow] = profile[p];
      const [rHigh, zHigh] = profile[p + 1];
      const [l0x, l0y] = ring(rLow, k);
      const [l1x, l1y] = ring(rLow, k1);
      const [h0x, h0y] = ring(rHigh, k);
      const [h1x, h1y] = ring(rHigh, k1);
      push(l0x, l0y, zLow); push(l1x, l1y, zLow); push(h1x, h1y, zHigh);
      push(l0x, l0y, zLow); push(h1x, h1y, zHigh); push(h0x, h0y, zHigh);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

/**
 * Joins a base to the model as one mesh. The model's current pose is baked
 * into the vertices, the base goes under its footprint with the feet sunk
 * BASE_OVERLAP_MM into it, and everything is lifted so the base's bottom sits
 * where the model's lowest point was. Returns the new geometry and the
 * transform that shows it there (identity rotation and scale).
 */
export function joinBaseToModel(
  input: BaseModelInput,
  size: MiniatureBaseSize,
): { geometry: THREE.BufferGeometry; transform: ModelTransform } {
  const model = worldTrianglePositions(input);
  const analysis = analyzeModelBottom(model);
  const base = buildBaseGeometry(size).getAttribute('position').array as Float32Array;

  const lift = size.heightMm - BASE_OVERLAP_MM;
  const baseBottomZ = analysis.minZ;
  const merged = new Float32Array(model.length + base.length);
  for (let i = 0; i < model.length; i += 3) {
    merged[i] = model[i];
    merged[i + 1] = model[i + 1];
    merged[i + 2] = model[i + 2] + lift;
  }
  for (let i = 0; i < base.length; i += 3) {
    const o = model.length + i;
    merged[o] = base[i] + analysis.footprint.centerX;
    merged[o + 1] = base[i + 1] + analysis.footprint.centerY;
    merged[o + 2] = base[i + 2] + baseBottomZ;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(merged, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  const center = (geometry.boundingBox as THREE.Box3).getCenter(new THREE.Vector3());

  return {
    geometry,
    transform: {
      position: center,
      rotation: new THREE.Euler(0, 0, 0),
      scale: new THREE.Vector3(1, 1, 1),
    },
  };
}
