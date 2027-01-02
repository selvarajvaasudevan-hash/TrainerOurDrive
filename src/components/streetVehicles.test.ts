import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TRAFFIC, type TrafficMix, VEHICLE_KINDS, trafficAt, trafficKindAt } from '@/osm/region';
import { LINE_FLAG, type LineSet } from '@/osm/types';
import type { Quality } from './streetAtmosphere';
import type { Centerline } from './streetGeo';
import { roadOffset } from './streetGeo';
import { roadProfile } from './streetOsm';
import { createRiderKit } from './streetRiderModel';
import {
  MIN_GAP_M, type Other, PLAIN_ROAD, RIDER_HALF_L, RIDER_HALF_W, RIDER_U, type RoadAlong, type RoadHere, SIZE, TRAFFIC_TIER, TrafficFlow,
  bendSpeeds, densityAt, laneOf, mayDrive, paceAt, pickKind, roadStretch, stretchAt,
} from './streetTrafficFlow';
import { createVehicleShape } from './streetVehicleShapes';
import { createStreetTraffic } from './streetVehicles';

const road = (cls: number, half: number, flow: RoadHere['flow'] = 0, walk = 0): RoadHere => ({ cls, half, flow, walk });
const ROADS: Record<string, RoadAlong> = {
  'an ordinary road': () => PLAIN_ROAD,
  'a one-way main road': () => road(3, 3.3, 1),
  'a wide main road': () => road(3, 6.6),
  'a road that keeps changing': (d) => [road(5, 3.3), road(3, 3.3, 1), road(3, 6.6), road(7, 3), road(4, 4.95, 1), road(13, 3), road(6, 3, -1)][Math.floor(d / 300) % 7]!,
};
const { southAsia, cars } = TRAFFIC;

/** Straight north (-z), 3 m to a sample. */
function straight(length: number): Centerline {
  const n = Math.floor(length / 3) + 1, z = Float32Array.from({ length: n }, (_, i) => -i * 3);
  return { step: 3, n, x: new Float32Array(n), y: new Float32Array(n), z, tx: new Float32Array(n), tz: new Float32Array(n).fill(-1), totalDistance: (n - 1) * 3 };
}
const flowOn = (along: RoadAlong, mix: TrafficMix, quality: Quality = 'high', d = 1000, seed = 5) => new TrafficFlow(seed, mix, 40000, along, () => 40, d, quality);
const snapshot = (f: TrafficFlow) => f.vehicles.map((v) => [v.id, v.kind, v.dir, v.d, v.u, v.v]);

describe('what drives where in the world', () => {
  it('two-wheelers and auto-rickshaws in South and South-East Asia, cars in North America and Europe', () => {
    for (const [lat, lon] of [[13.08, 80.27], [28.61, 77.21], [6.93, 79.86], [23.81, 90.41], [13.76, 100.5], [10.82, 106.63], [-6.2, 106.85], [14.6, 120.98]] as const) expect(trafficKindAt(lat, lon)).toBe('southAsia');
    for (const [lat, lon] of [[44.65, -63.58], [40.71, -74.01], [51.51, -0.13], [48.86, 2.35], [52.52, 13.4], [-33.87, 151.21], [35.68, 139.65], [22.32, 114.17]] as const) expect(trafficKindAt(lat, lon)).toBe('cars');
    expect(trafficAt(13.08, 80.27 + 360)).toBe(southAsia);
  });

  it('shares add up, and say what the streets are full of', () => {
    for (const mix of Object.values<TrafficMix>(TRAFFIC)) expect(Object.values(mix.shares).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(southAsia.shares.motorbike + southAsia.shares.scooter).toBeGreaterThan(0.5);
    expect(southAsia.shares.bicycle).toBeLessThan(0.1);
    expect('rickshaw' in cars.shares).toBe(false);
    expect(cars.shares.hatchback + cars.shares.sedan + cars.shares.suv + cars.shares.van + cars.shares.pickup).toBeGreaterThan(0.8);
  });

  it('picks kinds as often as the mix has them, and no buses on small streets', () => {
    const n = 4000, got = Array.from({ length: n }, (_, i) => pickKind(southAsia, road(3, 4), (i + 0.5) / n));
    for (const k of VEHICLE_KINDS) expect(got.filter((g) => g === k).length / n).toBeCloseTo((southAsia as TrafficMix).shares[k] ?? 0, 2);
    for (let i = 0; i < 200; i++) expect(['bus', 'truck']).not.toContain(pickKind(cars, road(7, 3), i / 200));
  });
});

describe('lanes', () => {
  it('everyone keeps to their own half of a two-way road, clear of the kerb', () => {
    for (const kind of VEHICLE_KINDS) for (const half of [3, 3.3, 3.7, 4.5, 6.6]) for (const habit of [0, 0.5, 0.99]) {
      const there = laneOf(kind, -1, habit, road(4, half), false), mine = laneOf(kind, 1, habit, road(4, half), false), { w } = SIZE[kind];
      expect(there + w).toBeLessThan(0);
      expect(mine - w).toBeGreaterThanOrEqual(-0.01);
      // A cyclist's shoulder may reach over the kerb on the narrowest road, as before; nothing else does.
      if (kind !== 'bicycle') expect(Math.max(-there, mine) + w).toBeLessThanOrEqual(half + 0.01);
    }
  });

  it('whoever passes the rider does so clear of them', () => {
    for (const kind of VEHICLE_KINDS) for (const r of [road(5, 3), road(3, 3.3, 1), road(3, 4.95, 1), road(3, 6.6)]) for (const habit of [0, 0.5, 0.99]) {
      if (kind === 'bicycle' && r.half > 6) continue;
      expect(Math.abs(laneOf(kind, 1, habit, r, true) - RIDER_U)).toBeGreaterThan(SIZE[kind].w + RIDER_HALF_W);
    }
  });

  it('a one-way road is for the one way, and a footpath for nobody with a motor', () => {
    expect([mayDrive('sedan', 1, road(3, 4, 1)), mayDrive('sedan', -1, road(3, 4, 1))]).toEqual([true, false]);
    expect([mayDrive('sedan', 1, road(3, 4, -1)), mayDrive('sedan', -1, road(3, 4, -1))]).toEqual([false, true]);
    expect(mayDrive('motorbike', 1, road(12, 2))).toBe(false);
    for (const q of [0, 1]) {
      const f = flowOn(() => road(3, 3.3, 1), q ? cars : southAsia);
      for (let t = 0, d = 1000; t < 20; t += 0.05) f.update(0.05, (d += 0.4));
      expect(f.vehicles.length).toBeGreaterThan(2);
      expect(f.vehicles.every((v) => v.dir === 1)).toBe(true);
    }
  });

  it('are drawn on the side of the road for the country, and the way they go', () => {
    for (const drive of ['left', 'right'] as const) {
      const cl = straight(6000), scene = new THREE.Scene(), riders = createRiderKit();
      const t = createStreetTraffic(scene, cl, 1000, { seed: 3, drive, mix: southAsia, road: () => PLAIN_ROAD, riders, quality: 'high', blobs: { geometry: new THREE.PlaneGeometry(), material: new THREE.MeshBasicMaterial(), under: () => {} } });
      t.update(1 / 60, 1000, new THREE.Vector3(0, 2, -995), 'high');
      const m = new THREE.Matrix4(), at = new THREE.Vector3(), ahead = new THREE.Vector3();
      const motors = t.flow.vehicles.filter((v) => v.kind !== 'bicycle');
      expect(motors.length).toBeGreaterThan(3);
      motors.forEach((v, i) => {
        t.mesh.getMatrixAt(i, m);
        at.setFromMatrixPosition(m);
        ahead.set(0, 0, -1).transformDirection(m);
        // North is -z and east is +x: on the left, those who come towards me are to my right.
        expect(Math.sign(at.x)).toBe(v.dir * (drive === 'left' ? -1 : 1));
        expect(Math.sign(-ahead.z)).toBe(v.dir);
        expect(at.x).toBeCloseTo(roadOffset(cl, v.d, v.u * (drive === 'left' ? -1 : 1)).x, 1);
      });
      t.dispose();
      riders.dispose();
      expect(scene.children).toHaveLength(0);
    }
  });
});

describe('the traffic on the move', () => {
  for (const [name, along] of Object.entries(ROADS)) for (const [region, mix] of Object.entries<TrafficMix>(TRAFFIC)) {
    it(`never touches me, other riders or itself on ${name} (${region})`, () => {
      for (const [speed, company] of [[0, 0], [7.5, 0], [7.5, 3], [14, 0]] as const) {
        const f = flowOn(along, mix);
        let d = 1000, hits = 0, backwards = 0, seen = 0;
        const dt = 1 / 20;
        for (let t = 0; t < 70; t += dt) {
          d += speed * dt;
          const others: Other[] = [[4, 0.5], [9, 2.7], [30, 1.6]].slice(0, company).map(([a, u]) => ({ d: d + a!, u: u! }));
          const before = new Map(f.vehicles.map((v) => [v.id, v.d]));
          f.update(dt, d, others);
          seen += f.vehicles.length;
          for (const v of f.vehicles) {
            const s = SIZE[v.kind];
            for (const c of [{ d, u: RIDER_U }, ...others]) if (Math.abs(c.d - v.d) < s.l + RIDER_HALF_L && Math.abs(c.u - v.u) < s.w + RIDER_HALF_W) hits++;
            for (const o of f.vehicles) if (o.id > v.id && Math.abs(o.d - v.d) < s.l + SIZE[o.kind].l && Math.abs(o.u - v.u) < s.w + SIZE[o.kind].w) hits++;
            const was = before.get(v.id);
            // No leaps: no more than 30 m/s and the little it gives way by.
            if (was !== undefined && ((v.d - was) * v.dir < -1e-6 || Math.abs(v.d - was) > 30 * dt + MIN_GAP_M)) backwards++;
          }
        }
        expect([hits, backwards]).toEqual([0, 0]);
        if (!company) expect(seen).toBeGreaterThan(0);
      }
    });
  }

  it('some go past me, and only those ahead are on my lane', () => {
    const f = flowOn(() => road(4, 3.7), cars), behind = new Set<number>();
    let passed = 0;
    for (let t = 0, d = 1000; t < 200; t += 0.05) {
      f.update(0.05, (d += 0.35));
      for (const v of f.vehicles) {
        if (v.dir < 0) continue;
        if (v.d < d) behind.add(v.id);
        else if (behind.delete(v.id)) passed++;
      }
    }
    expect(passed).toBeGreaterThan(2);
  });

  it('is the same every time, and does not depend on how it is drawn', () => {
    const run = () => {
      const f = flowOn(ROADS['a road that keeps changing']!, southAsia);
      for (let t = 0, d = 1000; t < 30; t += 0.05) f.update(0.05, (d += 0.4));
      return snapshot(f);
    };
    expect(run()).toEqual(run());
    expect(snapshot(flowOn(ROADS['a wide main road']!, southAsia))).toEqual(snapshot(flowOn(ROADS['a wide main road']!, southAsia)));
    expect(snapshot(flowOn(ROADS['a wide main road']!, southAsia, 'high', 1000, 6))).not.toEqual(snapshot(flowOn(ROADS['a wide main road']!, southAsia)));
    // Standing still for no time changes nothing.
    const f = flowOn(() => PLAIN_ROAD, southAsia), was = snapshot(f);
    f.update(0, 1000);
    expect(snapshot(f)).toEqual(was);
  });

  it('starts from places along the route: setting out 100 m later finds much the same traffic further on', () => {
    const where = (d: number) => new Set(flowOn(() => road(3, 3.3, 1), cars, 'high', d).vehicles.filter((v) => v.d > 1150 && v.d < 1330).map((v) => v.d));
    const a = where(1000), b = where(1100), both = [...a].filter((x) => b.has(x));
    expect(both.length).toBeGreaterThan(Math.min(a.size, b.size) * 0.6);
  });

  it('is busier on main roads than on quiet ones, and in the busier region', () => {
    const order = [3, 4, 5, 6, 7, 8, 9].map((cls) => densityAt(road(cls, 3.5), cars));
    expect([...order].sort((a, b) => b - a)).toEqual(order);
    expect(densityAt(road(12, 2), cars)).toBe(0);
    expect(densityAt(PLAIN_ROAD, southAsia)).toBeGreaterThan(densityAt(PLAIN_ROAD, cars));
    expect(paceAt(road(3, 4), cars)).toBeGreaterThan(paceAt(road(7, 4), cars));
  });

  it('has 60 % in Medium, as much without shadows, 30 % in Low, and never more than the most', () => {
    const mean = (q: Quality, along: RoadAlong) => {
      let n = 0;
      for (let k = 0; k < 120; k++) {
        const f = flowOn(along, southAsia, q, 1000 + k * 300, k + 1);
        expect(f.vehicles.length).toBeLessThanOrEqual(TRAFFIC_TIER[q].most);
        expect(f.vehicles.filter((v) => v.kind === 'bicycle').length).toBeLessThanOrEqual(TRAFFIC_TIER[q].bicycles);
        n += f.vehicles.length;
      }
      return n / 120;
    };
    const quiet: RoadAlong = () => road(6, 3.3), high = mean('high', quiet);
    expect(Math.abs(mean('medium', quiet) / high - 0.6)).toBeLessThan(0.07);
    expect(Math.abs(mean('low', quiet) / high - 0.3)).toBeLessThan(0.07);
    expect(mean('off', quiet)).toBe(mean('medium', quiet));
    for (const q of ['high', 'medium', 'low', 'off'] as const) {
      const f = flowOn(ROADS['a wide main road']!, southAsia, q);
      for (let t = 0, d = 1000; t < 40; t += 0.05) {
        f.update(0.05, (d += 0.4));
        expect(f.vehicles.length).toBeLessThanOrEqual(TRAFFIC_TIER[q].most);
      }
    }
  });

  it('slows down for bends before it gets to them', () => {
    const cl = straight(1200), at = Math.floor(600 / 3);
    for (let i = at; i < cl.n; i++) (cl.tx[i] = 1), (cl.tz[i] = 0), (cl.x[i] = (i - at) * 3), (cl.z[i] = -600);
    const v = bendSpeeds(cl);
    expect(v(600, 1)).toBeLessThan(6);
    expect(v(570, 1)).toBeGreaterThan(v(590, 1));
    expect(v(630, -1)).toBeGreaterThan(v(610, -1));
    expect(v(200, 1)).toBeGreaterThan(25);
  });
});

describe('the road as the map has it', () => {
  const line = (flags: number[], x: number[], cls = 3): LineSet => ({
    n: flags.length, id: Float64Array.from(flags, (_, i) => i + 1), run: new Uint16Array(flags.length), cls: new Uint8Array(flags.length).fill(cls), width: new Float32Array(flags.length).fill(NaN), lanes: new Uint8Array(flags.length).fill(2),
    flags: Uint16Array.from(flags), layer: new Int8Array(flags.length), surface: new Uint8Array(flags.length), ptStart: Uint32Array.from({ length: flags.length + 1 }, (_, i) => i * 2), pts: Float32Array.from(x.flatMap((v) => [v, 50, v, -400])),
  });
  const flowFor = (flags: number[], x: number[]) => {
    const set = line(flags, x);
    return [...new Set(roadProfile(straight(300), 0, 50, flags.map((_, i) => ({ set, i })), false).flow)];
  };
  it('knows which way a one-way road runs', () => {
    expect(flowFor([0], [0])).toEqual([0]);
    expect(flowFor([LINE_FLAG.oneway], [0])).toEqual([1]);
    expect(flowFor([LINE_FLAG.oneway | LINE_FLAG.reverseOneway], [0])).toEqual([-1]);
    // A few metres off on the other half of a divided road is still not riding against the traffic.
    expect(flowFor([LINE_FLAG.oneway | LINE_FLAG.reverseOneway, LINE_FLAG.oneway], [1, 9])).toEqual([1]);
  });
  it('does not send traffic over a footbridge that lies across', () => {
    const n = 60, cls = new Uint8Array(n).fill(3), half = new Float32Array(n).fill(3.3), flow = new Int8Array(n).fill(1), sidewalk = new Uint8Array(n);
    for (let i = 20; i < 25; i++) (cls[i] = 12), (flow[i] = 0);
    const r = roadStretch(100, { cls, half, flow, sidewalk });
    for (let i = 0; i < n; i++) expect(stretchAt(r, (100 + i) * 3, 3)).toMatchObject({ cls: 3, flow: 1 });
    expect(cls[22]).toBe(12);
    cls.fill(13, 20), flow.fill(0, 20);
    expect(stretchAt(roadStretch(0, { cls, half, flow, sidewalk }), 150, 3).cls).toBe(13);
  });
});

describe('the models', () => {
  it('fit the size that the traffic gives them, stand on the road, and get plainer far away', () => {
    for (const kind of VEHICLE_KINDS) {
      if (kind === 'bicycle') continue;
      const [near, far] = ([0, 1] as const).map((level) => {
        const g = createVehicleShape(kind, level), n = g.getAttribute('normal');
        g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        expect(min.y).toBeGreaterThan(-0.02);
        expect(Math.max(max.x, -min.x)).toBeLessThanOrEqual(SIZE[kind].w + 0.03);
        expect(Math.max(max.z, -min.z)).toBeLessThanOrEqual(SIZE[kind].l + 0.03);
        for (let i = 0; i < n.count; i++) expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 2);
        expect([...g.getAttribute('own').array].some((x) => x === 1)).toBe(true);
        return g.index!.count / 3;
      });
      expect(far!).toBeLessThan(near! * 0.5);
      expect(near!).toBeLessThan(900);
      expect(far!).toBeLessThan(200);
    }
  });

  it('are all one batch, with people on sidewalks only, and none in Low', () => {
    const cl = straight(6000), scene = new THREE.Scene(), riders = createRiderKit();
    const t = createStreetTraffic(scene, cl, 1000, { seed: 3, drive: 'left', mix: southAsia, road: () => road(4, 3.7, 0, 3), riders, quality: 'high', blobs: { geometry: new THREE.PlaneGeometry(), material: new THREE.MeshBasicMaterial(), under: () => {} } });
    const eye = new THREE.Vector3(0, 2, -995), m = new THREE.Matrix4();
    t.update(1 / 60, 1000, eye, 'high');
    expect(scene.children.filter((o) => (o as THREE.BatchedMesh).isBatchedMesh)).toHaveLength(1);
    expect(t.walkers).toBeGreaterThan(1);
    const motors = t.flow.vehicles.filter((v) => v.kind !== 'bicycle').length;
    for (let i = motors; i < motors + t.walkers; i++) {
      t.mesh.getMatrixAt(i, m);
      expect(Math.abs(m.elements[12]!)).toBeGreaterThan(3.7 + 0.3);
      expect(Math.abs(m.elements[12]!)).toBeLessThan(3.7 + 0.3 + 2.4);
    }
    t.update(1 / 60, 1000, eye, 'low');
    expect(t.walkers).toBe(0);
    t.dispose();
    riders.dispose();
  });
});
