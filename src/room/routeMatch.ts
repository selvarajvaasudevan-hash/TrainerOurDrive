import { haversine } from '@/route/geo';
import type { Route } from '@/route/route';
import type { RouteWaypoint, RouteWithWaypoints } from '@/route/routeWaypoints';
import { routeVideoKey } from '@/store/video';

/**
 * A room's route, identified: the host's GPX (name, point count, length) and, when the host
 * rides with it, their video's size and length. Carried in the host's presence so riders can
 * tell whether their own files are the same. Video times themselves never travel through the
 * room: each rider re-attaches them from their own copy of the GPX.
 */
export interface RouteFingerprint {
  name: string;
  /** Points in the host's GPX as loaded (before the room thinned them). */
  points: number;
  /** Its length, m, rounded. */
  distanceM: number;
  video?: { size: number; durationS: number };
}

export function fingerprintOf(local: Route, video?: { size: number; durationS: number } | null): RouteFingerprint {
  return {
    name: local.name,
    points: local.points.length,
    distanceM: Math.round(local.totalDistance),
    ...(video ? { video: { size: video.size, durationS: Math.round(video.durationS * 10) / 10 } } : {}),
  };
}

const MAX_NAME = 120;
const int = (v: unknown, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : null;

/** Reads a fingerprint from another browser; null for anything malformed. */
export function parseFingerprint(v: unknown): RouteFingerprint | null {
  if (typeof v !== 'object' || v === null) return null;
  const f = v as Record<string, unknown>;
  const name = typeof f.name === 'string' ? f.name.slice(0, MAX_NAME) : null;
  const points = int(f.points, 1_000_000);
  const distanceM = int(f.distanceM, 10_000_000);
  if (name === null || points === null || distanceM === null) return null;
  const out: RouteFingerprint = { name, points, distanceM };
  const vid = f.video as Record<string, unknown> | undefined;
  const size = int(vid?.size, Number.MAX_SAFE_INTEGER);
  const durationS = typeof vid?.durationS === 'number' && Number.isFinite(vid.durationS) && vid.durationS > 0 ? vid.durationS : null;
  if (size !== null && durationS !== null) out.video = { size, durationS };
  return out;
}

/** The local GPX is the one the fingerprint describes. */
export const sameGpx = (fp: RouteFingerprint, local: Route): boolean =>
  fp.name === local.name.slice(0, MAX_NAME) &&
  fp.points === local.points.length &&
  fp.distanceM === Math.round(local.totalDistance);

/** A shared point matches a local one this close, m (the room rounds coordinates to ~0.1 m). */
const MATCH_M = 2;
/** How far ahead in the local GPX to look for the next shared point. */
const LOOKAHEAD = 400;

/**
 * The room's route with this rider's own GPX re-attached: its video times, recorded times,
 * markers and signs, mapped onto the room's points. Distances stay the room's, so every rider
 * still measures on identical geometry.
 *
 * The room's route is the host's GPX thinned to points at least 10 m apart (shareRoute), so
 * each of its points is one of the local GPX's points, in order. Returns null when they don't
 * line up: a different GPX keeps riding the room's route as it is.
 */
export function reattachLocal(shared: Route, local: Route): Route | null {
  const sw = shared as RouteWithWaypoints;
  const lw = local as RouteWithWaypoints;
  if (!local.videoTimes && !local.elapsedTimes && !lw.waypoints?.length) return null;
  if (shared.name !== local.name.slice(0, MAX_NAME)) return null;

  // Each shared point, in order, to the index of the same point in the local GPX.
  const idx: number[] = [];
  let j = 0;
  for (const p of shared.points) {
    let found = -1;
    for (let k = j; k < Math.min(local.points.length, j + LOOKAHEAD); k++) {
      const q = local.points[k]!;
      if (haversine(p.lat, p.lon, q.lat, q.lon) <= MATCH_M) {
        found = k;
        break;
      }
    }
    if (found < 0) return null;
    idx.push(found);
    j = found + 1;
  }
  if (idx[0] !== 0 || idx.at(-1) !== local.points.length - 1) return null;

  const pick = (times: number[] | undefined) => (times ? idx.map((k) => times[k]!) : undefined);
  const videoTimes = pick(local.videoTimes);
  const elapsedTimes = pick(local.elapsedTimes);

  // Local distance → room distance, through the matched points.
  const localAt = idx.map((k) => local.points[k]!.distance);
  const toShared = (d: number): number => {
    if (d <= localAt[0]!) return 0;
    if (d >= localAt.at(-1)!) return shared.totalDistance;
    let lo = 0;
    let hi = localAt.length - 1;
    while (lo < hi - 1) {
      const m = (lo + hi) >> 1;
      if (localAt[m]! <= d) lo = m;
      else hi = m;
    }
    const f = (d - localAt[lo]!) / (localAt[hi]! - localAt[lo]!);
    return shared.points[lo]!.distance + (shared.points[hi]!.distance - shared.points[lo]!.distance) * f;
  };
  const waypoints: RouteWaypoint[] | undefined = lw.waypoints?.map((w) => ({ ...w, distance: toShared(w.distance) }));

  const out: RouteWithWaypoints = { ...sw, videoKey: routeVideoKey(local) };
  if (videoTimes) out.videoTimes = videoTimes;
  if (elapsedTimes) out.elapsedTimes = elapsedTimes;
  if (waypoints?.length) out.waypoints = waypoints;
  return out;
}

/**
 * What to tell a rider about the room's video, or null when there's nothing to say. Never
 * blocking: a rider without the video rides the same route on Street, 3D map or Flat.
 */
export function videoNotice(opts: {
  host: RouteFingerprint | null;
  iAmHost: boolean;
  route: Route;
  file: File | null;
}): string | null {
  const { host, iAmHost, route, file } = opts;
  if (iAmHost || !host?.video) return null;
  if (!route.videoTimes && !(route.elapsedTimes && file)) {
    return `The host is riding with the video for ${host.name}. To watch it too, load your own copy of the GPX in Route ride and choose its video. Until then you ride the same route on Street, 3D map or Flat.`;
  }
  if (!file) return 'The host is riding with the video. Choose your copy of the .mp4 in the Video view to watch it too.';
  if (file.size !== host.video.size) {
    return "Your video file isn't the same as the host's (a different size). It plays in step with your own GPX, but it may be a different version of the footage.";
  }
  return null;
}
