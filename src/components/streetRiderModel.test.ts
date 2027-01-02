import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { OTHER_COLORS, SELF_COLOR, riderColor } from './riderColors';
import { headingY, roadAt, roadOffset } from './streetGeo';
import { type Joints, RiderDrive, type RoadCyclist, createRiderKit, footing } from './streetRiderModel';
import { Cranks, MAX_LEAN, NEAR_M, type Vec, WHEEL_TURN_M, bend, cadenceFor, detailFor, leanFor, myCadence, riderHabits, wheelTurnFor } from './streetRiderMotion';
import { BODY, BONE, WHEEL_R, createRiderShape, dressed } from './streetRiderShapes';
import { centerlineOf, densify } from './streetTestKit';
import { createTraffic } from './streetTraffic';

const TURN = Math.PI * 2;
const apart = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Every corner of a rider as it is drawn, in the world. */
function corners(c: RoadCyclist, only?: number[]): THREE.Vector3[] {
  c.group.updateMatrixWorld(true);
  const p = c.mesh.geometry.getAttribute('position'), b = c.mesh.geometry.getAttribute('skinIndex'), w = c.mesh.geometry.getAttribute('skinWeight'), out: THREE.Vector3[] = [];
  const by = (bone: number, i: number) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(new THREE.Matrix4().fromArray(c.mesh.skeleton.boneMatrices!, bone * 16));
  for (let i = 0; i < p.count; i++) if (!only || only.includes(b.getX(i))) out.push(by(b.getX(i), i).lerp(by(b.getY(i), i), w.getY(i)).applyMatrix4(c.mesh.matrixWorld));
  return out;
}

describe('legs and arms', () => {
  it('keep the length of every bone, with the feet on the pedals, all the way round in every posture', () => {
    const kit = createRiderKit(), c = kit.make(SELF_COLOR, 1.5, true);
    for (const stand of [0, 0.5, 1]) for (const tuck of [0, 1]) for (const effort of [0, 1]) for (const steer of [-0.2, 0.2]) {
      c.setPose(stand, tuck);
      c.bank!(0.1, steer);
      for (let k = 0; k < 72; k++) {
        c.pedal(k, (k / 72) * TURN, effort);
        const j: Joints = c.joints, what = `stand ${stand} tuck ${tuck} at ${k * 5}°`;
        for (const i of [0, 1] as const) {
          expect(apart(j.hip[i], j.knee[i]), what).toBeCloseTo(BODY.thigh, 6);
          expect(apart(j.knee[i], j.ankle[i]), what).toBeCloseTo(BODY.shin, 6);
          expect(apart(j.ankle[i], j.pedal[i]), what).toBeCloseTo(Math.hypot(...BODY.ankle), 6);
          expect(apart(j.shoulder[i], j.elbow[i]), what).toBeCloseTo(BODY.upperArm, 6);
          expect(apart(j.elbow[i], j.wrist[i]), what).toBeCloseTo(BODY.lowerArm, 6);
          // The knee bends forwards (-z), never back.
          const t = (j.knee[i][1] - j.hip[i][1]) / (j.ankle[i][1] - j.hip[i][1]);
          expect(j.knee[i][2], what).toBeLessThan(j.hip[i][2] + (j.ankle[i][2] - j.hip[i][2]) * t);
        }
      }
    }
    kit.dispose();
  });
  it('have their feet opposite each other, going forwards over the top', () => {
    const kit = createRiderKit(), c = kit.make(SELF_COLOR, 1);
    c.pedal(0, 0);
    expect(c.joints.pedal[0][1]).toBeGreaterThan(c.joints.pedal[1][1] + 0.3);
    const z = c.joints.pedal[0][2];
    c.pedal(0, 0.3);
    expect(c.joints.pedal[0][2]).toBeLessThan(z);
    kit.dispose();
  });
  it('point straight at what is out of reach', () => {
    const k = bend([0, 0, 0], [0, -5, 0], 0.4, 0.4, [0, 0, -1], [0, 0, 0]);
    expect(k[1]).toBeCloseTo(-0.4);
    expect(k[2]).toBeCloseTo(0);
  });
});

describe('the shorts', () => {
  /** Does a ray from `from` to `to` meet the outside of one of these triangles on the way? */
  const covered = (from: THREE.Vector3, to: THREE.Vector3, tris: THREE.Triangle[]): boolean => {
    const ray = new THREE.Ray(from, to.clone().sub(from).normalize()), far = from.distanceTo(to), at = new THREE.Vector3();
    return tris.some((t) => ray.intersectTriangle(t.a, t.b, t.c, true, at) !== null && at.distanceTo(from) < far);
  };
  it('hide the hip joint and the first third of the thigh from every side, at every angle of the cranks', () => {
    const kit = createRiderKit();
    const sides = Array.from({ length: 24 }, (_, k) => {
      const y = 1 - (2 * (k + 0.5)) / 24, a = k * 2.39996, r = Math.sqrt(1 - y * y);
      return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
    });
    for (const detail of [0, 1, 2] as const) {
      const c = kit.make(SELF_COLOR, 1, detail === 0);
      if (detail === 2) kit.update(new THREE.Vector3(0, 0, 500), 'high');
      expect(c.detail).toBe(detail);
      const index = c.mesh.geometry.index!, bones = c.mesh.geometry.getAttribute('skinIndex');
      for (const [stand, tuck] of [[0, 0], [1, 0], [0, 1]] as const) for (let k = 0; k < 8; k++) {
        c.setPose(stand, tuck);
        c.pedal(0, (k / 8) * TURN, 1);
        const p = corners(c);
        for (const i of [0, 1] as const) {
          const mine: number[] = [BONE.hips, i ? BONE.thighR : BONE.thighL], tris: THREE.Triangle[] = [];
          for (let t = 0; t < index.count; t += 3) if (mine.includes(bones.getX(index.getX(t)))) tris.push(new THREE.Triangle(p[index.getX(t)], p[index.getX(t + 1)], p[index.getX(t + 2)]));
          const hip = new THREE.Vector3(...c.joints.hip[i]), knee = new THREE.Vector3(...c.joints.knee[i]);
          for (const along of [0, 0.15, 0.33]) {
            const to = hip.clone().lerp(knee, along);
            for (const s of sides) expect(covered(to.clone().addScaledVector(s, 3), to, tris), `detail ${detail} stand ${stand} tuck ${tuck} crank ${k * 45}° leg ${i} ${along} of the thigh`).toBe(true);
          }
        }
      }
    }
    kit.dispose();
  });
});

describe('pedalling', () => {
  it('stops at cadence 0, and the wheels go on', () => {
    const kit = createRiderKit(), c = kit.make(SELF_COLOR, 1.5, true), drive = new RiderDrive(c, 1);
    const still = { dt: 1 / 60, metres: 0.15, speed: 9, rpm: 0, grade: 0, turn: 0 };
    drive.step(still);
    const pedal = [...c.joints.pedal[0]], wheel = corners(c, [BONE.wheelR]);
    for (let k = 0; k < 100; k++) drive.step(still);
    expect(drive.cranks.angle).toBe(1);
    expect(c.joints.pedal[0]).toEqual(pedal);
    expect(Math.max(...corners(c, [BONE.wheelR]).map((p, i) => p.distanceTo(wheel[i]!)))).toBeGreaterThan(0.1);
    // Coming from a cadence, they come to rest, and stay there.
    for (let k = 0; k < 60; k++) drive.step({ ...still, rpm: 90 });
    for (let k = 0; k < 120; k++) drive.step(still);
    const rest = drive.cranks.angle;
    for (let k = 0; k < 60; k++) drive.step(still);
    expect(drive.cranks.rpm).toBe(0);
    expect(drive.cranks.angle).toBe(rest);
    kit.dispose();
  });
  it('turns the cranks at the cadence', () => {
    const cranks = new Cranks();
    for (let k = 0; k < 300; k++) cranks.turn(90, 1 / 60);
    let turned = 0, was = cranks.angle;
    for (let k = 0; k < 120; k++) {
      const a = cranks.turn(90, 1 / 60);
      turned += (a - was + TURN) % TURN;
      was = a;
    }
    expect(turned / TURN).toBeCloseTo(3, 2);
  });
  it('turns the wheels once every 2.1 m', () => {
    expect(wheelTurnFor(WHEEL_TURN_M)).toBeCloseTo(TURN);
    expect(WHEEL_R * TURN).toBeCloseTo(WHEEL_TURN_M);
  });
  it('follows my trainer, and stops when the ride does or I stop', () => {
    const o = { riding: true, speed: 8, grade: 0, now: 10_000, staleMs: 3000, cadence: { value: 72, at: 9000 }, power: { value: 200, at: 9000 } };
    expect(myCadence(o)).toBe(72);
    expect(myCadence({ ...o, riding: false })).toBe(0);
    expect(myCadence({ ...o, cadence: { value: 0, at: 9500 } })).toBe(0);
    // No cadence from this trainer: from the speed, unless there is no power either.
    expect(myCadence({ ...o, cadence: null })).toBe(cadenceFor(8));
    expect(myCadence({ ...o, cadence: { value: 72, at: 0 } })).toBe(cadenceFor(8));
    expect(myCadence({ ...o, cadence: null, power: { value: 0, at: 9500 } })).toBe(0);
  });
  it('is believable where only the speed is known', () => {
    expect(cadenceFor(0)).toBe(0);
    expect(cadenceFor(NaN)).toBe(0);
    expect(cadenceFor(12, -0.06)).toBe(0);
    for (let v = 1; v < 20; v += 0.5) for (const g of [-0.02, 0, 0.05, 0.15]) {
      expect(cadenceFor(v, g, 6)).toBeGreaterThanOrEqual(45);
      expect(cadenceFor(v, g, 6)).toBeLessThanOrEqual(100);
    }
    expect(cadenceFor(8)).toBeGreaterThan(cadenceFor(3));
    expect(cadenceFor(4, 0.08)).toBeLessThan(cadenceFor(4));
  });
});

describe('each rider', () => {
  it('has the same colours and the same place in the stroke every time, and not everybody the same', () => {
    const ids = Array.from({ length: 30 }, (_, k) => `rider-${k}`);
    for (const id of ids) {
      expect(riderHabits(id)).toEqual(riderHabits(id));
      expect(riderColor(id)).toBe(riderColor(id));
      expect(Math.abs(riderHabits(id).vary)).toBeLessThanOrEqual(6);
    }
    const phases = ids.map((id) => riderHabits(id).phase);
    expect(new Set(phases.map((p) => Math.floor((p / TURN) * 8))).size).toBeGreaterThan(5);
    const s = createRiderShape(1);
    expect([...dressed(s, '#3b82f6').getAttribute('color').array]).toEqual([...dressed(createRiderShape(1), '#3b82f6').getAttribute('color').array]);
  });
  it('wears their own colour on the jersey and the helmet, at every level of detail', () => {
    for (const detail of [0, 1, 2] as const) {
      const s = createRiderShape(detail), want = new THREE.Color(OTHER_COLORS[0]);
      const g = dressed(s, OTHER_COLORS[0]!), c = g.getAttribute('color'), b = g.getAttribute('skinIndex');
      for (const bone of [BONE.chest, BONE.head, BONE.upperL, BONE.upperR]) {
        let found = false;
        for (let i = 0; i < c.count && !found; i++) found = b.getX(i) === bone && Math.abs(c.getX(i) - want.r) + Math.abs(c.getY(i) - want.g) + Math.abs(c.getZ(i) - want.b) < 1e-3;
        expect(found, `detail ${detail} bone ${bone}`).toBe(true);
      }
    }
  });
});

describe('cost', () => {
  it('stays within the budget: 3000 triangles for me, 1200 for the others, 150 far away', () => {
    const n = ([0, 1, 2] as const).map((d) => createRiderShape(d).shape.index!.count / 3);
    expect(n[0]).toBeLessThanOrEqual(3000);
    expect(n[1]).toBeLessThanOrEqual(1200);
    expect(n[2]).toBeLessThanOrEqual(150);
    expect(n[0]).toBeGreaterThan(n[1]!);
  });
  it('is one mesh each, with one material and the shapes shared', () => {
    const kit = createRiderKit(), a = kit.make('#3b82f6', 1.5), b = kit.make('#3b82f6', 1.5);
    let meshes = 0;
    a.group.traverse((o) => void (o instanceof THREE.Mesh && meshes++));
    expect(meshes).toBe(1);
    expect(a.mesh.material).toBe(b.mesh.material);
    expect(a.mesh.geometry).toBe(b.mesh.geometry);
    expect(a.mesh.castShadow).toBe(true);
    kit.dispose();
  });
  it('goes down with distance, and for everybody on Low', () => {
    const kit = createRiderKit(), me = kit.make(SELF_COLOR, 1.5, true), other = kit.make('#3b82f6', 1.5), eye = new THREE.Vector3();
    other.group.position.set(0, 0, -200);
    kit.update(eye, 'high');
    expect([me.detail, other.detail]).toEqual([0, 2]);
    other.group.position.set(0, 0, -10);
    kit.update(eye, 'high');
    expect(other.detail).toBe(1);
    kit.update(eye, 'low');
    expect([me.detail, other.detail]).toEqual([1, 1]);
    // At the limit it keeps what it has.
    for (const d of [1, 2] as const) expect(detailFor('high', false, NEAR_M.high, d)).toBe(d);
    kit.dispose();
  });
  it('has sound shapes: finite, with normals of length 1 and weights that add up', () => {
    for (const d of [0, 1, 2] as const) {
      const g = createRiderShape(d).shape, n = g.getAttribute('normal'), w = g.getAttribute('skinWeight');
      for (const v of g.getAttribute('position').array) expect(Number.isFinite(v)).toBe(true);
      for (let i = 0; i < n.count; i++) {
        expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 4);
        expect(w.getX(i) + w.getY(i)).toBeCloseTo(1, 5);
      }
    }
  });
});

describe('on the road', () => {
  it('leans into bends, a little, to the side the road turns', () => {
    expect(leanFor(0, 10)).toBe(0);
    expect(leanFor(0.02, 8)).toBeGreaterThan(0.02);
    expect(leanFor(-0.02, 8)).toBeLessThan(-0.02);
    expect(leanFor(1, 20)).toBe(MAX_LEAN);
    // Turning left is heading from east to north.
    const cl = centerlineOf(densify([[0, 0, 0], [60, 0, 0], [90, -12, 0], [102, -42, 0], [102, -100, 0]], 5));
    const mid = cl.totalDistance / 2 - 5;
    expect(footing(cl, mid, 0, 1, 1.5).turn).toBeGreaterThan(0);
    expect(footing(cl, mid, 0, -1, 1.5).turn).toBeLessThan(0);
  });
  it('keeps both tyres on the road and everything else above it, uphill, over a crest, in a bend and leaning', () => {
    const cl = centerlineOf(densify([[0, 0, 0], [120, 0, 12], [200, -30, 12], [230, -110, 4], [230, -220, 0]], 6));
    const kit = createRiderKit(), c = kit.make(SELF_COLOR, 1.5, true), drive = new RiderDrive(c);
    c.group.rotation.order = 'YXZ';
    for (let d = 5; d < cl.totalDistance - 5; d += 7) for (const dir of [1, -1] as const) {
      const f = footing(cl, d, 1.5, dir, 1.5), p = roadOffset(cl, d, 1.5);
      c.group.position.set(p.x, f.y, p.z);
      c.group.rotation.set(f.pitch, headingY(roadAt(cl, d)) + (dir < 0 ? Math.PI : 0), 0);
      for (let k = 0; k < 12; k++) drive.step({ dt: 0.1, metres: 0.9, speed: 9, rpm: 80, grade: f.grade, turn: f.turn });
      const over = (q: THREE.Vector3) => {
        // The height of the road at the point of it nearest to q.
        const t = roadAt(cl, d), along = (q.x - t.x) * t.tx + (q.z - t.z) * t.tz;
        return q.y - roadOffset(cl, d + along, 1.5).y;
      };
      for (const wheel of [BONE.wheelR, BONE.wheelF]) expect(Math.abs(Math.min(...corners(c, [wheel]).map(over))), `d=${d}`).toBeLessThan(0.03);
      expect(Math.min(...corners(c, [BONE.footL, BONE.footR, BONE.crank]).map(over)), `d=${d}`).toBeGreaterThan(0.02);
    }
    kit.dispose();
  });
  it('stands up above 8 %, not before, and not while coasting', () => {
    const kit = createRiderKit(), drive = new RiderDrive(kit.make(SELF_COLOR, 1.5, true)), s = { dt: 0.1, metres: 0.3, speed: 3, rpm: 65, grade: 0.07, turn: 0 };
    drive.step(s);
    expect(drive.standing).toBe(false);
    drive.step({ ...s, grade: 0.09 });
    expect(drive.standing).toBe(true);
    drive.step(s);
    expect(drive.standing).toBe(true);
    drive.step({ ...s, grade: 0.09, rpm: 0 });
    expect(drive.standing).toBe(false);
    kit.dispose();
  });
  it('is what the background cyclists are made of, where the old ones were but clear of the kerb', () => {
    const cl = centerlineOf(densify([[0, 0, 0], [2000, 0, 0]], 20)), kit = createRiderKit();
    const run = (bike?: typeof kit.make) => {
      const scene = new THREE.Scene(), t = createTraffic(scene, cl, 7, 500, bike ? { bike: (hex, scale) => bike(hex, scale) } : {});
      for (let k = 0; k < 50; k++) t.update(0.1, 500 + k);
      return { scene, at: scene.children.map((o) => [o.position.x, o.position.z]) };
    };
    const was = run(), now = run(kit.make);
    was.at.forEach(([x, z], i) => {
      expect(now.at[i]![0]).toBe(x);
      expect(now.at[i]![1]).toBeCloseTo(Math.sign(z!) * Math.min(2.7, Math.abs(z!)));
    });
    // The widest thing near the ground, a pedal, stays on a road 3 m to the kerb, leaning as far as they go.
    const c = kit.make('#3b82f6', 1.5);
    c.bank!(MAX_LEAN, 0);
    for (let k = 0; k < 24; k++) {
      c.pedal(0, (k / 24) * TURN);
      for (const p of corners(c)) if (p.y < 0.16) expect(Math.abs(p.x)).toBeLessThan(0.3);
    }
    const skinned = (s: THREE.Scene) => {
      let n = 0;
      s.traverse((o) => void (o instanceof THREE.SkinnedMesh && n++));
      return n;
    };
    expect(skinned(now.scene)).toBe(6);
    expect(skinned(was.scene)).toBe(0);
    kit.dispose();
  });
});
