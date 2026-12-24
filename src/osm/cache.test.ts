import { describe, expect, it } from 'vitest';
import { type CacheBackend, MemoryBackend, OsmCache, routeCacheKey } from './cache';
import { pieceFixture } from './pieceFixture';
import { pieceBytes } from './types';

const piece = (i: number, buildings = 3) => pieceFixture(i, undefined, buildings);

describe('map cache', () => {
  it('stores and loads the pieces of a route', async () => {
    const c = new OsmCache(new MemoryBackend());
    await c.save('a', piece(0));
    await c.save('a', piece(1));
    const got = await c.load('a');
    expect(got.map((p) => p.index).sort()).toEqual([0, 1]);
    expect(await c.load('missing')).toEqual([]);
  });

  it('counts a piece saved twice once', async () => {
    const c = new OsmCache(new MemoryBackend());
    await c.save('a', piece(0));
    const one = (await c.stats()).bytes;
    await c.save('a', piece(0));
    expect((await c.stats()).bytes).toBe(one);
  });

  it('keeps at most 5 routes, dropping the least recently used', async () => {
    let t = 0;
    const c = new OsmCache(new MemoryBackend(), { now: () => ++t });
    for (const k of ['r1', 'r2', 'r3', 'r4', 'r5']) await c.save(k, piece(0));
    await c.load('r1'); // r1 is now the most recently used; r2 is the oldest
    await c.save('r6', piece(0));
    const stats = await c.stats();
    expect(stats.routes).toBe(5);
    expect(await c.load('r2')).toEqual([]);
    expect((await c.load('r1')).length).toBe(1);
    expect((await c.load('r6')).length).toBe(1);
  });

  it('keeps within the byte limit, but never drops the route being saved', async () => {
    let t = 0;
    const size = pieceBytes(piece(0, 40));
    const c = new OsmCache(new MemoryBackend(), { maxBytes: size * 2.5, now: () => ++t });
    await c.save('a', piece(0, 40));
    await c.save('b', piece(0, 40));
    await c.save('c', piece(0, 40));
    expect((await c.stats()).routes).toBe(2);
    expect(await c.load('a')).toEqual([]);
    // One route bigger than the limit still stays: it is the one in use.
    const tiny = new OsmCache(new MemoryBackend(), { maxBytes: 10 });
    await tiny.save('only', piece(0, 40));
    expect((await tiny.load('only')).length).toBe(1);
  });

  it('clears everything', async () => {
    const c = new OsmCache(new MemoryBackend());
    await c.save('a', piece(0));
    await c.clear();
    expect(await c.stats()).toEqual({ routes: 0, bytes: 0 });
  });

  it('ignores pieces of another data version', async () => {
    const backend = new MemoryBackend();
    const c = new OsmCache(backend);
    await c.save('a', { ...piece(0), version: -1 });
    expect(await c.load('a')).toEqual([]);
  });

  it('never throws when the storage fails', async () => {
    const broken = new Proxy({} as CacheBackend, { get: () => () => Promise.reject(new Error('quota')) });
    const c = new OsmCache(broken);
    await expect(c.save('a', piece(0))).resolves.toBeUndefined();
    await expect(c.load('a')).resolves.toEqual([]);
    await expect(c.stats()).resolves.toEqual({ routes: 0, bytes: 0 });
    await expect(c.clear()).resolves.toBeUndefined();
  });

  it('names a route by its fingerprint, start and data version', () => {
    const k = routeCacheKey({ name: 'Ride', points: 10, distanceM: 1234 }, { lat: 1.5, lon: 2.5 });
    expect(k).toBe(routeCacheKey({ name: 'Ride', points: 10, distanceM: 1234 }, { lat: 1.5, lon: 2.5 }));
    expect(k).not.toBe(routeCacheKey({ name: 'Ride', points: 11, distanceM: 1234 }, { lat: 1.5, lon: 2.5 }));
    expect(k.startsWith('v')).toBe(true);
  });
});
