import type { Route } from './route';
import { haversine } from './geo';

/**
 * What a waypoint is for. `marker`: a distance marker ("1 km", GPX <type>Distance Marker</type>),
 * shown as a tick on the elevation strip. `landmark`: anything else (a place name), shown as a
 * street-view sign. A waypoint with no <type> is a landmark, as before types were read.
 */
export type WaypointKind = 'landmark' | 'marker';

/** A named point from the GPX file, snapped to the route. */
export interface RouteWaypoint {
  name: string;
  /** Distance along the route where it is closest, m. */
  distance: number;
  kind: WaypointKind;
}

/** A <wpt> as read from the file, before snapping. */
export interface GpxWaypoint {
  name: string;
  lat: number;
  lon: number;
  kind: WaypointKind;
  /**
   * The file's own distance for it (`sync:distance`), m. Only used to pick between equally close
   * spots where the route passes twice (a loop's start and finish), never as the distance itself.
   */
  hintDistance?: number;
}

export type RouteWithWaypoints = Route & { waypoints?: RouteWaypoint[] };

const MAX_WAYPOINTS = 200;
/** A waypoint further than this from the route is ignored (it is not on this ride). */
export const MAX_WAYPOINT_OFFSET_M = 400;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const clean = (s: string): string =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();

/**
 * "Alderwick (4.40 km)" → "Alderwick": the trailing distance is the strip's job, not the sign's.
 * Applied only to waypoints of type "Route Landmark".
 */
export const stripDistanceSuffix = (name: string): string => name.replace(/\s*\(\s*[\d.,]+\s*km\s*\)\s*$/i, '').trim();

/** The `<wpt>` elements of a GPX file that have a name. Works in the browser and in Node. */
export function parseGpxWaypoints(xml: string): GpxWaypoint[] {
  const out: GpxWaypoint[] = [];
  const re = /<wpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/wpt>)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && out.length < MAX_WAYPOINTS) {
    const attrs = m[1] ?? '';
    const lat = Number(/\blat\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]);
    const lon = Number(/\blon\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]);
    const inner = m[2] ?? '';
    const nameRaw = /<name>([\s\S]*?)<\/name>/i.exec(inner)?.[1];
    const typeRaw = /<type>([\s\S]*?)<\/type>/i.exec(inner)?.[1];
    const type = typeRaw ? clean(typeRaw) : '';
    const kind: WaypointKind = /^distance\s*marker$/i.test(type) ? 'marker' : 'landmark';
    const full = nameRaw ? clean(nameRaw) : '';
    // Only "Route Landmark" names carry a trailing "(x km)" to strip; other names stay as written.
    // A name that is only a distance keeps it rather than becoming empty.
    const isRouteLandmark = /^route\s*landmark$/i.test(type);
    const name = (isRouteLandmark ? stripDistanceSuffix(full) || full : full).slice(0, 40);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const hint = Number(/<(?:[\w.-]+:)?distance>\s*([^<]*?)\s*<\//i.exec(inner)?.[1]);
    out.push({ name, lat, lon, kind, ...(Number.isFinite(hint) ? { hintDistance: hint } : {}) });
  }
  return out;
}

/**
 * Points within this much of the closest one count as "also closest" when the route passes the
 * same spot twice; the waypoint's own distance (if the file has one) then picks between them.
 */
const PASS_TIE_M = 30;

/** Snap named points to the route; drop those that are off it. Sorted by distance along the route. */
export function snapWaypoints(
  route: Route,
  pts: (Omit<GpxWaypoint, 'kind'> & { kind?: WaypointKind })[],
  maxOffsetM = MAX_WAYPOINT_OFFSET_M,
): RouteWaypoint[] {
  const out: RouteWaypoint[] = [];
  for (const w of pts) {
    const near: { offset: number; distance: number }[] = [];
    let best = Infinity, at = 0;
    for (const p of route.points) {
      // Cheap reject before the exact distance.
      if (Math.abs(p.lat - w.lat) > 0.01 || Math.abs(p.lon - w.lon) > 0.01) continue;
      const d = haversine(w.lat, w.lon, p.lat, p.lon);
      near.push({ offset: d, distance: p.distance });
      if (d < best) {
        best = d;
        at = p.distance;
      }
    }
    if (best > maxOffsetM) continue;
    const hint = w.hintDistance;
    if (hint !== undefined) {
      // A loop's finish sits on its start: of the equally close passes, take the one nearest the hint.
      for (const c of near) {
        if (c.offset <= best + PASS_TIE_M && Math.abs(c.distance - hint) < Math.abs(at - hint)) at = c.distance;
      }
    }
    out.push({ name: w.name, distance: at, kind: w.kind ?? 'landmark' });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

/** Street-view signs: the place names. */
export const landmarks = (waypoints: RouteWaypoint[] | undefined): RouteWaypoint[] =>
  (waypoints ?? []).filter((w) => w.kind === 'landmark');

/** Elevation-strip ticks: the distance markers. */
export const markers = (waypoints: RouteWaypoint[] | undefined): RouteWaypoint[] =>
  (waypoints ?? []).filter((w) => w.kind === 'marker');

/**
 * The route with its GPX waypoints attached (`route.waypoints`), for the street view's signs.
 * Call it right after buildRoute with the GPX text. With no waypoints in the file the route is
 * returned unchanged and the street view falls back to place names from the map.
 */
export function withWaypoints(route: Route, gpxText: string): RouteWithWaypoints {
  try {
    const waypoints = snapWaypoints(route, parseGpxWaypoints(gpxText));
    return waypoints.length ? { ...route, waypoints } : route;
  } catch {
    return route;
  }
}
