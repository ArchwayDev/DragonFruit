"use client";

import React from 'react';
import { useLingui } from '@lingui/react';
import type { I18n, MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { Button, Card, CardHeader, Select } from '@/components/atoms';
import { PanelCollapseToggle } from '@/components/atoms/PanelCollapseToggle';
import { useFloatingPanelCollapse } from '@/components/layout/FloatingPanelStack';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { getUnappliedModifiers } from '@/features/mesh-modifiers/unappliedModifiers';
import type { ModelMeshModifiers } from '@/features/mesh-modifiers/types';
import type { ModelTransform } from '@/hooks/useModelTransform';
import { getSupportsForModel } from '@/supports/PlacementLogic/SupportModelLinker';
import { getSnapshot, subscribe } from '@/supports/state';
import * as THREE from 'three';
import { quaternionFromGlobalEuler } from '@/utils/rotation';
import {
  analyzeModelBottom,
  MINIATURE_BASE_SIZES,
  suggestBaseSize,
  worldTrianglePositions,
  type MiniatureBaseSizeId,
  type ModelBottomAnalysis,
} from './miniatureBase';
import { checkSpeciesHeight, SPECIES_HEIGHTS, type SpeciesId } from './speciesScale';

/** Module-level labels (React Compiler must not rename Lingui locals). */
const TITLE = msg`Miniature Base`;
const ADD_BASE = msg`Add Base`;
const ADD_BASE_HINT = msg`Joins a bevelled base under the model's feet, as one piece. Undo reverts it.`;
const CHECKING = msg`Checking the model…`;
const NO_BASE = msg`No base found. Suggested size is selected.`;
const HAS_SUPPORTS = msg`Remove this model's supports first: add the base, then support it.`;
const HAS_MODIFIERS = msg`Apply or clear holes and hollowing before adding a base.`;
const TILTED_STATUS = msg`The model is tilted, so its base can't be checked.`;
const IS_TILTED = msg`Reset Rotation first: add the base while the figure stands upright, then orient it.`;

/** Whether the model's up axis leans more than 1° (a turn about the vertical alone is fine). */
function isTilted(rotation: THREE.Euler): boolean {
  const up = new THREE.Vector3(0, 0, 1).applyQuaternion(quaternionFromGlobalEuler(rotation));
  return up.z < Math.cos(Math.PI / 180);
}
const SIZE_NAMES: Record<MiniatureBaseSizeId, MessageDescriptor> = {
  medium: msg({ message: 'Medium', context: 'D&D creature size' }),
  large: msg({ message: 'Large', context: 'D&D creature size' }),
  huge: msg({ message: 'Huge', context: 'D&D creature size' }),
  gargantuan: msg({ message: 'Gargantuan', context: 'D&D creature size' }),
};

const SPECIES_NONE = msg`Species: not set (no height check)`;
const SMALL = msg({ message: 'Small', context: 'D&D creature size' });
const SPECIES_HINT = msg`Checks the model's height against the D&D 2024 species range at 28 mm scale (5 mm per foot). Raised weapons and hats count towards the height.`;
const SPECIES_NAMES: Record<SpeciesId, MessageDescriptor> = {
  dragonborn: msg({ message: 'Dragonborn', context: 'D&D species' }),
  dwarf: msg({ message: 'Dwarf', context: 'D&D species' }),
  elf: msg({ message: 'Elf', context: 'D&D species' }),
  gnome: msg({ message: 'Gnome', context: 'D&D species' }),
  goliath: msg({ message: 'Goliath', context: 'D&D species' }),
  halfling: msg({ message: 'Halfling', context: 'D&D species' }),
  human: msg({ message: 'Human', context: 'D&D species' }),
  orc: msg({ message: 'Orc', context: 'D&D species' }),
  tiefling: msg({ message: 'Tiefling', context: 'D&D species' }),
};
/** Species with both sizes show the size in the list. */
const DUAL_SIZE_SPECIES = new Set(SPECIES_HEIGHTS.filter((e) => e.size === 'small').map((e) => e.species)
  .filter((species) => SPECIES_HEIGHTS.some((e) => e.species === species && e.size === 'medium')));

/** The species picked last, kept while the app runs so the next model starts with it. */
let lastSpeciesId = '';

function speciesOptionText(i18n: I18n, species: string, size: string): string {
  return i18n._(msg`${species} (${size})`);
}

function heightFitsText(i18n: I18n, height: string, range: string): string {
  return i18n._(msg`Height ${height}: fits (${range}).`);
}

function heightOffText(i18n: I18n, height: string, range: string): string {
  return i18n._(msg`Height ${height}: expected ${range}.`);
}

function scaleToText(i18n: I18n, target: string): string {
  return i18n._(msg`Scale to ${target}`);
}

function rangeText(i18n: I18n, min: string, max: string): string {
  return i18n._(msg({ message: `${min}–${max}`, context: 'Range of heights' }));
}

function existingBaseText(i18n: I18n, size: string): string {
  return i18n._(msg`Already on a ${size} base.`);
}

function sizeOptionText(i18n: I18n, name: string, diameter: string): string {
  return i18n._(msg`${name} · ${diameter}`);
}

export type MiniatureBasePanelModel = {
  id: string;
  geometry: { geometry: THREE.BufferGeometry };
  transform: ModelTransform;
  meshModifiers?: ModelMeshModifiers;
};

export type MiniatureBasePanelProps = {
  model: MiniatureBasePanelModel;
  onAddBase: (modelId: string, sizeId: MiniatureBaseSizeId) => void;
  /** Uniform rescale keeping the model's feet in place. */
  onRescale: (modelId: string, factor: number) => void;
};

export function MiniatureBasePanel({ model, onAddBase, onRescale }: MiniatureBasePanelProps) {
  const { i18n } = useLingui();
  const fmt = useLocaleFormat();
  const [expanded, setExpanded] = useFloatingPanelCollapse(true);
  const [analysis, setAnalysis] = React.useState<ModelBottomAnalysis | null>(null);
  const [sizeId, setSizeId] = React.useState<MiniatureBaseSizeId>('medium');
  const [speciesId, setSpeciesIdState] = React.useState(lastSpeciesId);
  const species = SPECIES_HEIGHTS.find((entry) => entry.id === speciesId) ?? null;
  const setSpeciesId = (id: string) => {
    lastSpeciesId = id;
    setSpeciesIdState(id);
    // Small and Medium creatures both stand on the 25 mm base.
    if (id) setSizeId('medium');
  };
  const supportState = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const geometry = model.geometry.geometry;
  const { transform } = model;
  // Large meshes take a moment, so measure after the panel has painted.
  React.useEffect(() => {
    setAnalysis(null);
    const timer = window.setTimeout(() => {
      const next = analyzeModelBottom(worldTrianglePositions({ geometry, transform }));
      setAnalysis(next);
      setSizeId(lastSpeciesId ? 'medium' : suggestBaseSize(next).id);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [geometry, transform]);

  const hasSupports = Object.values(getSupportsForModel(supportState, model.id)).some((ids) => ids.length > 0);
  const unapplied = getUnappliedModifiers(model.meshModifiers);
  const hasModifiers = unapplied.holePunches || unapplied.hollowing;

  // A tilted model (e.g. after Auto Orientation) has no flat bottom to read, and a base
  // added now would sit flat under the tilt: the base goes on the upright figure.
  const tilted = isTilted(transform.rotation);

  let status: string;
  if (tilted) status = i18n._(TILTED_STATUS);
  else if (!analysis) status = i18n._(CHECKING);
  else if (analysis.existingBase) {
    status = existingBaseText(i18n, fmt.quantity(Math.max(analysis.existingBase.widthMm, analysis.existingBase.depthMm), 0, 'mm'));
  } else status = i18n._(NO_BASE);

  const blocked = hasSupports ? i18n._(HAS_SUPPORTS) : (hasModifiers ? i18n._(HAS_MODIFIERS) : (tilted ? i18n._(IS_TILTED) : null));
  const canAdd = Boolean(analysis) && !blocked;

  // The height check is for a bare, upright model: a base or a tilt would change the height.
  const heightCheck = analysis && species && !analysis.existingBase && !tilted
    ? { height: analysis.maxZ - analysis.minZ, ...checkSpeciesHeight(analysis.maxZ - analysis.minZ, species) }
    : null;
  const heightLine = heightCheck
    ? (heightCheck.fits ? heightFitsText : heightOffText)(
      i18n,
      fmt.quantity(heightCheck.height, 1, 'mm'),
      rangeText(i18n, fmt.fixed(heightCheck.minMm, 0), fmt.quantity(heightCheck.maxMm, 0, 'mm')),
    )
    : null;

  return (
    <Card>
      <CardHeader
        left={(
          <>
            <PanelCollapseToggle expanded={expanded} onToggle={() => setExpanded((prev) => !prev)} />
            <h3 className="text-sm font-semibold" style={{ color: 'var(--text-strong)' }}>{i18n._(TITLE)}</h3>
          </>
        )}
      />

      {expanded && (
        <div className="px-2.5 pb-3 space-y-2.5">
          <p className="text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>{status}</p>
          <Select
            style={{ textAlign: 'center', background: 'var(--surface-1)' }}
            value={speciesId}
            onChange={(e) => setSpeciesId(e.target.value)}
            disabled={!analysis}
            title={i18n._(SPECIES_HINT)}
          >
            <option value="">{i18n._(SPECIES_NONE)}</option>
            {SPECIES_HEIGHTS.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {DUAL_SIZE_SPECIES.has(entry.species)
                  ? speciesOptionText(i18n, i18n._(SPECIES_NAMES[entry.species]), i18n._(entry.size === 'small' ? SMALL : SIZE_NAMES.medium))
                  : i18n._(SPECIES_NAMES[entry.species])}
              </option>
            ))}
          </Select>
          {heightCheck && heightLine && (
            <div className="flex items-center gap-1.5">
              <p
                className="flex-1 text-[11px] leading-snug"
                style={{ color: heightCheck.fits ? 'var(--text-muted)' : '#fbbf24' }}
              >
                {heightLine}
              </p>
              {!heightCheck.fits && (
                <Button
                  type="button"
                  onClick={() => onRescale(model.id, heightCheck.scaleToFit)}
                  disabled={Boolean(blocked)}
                  variant="secondary"
                  size="auto"
                  className="!h-7 px-2 text-[11px] disabled:opacity-50"
                >
                  {scaleToText(i18n, fmt.quantity(heightCheck.height * heightCheck.scaleToFit, 1, 'mm'))}
                </Button>
              )}
            </div>
          )}
          <Select
            style={{ textAlign: 'center', background: 'var(--surface-1)' }}
            value={sizeId}
            onChange={(e) => setSizeId(e.target.value as MiniatureBaseSizeId)}
            disabled={!analysis}
          >
            {MINIATURE_BASE_SIZES.map((size) => (
              <option key={size.id} value={size.id}>
                {sizeOptionText(i18n, i18n._(SIZE_NAMES[size.id]), fmt.quantity(size.diameterMm, 0, 'mm'))}
              </option>
            ))}
          </Select>
          <Button
            type="button"
            onClick={() => onAddBase(model.id, sizeId)}
            disabled={!canAdd}
            size="auto"
            className="w-full !h-8 text-[11px] disabled:opacity-50"
            title={i18n._(ADD_BASE_HINT)}
            style={{
              borderColor: 'var(--accent)',
              background: 'color-mix(in srgb, var(--accent), var(--surface-0) 86%)',
              color: 'var(--accent)',
            }}
          >
            {i18n._(ADD_BASE)}
          </Button>
          {blocked && (
            <p className="text-[11px]" style={{ color: '#f87171' }}>{blocked}</p>
          )}
        </div>
      )}
    </Card>
  );
}
