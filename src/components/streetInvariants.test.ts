import * as fs from 'node:fs';
import * as path from 'node:path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { parseGpx } from '@/route/gpx';
import { buildRoute } from '@/route/route';
import { type Centerline, buildCenterline, earlierLeg, groundAt, headingY, makeFrame, roadAt, roadOffset } from './streetGeo';
import { createCyclist } from './streetRiders';
import { type P, LAT0, LON0, M_PER_DEG, M_PER_LON, above, centerlineOf, chunksAround, densify, emptyWorld } from './streetTestKit';
import type { OsmWorld } from '@/osm/world';

/**
 * At every tested position along a route, the rider, the road ribbon and the ground are one surface:
 * the ribbon under the rider is at the rider's height, nothing solid is between the rider's feet and
 * the camera, the bike is never below the ground, and the centreline never steps.
 */

const CAM_HEIGHT = 2.5;
const LANE = -1.5;
/** The most the scenery's height may change between two samples (3 m): a 10 % grade. */
const MAX_STEP_M = 0.3 + 1e-4;

function bikeLowest(cl: Centerline, d: number): { y: number; x: number; z: number } {
  const bike = createCyclist('#ff0000', 1.5);
  bike.group.rotation.order = 'YXZ';
  const rp = roadOffset(cl, d, LANE);
  const base = roadAt(cl, d);
  const grade = (roadAt(cl, Math.min(cl.totalDistance, d + 15)).y - roadAt(cl, Math.max(0, d - 15)).y) / 30;
  bike.group.position.set(rp.x, rp.y, rp.z);
  bike.group.rotation.y = headingY(base);
  bike.group.rotation.x = Math.atan(grade);
  bike.group.updateMatrixWorld(true);
  let best = { y: Infinity, x: 0, z: 0 };
  const v = new THREE.Vector3();
  bike.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      if (v.y < best.y) best = { y: v.y, x: v.x, z: v.z };
    }
  });
  bike.dispose();
  return best;
}

/** What has to hold at the rider at distance `d`. Returns the problems found. */
export function problemsAt(cl: Centerline, world: OsmWorld, d: number): string[] {
  const out: string[] = [];
  const rp = roadOffset(cl, d, LANE);
  const i = Math.round(d / cl.step);
  const geos = chunksAround(cl, world, d);
  const hits = above(geos, rp.x, rp.z, rp.y - 3).sort((a, b) => a - b);
  // One height: the function the scenery uses says what the rider stands on.
  const ground = groundAt(cl, rp.x, rp.z, i - 15, i + 15);
  if (Math.abs(ground - rp.y) > 0.05) out.push(`ground ${ground.toFixed(3)} vs rider ${rp.y.toFixed(3)}`);
  // The road ribbon is under the rider, at the rider's height.
  if (!hits.some((h) => Math.abs(h - rp.y) <= 0.05)) out.push(`no road ribbon within 0.05 m of the rider (${hits.map((h) => (h - rp.y).toFixed(2)).join(', ')})`);
  // Nothing solid between the feet and the camera, or above the camera unless it is overhead with 5 m of clearance.
  // (Two roads lying 1.5 m apart on a ramp, as at the turn of an out-and-back, may differ by a few cm.)
  const bad = hits.filter((h) => h > rp.y + 0.15 && h - rp.y < 5);
  if (bad.length) out.push(`solid above the rider's feet: ${bad.map((h) => '+' + (h - rp.y).toFixed(2)).join(', ')}`);
  // The bike is never below the ground.
  const low = bikeLowest(cl, d);
  const under = groundAt(cl, low.x, low.z, i - 15, i + 15);
  if (low.y < under - 0.03) out.push(`bike ${(under - low.y).toFixed(2)} m below the ground`);
  return out;
}

export function stepsOf(cl: Centerline): number {
  let worst = 0;
  for (let i = 1; i < cl.n; i++) worst = Math.max(worst, Math.abs(cl.y[i]! - cl.y[i - 1]!));
  return worst;
}

/** Out 300 m at z = 0, a 7.5 m radius turn, back at z = 15: 5.0 m outbound, a 2.4 m step in 20 m at the turn, 7.6 m back. */
function stepUTurn(): P[] {
  const out = densify([[0, 0, 5], [300, 0, 5]], 6.8);
  const turn: P[] = [];
  const eles = [5.0, 5.0, 5.2, 5.6, 7.2, 7.6, 7.6, 7.6, 7.6, 7.6, 7.6];
  for (let k = 1; k <= 10; k++) {
    const a = -Math.PI / 2 + (Math.PI * k) / 11;
    turn.push([300 + 7.5 * Math.cos(a), 7.5 + 7.5 * Math.sin(a), eles[k]!]);
  }
  return [...out, ...turn, ...densify([[300, 15, 7.6], [0, 15, 7.6]], 6.8).slice(0)];
}

describe('rider, road and ground are one surface', () => {
  it('a U-turn with the legs 15 m apart and a 2.4 m step in the recording at the turn', () => {
    const cl = centerlineOf(stepUTurn());
    expect(stepsOf(cl)).toBeLessThanOrEqual(MAX_STEP_M);
    // The step is a gentle ramp: over any 10 m the ground changes by less than 0.3 m.
    for (let i = 0; i + 4 < cl.n; i++) expect(Math.abs(cl.y[i + 3]! - cl.y[i]!)).toBeLessThan(0.3 + 1e-3);
    const world = emptyWorld();
    for (let d = 200; d <= 480 && d < cl.totalDistance; d += 4) expect(problemsAt(cl, world, d), `d=${d}`).toEqual([]);
  });

  it('a U-turn on a slope: the legs 15 m apart and 1-2 m apart in height', () => {
    // Climbing steadily (about 4 %) through the turn, so the legs lie at different heights side by side.
    const up = densify([[0, 0, 0], [300, 0, 12]], 6.8);
    const turn: P[] = [];
    for (let k = 1; k <= 10; k++) {
      const a = -Math.PI / 2 + (Math.PI * k) / 11;
      turn.push([300 + 7.5 * Math.cos(a), 7.5 + 7.5 * Math.sin(a), 12 + k * 0.2]);
    }
    const back = densify([[300, 15, 14.2], [0, 15, 26]], 6.8);
    const cl = centerlineOf([...up, ...turn, ...back]);
    const world = emptyWorld();
    expect(stepsOf(cl)).toBeLessThanOrEqual(MAX_STEP_M);
    for (let d = 220; d <= 420 && d < cl.totalDistance; d += 4) expect(problemsAt(cl, world, d), `d=${d}`).toEqual([]);
  });

  it('a flat U-turn, a hairpin climb, an out-and-back and the two crossings', () => {
    const world = emptyWorld();
    const routes: [string, P[]][] = [
      ['flat U-turn', [...densify([[0, 0, 0], [400, 0, 0]]), ...densify([[400, 0, 0], [400, 6, 3]]).slice(1), ...densify([[400, 6, 3], [0, 6, 3]]).slice(1)]],
      ['out and back, 3 m of drift', [...densify([[0, 0, 0], [400, 0, 0]]), ...densify([[400, 1.5, 3], [0, 1.5, 3]])]],
      ['crossing at the same height', [...densify([[0, 0, 0], [400, 0, 0], [400, 300, 0], [200, 300, 0]]), ...densify([[200, 300, 0], [200, -250, 0]]).slice(1)]],
    ];
    for (const [name, pts] of routes) {
      const cl = centerlineOf(pts);
      expect(stepsOf(cl), name).toBeLessThanOrEqual(MAX_STEP_M);
      for (let d = 20; d < cl.totalDistance; d += 45) expect(problemsAt(cl, world, d), `${name} d=${d}`).toEqual([]);
    }
  });
});

/**
 * A hairpin: out 300 m, a turn whose smoothed radius is about 2 m with the legs 8 m apart, and a 2.4 m
 * step in the recording at the turn. The return leg's land rows used to fan out over the outbound road.
 */
function hairpin(sep: number, len: number): P[] {
  const out = densify([[0, 0, 5], [len, 0, 5]], 6.8);
  const turn: P[] = [];
  const eles = [5.0, 5.2, 5.6, 7.2, 7.6, 7.6, 7.6];
  const r = sep / 2;
  for (let k = 1; k <= 6; k++) {
    const a = -Math.PI / 2 + (Math.PI * k) / 7;
    turn.push([len + r * Math.cos(a), r + r * Math.sin(a), eles[k]!]);
  }
  return [...out, ...turn, ...densify([[len, sep, 7.6], [0, sep, 7.6]], 6.8)];
}

describe('a hairpin: the return leg does not cover the outbound road', () => {
  for (const sep of [6, 8, 12, 15]) {
    it(`legs ${sep} m apart with a 2.4 m step at the turn, the apex on a chunk boundary`, () => {
      // The apex at d = 400 (a chunk boundary, as in the recording that showed it): each leg is in its own chunk.
      const cl = centerlineOf(hairpin(sep, 400 - (Math.PI * sep) / 4 - 2));
      const world = emptyWorld();
      const problems: string[] = [];
      // Along the outbound leg and the turn: the point on the road, and 1.5 m either side, with the chunks the app would have.
      for (let d = 330; d <= 410 && d < cl.totalDistance; d += 4) {
        const geos = chunksAround(cl, world, d);
        for (const lane of [-1.5, 0, 1.5]) {
          const p = roadOffset(cl, d, lane);
          const hits = above(geos, p.x, p.z, p.y - 3).filter((h) => h > p.y + 0.05 && h - p.y < 5);
          if (hits.length) problems.push(`d=${d} lane ${lane}: surface ${hits.map((h) => (h - p.y).toFixed(2)).join(', ')} m above the road`);
        }
        for (const q of problemsAt(cl, world, d)) problems.push(`d=${d}: ${q}`);
      }
      expect(problems).toEqual([]);
    });
  }
});

/**
 * Recordings kept outside the repo: point SPINTERRA_GPX_DIR at a folder of .gpx files to run the same
 * invariants on them. With no folder set, these tests are skipped.
 */
const GPX_DIR = process.env.SPINTERRA_GPX_DIR;
const files = GPX_DIR && fs.existsSync(GPX_DIR) ? fs.readdirSync(GPX_DIR).filter((f) => f.toLowerCase().endsWith('.gpx')) : [];

describe.skipIf(files.length === 0)('on the recordings in SPINTERRA_GPX_DIR', () => {
  files.forEach((f, n) => {
    it(`recording ${n + 1}: the turnarounds and a spread of other places`, { timeout: 120_000 }, () => {
      const route = parseGpx(fs.readFileSync(path.join(GPX_DIR!, f), 'utf8'), `recording ${n + 1}`);
      const cl = buildCenterline(route, makeFrame(route));
      expect(stepsOf(cl)).toBeLessThanOrEqual(MAX_STEP_M);
      // Where the route lies on an earlier leg, every ~60 m (at most 16 places), and a few evenly spread.
      const places = new Set<number>();
      const overlaps: number[] = [];
      for (let i = 0; i < cl.n; i += 4) if (earlierLeg(cl, i, 40) >= 0) overlaps.push(i * cl.step);
      for (let k = 0; k < 16 && overlaps.length; k++) places.add(Math.round(overlaps[Math.floor((k * overlaps.length) / 16)]!));
      for (let k = 0; k < 6; k++) places.add(Math.round((cl.totalDistance * (k + 0.5)) / 6));
      const world = emptyWorld();
      const problems: string[] = [];
      for (const d of [...places].sort((a, b) => a - b)) for (const p of problemsAt(cl, world, Math.min(d, cl.totalDistance - 1))) problems.push(`d=${d}: ${p}`);
      expect(problems).toEqual([]);
    });
  });
});

void LAT0, LON0, M_PER_DEG, M_PER_LON, buildRoute;
