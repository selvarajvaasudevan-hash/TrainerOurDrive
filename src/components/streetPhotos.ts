import type { Route } from '@/route/route';
import { angleDiff, bearingDeg, buildDisplayLine, type LngLat } from './camera3d';

/**
 * Street-level photos along a route, from Mapillary (https://www.mapillary.com).
 * Photos are matched to the road, kept only if they look the way the rider is
 * going, and fetched a few km ahead of the rider rather than all at once.
 */

export interface StreetPhoto {
  id: string;
  /** Where along the route the photo was taken, m. */
  d: number;
  url: string;
  /** Capture time, ms since 1970 (0 when unknown). */
  capturedAt: number;
  sequence: string;
  /** Taken facing back along the road (only used when the rider allows it). */
  reversed: boolean;
  /** Lower is better: distance off the road, age, and angle to the road. */
  score: number;
}

/** What Mapillary returns for one image (only the fields we ask for). */
export interface RawImage {
  id: string;
  thumb_1024_url?: string;
  computed_geometry?: { type: string; coordinates: [number, number] };
  compass_angle?: number;
  captured_at?: number;
  is_pano?: boolean;
  sequence?: string;
}

export const GRAPH_URL = 'https://graph.mapillary.com/images';
/** Mapillary only accepts small search boxes (under 0.01 degrees); stay well inside. */
export const CELL_DEG = 0.006;
export const MAX_OFFSET_M = 25;
export const MAX_ANGLE_DEG = 60;
export const BIN_M = 8;
const MIN_REPLACE_GAIN = 0.5;

const MS_PER_YEAR = 365.25 * 24 * 3600 * 1000;

export type Status = 'idle' | 'loading' | 'ready' | 'badkey' | 'error';

interface Seg {
  a: LngLat;
  b: LngLat;
  d0: number;
  d1: number;
  bearing: number;
}

const M_PER_DEG_LAT = 111195;

/** Route cut into short segments, with a grid so a photo only checks its neighbours. */
export function buildIndex(route: Route) {
  const line = buildDisplayLine(route, 5);
  const segs: Seg[] = [];
  for (let i = 0; i + 1 < line.coords.length; i++) {
    const a = line.coords[i]!;
    const b = line.coords[i + 1]!;
    segs.push({ a, b, d0: line.dist[i]!, d1: line.dist[i + 1]!, bearing: bearingDeg(a, b) });
  }
  const grid = new Map<string, number[]>();
  const key = (cx: number, cy: number) => `${cx}:${cy}`;
  const cell = (v: number) => Math.floor(v / CELL_DEG);
  segs.forEach((s, i) => {
    const x0 = cell(Math.min(s.a[0], s.b[0])), x1 = cell(Math.max(s.a[0], s.b[0]));
    const y0 = cell(Math.min(s.a[1], s.b[1])), y1 = cell(Math.max(s.a[1], s.b[1]));
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const k = key(x, y);
      const list = grid.get(k);
      if (list) list.push(i);
      else grid.set(k, [i]);
    }
  });
  return { segs, grid, key, cell };
}
export type RouteIndex = ReturnType<typeof buildIndex>;

/** Where a point lands on the route: distance along it, metres off it, and the road's heading there. */
export function snapToRoute(index: RouteIndex, lon: number, lat: number) {
  const cx = index.cell(lon), cy = index.cell(lat);
  const mPerLon = M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
  let best: { d: number; off: number; bearing: number } | null = null;
  const seen = new Set<number>();
  for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) {
    for (const i of index.grid.get(index.key(x, y)) ?? []) {
      if (seen.has(i)) continue;
      seen.add(i);
      const s = index.segs[i]!;
      const ax = (s.a[0] - lon) * mPerLon, ay = (s.a[1] - lat) * M_PER_DEG_LAT;
      const bx = (s.b[0] - lon) * mPerLon, by = (s.b[1] - lat) * M_PER_DEG_LAT;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const off = Math.hypot(ax + dx * t, ay + dy * t);
      if (!best || off < best.off) best = { d: s.d0 + (s.d1 - s.d0) * t, off, bearing: s.bearing };
    }
  }
  return best;
}

/** Why photos near the road were or weren't used. Shown to the rider when nothing matches. */
export interface MatchStats {
  /** Photos Mapillary returned for the boxes we asked about. */
  returned: number;
  /** No picture URL or position yet (still processing on Mapillary). */
  unusable: number;
  /** 360-degree panoramas, which don't suit a forward-looking view. */
  pano: number;
  /** No camera direction recorded. */
  noDirection: number;
  /** More than MAX_OFFSET_M from the road. */
  offRoad: number;
  /** Facing back along the road. */
  facingBack: number;
  /** Facing sideways to the road. */
  sideways: number;
  /** Used (facing forward, or backward when allowed). */
  used: number;
}

export const newStats = (): MatchStats => ({ returned: 0, unusable: 0, pano: 0, noDirection: 0, offRoad: 0, facingBack: 0, sideways: 0, used: 0 });

/** Photos taken facing back along the road must be within this of exactly backwards. */
const BACK_TOLERANCE_DEG = 60;
/** Preferring forward-facing photos: a backwards one has to be this much better to win. */
const BACK_PENALTY = 12;

/**
 * Turn raw images into route-matched photos. Panoramas, photos far from the road
 * and photos facing the wrong way are dropped (backwards ones are kept when `allowBack`).
 */
export function matchImages(index: RouteIndex, images: RawImage[], now = Date.now(), stats?: MatchStats, allowBack = false): StreetPhoto[] {
  const out: StreetPhoto[] = [];
  for (const im of images) {
    if (stats) stats.returned++;
    const url = im.thumb_1024_url;
    const c = im.computed_geometry?.coordinates;
    if (!url || !c) {
      if (stats) stats.unusable++;
      continue;
    }
    if (im.is_pano) {
      if (stats) stats.pano++;
      continue;
    }
    if (typeof im.compass_angle !== 'number') {
      if (stats) stats.noDirection++;
      continue;
    }
    const snap = snapToRoute(index, c[0], c[1]);
    if (!snap || snap.off > MAX_OFFSET_M) {
      if (stats) stats.offRoad++;
      continue;
    }
    const turn = Math.abs(angleDiff(im.compass_angle, snap.bearing));
    const back = 180 - turn <= BACK_TOLERANCE_DEG;
    if (turn > MAX_ANGLE_DEG && !(allowBack && back)) {
      if (stats) {
        if (back) stats.facingBack++;
        else stats.sideways++;
      }
      continue;
    }
    const capturedAt = typeof im.captured_at === 'number' ? im.captured_at : 0;
    const ageYears = capturedAt > 0 ? Math.max(0, (now - capturedAt) / MS_PER_YEAR) : 10;
    const reversed = turn > MAX_ANGLE_DEG;
    if (stats) stats.used++;
    out.push({
      id: im.id,
      d: snap.d,
      url,
      capturedAt,
      sequence: im.sequence ?? '',
      reversed,
      score: snap.off + ageYears * 2 + (reversed ? 180 - turn : turn) / 15 + (reversed ? BACK_PENALTY : 0),
    });
  }
  return out;
}

export interface StreetPhotoSource {
  /** Make sure photos are loaded for the stretch ahead of `distance`. Safe to call often. */
  ensure(distance: number): void;
  /** The photo to show at `distance`, or null when there is none close enough. Pass the previous photo to avoid flicking between dates. */
  photoAt(distance: number, previous?: StreetPhoto | null): StreetPhoto | null;
  /** The next few photos after `distance`, for preloading. */
  upcoming(distance: number, count: number): StreetPhoto[];
  status(): Status;
  /** What happened to the photos Mapillary returned, summed over everything loaded so far. */
  stats(): MatchStats;
  /** Called whenever status or loaded photos change. Returns an unsubscribe function. */
  subscribe(fn: () => void): () => void;
  /** Share of the cells loaded so far that had at least one usable photo, 0..1 (NaN before any). */
  coverage(): number;
  dispose(): void;
}

export interface SourceOptions {
  fetchImpl?: typeof fetch;
  /** How far ahead of the rider to load, m. */
  aheadM?: number;
  concurrency?: number;
  timeoutMs?: number;
  /** Most distance, m, a photo may be from the rider and still be shown. */
  maxGapM?: number;
  /** Also use photos taken facing back along the road (used only where no forward-facing one is close). */
  allowBack?: boolean;
}

export function createStreetPhotoSource(route: Route, token: string, opts: SourceOptions = {}): StreetPhotoSource {
  const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const aheadM = opts.aheadM ?? 2500;
  const concurrency = opts.concurrency ?? 4;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const maxGapM = opts.maxGapM ?? 40;
  const allowBack = opts.allowBack ?? false;
  const totals = newStats();

  const index = buildIndex(route);
  // Every cell the road touches (or passes within ~30 m of), with the stretch of road it covers, so
  // "the cells for km 3 to 5.5" is a lookup. A photo can sit just across a cell edge from the road.
  interface Cell {
    k: string;
    cx: number;
    cy: number;
    d0: number;
    d1: number;
  }
  const cells = new Map<string, Cell>();
  const EDGE_DEG = 0.0003;
  for (const s of index.segs) {
    const mx = (s.a[0] + s.b[0]) / 2, my = (s.a[1] + s.b[1]) / 2;
    for (const [ox, oy] of [[0, 0], [EDGE_DEG, 0], [-EDGE_DEG, 0], [0, EDGE_DEG], [0, -EDGE_DEG]] as const) {
      const cx = index.cell(mx + ox), cy = index.cell(my + oy);
      const k = index.key(cx, cy);
      const c = cells.get(k);
      if (c) c.d1 = s.d1;
      else cells.set(k, { k, cx, cy, d0: s.d0, d1: s.d1 });
    }
  }
  const cellList = [...cells.values()];

  // Best photo per sequence per bin. Keeping one per sequence lets photoAt stay on the same sequence.
  const bins = new Map<number, Map<string, StreetPhoto>>();
  const done = new Set<string>();
  const inflight = new Set<string>();
  const queue: { k: string; cx: number; cy: number }[] = [];
  const listeners = new Set<() => void>();
  const aborts = new Set<AbortController>();
  let status: Status = 'idle';
  let failures = 0;
  let cellsOk = 0;
  let cellsWithPhotos = 0;
  let running = 0;
  let disposed = false;
  let sorted: StreetPhoto[] | null = null;

  const emit = () => listeners.forEach((fn) => fn());
  const setStatus = (s: Status) => {
    if (status !== s) {
      status = s;
      emit();
    }
  };

  const add = (photos: StreetPhoto[]) => {
    for (const p of photos) {
      const bin = Math.round(p.d / BIN_M);
      let m = bins.get(bin);
      if (!m) bins.set(bin, (m = new Map()));
      const old = m.get(p.sequence);
      if (!old || p.score < old.score - MIN_REPLACE_GAIN) m.set(p.sequence, p);
    }
    sorted = null;
  };

  const best = (): StreetPhoto[] => {
    if (!sorted) {
      sorted = [];
      for (const m of bins.values()) {
        let b: StreetPhoto | null = null;
        for (const p of m.values()) if (!b || p.score < b.score) b = p;
        if (b) sorted.push(b);
      }
      sorted.sort((a, b) => a.d - b.d);
    }
    return sorted;
  };

  const load = async (cx: number, cy: number): Promise<RawImage[]> => {
    const w = cx * CELL_DEG, s = cy * CELL_DEG;
    const params = new URLSearchParams({
      access_token: token,
      fields: 'id,thumb_1024_url,computed_geometry,compass_angle,captured_at,is_pano,sequence',
      bbox: `${w.toFixed(6)},${s.toFixed(6)},${(w + CELL_DEG).toFixed(6)},${(s + CELL_DEG).toFixed(6)}`,
      limit: '2000',
    });
    const ctl = new AbortController();
    aborts.add(ctl);
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${GRAPH_URL}?${params}`, { signal: ctl.signal });
      if (res.status === 400 || res.status === 401 || res.status === 403) throw Object.assign(new Error('key'), { badKey: true });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { data?: RawImage[] };
      return Array.isArray(body.data) ? body.data : [];
    } finally {
      clearTimeout(timer);
      aborts.delete(ctl);
    }
  };

  const pump = () => {
    while (!disposed && status !== 'badkey' && running < concurrency && queue.length) {
      const job = queue.shift()!;
      running++;
      inflight.add(job.k);
      void load(job.cx, job.cy)
        .then((images) => {
          if (disposed) return;
          failures = 0;
          cellsOk++;
          done.add(job.k);
          const photos = matchImages(index, images, Date.now(), totals, allowBack);
          if (photos.length) cellsWithPhotos++;
          add(photos);
          if (status !== 'error' || photos.length) setStatus('ready');
          emit();
        })
        .catch((e: unknown) => {
          if (disposed) return;
          if ((e as { badKey?: boolean }).badKey) {
            setStatus('badkey');
            return;
          }
          // Not marked done, so it is retried the next time that stretch comes into range.
          failures++;
          if (failures >= 3) setStatus('error');
        })
        .finally(() => {
          running--;
          inflight.delete(job.k);
          pump();
        });
    }
  };

  return {
    ensure(distance) {
      if (disposed || status === 'badkey') return;
      const from = distance - 100, to = distance + aheadM;
      let queued = false;
      for (const c of cellList) {
        if (c.d1 < from || c.d0 > to) continue;
        if (done.has(c.k) || inflight.has(c.k) || queue.some((q) => q.k === c.k)) continue;
        queue.push({ k: c.k, cx: c.cx, cy: c.cy });
        queued = true;
      }
      if (queued && (status === 'idle' || status === 'error')) {
        failures = status === 'error' ? 0 : failures;
        setStatus('loading');
      }
      pump();
    },
    photoAt(distance, previous) {
      const bin = Math.round(distance / BIN_M);
      // Prefer the sequence already on screen if it has a photo nearby.
      if (previous?.sequence) {
        for (const off of [0, 1, -1, 2, -2]) {
          const p = bins.get(bin + off)?.get(previous.sequence);
          if (p && Math.abs(p.d - distance) <= maxGapM) return p;
        }
      }
      const list = best();
      let lo = 0, hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid]!.d < distance) lo = mid + 1;
        else hi = mid;
      }
      let pick: StreetPhoto | null = null;
      for (const i of [lo - 1, lo]) {
        const p = list[i];
        if (p && Math.abs(p.d - distance) <= maxGapM && (!pick || Math.abs(p.d - distance) < Math.abs(pick.d - distance))) pick = p;
      }
      return pick;
    },
    upcoming(distance, count) {
      const list = best();
      let lo = 0, hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (list[mid]!.d <= distance) lo = mid + 1;
        else hi = mid;
      }
      return list.slice(lo, lo + count);
    },
    status: () => status,
    stats: () => ({ ...totals }),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    coverage: () => (cellsOk ? cellsWithPhotos / cellsOk : Number.NaN),
    dispose() {
      disposed = true;
      aborts.forEach((c) => c.abort());
      listeners.clear();
    },
  };
}
