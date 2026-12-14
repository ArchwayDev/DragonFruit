import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

import {
    rotationForDown,
    simplifyForScoring,
    suggestMiniatureOrientation,
} from '@/supports/autoSupport/miniatureOrientation';

/** A standing figure: a 25 mm base disc with a 8×6×24 mm body on it, +Z up. */
function figure(): Float32Array {
    const base = new THREE.CylinderGeometry(12.5, 12.5, 3, 96).rotateX(Math.PI / 2).translate(0, 0, 1.5);
    const body = new THREE.BoxGeometry(8, 6, 24, 8, 6, 24).translate(0, 0, 3 + 12);
    const parts = [base.toNonIndexed(), body.toNonIndexed()].map((g) => g.getAttribute('position').array as Float32Array);
    const out = new Float32Array(parts[0].length + parts[1].length);
    out.set(parts[0], 0);
    out.set(parts[1], parts[0].length);
    return out;
}

/** The model direction that faces the plate after the suggested rotation. */
function downAfter(rotXDeg: number, rotYDeg: number): THREE.Vector3 {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotXDeg * Math.PI / 180, rotYDeg * Math.PI / 180, 0, 'YXZ'));
    return new THREE.Vector3(0, 0, -1).applyQuaternion(q.invert());
}

test('the rotation turns the chosen direction to face the plate', () => {
    for (const d of [[0, 0, -1], [0.5, 0.2, -0.8], [-0.6, 0.6, -0.5], [0.3, -0.9, -0.2]]) {
        const down = new THREE.Vector3(...d).normalize();
        const { rotXDeg, rotYDeg } = rotationForDown([down.x, down.y, down.z]);
        assert.ok(downAfter(rotXDeg, rotYDeg).distanceTo(down) < 1e-9, `direction ${d.join(',')}`);
    }
});

test('a standing figure is tilted, base toward the plate', () => {
    const result = suggestMiniatureOrientation({ positions: figure() });
    assert.ok(result);
    assert.ok(result.tiltDeg > 20 && result.tiltDeg < 80, `tilt ${result.tiltDeg}`);
    assert.ok(result.suggestedCost < result.baselineCost, 'better than printing it upright');
    assert.ok(downAfter(result.rotXDeg, result.rotYDeg).z < 0, 'the base side still faces the plate');
});

test('a figure lying head down is never left that way', () => {
    const flipped = figure();
    for (let i = 0; i < flipped.length; i += 3) {
        flipped[i + 1] = -flipped[i + 1];
        flipped[i + 2] = -flipped[i + 2];
    }
    const result = suggestMiniatureOrientation({ positions: flipped });
    assert.ok(result);
    assert.ok(result.tiltDeg <= 80.5, `stays within 80° of how it stands now (tilt ${result.tiltDeg})`);
});

test('painted blockers turn the figure so the painted area no longer faces the plate', () => {
    // A round head always has some face toward the plate, whatever the lean.
    const head = new THREE.SphereGeometry(4, 48, 24).translate(0, 0, 31).toNonIndexed().getAttribute('position').array as Float32Array;
    const body = figure();
    const positions = new Float32Array(body.length + head.length);
    positions.set(body, 0);
    positions.set(head, body.length);
    const free = suggestMiniatureOrientation({ positions });
    assert.ok(free);
    const freeDown = downAfter(free.rotXDeg, free.rotYDeg);
    // Paint the part of the head that faces the plate in the free pick.
    const normal = (t: number) => {
        const p = (k: number) => new THREE.Vector3(positions[t * 9 + k * 3], positions[t * 9 + k * 3 + 1], positions[t * 9 + k * 3 + 2]);
        return new THREE.Vector3().subVectors(p(1), p(0)).cross(new THREE.Vector3().subVectors(p(2), p(0))).normalize();
    };
    const blocked = new Set<number>();
    for (let t = body.length / 9; t < positions.length / 9; t++) if (normal(t).dot(freeDown) > 0.5) blocked.add(t);
    assert.ok(blocked.size > 0);
    const avoided = suggestMiniatureOrientation({ positions }, blocked);
    assert.ok(avoided);
    const avoidedDown = downAfter(avoided.rotXDeg, avoided.rotYDeg);
    assert.ok(avoidedDown.dot(freeDown) < Math.cos(10 * Math.PI / 180), 'the pick moved away from the painted area');
    assert.ok(avoidedDown.z < 0, 'base still toward the plate');
});

test('the scoring copy is smaller and maps back to source triangles', () => {
    const positions = figure();
    const sourceCount = positions.length / 9;
    const simplified = simplifyForScoring({ positions }, 1);
    const kept = simplified.index.length / 3;
    assert.ok(kept > 0 && kept < sourceCount, `${kept} of ${sourceCount}`);
    assert.equal(simplified.sourceTriangle.length, kept);
    assert.ok(simplified.sourceTriangle.every((t) => t < sourceCount));
});
