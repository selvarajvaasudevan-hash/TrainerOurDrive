// Adapted from GlobeRide src/lib/gpxParser.ts and src/lib/gradientCalculator.ts
// (MIT, Copyright (c) 2026 Mason Wyatt). See NOTICE.md.
import { removeSpikes, spreadSteps } from './elevationClean';
import { clamp, haversine } from './geo';

export interface RoutePoint {
  lat: number;
  lon: number;
  /** Elevation, m. */
  ele: number;
  /** Cumulative distance from the start, m. */
  distance: number;
}

export interface Route {
  name: string;
  points: RoutePoint[];
  /** m */
  totalDistance: number;
  /** Total climbing and descending, m. */
  ascent: number;
  descent: number;
  minElevation: number;
  maxElevation: number;
  /** True when the GPX had no elevation at all, so the route is flat. */
  flat: boolean;
  /**
   * Seconds into the route's video at each point, aligned 1:1 with `points`. Only set when
   * every kept point had one (`sync:videoTime` in a video-sync GPX).
   */
  videoTimes?: number[];
  /**
   * Seconds since the first point, from each point's <time>, aligned 1:1 with `points`. Only
   * set when every kept point had a time. A fallback for videos recorded with the GPX: used as
   * video times only when a loaded video's length matches (decided when the video is loaded).
   */
  elapsedTimes?: number[];
  /**
   * The local GPX this route's video timing came from (see store/video.ts routeVideoKey). Set on
   * a room's shared route after a rider re-attaches their own GPX, so the video and sync offset
   * they chose for that GPX follow them into the room.
   */
  videoKey?: string;
}

export interface RawPoint {
  lat: number;
  lon: number;
  /** null when the GPX point had no usable <ele>. */
  ele: number | null;
  /** `sync:videoTime`, s; null or missing when the point has none. */
  videoTime?: number | null;
  /** <time> as Unix ms; null or missing when the point has none. */
  time?: number | null;
}

/** Points closer than this to the previous one are dropped (duplicate fixes). */
const MIN_STEP_M = 0.5;

/** Smoothing window for grade: GPS elevation is noisy over a few metres. */
export const GRADE_WINDOW_M = 40;

/** Grades beyond this are treated as data errors and clamped. */
export const MAX_ROUTE_GRADE_PCT = 25;

/**
 * Fills missing elevations by interpolating between the nearest known
 * neighbours (or copying the nearest one at the ends). GlobeRide treats an
 * elevation of exactly 0 as missing, which breaks sea-level routes; here only
 * a genuinely absent value is.
 */
function fillElevation(raw: RawPoint[]): { ele: number[]; flat: boolean } {
  const known = raw.flatMap((p, i) => (p.ele === null ? [] : [i]));
  if (known.length === 0) return { ele: raw.map(() => 0), flat: true };

  const ele = new Array<number>(raw.length);
  let k = 0;
  for (let i = 0; i < raw.length; i++) {
    const own = raw[i]!.ele;
    if (own !== null) {
      ele[i] = own;
      continue;
    }
    while (k < known.length - 1 && known[k + 1]! < i) k++;
    const before = known[k]! < i ? known[k]! : null;
    const after = known.find((j) => j > i) ?? null;
    if (before === null) ele[i] = raw[after!]!.ele!;
    else if (after === null) ele[i] = raw[before]!.ele!;
    else ele[i] = raw[before]!.ele! + ((raw[after]!.ele! - raw[before]!.ele!) * (i - before)) / (after - before);
  }
  return { ele, flat: false };
}

/** Builds a route with cumulative distance and climbing stats from raw points. */
export function buildRoute(name: string, raw: RawPoint[]): Route {
  const { ele, flat } = fillElevation(raw);

  const points: RoutePoint[] = [];
  // The raw points that survive, so per-point times stay attached to the right point.
  const kept: RawPoint[] = [];
  let distance = 0;
  for (let i = 0; i < raw.length; i++) {
    const p = raw[i]!;
    const prev = points.at(-1);
    if (prev) {
      const step = haversine(prev.lat, prev.lon, p.lat, p.lon);
      if (step < MIN_STEP_M) {
        // Standing still (a stop in recorded footage): the kept point takes the time the stop
        // ended, so the video skips the stop instead of playing it over the next few metres.
        kept[kept.length - 1] = laterTimes(kept[kept.length - 1]!, p);
        continue;
      }
      distance += step;
    }
    points.push({ lat: p.lat, lon: p.lon, ele: ele[i]!, distance });
    kept.push(p);
  }

  if (points.length < 2 || distance < 10) throw new Error('The route is too short to ride (under 10 m).');

  let ascent = 0;
  let descent = 0;
  for (let i = 1; i < points.length; i++) {
    const d = points[i]!.ele - points[i - 1]!.ele;
    if (d > 0) ascent += d;
    else descent -= d;
  }
  const eles = points.map((p) => p.ele);

  const route: Route = {
    name,
    points,
    totalDistance: distance,
    ascent,
    descent,
    minElevation: Math.min(...eles),
    maxElevation: Math.max(...eles),
    flat,
  };
  const videoTimes = allFinite(kept.map((p) => p.videoTime));
  if (videoTimes) route.videoTimes = videoTimes;
  const clock = allFinite(kept.map((p) => p.time));
  if (clock) {
    // Counted from the file's first fix, not the first kept point, which may carry the end of
    // an opening stop: a recorded video starts at the first fix.
    const first = raw[0]!.time;
    const zero = typeof first === 'number' && Number.isFinite(first) ? first : clock[0]!;
    route.elapsedTimes = clock.map((t) => (t - zero) / 1000);
  }
  return route;
}

/** `kept` with the video time and clock time of `later` (a merged duplicate) where it has them. */
function laterTimes(kept: RawPoint, later: RawPoint): RawPoint {
  const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
  return {
    ...kept,
    ...(finite(later.videoTime) ? { videoTime: later.videoTime } : {}),
    ...(finite(later.time) ? { time: later.time } : {}),
  };
}

/** The values when every one is a finite number, else null. */
function allFinite(values: (number | null | undefined)[]): number[] | null {
  return values.every((v): v is number => typeof v === 'number' && Number.isFinite(v)) ? (values as number[]) : null;
}

/** Index of the last point at or before `distance` (binary search). */
function segmentAt(route: Route, distance: number): number {
  const pts = route.points;
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid]!.distance <= distance) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Position and elevation at a distance along the route, interpolated. */
export function pointAt(route: Route, distance: number): RoutePoint {
  const d = clamp(distance, 0, route.totalDistance);
  const i = segmentAt(route, d);
  const a = route.points[i]!;
  const b = route.points[Math.min(i + 1, route.points.length - 1)]!;
  const span = b.distance - a.distance;
  const t = span > 0 ? (d - a.distance) / span : 0;
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lon: a.lon + (b.lon - a.lon) * t,
    ele: a.ele + (b.ele - a.ele) * t,
    distance: d,
  };
}

export const elevationAt = (route: Route, distance: number): number => pointAt(route, distance).ele;

/**
 * Grade in percent at a distance, as the slope across a window centred on it.
 * Near the ends the window shrinks to what's available.
 */
export function gradeAt(route: Route, distance: number, windowM = GRADE_WINDOW_M): number {
  const d0 = clamp(distance - windowM / 2, 0, route.totalDistance);
  const d1 = clamp(distance + windowM / 2, 0, route.totalDistance);
  if (d1 - d0 < 1) return 0;
  const slope = (elevationAt(route, d1) - elevationAt(route, d0)) / (d1 - d0);
  return clamp(slope * 100, -MAX_ROUTE_GRADE_PCT, MAX_ROUTE_GRADE_PCT);
}

const CLEAN_STEP_M = 3;
const cleanCache = new WeakMap<Route, { ele: Float32Array; changed: Uint32Array }>();

/** The elevation sampled every CLEAN_STEP_M with GPS spikes and steps taken out, and a running count of the samples that were changed. */
function cleanedProfile(route: Route): { ele: Float32Array; changed: Uint32Array } {
  const hit = cleanCache.get(route);
  if (hit) return hit;
  const n = Math.max(2, Math.floor(route.totalDistance / CLEAN_STEP_M) + 1);
  const raw = new Float32Array(n);
  for (let i = 0; i < n; i++) raw[i] = elevationAt(route, i * CLEAN_STEP_M);
  const ele = Float32Array.from(raw);
  removeSpikes(ele, CLEAN_STEP_M);
  spreadSteps(ele, CLEAN_STEP_M);
  const changed = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) changed[i + 1] = changed[i]! + (Math.abs(ele[i]! - raw[i]!) > 1e-3 ? 1 : 0);
  const out = { ele, changed };
  cleanCache.set(route, out);
  return out;
}

/**
 * The grade the trainer is told to give: like `gradeAt`, but over the elevation with one-off spikes and
 * steps taken out (a 2.4 m jump in 20 m in the recording would otherwise be a +6 % bump for 40 m).
 * Where the recording has nothing of the kind, it is exactly `gradeAt`.
 */
export function trainerGradeAt(route: Route, distance: number, windowM = GRADE_WINDOW_M): number {
  const { ele, changed } = cleanedProfile(route);
  const d0 = clamp(distance - windowM / 2, 0, route.totalDistance);
  const d1 = clamp(distance + windowM / 2, 0, route.totalDistance);
  if (d1 - d0 < 1) return 0;
  const a = Math.max(0, Math.floor(d0 / CLEAN_STEP_M) - 1), b = Math.min(ele.length - 1, Math.ceil(d1 / CLEAN_STEP_M) + 1);
  if (changed[b + 1]! - changed[a]! === 0) return gradeAt(route, distance, windowM);
  const at = (d: number): number => {
    const f = Math.min(ele.length - 1, Math.max(0, d / CLEAN_STEP_M));
    const i = Math.min(ele.length - 2, Math.floor(f));
    return ele[i]! + (ele[i + 1]! - ele[i]!) * (f - i);
  };
  return clamp(((at(d1) - at(d0)) / (d1 - d0)) * 100, -MAX_ROUTE_GRADE_PCT, MAX_ROUTE_GRADE_PCT);
}

/** Steepest smoothed climb on the route, %, sampled every 10 m. */
export function maxGrade(route: Route): number {
  let max = 0;
  for (let d = 0; d <= route.totalDistance; d += 10) max = Math.max(max, gradeAt(route, d));
  return max;
}

/** Evenly spaced [distance, elevation] samples for drawing the profile. */
export function profileSamples(route: Route, count = 300): [number, number][] {
  const n = Math.max(2, count);
  return Array.from({ length: n }, (_, i) => {
    const d = (route.totalDistance * i) / (n - 1);
    return [d, elevationAt(route, d)];
  });
}
