/**
 * Asking an Overpass server for the OpenStreetMap data inside a box. One request at a time,
 * a timeout on each, and a pause before trying again (on the next server) after a refusal
 * or a failure.
 */

export interface Box {
  south: number;
  west: number;
  north: number;
  east: number;
}

const AREA_LANDUSE = 'grass|forest|meadow|recreation_ground|village_green|cemetery|farmland|farmyard|orchard|vineyard|residential|commercial|retail|industrial|allotments|greenfield|brownfield|construction|quarry|basin|reservoir';
const AREA_LEISURE = 'park|garden|pitch|playground|golf_course|nature_reserve|common|dog_park|stadium|track|sports_centre';
const AREA_NATURAL = 'wood|scrub|grassland|water|wetland|beach|sand|heath|bare_rock|scree';
const RAILWAY = 'rail|light_rail|tram|subway|narrow_gauge|preserved|monorail';

/** The query for everything the street view draws, with full geometry, inside `b`. */
export function overpassQuery(b: Box): string {
  const box = `(${b.south.toFixed(6)},${b.west.toFixed(6)},${b.north.toFixed(6)},${b.east.toFixed(6)})`;
  const areas = (key: string, values: string) => `way["${key}"~"^(${values})$"]${box};relation["${key}"~"^(${values})$"]["type"="multipolygon"]${box};`;
  return [
    '[out:json][timeout:60];(',
    `way["building"]${box};way["building:part"]${box};`,
    `relation["building"]["type"="multipolygon"]${box};relation["building:part"]["type"="multipolygon"]${box};`,
    `way["highway"]${box};`,
    `node["natural"="tree"]${box};way["natural"="tree_row"]${box};`,
    `node["highway"="street_lamp"]${box};node["highway"="traffic_signals"]${box};node["highway"="crossing"]${box};`,
    `node["shop"]["name"]${box};node["amenity"]["name"]${box};`,
    areas('landuse', AREA_LANDUSE),
    areas('leisure', AREA_LEISURE),
    areas('natural', AREA_NATURAL),
    `way["waterway"~"^(river|stream|canal|drain|ditch)$"]${box};`,
    `way["railway"~"^(${RAILWAY})$"]${box};`,
    ');out geom;',
  ].join('');
}

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { type: string; ref: number; role: string; geometry?: { lat: number; lon: number }[] }[];
}

export interface OverpassJson {
  elements: OverpassElement[];
  remark?: string;
}

export class OverpassError extends Error {}

/** The server is rate limiting: some mirrors answer 200 with an HTML "Too Many Requests" page. */
export class OverpassBusyError extends OverpassError {}

export interface FetchOptions {
  endpoints: readonly string[];
  fetchImpl?: typeof fetch;
  /** Gives up on one request after this long, ms. */
  timeoutMs?: number;
  /** Requests tried across the servers before giving up. */
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  /** Which server to start with, remembered between calls: the last one that worked. */
  preferred?: { index: number };
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How long to wait before the next try after a failure, ms. */
export function backoffMs(status: number | null, attempt: number, retryAfterS: number | null): number {
  if (retryAfterS !== null && retryAfterS > 0) return Math.min(60_000, retryAfterS * 1000);
  const base = status === 429 ? 5000 : status === 504 || status === 503 ? 3000 : 1500;
  return Math.min(30_000, base * 2 ** Math.max(0, attempt - 1));
}

/**
 * Runs `query` on the first server, and on a 429, a gateway timeout, a server error, a timeout
 * or a network failure waits (longer each time) and tries the next one. A refusal that retrying
 * can't fix (a bad request) fails at once. Throws OverpassError when every try failed.
 */
export async function fetchOverpass(query: string, opts: FetchOptions): Promise<OverpassJson> {
  const doFetch = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const sleep = opts.sleep ?? defaultSleep;
  const attempts = opts.attempts ?? Math.max(4, opts.endpoints.length * 2);
  let last = 'no server';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (opts.signal?.aborted) throw new OverpassError('cancelled');
    const endpointIndex = ((opts.preferred?.index ?? 0) + attempt - 1) % opts.endpoints.length;
    const endpoint = opts.endpoints[endpointIndex]!;
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    opts.signal?.addEventListener('abort', onAbort);
    const timer = setTimeout(() => ctl.abort(), opts.timeoutMs ?? 45_000);
    let status: number | null = null;
    let retryAfter: number | null = null;
    try {
      // Browsers do not let a page set User-Agent; where one can (Node: tests, scripts) we say who we are.
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (typeof process !== 'undefined' && process.versions?.node) headers['User-Agent'] = 'Spinterra (+https://www.spinterra.ca)';
      const res = await doFetch(`${endpoint}?data=${encodeURIComponent(query)}`, { signal: ctl.signal, headers });
      status = res.status;
      if (res.ok) {
        // A page that is not JSON (it starts with "<", or says it is HTML) is the server saying it is busy.
        const body = await res.text();
        const type = res.headers?.get('content-type') ?? '';
        if (/html/i.test(type) || body.trimStart().startsWith('<')) {
          status = 429;
          const ra200 = Number(res.headers?.get('retry-after'));
          retryAfter = Number.isFinite(ra200) && ra200 > 0 ? ra200 : null;
          throw new OverpassBusyError('Map servers busy');
        }
        let json: OverpassJson;
        try {
          json = JSON.parse(body) as OverpassJson;
        } catch {
          throw new OverpassError('not JSON');
        }
        // A server that ran out of time or memory answers 200 with a remark and a partial result.
        if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new OverpassError(json.remark);
        if (!Array.isArray(json.elements)) throw new OverpassError('no elements');
        if (opts.preferred) opts.preferred.index = endpointIndex;
        return json;
      }
      const ra = Number(res.headers?.get('retry-after'));
      retryAfter = Number.isFinite(ra) && ra > 0 ? ra : null;
      last = `HTTP ${res.status}`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429 && res.status !== 408) throw new OverpassError(last);
    } catch (e) {
      if (e instanceof OverpassBusyError) last = e.message;
      else if (e instanceof OverpassError && status !== null && status >= 400 && status < 500 && status !== 429 && status !== 408) throw e;
      if (opts.signal?.aborted) throw new OverpassError('cancelled');
      last = e instanceof Error ? e.message : String(e);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
    if (attempt < attempts) await sleep(backoffMs(status, attempt, retryAfter));
  }
  throw new OverpassError(`Overpass failed: ${last}`);
}
