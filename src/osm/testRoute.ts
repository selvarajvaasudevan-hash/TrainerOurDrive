import type { Route } from '@/route/route';

/** A straight route heading east from (lat, lon), `km` long, optionally coming back the same way. For tests. */
export function straightRoute(lat: number, lon: number, km: number, outAndBack = false, name = 'test'): Route {
  const mPerLon = 111195 * Math.cos((lat * Math.PI) / 180);
  const points: Route['points'] = [];
  const step = 50;
  const n = Math.round((km * 1000) / step);
  for (let i = 0; i <= n; i++) points.push({ lat, lon: lon + (i * step) / mPerLon, ele: 10, distance: i * step });
  if (outAndBack) for (let i = n - 1; i >= 0; i--) points.push({ lat, lon: lon + (i * step) / mPerLon, ele: 10, distance: (2 * n - i) * step });
  const last = points[points.length - 1]!;
  return { name, points, totalDistance: last.distance, ascent: 0, descent: 0, minElevation: 10, maxElevation: 10, flat: true } as unknown as Route;
}
