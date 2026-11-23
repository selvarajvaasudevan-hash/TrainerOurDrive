import { type Route, buildRoute } from '@/route/route';

/** [lat, lon, ele] as stored in rooms.route. */
export type SharedPoint = [number, number, number];

/** Points closer together than this are thinned out before sharing. */
const MIN_SPACING_M = 10;
/** Upper bound on shared points; must match the database check. */
export const MAX_SHARED_POINTS = 6000;
export const MAX_ROUTE_NAME = 120;

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/**
 * Thins a route to points at least 10 m apart (wider for very long routes,
 * to stay under the cap), keeping the first and last. Everyone in a room —
 * the host included — rides the route rebuilt from these points, so all
 * riders measure distance on identical geometry.
 */
export function shareRoute(route: Route): SharedPoint[] {
  const spacing = Math.max(MIN_SPACING_M, route.totalDistance / (MAX_SHARED_POINTS - 2));
  const pts = route.points;
  const kept = [pts[0]!];
  for (let i = 1; i < pts.length - 1; i++) {
    if (pts[i]!.distance - kept.at(-1)!.distance >= spacing) kept.push(pts[i]!);
  }
  kept.push(pts.at(-1)!);
  return kept.map((p) => [round(p.lat, 6), round(p.lon, 6), round(p.ele, 1)]);
}

/**
 * Rebuilds a route from shared points. The data comes from the network, so
 * it's checked before use; throws with a readable message if it's malformed.
 */
export function routeFromShared(name: unknown, points: unknown): Route {
  if (!Array.isArray(points) || points.length < 2 || points.length > MAX_SHARED_POINTS) {
    throw new Error("The room's route is missing or damaged.");
  }
  const raw = points.map((p) => {
    if (!Array.isArray(p) || p.length !== 3 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw new Error("The room's route is damaged.");
    }
    const [lat, lon, ele] = p as SharedPoint;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error("The room's route has invalid coordinates.");
    return { lat, lon, ele };
  });
  const label = typeof name === 'string' && name.trim() ? name.trim().slice(0, MAX_ROUTE_NAME) : 'Room route';
  return buildRoute(label, raw);
}
