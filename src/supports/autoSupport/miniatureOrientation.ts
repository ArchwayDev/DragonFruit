/**
 * Miniature orientation: picks the print tilt for a standing figure, per model.
 *
 * Calibrated against 50 professionally presupported tabletop minis (figure lifted
 * off its supports, stood upright on its base, then the search run and compared
 * with the pro's pose). The general advisor (`orientationAdvisor.ts`) counts a face
 * as needing support only past a hard 45° cut-off, so a mini's base disc stops
 * costing anything the moment it tips past 45°, and it often flips the figure head
 * down. This search differs in two ways:
 *
 * - **Soft overhang cost.** A face's support need rises smoothly from nothing at
 *   45° from horizontal to most when it faces the plate flat on, `((s − s0)/(1 − s0))^4.5`
 *   with `s` the face's alignment with "down". The base wants more tilt (its flat
 *   bottom costs less), the body's sides want less (they start to overhang): the
 *   balance differs per model, as the pros' tilts do (7–74°).
 * - **Base toward the plate.** The figure never tilts more than 80° from the way
 *   it stands now, so it builds up from its base rather than hanging head down
 *   (every pro pose was 74° or less).
 *
 * Measured on the 50 minis: median 16° from the pro's pose, 44 within 30°
 * (the general advisor: 29°, 26). Scored on a vertex-clustered copy of the mesh,
 * which leaves the picks within a few degrees and runs in about a second.
 */

const FREE_DEG = 45;
const POWER = 4.5;
const MAX_TILT_DEG = 80;
/** Same as the general advisor: blocked contact costs ten times as much. */
const BLOCKED_WEIGHT = 10;
const SWEEP_DIRECTIONS = 400;
const REFINE_STEPS_DEG = [4, 2, 1, 0.5];
const DEG = Math.PI / 180;

export interface MiniatureMesh {
    /** Flat XYZ positions (mm), in the frame where the figure stands upright (+Z up). */
    positions: ArrayLike<number>;
    /** Triangle indices (3 per triangle). Non-indexed if omitted. */
    index?: ArrayLike<number> | null;
}

export interface MiniatureOrientation {
    /** Tilt about X then turntable about Y (THREE 'YXZ'), as `composeOrientationDelta` takes. */
    rotXDeg: number;
    rotYDeg: number;
    /** How far the figure leans from upright. */
    tiltDeg: number;
    /** Weighted support cost of the current pose and of the suggestion. */
    baselineCost: number;
    suggestedCost: number;
}

export interface SimplifiedMesh {
    positions: Float32Array;
    index: Uint32Array;
    /** Source triangle of each kept triangle. */
    sourceTriangle: Uint32Array;
}

/**
 * Vertex clustering on a cubic grid: the vertices in each cell merge to their mean
 * and triangles that collapse are dropped. Keeps the area-weighted normals the
 * score depends on, at a small fraction of the triangles.
 */
export function simplifyForScoring(mesh: MiniatureMesh, cellMm: number): SimplifiedMesh {
    const { positions: p, index } = mesh;
    const hasIndex = !!index && index.length > 0;
    const triCount = hasIndex ? Math.floor(index.length / 3) : Math.floor(p.length / 9);
    const vertexOf = (t: number, k: number) => (hasIndex ? (index as ArrayLike<number>)[t * 3 + k] : t * 3 + k);
    const cells = new Map<number, number>();
    const sums: number[] = [];
    const counts: number[] = [];
    const clusterOfVertex = new Map<number, number>();
    const clusterOf = (v: number): number => {
        const known = clusterOfVertex.get(v);
        if (known !== undefined) return known;
        const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
        // 2^17 cells per axis (±23 m at the smallest cell): exact within a double's 2^53.
        const key = ((Math.floor(x / cellMm) + 65536) * 131072 + (Math.floor(y / cellMm) + 65536)) * 131072 + (Math.floor(z / cellMm) + 65536);
        let id = cells.get(key);
        if (id === undefined) {
            id = counts.length;
            cells.set(key, id);
            sums.push(0, 0, 0);
            counts.push(0);
        }
        sums[id * 3] += x;
        sums[id * 3 + 1] += y;
        sums[id * 3 + 2] += z;
        counts[id]++;
        clusterOfVertex.set(v, id);
        return id;
    };
    const kept: number[] = [];
    const source: number[] = [];
    const seen = new Set<string>();
    for (let t = 0; t < triCount; t++) {
        const a = clusterOf(vertexOf(t, 0));
        const b = clusterOf(vertexOf(t, 1));
        const c = clusterOf(vertexOf(t, 2));
        if (a === b || b === c || a === c) continue;
        const key = a < b ? (b < c ? `${a},${b},${c}` : a < c ? `${a},${c},${b}` : `${c},${a},${b}`) : (a < c ? `${b},${a},${c}` : b < c ? `${b},${c},${a}` : `${c},${b},${a}`);
        if (seen.has(key)) continue;
        seen.add(key);
        kept.push(a, b, c);
        source.push(t);
    }
    const positions = new Float32Array(counts.length * 3);
    for (let i = 0; i < counts.length; i++) {
        positions[i * 3] = sums[i * 3] / counts[i];
        positions[i * 3 + 1] = sums[i * 3 + 1] / counts[i];
        positions[i * 3 + 2] = sums[i * 3 + 2] / counts[i];
    }
    return { positions, index: Uint32Array.from(kept), sourceTriangle: Uint32Array.from(source) };
}

type Vec3 = [number, number, number];

interface Faces {
    normals: Float64Array;
    /** Area, times the blocked weight on blocked faces. */
    weights: Float64Array;
}

function prepareFaces(mesh: SimplifiedMesh, blocked: Set<number> | null): Faces {
    const { positions: p, index, sourceTriangle } = mesh;
    const count = index.length / 3;
    const normals = new Float64Array(count * 3);
    const weights = new Float64Array(count);
    for (let t = 0; t < count; t++) {
        const a = index[t * 3] * 3, b = index[t * 3 + 1] * 3, c = index[t * 3 + 2] * 3;
        const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
        const wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
        const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (len <= 0) continue;
        normals[t * 3] = nx / len;
        normals[t * 3 + 1] = ny / len;
        normals[t * 3 + 2] = nz / len;
        const isBlocked = blocked !== null && blocked.has(sourceTriangle[t]);
        weights[t] = (len / 2) * (isBlocked ? 1 + BLOCKED_WEIGHT : 1);
    }
    return { normals, weights };
}

/** Support cost with model direction `down` facing the plate. */
export function miniatureSupportCost(faces: Faces, down: Vec3): number {
    const s0 = Math.cos(FREE_DEG * DEG);
    const { normals, weights } = faces;
    let cost = 0;
    for (let t = 0; t < weights.length; t++) {
        const s = normals[t * 3] * down[0] + normals[t * 3 + 1] * down[1] + normals[t * 3 + 2] * down[2];
        if (s <= s0) continue;
        cost += weights[t] * Math.pow((s - s0) / (1 - s0), POWER);
    }
    return cost;
}

function fibonacciDirections(count: number): Vec3[] {
    const out: Vec3[] = [];
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
        const z = 1 - (2 * (i + 0.5)) / count;
        const r = Math.sqrt(1 - z * z);
        out.push([Math.cos(golden * i) * r, Math.sin(golden * i) * r, z]);
    }
    return out;
}

const tiltOf = (down: Vec3) => Math.acos(Math.max(-1, Math.min(1, -down[2]))) / DEG;

/** Tilt (about X) then turntable (about Y) that turn model direction `down` to face the plate. */
export function rotationForDown(down: Vec3): { rotXDeg: number; rotYDeg: number } {
    const [dx, dy, dz] = down;
    const a = Math.atan2(dy, dz);
    const r = Math.hypot(dy, dz);
    const b = Math.atan2(dx, -r);
    return { rotXDeg: a / DEG, rotYDeg: b / DEG };
}

/** Cell size: fine enough for a 25 mm figure's detail, coarser for big models. */
function cellSizeFor(positions: ArrayLike<number>): number {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
        for (let k = 0; k < 3; k++) {
            const v = positions[i + k];
            if (v < lo[k]) lo[k] = v;
            if (v > hi[k]) hi[k] = v;
        }
    }
    const maxDim = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    return Math.max(0.35, maxDim / 150);
}

/**
 * Suggests the print tilt for a figure that stands upright (+Z up) in `mesh`'s frame.
 * `blockedTriangleIndices` index the triangles of `mesh` (painted support blockers).
 */
export function suggestMiniatureOrientation(
    mesh: MiniatureMesh,
    blockedTriangleIndices?: Set<number> | null,
): MiniatureOrientation | null {
    if (mesh.positions.length < 9) return null;
    const simplified = simplifyForScoring(mesh, cellSizeFor(mesh.positions));
    if (simplified.index.length === 0) return null;
    const faces = prepareFaces(simplified, blockedTriangleIndices && blockedTriangleIndices.size > 0 ? blockedTriangleIndices : null);
    const minDownZ = -Math.cos(MAX_TILT_DEG * DEG);
    const allowed = (d: Vec3) => d[2] <= minDownZ;

    const upright: Vec3 = [0, 0, -1];
    const baselineCost = miniatureSupportCost(faces, upright);
    let best = upright;
    let bestCost = baselineCost;
    for (const d of fibonacciDirections(SWEEP_DIRECTIONS)) {
        if (!allowed(d)) continue;
        const cost = miniatureSupportCost(faces, d);
        if (cost < bestCost) {
            bestCost = cost;
            best = d;
        }
    }
    // Refine: nudge the direction along two axes perpendicular to it, at shrinking steps.
    for (const stepDeg of REFINE_STEPS_DEG) {
        let improved = true;
        while (improved) {
            improved = false;
            const helper: Vec3 = Math.abs(best[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
            const e1 = normalize(cross(best, helper));
            const e2 = cross(best, e1);
            const step = Math.tan(stepDeg * DEG);
            for (const [u, w] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
                const d = normalize([
                    best[0] + step * (u * e1[0] + w * e2[0]),
                    best[1] + step * (u * e1[1] + w * e2[1]),
                    best[2] + step * (u * e1[2] + w * e2[2]),
                ]);
                if (!allowed(d)) continue;
                const cost = miniatureSupportCost(faces, d);
                if (cost < bestCost - 1e-9) {
                    bestCost = cost;
                    best = d;
                    improved = true;
                }
            }
        }
    }
    const { rotXDeg, rotYDeg } = rotationForDown(best);
    return {
        rotXDeg: Math.round(rotXDeg * 10) / 10,
        rotYDeg: Math.round(rotYDeg * 10) / 10,
        tiltDeg: Math.round(tiltOf(best) * 10) / 10,
        baselineCost,
        suggestedCost: bestCost,
    };
}

function cross(a: Vec3, b: Vec3): Vec3 {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(v: Vec3): Vec3 {
    const len = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / len, v[1] / len, v[2] / len];
}
