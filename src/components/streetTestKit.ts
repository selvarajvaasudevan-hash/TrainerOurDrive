import * as THREE from 'three';
import { OsmWorld } from '@/osm/world';
import { pieceFixture } from '@/osm/pieceFixture';
import type { BuildingSet, LineSet, OsmPiece } from '@/osm/types';
import { buildRoute } from '@/route/route';
import { type Centerline, buildCenterline, makeFrame, roadOffset } from './streetGeo';
import { buildOsmChunk, type OsmChunkGeometry, type OsmDebugRecord } from './streetOsm';

/** Helpers for the street-view scenery tests: routes drawn in local metres, hand-made map pieces, and what is above the camera. */

export const M_PER_DEG = 111195;
export const LAT0 = 45, LON0 = -63;
export const M_PER_LON = M_PER_DEG * Math.cos((LAT0 * Math.PI) / 180);

export type P = [x: number, z: number, ele: number];

/** Densify `pts` so no two are more than `step` apart (elevation interpolated). */
export function densify(pts: P[], step = 10): P[] {
  const out: P[] = [pts[0]!];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, a[2] + ((b[2] - a[2]) * k) / n]);
  }
  return out;
}

export function centerlineOf(pts: P[]): Centerline {
  const raw = pts.map(([x, z, ele]) => ({ lat: LAT0 - z / M_PER_DEG, lon: LON0 + x / M_PER_LON, ele }));
  const route = buildRoute('t', raw);
  return buildCenterline(route, makeFrame(route));
}

/** A half circle of radius r from (x, z0) round to (x, z0 + 2r), bulging towards +x, with elevation from e0 to e1. */
export function uTurn(x: number, z0: number, r: number, e0: number, e1: number): P[] {
  const out: P[] = [];
  for (let k = 1; k < 12; k++) {
    const a = -Math.PI / 2 + (Math.PI * k) / 12;
    out.push([x + r * Math.cos(a), z0 + r + r * Math.sin(a), e0 + ((e1 - e0) * k) / 12]);
  }
  return out;
}

/** Out along z = 0 and back along z = `sep` (so the legs lie `sep` apart), the return leg at another height. */
export function outAndBack(sep: number, e0: number, e1: number, len = 400, rise = 0): P[] {
  const out: P[] = densify([[0, 0, e0], [len, 0, e0 + rise]]);
  const turn = uTurn(len, 0, sep / 2, e0 + rise, e1 + rise);
  const back = densify([[len, sep, e1 + rise], [0, sep, e1 + rise * 2]]);
  return [...out, ...turn, ...back];
}

// ---- measuring what is above the camera ----

export const CAM_HEIGHT = 2.5;
export const SOLID = ['ground', 'walls', 'shopWalls', 'roofs'] as const;

/** Heights of every solid triangle that covers (x, z) and lies above `y`. */
export function above(geos: OsmChunkGeometry[], x: number, z: number, y: number): number[] {
  const hits: number[] = [];
  for (const g of geos) {
    for (const name of SOLID) {
      const geo = g[name];
      if (!geo) continue;
      const pos = geo.getAttribute('position') as THREE.BufferAttribute;
      const idx = geo.getIndex();
      const n = idx ? idx.count : pos.count;
      for (let t = 0; t < n; t += 3) {
        const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
        const ax = pos.getX(a), az = pos.getZ(a), bx = pos.getX(b), bz = pos.getZ(b), cx = pos.getX(c), cz = pos.getZ(c);
        if (Math.max(ax, bx, cx) < x || Math.min(ax, bx, cx) > x || Math.max(az, bz, cz) < z || Math.min(az, bz, cz) > z) continue;
        const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(d) < 1e-9) continue;
        const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
        if (u < 0 || v < 0 || w < 0) continue;
        const ty = u * pos.getY(a) + v * pos.getY(b) + w * pos.getY(c);
        if (ty > y) hits.push(ty);
      }
    }
  }
  return hits;
}

/** The chunks a rider at `d` has, built as the app builds them (shared claims, the others live). */
export function chunksAround(cl: Centerline, world: OsmWorld, d: number, debug?: OsmDebugRecord[]): OsmChunkGeometry[] {
  const k0 = Math.max(0, Math.floor((d - 420) / 200)), k1 = Math.floor(Math.min(cl.totalDistance, d + 650) / 200);
  const claims = new Map<number, number>();
  const live = new Set<number>();
  const out: OsmChunkGeometry[] = [];
  for (let k = k0; k <= k1; k++) {
    live.add(k);
    out.push(buildOsmChunk({ cl, d0: k * 200, d1: (k + 1) * 200, world, look: 'tropical', drive: 'left', seed: k, chunk: k, claims, isLive: (o) => live.has(o), ...(debug ? { debug } : {}) }));
  }
  return out;
}

/**
 * Solid surfaces above the camera at `d`, other than an overhead structure with at least 5 m of
 * clearance over the road.
 */
export function solidAboveCamera(cl: Centerline, world: OsmWorld, d: number): number {
  const cam = roadOffset(cl, Math.max(0, d - 5), -1.5);
  const hits = above(chunksAround(cl, world, d), cam.x, cam.z, cam.y + CAM_HEIGHT);
  return hits.filter((h) => h - cam.y < 5).length;
}

export const emptyWorld = () => new OsmWorld();

export function rides(cl: Centerline, from = 0, to = cl.totalDistance, every = 30): number[] {
  const out: number[] = [];
  for (let d = from; d <= Math.min(to, cl.totalDistance); d += every) out.push(d);
  return out;
}

// ---- pieces made by hand ----

export interface RoadSpec {
  id: number;
  cls: number;
  layer?: number;
  flags?: number;
  pts: [number, number][];
}
export interface BuildingSpec {
  id: number;
  kind?: number;
  flags?: number;
  ring: [number, number][];
}

export function lineSet(specs: RoadSpec[]): LineSet {
  const n = specs.length;
  const pts: number[] = [];
  const ptStart = [0];
  for (const s of specs) {
    for (const p of s.pts) pts.push(p[0], p[1]);
    ptStart.push(pts.length / 2);
  }
  return {
    n,
    id: Float64Array.from(specs.map((s) => s.id)),
    run: new Uint16Array(n),
    cls: Uint8Array.from(specs.map((s) => s.cls)),
    width: new Float32Array(n).fill(Number.NaN),
    lanes: new Uint8Array(n),
    flags: Uint16Array.from(specs.map((s) => s.flags ?? 0)),
    layer: Int8Array.from(specs.map((s) => s.layer ?? 0)),
    surface: new Uint8Array(n),
    ptStart: Uint32Array.from(ptStart),
    pts: Float32Array.from(pts),
  };
}

export function buildingSet(specs: BuildingSpec[]): BuildingSet {
  const n = specs.length;
  const nan = () => new Float32Array(n).fill(Number.NaN);
  const pts: number[] = [];
  const ringPtStart = [0];
  const ringStart = new Uint32Array(n + 1);
  specs.forEach((s, i) => {
    for (const p of s.ring) pts.push(p[0], p[1]);
    ringPtStart.push(pts.length / 2);
    ringStart[i] = i;
  });
  ringStart[n] = n;
  return {
    n,
    id: Float64Array.from(specs.map((s) => s.id)),
    cx: Float32Array.from(specs.map((s) => s.ring.reduce((a, p) => a + p[0], 0) / s.ring.length)),
    cz: Float32Array.from(specs.map((s) => s.ring.reduce((a, p) => a + p[1], 0) / s.ring.length)),
    height: nan(),
    minHeight: nan(),
    levels: nan(),
    minLevel: nan(),
    roofLevels: nan(),
    roofHeight: nan(),
    kind: Uint8Array.from(specs.map((s) => s.kind ?? 0)),
    roofShape: new Uint8Array(n),
    material: new Uint8Array(n),
    colour: new Int32Array(n).fill(-1),
    roofColour: new Int32Array(n).fill(-1),
    flags: Uint8Array.from(specs.map((s) => s.flags ?? 0)),
    shop: new Int32Array(n).fill(-1),
    ringStart,
    ringPtStart: Uint32Array.from(ringPtStart),
    pts: Float32Array.from(pts),
  };
}

export function worldWith(roads: RoadSpec[], buildings: BuildingSpec[]): OsmWorld {
  const base = pieceFixture(0, { minX: -600, minZ: -600, maxX: 1500, maxZ: 900 });
  const piece: OsmPiece = { ...base, buildings: buildingSet(buildings), roads: lineSet(roads) };
  const w = new OsmWorld();
  w.add(piece);
  return w;
}

export const box = (x: number, z: number, w: number, h: number): [number, number][] => [[x, z], [x + w, z], [x + w, z + h], [x, z + h]];

