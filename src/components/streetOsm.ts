import * as THREE from 'three';
import { type DriveSide, type LookKind, sideSign } from '@/osm/region';
import {
  FLOOR_M,
  HOUSE_KINDS,
  chooseRoof,
  facadeFor,
  rectangleCorners,
  rectangleShortSide,
  resolveHeights,
  unit,
} from '@/osm/rules';
import { BUILDING_FLAG, LAND, LINE_FLAG } from '@/osm/types';
import { KIND } from '@/osm/rules';
import { chooseSpecies, SPECIES } from '@/osm/species';
import type { BuildingRef, LineRef, OsmWorld } from '@/osm/world';
import { BLEND_MAX_DY_M, type Centerline, bendLimits, earlierLeg, forSamplesIn, groundAt, nearestRoute, roadAt } from './streetGeo';
import { type InstanceBatch, InstanceList, emptyBatch } from './streetOsmKit';
import { type ChunkPlants, GRASS_REACH_M, type GroundQuad, Planter, scatterGrass } from './streetPlants';
import { SIGNS_PER_ATLAS, signUv } from './streetOsmTextures';
import { KERB_FACE, SURFACE, alongOrigin, surfaceV } from './streetSurface';
import { Builder, KERB_HEIGHT, PALETTE, SIDEWALK_WIDTH, col, distToRoad, mulberry32, pointInRing } from './streetWorld';

/**
 * One 200 m chunk of street built from real OpenStreetMap data: the road as mapped (width,
 * lanes, sidewalks, bridges), side streets, paths and railways, parks, woods and water,
 * buildings from their footprints, trees, lamps and signals, and zebra crossings. Plain
 * geometry again, with no scene or canvas, so it runs in tests.
 */

export const CHUNK_REACH_M = 150;
const MAX_BUILDINGS = 450;
const MAX_WOOD_TREES = 420;
/** Footpaths and small things are drawn only this near the road, m: further out they can't be seen through the fog. */
const FOOTPATH_REACH_M = 70;
const PROP_REACH_M = 90;
const MAX_LAMPS = 80;
const SHOPFRONT_M = 3.4;
const PARAPET_M = 0.7;
const BAY_M = 3.2;
/** Bridge decks: how steeply they ramp, how high they get, and the room under them where something passes. */
const DECK_GRADE = 0.06;
const DECK_MAX_M = 8;
const DECK_CLEARANCE_M = 5.2;
const DECK_CROSSING_GRADE = 0.1;
/** A building's footprint this near the route line is in the road. */
const BUILDING_ROUTE_CLEAR_M = 4;
/** The slab of a canopy or roof over the road stands this high over the ground under it, m. */
const CANOPY_HEIGHT_M = 5.5;


/** One line of the `?osmdebug=1` report: something the chunk drew (or left out), with the heights it was given. */
export interface OsmDebugRecord {
  kind: 'road' | 'building';
  id: number;
  /** Short facts: class, layer, bridge, height tags and so on. */
  info: string;
  built: boolean;
  /** Why it was left out. */
  why?: string;
  /** Lowest and highest height given to what was drawn, m. */
  y0: number;
  y1: number;
  /** The ground (route) height the lookup used, lowest and highest, m. */
  g0: number;
  g1: number;
  /** Where it is in the plan, for the outline and the report. */
  x: number;
  z: number;
  /** Distance from the route line, m. */
  d: number;
  outline?: [number, number][];
}

export interface OsmChunkInput {
  debug?: OsmDebugRecord[];
  /** This chunk's number, and the buildings already drawn by other live chunks (id -> chunk): each is drawn once. */
  chunk?: number;
  claims?: Map<number, number>;
  /** Whether another chunk is drawn right now, so a road both legs of the route share is drawn once. */
  isLive?: (chunk: number) => boolean;
  cl: Centerline;
  d0: number;
  d1: number;
  world: OsmWorld;
  look: LookKind;
  drive: DriveSide;
  seed: number;
  /** Also work out the plants of the new look: the trees alone, or the grass and shrubs as well. */
  plants?: 'trees' | 'all';
}

export interface OsmChunkGeometry {
  ground: THREE.BufferGeometry | null;
  walls: THREE.BufferGeometry | null;
  shopWalls: THREE.BufferGeometry | null;
  roofs: THREE.BufferGeometry | null;
  props: THREE.BufferGeometry | null;
  wires: THREE.BufferGeometry | null;
  signs: THREE.BufferGeometry | null;
  /** The names on the signs, in the order of the sheet's cells. */
  signNames: string[];
  trees: InstanceBatch;
  lamps: InstanceBatch;
  signals: InstanceBatch;
  cars: InstanceBatch;
  /** The same trees with a kind and a shape each, and the grass: only when asked for. */
  plants: ChunkPlants | null;
  counts: { buildings: number; trees: number; lamps: number; signals: number; cars: number; roads: number; skipped: number };
  /** The route's road, sample by sample from `i0` (see Centerline), for the traffic on it. */
  road: { i0: number; profile: Profile };
  /** Buildings this chunk drew (and now holds the claim on). */
  claimed: number[];
  /** Chunks whose being drawn, or not, changed what this one drew: rebuild when one of them goes. */
  deps: number[];
}

type V3 = [number, number, number];

/** Default road width, m, by highway class (see HIGHWAY_CLASS in osm/parse.ts). */
const DEFAULT_WIDTH: Record<number, number> = { 1: 14, 2: 11, 3: 8, 4: 7.4, 5: 6.6, 6: 6, 7: 5.8, 8: 4.6, 9: 3.6, 10: 5, 11: 3, 12: 1.8, 13: 2.2, 14: 1.4 };
const LANE_WIDTH_M = 3.3;
const MIN_ROUTE_HALF_M = 3.0;
const MAX_HALF_M = 14;
/** Classes that get sidewalks by default in built-up areas. */
const SIDEWALK_CLASSES = new Set([3, 4, 5, 6, 7, 8]);

const LAND_COLOR: Record<number, string> = {
  [LAND.grass]: '#8fbf6e',
  [LAND.wood]: '#5f8a4f',
  [LAND.water]: '#4f86b5',
  [LAND.farm]: '#c9c27a',
  [LAND.sand]: '#e1d3a2',
  [LAND.urban]: '#bdb6a6',
  [LAND.pitch]: '#7fc47a',
};
const GROUND_BY_LOOK: Record<LookKind, [string, string]> = {
  northAmerica: [PALETTE.ground, PALETTE.groundFar],
  temperate: [PALETTE.ground, PALETTE.groundFar],
  tropical: ['#b5b98a', '#a3a878'],
};
/** How well wild grass does on each kind of land (see LAND), 0..1. None on sand, water or a mown pitch; in town only as a fringe along the pavement. */
const TOWN_FRINGE_M = 0.8;
const GRASS_ON: Record<number, number> = { [LAND.none]: 1, [LAND.grass]: 1, [LAND.wood]: 0.7, [LAND.farm]: 0.3, [LAND.urban]: 0.8 };
const LAND_OFFSETS = [0, 3, 6, 10, 15, 20, 26, 33, 42, 52, 64, 80, 100, 125, 150];

function roadColour(cls: number, surface: number): string {
  if (cls <= 9) return surface === 2 ? '#a89a82' : surface === 3 ? '#6c6a68' : cls === 9 ? '#555a65' : PALETTE.asphalt;
  if (cls === 10) return '#bdb5a5';
  if (cls === 11) return '#a58c68';
  if (cls === 13) return '#77818c';
  if (cls === 14) return surface === 1 ? '#c9c2b2' : '#b09a76';
  return surface === 2 ? '#b59f7c' : '#c9c2b2';
}

const intColors = new Map<number, THREE.Color>();
const colorOf = (rgb: number): THREE.Color => {
  let c = intColors.get(rgb);
  if (!c) intColors.set(rgb, (c = new THREE.Color().setHex(rgb)));
  return c;
};

// ---- the road the rider is on ----

export interface Profile {
  half: Float32Array;
  /** Bit 0: sidewalk on the left of the way of travel, bit 1: on the right. */
  sidewalk: Uint8Array;
  bridge: Uint8Array;
  lanes: Uint8Array;
  twoWay: Uint8Array;
  /** Which way traffic may go: 0 both, 1 only the way the route goes, -1 only against it. */
  flow: Int8Array;
  cls: Uint8Array;
  /** The mapped way matched to each sample, 0 for none. */
  way: Float64Array;
}

interface Candidate {
  ref: LineRef;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function candidatesFor(roads: LineRef[], minX: number, minZ: number, maxX: number, maxZ: number): Candidate[] {
  const out: Candidate[] = [];
  for (const ref of roads) {
    const { set, i } = ref;
    if (set.cls[i]! > 14) continue;
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let k = set.ptStart[i]!; k < set.ptStart[i + 1]!; k++) {
      const x = set.pts[k * 2]!, z = set.pts[k * 2 + 1]!;
      a = Math.min(a, x), c = Math.max(c, x), b = Math.min(b, z), d = Math.max(d, z);
    }
    if (c >= minX && a <= maxX && d >= minZ && b <= maxZ) out.push({ ref, minX: a, minZ: b, maxX: c, maxZ: d });
  }
  return out;
}

/** Closest approach of a mapped way to a point: how far, and which way the way runs there. */
function nearOnWay(set: LineRef['set'], i: number, px: number, pz: number): { d: number; dx: number; dz: number } {
  let best = Infinity, dx = 0, dz = 0;
  for (let k = set.ptStart[i]!; k + 1 < set.ptStart[i + 1]!; k++) {
    const ax = set.pts[k * 2]!, az = set.pts[k * 2 + 1]!, bx = set.pts[k * 2 + 2]!, bz = set.pts[k * 2 + 3]!;
    const sx = bx - ax, sz = bz - az;
    const len2 = sx * sx + sz * sz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * sx + (pz - az) * sz) / len2)) : 0;
    const d = Math.hypot(ax + sx * t - px, az + sz * t - pz);
    if (d < best) {
      best = d;
      const len = Math.sqrt(len2) || 1;
      dx = sx / len;
      dz = sz / len;
    }
  }
  return { d: best, dx, dz };
}

/** How much further off the other half of a divided road may be and still be taken for the one ridden on, m. */
const OTHER_HALF_M = 12;
/** 1 for a one-way road that runs the way of the route, -1 for one against it, 0 for a two-way road. */
function onewayAlong({ set, i }: LineRef, dot: number): -1 | 0 | 1 {
  const flags = set.flags[i]!;
  if (!(flags & (LINE_FLAG.oneway | LINE_FLAG.reverseOneway))) return 0;
  return dot >= 0 === !(flags & LINE_FLAG.reverseOneway) ? 1 : -1;
}

/** What the road is like under each sample, from the way in the map that the route follows. */
export function roadProfile(cl: Centerline, i0: number, i1: number, roads: LineRef[], urban: boolean): Profile {
  const n = i1 - i0 + 1;
  const p: Profile = {
    half: new Float32Array(n),
    sidewalk: new Uint8Array(n),
    bridge: new Uint8Array(n),
    lanes: new Uint8Array(n),
    twoWay: new Uint8Array(n),
    flow: new Int8Array(n),
    cls: new Uint8Array(n),
    way: new Float64Array(n),
  };
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = i0; i <= i1; i++) {
    minX = Math.min(minX, cl.x[i]!), maxX = Math.max(maxX, cl.x[i]!), minZ = Math.min(minZ, cl.z[i]!), maxZ = Math.max(maxZ, cl.z[i]!);
  }
  const cands = candidatesFor(roads, minX - 20, minZ - 20, maxX + 20, maxZ + 20);
  for (let k = 0; k < n; k++) {
    const i = i0 + k;
    const px = cl.x[i]!, pz = cl.z[i]!;
    let best: { c: Candidate; dot: number } | null = null;
    let bestScore = Infinity, withScore = Infinity;
    for (const c of cands) {
      if (px < c.minX - 20 || px > c.maxX + 20 || pz < c.minZ - 20 || pz > c.maxZ + 20) continue;
      const near = nearOnWay(c.ref.set, c.ref.i, px, pz);
      if (near.d > 18) continue;
      const dot = near.dx * cl.tx[i]! + near.dz * cl.tz[i]!;
      const score = near.d + (1 - Math.abs(dot)) * 12;
      if (onewayAlong(c.ref, dot) === 1) withScore = Math.min(withScore, score);
      if (score < bestScore) {
        bestScore = score;
        best = { c, dot };
      }
    }
    if (!best) {
      p.half[k] = DEFAULT_WIDTH[5]! / 2;
      p.sidewalk[k] = urban ? 3 : 0;
      p.lanes[k] = 2;
      p.twoWay[k] = 1;
      p.cls[k] = 5;
      continue;
    }
    const { set, i: r } = best.c.ref;
    const cls = set.cls[r]!;
    const lanes = set.lanes[r]!;
    const flags = set.flags[r]!;
    const width = set.width[r]!;
    const w = Number.isFinite(width) && width > 0 ? width : lanes > 0 ? lanes * LANE_WIDTH_M : (DEFAULT_WIDTH[cls] ?? 6);
    p.half[k] = Math.min(MAX_HALF_M, Math.max(MIN_ROUTE_HALF_M, w / 2));
    p.cls[k] = cls;
    p.way[k] = set.id[r]!;
    p.lanes[k] = lanes > 0 ? lanes : w >= 5.4 ? 2 : 1;
    p.twoWay[k] = flags & LINE_FLAG.oneway ? 0 : 1;
    // Nobody rides up the wrong half of a divided road: when the other half is near, the track is just a few metres off.
    const flow = onewayAlong(best.c.ref, best.dot);
    p.flow[k] = flow < 0 && withScore < bestScore + OTHER_HALF_M ? 1 : flow;
    p.bridge[k] = flags & LINE_FLAG.bridge && set.layer[r]! >= 0 ? 1 : 0;
    // Left and right as the way says them; swap when the route runs against the way.
    const wl = flags & LINE_FLAG.sidewalkLeft ? 1 : 0, wr = flags & LINE_FLAG.sidewalkRight ? 1 : 0;
    let sw = best.dot >= 0 ? wl | (wr << 1) : wr | (wl << 1);
    if (!(flags & (LINE_FLAG.sidewalkLeft | LINE_FLAG.sidewalkRight | LINE_FLAG.noSidewalk)) && urban && SIDEWALK_CLASSES.has(cls)) sw = 3;
    p.sidewalk[k] = sw;
  }
  // Even out the jumps where one mapped way hands over to the next.
  const half = Float32Array.from(p.half);
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (let j = Math.max(0, k - 2); j <= Math.min(n - 1, k + 2); j++) (s += half[j]!), c++;
    p.half[k] = s / c;
  }
  return p;
}

// ---- the chunk ----

export function buildOsmChunk(inp: OsmChunkInput): OsmChunkGeometry {
  const { cl, d0, d1, world, look, drive, seed } = inp;
  const side = sideSign(drive);
  const i0 = Math.max(0, Math.floor(d0 / cl.step));
  const i1 = Math.min(cl.n - 1, Math.ceil(d1 / cl.step));
  const n = i1 - i0 + 1;
  const near0 = Math.max(0, i0 - 12), near1 = Math.min(cl.n - 1, i1 + 12);
  const counts = { buildings: 0, trees: 0, lamps: 0, signals: 0, cars: 0, roads: 0, skipped: 0 };

  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = near0; i <= near1; i++) {
    minX = Math.min(minX, cl.x[i]!), maxX = Math.max(maxX, cl.x[i]!), minZ = Math.min(minZ, cl.z[i]!), maxZ = Math.max(maxZ, cl.z[i]!);
  }
  const box = { minX: minX - CHUNK_REACH_M, minZ: minZ - CHUNK_REACH_M, maxX: maxX + CHUNK_REACH_M, maxZ: maxZ + CHUNK_REACH_M };
  const buildingRefs = world.buildingsIn(box);
  const roadRefs = world.roadsIn(box);
  const urban = buildingRefs.length >= 8;
  const prof = roadProfile(cl, i0, i1, roadRefs, urban);

  const chunkId = inp.chunk ?? Math.round(d0 / Math.max(1, d1 - d0));
  const chunkLen = Math.max(1, d1 - d0);
  const deps = new Set<number>();
  const claimed: number[] = [];

  // A stretch of the route that lies on an earlier leg which is drawn now is the same road: draw it once.
  const dup = new Uint8Array(n);
  if (inp.isLive) {
    for (let i = i0; i <= i1; i++) {
      const j = earlierLeg(cl, i);
      if (j < 0) continue;
      const other = Math.floor((j * cl.step) / chunkLen);
      if (other !== chunkId && inp.isLive(other)) {
        dup[i - i0] = 1;
        deps.add(other);
      }
    }
  }
  const isDup = (i: number) => dup[Math.min(n - 1, Math.max(0, i - i0))] === 1;
  if (inp.debug) {
    const rows = dup.reduce((a, b) => a + b, 0);
    if (rows) inp.debug.push({ kind: 'road', id: 0, info: `route road skipped on ${rows} of ${n} rows: same road as an earlier leg drawn by chunk(s) ${[...deps].join(',')}`, built: false, why: 'earlier leg live', y0: NaN, y1: NaN, g0: NaN, g1: NaN, x: cl.x[i0]!, z: cl.z[i0]!, d: 0 });
  }

  // How far out each side of the road an offset can go before the bend folds it over (the inside of a tight turn).
  const { right: capRight, left: capLeft } = bendLimits(cl, i0, i1);
  if (inp.debug) {
    const mr = Math.min(...capRight), ml = Math.min(...capLeft);
    if (mr < 20 || ml < 20) inp.debug.push({ kind: 'road', id: 0, info: `bend: offsets held to ${mr.toFixed(1)} m (right) and ${ml.toFixed(1)} m (left) of the centreline`, built: true, y0: NaN, y1: NaN, g0: NaN, g1: NaN, x: cl.x[i0]!, z: cl.z[i0]!, d: 0 });
  }

  const ground = new Builder(), walls = new Builder(), shop = new Builder(), roofs = new Builder(), props = new Builder(), signs = new Builder();
  const trees = new InstanceList(), lamps = new InstanceList(), signals = new InstanceList(), cars = new InstanceList();
  const signNames: string[] = [];

  /**
   * False for a point that lies on the far side of another stretch of the route that is at a
   * different height (a hairpin above or below, a road under a bridge): that stretch's own chunk
   * draws the ground, the trees and the buildings there, at its own height. Otherwise this
   * chunk's ground would roof over the other road, or sit under it.
   */
  const ownSide = (x: number, z: number): boolean => {
    const f = nearestRoute(cl, x, z);
    if (f.i >= near0 && f.i <= near1) return true;
    const own = distToRoad(cl, near0, near1, x, z);
    return Math.abs(cl.y[f.i]! - cl.y[own.i]!) <= BLEND_MAX_DY_M;
  };

  const at = (i: number, lateral0: number, yOff: number): V3 => {
    const k = Math.min(n - 1, Math.max(0, i - i0));
    const lateral = lateral0 > 0 ? Math.min(lateral0, capRight[k]!) : Math.max(lateral0, -capLeft[k]!);
    return [cl.x[i]! - cl.tz[i]! * lateral, cl.y[i]! + yOff, cl.z[i]! + cl.tx[i]! * lateral];
  };
  const half = (i: number) => prof.half[Math.min(n - 1, Math.max(0, i - i0))]!;
  const sw = (i: number) => prof.sidewalk[Math.min(n - 1, Math.max(0, i - i0))]!;
  /** Lateral distance where the sidewalk (or the verge) of a side ends. s is -1 left, +1 right. */
  const outer = (i: number, s: -1 | 1) => half(i) + (sw(i) & (s < 0 ? 1 : 2) ? 0.3 + SIDEWALK_WIDTH : 0.4);

  const along0 = alongOrigin(d0);
  /** `v0` and `v1` say what the ribbon is made of (see streetSurface.ts) at its two edges. */
  const ribbon = (latA: (i: number) => number, latB: (i: number) => number, yOff: number, color: THREE.Color | ((i: number) => THREE.Color), v0: number | ((i: number) => number), v1: number | ((i: number) => number), skip?: (i: number) => boolean): void => {
    for (let i = i0; i < i1; i++) {
      if (skip?.(i) || (isDup(i) && isDup(i + 1))) continue;
      const c = typeof color === 'function' ? color(i) : color;
      const a = at(i, latA(i), yOff), b = at(i, latB(i), yOff), e = at(i + 1, latB(i + 1), yOff), f = at(i + 1, latA(i + 1), yOff);
      const va = typeof v0 === 'function' ? v0(i) : v0, vb = typeof v1 === 'function' ? v1(i) : v1;
      const u0 = i * cl.step - along0, u1 = u0 + cl.step;
      ground.quad(ground.vert(...a, c, u0, va), ground.vert(...b, c, u0, vb), ground.vert(...e, c, u1, vb), ground.vert(...f, c, u1, va), 0, 1, 0);
    }
  };

  const routeHalfAt = (i: number) => (i >= i0 && i <= i1 ? half(i) : 5);
  /** Whether the route at sample i is drawn as a road right now: in this chunk, or in another live one. */
  const routeDrawn = (i: number): boolean => {
    if (i >= i0 && i <= i1) return true;
    if (!inp.isLive) return true;
    const o = Math.floor((i * cl.step) / chunkLen);
    if (!inp.isLive(o)) return false;
    deps.add(o);
    return true;
  };
  /** A point on the road of the route, whichever leg of it: nothing stands there. */
  const inRoad = (x: number, z: number, margin = 0.3): boolean => {
    const r = nearestRoute(cl, x, z);
    return r.d < routeHalfAt(r.i) + margin;
  };
  /** A point on a road of the route that another, live chunk draws (another leg of the route, at the same height): not for the land to cover. */
  const onForeignRoad = (x: number, z: number, row: number): boolean => {
    const r = nearestRoute(cl, x, z);
    // Another stretch of the route (well away along it from this row: the other side of a hairpin, another leg) that is drawn.
    return Math.abs(r.i - row) > 8 && r.d < routeHalfAt(r.i) + SIDEWALK_WIDTH + 1.5 && routeDrawn(r.i);
  };

  // ---- ground: land cover on both sides, in a grid that follows the road ----
  const [near, far] = GROUND_BY_LOOK[look];
  const stride = 2;
  const rows: number[] = [];
  for (let i = i0; i < i1; i += stride) rows.push(i);
  rows.push(i1);
  const landXZ = new Map<number, [number, number]>();
  const rowOf = new Map<number, number>();
  /** The ground by the road as it was built, for the grass to stand on. */
  const wet = new Set<number>(), verge: GroundQuad[] = [];
  const landVertex = (i: number, s: -1 | 1, off: number): { idx: number; cls: number } => {
    const lateral = s * (outer(i, s) - 0.05 + off);
    const [x, yRoad, z] = at(i, lateral, 0);
    if (off > 0 && !ownSide(x, z)) return { idx: -1, cls: 0 };
    if (off > 0 && onForeignRoad(x, z, i)) return { idx: -1, cls: 0 };
    // One ground for the whole route, the same height function the road and the rider are on. Not pinned
    // to this row's road height: at a hairpin this row's offsets land on top of another leg of the route.
    void yRoad;
    const y = groundAt(cl, x, z, near0, near1);
    const cls = world.landAt(x, z);
    const t = Math.min(1, off / 120);
    const base = cls && LAND_COLOR[cls] ? col(LAND_COLOR[cls]!) : col(near).clone().lerp(col(far), t);
    const shade = 0.95 + 0.1 * unit(Math.round(x * 0.2) * 7919 + Math.round(z * 0.2), 31);
    const c = base.clone().multiplyScalar(shade);
    const idx = ground.vert(x, y + (cls === LAND.water ? -0.45 : -0.03), z, c);
    landXZ.set(idx, [x, z]);
    rowOf.set(idx, i);
    if (cls === LAND.water) wet.add(idx);
    return { idx, cls };
  };
  for (const s of [-1, 1] as const) {
    let prev: number[] | null = null;
    for (const i of rows) {
      const skipRow = isDup(i) && prev !== null && isDup(rows[Math.max(0, rows.indexOf(i) - 1)]!);
      const cur = LAND_OFFSETS.map((off) => landVertex(i, s, off).idx);
      if (prev && !skipRow) {
        for (let k = 0; k + 1 < cur.length; k++) {
          if (prev[k]! < 0 || prev[k + 1]! < 0 || cur[k + 1]! < 0 || cur[k]! < 0) continue;
          // A long quad (the outside of a tight bend fans out) that lies over a road drawn by another chunk is left out.
          const q = [prev[k]!, prev[k + 1]!, cur[k + 1]!, cur[k]!].map((v) => landXZ.get(v)!);
          if (q.length === 4 && q.every(Boolean)) {
            const cx = (q[0]![0] + q[1]![0] + q[2]![0] + q[3]![0]) / 4, cz = (q[0]![1] + q[1]![1] + q[2]![1] + q[3]![1]) / 4;
            const row = rowOf.get(prev[k]!) ?? i0;
            if (onForeignRoad(cx, cz, row) || onForeignRoad((q[0]![0] + q[2]![0]) / 2, (q[0]![1] + q[2]![1]) / 2, row)) continue;
          }
          ground.quad(prev[k]!, prev[k + 1]!, cur[k + 1]!, cur[k]!, 0, 1, 0);
          if (inp.plants === 'all' && LAND_OFFSETS[k]! < GRASS_REACH_M && !prof.bridge[i - i0]) {
            const v = [prev[k]!, prev[k + 1]!, cur[k + 1]!, cur[k]!] as const;
            if (!v.some((c) => wet.has(c))) verge.push({ v, off: LAND_OFFSETS[k]! });
          }
        }
      }
      prev = cur;
    }
  }

  // ---- the road: slab, surface, kerbs, sidewalks, markings ----
  const asphalt = col(PALETTE.asphalt);
  const sidewalkC = col(PALETTE.sidewalk);
  const kerbC = col(PALETTE.kerb);
  const lineC = col(PALETTE.roadLine);
  const yellowC = col('#e8c547');
  const lanesOf = (i: number) => Math.max(1, prof.lanes[i - i0] ?? 2);
  const plain = surfaceV(SURFACE.plain);
  ribbon((i) => -outer(i, -1), (i) => outer(i, 1), -0.02, asphalt, plain, plain);
  const routeIs = (i: number, lane: number) => ((prof.cls[i - i0] ?? 5) <= 9 ? surfaceV(SURFACE.road, lane) : surfaceV(SURFACE.land));
  ribbon((i) => -half(i), (i) => half(i), 0, (i) => col(roadColour(prof.cls[i - i0] ?? 5, 1)), (i) => routeIs(i, 0), (i) => routeIs(i, lanesOf(i)));
  for (const s of [-1, 1] as const) {
    const bit = s < 0 ? 1 : 2;
    const has = (i: number) => (sw(i) & bit) !== 0;
    // The kerb's riser, then the kerb top and the sidewalk.
    for (let i = i0; i < i1; i++) {
      if (!has(i) || !has(i + 1) || (isDup(i) && isDup(i + 1))) continue;
      const a = at(i, s * half(i), 0), b = at(i, s * half(i), KERB_HEIGHT), e = at(i + 1, s * half(i + 1), KERB_HEIGHT), f = at(i + 1, s * half(i + 1), 0);
      const u0 = i * cl.step - along0, u1 = u0 + cl.step, v = surfaceV(SURFACE.kerb, KERB_FACE);
      ground.quad(ground.vert(...a, kerbC, u0, v), ground.vert(...b, kerbC, u0, v), ground.vert(...e, kerbC, u1, v), ground.vert(...f, kerbC, u1, v), -cl.tz[i]! * s * -1, 0, cl.tx[i]! * s * -1);
    }
    ribbon((i) => s * (half(i) + 0.3), (i) => s * outer(i, s), KERB_HEIGHT, sidewalkC, surfaceV(SURFACE.sidewalk, 0), surfaceV(SURFACE.sidewalk, SIDEWALK_WIDTH), (i) => !has(i) || !has(i + 1));
    ribbon((i) => s * half(i), (i) => s * (half(i) + 0.3), KERB_HEIGHT, kerbC, surfaceV(SURFACE.kerb, 0), surfaceV(SURFACE.kerb, 0.3), (i) => !has(i) || !has(i + 1));
  }
  // Edge lines on the larger roads; lane and centre lines from the lanes.
  const marked = (i: number) => (prof.cls[i - i0] ?? 9) <= 5 || ((prof.cls[i - i0] ?? 9) <= 8 && (prof.lanes[i - i0] ?? 0) >= 2 && half(i) >= 3.2);
  const stripe = (lat: (i: number) => number, width: number, color: THREE.Color, dashed: boolean, active: (i: number) => boolean) => {
    ribbon((i) => lat(i) - width / 2, (i) => lat(i) + width / 2, 0.015, color, surfaceV(SURFACE.paint), surfaceV(SURFACE.paint), (i) => !active(i) || !active(i + 1) || (dashed && i % 3 !== 0));
  };
  for (const s of [-1, 1] as const) stripe((i) => s * (half(i) - 0.35), 0.14, lineC, false, (i) => (prof.cls[i - i0] ?? 9) <= 5);
  const twoWay = (i: number) => (prof.twoWay[i - i0] ?? 1) === 1;
  // Centre line: solid yellow in North America, dashed white elsewhere.
  stripe((i) => 0, look === 'northAmerica' ? 0.2 : 0.14, look === 'northAmerica' ? yellowC : lineC, look !== 'northAmerica', (i) => twoWay(i) && lanesOf(i) >= 2 && marked(i));
  for (const share of [0.25, 0.75]) {
    stripe((i) => -half(i) + 2 * half(i) * share, 0.12, lineC, true, (i) => marked(i) && lanesOf(i) >= 4 && twoWay(i));
  }
  for (let k = 1; k <= 5; k++) {
    stripe((i) => -half(i) + (2 * half(i) * k) / lanesOf(i), 0.12, lineC, true, (i) => marked(i) && !twoWay(i) && lanesOf(i) > k);
  }
  // Bridge parapets on the route's own road.
  for (const s of [-1, 1] as const) {
    for (let i = i0; i < i1; i++) {
      if (!prof.bridge[i - i0] || !prof.bridge[i + 1 - i0] || (isDup(i) && isDup(i + 1))) continue;
      const a = at(i, s * half(i), 0), b = at(i, s * half(i), 0.95), e = at(i + 1, s * half(i + 1), 0.95), f = at(i + 1, s * half(i + 1), 0);
      ground.quad(ground.vert(...a, kerbC), ground.vert(...b, kerbC), ground.vert(...e, kerbC), ground.vert(...f, kerbC), -cl.tz[i]! * s, 0, cl.tx[i]! * s);
    }
  }

  // ---- side streets, paths and railways ----
  const clip = (x: number, z: number): { y: number; blocked: boolean; d: number } => {
    const r = nearestRoute(cl, x, z);
    return { y: groundAt(cl, x, z, near0, near1), blocked: r.d < routeHalfAt(r.i) + SIDEWALK_WIDTH + 0.6 && routeDrawn(r.i), d: r.d };
  };
  const routeWays = new Set<number>();
  for (let k = 0; k < n; k++) if (prof.way[k]) routeWays.add(prof.way[k]!);
  const cands = candidatesFor(roadRefs, box.minX, box.minZ, box.maxX, box.maxZ);
  const wayHalf = (set: LineRef['set'], i: number): number => {
    const w = set.width[i]!;
    return (Number.isFinite(w) && w > 0 ? w : set.lanes[i]! > 0 ? set.lanes[i]! * LANE_WIDTH_M : (DEFAULT_WIDTH[set.cls[i]!] ?? 5)) / 2;
  };
  /** A way that is a bridge deck: tagged so, or on a layer above the ground. */
  const isDeckWay = (set: LineRef['set'], i: number): boolean => ((set.flags[i]! & LINE_FLAG.bridge) !== 0 && set.layer[i]! >= 0) || set.layer[i]! > 0;
  // Where the route itself is on a bridge, a stretch wider than this chunk so a deck beside it is judged right at the edges too.
  let bridgeSpots: [number, number][] | null = null;
  const routeBridgeSpots = (): [number, number][] => {
    if (bridgeSpots) return bridgeSpots;
    const a = Math.max(0, i0 - 60), b = Math.min(cl.n - 1, i1 + 60);
    const p = roadProfile(cl, a, b, roadRefs, urban);
    bridgeSpots = [];
    for (let k = 0; k <= b - a; k += 2) if (p.bridge[k]) bridgeSpots.push([cl.x[a + k]!, cl.z[a + k]!]);
    return bridgeSpots;
  };
  for (const ref of roadRefs) {
    const { set, i } = ref;
    const cls = set.cls[i]!, flags = set.flags[i]!;
    if (flags & LINE_FLAG.tunnel) continue;
    if (routeWays.has(set.id[i]!)) continue;
    const w = set.width[i]!;
    const halfW = wayHalf(set, i);
    const deck = isDeckWay(set, i) && cls <= 11;
    const yOff = 0.02 + cls * 0.001;
    const color = col(roadColour(cls, set.surface[i]!));
    // Paved streets get lanes, as the route does; tracks and paths are plain ground.
    const asphalted = cls <= 9 && set.surface[i]! !== 2;
    const vA = asphalted ? surfaceV(SURFACE.road, 0) : 0, vB = asphalted ? surfaceV(SURFACE.road, set.lanes[i]! > 0 ? set.lanes[i]! : halfW >= 2.7 ? 2 : 1) : 0;
    let run = 0;
    let prev: { a: V3; b: V3; ok: boolean; lifted: boolean } | null = null;
    const dbg = inp.debug ? { y0: Infinity, y1: -Infinity, g0: Infinity, g1: -Infinity, drawn: 0, dmin: Infinity, x: 0, z: 0, hMax: 0 } : null;
    // Roads are drawn every 16 m (the ground under them is only as detailed as that); footpaths, which are many, only near the road.
    const pts = dense(set.pts, set.ptStart[i]!, set.ptStart[i + 1]!, 16);
    const ground0 = pts.map(([px, pz]) => clip(px, pz));
    // A deck rises from the ground at its ends at a gentle grade, and over the route or another road
    // it is high enough to pass over. Where the route itself is on a bridge, the deck is at the route's height.
    const lift = new Float32Array(pts.length);
    if (deck) {
      const s = new Float32Array(pts.length);
      for (let k = 1; k < pts.length; k++) s[k] = s[k - 1]! + Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]);
      const L = s[pts.length - 1]!;
      const need = new Float32Array(pts.length);
      // Where another leg of the route runs along this very road, the route is on the deck: same level.
      const along: [number, number][] = [];
      for (let k = 0; k < pts.length; k++) {
        const [px, pz] = pts[k]!;
        const r = nearestRoute(cl, px, pz);
        if (r.d < routeHalfAt(r.i) + 2.5) {
          const wd = nearOnWay(set, i, px, pz);
          if (Math.abs(wd.dx * cl.tx[r.i]! + wd.dz * cl.tz[r.i]!) > 0.85) along.push([px, pz]);
          else need[k] = DECK_CLEARANCE_M;
        } else {
          for (const c of cands) {
            if (c.ref.set === set && c.ref.i === i) continue;
            const o = c.ref.set, oi = c.ref.i;
            if (o.cls[oi]! > 9 || isDeckWay(o, oi) || (o.flags[oi]! & LINE_FLAG.tunnel) || o.layer[oi]! < 0) continue;
            if (px < c.minX - 12 || px > c.maxX + 12 || pz < c.minZ - 12 || pz > c.maxZ + 12) continue;
            if (nearOnWay(o, oi, px, pz).d < wayHalf(o, oi) + 2.5) {
              need[k] = DECK_CLEARANCE_M;
              break;
            }
          }
        }
      }
      for (let k = 0; k < pts.length; k++) {
        const ramp = Math.min(DECK_MAX_M, DECK_GRADE * s[k]!, DECK_GRADE * (L - s[k]!));
        let h = ramp;
        for (let j = 0; j < pts.length; j++) if (need[j]! > 0) h = Math.max(h, need[j]! - DECK_CROSSING_GRADE * Math.abs(s[k]! - s[j]!));
        // On the route's own bridge the deck is the route's level.
        let dB = Infinity;
        for (const bs of routeBridgeSpots()) dB = Math.min(dB, Math.hypot(bs[0] - pts[k]![0], bs[1] - pts[k]![1]));
        for (const a of along) dB = Math.min(dB, Math.hypot(a[0] - pts[k]![0], a[1] - pts[k]![1]));
        const same = Math.min(1, Math.max(0, (dB - 35) / 25));
        lift[k] = h * same;
      }
    }
    for (let k = 0; k < pts.length; k++) {
      const [px, pz] = pts[k]!;
      const q = pts[Math.min(pts.length - 1, k + 1)]!, o = pts[Math.max(0, k - 1)]!;
      const dx = q[0] - o[0], dz = q[1] - o[1];
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len, nz = dx / len;
      run += Math.hypot(px - o[0], pz - o[1]);
      const c = ground0[k]!;
      const inBox = px >= box.minX && px <= box.maxX && pz >= box.minZ && pz <= box.maxZ;
      const ok = !c.blocked && inBox && (cls < 12 || c.d < FOOTPATH_REACH_M) && ownSide(px, pz);
      const yy = c.y + yOff + lift[k]!;
      const a: V3 = [px + nx * halfW, yy, pz + nz * halfW], b: V3 = [px - nx * halfW, yy, pz - nz * halfW];
      const lifted = lift[k]! > 0.3;
      if (prev?.ok && ok) {
        if (dbg) {
          dbg.y0 = Math.min(dbg.y0, a[1], b[1]), dbg.y1 = Math.max(dbg.y1, a[1], b[1]);
          dbg.g0 = Math.min(dbg.g0, c.y), dbg.g1 = Math.max(dbg.g1, c.y);
          dbg.dmin = Math.min(dbg.dmin, c.d);
          dbg.hMax = Math.max(dbg.hMax, lift[k]!);
          dbg.drawn++, (dbg.x = px), (dbg.z = pz);
        }
        const was = run - Math.hypot(px - o[0], pz - o[1]);
        ground.quad(ground.vert(...prev.a, color, was, vA), ground.vert(...prev.b, color, was, vB), ground.vert(...b, color, run, vB), ground.vert(...a, color, run, vA), 0, 1, 0);
        if (lifted || prev.lifted) {
          // A bridge deck seen from the side: a concrete edge hanging below.
          for (const [p0, p1] of [[prev.a, a], [prev.b, b]] as const) {
            ground.quad(ground.vert(...p0, kerbC), ground.vert(p0[0], p0[1] - 0.8, p0[2], kerbC), ground.vert(p1[0], p1[1] - 0.8, p1[2], kerbC), ground.vert(...p1, kerbC), 0, 0, 1);
          }
        }
        counts.roads++;
      }
      prev = { a, b, ok, lifted };
    }
    if (dbg && dbg.drawn > 0 && (deck || flags & (LINE_FLAG.bridge | LINE_FLAG.tunnel) || set.layer[i]! !== 0)) {
      inp.debug!.push({ kind: 'road', id: set.id[i]!, info: `cls ${cls} layer ${set.layer[i]} flags ${flags} width ${Number.isFinite(w) ? w : 'default'} deckLift<=${dbg.hMax.toFixed(1)}`, built: true, y0: dbg.y0, y1: dbg.y1, g0: dbg.g0, g1: dbg.g1, x: dbg.x, z: dbg.z, d: dbg.dmin });
    }
  }
  const ballast = col('#7b756c'), rail = col('#3a3a3c');
  for (const ref of world.railsIn(box)) {
    const { set, i } = ref;
    const pts = dense(set.pts, set.ptStart[i]!, set.ptStart[i + 1]!, 12);
    let prev: { l: V3; r: V3; ok: boolean } | null = null;
    for (let k = 0; k < pts.length; k++) {
      const [px, pz] = pts[k]!;
      const q = pts[Math.min(pts.length - 1, k + 1)]!, o = pts[Math.max(0, k - 1)]!;
      const len = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1;
      const nx = -(q[1] - o[1]) / len, nz = (q[0] - o[0]) / len;
      const c = clip(px, pz);
      const ok = !c.blocked && px >= box.minX && px <= box.maxX && pz >= box.minZ && pz <= box.maxZ && ownSide(px, pz);
      const l: V3 = [px + nx * 1.7, c.y + 0.03, pz + nz * 1.7], r: V3 = [px - nx * 1.7, c.y + 0.03, pz - nz * 1.7];
      if (prev?.ok && ok) {
        ground.quad(ground.vert(...prev.l, ballast), ground.vert(...prev.r, ballast), ground.vert(...r, ballast), ground.vert(...l, ballast), 0, 1, 0);
        for (const off of [-0.72, 0.72]) {
          const w = 0.07;
          const p0a: V3 = [prev.l[0] - (prev.l[0] - prev.r[0]) * ((1.7 - off - w) / 3.4), c.y + 0.06, prev.l[2] - (prev.l[2] - prev.r[2]) * ((1.7 - off - w) / 3.4)];
          const p0b: V3 = [prev.l[0] - (prev.l[0] - prev.r[0]) * ((1.7 - off + w) / 3.4), c.y + 0.06, prev.l[2] - (prev.l[2] - prev.r[2]) * ((1.7 - off + w) / 3.4)];
          const p1a: V3 = [l[0] - (l[0] - r[0]) * ((1.7 - off - w) / 3.4), c.y + 0.06, l[2] - (l[2] - r[2]) * ((1.7 - off - w) / 3.4)];
          const p1b: V3 = [l[0] - (l[0] - r[0]) * ((1.7 - off + w) / 3.4), c.y + 0.06, l[2] - (l[2] - r[2]) * ((1.7 - off + w) / 3.4)];
          ground.quad(ground.vert(...p0a, rail), ground.vert(...p0b, rail), ground.vert(...p1b, rail), ground.vert(...p1a, rail), 0, 1, 0);
        }
        counts.roads++;
      }
      prev = { l, r, ok };
    }
  }

  // ---- zebra crossings ----
  const crossingsC = col('#f1efe6');
  const painted = surfaceV(SURFACE.paint);
  let crossingCount = 0;
  for (const ref of world.crossingsIn(box)) {
    if (crossingCount >= 14) break;
    const { set, i } = ref;
    const x = set.x[i]!, z = set.z[i]!, dx = set.a[i]!, dz = set.b[i]!;
    const r = distToRoad(cl, near0, near1, x, z);
    const onRoute = r.d < half(r.i) + 1;
    const hw = onRoute ? half(r.i) : (DEFAULT_WIDTH[7] ?? 5.8) / 2;
    // A crossing on the route: stripes run along the road, laid across it. (dx, dz) is the road's direction.
    const nx = -dz, nz = dx;
    const baseY = (onRoute ? cl.y[r.i]! : groundAt(cl, x, z, near0, near1)) + 0.035;
    for (let s = -hw + 0.5; s <= hw - 0.4; s += 1.0) {
      const cx = x + nx * s, cz = z + nz * s;
      const a: V3 = [cx - dx * 1.6 - nx * 0.25, baseY, cz - dz * 1.6 - nz * 0.25], b: V3 = [cx - dx * 1.6 + nx * 0.25, baseY, cz - dz * 1.6 + nz * 0.25];
      const c: V3 = [cx + dx * 1.6 + nx * 0.25, baseY, cz + dz * 1.6 + nz * 0.25], e: V3 = [cx + dx * 1.6 - nx * 0.25, baseY, cz + dz * 1.6 - nz * 0.25];
      ground.quad(ground.vert(...a, crossingsC, 0, painted), ground.vert(...b, crossingsC, 0, painted), ground.vert(...c, crossingsC, 0, painted), ground.vert(...e, crossingsC, 0, painted), 0, 1, 0);
    }
    crossingCount++;
  }

  // ---- buildings ----
  const kept: { ring: [number, number][] }[] = [];
  const ownedHere = buildingRefs
    .map((ref) => {
      const cx = ref.set.cx[ref.i]!, cz = ref.set.cz[ref.i]!;
      const r = distToRoad(cl, i0, i1, cx, cz);
      return { ref, r };
    })
    .filter(({ r, ref }) => r.d <= CHUNK_REACH_M && !(r.i === i1 && i1 < cl.n - 1) && ownSide(ref.set.cx[ref.i]!, ref.set.cz[ref.i]!))
    .sort((a, b) => a.r.d - b.r.d)
    .slice(0, MAX_BUILDINGS);
  const maxShops = Math.min(SIGNS_PER_ATLAS, 24);
  /** Why a footprint can't be drawn where it is (it is in the road), or null. */
  const blockReason = (ring: [number, number][]): string | null => {
    let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
    const pts: [number, number][] = [];
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k]!, b = ring[(k + 1) % ring.length]!;
      bx0 = Math.min(bx0, a[0]), bx1 = Math.max(bx1, a[0]), bz0 = Math.min(bz0, a[1]), bz1 = Math.max(bz1, a[1]);
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.min(40, Math.ceil(len / 2.5)));
      for (let m = 0; m < steps; m++) pts.push([a[0] + ((b[0] - a[0]) * m) / steps, a[1] + ((b[1] - a[1]) * m) / steps]);
    }
    // Anywhere on the route, whichever leg: the route line, the road's width.
    for (const [x, z] of pts) {
      const r = nearestRoute(cl, x, z);
      if (r.d < BUILDING_ROUTE_CLEAR_M) return 'on the route line';
      if (r.d < routeHalfAt(r.i) + 0.8) return 'within road width';
    }
    let inside = false;
    forSamplesIn(cl, bx0 - 2, bz0 - 2, bx1 + 2, bz1 + 2, (k) => {
      if (!inside && pointInRing(ring, cl.x[k]!, cl.z[k]!)) inside = true;
    });
    if (inside) return 'route inside the footprint';
    // On a mapped carriageway on the ground.
    for (const c of cands) {
      const o = c.ref.set, oi = c.ref.i;
      if (o.cls[oi]! > 9 || isDeckWay(o, oi) || (o.flags[oi]! & LINE_FLAG.tunnel) || o.layer[oi]! < 0) continue;
      const hw = wayHalf(o, oi);
      if (bx1 < c.minX - hw || bx0 > c.maxX + hw || bz1 < c.minZ - hw || bz0 > c.maxZ + hw) continue;
      for (const [x, z] of pts) if (nearOnWay(o, oi, x, z).d < hw - 0.3) return `on road ${o.id[oi]}`;
    }
    return null;
  };
  for (const { ref, r } of ownedHere) {
    const id = ref.set.id[ref.i]!;
    // One drawing of every building: another chunk that has it keeps it.
    const owner = inp.claims?.get(id);
    if (owner !== undefined && owner !== chunkId) {
      deps.add(owner);
      continue;
    }
    const res: { why?: string; y0?: number; y1?: number } = {};
    const built = buildBuilding(ref, cl, near0, near1, look, { walls, shop, roofs, signs, signNames, maxShops }, kept, blockReason, res);
    if (built) {
      counts.buildings++;
      if (inp.claims) {
        inp.claims.set(id, chunkId);
        claimed.push(id);
      }
    } else counts.skipped++;
    if (inp.debug && r.d < 60) {
      const set = ref.set, k = ref.i;
      const ring = buildingRings(ref)[0] ?? [];
      inp.debug.push({
        kind: 'building', id, info: `kind ${set.kind[k]} h ${set.height[k]} levels ${set.levels[k]} minH ${set.minHeight[k]} flags ${set.flags[k]}`,
        built, ...(res.why ? { why: res.why } : {}), y0: res.y0 ?? NaN, y1: res.y1 ?? NaN, g0: cl.y[r.i]!, g1: cl.y[r.i]!, x: set.cx[k]!, z: set.cz[k]!, d: r.d, outline: ring,
      });
    }
  }

  // ---- trees, lamps, signals ----
  const rand = mulberry32(seed * 7919 + 17);
  const inBuilding = (x: number, z: number): boolean => kept.some((b) => pointInRing(b.ring, x, z));
  const treeTint = (id: number) => new THREE.Color().setHSL(0.27 + 0.05 * (unit(id, 41) - 0.5), 0.45 + 0.1 * unit(id, 42), 0.5 + 0.2 * (unit(id, 43) - 0.5));
  const mappedTrees = world.treesIn(box);
  const planter = new Planter();
  /** The same tree for the new look. Its own numbers decide its kind and shape, so the old look's trees stay as they were. */
  const plant = (x: number, y: number, z: number, id: number, mapped: boolean, tag: number, where: 'street' | 'wood') => {
    if (!inp.plants) return;
    const r = nearestRoute(cl, x, z);
    planter.add(chooseSpecies(tag, look, unit(id, 100), where), x, y, z, id, treeTint(id), r.d - routeHalfAt(r.i), mapped ? id : 0);
  };
  for (const t of mappedTrees) {
    const x = t.set.x[t.i]!, z = t.set.z[t.i]!, id = t.set.id[t.i]!;
    const tr = distToRoad(cl, near0, near1, x, z);
    if (tr.d > PROP_REACH_M + 30 || tr.d < half(tr.i) + 0.3 || inBuilding(x, z) || !ownSide(x, z) || inRoad(x, z)) continue;
    const y = groundAt(cl, x, z, near0, near1);
    trees.add(x, y, z, unit(id, 40) * 6.28, 0.8 + 0.55 * unit(id, 44), treeTint(id));
    plant(x, y, z, id, true, t.set.a[t.i]!, 'street');
    counts.trees++;
  }
  // Where the map has few trees, the sides of the road get a sparse generic row, so it isn't bare.
  if (mappedTrees.length < 6) {
    for (let d = Math.ceil(d0 / 11) * 11; d < Math.min(d1, cl.totalDistance); d += 11) {
      for (const s of [-1, 1] as const) {
        if (rand() > 0.5) continue;
        const i = Math.min(cl.n - 1, Math.round(d / cl.step));
        const lateral = s * (outer(i, s) + 1.2 + rand() * 3.2);
        const p = at(i, lateral, 0);
        const cls = world.landAt(p[0], p[2]);
        if (cls === LAND.water || inBuilding(p[0], p[2]) || inRoad(p[0], p[2])) continue;
        const y = groundAt(cl, p[0], p[2], near0, near1);
        trees.add(p[0], y, p[2], rand() * 6.28, 0.75 + rand() * 0.5, treeTint(d * 3 + s));
        plant(p[0], y, p[2], d * 3 + s, false, 0, 'street');
        counts.trees++;
      }
    }
  }
  // Woods: scattered trees over the wooded ground, within a budget.
  let wood = 0;
  const woodOffsets: number[] = [];
  for (let o = 3; o <= 110; o += 5) woodOffsets.push(o);
  woodLoop: for (const s of [-1, 1] as const) {
    for (const i of rows) {
      if (isDup(i)) continue;
      for (const off of woodOffsets) {
        const jx = unit(i * 131 + off, 51 + s), jz = unit(i * 17 + off * 7, 61 + s);
        const p = at(i, s * (outer(i, s) + off + jx * 4), 0);
        if (world.landAt(p[0] + (jz - 0.5) * 4, p[2]) !== LAND.wood || !ownSide(p[0], p[2]) || inRoad(p[0], p[2])) continue;
        if (unit(i * 7 + off * 13 + s, 71) > 0.55) continue;
        if (wood >= MAX_WOOD_TREES) break woodLoop;
        const y = groundAt(cl, p[0], p[2], near0, near1);
        trees.add(p[0], y, p[2], jz * 6.28, 0.9 + 0.7 * jx, treeTint(i * 1000 + off));
        plant(p[0], y, p[2], i * 1000 + off + (s > 0 ? 500 : 0), false, 0, 'wood');
        wood++;
        counts.trees++;
      }
    }
  }

  // ---- grass and small shrubs, for the new look ----
  let plants: ChunkPlants | null = inp.plants ? { trees: planter.list(), shrubs: null, tufts: null } : null;
  if (plants && inp.plants === 'all') {
    const pad = GRASS_REACH_M + 20;
    const by = (b: { minX: number; minZ: number; maxX: number; maxZ: number }, hw: number) =>
      b.maxX + hw > minX - pad && b.minX - hw < maxX + pad && b.maxZ + hw > minZ - pad && b.minZ - hw < maxZ + pad;
    const ways = [
      ...cands.filter((c) => !(c.ref.set.flags[c.ref.i]! & LINE_FLAG.tunnel)).map((c) => ({ c, hw: wayHalf(c.ref.set, c.ref.i) + 0.35 })),
      ...candidatesFor(world.railsIn(box), box.minX, box.minZ, box.maxX, box.maxZ).map((c) => ({ c, hw: 2.1 })),
    ].filter(({ c, hw }) => by(c, hw));
    const houses = buildingRefs
      .map((ref) => buildingRings(ref)[0] ?? [])
      .filter((ring) => ring.length > 2)
      .map((ring) => ({ ring, minX: Math.min(...ring.map((p) => p[0])), maxX: Math.max(...ring.map((p) => p[0])), minZ: Math.min(...ring.map((p) => p[1])), maxZ: Math.max(...ring.map((p) => p[1])) }))
      .filter((h) => by(h, 0));
    /** How far the route's road and its sidewalks reach to either side at sample i; the most it can be where another chunk decides. */
    const paved = (i: number): number => {
      if (i < i0 || i > i1) return MAX_HALF_M + 0.3 + SIDEWALK_WIDTH;
      let m = 0;
      for (let j = Math.max(i0, i - 2); j <= Math.min(i1, i + 2); j++) m = Math.max(m, outer(j, -1), outer(j, 1));
      return m;
    };
    const grows = (x: number, z: number): number => {
      const well = GRASS_ON[world.landAt(x, z)] ?? 0;
      if (!well) return 0;
      const r = nearestRoute(cl, x, z), town = world.landAt(x, z) === LAND.urban;
      if (town && !Number.isFinite(r.d)) return 0;
      if (Number.isFinite(r.d)) {
        // Across the road, not to the nearest sample of its line, which can be a step further on.
        const across = Math.abs((z - cl.z[r.i]!) * cl.tx[r.i]! - (x - cl.x[r.i]!) * cl.tz[r.i]!);
        const beside = Math.min(r.d, across) - paved(r.i);
        if (beside < 0.12 || (town && beside > TOWN_FRINGE_M)) return 0;
      }
      for (const { c, hw } of ways) {
        if (x < c.minX - hw || x > c.maxX + hw || z < c.minZ - hw || z > c.maxZ + hw) continue;
        if (nearOnWay(c.ref.set, c.ref.i, x, z).d < hw) return 0;
      }
      for (const h of houses) if (x > h.minX && x < h.maxX && z > h.minZ && z < h.maxZ && pointInRing(h.ring, x, z)) return 0;
      return well;
    };
    const shrubs = new Planter();
    const tufts = scatterGrass(ground, verge, 0, grows, (x, y, z, s) => shrubs.add(SPECIES.bush, x, y, z, s, treeTint(s), Infinity, 0, 0.55));
    plants = { ...plants, shrubs: shrubs.list(), tufts };
  }
  for (const l of world.lampsIn(box)) {
    const x = l.set.x[l.i]!, z = l.set.z[l.i]!;
    const r = distToRoad(cl, near0, near1, x, z);
    if (counts.lamps >= MAX_LAMPS || r.d > PROP_REACH_M || inBuilding(x, z) || !ownSide(x, z) || inRoad(x, z, -0.5)) continue;
    lamps.add(x, groundAt(cl, x, z, near0, near1), z, Math.atan2(cl.x[r.i]! - x, cl.z[r.i]! - z));
    counts.lamps++;
  }
  for (const l of world.signalsIn(box)) {
    const x = l.set.x[l.i]!, z = l.set.z[l.i]!;
    const r = distToRoad(cl, near0, near1, x, z);
    if (r.d > PROP_REACH_M || inBuilding(x, z) || !ownSide(x, z) || inRoad(x, z, -0.5)) continue;
    signals.add(x, groundAt(cl, x, z, near0, near1), z, Math.atan2(cl.x[r.i]! - x, cl.z[r.i]! - z));
    counts.signals++;
  }

  // ---- parked cars, on the side traffic keeps to, nose the way traffic goes ----
  const PARK_SLOT_M = 7.5;
  const carColors = ['#d94f4f', '#e8e4da', '#3f6fb5', '#2f3a48', '#e2b43a', '#5a9e6f', '#8a8f99', '#c46a2c'];
  if (urban) {
    const heading = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
    for (let d = Math.ceil(d0 / PARK_SLOT_M) * PARK_SLOT_M; d < Math.min(d1, cl.totalDistance - 8); d += PARK_SLOT_M) {
      const i = Math.min(i1, Math.max(i0, Math.round(d / cl.step)));
      const k = i - i0;
      // Only where the road is wide enough that the rider's lane stays clear, and not on bridges.
      if (half(i) < 4.6 || prof.bridge[k] || (prof.cls[k] ?? 9) > 8 || (prof.cls[k] ?? 9) < 3) continue;
      if (unit(seed * 1009 + Math.round(d / PARK_SLOT_M), 81) > 0.3) continue;
      roadAt(cl, d, heading);
      const lateral = side * (half(i) - 1.0);
      const x = heading.x - heading.tz * lateral, z = heading.z + heading.tx * lateral;
      // Not across a crossing or a lamp.
      cars.add(x, heading.y, z, Math.atan2(-heading.tx, -heading.tz), 1, new THREE.Color(carColors[Math.floor(unit(seed * 31 + d, 82) * carColors.length)]!));
      counts.cars++;
    }
  }

  const toGeo = (b: Builder) => b.toGeometry();
  return {
    ground: toGeo(ground),
    walls: toGeo(walls),
    shopWalls: toGeo(shop),
    roofs: toGeo(roofs),
    props: toGeo(props),
    wires: null,
    signs: toGeo(signs),
    signNames,
    trees: trees.count ? trees.batch() : emptyBatch(),
    lamps: lamps.count ? lamps.batch() : emptyBatch(),
    signals: signals.count ? signals.batch() : emptyBatch(),
    cars: cars.count ? cars.batch() : emptyBatch(),
    plants,
    counts,
    road: { i0, profile: prof },
    claimed,
    deps: [...deps],
  };
}

/** Points along a stored polyline at most `step` apart. */
function dense(pts: Float32Array, from: number, to: number, step: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = from; k < to; k++) {
    const ax = pts[k * 2]!, az = pts[k * 2 + 1]!;
    out.push([ax, az]);
    if (k + 1 >= to) break;
    const bx = pts[k * 2 + 2]!, bz = pts[k * 2 + 3]!;
    const len = Math.hypot(bx - ax, bz - az);
    for (let j = 1; j * step < len; j++) out.push([ax + ((bx - ax) * j * step) / len, az + ((bz - az) * j * step) / len]);
  }
  return out;
}

interface BuildingSinks {
  walls: Builder;
  shop: Builder;
  roofs: Builder;
  signs: Builder;
  signNames: string[];
  maxShops: number;
}

const ringSign = (ring: [number, number][]): number => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  return a >= 0 ? 1 : -1;
};

/** Reads the rings of building `i` as arrays of [x, z]. */
export function buildingRings(ref: BuildingRef): [number, number][][] {
  const s = ref.set;
  const rings: [number, number][][] = [];
  for (let r = s.ringStart[ref.i]!; r < s.ringStart[ref.i + 1]!; r++) {
    const ring: [number, number][] = [];
    for (let k = s.ringPtStart[r]!; k < s.ringPtStart[r + 1]!; k++) ring.push([s.pts[k * 2]!, s.pts[k * 2 + 1]!]);
    rings.push(ring);
  }
  return rings;
}

/** A thin roof slab on a few posts, high enough to pass under: a canopy, a toll plaza, a bus shelter. */
function drawCanopy(
  ref: BuildingRef,
  cl: Centerline,
  near0: number,
  near1: number,
  outer: [number, number][],
  sinks: BuildingSinks,
  res: { why?: string; y0?: number; y1?: number },
): boolean {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of outer) (x0 = Math.min(x0, p[0])), (x1 = Math.max(x1, p[0])), (z0 = Math.min(z0, p[1])), (z1 = Math.max(z1, p[1]));
  if (x1 - x0 > 120 || z1 - z0 > 120) return ((res.why = 'canopy too large'), false);
  // Over the highest ground under it, and over the route's own road, so the rider passes beneath.
  let gTop = -Infinity, gLow = Infinity;
  for (const p of outer) {
    const g = groundAt(cl, p[0], p[1], near0, near1);
    gTop = Math.max(gTop, g), gLow = Math.min(gLow, g);
  }
  forSamplesIn(cl, x0 - 3, z0 - 3, x1 + 3, z1 + 3, (k) => {
    if (pointInRing(outer, cl.x[k]!, cl.z[k]!)) gTop = Math.max(gTop, cl.y[k]!);
  });
  const yTop = gTop + CANOPY_HEIGHT_M;
  const slab = colorOf(0xb9b4a8), post = colorOf(0x8b8780);
  try {
    const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const vs = contour.map((p) => sinks.roofs.vert(p.x, yTop, p.y, slab));
    for (const f of faces) sinks.roofs.tri(vs[f[0]!]!, vs[f[1]!]!, vs[f[2]!]!, 0, 1, 0);
  } catch {
    return ((res.why = 'canopy not drawable'), false);
  }
  // Up to four posts, at corners that are not on the route.
  const want = Math.min(4, outer.length);
  for (let m = 0; m < want; m++) {
    const [px, pz] = outer[Math.floor((m * outer.length) / want)]!;
    if (nearestRoute(cl, px, pz).d < 3.5) continue;
    const g = groundAt(cl, px, pz, near0, near1), w = 0.18;
    const c: [number, number][] = [[px - w, pz - w], [px + w, pz - w], [px + w, pz + w], [px - w, pz + w]];
    for (let e = 0; e < 4; e++) {
      const [ax, az] = c[e]!, [bx, bz] = c[(e + 1) % 4]!;
      const nx = bz - az, nz = -(bx - ax);
      const len = Math.hypot(nx, nz) || 1;
      sinks.walls.quad(sinks.walls.vert(ax, g - 0.1, az, post, 0, 0), sinks.walls.vert(bx, g - 0.1, bz, post, 1, 0), sinks.walls.vert(bx, yTop, bz, post, 1, 1), sinks.walls.vert(ax, yTop, az, post, 0, 1), nx / len, 0, nz / len);
    }
  }
  res.y0 = yTop;
  res.y1 = yTop;
  void ref;
  void gLow;
  return true;
}

function buildBuilding(
  ref: BuildingRef,
  cl: Centerline,
  near0: number,
  near1: number,
  look: LookKind,
  sinks: BuildingSinks,
  kept: { ring: [number, number][] }[],
  blockReason: (ring: [number, number][]) => string | null,
  res: { why?: string; y0?: number; y1?: number } = {},
): boolean {
  const { set, i, names } = ref;
  const rings = buildingRings(ref);
  const outer = rings[0];
  if (!outer || outer.length < 3) return ((res.why = 'no outline'), false);
  const id = set.id[i]!;
  const flags = set.flags[i]!;
  const kind = set.kind[i]!;
  // A roof, canopy or structure on a layer above the ground is never a building standing from the ground.
  if (kind === KIND.roof || flags & BUILDING_FLAG.overhead) {
    const ok = drawCanopy(ref, cl, near0, near1, outer, sinks, res);
    if (ok) kept.push({ ring: outer });
    return ok;
  }
  // Not on the road: not on the route line, not over the route, not on a mapped carriageway.
  const why = blockReason(outer);
  if (why) return ((res.why = why), false);

  const corners = rings.length === 1 ? rectangleCorners(outer) : null;
  const shortSide = rings.length === 1 ? rectangleShortSide(outer) : 0;
  const roof = chooseRoof({ id, kind, roofShape: set.roofShape[i]!, roofLevels: set.roofLevels[i]!, roofHeight: set.roofHeight[i]! }, look, shortSide);
  const heights = resolveHeights(
    { id, kind, height: set.height[i]!, minHeight: set.minHeight[i]!, levels: set.levels[i]!, minLevel: set.minLevel[i]!, dense: (flags & BUILDING_FLAG.dense) !== 0 },
    roof.rise,
  );
  const facade = facadeFor({ id, kind, material: set.material[i]!, colour: set.colour[i]!, roofColour: set.roofColour[i]! }, look, heights.wallTop, roof.shape);
  const wallC = colorOf(facade.wall), roofC = colorOf(facade.roof);

  // The base sits on the lowest ground under the footprint, so nothing floats and nothing is buried.
  let baseY = Infinity;
  for (const p of outer) baseY = Math.min(baseY, groundAt(cl, p[0], p[1], near0, near1));
  baseY -= 0.2;
  const y0 = baseY + heights.bottom, yTop = baseY + heights.wallTop;
  res.y0 = y0;
  res.y1 = yTop;
  const parapet = roof.shape === 'flat' && look === 'tropical' ? PARAPET_M : 0;

  const hasShop = (flags & BUILDING_FLAG.shop) !== 0 && heights.bottom === 0;
  const shopName = set.shop[i]! >= 0 ? names[set.shop[i]!]! : null;
  let signPlaced = false;

  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r]!;
    // Outward normal from the winding; for a hole, outward from the building is into the hole.
    const flip = (ringSign(ring) > 0 ? 1 : -1) * (r === 0 ? 1 : -1);
    for (let k = 0; k < ring.length; k++) {
      const [ax, az] = ring[k]!, [bx, bz] = ring[(k + 1) % ring.length]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.3) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      const nx = flip > 0 ? dz : -dz, nz = flip > 0 ? -dx : dx;
      const bays = Math.max(1, Math.round(len / BAY_M));
      // A shopfront on the walls that face the road.
      let faces = false;
      if (hasShop && r === 0 && len >= 3) {
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        const road = distToRoad(cl, near0, near1, mx, mz);
        faces = (cl.x[road.i]! - mx) * nx + (cl.z[road.i]! - mz) * nz > 0.5 * road.d;
      }
      const upper = faces ? Math.min(yTop, y0 + SHOPFRONT_M) : y0;
      if (faces) {
        const rows = (upper - y0) / SHOPFRONT_M;
        sinks.shop.quad(sinks.shop.vert(ax, y0, az, wallC, 0, 0), sinks.shop.vert(bx, y0, bz, wallC, bays, 0), sinks.shop.vert(bx, upper, bz, wallC, bays, rows), sinks.shop.vert(ax, upper, az, wallC, 0, rows), nx, 0, nz);
        if (shopName && !signPlaced && sinks.signNames.length < sinks.maxShops && yTop - upper >= 0.8 && len >= 4) {
          signPlaced = true;
          const w = Math.min(len * 0.8, 7), cx = (ax + bx) / 2, cz = (az + bz) / 2;
          const sy0 = upper + 0.15, sy1 = upper + 0.15 + Math.min(0.75, w / 8);
          const [u0, v0, u1, v1] = signUv(sinks.signNames.length);
          sinks.signNames.push(shopName);
          const e = 0.05;
          const px = cx + nx * e, pz = cz + nz * e;
          const white = col('#ffffff');
          sinks.signs.quad(
            sinks.signs.vert(px - dx * w / 2, sy0, pz - dz * w / 2, white, u0, v0),
            sinks.signs.vert(px + dx * w / 2, sy0, pz + dz * w / 2, white, u1, v0),
            sinks.signs.vert(px + dx * w / 2, sy1, pz + dz * w / 2, white, u1, v1),
            sinks.signs.vert(px - dx * w / 2, sy1, pz - dz * w / 2, white, u0, v1),
            nx, 0, nz,
          );
        }
      }
      if (upper < yTop) {
        const rows = Math.max(1, faces ? heights.rows - 1 : heights.rows);
        const span = yTop - upper;
        const wr = faces ? Math.max(1, Math.round(span / FLOOR_M)) : rows;
        sinks.walls.quad(sinks.walls.vert(ax, upper, az, wallC, 0, 0), sinks.walls.vert(bx, upper, bz, wallC, bays, 0), sinks.walls.vert(bx, yTop, bz, wallC, bays, wr), sinks.walls.vert(ax, yTop, az, wallC, 0, wr), nx, 0, nz);
      }
      if (parapet > 0) {
        const wr = heights.rows;
        sinks.walls.quad(sinks.walls.vert(ax, yTop, az, wallC, 0, wr), sinks.walls.vert(bx, yTop, bz, wallC, bays, wr), sinks.walls.vert(bx, yTop + parapet, bz, wallC, bays, wr + 0.2), sinks.walls.vert(ax, yTop + parapet, az, wallC, 0, wr + 0.2), nx, 0, nz);
      }
    }
  }

  // Roof.
  if (roof.shape !== 'flat' && corners) {
    pitchedRoof(sinks.roofs, corners, yTop, roof.rise, roof.shape, roofC, wallC);
  } else {
    try {
      const contour = outer.map((p) => new THREE.Vector2(p[0], p[1]));
      const holes = rings.slice(1).map((h) => h.map((p) => new THREE.Vector2(p[0], p[1])));
      const all = [...contour, ...holes.flat()];
      const faces = THREE.ShapeUtils.triangulateShape(contour, holes);
      const vs = all.map((p) => sinks.roofs.vert(p.x, yTop, p.y, roofC));
      for (const f of faces) sinks.roofs.tri(vs[f[0]!]!, vs[f[1]!]!, vs[f[2]!]!, 0, 1, 0);
    } catch {
      // A footprint that can't be triangulated is left without a roof.
    }
  }
  kept.push({ ring: outer });
  void HOUSE_KINDS;
  return true;
}

/** A gabled or hipped roof over a rectangle given by its four corners in order. */
function pitchedRoof(b: Builder, p: [number, number][], y: number, rise: number, shape: 'gabled' | 'hipped', roofC: THREE.Color, wallC: THREE.Color): void {
  const e01 = Math.hypot(p[1]![0] - p[0]![0], p[1]![1] - p[0]![1]);
  const e12 = Math.hypot(p[2]![0] - p[1]![0], p[2]![1] - p[1]![1]);
  // Rotate the corners so p0-p1 is a short side: the ridge runs along the long one.
  const c = e01 <= e12 ? p : [p[1]!, p[2]!, p[3]!, p[0]!];
  const mid = (a: [number, number], d: [number, number]): [number, number] => [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2];
  const ma = mid(c[0]!, c[1]!), mb = mid(c[2]!, c[3]!);
  const short = Math.min(e01, e12), long = Math.max(e01, e12);
  const t = shape === 'hipped' ? Math.min(0.5, short / 2 / long) : 0;
  const ra: V3 = [ma[0] + (mb[0] - ma[0]) * t, y + rise, ma[1] + (mb[1] - ma[1]) * t];
  const rb: V3 = [mb[0] - (mb[0] - ma[0]) * t, y + rise, mb[1] - (mb[1] - ma[1]) * t];
  const v = (q: [number, number]): V3 => [q[0], y, q[1]];
  const facet = (pts: V3[], color: THREE.Color, up: boolean) => {
    const idx = pts.map((q) => b.vert(q[0], q[1], q[2], color));
    const u = [pts[1]![0] - pts[0]![0], pts[1]![1] - pts[0]![1], pts[1]![2] - pts[0]![2]];
    const w = [pts[2]![0] - pts[0]![0], pts[2]![1] - pts[0]![1], pts[2]![2] - pts[0]![2]];
    let nx = u[1]! * w[2]! - u[2]! * w[1]!, ny = u[2]! * w[0]! - u[0]! * w[2]!, nz = u[0]! * w[1]! - u[1]! * w[0]!;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len, ny /= len, nz /= len;
    if (up && ny < 0) (nx = -nx), (ny = -ny), (nz = -nz);
    if (idx.length === 4) b.quad(idx[0]!, idx[1]!, idx[2]!, idx[3]!, nx, ny, nz);
    else b.tri(idx[0]!, idx[1]!, idx[2]!, nx, ny, nz);
  };
  // The two long slopes.
  facet([v(c[1]!), v(c[2]!), rb, ra], roofC, true);
  facet([v(c[3]!), v(c[0]!), ra, rb], roofC, true);
  if (shape === 'hipped') {
    facet([v(c[0]!), v(c[1]!), ra], roofC, true);
    facet([v(c[2]!), v(c[3]!), rb], roofC, true);
  } else {
    // Gable ends: triangles of wall.
    facet([v(c[0]!), v(c[1]!), ra], wallC, false);
    facet([v(c[2]!), v(c[3]!), rb], wallC, false);
  }
}
