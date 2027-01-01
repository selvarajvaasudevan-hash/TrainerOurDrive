import { describe, expect, it } from 'vitest';
import type { Route } from '@/route/route';
import { buildCenterline, makeFrame } from './streetGeo';
import { ALONG_WRAP_M, JOINT_M, KERB_FACE, REPAIR_CELL_M, SURFACE, alongOrigin, readSurface, surfaceV } from './streetSurface';
import { surfaceNoise } from './streetSurfaceLook';
import { buildChunk } from './streetWorld';

describe('what the ground is made of', () => {
  it('survives the trip through a 32-bit texture coordinate', () => {
    for (const kind of Object.values(SURFACE)) for (const across of [KERB_FACE, 0, 0.3, 2.4, 8]) {
      const r = readSurface(Math.fround(surfaceV(kind, across)));
      expect(r.kind).toBe(kind);
      expect(r.across).toBeCloseTo(across, 4);
    }
    // Everything that says nothing is land.
    expect(readSurface(0)).toEqual({ kind: SURFACE.land, across: 0 });
  });

  it('starts distances again only where joints and repairs start anew too', () => {
    expect(ALONG_WRAP_M % JOINT_M).toBe(0);
    expect(ALONG_WRAP_M % REPAIR_CELL_M).toBe(0);
    expect([0, 599, 600, 15200].map(alongOrigin)).toEqual([0, 0, 600, 15000]);
  });

  it('lays lanes, paving, kerbs and paint along a road, in step from one chunk to the next', () => {
    const points = Array.from({ length: 101 }, (_, i) => ({ lat: 10 + (i * 10) / 111320, lon: 20, ele: 0, distance: i * 10 }));
    const route = { points, totalDistance: 1000 } as unknown as Route;
    const cl = buildCenterline(route, makeFrame(route));
    const read = (d0: number) => {
      const g = buildChunk(cl, d0, d0 + 200, [], 1).ground!, uv = g.getAttribute('uv');
      const kinds = new Map<number, { lo: number; hi: number }>();
      let end = -Infinity, start = Infinity;
      for (let i = 0; i < uv.count; i++) {
        const s = readSurface(uv.getY(i)), k = kinds.get(s.kind) ?? { lo: Infinity, hi: -Infinity };
        kinds.set(s.kind, { lo: Math.min(k.lo, s.across), hi: Math.max(k.hi, s.across) });
        if (s.kind === SURFACE.sidewalk) (end = Math.max(end, uv.getX(i))), (start = Math.min(start, uv.getX(i)));
      }
      return { kinds, start, end };
    };
    const a = read(0), b = read(200);
    expect([...a.kinds.keys()].sort()).toEqual([0, 1, 2, 3, 4, 5]);
    expect(a.kinds.get(SURFACE.road)).toEqual({ lo: 0, hi: 2 });
    expect(a.kinds.get(SURFACE.kerb)!.lo).toBe(KERB_FACE);
    expect(a.kinds.get(SURFACE.sidewalk)!.lo).toBe(0);
    // The next chunk carries on from where this one counted to (they overlap by less than one 3 m step).
    expect(a.end).toBeGreaterThanOrEqual(200);
    expect(Math.abs(a.end - b.start)).toBeLessThanOrEqual(3);
  });
});

describe('surface noise', () => {
  const size = 64, d = surfaceNoise(size);
  const at = (x: number, y: number, ch: number) => d[((y & (size - 1)) * size + (x & (size - 1))) * 4 + ch]! - 128;
  /** How alike two texels are that lie (dx, dy) apart. */
  const alike = (dx: number, dy: number, ch: number) => {
    let s = 0, n = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) (s += at(x, y, ch) * at(x + dx, y + dy, ch)), (n += at(x, y, ch) ** 2);
    return s / n;
  };

  it('is the same every time and even on average, so far ground keeps its colour', () => {
    expect(surfaceNoise(32)).toEqual(surfaceNoise(32));
    for (const ch of [0, 1, 2]) {
      let s = 0;
      for (let i = ch; i < d.length; i += 4) s += d[i]!;
      expect(Math.abs(s / (size * size) - 128)).toBeLessThan(2);
    }
  });

  it('has no direction: as alike across as along and slantwise', () => {
    for (const [ch, far] of [[0, 1], [1, 3]] as const) {
      const a = alike(far, 0, ch), b = alike(0, far, ch);
      expect(Math.abs(a - b)).toBeLessThan(0.08);
      if (ch === 1) expect(Math.abs(alike(2, 2, ch) - (a + b) / 2)).toBeLessThan(0.12);
    }
  });

  it('joins at the edges without a seam', () => {
    const step = (x: number) => { let s = 0; for (let y = 0; y < size; y++) s += Math.abs(at(x, y, 1) - at(x + 1, y, 1)); return s / size; };
    const inside = Array.from({ length: size - 1 }, (_, x) => step(x));
    expect(step(size - 1)).toBeLessThanOrEqual(Math.max(...inside));
  });
});
