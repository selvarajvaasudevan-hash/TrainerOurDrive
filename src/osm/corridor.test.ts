import { describe, expect, it } from 'vitest';
import { makeFrame, toLonLat } from '@/components/streetGeo';
import { routeLocal } from './loader';
import { type OverpassJson } from './overpass';
import { corridorRuns, processPiece } from './parse';
import { RouteIndex } from './routeIndex';
import { straightRoute } from './testRoute';
import { CORRIDOR_M } from './types';

const route = straightRoute(44.65, -63.57, 3);
const frame = makeFrame(route);
const local = routeLocal(route, frame);
const index = new RouteIndex(local.x, local.z, local.dist);
const box = { minX: -500, minZ: -500, maxX: 4000, maxZ: 500 };

/** A square building 20 m wide with its south-west corner `z` metres south of the route at x metres along. */
function building(id: number, x: number, z: number, tags: Record<string, string> = { building: 'yes' }) {
  const corners: [number, number][] = [[x, z], [x + 20, z], [x + 20, z + 20], [x, z + 20], [x, z]];
  return {
    type: 'way' as const,
    id,
    tags,
    geometry: corners.map(([cx, cz]) => {
      const [lon, lat] = toLonLat(frame, cx, cz);
      return { lat, lon };
    }),
  };
}

describe('route index', () => {
  it('finds the nearest point and how far along it is', () => {
    const hit = index.nearest(1000, 30, 100)!;
    expect(hit.d).toBeCloseTo(30, 0);
    expect(hit.along).toBeCloseTo(1000, -1);
    expect(index.nearest(1000, 400, 100)).toBeNull();
    expect(index.within(1000, 249, CORRIDOR_M)).toBe(true);
    expect(index.within(1000, 260, CORRIDOR_M)).toBe(false);
  });
});

describe('keeping the corridor', () => {
  it('keeps buildings within 250 m of the route and drops the rest', () => {
    const json: OverpassJson = {
      elements: [building(1, 500, 40), building(2, 500, 200), building(3, 500, 400), building(4, 500, -300)],
    };
    const piece = processPiece(json, { frame, route: index, index: 0, box });
    expect([...piece.buildings.id].sort()).toEqual([1, 2]);
  });

  it('cuts a road at the edge of the corridor', () => {
    const line = Array.from({ length: 60 }, (_, i): [number, number] => [1000, -600 + i * 20]);
    const runs = corridorRuns(line, index);
    expect(runs).toHaveLength(1);
    const zs = runs[0]!.map((p) => p[1]);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(-CORRIDOR_M - 1);
    expect(Math.max(...zs)).toBeLessThanOrEqual(CORRIDOR_M + 1);
  });

  it('keeps the height, levels and kind tags it will need', () => {
    const json: OverpassJson = { elements: [building(7, 300, 30, { building: 'house', height: '9', 'building:levels': '3', 'roof:shape': 'gabled' })] };
    const piece = processPiece(json, { frame, route: index, index: 0, box });
    expect(piece.buildings.n).toBe(1);
    expect(piece.buildings.height[0]).toBe(9);
    expect(piece.buildings.levels[0]).toBe(3);
  });

  it('gives an empty piece for an empty answer', () => {
    const piece = processPiece({ elements: [] }, { frame, route: index, index: 3, box });
    expect(piece.index).toBe(3);
    expect(piece.buildings.n).toBe(0);
  });
});
