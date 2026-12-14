/**
 * D&D species heights, for checking that a miniature is the right scale for
 * its base. Heights are the "Size" lines of the D&D 2024 Basic Rules (Character
 * Origins, Species Descriptions). Aasimar is in the 2024 Player's Handbook but
 * not in the Basic Rules, so it is not listed.
 *
 * 28 mm scale: a 6 ft human stands about 30 mm to the top of the head, which is
 * 5 mm per foot (the same ratio as a 25 mm base for a 5 ft square).
 */

export const MM_PER_FOOT = 5;

export type SpeciesId =
  | 'dragonborn' | 'dwarf' | 'elf' | 'gnome' | 'goliath'
  | 'halfling' | 'human' | 'orc' | 'tiefling';

export type SpeciesHeight = {
  /** Unique per entry: species plus size where the species offers both. */
  id: string;
  species: SpeciesId;
  size: 'medium' | 'small';
  minFt: number;
  maxFt: number;
};

export const SPECIES_HEIGHTS: readonly SpeciesHeight[] = [
  { id: 'dragonborn', species: 'dragonborn', size: 'medium', minFt: 5, maxFt: 7 },
  { id: 'dwarf', species: 'dwarf', size: 'medium', minFt: 4, maxFt: 5 },
  { id: 'elf', species: 'elf', size: 'medium', minFt: 5, maxFt: 6 },
  { id: 'gnome', species: 'gnome', size: 'small', minFt: 3, maxFt: 4 },
  { id: 'goliath', species: 'goliath', size: 'medium', minFt: 7, maxFt: 8 },
  { id: 'halfling', species: 'halfling', size: 'small', minFt: 2, maxFt: 3 },
  { id: 'human-medium', species: 'human', size: 'medium', minFt: 4, maxFt: 7 },
  { id: 'human-small', species: 'human', size: 'small', minFt: 2, maxFt: 4 },
  { id: 'orc', species: 'orc', size: 'medium', minFt: 6, maxFt: 7 },
  { id: 'tiefling-medium', species: 'tiefling', size: 'medium', minFt: 4, maxFt: 7 },
  { id: 'tiefling-small', species: 'tiefling', size: 'small', minFt: 3, maxFt: 4 },
];

export type HeightCheck = {
  minMm: number;
  maxMm: number;
  fits: boolean;
  /** Uniform scale that brings the model to the middle of the range. */
  scaleToFit: number;
};

/**
 * Compares a model's standing height (lowest to highest point, without a base)
 * with the species' range at 28 mm scale. A raised weapon or tall hat counts
 * towards the height, so a sculpt slightly over the range can still be right.
 */
export function checkSpeciesHeight(heightMm: number, species: SpeciesHeight): HeightCheck {
  const minMm = species.minFt * MM_PER_FOOT;
  const maxMm = species.maxFt * MM_PER_FOOT;
  const fits = heightMm >= minMm && heightMm <= maxMm;
  const target = (minMm + maxMm) / 2;
  return { minMm, maxMm, fits, scaleToFit: heightMm > 0 ? target / heightMm : 1 };
}
