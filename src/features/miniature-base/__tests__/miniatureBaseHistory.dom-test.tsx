import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import test from 'node:test';
import { useEffect } from 'react';
import { MINIATURE_BASE_SIZES } from '@/features/miniature-base/miniatureBase';
import { useMiniatureBase } from '@/features/miniature-base/useMiniatureBase';
import { useSceneCollectionManager } from '@/features/scene/useSceneCollectionManager';
import { useTransformManager } from '@/features/transform/useTransformManager';
import { clearHistory, getUndoCount, redo, undo } from '@/history/historyStore';
import { renderWithProviders, settle } from '@/utils/__tests__/helpers/renderDom';

type Scene = ReturnType<typeof useSceneCollectionManager>;
type MiniatureBase = ReturnType<typeof useMiniatureBase>;

/** A 10 mm cube standing in for a miniature's feet. */
const CUBE_STL = `solid cube
${[
  [[0, 0, 0], [10, 0, 0], [10, 10, 0]], [[0, 0, 0], [10, 10, 0], [0, 10, 0]],
  [[0, 0, 10], [10, 10, 10], [10, 0, 10]], [[0, 0, 10], [0, 10, 10], [10, 10, 10]],
  [[0, 0, 0], [10, 0, 10], [10, 0, 0]], [[0, 0, 0], [0, 0, 10], [10, 0, 10]],
  [[0, 10, 0], [10, 10, 0], [10, 10, 10]], [[0, 10, 0], [10, 10, 10], [0, 10, 10]],
  [[0, 0, 0], [0, 10, 0], [0, 10, 10]], [[0, 0, 0], [0, 10, 10], [0, 0, 10]],
  [[10, 0, 0], [10, 10, 10], [10, 10, 0]], [[10, 0, 0], [10, 0, 10], [10, 10, 10]],
].map((tri) => `facet normal 0 0 0
outer loop
${tri.map((v) => `vertex ${v.join(' ')}`).join('\n')}
endloop
endfacet`).join('\n')}
endsolid cube
`;

// The importer reads the dropped file back through a `blob:` URL, which happy-dom's fetch
// refuses; the URL is Node's, so Node can resolve it.
const domFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const blob = url.startsWith('blob:') ? resolveObjectURL(url) : undefined;
  return blob ? new Response(await blob.arrayBuffer()) : domFetch(input, init);
}) as typeof fetch;

type Mounted = { scene: Scene; miniatureBase: MiniatureBase };

function Probe({ onRender }: { onRender: (mounted: Mounted) => void }) {
  const scene = useSceneCollectionManager();
  const transformMgr = useTransformManager({ geom: scene.geom });
  const miniatureBase = useMiniatureBase({ scene, transformMgr, suppressTransformPersistenceCycles: () => {} });
  useEffect(() => {
    onRender({ scene, miniatureBase });
  });
  return null;
}

async function waitFor(condition: () => boolean, label: string, timeoutMs = 10_000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) assert.fail(`timed out waiting for ${label}`);
    await settle(20);
  }
}

test('adding a base is one undo step back to the bare model', async () => {
  let mounted: Mounted | null = null;
  const tree = await renderWithProviders(<Probe onRender={(next) => { mounted = next; }} />);
  const current = () => {
    assert.ok(mounted, 'hooks mounted');
    return mounted;
  };
  try {
    await current().scene.loadFiles([new File([CUBE_STL], 'cube.stl', { type: 'model/stl' })]);
    await waitFor(() => current().scene.models.length === 1, 'the cube to load');
    const modelId = current().scene.models[0].id;
    current().scene.setActiveModelId(modelId);
    await settle(50);
    const model = () => current().scene.models[0];
    const pose = () => {
      const { position, rotation, scale } = model().transform;
      return [position.toArray(), rotation.toArray().slice(0, 3), scale.toArray()].flat().map((v) => Math.round(Number(v) * 1e6) / 1e6);
    };

    current().scene.renameModel(modelId, 'Renamed');
    await settle(20);
    clearHistory();
    current().scene.renameModel(modelId, 'Renamed again');
    await settle(20);
    const geometryBefore = model().geometry.geometry;
    const poseBefore = pose();
    const trianglesBefore = model().polygonCount;

    assert.equal(current().miniatureBase.addBase(modelId, MINIATURE_BASE_SIZES[0]), true);
    await settle(20);
    const geometryAfter = model().geometry.geometry;
    const poseAfter = pose();
    assert.notEqual(geometryAfter, geometryBefore, 'the base is joined into the model');
    assert.ok(model().polygonCount > trianglesBefore, 'the joined mesh has the base triangles');
    assert.ok(model().geometry.size.x > 24.9, 'the model is now as wide as a 25 mm base');
    assert.equal(getUndoCount(), 2, 'the rename and the base');

    undo();
    await settle(20);
    assert.equal(model().geometry.geometry, geometryBefore, 'undo restores the bare geometry');
    assert.deepEqual(pose(), poseBefore, 'undo restores the transform');
    assert.equal(model().name, 'Renamed again', 'the step before the base is untouched');

    redo();
    await settle(20);
    assert.equal(model().geometry.geometry, geometryAfter);
    assert.deepEqual(pose(), poseAfter);

    // Rescaling to a species height doubles the size, keeps the feet down, and undoes in one step.
    const undoCountBefore = getUndoCount();
    const bottom = () => model().transform.position.z - (model().geometry.size.z * model().transform.scale.z) / 2;
    const bottomBefore = bottom();
    assert.equal(current().miniatureBase.rescale(modelId, 2), true);
    await settle(20);
    assert.ok(Math.abs(model().transform.scale.x - 2) < 1e-9, 'scaled uniformly');
    assert.ok(Math.abs(bottom() - bottomBefore) < 1e-6, 'the feet stay where they were');
    assert.equal(getUndoCount(), undoCountBefore + 1, 'the rescale is one step');
    undo();
    await settle(20);
    assert.deepEqual(pose(), poseAfter, 'undo restores the size');
  } finally {
    await tree.unmount();
  }
});
