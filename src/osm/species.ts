import type { LookKind } from './region';

/**
 * Which kind of tree stands where: what the map says when it says anything, and otherwise a mix that
 * suits the region. Always the same for the same tree.
 */

/** What a tree's tags say, kept with its position (PointSet.a). 0 when they say nothing. */
export const TREE_TAG = { none: 0, broadleaf: 1, conifer: 2, palm: 3, coconut: 4, palmyra: 5 } as const;

const CONIFERS = /\b(picea|abies|pinus|larix|tsuga|pseudotsuga|cedrus|thuja|juniperus|cupressus|taxus|sequoia\w*|metasequoia|chamaecyparis|araucaria|spruce|fir|pine|larch|hemlock|cedar|cypress|juniper|yew)\b/;

export function treeTag(t: Record<string, string>): number {
  const names = ['species', 'genus', 'taxon', 'species:en', 'genus:en', 'taxon:en'].map((k) => t[k] ?? '').join(' ').toLowerCase();
  if (/borassus|palmyra/.test(names)) return TREE_TAG.palmyra;
  if (/coconut|\bcocos\b/.test(names)) return TREE_TAG.coconut;
  if (t.leaf_type === 'palm' || /palm(?!at)|\bphoenix\b/.test(names)) return TREE_TAG.palm;
  if (t.leaf_type === 'needleleaved' || CONIFERS.test(names)) return TREE_TAG.conifer;
  return t.leaf_type === 'broadleaved' || names.trim() ? TREE_TAG.broadleaf : TREE_TAG.none;
}

export const SPECIES = { round: 0, oval: 1, conifer: 2, bush: 3, coconut: 4, palmyra: 5, spreading: 6 } as const;
export type Species = (typeof SPECIES)[keyof typeof SPECIES];
export const SPECIES_COUNT = 7;
export const isPalm = (s: number): boolean => s === SPECIES.coconut || s === SPECIES.palmyra;

type Mix = readonly (readonly [species: Species, share: number])[];
/** Shares add up to 1. `round` and `spreading` stand for neem and rain trees in the tropics. */
const MIX: Record<LookKind, { street: Mix; wood: Mix }> = {
  tropical: {
    street: [[SPECIES.coconut, 0.3], [SPECIES.palmyra, 0.17], [SPECIES.round, 0.33], [SPECIES.spreading, 0.2]],
    wood: [[SPECIES.coconut, 0.16], [SPECIES.palmyra, 0.12], [SPECIES.round, 0.32], [SPECIES.spreading, 0.16], [SPECIES.bush, 0.24]],
  },
  northAmerica: {
    street: [[SPECIES.round, 0.46], [SPECIES.oval, 0.38], [SPECIES.conifer, 0.16]],
    wood: [[SPECIES.round, 0.24], [SPECIES.oval, 0.2], [SPECIES.conifer, 0.36], [SPECIES.bush, 0.2]],
  },
  temperate: {
    street: [[SPECIES.round, 0.5], [SPECIES.oval, 0.38], [SPECIES.conifer, 0.12]],
    wood: [[SPECIES.round, 0.32], [SPECIES.oval, 0.24], [SPECIES.conifer, 0.22], [SPECIES.bush, 0.22]],
  },
};

/** One kind out of a mix; `roll` is 0..1. With `only`, out of those kinds alone. */
function pick(mix: Mix, roll: number, only?: (s: Species) => boolean): Species {
  const from = only ? mix.filter(([s]) => only(s)) : mix;
  let left = roll * from.reduce((a, [, w]) => a + w, 0);
  for (const [s, w] of from) if ((left -= w) < 0) return s;
  return from[from.length - 1]![0];
}

const leafy = (s: Species) => s === SPECIES.round || s === SPECIES.oval || s === SPECIES.spreading;

/** The kind of a tree with these tags in this region; `roll` (0..1) is the tree's own number. Bushes only grow in woods: a mapped tree is a tree. */
export function chooseSpecies(tag: number, look: LookKind, roll: number, where: 'street' | 'wood' = 'street'): Species {
  const mix = MIX[look][where];
  switch (tag) {
    case TREE_TAG.coconut:
      return SPECIES.coconut;
    case TREE_TAG.palmyra:
      return SPECIES.palmyra;
    case TREE_TAG.palm:
      return look === 'tropical' ? pick(mix, roll, isPalm) : SPECIES.coconut;
    case TREE_TAG.conifer:
      return SPECIES.conifer;
    case TREE_TAG.broadleaf:
      return pick(mix, roll, leafy);
    default:
      return pick(mix, roll);
  }
}
