// Follows GlobeRide src/lib/gpxParser.ts (MIT, Copyright (c) 2026 Mason Wyatt):
// track points first, route points as a fallback, name from trk/metadata/rte.
// Rewritten as a text scanner so it needs no DOMParser and runs in tests and workers.
import { type RawPoint, type Route, buildRoute } from './route';
import { withWaypoints } from './routeWaypoints';

/** GPX files larger than this are refused before parsing. */
export const MAX_GPX_BYTES = 20 * 1024 * 1024;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeText(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .trim();
}

function attr(attrs: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

/** Text of the first <tag> (any namespace prefix) inside `xml`. */
function childText(xml: string, tag: string): string | null {
  const m = new RegExp(`<(?:[\\w.-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}\\s*>`).exec(xml);
  return m ? decodeText(m[1]!) : null;
}

/** All <tag …/> or <tag …>…</tag> elements as [attributes, inner XML]. */
function elements(xml: string, tag: string): [string, string][] {
  const re = new RegExp(
    `<(?:[\\w.-]+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}\\s*>)`,
    'g',
  );
  return Array.from(xml.matchAll(re), (m) => [m[1] ?? '', m[2] ?? '']);
}

/** The first <section>…</section> block, for finding the route's name. */
function block(xml: string, section: string): string | null {
  return new RegExp(`<(?:[\\w.-]+:)?${section}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${section}\\s*>`).exec(xml)?.[1] ?? null;
}

function numberOrNull(text: string | null): number | null {
  if (text === null || text === '') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function routeName(xml: string, fallback: string): string {
  for (const section of ['trk', 'metadata', 'rte']) {
    const inner = block(xml, section);
    // Only the section's own <name>, not a waypoint's further down.
    const name = inner ? childText(inner.split(/<(?:[\w.-]+:)?(?:trkseg|rtept|trkpt)\b/)[0]!, 'name') : null;
    if (name) return name;
  }
  return fallback;
}

/**
 * Reads a GPX 1.0/1.1 file into a route. Uses track points (<trkpt>) and
 * falls back to route points (<rtept>). Points with no elevation get it
 * interpolated from their neighbours; a file with none at all rides flat.
 * Named waypoints (<wpt>) are attached as `waypoints` when the file has any.
 */
export function parseGpx(xml: string, fallbackName = 'GPX route'): Route {
  if (!/<(?:[\w.-]+:)?gpx\b/.test(xml)) throw new Error("This isn't a GPX file (no <gpx> element).");

  const xmlNoComments = xml.replace(/<!--[\s\S]*?-->/g, '');
  let found = elements(xmlNoComments, 'trkpt');
  if (found.length === 0) found = elements(xmlNoComments, 'rtept');

  const raw: RawPoint[] = [];
  for (const [attrs, inner] of found) {
    const lat = Number(attr(attrs, 'lat'));
    const lon = Number(attr(attrs, 'lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const eleText = childText(inner, 'ele');
    const ele = eleText === null || eleText === '' ? null : Number(eleText);
    const point: RawPoint = { lat, lon, ele: ele !== null && Number.isFinite(ele) ? ele : null };
    // Video-sync GPX (sync:videoTime) and recorded tracks (<time>): kept per point for the video view.
    const videoTime = numberOrNull(childText(inner, 'videoTime'));
    if (videoTime !== null) point.videoTime = videoTime;
    const timeText = childText(inner, 'time');
    const time = timeText ? Date.parse(timeText) : Number.NaN;
    if (Number.isFinite(time)) point.time = time;
    raw.push(point);
  }

  if (raw.length < 2) throw new Error('The GPX file has fewer than 2 track or route points.');
  // Named <wpt> points ride along on the route (route.waypoints) for the street view's signs.
  return withWaypoints(buildRoute(routeName(xmlNoComments, fallbackName), raw), xmlNoComments);
}
