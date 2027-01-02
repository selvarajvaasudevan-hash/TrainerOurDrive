import { SPECIES, type Species } from '@/osm/species';
import { unit } from '@/osm/rules';
import type { Builder } from './streetWorld';

/**
 * The plants of one chunk of street: which trees stand where, and the tufts of grass and small shrubs
 * beside the road. Plain numbers, so it can be tested without a browser; streetVegetation.ts draws them.
 */

export interface PlantList {
  count: number;
  /** Column-major 4 by 4 matrices. */
  matrices: Float32Array;
  /** See SPECIES. */
  species: Uint8Array;
  /** A mapped tree's id, for one that several chunks reach; 0 for one that only this chunk has. */
  ids: Float64Array;
  /** Leaf tints, linear, 3 numbers each, before they are brought into range (see leafColors). */
  tints: Float32Array;
}

/** The size of each kind at scale 1 (see streetTreeShapes.ts): how wide the crown is, and how low it starts. */
export const CROWN: Record<Species, { radius: number; from: number }> = {
  [SPECIES.round]: { radius: 2.1, from: 1.9 },
  [SPECIES.oval]: { radius: 1.5, from: 1.8 },
  [SPECIES.conifer]: { radius: 1.75, from: 0.6 },
  [SPECIES.bush]: { radius: 0.95, from: 0 },
  [SPECIES.coconut]: { radius: 2.9, from: 6 },
  [SPECIES.palmyra]: { radius: 1.7, from: 6 },
  [SPECIES.spreading]: { radius: 3.3, from: 3.4 },
};

/** How much taller or wider than the shape one plant can be, and how far it leans (m sideways per m up). */
const VARIES: Record<Species, { height: [number, number]; width: [number, number]; lean: number }> = {
  [SPECIES.round]: { height: [0.85, 1.45], width: [0.8, 1.25], lean: 0.05 },
  [SPECIES.oval]: { height: [0.9, 1.6], width: [0.8, 1.2], lean: 0.04 },
  [SPECIES.conifer]: { height: [0.75, 1.65], width: [0.75, 1.2], lean: 0.02 },
  [SPECIES.bush]: { height: [0.6, 1.25], width: [0.7, 1.35], lean: 0.08 },
  [SPECIES.coconut]: { height: [0.8, 1.35], width: [0.85, 1.15], lean: 0.16 },
  [SPECIES.palmyra]: { height: [0.8, 1.3], width: [0.85, 1.15], lean: 0.05 },
  [SPECIES.spreading]: { height: [0.9, 1.3], width: [0.85, 1.25], lean: 0.05 },
};

const between = ([a, b]: [number, number], t: number) => a + (b - a) * t;

export class Planter {
  private readonly m: number[] = [];
  private readonly s: number[] = [];
  private readonly i: number[] = [];
  private readonly t: number[] = [];

  /**
   * A plant at (x, y, z). `seed` decides everything about it, so it is the same in every frame and on
   * every ride. `room` is how far it is to the edge of the road: a crown that starts low stays out of it.
   */
  add(species: Species, x: number, y: number, z: number, seed: number, tint: { r: number; g: number; b: number }, room = Infinity, id = 0, size = 1): void {
    const v = VARIES[species], crown = CROWN[species];
    const tall = between(v.height, unit(seed, 101)) * size;
    let wide = between(v.width, unit(seed, 102)) * size;
    if (crown.from * tall < 3.2) wide = Math.min(wide, Math.max(0.35, (room + 0.5) / crown.radius));
    const turn = unit(seed, 103) * Math.PI * 2, lean = v.lean * unit(seed, 104), to = unit(seed, 105) * Math.PI * 2;
    const c = Math.cos(turn) * wide, n = Math.sin(turn) * wide;
    // Leaning shifts each point sideways by its height, so the foot stays where it is.
    this.m.push(c, 0, -n, 0, Math.cos(to) * lean * tall, tall, Math.sin(to) * lean * tall, 0, n, 0, c, 0, x, y, z, 1);
    this.s.push(species);
    this.i.push(id);
    this.t.push(tint.r, tint.g, tint.b);
  }

  get count(): number {
    return this.s.length;
  }

  list(): PlantList {
    return { count: this.s.length, matrices: Float32Array.from(this.m), species: Uint8Array.from(this.s), ids: Float64Array.from(this.i), tints: Float32Array.from(this.t) };
  }
}

// ---- grass ----

export interface TuftList {
  count: number;
  /** x, y, z of the foot and the height, m. */
  place: Float32Array;
  /** Turn, rad; rank 0..1 (the lowest are seen from furthest away); two numbers 0..1 for the colour. */
  look: Float32Array;
}

/** At most this many tufts in a chunk, however much open land there is. */
export const MAX_TUFTS = 5200;
export const MAX_SHRUBS = 26;

/** A piece of the ground beside the road: four corners in the ground's own list, and how far out it starts, m. */
export interface GroundQuad {
  v: readonly [number, number, number, number];
  off: number;
}

/** Tufts per square metre, by distance from the edge of the road or sidewalk: thick at the edge, thin further out. */
const DENSITY: readonly (readonly [off: number, perM2: number])[] = [[0, 3.2], [3, 1.3], [6, 0.6], [10, 0.3], [15, 0.14], [20, 0]];
const SHRUBS_PER_M2 = 0.004;
export const GRASS_REACH_M = DENSITY[DENSITY.length - 1]![0];
const densityAt = (off: number) => {
  let d = 0;
  for (const [from, n] of DENSITY) if (off >= from) d = n;
  return d;
};

/**
 * Scatters tufts over pieces of the ground that were really built, at the height of the very triangle
 * they stand on: they can't float, sink or stand where there is no ground. `grows` says how well grass does at a point
 * (0 for not at all: a road, a sidewalk, a building, water).
 */
export function scatterGrass(ground: Builder, quads: readonly GroundQuad[], seed: number, grows: (x: number, z: number) => number, shrub: (x: number, y: number, z: number, seed: number) => void): TuftList {
  const p = ground.pos, place: number[] = [], look: number[] = [];
  const corner = (v: number): [number, number, number] => [p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!];
  let shrubs = 0, n = 0;
  // Should there ever be too many, thin them out evenly rather than leave the far end of the chunk bare.
  const areaOf = (a: number[], b: number[], c: number[]) => Math.abs((b[0]! - a[0]!) * (c[2]! - a[2]!) - (b[2]! - a[2]!) * (c[0]! - a[0]!)) / 2;
  let expected = 0;
  for (const q of quads) {
    const [a, b, c, d] = [corner(q.v[0]), corner(q.v[1]), corner(q.v[2]), corner(q.v[3])];
    expected += (areaOf(a, b, c) + areaOf(a, c, d)) * densityAt(q.off);
  }
  const thin = Math.min(1, (MAX_TUFTS * 0.96) / Math.max(1, expected));
  for (const q of quads) {
    const [a, b, c, d] = [corner(q.v[0]), corner(q.v[1]), corner(q.v[2]), corner(q.v[3])];
    for (const [e, f, g] of [[a, b, c], [a, c, d]] as const) {
      const area = areaOf(e, f, g), want = area * densityAt(q.off) * thin;
      const spot = (k: number): [number, number, number] => {
        let u = unit(k, 111), v = unit(k, 112);
        if (u + v > 1) (u = 1 - u), (v = 1 - v);
        return [0, 1, 2].map((j) => e[j]! + (f[j]! - e[j]!) * u + (g[j]! - e[j]!) * v) as [number, number, number];
      };
      // The place decides: the same triangle gets the same grass each time the chunk is built.
      const key = Math.round(e[0] * 8) * 73856093 + Math.round(e[2] * 8) * 19349663 + Math.round(g[0] * 8) * 83492791 + seed;
      const many = Math.floor(want + unit(key, 110));
      for (let k = 0; k < many && place.length / 4 < MAX_TUFTS; k++) {
        const s = key + k * 7919, [x, y, z] = spot(s);
        if (unit(s, 113) >= grows(x, z)) continue;
        place.push(x, y, z, 0.2 + 0.26 * unit(s, 114) ** 1.5);
        look.push(unit(s, 115) * Math.PI * 2, unit(s, 116), unit(s, 117), unit(s, 118));
        n++;
      }
      if (shrubs < MAX_SHRUBS && q.off >= 3 && unit(key, 119) < area * SHRUBS_PER_M2) {
        const [x, y, z] = spot(key + 31);
        // A shrub is wide: there has to be room for it all round.
        const room = Math.min(...[[0, 0], [0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]].map(([i, j]) => grows(x + i!, z + j!)));
        if (unit(key, 120) < room) shrub(x, y, z, key), shrubs++;
      }
    }
  }
  return { count: n, place: Float32Array.from(place), look: Float32Array.from(look) };
}

/** Every plant a chunk has for the new look. */
export interface ChunkPlants {
  trees: PlantList;
  /** Small shrubs that belong to the ground cover, and the grass: null where nobody asked for them. */
  shrubs: PlantList | null;
  tufts: TuftList | null;
}
