import type { Route } from '@/route/route';

/** [longitude, latitude], the order map libraries use. */
export type LngLat = [number, number];

/** The route thinned for drawing, with how far along the route each point is, m. */
export interface DisplayLine {
  coords: LngLat[];
  dist: number[];
}

/** Points closer than this are dropped when drawing: the line looks the same and updates faster. */
export const DISPLAY_STEP_M = 15;

export function buildDisplayLine(route: Route, stepM = DISPLAY_STEP_M): DisplayLine {
  const coords: LngLat[] = [];
  const dist: number[] = [];
  const pts = route.points;
  let last = Number.NEGATIVE_INFINITY;
  pts.forEach((p, i) => {
    if (p.distance - last >= stepM || i === pts.length - 1) {
      coords.push([p.lon, p.lat]);
      dist.push(p.distance);
      last = p.distance;
    }
  });
  return { coords, dist };
}

/** The part of the line ridden so far, ending at the rider's exact position `here`. */
export function riddenCoords(line: DisplayLine, distance: number, here: LngLat): LngLat[] {
  let lo = 0;
  let hi = line.dist.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (line.dist[mid]! <= distance) lo = mid + 1;
    else hi = mid;
  }
  return [...line.coords.slice(0, lo), here];
}

export const normalizeDeg = (a: number): number => ((a % 360) + 360) % 360;

/** Compass bearing from one point to another, degrees clockwise from north (0 to 360). */
export function bearingDeg(from: LngLat, to: LngLat): number {
  const r = Math.PI / 180;
  const φ1 = from[1] * r;
  const φ2 = to[1] * r;
  const dλ = (to[0] - from[0]) * r;
  const y = Math.sin(dλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dλ);
  return normalizeDeg((Math.atan2(y, x) * 180) / Math.PI);
}

/** Shortest signed turn from `current` to `target`, -180 to 180. */
export function angleDiff(target: number, current: number): number {
  return normalizeDeg(target - current + 180) - 180;
}

/**
 * Eases the camera bearing toward the road ahead. It always turns the short way
 * round, and the time constant `tauS` stops it snapping on sharp bends.
 */
export function smoothBearing(current: number, target: number, dtS: number, tauS = 0.8): number {
  return normalizeDeg(current + angleDiff(target, current) * (1 - Math.exp(-dtS / tauS)));
}

/** Top padding that puts the rider in the lower part of the screen, px. */
export const chasePaddingTop = (heightPx: number, full: boolean): number => Math.round(heightPx * (full ? 0.4 : 0.3));
