import type { Route } from './route';

/**
 * Maps distance along a route to time in the route's video and back, from per-point video
 * times (`route.videoTimes`, or `route.elapsedTimes` for a matching recorded video).
 *
 * The video never drives the ride: the ride's simulated distance is looked up here to find
 * the frame to show. Distances are always the app's own route distances (`route.points`),
 * never the file's `sync:distance`, so the video lines up with what the ride engine uses.
 *
 * Video time may stand still between points (the camera stopped). Those stretches hold the
 * frame: their slope is 0 and nothing divides by a zero time step.
 */
export interface VideoIndex {
  /** Route distance at each point, m; strictly increasing. */
  distance: number[];
  /** Video time at each point, s; non-decreasing. */
  time: number[];
  /**
   * Smoothed seconds of video per metre at each segment's midpoint (segment i runs from point
   * i to i + 1). One shorter than `distance`.
   */
  slope: number[];
  /** Midpoint of each segment, m. */
  mid: number[];
}

/** Segments either side averaged when smoothing the slope. */
const SLOPE_HALF_WINDOW = 2;

/**
 * Builds the index, or null when the times can't be used: a different count from the route's
 * points, fewer than 2, not finite, ever going backwards, or never moving (a zero-length video).
 */
export function buildVideoIndex(route: Route, times: readonly number[] | undefined): VideoIndex | null {
  const pts = route.points;
  if (!times || times.length !== pts.length || pts.length < 2) return null;
  for (let i = 0; i < times.length; i++) {
    const t = times[i]!;
    if (!Number.isFinite(t) || (i > 0 && t < times[i - 1]!)) return null;
  }
  if (times.at(-1)! <= times[0]!) return null;

  const distance = pts.map((p) => p.distance);
  const time = [...times];
  const n = distance.length - 1; // segments
  const slope: number[] = new Array(n);
  const mid: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    // Length-weighted average over a few segments: total video time over total distance.
    // buildRoute keeps points at least 0.5 m apart, so the span is never zero.
    const a = Math.max(0, i - SLOPE_HALF_WINDOW);
    const b = Math.min(n, i + 1 + SLOPE_HALF_WINDOW);
    slope[i] = (time[b]! - time[a]!) / (distance[b]! - distance[a]!);
    mid[i] = (distance[i]! + distance[i + 1]!) / 2;
  }
  return { distance, time, slope, mid };
}

/** Index of the last entry of `xs` (sorted ascending) that is <= x, clamped to [0, xs.length - 2]. */
function segmentOf(xs: readonly number[], x: number): number {
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi - 1) {
    const m = (lo + hi) >> 1;
    if (xs[m]! <= x) lo = m;
    else hi = m;
  }
  return lo;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Video time for a distance along the route, s. Clamped to the first and last frame. */
export function videoTimeAt(index: VideoIndex, distanceM: number): number {
  const { distance, time } = index;
  const d = clamp(distanceM, distance[0]!, distance.at(-1)!);
  const i = segmentOf(distance, d);
  const d0 = distance[i]!;
  const d1 = distance[i + 1]!;
  const t = (d - d0) / (d1 - d0);
  return time[i]! + (time[i + 1]! - time[i]!) * t;
}

/**
 * Smoothed seconds of video per metre at a distance (the sample route: about 0.09 to 0.29). Rider
 * speed times this is the playback rate that keeps the video in step. 0 where the video stands
 * still. Interpolated between segment midpoints, so it changes gradually.
 */
export function slopeAt(index: VideoIndex, distanceM: number): number {
  const { mid, slope } = index;
  if (slope.length === 1 || distanceM <= mid[0]!) return slope[0]!;
  if (distanceM >= mid.at(-1)!) return slope.at(-1)!;
  const i = segmentOf(mid, distanceM);
  const t = (distanceM - mid[i]!) / (mid[i + 1]! - mid[i]!);
  return slope[i]! + (slope[i + 1]! - slope[i]!) * t;
}

/**
 * Distance along the route where the video reaches time `t`, m (for seeking and scrubbing).
 * Clamped to the ends. Where the video holds still, the first distance showing that frame.
 */
export function distanceAtVideoTime(index: VideoIndex, t: number): number {
  const { distance, time } = index;
  if (t <= time[0]!) return distance[0]!;
  if (t >= time.at(-1)!) {
    // The earliest point that already shows the last frame.
    let j = time.length - 1;
    while (j > 0 && time[j - 1]! >= t) j--;
    return distance[j]!;
  }
  // First point with time >= t; the one before is strictly earlier, so the step isn't zero.
  let lo = 0;
  let hi = time.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (time[m]! < t) lo = m + 1;
    else hi = m;
  }
  const a = lo - 1;
  const f = (t - time[a]!) / (time[lo]! - time[a]!);
  return distance[a]! + (distance[lo]! - distance[a]!) * f;
}
