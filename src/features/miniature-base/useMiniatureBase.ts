import React from 'react';
import { msg } from '@lingui/core/macro';

import { preserveModelBottom } from '@/features/scene/selectionLiftDrop';
import type { useSceneCollectionManager } from '@/features/scene/useSceneCollectionManager';
import type { useTransformManager } from '@/features/transform/useTransformManager';
import { joinBaseToModel, type MiniatureBaseSize } from './miniatureBase';

export const ADD_MINIATURE_BASE_LABEL = msg({ message: 'Add miniature base', context: 'Undo history entry' });

type Params = {
  scene: ReturnType<typeof useSceneCollectionManager>;
  transformMgr: ReturnType<typeof useTransformManager>;
  /** Page guard that stops the transform persistence bridge writing a stale transform back. */
  suppressTransformPersistenceCycles: (cycles?: number) => void;
};

/**
 * Scene glue for the Miniature Base panel: joins the base to the model as one
 * history step, then keeps the transform manager in step with the new pose
 * (the same way the Mirror tool lands a baked geometry).
 */
export function useMiniatureBase({ scene, transformMgr, suppressTransformPersistenceCycles }: Params) {
  const addBase = React.useCallback((modelId: string, size: MiniatureBaseSize): boolean => {
    const model = scene.models.find((m) => m.id === modelId);
    if (!model) return false;

    const joined = joinBaseToModel({ geometry: model.geometry.geometry, transform: model.transform }, size);
    const applied = scene.replaceModelGeometry(modelId, joined.geometry, ADD_MINIATURE_BASE_LABEL, {
      transformAfter: joined.transform,
      historyBefore: { transform: model.transform },
    });
    if (!applied) return false;

    if (scene.activeModelId === modelId) {
      suppressTransformPersistenceCycles(8);
      const { position, rotation, scale } = joined.transform;
      transformMgr.transformHook.setPosition(position.x, position.y, position.z);
      transformMgr.transformHook.setRotation(rotation.x, rotation.y, rotation.z);
      transformMgr.transformHook.setScale(scale.x, scale.y, scale.z);
    }
    return true;
  }, [scene, suppressTransformPersistenceCycles, transformMgr.transformHook]);

  /** Scales the model uniformly by `factor`, keeping its lowest point where it was. */
  const rescale = React.useCallback((modelId: string, factor: number): boolean => {
    const model = scene.models.find((m) => m.id === modelId);
    if (!model || !Number.isFinite(factor) || factor <= 0) return false;

    const next = preserveModelBottom(model, {
      position: model.transform.position.clone(),
      rotation: model.transform.rotation.clone(),
      scale: model.transform.scale.clone().multiplyScalar(factor),
    });
    const result = scene.updateModelTransforms([{ id: modelId, transform: next }]);
    if (!result.updated) return false;

    if (scene.activeModelId === modelId) {
      suppressTransformPersistenceCycles();
      transformMgr.transformHook.setPosition(next.position.x, next.position.y, next.position.z);
      transformMgr.transformHook.setRotation(next.rotation.x, next.rotation.y, next.rotation.z);
      transformMgr.transformHook.setScale(next.scale.x, next.scale.y, next.scale.z);
    }
    return true;
  }, [scene, suppressTransformPersistenceCycles, transformMgr.transformHook]);

  return { addBase, rescale };
}
