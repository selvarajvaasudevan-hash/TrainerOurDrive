import { type OsmPiece, OSM_DATA_VERSION, pieceBytes } from './types';

/**
 * The map details kept in this browser (IndexedDB), so a route's surroundings are downloaded once.
 * At most MAX_ROUTES routes and MAX_BYTES in all; the least recently used route goes first.
 * Storage can be missing, full or blocked: every call here swallows its failure and behaves as
 * an empty cache.
 */

export const MAX_ROUTES = 5;
export const MAX_BYTES = 100 * 1024 * 1024;

export interface RouteRecord {
  key: string;
  lastUsed: number;
  bytes: number;
  /** The pieces stored, by index. */
  pieces: number[];
}

/** Where the cache keeps things. Two implementations: IndexedDB, and memory for tests. */
export interface CacheBackend {
  listRoutes(): Promise<RouteRecord[]>;
  getRoute(key: string): Promise<RouteRecord | undefined>;
  putRoute(record: RouteRecord): Promise<void>;
  /** A route's record and all its pieces. */
  deleteRoute(key: string): Promise<void>;
  getPiece(routeKey: string, index: number): Promise<OsmPiece | undefined>;
  putPiece(routeKey: string, index: number, piece: OsmPiece): Promise<void>;
  clear(): Promise<void>;
}

export class MemoryBackend implements CacheBackend {
  readonly routes = new Map<string, RouteRecord>();
  readonly pieces = new Map<string, OsmPiece>();
  async listRoutes() {
    return [...this.routes.values()].map((r) => ({ ...r, pieces: [...r.pieces] }));
  }
  async getRoute(key: string) {
    const r = this.routes.get(key);
    return r && { ...r, pieces: [...r.pieces] };
  }
  async putRoute(record: RouteRecord) {
    this.routes.set(record.key, { ...record, pieces: [...record.pieces] });
  }
  async deleteRoute(key: string) {
    this.routes.delete(key);
    for (const k of [...this.pieces.keys()]) if (k.startsWith(`${key}|`)) this.pieces.delete(k);
  }
  async getPiece(routeKey: string, index: number) {
    return this.pieces.get(`${routeKey}|${index}`);
  }
  async putPiece(routeKey: string, index: number, piece: OsmPiece) {
    this.pieces.set(`${routeKey}|${index}`, piece);
  }
  async clear() {
    this.routes.clear();
    this.pieces.clear();
  }
}

const DB_NAME = 'spinterra-map-details';
const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

export class IndexedDbBackend implements CacheBackend {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('routes', { keyPath: 'key' });
        open.result.createObjectStore('pieces');
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new Error('blocked'));
    });
    return this.db;
  }

  async listRoutes() {
    const db = await this.open();
    return req<RouteRecord[]>(db.transaction('routes').objectStore('routes').getAll());
  }
  async getRoute(key: string) {
    const db = await this.open();
    return req<RouteRecord | undefined>(db.transaction('routes').objectStore('routes').get(key));
  }
  async putRoute(record: RouteRecord) {
    const db = await this.open();
    const tx = db.transaction('routes', 'readwrite');
    tx.objectStore('routes').put(record);
    await done(tx);
  }
  async deleteRoute(key: string) {
    const db = await this.open();
    const tx = db.transaction(['routes', 'pieces'], 'readwrite');
    tx.objectStore('routes').delete(key);
    tx.objectStore('pieces').delete(IDBKeyRange.bound(`${key}|`, `${key}|\uffff`));
    await done(tx);
  }
  async getPiece(routeKey: string, index: number) {
    const db = await this.open();
    return req<OsmPiece | undefined>(db.transaction('pieces').objectStore('pieces').get(`${routeKey}|${index}`));
  }
  async putPiece(routeKey: string, index: number, piece: OsmPiece) {
    const db = await this.open();
    const tx = db.transaction('pieces', 'readwrite');
    tx.objectStore('pieces').put(piece, `${routeKey}|${index}`);
    await done(tx);
  }
  async clear() {
    const db = await this.open();
    const tx = db.transaction(['routes', 'pieces'], 'readwrite');
    tx.objectStore('routes').clear();
    tx.objectStore('pieces').clear();
    await done(tx);
  }
}

export interface CacheOptions {
  maxRoutes?: number;
  maxBytes?: number;
  now?: () => number;
}

export class OsmCache {
  private readonly maxRoutes: number;
  private readonly maxBytes: number;
  private readonly now: () => number;
  /** Writes happen one at a time, so records never overwrite each other. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly backend: CacheBackend, opts: CacheOptions = {}) {
    this.maxRoutes = opts.maxRoutes ?? MAX_ROUTES;
    this.maxBytes = opts.maxBytes ?? MAX_BYTES;
    this.now = opts.now ?? Date.now;
  }

  private serial<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
    const run = this.queue.then(fn, fn).catch(() => fallback);
    this.queue = run;
    return run;
  }

  /** The pieces stored for a route, which also counts as using it. */
  load(routeKey: string): Promise<OsmPiece[]> {
    return this.serial(async () => {
      const rec = await this.backend.getRoute(routeKey);
      if (!rec) return [];
      const out: OsmPiece[] = [];
      for (const i of rec.pieces) {
        const piece = await this.backend.getPiece(routeKey, i);
        if (piece && piece.version === OSM_DATA_VERSION) out.push(piece);
      }
      await this.backend.putRoute({ ...rec, lastUsed: this.now() });
      return out;
    }, []);
  }

  /** Stores a piece, then drops the least recently used routes if there are too many or they take too much. */
  save(routeKey: string, piece: OsmPiece): Promise<void> {
    return this.serial(async () => {
      const bytes = pieceBytes(piece);
      const rec = (await this.backend.getRoute(routeKey)) ?? { key: routeKey, lastUsed: 0, bytes: 0, pieces: [] };
      if (!rec.pieces.includes(piece.index)) {
        rec.pieces.push(piece.index);
        rec.bytes += bytes;
      }
      rec.lastUsed = this.now();
      await this.backend.putPiece(routeKey, piece.index, piece);
      await this.backend.putRoute(rec);
      await this.evict(routeKey);
    }, undefined);
  }

  private async evict(keep: string): Promise<void> {
    const routes = (await this.backend.listRoutes()).sort((a, b) => a.lastUsed - b.lastUsed);
    let total = routes.reduce((s, r) => s + r.bytes, 0);
    let count = routes.length;
    for (const r of routes) {
      if (count <= this.maxRoutes && total <= this.maxBytes) break;
      if (r.key === keep) continue;
      await this.backend.deleteRoute(r.key);
      total -= r.bytes;
      count--;
    }
  }

  /** How many routes and bytes are kept. */
  stats(): Promise<{ routes: number; bytes: number }> {
    return this.serial(async () => {
      const routes = await this.backend.listRoutes();
      return { routes: routes.length, bytes: routes.reduce((s, r) => s + r.bytes, 0) };
    }, { routes: 0, bytes: 0 });
  }

  clear(): Promise<void> {
    return this.serial(() => this.backend.clear(), undefined);
  }
}

let shared: OsmCache | null = null;

/** The cache every street view in this browser uses. Without IndexedDB it simply stores nothing. */
export function mapCache(): OsmCache {
  if (!shared) {
    let backend: CacheBackend;
    try {
      backend = typeof indexedDB === 'undefined' ? new MemoryBackend() : new IndexedDbBackend();
    } catch {
      backend = new MemoryBackend();
    }
    shared = new OsmCache(backend);
  }
  return shared;
}

/** What a route is called in the cache: the fingerprint rooms use, where it starts, and the data version. */
export function routeCacheKey(fp: { name: string; points: number; distanceM: number }, start: { lat: number; lon: number }): string {
  return `v${OSM_DATA_VERSION}|${fp.name.slice(0, 120)}|${fp.points}|${fp.distanceM}|${start.lat.toFixed(5)},${start.lon.toFixed(5)}`;
}
