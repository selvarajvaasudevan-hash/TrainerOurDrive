import { describe, expect, it } from 'vitest';
import { lanes } from '@/components/streetTraffic';
import { MemoryBackend, OsmCache } from './cache';
import { type PieceRunner, type RunnerInit, OsmLoader, osmEnabled, osmNote } from './loader';
import { pieceFixture } from './pieceFixture';
import { makeFrame } from '@/components/streetGeo';
import { straightRoute } from './testRoute';

const noSleep = () => Promise.resolve();
const cache = () => new OsmCache(new MemoryBackend());

function loader(route = straightRoute(44.65, -63.57, 9), runner?: (init: RunnerInit, order: number[]) => PieceRunner, c = cache()) {
  const order: number[] = [];
  const l = new OsmLoader(route, makeFrame(route), {
    cache: c,
    sleep: noSleep,
    minGapMs: 0,
    retryAfterMs: 0,
    createRunner: (init) => (runner ? runner(init, order) : good(order)),
  });
  return { l, order };
}

const good = (order: number[], buildings = 3): PieceRunner => ({
  run: async (job) => {
    order.push(job.index);
    return pieceFixture(job.index, job.box, buildings);
  },
  dispose() {},
});

describe('loading map details', () => {
  it('loads every piece, nearest the start first, and reports progress', async () => {
    const { l, order } = loader();
    const seen: string[] = [];
    l.subscribe(() => seen.push(osmNote(l.status) ?? ''));
    await l.start();
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(l.status.phase).toBe('ready');
    expect(l.status.done).toBe(l.status.total);
    expect(seen).toContain(`Map details 1/${l.status.total}`);
    expect(osmNote(l.status)).toBeNull();
    expect(l.usable(0, 200)).toBe(true);
  });

  it('fetches the pieces near the rider first when the rider is further along', async () => {
    const { l, order } = loader();
    l.setRiderDistance(8000);
    await l.start();
    expect(order[0]).toBe(l.plan.piecesFor(8000, 8100)[0]);
  });

  it('falls back to generic scenery and says so when every request fails', async () => {
    const { l } = loader(undefined, () => ({ run: () => Promise.reject(new Error('HTTP 504')), dispose() {} }));
    await expect(l.start()).resolves.toBeUndefined();
    expect(l.status.phase).toBe('unavailable');
    expect(osmNote(l.status)).toBe('Map details unavailable');
    expect(l.status.lastError).toContain('504');
    expect(l.usable(0, 200)).toBe(false);
  });

  it('falls back when the map has no buildings there', async () => {
    const { l } = loader(undefined, (_i, order) => good(order, 0));
    await l.start();
    expect(l.usable(0, 200)).toBe(false);
    expect(l.status.phase).toBe('unavailable');
  });

  it('retries a failed piece once and keeps the rest', async () => {
    let failedOnce = false;
    const { l } = loader(undefined, (_i, order) => ({
      run: async (job) => {
        if (job.index === 1 && !failedOnce) {
          failedOnce = true;
          throw new Error('HTTP 429');
        }
        order.push(job.index);
        return pieceFixture(job.index, job.box, 2);
      },
      dispose() {},
    }));
    await l.start();
    expect(l.status.done).toBe(l.status.total);
    expect(l.status.failed).toBe(0);
  });

  it('does not use real data around a stretch until all its pieces are there', async () => {
    const { l } = loader(undefined, (_i, order) => ({
      run: async (job) => {
        if (job.index === 0) throw new Error('down');
        order.push(job.index);
        return pieceFixture(job.index, job.box, 2);
      },
      dispose() {},
    }));
    await l.start();
    expect(l.status.failed).toBe(1);
    expect(osmNote(l.status)).toMatch(/^Map details \d+\/\d+$/);
    expect(l.usable(0, 200)).toBe(false);
    expect(l.usable(6000, 6200)).toBe(true);
    expect(l.signature(0, 200)).toContain('-0');
  });

  it('uses the cache first, and saves what it downloads', async () => {
    const c = cache();
    const a = loader(undefined, undefined, c);
    await a.l.start();
    await new Promise((r) => setTimeout(r, 10));
    const b = loader(undefined, () => ({ run: () => Promise.reject(new Error('offline')), dispose() {} }), c);
    await b.l.start();
    expect(b.l.status.done).toBe(b.l.status.total);
    expect(b.l.usable(0, 200)).toBe(true);
  });

  it('plans the way back of an out-and-back route once', () => {
    const one = loader(straightRoute(44.65, -63.57, 20, false)).l.plan.pieces.length;
    const both = loader(straightRoute(44.65, -63.57, 20, true)).l.plan.pieces.length;
    expect(both).toBe(one);
  });
});

describe('switches and notes', () => {
  it('turns off with ?osm=0', () => {
    expect(osmEnabled('')).toBe(true);
    expect(osmEnabled('?osm=1')).toBe(true);
    expect(osmEnabled('?osm=0')).toBe(false);
  });
  it('shows progress while loading', () => {
    expect(osmNote({ phase: 'loading', done: 12, total: 27, failed: 0, buildings: 0, lastError: null })).toBe('Map details 12/27');
  });
});

describe('the traffic side follows the location', () => {
  it('mirrors the lanes', () => {
    const r = lanes('right'), l = lanes('left');
    expect(l.rider).toBe(-r.rider);
    expect(l.oncomingCar).toBe(-r.oncomingCar);
    expect(r.rider).toBeGreaterThan(0);
  });

  it('a loaded route picks left traffic in India and right traffic in Canada, with the same code', async () => {
    const { regionAt } = await import('./region');
    const india = straightRoute(13.0827, 80.2707, 3);
    const canada = straightRoute(44.6488, -63.5752, 3);
    const mid = (r: typeof india) => r.points[Math.floor(r.points.length / 2)]!;
    expect(regionAt(mid(india).lat, mid(india).lon)).toEqual({ drive: 'left', look: 'tropical' });
    expect(regionAt(mid(canada).lat, mid(canada).lon)).toEqual({ drive: 'right', look: 'northAmerica' });
  });
});
