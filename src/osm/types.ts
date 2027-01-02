/**
 * What the street view takes from OpenStreetMap, as compact arrays in its local metre frame
 * (x east, z south, from the route's start; see components/streetGeo.ts). One OsmPiece is the
 * answer for one small box along the route. Plain typed arrays and strings only, so a piece
 * moves between the worker, the page and IndexedDB without conversion.
 */

/** Bump when the shape or meaning of a piece changes: cached pieces of another version are ignored. */
export const OSM_DATA_VERSION = 3;

/** Features are kept this far from the route, m. */
export const CORRIDOR_M = 250;

export interface BuildingSet {
  n: number;
  /** Way id; negative for a multipolygon relation (-(relation * 16 + outer ring number)). */
  id: Float64Array;
  /** Middle of the footprint. */
  cx: Float32Array;
  cz: Float32Array;
  /** Tag values, NaN when not tagged. Heights in m. */
  height: Float32Array;
  minHeight: Float32Array;
  levels: Float32Array;
  minLevel: Float32Array;
  roofLevels: Float32Array;
  roofHeight: Float32Array;
  kind: Uint8Array;
  roofShape: Uint8Array;
  material: Uint8Array;
  /** 0xRRGGBB, or -1 when not tagged. */
  colour: Int32Array;
  roofColour: Int32Array;
  /** See BUILDING_FLAG. */
  flags: Uint8Array;
  /** Index into the piece's names of the shop or amenity's name, or -1. */
  shop: Int32Array;
  /** Per building, its rings in `ringPtStart` (outer ring first, then holes): n + 1 entries. */
  ringStart: Uint32Array;
  /** Per ring, its first point in `pts`: ring count + 1 entries. */
  ringPtStart: Uint32Array;
  /** x, z pairs. */
  pts: Float32Array;
}

/** `overhead`: a roof, canopy or structure on a layer above the ground: never extruded from the ground. */
export const BUILDING_FLAG = { part: 1, dense: 2, shop: 4, overhead: 8 } as const;

/** Roads, paths and railways: polylines (runs of a way that lie in the corridor). */
export interface LineSet {
  n: number;
  id: Float64Array;
  /** Which run of the way this is (a way leaving and re-entering the corridor has several). */
  run: Uint16Array;
  cls: Uint8Array;
  /** Tagged width, m, or NaN. */
  width: Float32Array;
  lanes: Uint8Array;
  flags: Uint16Array;
  layer: Int8Array;
  surface: Uint8Array;
  ptStart: Uint32Array;
  pts: Float32Array;
}

/** Bits of LineSet.flags. Left and right are as seen travelling along the way. */
export const LINE_FLAG = {
  oneway: 1,
  reverseOneway: 2,
  bridge: 4,
  tunnel: 8,
  sidewalkLeft: 16,
  sidewalkRight: 32,
  noSidewalk: 64,
  lit: 128,
} as const;

/** Things at a point: trees, lamps, signals, shops. `x`, `z` pairs; `dir` is a heading for the ones that face. */
export interface PointSet {
  n: number;
  id: Float64Array;
  x: Float32Array;
  z: Float32Array;
  /** Per kind of point: a variety (for a tree, its TREE_TAG), or a direction in radians, or the width of the road under a crossing. */
  a: Float32Array;
  b: Float32Array;
}

/** What each 5 m square is: see LAND. Covers a box, row by row from its north-west corner. */
export interface LandGrid {
  x0: number;
  z0: number;
  cell: number;
  w: number;
  h: number;
  data: Uint8Array;
}

export const LAND = { none: 0, grass: 1, wood: 2, water: 3, farm: 4, sand: 5, urban: 6, pitch: 7 } as const;

export interface OsmPiece {
  version: number;
  index: number;
  /** The box this piece covers, in local metres. */
  box: { minX: number; minZ: number; maxX: number; maxZ: number };
  buildings: BuildingSet;
  roads: LineSet;
  rails: LineSet;
  trees: PointSet;
  lamps: PointSet;
  signals: PointSet;
  /** `a` and `b` are the road's direction (dx, dz); the width is not needed beyond the road itself. */
  crossings: PointSet;
  land: LandGrid;
  names: string[];
}

export const emptyPoints = (): PointSet => ({
  n: 0,
  id: new Float64Array(0),
  x: new Float32Array(0),
  z: new Float32Array(0),
  a: new Float32Array(0),
  b: new Float32Array(0),
});

/** The bytes a piece takes, for the cache's size limit. */
export function pieceBytes(p: OsmPiece): number {
  let total = p.land.data.byteLength;
  for (const set of [p.buildings, p.roads, p.rails, p.trees, p.lamps, p.signals, p.crossings]) {
    for (const v of Object.values(set)) if (ArrayBuffer.isView(v)) total += v.byteLength;
  }
  for (const s of p.names) total += s.length * 2;
  return total;
}
