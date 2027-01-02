import { describe, expect, it } from 'vitest';
import type { Frame } from '@/components/streetGeo';
import { overpassQuery } from './overpass';
import { processPiece } from './parse';
import { lookAt } from './region';
import { unit } from './rules';
import { SPECIES, TREE_TAG, type Species, chooseSpecies, isPalm, treeTag } from './species';

const shares = (look: 'tropical' | 'northAmerica' | 'temperate', where: 'street' | 'wood', tag: number = TREE_TAG.none) => {
  const n = new Map<Species, number>();
  for (let i = 0; i < 4000; i++) {
    const s = chooseSpecies(tag, look, unit(i, 100), where);
    n.set(s, (n.get(s) ?? 0) + 1 / 4000);
  }
  return n;
};
const palms = (m: Map<Species, number>) => [...m].filter(([s]) => isPalm(s)).reduce((a, [, v]) => a + v, 0);

describe('what a tree\'s tags say', () => {
  it.each([
    [{ leaf_type: 'palm' }, TREE_TAG.palm],
    [{ genus: 'Phoenix' }, TREE_TAG.palm],
    [{ species: 'Phoenix sylvestris' }, TREE_TAG.palm],
    [{ 'species:en': 'Date Palm' }, TREE_TAG.palm],
    [{ species: 'Cocos nucifera' }, TREE_TAG.coconut],
    [{ species: 'coconut' }, TREE_TAG.coconut],
    [{ 'species:en': 'Coconut palm' }, TREE_TAG.coconut],
    [{ genus: 'Borassus' }, TREE_TAG.palmyra],
    [{ 'species:en': 'Palmyra palm' }, TREE_TAG.palmyra],
    [{ leaf_type: 'needleleaved' }, TREE_TAG.conifer],
    [{ genus: 'Picea' }, TREE_TAG.conifer],
    [{ leaf_type: 'broadleaved' }, TREE_TAG.broadleaf],
    // A maple whose name only looks like a palm's.
    [{ species: 'Acer palmatum' }, TREE_TAG.broadleaf],
    [{}, TREE_TAG.none],
  ] as [Record<string, string>, number][])('%j', (tags, want) => {
    expect(treeTag(tags)).toBe(want);
  });

  it('comes with the trees of a downloaded piece, single ones and rows', () => {
    const frame = { lat0: 10, lon0: 20, kx: 109000, kz: 111195 } as unknown as Frame;
    expect(overpassQuery({ south: 1, west: 2, north: 3, east: 4 })).toContain('node["natural"="tree"]');
    const piece = processPiece(
      { elements: [
        { type: 'node', id: 1, lat: 10, lon: 20, tags: { natural: 'tree', genus: 'Cocos' } },
        { type: 'node', id: 2, lat: 10, lon: 20, tags: { natural: 'tree' } },
        { type: 'way', id: 3, tags: { natural: 'tree_row', leaf_type: 'needleleaved' }, geometry: [{ lat: 10, lon: 20 }, { lat: 10.0002, lon: 20 }] },
      ] },
      { frame, index: 0, box: { minX: -100, minZ: -100, maxX: 100, maxZ: 100 }, route: { within: () => true } } as unknown as Parameters<typeof processPiece>[1],
    );
    const tags = new Set([...piece.trees.id].map((id, i) => `${id >= 1000 ? 'row' : id}:${piece.trees.a[i]}`));
    expect(tags).toEqual(new Set([`1:${TREE_TAG.coconut}`, `2:${TREE_TAG.none}`, `row:${TREE_TAG.conifer}`]));
  });
});

describe('which kind grows where', () => {
  it('mixes palms with leafy trees in the tropics', () => {
    expect(lookAt(13, 80)).toBe('tropical');
    const m = shares('tropical', 'street');
    for (const s of [SPECIES.coconut, SPECIES.palmyra, SPECIES.round, SPECIES.spreading]) expect(m.get(s)!).toBeGreaterThan(0.1);
    expect(palms(m)).toBeGreaterThan(0.35);
    expect(palms(m)).toBeLessThan(0.6);
    expect(m.has(SPECIES.conifer)).toBe(false);
  });
  it('has no palm anywhere else unless the map says so', () => {
    expect(lookAt(44.6, -63.6)).toBe('northAmerica');
    for (const look of ['northAmerica', 'temperate'] as const) {
      for (const where of ['street', 'wood'] as const) {
        const m = shares(look, where);
        expect(palms(m)).toBe(0);
        for (const s of [SPECIES.round, SPECIES.oval, SPECIES.conifer]) expect(m.get(s)!).toBeGreaterThan(0.08);
      }
      for (const tag of [TREE_TAG.palm, TREE_TAG.coconut, TREE_TAG.palmyra]) expect(isPalm(chooseSpecies(tag, look, 0.5))).toBe(true);
    }
  });
  it('goes by the tag before the region', () => {
    for (const look of ['tropical', 'northAmerica', 'temperate'] as const) for (const roll of [0, 0.3, 0.7, 0.999]) {
      expect(chooseSpecies(TREE_TAG.conifer, look, roll)).toBe(SPECIES.conifer);
      expect(chooseSpecies(TREE_TAG.coconut, look, roll)).toBe(SPECIES.coconut);
      expect(chooseSpecies(TREE_TAG.palmyra, look, roll)).toBe(SPECIES.palmyra);
      expect([SPECIES.round, SPECIES.oval, SPECIES.spreading] as number[]).toContain(chooseSpecies(TREE_TAG.broadleaf, look, roll));
    }
  });
  it('puts bushes only in woods: a tree on the map is a tree', () => {
    for (const look of ['tropical', 'northAmerica', 'temperate'] as const) {
      expect(shares(look, 'street').has(SPECIES.bush)).toBe(false);
      expect(shares(look, 'wood').get(SPECIES.bush)!).toBeGreaterThan(0.1);
    }
  });
});
