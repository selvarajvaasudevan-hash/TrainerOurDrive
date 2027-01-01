import { type Frame, toLocal } from '@/components/streetGeo';
import { OVERPASS_ENDPOINTS } from '@/config';
import type { Route } from '@/route/route';
import { fingerprintOf } from '@/room/routeMatch';
import { type OsmCache, mapCache, routeCacheKey } from './cache';
import { type Plan, type PlannedPiece, planPieces } from './planner';
import { RouteIndex } from './routeIndex';
import { runPiece } from './runPiece';
import type { OsmPiece } from './types';
import { OsmWorld } from './world';
import type { WorkerIn, WorkerOut } from './worker';

/**
 * Fetches the map details for a route in the background and keeps them in an OsmWorld for the
 * street view to draw. The ride never waits for this: the street view starts with generic
 * scenery and swaps in the real thing, piece by piece, as it arrives.
 */

/** The first stretch fetched before anything else, so the ride can start on real scenery, m. */
export const FIRST_PHASE_M = 5000;
/** Pause between requests, ms, so the public servers are not hammered. */
export const MIN_GAP_MS = 1200;
/** Wait before the second round on pieces that failed, ms. */
export const RETRY_AFTER_MS = 30_000;

export interface RunnerInit {
  frame: Frame;
  x: Float32Array;
  z: Float32Array;
  dist: Float32Array;
  endpoints: readonly string[];
}

export interface PieceRunner {
  run(job: PlannedPiece): Promise<OsmPiece>;
  dispose(): void;
}

/** Runs pieces in a Web Worker, so parsing never stalls the ride. */
export function createWorkerRunner(init: RunnerInit): PieceRunner {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const waiting = new Map<number, { resolve(p: OsmPiece): void; reject(e: Error): void }>();
  let next = 1;
  worker.onmessage = (e: MessageEvent<WorkerOut>) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    waiting.delete(e.data.id);
    if (e.data.type === 'done') w.resolve(e.data.piece);
    else w.reject(new Error(e.data.message));
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.reject(new Error(e.message || 'worker failed'));
    waiting.clear();
  };
  const initMsg: WorkerIn = { type: 'init', frame: init.frame, x: init.x, z: init.z, dist: init.dist, endpoints: [...init.endpoints] };
  worker.postMessage(initMsg);
  return {
    run(job) {
      return new Promise((resolve, reject) => {
        const id = next++;
        waiting.set(id, { resolve, reject });
        const msg: WorkerIn = { type: 'run', id, job };
        worker.postMessage(msg);
      });
    },
    dispose() {
      worker.terminate();
      for (const w of waiting.values()) w.reject(new Error('cancelled'));
      waiting.clear();
    },
  };
}

/** The same work on the page's own thread: for browsers without module workers, and for tests. */
export function createInlineRunner(init: RunnerInit, fetchImpl?: typeof fetch): PieceRunner {
  const route = new RouteIndex(init.x, init.z, init.dist);
  const ctl = new AbortController();
  const preferred = { index: 0 };
  return {
    run: (job) => runPiece(job, route, init.frame, { endpoints: init.endpoints, fetchImpl, signal: ctl.signal, preferred }),
    dispose: () => ctl.abort(),
  };
}

function defaultRunner(init: RunnerInit): PieceRunner {
  try {
    if (typeof Worker !== 'undefined') return createWorkerRunner(init);
  } catch {
    // No module workers here: do the work on this thread instead.
  }
  return createInlineRunner(init);
}

export interface OsmStatus {
  /** loading: pieces still to come. ready: done (some may have failed). unavailable: nothing usable. */
  phase: 'loading' | 'ready' | 'unavailable';
  /** Pieces in the world, out of `total`. */
  done: number;
  total: number;
  failed: number;
  buildings: number;
  /** The latest failure, for the Diagnostics log. */
  lastError: string | null;
  /** The map servers are rate limiting us and the loader is waiting to try again. */
  busy?: boolean;
}

export interface LoaderOptions {
  cache?: OsmCache;
  createRunner?: (init: RunnerInit) => PieceRunner;
  endpoints?: readonly string[];
  minGapMs?: number;
  retryAfterMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The route in local metres, the form the planner and the worker want. */
export function routeLocal(route: Route, frame: Frame): { x: Float32Array; z: Float32Array; dist: Float32Array } {
  const n = route.points.length;
  const x = new Float32Array(n), z = new Float32Array(n), dist = new Float32Array(n);
  route.points.forEach((p, i) => {
    const [px, pz] = toLocal(frame, p.lon, p.lat);
    x[i] = px;
    z[i] = pz;
    dist[i] = p.distance;
  });
  return { x, z, dist };
}

export class OsmLoader {
  readonly world = new OsmWorld();
  readonly plan: Plan;
  readonly key: string;
  private readonly cache: OsmCache;
  private readonly runner: PieceRunner;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly minGapMs: number;
  private readonly retryAfterMs: number;
  private readonly listeners = new Set<() => void>();
  private riderD = 0;
  private disposed = false;
  private failed = new Set<number>();
  private busy = false;
  private permanentlyFailed = new Set<number>();
  private _status: OsmStatus;
  private lastError: string | null = null;

  constructor(readonly route: Route, readonly frame: Frame, opts: LoaderOptions = {}) {
    const local = routeLocal(route, frame);
    this.plan = planPieces(local.x, local.z, local.dist, frame);
    const first = route.points[0] ?? { lat: 0, lon: 0 };
    this.key = routeCacheKey(fingerprintOf(route), first);
    this.cache = opts.cache ?? mapCache();
    this.sleep = opts.sleep ?? defaultSleep;
    this.minGapMs = opts.minGapMs ?? MIN_GAP_MS;
    this.retryAfterMs = opts.retryAfterMs ?? RETRY_AFTER_MS;
    this.runner = (opts.createRunner ?? defaultRunner)({ frame, ...local, endpoints: opts.endpoints ?? OVERPASS_ENDPOINTS });
    this._status = { phase: 'loading', done: 0, total: this.plan.pieces.length, failed: 0, buildings: 0, lastError: null };
  }

  get status(): OsmStatus {
    return this._status;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Whether the stretch from `d0` to `d1` can be drawn from real data: every piece around it has
   * arrived, and the map has buildings there (an area with none is probably not mapped).
   */
  usable(d0: number, d1: number): boolean {
    const needed = this.plan.piecesFor(d0 - 160, d1 + 160);
    return needed.length > 0 && needed.every((p) => this.world.has(p)) && needed.some((p) => this.world.pieceBuildings(p) > 0);
  }

  /** Changes when the pieces around a stretch change, so a chunk can tell it is out of date. */
  signature(d0: number, d1: number): string {
    return this.plan
      .piecesFor(d0 - 160, d1 + 160)
      .map((p) => (this.world.has(p) ? p : `-${p}`))
      .join(',');
  }

  /** Where the rider is, so the nearest pieces are fetched first. */
  setRiderDistance(d: number): void {
    this.riderD = d;
  }

  private update(phase?: OsmStatus['phase']): void {
    this._status = {
      phase: phase ?? this._status.phase,
      done: this.world.pieceCount,
      total: this.plan.pieces.length,
      failed: this.permanentlyFailed.size,
      buildings: this.world.buildingCount,
      lastError: this.lastError,
      busy: this.busy,
    };
    this.listeners.forEach((fn) => fn());
  }

  /** Loads what is cached, then downloads the rest. Never throws: failures show up in `status`. */
  async start(): Promise<void> {
    try {
      for (const piece of await this.cache.load(this.key)) {
        if (this.disposed) return;
        if (piece.index < this.plan.pieces.length) this.world.add(piece);
      }
      this.update();
      await this.fetchMissing(false);
      if (this.failed.size && !this.disposed) {
        await this.sleep(this.retryAfterMs);
        await this.fetchMissing(true);
      }
    } catch {
      // Whatever went wrong, the ride has its generic scenery.
    }
    if (this.disposed) return;
    this.permanentlyFailed = new Set(this.failed);
    const nothing = this.world.pieceCount === 0 || this.world.buildingCount === 0;
    this.update(nothing && (this.failed.size > 0 || this.world.pieceCount === this.plan.pieces.length) ? 'unavailable' : 'ready');
  }

  private pending(): PlannedPiece[] {
    return this.plan.pieces.filter((p) => !this.world.has(p.index) && !this.failed.has(p.index));
  }

  /** The first stretch ahead of the rider in route order, then the nearest of the rest. */
  private pickNext(): PlannedPiece | null {
    const left = this.pending();
    if (!left.length) return null;
    const ahead = new Set(this.plan.piecesFor(this.riderD, this.riderD + FIRST_PHASE_M));
    const first = left.filter((p) => ahead.has(p.index)).sort((a, b) => a.index - b.index)[0];
    if (first) return first;
    const gap = (p: PlannedPiece) => (this.riderD < p.d0 ? p.d0 - this.riderD : this.riderD > p.d1 ? this.riderD - p.d1 : 0);
    return left.sort((a, b) => gap(a) - gap(b) || a.index - b.index)[0] ?? null;
  }

  private async fetchMissing(retry: boolean): Promise<void> {
    if (retry) this.failed = new Set();
    for (let piece = this.pickNext(); piece && !this.disposed; piece = this.pickNext()) {
      this.update('loading');
      try {
        const result = await this.runner.run(piece);
        if (this.disposed) return;
        this.busy = false;
        this.world.add(result);
        void this.cache.save(this.key, result);
      } catch (e) {
        if (this.disposed) return;
        this.lastError = `piece ${piece.index}: ${e instanceof Error ? e.message : String(e)}`;
        this.busy = /busy|429/i.test(this.lastError);
        this.failed.add(piece.index);
      }
      this.update('loading');
      if (this.pending().length) await this.sleep(this.minGapMs);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
    this.runner.dispose();
  }
}

/** `?osm=0` shows the old generic scenery, to compare. */
export const osmEnabled = (search: string): boolean => new URLSearchParams(search).get('osm') !== '0';

/** `?osmdebug=1`: print and outline the map features near the rider, with their ids and heights. Costs nothing when off. */
export const osmDebugEnabled = (search: string): boolean => new URLSearchParams(search).get('osmdebug') === '1';

/** The line shown in the street view about the map details, or null when there's nothing to say. */
export function osmNote(s: OsmStatus): string | null {
  if (s.phase === 'unavailable') return 'Map details unavailable';
  if (s.phase === 'loading' && s.busy) return 'Map servers busy, retrying…';
  if (s.phase === 'loading' && s.total > 0) return `Map details ${s.done}/${s.total}`;
  if (s.phase === 'ready' && s.failed > 0) return `Map details ${s.done}/${s.total}`;
  return null;
}
