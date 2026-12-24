import { describe, expect, it } from 'vitest';
import {
  FLOOR_M,
  KIND,
  MATERIAL,
  ROOF,
  chooseRoof,
  defaultLevels,
  facadeFor,
  hash32,
  kindCode,
  parseColour,
  parseLength,
  rectangleCorners,
  rectangleShortSide,
  resolveHeights,
  roofCode,
  unit,
} from './rules';

const height = (over: Partial<Parameters<typeof resolveHeights>[0]> = {}) =>
  ({ id: 1, kind: KIND.yes, height: NaN, minHeight: NaN, levels: NaN, minLevel: NaN, dense: false, ...over });

describe('tag values', () => {
  it('reads lengths in metres and feet', () => {
    expect(parseLength('12')).toBe(12);
    expect(parseLength('12.5 m')).toBe(12.5);
    expect(parseLength('12,5')).toBe(12.5);
    expect(parseLength('40 ft')).toBeCloseTo(12.192);
    expect(parseLength("40'")).toBeCloseTo(12.192);
    expect(parseLength('tall')).toBeNaN();
    expect(parseLength(undefined)).toBeNaN();
  });

  it('reads colours', () => {
    expect(parseColour('#ff8800')).toBe(0xff8800);
    expect(parseColour('#f80')).toBe(0xff8800);
    expect(parseColour('White')).toBe(0xffffff);
    expect(parseColour('light blue')).toBe(parseColour('lightblue'));
    expect(parseColour('plaid')).toBe(-1);
  });

  it('maps building kinds', () => {
    expect(kindCode('house')).toBe(KIND.house);
    expect(kindCode('semidetached_house')).toBe(KIND.semidetached);
    expect(kindCode('yes')).toBe(KIND.yes);
    expect(kindCode('something-new')).toBe(KIND.yes);
    expect(roofCode('gabled')).toBe(ROOF.gabled);
    expect(roofCode('dome')).toBe(ROOF.other);
    expect(roofCode(undefined)).toBe(ROOF.unknown);
  });
});

describe('heights', () => {
  it('uses the height tag, less a pitched roof which it includes', () => {
    expect(resolveHeights(height({ height: 12 }), 0).wallTop).toBe(12);
    expect(resolveHeights(height({ height: 12 }), 3).wallTop).toBe(9);
  });

  it('uses floors times 3 m, with the roof on top', () => {
    expect(resolveHeights(height({ levels: 4 }), 2).wallTop).toBe(4 * FLOOR_M);
    expect(resolveHeights(height({ levels: 4 }), 2).rows).toBe(4);
  });

  it('the height tag wins over floors', () => {
    expect(resolveHeights(height({ height: 20, levels: 2 }), 0).wallTop).toBe(20);
  });

  it('starts a building part above the ground when it has a min height or min level', () => {
    expect(resolveHeights(height({ height: 30, minHeight: 12 }), 0)).toMatchObject({ bottom: 12, wallTop: 30 });
    expect(resolveHeights(height({ levels: 6, minLevel: 2 }), 0)).toMatchObject({ bottom: 6, wallTop: 18, rows: 4 });
  });

  it('gives untagged buildings a default for their kind', () => {
    expect(resolveHeights(height({ kind: KIND.shed }), 0).wallTop).toBeCloseTo(2.8, 0);
    expect(resolveHeights(height({ kind: KIND.cathedral }), 0).wallTop).toBeGreaterThan(20);
    const house = resolveHeights(height({ kind: KIND.house }), 0).wallTop;
    expect(house).toBeGreaterThanOrEqual(3);
    expect(house).toBeLessThanOrEqual(6);
  });

  it('gives commercial and office buildings in dense areas 3 or 4 floors, not tiny boxes', () => {
    for (const kind of [KIND.commercial, KIND.office]) {
      for (let id = 1; id <= 60; id++) {
        const lv = defaultLevels(kind, true, id);
        expect([3, 4]).toContain(lv);
        expect(resolveHeights(height({ id, kind, dense: true }), 0).wallTop).toBe(lv * FLOOR_M);
      }
    }
    // Dense areas are never lower than sparse ones for the same building.
    expect(defaultLevels(KIND.yes, true, 7)).toBeGreaterThanOrEqual(defaultLevels(KIND.yes, false, 7));
  });

  it('is the same every time for the same id', () => {
    expect(resolveHeights(height({ id: 987654321, kind: KIND.commercial, dense: true }), 0)).toEqual(
      resolveHeights(height({ id: 987654321, kind: KIND.commercial, dense: true }), 0),
    );
  });
});

describe('roofs', () => {
  const rect: [number, number][] = [[0, 0], [12, 0], [12, 7], [0, 7]];
  const L: [number, number][] = [[0, 0], [12, 0], [12, 4], [5, 4], [5, 9], [0, 9]];
  const house = { id: 5, kind: KIND.house, roofShape: ROOF.unknown, roofLevels: NaN, roofHeight: NaN };

  it('recognises a rectangle, and nothing else', () => {
    expect(rectangleShortSide(rect)).toBe(7);
    expect(rectangleCorners(rect)).not.toBeNull();
    expect(rectangleCorners(L)).toBeNull();
    expect(rectangleShortSide(L)).toBe(0);
    expect(rectangleShortSide([[0, 0], [12, 0], [20, 7], [0, 7]])).toBe(0);
  });

  it('draws a tagged gabled or hipped roof on a rectangle, and flat on anything else', () => {
    const gabled = chooseRoof({ ...house, kind: KIND.commercial, roofShape: ROOF.gabled }, 'northAmerica', 7);
    expect(gabled.shape).toBe('gabled');
    expect(gabled.rise).toBeGreaterThan(1);
    expect(chooseRoof({ ...house, roofShape: ROOF.hipped }, 'temperate', 7).shape).toBe('hipped');
    expect(chooseRoof({ ...house, roofShape: ROOF.gabled }, 'northAmerica', 0).shape).toBe('flat');
    expect(chooseRoof({ ...house, roofShape: ROOF.other }, 'northAmerica', 7).shape).toBe('flat');
    expect(chooseRoof({ ...house, roofShape: ROOF.flat }, 'northAmerica', 7).shape).toBe('flat');
  });

  it('uses a tagged roof height or roof levels for the rise', () => {
    expect(chooseRoof({ ...house, roofShape: ROOF.gabled, roofHeight: 2.5 }, 'temperate', 7).rise).toBe(2.5);
    expect(chooseRoof({ ...house, roofShape: ROOF.gabled, roofLevels: 1 }, 'temperate', 7).rise).toBe(FLOOR_M);
  });

  it('puts pitched roofs on untagged houses in North America and flat roofs in the tropics', () => {
    let pitched = 0;
    for (let id = 1; id <= 100; id++) {
      expect(chooseRoof({ ...house, id }, 'tropical', 7).shape).toBe('flat');
      if (chooseRoof({ ...house, id }, 'northAmerica', 7).shape !== 'flat') pitched++;
    }
    expect(pitched).toBe(100);
    // Other buildings stay flat without a tag.
    expect(chooseRoof({ ...house, kind: KIND.commercial }, 'northAmerica', 7).shape).toBe('flat');
  });
});

describe('colour and material', () => {
  const base = { kind: KIND.house, material: MATERIAL.unknown, colour: -1, roofColour: -1 };

  it('is deterministic: the same building looks the same every time', () => {
    const a = facadeFor({ ...base, id: 123456789012 }, 'northAmerica', 6, 'gabled');
    const b = facadeFor({ ...base, id: 123456789012 }, 'northAmerica', 6, 'gabled');
    expect(a).toEqual(b);
    expect(unit(42, 1)).toBe(unit(42, 1));
    expect(hash32(-77, 3)).toBe(hash32(-77, 3));
  });

  it('never uses Math.random', () => {
    const real = Math.random;
    Math.random = () => {
      throw new Error('Math.random used');
    };
    try {
      expect(() => facadeFor({ ...base, id: 9 }, 'tropical', 6, 'flat')).not.toThrow();
      expect(() => chooseRoof({ id: 9, kind: KIND.house, roofShape: 0, roofLevels: NaN, roofHeight: NaN }, 'northAmerica', 7)).not.toThrow();
    } finally {
      Math.random = real;
    }
  });

  it('varies from building to building', () => {
    const colours = new Set<number>();
    for (let id = 1; id <= 200; id++) colours.add(facadeFor({ ...base, id }, 'northAmerica', 6, 'gabled').wall);
    expect(colours.size).toBeGreaterThan(8);
  });

  it('uses the tagged colour and material when there are some', () => {
    expect(facadeFor({ ...base, id: 1, colour: 0x123456, roofColour: 0x654321 }, 'northAmerica', 6, 'gabled')).toMatchObject({ wall: 0x123456, roof: 0x654321 });
    expect(facadeFor({ ...base, id: 1, material: MATERIAL.brick }, 'tropical', 6, 'flat').material).toBe(MATERIAL.brick);
  });

  it('chooses the palette by region: plaster and concrete in the tropics, brick and siding in North America', () => {
    const materials = (look: 'tropical' | 'northAmerica', kind: number) => {
      const seen = new Set<number>();
      for (let id = 1; id <= 300; id++) seen.add(facadeFor({ ...base, kind, id }, look, 6, 'flat').material);
      return seen;
    };
    const tropics = materials('tropical', KIND.house);
    expect([...tropics].sort()).toEqual([MATERIAL.concrete, MATERIAL.stucco].sort());
    const america = materials('northAmerica', KIND.house);
    expect(america.has(MATERIAL.siding)).toBe(true);
    expect(america.has(MATERIAL.brick)).toBe(true);
    expect(america.has(MATERIAL.concrete)).toBe(false);
  });

  it('paints tropical plaster bright and North American houses in quieter colours', () => {
    const brightness = (rgb: number) => ((rgb >> 16) & 255) * 0.3 + ((rgb >> 8) & 255) * 0.59 + (rgb & 255) * 0.11;
    const mean = (look: 'tropical' | 'northAmerica') => {
      let sum = 0, n = 0;
      for (let id = 1; id <= 300; id++) (sum += brightness(facadeFor({ ...base, id }, look, 6, 'flat').wall)), n++;
      return sum / n;
    };
    expect(mean('tropical')).toBeGreaterThan(200);
    expect(mean('northAmerica')).toBeLessThan(mean('tropical'));
  });

  it('gives pitched roofs a tropical tile or a North American shingle, by region', () => {
    const tile = new Set<number>(), shingle = new Set<number>();
    for (let id = 1; id <= 100; id++) {
      tile.add(facadeFor({ ...base, id }, 'tropical', 6, 'gabled').roof);
      shingle.add(facadeFor({ ...base, id }, 'northAmerica', 6, 'gabled').roof);
    }
    expect([...tile].every((c) => (c >> 16) > 150)).toBe(true);
    expect([...shingle].every((c) => (c >> 16) < 120)).toBe(true);
  });
});
