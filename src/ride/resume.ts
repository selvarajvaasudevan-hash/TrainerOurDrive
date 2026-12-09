import type { Recording, Sample } from '@/record/recording';
import { haversine } from '@/route/geo';
import type { Route } from '@/route/route';

/**
 * Resuming a ride after the page was reloaded or closed. A small snapshot of the ride in
 * progress is kept in this browser every few seconds and when the page goes. When the same route
 * is loaded again within 12 hours the rider is offered the ride back, paused, with its recording
 * carrying on (see RideRecorder.continuing). Nothing here touches the network.
 */
const KEY = 'trainerourdrive.rideState';
const VERSION = 1;

/** A saved ride older than this isn't offered any more, ms. */
export const RESUME_MAX_AGE_MS = 12 * 60 * 60 * 1000;
/** How often the snapshot is kept while riding, ms. */
export const STATE_SAVE_EVERY_MS = 5000;

/** Where a route's first or last point is. */
export interface LatLon {
  lat: number;
  lon: number;
}

/**
 * Identifies a route across loads: its name, length, and where it starts and ends. Not the point
 * count: a room's route is the host's GPX thinned to fewer points, and a ride in a room should
 * still match the full GPX. The ends tell apart two different roads that share a name and length.
 */
export interface RideRouteId {
  name: string;
  distanceM: number;
  start: LatLon;
  end: LatLon;
}

/** How far a route's first or last point may be from the saved one, m. */
export const ROUTE_END_TOLERANCE_M = 50;

const ends = (route: Route): { start: LatLon; end: LatLon } => {
  const a = route.points[0]!;
  const b = route.points.at(-1)!;
  return { start: { lat: a.lat, lon: a.lon }, end: { lat: b.lat, lon: b.lon } };
};

export const routeId = (route: Route): RideRouteId => ({
  name: route.name,
  distanceM: Math.round(route.totalDistance),
  ...ends(route),
});

/**
 * Same name, a length within 1 % (a thinned copy of the same road is a few metres shorter), and
 * first and last points within 50 m of the saved ones (thinning keeps both ends).
 */
export function sameRoute(id: RideRouteId, route: Route): boolean {
  if (id.name !== route.name || Math.abs(id.distanceM - route.totalDistance) > Math.max(5, id.distanceM * 0.01)) return false;
  const now = ends(route);
  return (
    haversine(id.start.lat, id.start.lon, now.start.lat, now.start.lon) <= ROUTE_END_TOLERANCE_M &&
    haversine(id.end.lat, id.end.lon, now.end.lat, now.end.lon) <= ROUTE_END_TOLERANCE_M
  );
}

const readLatLon = (v: unknown): LatLon | null => {
  const p = v as Record<string, unknown> | null | undefined;
  return finiteIn(p?.lat, -90, 90) && finiteIn(p?.lon, -180, 180) ? { lat: p.lat, lon: p.lon } : null;
};

export interface SavedRide {
  v: typeof VERSION;
  /** Unix ms. */
  savedAt: number;
  route: RideRouteId;
  /** What the ride was doing; a restored ride always starts paused. */
  status: 'riding' | 'paused';
  distance: number;
  movingMs: number;
  energyJ: number;
  climbed: number;
  /** Trainer difficulty, 0.05–1. */
  difficulty: number;
  /** `startedAt` of the recording this ride is writing, which identifies it; null if none. */
  recordingId: number | null;
}

const finiteIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Reads a saved snapshot, or null when it is damaged, from another version or older than 12 hours. */
export function parseSavedRide(raw: unknown, now: number): SavedRide | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const s = raw as Record<string, unknown>;
  const route = s.route as Record<string, unknown> | null | undefined;
  if (
    s.v !== VERSION ||
    !finiteIn(s.savedAt, 0, Number.MAX_SAFE_INTEGER) ||
    typeof route?.name !== 'string' ||
    route.name.length === 0 ||
    route.name.length > 120 ||
    !finiteIn(route.distanceM, 1, 1e8) ||
    (s.status !== 'riding' && s.status !== 'paused') ||
    !finiteIn(s.distance, 0, 1e8) ||
    !finiteIn(s.movingMs, 0, 1e9) ||
    !finiteIn(s.energyJ, 0, 1e12) ||
    !finiteIn(s.climbed, 0, 1e7) ||
    !finiteIn(s.difficulty, 0.0001, 1) ||
    !(s.recordingId === null || finiteIn(s.recordingId, 0, Number.MAX_SAFE_INTEGER))
  ) {
    return null;
  }
  const start = readLatLon(route.start);
  const end = readLatLon(route.end);
  if (!start || !end) return null;
  const age = now - s.savedAt;
  if (age < 0 || age >= RESUME_MAX_AGE_MS) return null;
  return {
    v: VERSION,
    savedAt: s.savedAt,
    route: { name: route.name, distanceM: route.distanceM, start, end },
    status: s.status,
    distance: s.distance,
    movingMs: s.movingMs,
    energyJ: s.energyJ,
    climbed: s.climbed,
    difficulty: s.difficulty,
    recordingId: s.recordingId,
  };
}

/** The saved ride, if there is a usable one. A stale or damaged one is removed. */
export function loadSavedRide(now: number = Date.now()): SavedRide | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return null;
    const parsed = parseSavedRide(JSON.parse(raw), now);
    if (!parsed) globalThis.localStorage?.removeItem(KEY);
    return parsed;
  } catch {
    return null;
  }
}

export function saveSavedRide(ride: SavedRide): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(ride));
  } catch {
    // Storage full or blocked: the ride just can't be resumed after a reload.
  }
}

export function clearSavedRide(): void {
  try {
    globalThis.localStorage?.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

/** Rider energy over recorded samples, J: one sample a second while riding, so watts × 1 s each. */
export const energyFromSamples = (samples: readonly Sample[]): number =>
  samples.reduce((sum, s) => sum + Math.max(0, s.power ?? 0), 0);

export interface ResumePlan {
  distance: number;
  movingMs: number;
  energyJ: number;
  climbed: number;
  /** The recording to carry on writing, or null to start a new one at the resume point. */
  recording: Recording | null;
  /** Where the numbers came from. */
  source: 'recording' | 'saved state';
}

/**
 * Where to put a resumed ride.
 *
 * The recording is the truth for the numbers whenever there is one for this ride: it is saved
 * every 30 s and when the page goes, the snapshot every 5 s, so after a crash the snapshot can be
 * ahead of it. Starting from the snapshot would make the recorded distance jump across the gap,
 * which Strava would read as a burst of speed; starting from the recording loses at most 30 s of
 * progress and keeps the file clean. A page reload saves both at the same moment, so nothing is
 * lost there. The snapshot's own numbers are used only when there is no recording yet (the ride
 * was under 30 s old), and then a new one is started.
 */
export function planResume(saved: SavedRide, rec: Recording | null): ResumePlan {
  const usable = rec !== null && rec.startedAt === saved.recordingId && !rec.ended && rec.samples.length > 0;
  if (usable) {
    return {
      distance: rec.samples.at(-1)!.distance,
      movingMs: rec.movingMs,
      energyJ: energyFromSamples(rec.samples),
      climbed: rec.climbed,
      recording: rec,
      source: 'recording',
    };
  }
  return {
    distance: saved.distance,
    movingMs: saved.movingMs,
    energyJ: saved.energyJ,
    climbed: saved.climbed,
    recording: null,
    source: 'saved state',
  };
}

/** "just now", "12 min ago", "3 h ago". */
export function formatAgo(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return `${h} h ago`;
}

/** What the ride panel shows about a saved ride. */
export interface ResumableRide {
  route: RideRouteId;
  /** Where it would resume, m (from the recording when there is one). */
  distance: number;
  savedAt: number;
}

export type ResumeOffer =
  | { kind: 'offer'; routeName: string; distanceM: number; savedAt: number }
  /** There is a saved ride, but its route isn't the one loaded: say how to get it back. */
  | { kind: 'hint'; routeName: string; distanceM: number; savedAt: number };

/**
 * What to offer. Nothing in a room (resuming is solo, and rooms aren't rejoined) or while a ride
 * is under way. The ride itself is offered once the same route is loaded and ready to ride.
 */
export function resumeOffer(
  resumable: ResumableRide | null,
  route: Route | null,
  status: 'ready' | 'riding' | 'paused' | 'finished' | null,
  inRoom: boolean,
): ResumeOffer | null {
  if (!resumable || inRoom || status === 'riding' || status === 'paused') return null;
  const base = { routeName: resumable.route.name, distanceM: resumable.distance, savedAt: resumable.savedAt };
  return route && status === 'ready' && sameRoute(resumable.route, route) ? { kind: 'offer', ...base } : { kind: 'hint', ...base };
}
