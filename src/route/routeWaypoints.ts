import type { Route } from './route';
import { haversine } from './geo';

/** A named point from the GPX file, snapped to the route. */
export interface RouteWaypoint {
  name: string;
  /** Distance along the route where it is closest, m. */
  distance: number;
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

/** The `<wpt>` elements of a GPX file that have a name. Works in the browser and in Node. */
export function parseGpxWaypoints(xml: string): { name: string; lat: number; lon: number }[] {
  const out: { name: string; lat: number; lon: number }[] = [];
  const re = /<wpt\b([^>]*?)(?:\/>|>([\s\S]*?)<\/wpt>)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) && out.length < MAX_WAYPOINTS) {
    const attrs = m[1] ?? '';
    const lat = Number(/\blat\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]);
    const lon = Number(/\blon\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]);
    const nameRaw = /<name>([\s\S]*?)<\/name>/i.exec(m[2] ?? '')?.[1];
    const name = nameRaw ? clean(nameRaw).slice(0, 40) : '';
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    out.push({ name, lat, lon });
  }
  return out;
}

/** Snap named points to the route; drop those that are off it. Sorted by distance along the route. */
export function snapWaypoints(route: Route, pts: { name: string; lat: number; lon: number }[], maxOffsetM = MAX_WAYPOINT_OFFSET_M): RouteWaypoint[] {
  const out: RouteWaypoint[] = [];
  for (const w of pts) {
    let best = Infinity, at = 0;
    for (const p of route.points) {
      // Cheap reject before the exact distance.
      if (Math.abs(p.lat - w.lat) > 0.01 || Math.abs(p.lon - w.lon) > 0.01) continue;
      const d = haversine(w.lat, w.lon, p.lat, p.lon);
      if (d < best) {
        best = d;
        at = p.distance;
      }
    }
    if (best <= maxOffsetM) out.push({ name: w.name, distance: at });
  }
  return out.sort((a, b) => a.distance - b.distance);
}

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
