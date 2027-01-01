import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OsmWorld } from '@/osm/world';
import { pieceFixture } from '@/osm/pieceFixture';
import { BUILDING_FLAG, LINE_FLAG, type BuildingSet, type LineSet, type OsmPiece } from '@/osm/types';
import { KIND } from '@/osm/rules';
import { buildRoute } from '@/route/route';
import {
  BEND_MIN_OFFSET_M,
  BLEND_MAX_DY_M,
  type Centerline,
  bendLimits,
  buildCenterline,
  groundAt,
  makeFrame,
  roadAt,
  roadOffset,
  sceneryElevations,
} from './streetGeo';
import { buildOsmChunk, type OsmDebugRecord } from './streetOsm';
import {
  type P,
  type RoadSpec,
  centerlineOf,
  chunksAround,
  densify,
  emptyWorld,
  outAndBack,
  rides,
  solidAboveCamera,
  worldWith,
  box,
  LAT0,
  LON0,
  M_PER_DEG,
  M_PER_LON,
} from './streetTestKit';

/** No network, no browser: routes drawn in local metres, scenery built and measured as geometry. */

// ---- tests ----

describe('the ground height the scenery takes from the route', () => {
  it('drops the listed kinds of GPS spike and keeps the gradient gentle', () => {
    // 2 km of flat road with a +26 % spike, a 1 m-apart cluster of noisy points and a 464 m gap.
    const pts: P[] = [];
    for (let x = 0; x <= 1000; x += 10) pts.push([x, 0, 0]);
    pts[20] = [200, 0, 8]; // a spike of 8 m over a single point
    pts.splice(30, 0, [300.5, 0, 2], [301.2, 0, -2], [301.9, 0, 2]); // noisy points under 3 m apart
    pts.push([1464, 0, 10]); // a 464 m gap, climbing 10 m across it
    for (let x = 1474; x <= 2000; x += 10) pts.push([x, 0, 10]);
    const cl = centerlineOf(pts);
    let steepest = 0;
    for (let i = 5; i < cl.n - 5; i++) steepest = Math.max(steepest, Math.abs(cl.y[i + 5]! - cl.y[i - 5]!) / (10 * cl.step));
    expect(steepest).toBeLessThanOrEqual(0.1 + 1e-6);
    // The spike and the noise are gone: near x = 200 and 300 the ground is within 1 m of flat.
    expect(Math.abs(cl.y[Math.round(200 / cl.step)]!)).toBeLessThan(1);
    expect(Math.abs(cl.y[Math.round(300 / cl.step)]!)).toBeLessThan(1);
    // The gap is crossed smoothly, with no step larger than the gradient limit.
    for (let i = 1; i < cl.n; i++) expect(Math.abs(cl.y[i]! - cl.y[i - 1]!)).toBeLessThanOrEqual(0.1 * cl.step + 1e-4);
  });

  it('is the same height for the rider and for the scenery beside the road', () => {
    const pts = densify([[0, 0, 0], [600, 0, 24]]);
    const cl = centerlineOf(pts);
    for (const d of [60, 150, 300, 450]) {
      const p = roadAt(cl, d);
      const i = Math.round(d / cl.step);
      for (const lateral of [0, 6, 20, 60]) {
        const x = p.x - p.tz * lateral, z = p.z + p.tx * lateral;
        expect(Math.abs(groundAt(cl, x, z, i - 15, i + 15) - p.y)).toBeLessThan(0.4);
      }
    }
    expect(sceneryElevations(buildRoute('t', pts.map(([x, z, ele]) => ({ lat: LAT0 - z / M_PER_DEG, lon: LON0 + x / M_PER_LON, ele }))), 3, 5)).toHaveLength(5);
  });
});

describe('a flat U-turn, legs 6 m apart, one 3 m higher than the other', () => {
  const cl = centerlineOf(outAndBack(6, 0, 3));
  it('gives both legs one height and puts nothing above the camera', () => {
    const n = cl.n;
    let worst = 0;
    for (let i = 0; i < n; i++) {
      const p = { x: cl.x[i]!, z: cl.z[i]! };
      for (let j = i + 60; j < n; j++) {
        if (Math.hypot(cl.x[j]! - p.x, cl.z[j]! - p.z) < 10) worst = Math.max(worst, Math.abs(cl.y[j]! - cl.y[i]!));
      }
    }
    expect(worst).toBeLessThan(0.35);
    for (const d of rides(cl, 0, cl.totalDistance, 35)) expect(solidAboveCamera(cl, emptyWorld(), d)).toBe(0);
  });
  it('holds every offset short of the inside of the bend, so no strip folds over', () => {
    const { right, left } = bendLimits(cl, 0, cl.n - 1);
    for (let i = 0; i + 1 < cl.n; i++) {
      for (const lateral of [-150, 150]) {
        const l = lateral > 0 ? Math.min(lateral, right[i]!) : Math.max(lateral, -left[i]!);
        const l2 = lateral > 0 ? Math.min(lateral, right[i + 1]!) : Math.max(lateral, -left[i + 1]!);
        const px = cl.x[i]! - cl.tz[i]! * l, pz = cl.z[i]! + cl.tx[i]! * l;
        const qx = cl.x[i + 1]! - cl.tz[i + 1]! * l2, qz = cl.z[i + 1]! + cl.tx[i + 1]! * l2;
        // The edge still runs the way the road runs.
        let tx = cl.tx[i]! + cl.tx[i + 1]!, tz = cl.tz[i]! + cl.tz[i + 1]!;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len;
        tz /= len;
        // Beyond the floor (the road always keeps a few metres each side) no edge runs backwards.
        if (Math.abs(l) > BEND_MIN_OFFSET_M + 1e-6 || Math.abs(l2) > BEND_MIN_OFFSET_M + 1e-6) expect((qx - px) * tx + (qz - pz) * tz).toBeGreaterThan(0);
      }
    }
  });
});

describe('a hairpin climb with the legs 8 m apart', () => {
  const cl = centerlineOf(outAndBack(8, 0, 0, 400, 40));
  it('keeps the two legs at their own heights where they differ by several metres', () => {
    // Abreast of x = 100: the climb out is at ~10 m, the climb back at ~70 m.
    const out = cl.y[Math.round(100 / cl.step)]!;
    let back = 0;
    for (let i = Math.round(400 / cl.step); i < cl.n; i++) if (Math.abs(cl.x[i]! - 100) < 3 && cl.z[i]! > 4) back = cl.y[i]!;
    expect(back - out).toBeGreaterThan(BLEND_MAX_DY_M * 2);
  });
  it('never roofs one leg over the other', () => {
    for (const d of rides(cl, 0, cl.totalDistance, 40)) expect(solidAboveCamera(cl, emptyWorld(), d)).toBe(0);
  });
});

describe('an out-and-back on the same road with 3 m of drift', () => {
  const cl = centerlineOf(outAndBack(1.5, 0, 3, 500));
  it('shares one ground, and draws the shared road once', () => {
    for (let i = 0; i < cl.n; i += 7) {
      for (let j = i + 80; j < cl.n; j += 7) {
        if (Math.hypot(cl.x[j]! - cl.x[i]!, cl.z[j]! - cl.z[i]!) < 6) expect(Math.abs(cl.y[j]! - cl.y[i]!)).toBeLessThan(0.3);
      }
    }
    const world = emptyWorld();
    const d = cl.totalDistance - 150;
    const k = Math.floor(d / 200);
    const alone = buildOsmChunk({ cl, d0: k * 200, d1: (k + 1) * 200, world, look: 'tropical', drive: 'left', seed: k, chunk: k });
    const withFirst = buildOsmChunk({ cl, d0: k * 200, d1: (k + 1) * 200, world, look: 'tropical', drive: 'left', seed: k, chunk: k, isLive: () => true });
    // The last stretch of the return leg lies on the road already drawn: nothing left to draw of it.
    expect(withFirst.ground ? withFirst.ground.getAttribute('position').count : 0).toBeLessThan(alone.ground!.getAttribute('position').count);
    expect(withFirst.deps.length).toBeGreaterThan(0);
    for (const r of rides(cl, 0, cl.totalDistance, 40)) expect(solidAboveCamera(cl, world, r)).toBe(0);
  });
});

describe('the route crossing itself', () => {
  /** East along z = 0 (ground), then a loop that comes back north across it at x = 200, rising to `peak` m over it. */
  function crossing(peak: number): P[] {
    return [
      ...densify([[0, 0, 0], [400, 0, 0], [400, 300, 0], [200, 300, 0]]),
      ...densify([[200, 300, 0], [200, 100, peak], [200, 0, peak], [200, -100, peak]]).slice(1),
      ...densify([[200, -100, peak], [200, -250, 0]]).slice(1),
    ];
  }
  it('at a bridge: the two levels stay apart and the lower road is never roofed over', () => {
    const cl = centerlineOf(crossing(9));
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < cl.n; i++) {
      if (Math.hypot(cl.x[i]! - 200, cl.z[i]!) < 4) {
        lo = Math.min(lo, cl.y[i]!);
        hi = Math.max(hi, cl.y[i]!);
      }
    }
    expect(hi - lo).toBeGreaterThan(BLEND_MAX_DY_M);
    for (const d of rides(cl, 0, cl.totalDistance, 30)) expect(solidAboveCamera(cl, emptyWorld(), d)).toBe(0);
  });
  it('at a same-height junction: one ground, one height', () => {
    const cl = centerlineOf(crossing(0));
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < cl.n; i++) {
      if (Math.hypot(cl.x[i]! - 200, cl.z[i]!) < 4) {
        lo = Math.min(lo, cl.y[i]!);
        hi = Math.max(hi, cl.y[i]!);
      }
    }
    expect(hi - lo).toBeLessThan(0.1);
    for (const d of rides(cl, 0, cl.totalDistance, 30)) expect(solidAboveCamera(cl, emptyWorld(), d)).toBe(0);
  });
});

describe('what is drawn against the route', () => {
  const route = densify([[0, 0, 0], [600, 0, 0]]);
  const cl = centerlineOf(route);
  const roadAlong: RoadSpec = { id: 10, cls: 3, pts: [[-50, 0], [650, 0]] };

  it('leaves out a footprint on the route line, on the carriageway, or with the route inside it, and keeps one beside the road', () => {
    const world = worldWith(
      [roadAlong, { id: 11, cls: 5, pts: [[300, -100], [300, 100]] }],
      [
        { id: 1, ring: box(100, -3, 20, 6) }, // across the route line
        { id: 2, ring: box(198, -1, 4, 2) }, // tiny, with the route through it
        { id: 3, ring: box(296, 20, 8, 8) }, // on the side street
        { id: 4, ring: box(100, 14, 16, 10) }, // beside the road
      ],
    );
    const debug: OsmDebugRecord[] = [];
    buildOsmChunk({ cl, d0: 0, d1: 200, world, look: 'tropical', drive: 'left', seed: 0, chunk: 0, claims: new Map(), debug });
    buildOsmChunk({ cl, d0: 200, d1: 400, world, look: 'tropical', drive: 'left', seed: 1, chunk: 1, claims: new Map(), debug });
    const built = (id: number) => debug.some((r) => r.kind === 'building' && r.id === id && r.built);
    expect(built(1)).toBe(false);
    expect(built(2)).toBe(false);
    expect(built(3)).toBe(false);
    expect(built(4)).toBe(true);
  });

  it('never extrudes a building=roof from the ground: it is a slab at least 5 m over the road', () => {
    const world = worldWith([roadAlong], [{ id: 5, kind: KIND.roof, ring: box(100, -8, 30, 16) }]);
    const [geo] = chunksAround(cl, world, 100);
    expect(geo!.walls).toBeTruthy(); // the posts
    const pos = geo!.roofs!.getAttribute('position');
    let lowest = Infinity;
    for (let i = 0; i < pos.count; i++) lowest = Math.min(lowest, pos.getY(i));
    expect(lowest).toBeGreaterThanOrEqual(5);
    // It stands over the road, and the rider passes beneath it.
    for (const d of [95, 105, 115, 130]) expect(solidAboveCamera(cl, world, d)).toBe(0);
    // A building on a layer above the ground is treated the same.
    const world2 = worldWith([roadAlong], [{ id: 6, flags: BUILDING_FLAG.overhead, ring: box(100, -8, 30, 16) }]);
    const pos2 = chunksAround(cl, world2, 100)[0]!.roofs!.getAttribute('position');
    for (let i = 0; i < pos2.count; i++) expect(pos2.getY(i)).toBeGreaterThanOrEqual(5);
  });

  it('draws each building once however many chunks reach it', () => {
    const world = worldWith([roadAlong], [{ id: 7, ring: box(140, 20, 20, 12) }]);
    const build = (k: number, claims?: Map<number, number>) => buildOsmChunk({ cl, d0: k * 200, d1: (k + 1) * 200, world, look: 'tropical', drive: 'left', seed: k, chunk: k, ...(claims ? { claims } : {}) });
    // Without claims, two neighbouring chunks both reach it and draw it twice.
    expect(build(0).counts.buildings + build(1).counts.buildings).toBe(2);
    const claims = new Map<number, number>();
    const a = build(0, claims);
    const b = build(1, claims);
    expect(a.counts.buildings + b.counts.buildings).toBe(1);
    expect(claims.get(7)).toBe(0);
    // The chunk that did not draw it knows whom it waits for.
    expect(b.deps).toContain(0);
  });

  it('puts a flyover over the route at least 5 m up, rising gently from the ground at its ends', () => {
    const deck: RoadSpec = { id: 20, cls: 3, layer: 1, flags: LINE_FLAG.bridge, pts: [[300, -160], [300, 160]] };
    const world = worldWith([roadAlong, deck], []);
    const debug: OsmDebugRecord[] = [];
    chunksAround(cl, world, 250, debug);
    const rec = debug.find((r) => r.kind === 'road' && r.id === 20);
    expect(rec).toBeDefined();
    const routeY = roadAt(cl, 300).y;
    expect(rec!.y1).toBeGreaterThanOrEqual(routeY + 5);
    expect(rec!.y1).toBeLessThanOrEqual(routeY + 8.3);
    // Its ends are on the ground (so an approach road drawn at ground level meets it).
    expect(rec!.y0).toBeLessThan(routeY + 1.5);
  });

  it('leaves a deck at ground level where it is the road the route is on', () => {
    // The route is on a bridge itself, and the other carriageway runs beside it.
    const onBridge: RoadSpec = { ...roadAlong, layer: 1, flags: LINE_FLAG.bridge };
    const deck: RoadSpec = { id: 21, cls: 3, layer: 1, flags: LINE_FLAG.bridge, pts: [[-50, 25], [650, 25]] };
    const world = worldWith([onBridge, deck], []);
    const debug: OsmDebugRecord[] = [];
    chunksAround(cl, world, 250, debug);
    for (const r of debug.filter((x) => x.kind === 'road' && x.id === 21)) expect(r.y1 - r.g1).toBeLessThan(1);
  });
});
