import { spreadSteps } from '@/route/elevationClean';
import { type Route, pointAt } from '@/route/route';

/**
 * Local metre coordinates for the street view: x is east, z is south (so north is -z,
 * which is "forward" for a three.js camera), y is up. The origin is the route's start.
 */
export interface Frame {
  lat0: number;
  lon0: number;
  mPerLon: number;
}

const M_PER_DEG_LAT = 111195;

export function makeFrame(route: Route): Frame {
  const p = route.points[0] ?? { lat: 0, lon: 0 };
  return { lat0: p.lat, lon0: p.lon, mPerLon: M_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180) };
}

export function toLocal(f: Frame, lon: number, lat: number): [number, number] {
  return [(lon - f.lon0) * f.mPerLon, -(lat - f.lat0) * M_PER_DEG_LAT];
}

export function toLonLat(f: Frame, x: number, z: number): [number, number] {
  return [f.lon0 + x / f.mPerLon, f.lat0 - z / M_PER_DEG_LAT];
}

/** The road as evenly spaced points, smoothed so GPS jitter doesn't make the road wobble. */
export interface Centerline {
  step: number;
  n: number;
  x: Float32Array;
  /**
   * The ground height under the rider, m: the route's elevation with the GPS spikes taken out,
   * and with legs that run side by side (a U-turn, an out-and-back) brought to one height.
   * The rider, the road and the scenery all take their height from this (see `groundAt`).
   */
  y: Float32Array;
  z: Float32Array;
  /** Unit direction of travel (x, z) at each point. */
  tx: Float32Array;
  tz: Float32Array;
  totalDistance: number;
  /** Where the samples are, for `groundAt`; made when first needed. */
  field?: GroundField;
}

export interface RoadPoint {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
}

export const ROAD_STEP_M = 3;

function movingAverage(src: Float32Array, half: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const a = Math.max(0, i - half), b = Math.min(src.length - 1, i + half);
    let sum = 0;
    for (let k = a; k <= b; k++) sum += src[k]!;
    out[i] = sum / (b - a + 1);
  }
  return out;
}

function median(src: Float32Array, half: number): Float32Array {
  const out = new Float32Array(src.length);
  const win: number[] = [];
  for (let i = 0; i < src.length; i++) {
    win.length = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(src.length - 1, i + half); k++) win.push(src[k]!);
    win.sort((p, q) => p - q);
    out[i] = win[win.length >> 1]!;
  }
  return out;
}

/** No two neighbours differ by more than `maxStep`: a forward and a backward pass. */
export function limitSteps(y: Float32Array, maxStep: number): void {
  for (let i = 1; i < y.length; i++) y[i] = Math.min(y[i - 1]! + maxStep, Math.max(y[i - 1]! - maxStep, y[i]!));
  for (let i = y.length - 2; i >= 0; i--) y[i] = Math.min(y[i + 1]! + maxStep, Math.max(y[i + 1]! - maxStep, y[i]!));
}

/** Points closer than this to the one before are GPS noise for the scenery's height. */
export const MIN_POINT_GAP_M = 3;
/** The steepest the scenery's ground is allowed to be. The ride's own gradient readout is not touched. */
export const SCENERY_MAX_GRADE = 0.1;
/** Legs of the route this far apart along it are different legs, however close they are in the plan, m. */
export const LEG_SEPARATION_M = 150;
/** Legs closer than this in plan share one ground; beyond BLEND_ZERO_M they do not. m. */
export const BLEND_FULL_M = 26;
export const BLEND_ZERO_M = 38;
/** Legs further apart in height than this are a real bridge, tunnel or switchback and stay apart, m. */
export const BLEND_MAX_DY_M = 4;
/** The pull between legs fades in and out over this much route either side of where they lie together, m. */
export const BLEND_FEATHER_M = 90;

/**
 * The route's elevation as the scenery wants it: points under 3 m apart dropped, a median over
 * about 20 m against spikes, the gradient clamped, a moving average over about 50 m. Gaps in the
 * track are bridged by the straight line the route already has across them.
 */
export function sceneryElevations(route: Route, step: number, n: number): Float32Array {
  const pts: { d: number; e: number }[] = [];
  for (const p of route.points) {
    const last = pts[pts.length - 1];
    if (!last || p.distance - last.d >= MIN_POINT_GAP_M) pts.push({ d: p.distance, e: p.ele });
  }
  const end = route.points[route.points.length - 1];
  if (end && pts.length && end.distance - pts[pts.length - 1]!.d > 0.01) {
    // Keep the route's real end.
    if (end.distance - pts[pts.length - 1]!.d < MIN_POINT_GAP_M && pts.length > 1) pts[pts.length - 1] = { d: end.distance, e: end.ele };
    else pts.push({ d: end.distance, e: end.ele });
  }
  const y = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const d = i * step;
    while (j + 1 < pts.length - 1 && pts[j + 1]!.d <= d) j++;
    const a = pts[j], b = pts[Math.min(j + 1, pts.length - 1)];
    if (!a || !b) continue;
    const span = b.d - a.d;
    const t = span > 0 ? Math.min(1, Math.max(0, (d - a.d) / span)) : 0;
    y[i] = a.e + (b.e - a.e) * t;
  }
  // A step of a couple of metres between two flat stretches is a GPS artefact: spread it into a gentle ramp.
  spreadSteps(y, step);
  const m = median(y, 3);
  limitSteps(m, SCENERY_MAX_GRADE * step);
  return movingAverage(m, 8);
}

/**
 * Brings legs that run side by side to one height, so there is one ground there and not two
 * sheets a few metres apart. A sample is pulled to the midpoint between itself and the other leg
 * when, in plan, the other leg is near (BLEND_FULL_M to BLEND_ZERO_M), far along the route
 * (LEG_SEPARATION_M), and within BLEND_MAX_DY_M in height. Legs further apart in height are a
 * bridge, a tunnel or a real switchback and stay as they are.
 */
export function blendLegs(x: Float32Array, z: Float32Array, y: Float32Array, step: number): Float32Array {
  const n = y.length;
  const cell = BLEND_ZERO_M;
  const cells = new Map<number, number[]>();
  const key = (cx: number, cz: number) => cx * 100003 + cz;
  for (let i = 0; i < n; i++) {
    const k = key(Math.floor(x[i]! / cell), Math.floor(z[i]! / cell));
    const list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  const sepSamples = LEG_SEPARATION_M / step;
  // Where legs lie side by side: how strongly (0..1 by their distance in plan), and how far each sample
  // would move (to the midpoint with the other leg).
  const weight = new Float32Array(n), move = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(x[i]! / cell), cz = Math.floor(z[i]! / cell);
    let sw = 0, sy = 0, wmax = 0;
    for (let a = -1; a <= 1; a++) {
      for (let b = -1; b <= 1; b++) {
        const list = cells.get(key(cx + a, cz + b));
        if (!list) continue;
        for (const k of list) {
          if (Math.abs(k - i) < sepSamples) continue;
          if (Math.abs(y[k]! - y[i]!) > BLEND_MAX_DY_M) continue;
          const d = Math.hypot(x[k]! - x[i]!, z[k]! - z[i]!);
          if (d >= BLEND_ZERO_M) continue;
          const w = d <= BLEND_FULL_M ? 1 : (BLEND_ZERO_M - d) / (BLEND_ZERO_M - BLEND_FULL_M);
          sw += w;
          sy += w * y[k]!;
          if (w > wmax) wmax = w;
        }
      }
    }
    if (sw > 0) {
      weight[i] = wmax;
      move[i] = (wmax * (sy / sw - y[i]!)) / 2;
    }
  }
  // Feather: the pull fades in over BLEND_FEATHER_M of route as the legs approach each other, and out after.
  const out = Float32Array.from(y);
  const reach = Math.round(BLEND_FEATHER_M / step);
  let any = false;
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(n - 1, i + reach); j++) {
      if (weight[j] === 0) continue;
      const taper = 1 - Math.abs(i - j) / (reach + 1);
      // Scale the move of j by how strong the pull is at j, and by the taper: the largest wins.
      const m = move[j]! * taper;
      if (Math.abs(m) > Math.abs(best)) best = m;
    }
    if (best !== 0) {
      out[i] = y[i]! + best;
      any = true;
    }
  }
  if (!any) return out;
  // Take the corners off, and keep the slope gentle.
  const soft = movingAverage(out, 4);
  limitSteps(soft, SCENERY_MAX_GRADE * step);
  return soft;
}

export function buildCenterline(route: Route, frame: Frame, heightScale = 1): Centerline {
  const step = ROAD_STEP_M;
  const n = Math.max(2, Math.floor(route.totalDistance / step) + 1);
  const x = new Float32Array(n), z = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = pointAt(route, i * step);
    const [px, pz] = toLocal(frame, p.lon, p.lat);
    x[i] = px;
    z[i] = pz;
  }
  const ele = sceneryElevations(route, step, n);
  const ele0 = ele[0] ?? 0;
  for (let i = 0; i < n; i++) ele[i] = (ele[i]! - ele0) * heightScale;
  // Light smoothing of the position (about +-6 m).
  const sx = movingAverage(x, 2), sz = movingAverage(z, 2);
  // Keep the ends where the route really starts and ends.
  sx[0] = x[0]!;
  sz[0] = z[0]!;
  sx[n - 1] = x[n - 1]!;
  sz[n - 1] = z[n - 1]!;
  const sy = blendLegs(sx, sz, ele, step);
  const tx = new Float32Array(n), tz = new Float32Array(n);
  let lastX = 0, lastZ = -1;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3);
    const dx = sx[b]! - sx[a]!, dz = sz[b]! - sz[a]!;
    const len = Math.hypot(dx, dz);
    if (len > 0.5) {
      lastX = dx / len;
      lastZ = dz / len;
    }
    tx[i] = lastX;
    tz[i] = lastZ;
  }
  return { step, n, x: sx, y: sy, z: sz, tx, tz, totalDistance: (n - 1) * step };
}

// ---- one ground height for everything ----

export interface GroundField {
  cell: number;
  cells: Map<number, Int32Array>;
}

const FIELD_CELL_M = 150;
const FIELD_STRIDE = 2;
/** How far a sample of the road can still pull on the ground height, m. */
export const FIELD_REACH_M = 150;
const fieldKey = (cx: number, cz: number) => cx * 100003 + cz;

function buildField(cl: Centerline): GroundField {
  const lists = new Map<number, number[]>();
  for (let i = 0; i < cl.n; i += FIELD_STRIDE) {
    const k = fieldKey(Math.floor(cl.x[i]! / FIELD_CELL_M), Math.floor(cl.z[i]! / FIELD_CELL_M));
    const list = lists.get(k);
    if (list) list.push(i);
    else lists.set(k, [i]);
  }
  const cells = new Map<number, Int32Array>();
  for (const [k, list] of lists) cells.set(k, Int32Array.from(list));
  return { cell: FIELD_CELL_M, cells };
}

/**
 * The ground height at a point beside the road, m. Every piece of scenery takes its height from
 * here, and the rider's own height is the same centreline (`roadAt`), so nothing floats or sinks.
 *
 * The answer comes from the road's samples around the point, the nearer the heavier. Those are
 * the samples in the window [w0, w1] (the stretch being built) and any others within
 * BLEND_MAX_DY_M of the height there: the other leg of a U-turn, whose ground was already brought
 * to the same height, counts, so two chunks on either side of a turn agree on one surface. A
 * real bridge or switchback, several metres higher or lower, does not count.
 */
export function groundAt(cl: Centerline, x: number, z: number, w0: number, w1: number): number {
  const lo = Math.max(0, w0), hi = Math.min(cl.n - 1, w1);
  let bi = lo, bd = Infinity;
  for (let i = lo; i <= hi; i++) {
    const dx = cl.x[i]! - x, dz = cl.z[i]! - z;
    const d = dx * dx + dz * dz;
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  const yRef = cl.y[bi]!;
  const f = (cl.field ??= buildField(cl));
  const cx = Math.floor(x / f.cell), cz = Math.floor(z / f.cell);
  const reach2 = FIELD_REACH_M * FIELD_REACH_M;
  let sw = 0, sy = 0;
  for (let a = -1; a <= 1; a++) {
    for (let b = -1; b <= 1; b++) {
      const list = f.cells.get(fieldKey(cx + a, cz + b));
      if (!list) continue;
      for (let m = 0; m < list.length; m++) {
        const k = list[m]!;
        const dx = cl.x[k]! - x, dz = cl.z[k]! - z;
        const d2 = dx * dx + dz * dz;
        if (d2 > reach2) continue;
        const yk = cl.y[k]!;
        if ((k < lo || k > hi) && Math.abs(yk - yRef) > BLEND_MAX_DY_M) continue;
        const q = d2 + 1;
        const w = 1 / (q * q * q);
        // Each sample speaks for the road around it: its height, and the slope along the road at it.
        const k0 = Math.max(0, k - 1), k1 = Math.min(cl.n - 1, k + 1);
        const slope = (cl.y[k1]! - cl.y[k0]!) / ((k1 - k0) * cl.step);
        sw += w;
        sy += w * (yk - slope * (dx * cl.tx[k]! + dz * cl.tz[k]!));
      }
    }
  }
  return sw > 0 ? sy / sw : yRef;
}

/**
 * The closest point of the route to (x, z), anywhere along it: how far, and which sample.
 * Only for things within FIELD_REACH_M; further out it says Infinity.
 */
export function nearestRoute(cl: Centerline, x: number, z: number): { d: number; i: number } {
  const f = (cl.field ??= buildField(cl));
  const cx = Math.floor(x / f.cell), cz = Math.floor(z / f.cell);
  let best = Infinity, bi = 0;
  for (let a = -1; a <= 1; a++) {
    for (let b = -1; b <= 1; b++) {
      const list = f.cells.get(fieldKey(cx + a, cz + b));
      if (!list) continue;
      for (let m = 0; m < list.length; m++) {
        const k = list[m]!;
        const dx = cl.x[k]! - x, dz = cl.z[k]! - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) (best = d2), (bi = k);
      }
    }
  }
  if (best === Infinity) return { d: Infinity, i: 0 };
  // The samples in the field are every other one: look at the segments either side of the best.
  let d = Math.sqrt(best), at = bi;
  for (const [a, b] of [[bi - 1, bi], [bi, bi + 1], [bi - 2, bi - 1], [bi + 1, bi + 2]] as const) {
    if (a < 0 || b > cl.n - 1) continue;
    const sx = cl.x[b]! - cl.x[a]!, sz = cl.z[b]! - cl.z[a]!;
    const len2 = sx * sx + sz * sz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - cl.x[a]!) * sx + (z - cl.z[a]!) * sz) / len2)) : 0;
    const dd = Math.hypot(cl.x[a]! + sx * t - x, cl.z[a]! + sz * t - z);
    if (dd < d) (d = dd), (at = t < 0.5 ? a : b);
  }
  return { d, i: at };
}

/**
 * An earlier leg of the route (further back than LEG_SEPARATION_M along it) that lies on top of
 * sample i, within `reachM` in plan and BLEND_MAX_DY_M in height: the road there is the same road.
 * Returns that sample, or -1.
 */
export function earlierLeg(cl: Centerline, i: number, reachM = 11): number {
  const f = (cl.field ??= buildField(cl));
  const x = cl.x[i]!, z = cl.z[i]!;
  const cx = Math.floor(x / f.cell), cz = Math.floor(z / f.cell);
  const sep = LEG_SEPARATION_M / cl.step;
  let best = reachM * reachM, bi = -1;
  for (let a = -1; a <= 1; a++) {
    for (let b = -1; b <= 1; b++) {
      const list = f.cells.get(fieldKey(cx + a, cz + b));
      if (!list) continue;
      for (let m = 0; m < list.length; m++) {
        const k = list[m]!;
        if (k > i - sep) continue;
        const dx = cl.x[k]! - x, dz = cl.z[k]! - z;
        const d2 = dx * dx + dz * dz;
        if (d2 < best && Math.abs(cl.y[k]! - cl.y[i]!) <= BLEND_MAX_DY_M) (best = d2), (bi = k);
      }
    }
  }
  return bi;
}

/** An offset edge may not shrink below this share of the centreline's own step (else the strip pinches to nothing). */
const BEND_MIN_FORWARD = 0.3;
/**
 * However tight the bend (a U-turn round a median), the road keeps at least this much each side of the
 * centreline, so the rider always has road under the wheels. Where that is more than the bend's radius the
 * inner edges overlap, flat and the same colour, which shows nothing.
 */
export const BEND_MIN_OFFSET_M = 3.4;

/**
 * How far out each side of the road an offset may go at samples i0..i1 (index 0 is sample i0): the
 * inside of a bend folds over beyond its radius. An offset at lateral L moves forward between two
 * samples by A + L*B (A along the centreline, B from the turning of the normal), so L is held
 * where that is still a share of the step. The strip (road, sidewalk, ground) then stays a strip,
 * with no flipped or self-crossing polygons, however tight the bend.
 */
export function bendLimits(cl: Centerline, i0: number, i1: number): { right: Float32Array; left: Float32Array } {
  const n = i1 - i0 + 1;
  const right = new Float32Array(n).fill(Infinity), left = new Float32Array(n).fill(Infinity);
  const edgeRight = new Map<number, number>(), edgeLeft = new Map<number, number>();
  const lo = Math.max(0, i0 - 3), hi = Math.min(cl.n - 2, i1 + 2);
  for (let i = lo; i <= hi; i++) {
    let tx = cl.tx[i]! + cl.tx[i + 1]!, tz = cl.tz[i]! + cl.tz[i + 1]!;
    const len = Math.hypot(tx, tz) || 1;
    tx /= len;
    tz /= len;
    const A = (cl.x[i + 1]! - cl.x[i]!) * tx + (cl.z[i + 1]! - cl.z[i]!) * tz;
    // The normal to the right is (-tz, tx).
    const B = (-cl.tz[i + 1]! + cl.tz[i]!) * tx + (cl.tx[i + 1]! - cl.tx[i]!) * tz;
    const room = Math.max(0.5, A - BEND_MIN_FORWARD * cl.step);
    if (B < -1e-6) edgeRight.set(i, room / -B);
    if (B > 1e-6) edgeLeft.set(i, room / B);
  }
  for (let i = i0; i <= i1; i++) {
    for (let e = i - 2; e <= i + 1; e++) {
      const r = edgeRight.get(e), l = edgeLeft.get(e);
      if (r !== undefined) right[i - i0] = Math.min(right[i - i0]!, Math.max(BEND_MIN_OFFSET_M, r));
      if (l !== undefined) left[i - i0] = Math.min(left[i - i0]!, Math.max(BEND_MIN_OFFSET_M, l));
    }
  }
  return { right, left };
}

/** Calls `fn` for the samples that may lie in the box (every other one: the box is padded by the caller). */
export function forSamplesIn(cl: Centerline, minX: number, minZ: number, maxX: number, maxZ: number, fn: (i: number) => void): void {
  const f = (cl.field ??= buildField(cl));
  for (let cx = Math.floor(minX / f.cell); cx <= Math.floor(maxX / f.cell); cx++) {
    for (let cz = Math.floor(minZ / f.cell); cz <= Math.floor(maxZ / f.cell); cz++) {
      const list = f.cells.get(fieldKey(cx, cz));
      if (!list) continue;
      for (let m = 0; m < list.length; m++) {
        const k = list[m]!;
        if (cl.x[k]! >= minX && cl.x[k]! <= maxX && cl.z[k]! >= minZ && cl.z[k]! <= maxZ) fn(k);
      }
    }
  }
}

/** Position and direction at a distance along the road, interpolated. */
export function roadAt(cl: Centerline, distance: number, out: RoadPoint = { x: 0, y: 0, z: 0, tx: 0, tz: -1 }): RoadPoint {
  const f = Math.min(Math.max(distance / cl.step, 0), cl.n - 1);
  const i = Math.min(Math.floor(f), cl.n - 2);
  const t = f - i;
  out.x = cl.x[i]! + (cl.x[i + 1]! - cl.x[i]!) * t;
  out.y = cl.y[i]! + (cl.y[i + 1]! - cl.y[i]!) * t;
  out.z = cl.z[i]! + (cl.z[i + 1]! - cl.z[i]!) * t;
  const dx = cl.tx[i]! + (cl.tx[i + 1]! - cl.tx[i]!) * t, dz = cl.tz[i]! + (cl.tz[i + 1]! - cl.tz[i]!) * t;
  const len = Math.hypot(dx, dz) || 1;
  out.tx = dx / len;
  out.tz = dz / len;
  return out;
}

/** A point `lateral` metres to the right of the road (negative: left) at a distance along it. */
export function roadOffset(cl: Centerline, distance: number, lateral: number, out?: RoadPoint): RoadPoint {
  const p = roadAt(cl, distance, out);
  // Right-hand side when looking along the road: (-tz, tx).
  p.x += -p.tz * lateral;
  p.z += p.tx * lateral;
  return p;
}

/** Compass-style heading used for facing things along the road: rotation about y so that -z is forward. */
export const headingY = (p: { tx: number; tz: number }): number => Math.atan2(-p.tx, -p.tz);

/** Estimates speed from distance updates that arrive now and then, and glides between them. */
export class Tracker {
  private d: number;
  private t: number;
  private v = 0;
  /** Longest stretch, s, to keep gliding without a fresh update. */
  constructor(distance: number, now: number, private readonly maxGlideS = 1.5, private readonly maxSpeed = 25) {
    this.d = distance;
    this.t = now;
  }
  set(distance: number, now: number): void {
    const dt = (now - this.t) / 1000;
    if (dt > 0.05) {
      const inst = Math.min(this.maxSpeed, Math.max(0, (distance - this.d) / dt));
      // A jump (teleport, restart) is not a speed.
      this.v = Math.abs(distance - this.d) > 60 ? 0 : this.v === 0 ? inst : this.v * 0.5 + inst * 0.5;
      this.d = distance;
      this.t = now;
    } else if (distance !== this.d) {
      this.d = distance;
    }
  }
  /** Where it is now, in metres, gliding at the estimated speed. */
  at(now: number): number {
    return this.d + this.v * Math.min(this.maxGlideS, Math.max(0, (now - this.t) / 1000));
  }
  speed(): number {
    return this.v;
  }
  stop(): void {
    this.v = 0;
  }
}
