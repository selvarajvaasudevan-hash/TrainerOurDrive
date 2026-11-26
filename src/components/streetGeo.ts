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
  y: Float32Array;
  z: Float32Array;
  /** Unit direction of travel (x, z) at each point. */
  tx: Float32Array;
  tz: Float32Array;
  totalDistance: number;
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

export function buildCenterline(route: Route, frame: Frame, heightScale = 1): Centerline {
  const step = ROAD_STEP_M;
  const n = Math.max(2, Math.floor(route.totalDistance / step) + 1);
  const x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = pointAt(route, i * step);
    const [px, pz] = toLocal(frame, p.lon, p.lat);
    x[i] = px;
    z[i] = pz;
    y[i] = (p.ele - (route.points[0]?.ele ?? 0)) * heightScale;
  }
  // Light smoothing of the position (about +-6 m) and more of the height (about +-15 m).
  const sx = movingAverage(x, 2), sz = movingAverage(z, 2), sy = movingAverage(y, 5);
  // Keep the ends where the route really starts and ends.
  sx[0] = x[0]!;
  sz[0] = z[0]!;
  sx[n - 1] = x[n - 1]!;
  sz[n - 1] = z[n - 1]!;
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
