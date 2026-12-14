import assert from 'node:assert/strict';
import test from 'node:test';

import { checkSpeciesHeight, MM_PER_FOOT, SPECIES_HEIGHTS } from '@/features/miniature-base/speciesScale';

const byId = (id: string) => {
  const entry = SPECIES_HEIGHTS.find((candidate) => candidate.id === id);
  assert.ok(entry, id);
  return entry;
};

test('a 6 ft human is about 30 mm tall at 28 mm scale', () => {
  assert.equal(6 * MM_PER_FOOT, 30);
  const check = checkSpeciesHeight(30, byId('human-medium'));
  assert.equal(check.fits, true);
  assert.equal(check.minMm, 20);
  assert.equal(check.maxMm, 35);
});

test('a sculpt outside the range does not fit, and scaling lands it mid-range', () => {
  const dwarf = byId('dwarf'); // 4-5 ft: 20-25 mm
  const tooTall = checkSpeciesHeight(37.5, dwarf);
  assert.equal(tooTall.fits, false);
  assert.ok(Math.abs(37.5 * tooTall.scaleToFit - 22.5) < 1e-9);

  const tooShort = checkSpeciesHeight(10, byId('goliath')); // 35-40 mm
  assert.equal(tooShort.fits, false);
  assert.ok(Math.abs(10 * tooShort.scaleToFit - 37.5) < 1e-9);
});

test('every entry has a sensible range and a unique id', () => {
  const ids = new Set(SPECIES_HEIGHTS.map((entry) => entry.id));
  assert.equal(ids.size, SPECIES_HEIGHTS.length);
  for (const entry of SPECIES_HEIGHTS) {
    assert.ok(entry.minFt > 0 && entry.maxFt > entry.minFt, entry.id);
  }
});
