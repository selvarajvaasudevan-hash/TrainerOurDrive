import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { type Frame, toLocal } from './streetGeo';

/** A building outline in local metres (x east, z south), with heights above the ground. */
export interface Building {
  /** Stable per building, used to pick its colour. */
  key: string;
  ring: [number, number][];
  height: number;
  /** Above the ground (for parts that hang over a road or sit on a podium). */
  minHeight: number;
}

export const TILE_ZOOM = 14;
export const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 15000;

export const tileKey = (z: number, x: number, y: number) => `${z}/${x}/${y}`;

export function lonLatToTile(lon: number, lat: number, z = TILE_ZOOM): { x: number; y: number } {
  const n = 2 ** z;
  const x = Math.floor(((lon + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

function tileLonLat(z: number, x: number, y: number, px: number, py: number, extent: number): [number, number] {
  const n = 2 ** z;
  const lon = ((x + px / extent) / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / extent)) / n))) * 180) / Math.PI;
  return [lon, lat];
}

const signedArea = (pts: { x: number; y: number }[]): number => {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j]!.x - pts[i]!.x) * (pts[i]!.y + pts[j]!.y);
  return a;
};

/** Buildings in one vector tile (OpenMapTiles `building` layer), outer outlines only. */
export function decodeBuildings(data: ArrayBuffer | Uint8Array, z: number, x: number, y: number, frame: Frame): Building[] {
  const tile = new VectorTile(new PbfReader(data instanceof Uint8Array ? data : new Uint8Array(data)));
  const layer = tile.layers.building;
  if (!layer) return [];
  const out: Building[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3) continue; // polygons only
    const props = f.properties;
    const h = Number(props.render_height);
    const minH = Number(props.render_min_height);
    const height = Number.isFinite(h) && h > 0 ? h : 8;
    const minHeight = Number.isFinite(minH) && minH > 0 ? Math.min(minH, height - 1) : 0;
    const rings = f.loadGeometry();
    let firstSign = 0;
    rings.forEach((r, ri) => {
      if (r.length < 3) return;
      const s = Math.sign(signedArea(r));
      if (ri === 0) firstSign = s;
      if (s !== firstSign || s === 0) return; // holes (courtyards) are left solid
      const ring: [number, number][] = r.map((p) => {
        const [lon, lat] = tileLonLat(z, x, y, p.x, p.y, layer.extent);
        return toLocal(frame, lon, lat);
      });
      // Drop the repeated closing point if there is one.
      const a = ring[0]!, b = ring[ring.length - 1]!;
      if (ring.length > 3 && a[0] === b[0] && a[1] === b[1]) ring.pop();
      const cx = ring.reduce((s2, p) => s2 + p[0], 0) / ring.length;
      const cz = ring.reduce((s2, p) => s2 + p[1], 0) / ring.length;
      out.push({ key: f.id !== undefined ? `${f.id}` : `${Math.round(cx)}:${Math.round(cz)}`, ring, height: Math.min(height, 90), minHeight });
    });
  }
  return out;
}

/** A named place (OpenMapTiles `place` layer): a suburb, village, town... in local metres. */
export interface Place {
  name: string;
  x: number;
  z: number;
  /** Bigger is more important (city 6 .. hamlet 1). */
  rank: number;
}

const PLACE_RANK: Record<string, number> = { city: 6, town: 5, village: 4, suburb: 4, quarter: 3, neighbourhood: 2, hamlet: 1 };

/** Named places in one vector tile. Prefers the Latin-script name, so signs are readable. */
export function decodePlaces(data: ArrayBuffer | Uint8Array, z: number, x: number, y: number, frame: Frame): Place[] {
  const tile = new VectorTile(new PbfReader(data instanceof Uint8Array ? data : new Uint8Array(data)));
  const layer = tile.layers.place;
  if (!layer) return [];
  const out: Place[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 1) continue; // points only
    const props = f.properties;
    const rank = PLACE_RANK[String(props.class)];
    const raw = props['name:latin'] ?? props.name_en ?? props.name;
    const name = typeof raw === 'string' ? raw.trim().slice(0, 40) : '';
    const pt = f.loadGeometry()[0]?.[0];
    if (!rank || !name || !pt) continue;
    const [lon, lat] = tileLonLat(z, x, y, pt.x, pt.y, layer.extent);
    const [px, pz] = toLocal(frame, lon, lat);
    out.push({ name, x: px, z: pz, rank });
  }
  return out;
}

export interface TileStoreOptions {
  fetchImpl?: typeof fetch;
  concurrency?: number;
  tileJsonUrl?: string;
  now?: () => number;
}

interface Entry {
  state: 'loading' | 'ready' | 'failed';
  buildings: Building[];
  places: Place[];
  attempts: number;
  failedAt: number;
}

/** Downloads building tiles on demand and keeps them. Never throws: a tile that fails just has no buildings. */
export class TileStore {
  private readonly fetchImpl: typeof fetch;
  private readonly concurrency: number;
  private readonly tileJsonUrl: string;
  private readonly now: () => number;
  private readonly entries = new Map<string, Entry>();
  private readonly queue: { z: number; x: number; y: number }[] = [];
  private running = 0;
  private template: Promise<string | null> | null = null;
  private listeners = new Set<() => void>();
  private disposed = false;
  private aborts = new Set<AbortController>();

  constructor(private readonly frame: Frame, opts: TileStoreOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.concurrency = opts.concurrency ?? 3;
    this.tileJsonUrl = opts.tileJsonUrl ?? TILEJSON_URL;
    this.now = opts.now ?? (() => Date.now());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Ask for tiles. Safe to call every frame. */
  ensure(keys: { z: number; x: number; y: number }[]): void {
    if (this.disposed) return;
    for (const t of keys) {
      const k = tileKey(t.z, t.x, t.y);
      const e = this.entries.get(k);
      if (e) {
        if (e.state !== 'failed' || e.attempts >= MAX_ATTEMPTS || this.now() - e.failedAt < RETRY_AFTER_MS) continue;
        e.state = 'loading';
      } else {
        this.entries.set(k, { state: 'loading', buildings: [], places: [], attempts: 0, failedAt: 0 });
      }
      this.queue.push(t);
    }
    this.pump();
  }

  isReady(z: number, x: number, y: number): boolean {
    return this.entries.get(tileKey(z, x, y))?.state === 'ready';
  }

  /** Buildings from the given tiles that have loaded. */
  buildingsIn(keys: { z: number; x: number; y: number }[]): Building[] {
    const seen = new Set<string>();
    const out: Building[] = [];
    for (const t of keys) {
      const e = this.entries.get(tileKey(t.z, t.x, t.y));
      if (e?.state !== 'ready') continue;
      for (const b of e.buildings) {
        // A building on a tile edge appears in both tiles: take it once.
        const id = `${b.key}:${b.height}:${b.ring.length}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(b);
      }
    }
    return out;
  }

  /** Named places from the given tiles that have loaded (a place on a tile edge once). */
  placesIn(keys: { z: number; x: number; y: number }[]): Place[] {
    const seen = new Set<string>();
    const out: Place[] = [];
    for (const t of keys) {
      const e = this.entries.get(tileKey(t.z, t.x, t.y));
      if (e?.state !== 'ready') continue;
      for (const p of e.places) {
        const id = `${p.name}:${Math.round(p.x)}:${Math.round(p.z)}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(p);
      }
    }
    return out;
  }

  /** Which of these tiles have loaded, as a string that changes when that changes. */
  signature(keys: { z: number; x: number; y: number }[]): string {
    return keys.map((t) => (this.isReady(t.z, t.x, t.y) ? tileKey(t.z, t.x, t.y) : '-')).join(',');
  }

  dispose(): void {
    this.disposed = true;
    this.aborts.forEach((c) => c.abort());
    this.listeners.clear();
  }

  private async getTemplate(): Promise<string | null> {
    this.template ??= (async () => {
      try {
        const res = await this.fetchImpl(this.tileJsonUrl);
        if (!res.ok) return null;
        const body = (await res.json()) as { tiles?: string[] };
        return body.tiles?.[0] ?? null;
      } catch {
        return null;
      }
    })();
    const t = await this.template;
    // A failed lookup is tried again next time rather than remembered.
    if (t === null) this.template = null;
    return t;
  }

  private pump(): void {
    while (!this.disposed && this.running < this.concurrency && this.queue.length) {
      const t = this.queue.shift()!;
      const k = tileKey(t.z, t.x, t.y);
      this.running++;
      void this.load(t.z, t.x, t.y)
        .then(({ buildings, places }) => {
          const e = this.entries.get(k)!;
          e.state = 'ready';
          e.buildings = buildings;
          e.places = places;
          this.listeners.forEach((fn) => fn());
        })
        .catch(() => {
          const e = this.entries.get(k)!;
          e.state = 'failed';
          e.attempts++;
          e.failedAt = this.now();
        })
        .finally(() => {
          this.running--;
          this.pump();
        });
    }
  }

  private async load(z: number, x: number, y: number): Promise<{ buildings: Building[]; places: Place[] }> {
    const template = await this.getTemplate();
    if (!template) throw new Error('no tile url');
    const url = template.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
    const ctl = new AbortController();
    this.aborts.add(ctl);
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const res = await this.fetchImpl(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = new Uint8Array(await res.arrayBuffer());
      return { buildings: decodeBuildings(data, z, x, y, this.frame), places: decodePlaces(data, z, x, y, this.frame) };
    } finally {
      clearTimeout(timer);
      this.aborts.delete(ctl);
    }
  }
}
