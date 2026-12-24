import { type Frame, toLonLat } from '@/components/streetGeo';
import { CORRIDOR_M } from './types';

/**
 * Splits the route into the small boxes the map data is fetched in. A stretch the route
 * covers twice (out and back, or a loop that retraces itself) is planned once: a point within
 * COVER_M of an earlier planned point needs nothing new, because the earlier box already holds
 * its surroundings.
 */

/** Route length one box covers, m. */
export const PIECE_M = 2000;
/** A point this close to an earlier one is already covered, m. */
export const COVER_M = 40;
/** The box reaches this far past the route, m: the corridor, and a little more. */
export const BOX_PAD_M = CORRIDOR_M + 20;
/** A covered stretch longer than this ends the box it interrupts, m. */
const GAP_M = 100;
const STEP_M = 25;

export interface PlannedPiece {
  index: number;
  /** Route distance of the first and last point planned in it, m. */
  d0: number;
  d1: number;
  /** In local metres. */
  box: { minX: number; minZ: number; maxX: number; maxZ: number };
  /** In degrees, for the request. */
  bbox: { south: number; west: number; north: number; east: number };
}

export interface Plan {
  pieces: PlannedPiece[];
  /** Which pieces hold the surroundings of the route from `dA` to `dB`, m. */
  piecesFor(dA: number, dB: number): number[];
}

export function planPieces(x: ArrayLike<number>, z: ArrayLike<number>, dist: ArrayLike<number>, frame: Frame, pieceM = PIECE_M): Plan {
  const n = x.length;
  // The route as samples at most STEP_M apart.
  const sd: number[] = [], sx: number[] = [], sz: number[] = [];
  for (let i = 0; i < n; i++) {
    sd.push(dist[i]!), sx.push(x[i]!), sz.push(z[i]!);
    if (i + 1 >= n) break;
    const len = Math.hypot(x[i + 1]! - x[i]!, z[i + 1]! - z[i]!);
    for (let k = 1; k * STEP_M < len; k++) {
      const t = (k * STEP_M) / len;
      sd.push(dist[i]! + (dist[i + 1]! - dist[i]!) * t);
      sx.push(x[i]! + (x[i + 1]! - x[i]!) * t);
      sz.push(z[i]! + (z[i + 1]! - z[i]!) * t);
    }
  }

  const hash = new Map<number, { x: number; z: number; piece: number }[]>();
  const key = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);
  const coveredBy = (px: number, pz: number): number => {
    const cx = Math.floor(px / COVER_M), cz = Math.floor(pz / COVER_M);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        for (const p of hash.get(key(gx, gz)) ?? []) if (Math.hypot(p.x - px, p.z - pz) <= COVER_M) return p.piece;
      }
    }
    return -1;
  };
  const register = (px: number, pz: number, piece: number) => {
    const k = key(Math.floor(px / COVER_M), Math.floor(pz / COVER_M));
    const list = hash.get(k);
    if (list) list.push({ x: px, z: pz, piece });
    else hash.set(k, [{ x: px, z: pz, piece }]);
  };

  interface Open { index: number; d0: number; d1: number; minX: number; minZ: number; maxX: number; maxZ: number }
  const done: Open[] = [];
  let open: Open | null = null;
  const samplePiece = new Int32Array(sd.length);
  let lastNewD = 0;
  for (let s = 0; s < sd.length; s++) {
    const px = sx[s]!, pz = sz[s]!, d = sd[s]!;
    const by = coveredBy(px, pz);
    if (by >= 0) {
      samplePiece[s] = by;
      if (open && d - lastNewD > GAP_M) {
        done.push(open);
        open = null;
      }
      continue;
    }
    if (open && d - open.d0 >= pieceM) {
      done.push(open);
      open = null;
    }
    if (!open) open = { index: done.length, d0: d, d1: d, minX: px, minZ: pz, maxX: px, maxZ: pz };
    open.d1 = d;
    open.minX = Math.min(open.minX, px);
    open.maxX = Math.max(open.maxX, px);
    open.minZ = Math.min(open.minZ, pz);
    open.maxZ = Math.max(open.maxZ, pz);
    lastNewD = d;
    samplePiece[s] = open.index;
    register(px, pz, open.index);
  }
  if (open) done.push(open);

  const pieces: PlannedPiece[] = done.map((o, index) => {
    const box = { minX: o.minX - BOX_PAD_M, minZ: o.minZ - BOX_PAD_M, maxX: o.maxX + BOX_PAD_M, maxZ: o.maxZ + BOX_PAD_M };
    const [west, north] = toLonLat(frame, box.minX, box.minZ);
    const [east, south] = toLonLat(frame, box.maxX, box.maxZ);
    return { index, d0: o.d0, d1: o.d1, box, bbox: { south, west, north, east } };
  });

  const lowerBound = (v: number): number => {
    let lo = 0, hi = sd.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sd[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return {
    pieces,
    piecesFor(dA, dB) {
      const found = new Set<number>();
      const a = Math.max(0, lowerBound(dA) - 1);
      for (let s = a; s < sd.length && sd[s]! <= dB; s++) found.add(samplePiece[s]!);
      return [...found].sort((p, q) => p - q);
    },
  };
}
