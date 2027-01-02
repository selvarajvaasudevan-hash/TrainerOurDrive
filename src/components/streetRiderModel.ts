import * as THREE from 'three';
import type { Cyclist } from './streetRiders';
import { type Centerline, headingY, roadAt, roadOffset } from './streetGeo';
import { Cranks, type Detail, type Vec, bend, detailFor, leanFor, wheelTurnFor } from './streetRiderMotion';
import { BIKE, BODY, BONE, BONE_COUNT, type RiderShape, createRiderShape, dressed } from './streetRiderShapes';

/**
 * The street view's cyclists: one mesh and one draw call each, all with the same material and the same
 * three shapes. What moves is a set of matrices per rider, worked out here from the pedals up.
 */

const D2R = Math.PI / 180;
/** How far the body tips forward: on the hoods, and as far down as it goes, degrees over the horizontal. */
const LEAN_HOODS = 50, LEAN_LOW = 34;
/** The back is rounder than a board: the hips stand steeper and the chest lies flatter than that. */
const HIPS_UP = 9, CHEST_DOWN = 9;

/** A skeleton whose matrices are written straight in the rider's own axes, with no tree of bone objects behind it. */
class Pose extends THREE.Skeleton {
  constructor() {
    const still = new THREE.Bone();
    super(Array.from({ length: BONE_COUNT }, () => still), Array.from({ length: BONE_COUNT }, () => new THREE.Matrix4()));
  }
  override update(): void {
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
  write(bone: number, m: THREE.Matrix4): void {
    m.toArray(this.boneMatrices as Float32Array, bone * 16);
  }
}

const about = (out: THREE.Matrix4, axis: THREE.Vector3, angle: number, at: Vec): THREE.Matrix4 => {
  out.makeRotationAxis(axis, angle);
  const e = out.elements, [x, y, z] = at;
  out.setPosition(x - (e[0]! * x + e[4]! * y + e[8]! * z), y - (e[1]! * x + e[5]! * y + e[9]! * z), z - (e[2]! * x + e[6]! * y + e[10]! * z));
  return out;
};
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1), STEER = new THREE.Vector3(...BIKE.steerAxis).normalize();
const WHOLE = new THREE.Sphere(new THREE.Vector3(0, 0.85, 0), 1.2);

/** Where the joints are, for the tests. */
export interface Joints {
  hip: [Vec, Vec];
  knee: [Vec, Vec];
  ankle: [Vec, Vec];
  pedal: [Vec, Vec];
  shoulder: [Vec, Vec];
  elbow: [Vec, Vec];
  wrist: [Vec, Vec];
}
const pair = (): [Vec, Vec] => [[0, 0, 0], [0, 0, 0]];

export interface RoadCyclist extends Cyclist {
  readonly mesh: THREE.SkinnedMesh;
  readonly joints: Joints;
  readonly detail: Detail;
}

export interface RiderKit {
  /** A rider in this colour. `me` is drawn in the most detail. */
  make(hex: string, scale: number, me?: boolean): RoadCyclist;
  /** Once a frame: how much detail each rider needs, seen from here. */
  update(camera: THREE.Vector3, quality: Parameters<typeof detailFor>[0]): void;
  dispose(): void;
}

export function createRiderKit(): RiderKit {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const shapes: (RiderShape | undefined)[] = [];
  const clothes = new Map<string, THREE.BufferGeometry>();
  const geometry = (hex: string, detail: Detail): THREE.BufferGeometry => {
    const key = `${detail}${hex}`;
    let g = clothes.get(key);
    if (!g) clothes.set(key, (g = dressed((shapes[detail] ??= createRiderShape(detail)), hex)));
    return g;
  };
  const riders = new Set<{ group: THREE.Group; me: boolean; detail: Detail; show(d: Detail): void }>();
  const at = new THREE.Vector3();

  return {
    make(hex, scale, me = false) {
      const group = new THREE.Group(), pose = new Pose();
      let detail: Detail = me ? 0 : 1;
      const mesh = new THREE.SkinnedMesh(geometry(hex, detail), material);
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(pose, new THREE.Matrix4());
      mesh.boundingSphere = WHOLE;
      mesh.castShadow = true;
      mesh.scale.setScalar(scale);
      group.add(mesh);

      const joints: Joints = { hip: pair(), knee: pair(), ankle: pair(), pedal: pair(), shoulder: pair(), elbow: pair(), wrist: pair() };
      const how = { stand: 0, tuck: 0, steer: 0 };
      const bikeM = new THREE.Matrix4(), steerM = new THREE.Matrix4(), hipsM = new THREE.Matrix4(), chestM = new THREE.Matrix4(), m = new THREE.Matrix4(), r = new THREE.Matrix4();
      const v = new THREE.Vector3(), ax = new THREE.Vector3(), ay = new THREE.Vector3(), az = new THREE.Vector3();
      const put = (out: Vec, by: THREE.Matrix4, x: number, y: number, z: number): Vec => {
        v.set(x, y, z).applyMatrix4(by);
        out[0] = v.x;
        out[1] = v.y;
        out[2] = v.z;
        return out;
      };
      /** A bone from `a` to `b` whose shape hangs down from its joint at height -`above`; `side` keeps it from twisting. */
      const hang = (bone: number, a: Vec, b: Vec, above: number, side: THREE.Vector3): void => {
        ay.set(a[0] - b[0], a[1] - b[1], a[2] - b[2]).normalize();
        az.crossVectors(side, ay).normalize();
        ax.crossVectors(ay, az);
        m.makeBasis(ax, ay, az).setPosition(a[0] + ay.x * above, a[1] + ay.y * above, a[2] + ay.z * above);
        pose.write(bone, m);
      };

      const pedal = (wheel: number, crank = 0, effort = 0): void => {
        const { stand, tuck, steer } = how, s = Math.sin(crank), push = Math.min(1, effort);
        // Out of the saddle the bike goes from side to side under the rider; in it, only just.
        about(bikeM, Z, s * (0.085 * stand + 0.007 * push), [0, 0, 0]);
        about(r, STEER, steer - s * (0.03 * stand + 0.006 * push), BIKE.steerAt);
        steerM.multiplyMatrices(bikeM, r);
        pose.write(BONE.bike, bikeM);
        pose.write(BONE.steer, steerM);
        // Forwards is -z, so things roll the other way round x.
        pose.write(BONE.wheelR, m.multiplyMatrices(bikeM, about(r, X, -wheel, BIKE.rear)));
        pose.write(BONE.wheelF, m.multiplyMatrices(steerM, about(r, X, -wheel, BIKE.front)));
        pose.write(BONE.crank, m.multiplyMatrices(bikeM, about(r, X, -crank, BIKE.bb)));

        // The body: twice a turn it bobs a little with the push of each leg.
        const bob = Math.cos(crank * 2) * (0.003 * push + 0.012 * stand), sway = -s * (0.006 * push + 0.02 * stand);
        const lean = LEAN_HOODS + (LEAN_LOW - LEAN_HOODS) * tuck + 6 * stand;
        hipsM.makeRotationX((lean + HIPS_UP - 90) * D2R).setPosition(BODY.hips[0] + sway, BODY.hips[1] + 0.05 * stand + bob, BODY.hips[2] - 0.15 * stand);
        pose.write(BONE.hips, hipsM);
        chestM.multiplyMatrices(hipsM, about(r, X, -(HIPS_UP + CHEST_DOWN) * D2R, [0, BODY.waist, 0]));
        pose.write(BONE.chest, chestM);
        // The head looks down the road whatever the body does.
        put(joints.wrist[0], chestM, 0, BODY.neck, 0);
        const neck = joints.wrist[0];
        m.makeRotationX(-0.1 - 0.1 * tuck).setPosition(neck[0], neck[1] + 0.135, neck[2] - 0.085);
        pose.write(BONE.head, m);

        for (const i of [0, 1] as const) {
          const side = i ? 1 : -1, turn = crank + (i ? Math.PI : 0);
          // The foot goes with the pedal; the heel comes up at the back of the stroke and drops over the front.
          const heel = 0.2 - 0.17 * Math.cos(turn - Math.PI / 4);
          const p = put(joints.pedal[i], bikeM, side * BIKE.pedalX, BIKE.bb[1] + Math.cos(turn) * BIKE.crank, BIKE.bb[2] - Math.sin(turn) * BIKE.crank);
          m.makeRotationX(-heel).setPosition(p[0], p[1], p[2]);
          pose.write(i ? BONE.footR : BONE.footL, m);
          const ankle = put(joints.ankle[i], m, ...BODY.ankle), hip = put(joints.hip[i], hipsM, side * BODY.hipX, 0, 0);
          const knee = bend(hip, ankle, BODY.thigh, BODY.shin, [side * 0.1, 0.25, -1], joints.knee[i]);
          hang(i ? BONE.thighR : BONE.thighL, hip, knee, 0, X);
          hang(i ? BONE.shinR : BONE.shinL, knee, ankle, BODY.thigh, X);

          const sh = put(joints.shoulder[i], chestM, side * BODY.shoulder[0], BODY.shoulder[1], BODY.shoulder[2]);
          const wrist = put(joints.wrist[i], steerM, side * BODY.wrist[0], BODY.wrist[1], BODY.wrist[2]);
          const elbow = bend(sh, wrist, BODY.upperArm, BODY.lowerArm, [side * 0.8, -0.75, 0.25], joints.elbow[i]);
          hang(i ? BONE.upperR : BONE.upperL, sh, elbow, 0, X);
          hang(i ? BONE.lowerR : BONE.lowerL, elbow, wrist, BODY.upperArm, X);
        }
      };
      pedal(0);

      const entry = {
        group, me,
        get detail() {
          return detail;
        },
        show(d: Detail) {
          if (d === detail) return;
          detail = d;
          mesh.geometry = geometry(hex, d);
        },
      };
      riders.add(entry);
      return {
        group, mesh, joints, pedal,
        get detail() {
          return detail;
        },
        setPose(stand, tuck) {
          how.stand = Math.min(1, Math.max(0, stand));
          how.tuck = Math.min(1, Math.max(0, tuck));
        },
        bank(lean, steer) {
          // Round the line where the tyres touch the road. The group itself stays level across, with the soft shadow under it.
          mesh.rotation.z = lean;
          how.steer = steer;
        },
        dispose() {
          riders.delete(entry);
          pose.dispose();
        },
      };
    },
    update(camera, quality) {
      for (const r of riders) r.show(detailFor(quality, r.me, at.copy(r.group.position).distanceTo(camera), r.detail));
    },
    dispose() {
      clothes.forEach((g) => g.dispose());
      shapes.forEach((s) => s?.shape.dispose());
      material.dispose();
    },
  };
}

// ---- on the road ----

/** From the middle of the bike to either axle, m before the model's scale. */
const HALF_BASE = BIKE.rear[2];
const TURN_SPAN_M = 6;
/** Steeper than this a rider gets out of the saddle, and sits down again below the second. */
const STAND_GRADE = 0.08, SIT_GRADE = 0.065;

export interface RideStep {
  dt: number;
  /** How far the rider went since the last step, m, and how fast they are going, m/s. */
  metres: number;
  speed: number;
  /** The cadence to pedal at, rpm. */
  rpm: number;
  /** The slope in the direction of travel, and how much the road turns left per m, rad. */
  grade: number;
  turn: number;
  /** How hard the rider is working, 0 to 1, and how low over the bars. */
  effort?: number;
  tuck?: number;
}

/** Keeps one cyclist moving: wheels by distance, cranks by cadence, and the body by what the road does. */
export class RiderDrive {
  readonly cranks: Cranks;
  private wheel = 0;
  private lean = 0;
  private stand = 0;
  private tuck = 0;
  standing = false;
  constructor(private readonly cyclist: Cyclist, phase = 0) {
    this.cranks = new Cranks(phase);
    cyclist.pedal(0, phase);
  }
  step(s: RideStep): void {
    const ease = (from: number, to: number, seconds: number) => from + (to - from) * (1 - Math.exp(-s.dt / seconds));
    this.wheel = (this.wheel + wheelTurnFor(Math.max(0, s.metres))) % (Math.PI * 2);
    this.standing = s.rpm > 0 && s.grade > (this.standing ? SIT_GRADE : STAND_GRADE);
    this.stand = ease(this.stand, this.standing ? 1 : 0, 0.35);
    this.tuck = ease(this.tuck, s.tuck ?? 0, 0.5);
    this.lean = ease(this.lean, leanFor(s.turn, s.speed), 0.35);
    this.cyclist.setPose(this.stand, this.tuck);
    this.cyclist.bank?.(this.lean, Math.max(-0.2, Math.min(0.2, s.turn * 1.5)));
    this.cyclist.pedal(this.wheel, this.cranks.turn(s.rpm, s.dt), this.cranks.rpm > 0 ? s.effort ?? 0.5 : 0);
  }
}

/** The road under a rider at `d`: how high the bike stands and how it tips, with a wheel on the road at each end; the slope; and the bend. */
export function footing(cl: Centerline, d: number, lateral: number, dir: 1 | -1, scale: number): { y: number; pitch: number; grade: number; turn: number } {
  const at = (x: number) => Math.min(cl.totalDistance, Math.max(0, x)), half = HALF_BASE * scale;
  const fore = roadOffset(cl, at(d + half), lateral).y, aft = roadOffset(cl, at(d - half), lateral).y;
  const a = at(d - TURN_SPAN_M), b = at(d + TURN_SPAN_M), p = roadAt(cl, a), q = roadAt(cl, b), long = Math.max(1, b - a);
  const turned = headingY(q) - headingY(p), near = at(d - 15), ahead = at(d + 15);
  return {
    y: (fore + aft) / 2,
    pitch: Math.atan2((fore - aft) * dir, half * 2),
    grade: ((roadAt(cl, ahead).y - roadAt(cl, near).y) / Math.max(1, ahead - near)) * dir,
    turn: (Math.atan2(Math.sin(turned), Math.cos(turned)) / long) * dir,
  };
}
