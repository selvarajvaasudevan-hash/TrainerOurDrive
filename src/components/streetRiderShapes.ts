import * as THREE from 'three';
import type { Detail, Vec } from './streetRiderMotion';

/**
 * The shapes of the street view's cyclists and their bikes, made from tubes and lofts: no models, no
 * pictures, no marks or names. Each is one mesh whose parts hang on "bones"; streetRiderModel.ts moves those.
 *
 * Sizes are m, for a wheel 2.1 m round. Axes: x right, y up, z backwards. Parts of the bike are drawn where
 * they are on the bike; limbs hang straight down from the joint at their top; the body stands on the hips.
 */

export const BONE = {
  bike: 0, steer: 1, wheelR: 2, wheelF: 3, crank: 4, footL: 5, footR: 6, thighL: 7, thighR: 8, shinL: 9, shinR: 10,
  hips: 11, chest: 12, head: 13, upperL: 14, upperR: 15, lowerL: 16, lowerR: 17,
} as const;
export const BONE_COUNT = 18;

export const WHEEL_R = 2.1 / (Math.PI * 2);
export const BIKE = {
  rear: [0, WHEEL_R, 0.495] as Vec,
  front: [0, WHEEL_R, -0.495] as Vec,
  /** The axle of the cranks. */
  bb: [0, 0.264, 0.09] as Vec,
  crank: 0.1725,
  /** How far from the middle the feet are. */
  pedalX: 0.118,
  /** The axis the fork turns on: a point of it, and which way it goes. */
  steerAt: [0, 0.809, -0.303] as Vec,
  steerAxis: [0, 0.956, 0.292] as Vec,
};
export const BODY = {
  /** The middle between the hip joints, in the saddle. */
  hips: [0, 1.0, 0.265] as Vec,
  hipX: 0.09, thigh: 0.43, shin: 0.43,
  /** From the pedal's axle to the ankle, with the sole level. */
  ankle: [0, 0.105, 0.125] as Vec,
  /** On the upright body: where the back bends, the shoulders, and the foot of the neck. */
  waist: 0.2, shoulder: [0.168, 0.43, 0] as Vec, neck: 0.5,
  upperArm: 0.32, lowerArm: 0.3,
  /** Where the hand ends, on the hoods. */
  wrist: [0.2, 0.918, -0.408] as Vec,
};

export interface Tint {
  c: readonly [number, number, number];
  /** Takes the rider's own colour; `c` is then only how light it is. */
  own: boolean;
}
export const paint = (hex: string): Tint => {
  const c = new THREE.Color(hex);
  return { c: [c.r, c.g, c.b], own: false };
};
export const own = (light: number): Tint => ({ c: [light, light, light], own: true });

const FRAME = paint('#c3c9d2'), DARK = paint('#22262e'), TYRE = paint('#15171c'), RIM = paint('#4a505b'), METAL = paint('#a9adb5');
const SKIN = paint('#c98a5e'), SHORTS = paint('#232733'), HEM = paint('#171a22'), SHOE = paint('#f2f2f2'), SOLE = paint('#3a3e47'), SOCK = paint('#dfe2e6'), VENT = paint('#1b1e25');
const JERSEY = own(1), TRIM = own(0.62), SEAM = own(0.5), POCKET = own(0.76);

/** One bone, or two with the share of the second. */
type Hold = number | readonly [number, number, number];

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** A ring of a loft: its middle, and its half-widths along two directions. */
interface Ring {
  at: Vec;
  u: Vec;
  v: Vec;
  hold: Hold;
  /** Flattens the side towards -v to this share. */
  low?: number;
}

export class Mould {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly own: number[] = [];
  private readonly bone: number[] = [];
  private readonly weight: number[] = [];
  private readonly index: number[] = [];
  private readonly seen = new Map<string, number>();

  private corner(p: Vec, n: Vec, t: Tint, hold: Hold): number {
    const key = [...p, ...n, ...t.c, t.own, hold].map((x) => (typeof x === 'number' ? Math.round(x * 1e5) : x)).join();
    const was = this.seen.get(key);
    if (was !== undefined) return was;
    const i = this.pos.length / 3;
    this.seen.set(key, i);
    this.pos.push(...p);
    this.nor.push(...n);
    this.col.push(...t.c);
    this.own.push(t.own ? 1 : 0);
    const [a, b, w] = typeof hold === 'number' ? [hold, hold, 0] : hold;
    this.bone.push(a, b, 0, 0);
    this.weight.push(1 - w, w, 0, 0);
    return i;
  }

  /** A skin over `rings` of `sides` corners each (2: a flat strip with two faces); `tint` by band and side. `loop` joins the last ring to the first. */
  loft(rings: readonly Ring[], sides: number, tint: Tint | ((band: number, side: number) => Tint), loop = false, turn = 0): void {
    const n = rings.length, row = (k: number) => (loop ? ((k % n) + n) % n : Math.max(0, Math.min(n - 1, k)));
    const points = rings.map((r) => Array.from({ length: sides }, (_, j): Vec => {
      const a = ((j + turn) / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a) * (Math.sin(a) < 0 ? r.low ?? 1 : 1);
      return [r.at[0] + r.u[0] * c + r.v[0] * s, r.at[1] + r.u[1] * c + r.v[1] * s, r.at[2] + r.u[2] * c + r.v[2] * s];
    }));
    const point = (k: number, j: number): Vec => points[row(k)]![((j % sides) + sides) % sides]!;
    const normal = (k: number, j: number, face: number): Vec => {
      if (sides === 2) {
        const f = unit(cross(sub(point(k, 1), point(k, 0)), sub(point(k + 1, 0), point(k - 1, 0))));
        return face ? [-f[0], -f[1], -f[2]] : f;
      }
      const mid = rings[row(k)]!.at, out = sub(point(k, j), mid);
      // The tip of a closed end looks away from the rest.
      if (Math.hypot(...out) < 1e-6) return unit(sub(mid, rings[k === 0 ? n - 1 : 0]!.at));
      const m = cross(sub(point(k, j + 1), point(k, j - 1)), sub(point(k + 1, j), point(k - 1, j)));
      return unit(dot(m, out) < 0 ? [-m[0], -m[1], -m[2]] : m);
    };
    for (let k = 0; k < (loop ? n : n - 1); k++) for (let j = 0; j < sides; j++) {
      const t = typeof tint === 'function' ? tint(k, j) : tint;
      const q = ([[k, j], [k, j + 1], [k + 1, j + 1], [k + 1, j]] as const).map(([a, b]) => ({ p: point(a, b), n: normal(a, b, j), h: rings[row(a)]!.hold }));
      for (const [a, b, c] of [[0, 1, 2], [0, 2, 3]] as const) {
        const A = q[a]!, B = q[b]!, C = q[c]!, face = cross(sub(B.p, A.p), sub(C.p, A.p));
        if (Math.hypot(...face) < 1e-9) continue;
        const out = dot(face, [A.n[0] + B.n[0] + C.n[0], A.n[1] + B.n[1] + C.n[1], A.n[2] + B.n[2] + C.n[2]]) >= 0;
        for (const x of out ? [A, B, C] : [A, C, B]) this.index.push(this.corner(x.p, x.n, t, x.h));
      }
    }
  }

  /** A round tube along `path` (x, y, z, radius). */
  tube(path: readonly (readonly [number, number, number, number])[], sides: number, tint: Tint | ((band: number, side: number) => Tint), hold: Hold, turn = 0): void {
    const at = (k: number): Vec => path[k]!.slice(0, 3) as Vec;
    let ref: Vec = [1, 0, 0];
    this.loft(path.map((p, k) => {
      const d = unit(sub(at(Math.min(path.length - 1, k + 1)), at(Math.max(0, k - 1))));
      if (Math.abs(dot(d, ref)) > 0.9) ref = [0, 0, 1];
      const v = unit(cross(d, ref)), u = cross(v, d);
      return { at: at(k), u: u.map((x) => x * p[3]) as Vec, v: v.map((x) => x * p[3]) as Vec, hold };
    }), sides, tint, false, turn);
  }

  /** Rings on a line along y, x half-width and z half-depth each: [y, width, depth, z, hold]. */
  stack(rows: readonly (readonly [number, number, number, number, Hold])[], sides: number, tint: Tint | ((band: number, side: number) => Tint), turn = 0): void {
    this.loft(rows.map(([y, w, d, z, hold]) => ({ at: [0, y, z], u: [w, 0, 0], v: [0, 0, d], hold })), sides, tint, false, turn);
  }

  /** Rings on a line along z, x half-width and y half-height each: [z, width, height, y]. */
  along(x: number, rows: readonly (readonly [number, number, number, number])[], sides: number, tint: Tint | ((band: number, side: number) => Tint), hold: Hold, low = 1, turn = 0): void {
    this.loft(rows.map(([z, w, h, y]) => ({ at: [x, y, z], u: [w, 0, 0], v: [0, h, 0], hold, low })), sides, tint, false, turn);
  }

  /** A flat disc across x, closed on both sides. */
  disc(c: Vec, r: number, half: number, sides: number, tint: Tint, hold: Hold): void {
    this.loft([[-half, 0], [-half, r], [half, r], [half, 0]].map(([x, q]) => ({ at: [c[0] + x!, c[1], c[2]], u: [0, 0, q!], v: [0, q!, 0], hold })), sides, tint);
  }

  /** A wheel's tyre or rim: a ring round `c`, across x. */
  hoop(c: Vec, r: number, wide: number, deep: number, seg: number, sides: number, tint: Tint, hold: Hold, turn = 0): void {
    this.loft(Array.from({ length: seg }, (_, k) => {
      const a = (k / seg) * Math.PI * 2, y = Math.cos(a), z = Math.sin(a);
      return { at: [c[0], c[1] + y * r, c[2] + z * r] as Vec, u: [wide, 0, 0] as Vec, v: [0, y * deep, z * deep] as Vec, hold };
    }), sides, tint, true, turn);
  }

  /** Everything but the colours, which `dressed` adds. */
  geometry(): { shape: THREE.BufferGeometry; colors: Float32Array; own: Uint8Array } {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.bone, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weight, 4));
    g.setIndex(this.index);
    return { shape: g, colors: Float32Array.from(this.col), own: Uint8Array.from(this.own) };
  }
}

const B = BONE;

function bike(m: Mould, fine: boolean): void {
  const sides = fine ? 6 : 3, { bb, rear, front } = BIKE;
  const headTop: Vec = [0, 0.809, -0.303], headLow: Vec = [0, 0.675, -0.344], cluster: Vec = [0, 0.79, 0.246], clamp: Vec = [0, 0.85, -0.392];
  const tube = (a: Vec, b: Vec, r0: number, r1: number, hold: Hold = B.bike, t = FRAME) => m.tube([[...a, r0], [...b, r1]], sides, t, hold);
  // The diamond: thick where the tubes meet at the head and the cranks, thin towards the back.
  tube([0, 0.795, -0.307], cluster, 0.021, 0.016);
  tube([0, 0.69, -0.339], bb, 0.026, 0.03);
  tube(bb, [0, 0.83, 0.258], 0.024, 0.017);
  for (const s of [-1, 1]) {
    tube([s * 0.03, bb[1], bb[2] + 0.02], [s * 0.062, rear[1], rear[2]], 0.014, 0.009);
    tube([s * 0.012, cluster[1] - 0.02, cluster[2]], [s * 0.06, rear[1], rear[2]], 0.011, 0.008);
    tube([s * 0.03, headLow[1] - 0.01, headLow[2]], [s * 0.05, front[1], front[2]], 0.018, 0.009, B.steer);
  }
  tube(headLow, headTop, 0.027, 0.024);
  tube([0, 0.82, 0.255], [0, 0.93, 0.288], 0.0135, 0.0135, B.bike, DARK);
  // Saddle: broad behind, a long nose.
  m.along(0, fine
    ? [[0.415, 0, 0, 0.955], [0.405, 0.062, 0.018, 0.955], [0.34, 0.07, 0.024, 0.95], [0.26, 0.036, 0.02, 0.945], [0.17, 0.019, 0.016, 0.944], [0.15, 0, 0, 0.944]]
    : [[0.415, 0.055, 0.018, 0.955], [0.34, 0.068, 0.022, 0.95], [0.16, 0.014, 0.012, 0.944]], fine ? 6 : 4, DARK, B.bike);

  // Stem, and a bar with drops and hoods.
  tube(headTop, [0, 0.852, -0.29], 0.019, 0.018, B.steer, DARK);
  tube([0, 0.845, -0.292], clamp, 0.016, 0.017, B.steer, DARK);
  const bar = fine ? 5 : 3;
  m.tube([[-0.17, 0.853, -0.392, 0.013], [0.17, 0.853, -0.392, 0.013]], bar, DARK, B.steer);
  for (const s of [-1, 1]) {
    const drop: [number, number, number][] = fine
      ? [[0.165, 0.853, -0.392], [0.2, 0.853, -0.41], [0.205, 0.85, -0.45], [0.207, 0.81, -0.482], [0.21, 0.765, -0.47], [0.212, 0.735, -0.43], [0.214, 0.73, -0.36]]
      : [[0.165, 0.853, -0.392], [0.205, 0.852, -0.45], [0.209, 0.77, -0.472], [0.214, 0.73, -0.37]];
    m.tube(drop.map(([x, y, z]) => [s * x, y, z, 0.0145]), bar, DARK, B.steer);
    m.along(s * 0.205, fine
      ? [[-0.425, 0.013, 0.014, 0.862], [-0.475, 0.016, 0.019, 0.87], [-0.515, 0.014, 0.027, 0.888], [-0.53, 0, 0, 0.9]]
      : [[-0.43, 0.014, 0.015, 0.862], [-0.525, 0.013, 0.024, 0.888]], bar, DARK, B.steer);
    // The brake lever, hanging in front of the drop.
    if (fine) m.tube([[s * 0.205, 0.885, -0.518, 0.008], [s * 0.212, 0.775, -0.517, 0.005]], 3, METAL, B.steer);
  }

  // Wheels. Five pairs of spokes: they only seem to stand still or go back above 45 km/h.
  for (const [at, hold] of [[rear, B.wheelR], [front, B.wheelF]] as const) {
    const tyre = 0.018, seg = fine ? 28 : 16;
    m.hoop(at, WHEEL_R - tyre, tyre, tyre, seg, fine ? 5 : 4, TYRE, hold, fine ? 0.25 : 0);
    m.hoop(at, WHEEL_R - 0.05, 0.011, 0.02, seg, fine ? 3 : 2, RIM, hold, fine ? 0 : 0.5);
    for (let i = 0; i < (fine ? 10 : 5); i++) {
      const a = (Math.floor(i / (fine ? 2 : 1)) / 5) * Math.PI * 2 + (fine ? (i % 2 ? 0.1 : -0.1) : 0), y = Math.cos(a), z = Math.sin(a), lean = fine ? (i % 2 ? 0.02 : -0.02) : 0;
      m.tube([[lean, at[1] + y * 0.02, at[2] + z * 0.02, fine ? 0.0035 : 0.005], [0, at[1] + y * (WHEEL_R - 0.065), at[2] + z * (WHEEL_R - 0.065), fine ? 0.0035 : 0.005]], fine ? 3 : 2, METAL, hold, fine ? 0 : 0.5);
    }
    if (fine) m.tube([[-0.055, at[1], at[2], 0.014], [-0.025, at[1], at[2], 0.02], [0.025, at[1], at[2], 0.02], [0.055, at[1], at[2], 0.014]], 6, DARK, hold);
  }

  // Chainring, cranks, a sprocket behind, and the two runs of the chain between them.
  const ring = 0.088, cog = 0.038, x = 0.046;
  m.disc([x, bb[1], bb[2]], ring, 0.004, fine ? 14 : 6, fine ? RIM : DARK, B.crank);
  if (fine) {
    m.disc([x, rear[1], rear[2]], cog, 0.008, 8, METAL, B.wheelR);
    for (const s of [1, -1]) m.tube([[x, bb[1] + s * ring, bb[2], 0.006], [x, rear[1] + s * cog, rear[2], 0.006]], 3, TYRE, B.bike);
  }
  for (const [s, up] of [[-1, 1], [1, -1]] as const) {
    m.tube([[s * 0.064, bb[1] - up * 0.012, bb[2], 0.014], [s * 0.074, bb[1] + up * BIKE.crank, bb[2], 0.01]], fine ? 4 : 3, fine ? METAL : DARK, B.crank);
  }
}

function rider(m: Mould, fine: boolean): void {
  // Body: shorts, then a jersey with three pockets across the lower back and a collar.
  const h = B.hips, c = B.chest, mid: Hold = [h, c, 0.5];
  const body: [number, number, number, number, Hold][] = fine
    ? [[-0.085, 0, 0, 0.01, h], [-0.07, 0.1, 0.07, 0.015, h], [-0.01, 0.158, 0.115, 0.012, h], [0.075, 0.155, 0.112, 0.004, h], [0.1, 0.152, 0.11, 0, h], [0.19, 0.147, 0.106, 0, mid], [0.215, 0.149, 0.107, 0, mid], [0.33, 0.172, 0.115, 0, c], [0.425, 0.178, 0.105, 0.008, c], [0.475, 0.13, 0.08, 0.012, c], [0.5, 0.07, 0.06, 0.006, c], [0.52, 0.052, 0.05, 0, c]]
    : [[-0.09, 0, 0, 0.01, h], [-0.01, 0.158, 0.115, 0.012, h], [0.085, 0.153, 0.112, 0.004, h], [0.2, 0.147, 0.106, 0, mid], [0.36, 0.175, 0.115, 0, c], [0.44, 0.165, 0.1, 0.008, c], [0.51, 0.055, 0.052, 0, c]];
  const sides = fine ? 14 : 8, hem = fine ? 3 : 2, pocket = fine ? [4, 5] : [2, 2], collar = body.length - 2;
  const back = (j: number) => Math.sin(((j + 0.5) / sides) * Math.PI * 2);
  m.stack(body, sides, (k, j) => {
    if (k < hem) return SHORTS;
    if (fine && k === hem) return TRIM;
    if (k >= pocket[0]! && k <= pocket[1]! && back(j) > 0.3) {
      if (!fine) return POCKET;
      // The band at the top of the pockets, and the pockets by turns lighter and darker.
      return k === 5 ? SEAM : j === 3 || j === 2 || j === 4 ? own(0.86) : POCKET;
    }
    return fine && k === collar ? TRIM : JERSEY;
  });

  // Head, neck and helmet: a shell drawn out to the back, with vents.
  m.tube([[0, -0.2, 0.085, 0.058], [0, -0.03, 0.02, 0.05]], fine ? 7 : 5, SKIN, B.head);
  m.stack(fine
    ? [[-0.115, 0, 0, -0.03, B.head], [-0.1, 0.035, 0.04, -0.03, B.head], [-0.05, 0.064, 0.078, -0.012, B.head], [0.01, 0.075, 0.092, 0, B.head], [0.06, 0.07, 0.085, 0, B.head]]
    : [[-0.11, 0.02, 0.03, -0.03, B.head], [-0.04, 0.068, 0.08, -0.008, B.head], [0.05, 0.072, 0.088, 0, B.head]], fine ? 8 : 6, SKIN);
  const shell: [number, number, number, number][] = fine
    ? [[-0.15, 0, 0, 0.05], [-0.138, 0.055, 0.035, 0.05], [-0.095, 0.086, 0.078, 0.042], [-0.03, 0.1, 0.108, 0.034], [0.04, 0.1, 0.112, 0.024], [0.1, 0.084, 0.095, 0.014], [0.145, 0.058, 0.066, 0.01], [0.172, 0.03, 0.036, 0.012], [0.18, 0, 0, 0.016]]
    : [[-0.145, 0.03, 0.02, 0.05], [-0.07, 0.096, 0.095, 0.038], [0.05, 0.1, 0.11, 0.022], [0.14, 0.06, 0.066, 0.01], [0.18, 0, 0, 0.014]];
  const round = fine ? 12 : 8;
  m.along(0, shell, round, (k, j) => {
    if (Math.sin(((j + 0.5) / round) * Math.PI * 2) < 0) return VENT;
    // Two long vents, either side of the middle.
    if (fine && k >= 2 && k <= 5 && (j === 1 || j === 4)) return VENT;
    return fine && k >= 6 ? own(0.8) : JERSEY;
  }, B.head, 0.12);

  for (const s of [-1, 1]) {
    const L = s < 0, thigh = L ? B.thighL : B.thighR, shin = L ? B.shinL : B.shinR, up = L ? B.upperL : B.upperR, low = L ? B.lowerL : B.lowerR, foot = L ? B.footL : B.footR;
    const knee: Hold = [thigh, shin, 0.5], elbow: Hold = [up, low, 0.5];
    // Legs: a round top about the hip joint, so that it fills the shorts however the leg turns; shorts to above the knee, a fuller calf behind, socks.
    m.stack(fine
      ? [[0.092, 0, 0, 0, thigh], [0.055, 0.066, 0.074, 0, thigh], [-0.03, 0.085, 0.096, 0.003, thigh], [-0.17, 0.076, 0.086, 0, thigh], [-0.275, 0.064, 0.07, 0, thigh], [-0.295, 0.063, 0.069, 0, thigh], [-0.37, 0.053, 0.057, -0.002, thigh], [-0.43, 0.05, 0.054, -0.006, knee], [-0.49, 0.046, 0.05, 0.002, shin], [-0.57, 0.049, 0.056, 0.014, shin], [-0.67, 0.039, 0.043, 0.01, shin], [-0.75, 0.031, 0.034, 0.003, shin], [-0.87, 0.029, 0.034, 0, shin]]
      : [[0.092, 0, 0, 0, thigh], [0.045, 0.074, 0.084, 0, thigh], [-0.1, 0.083, 0.093, 0, thigh], [-0.285, 0.063, 0.069, 0, thigh], [-0.43, 0.05, 0.054, -0.006, knee], [-0.58, 0.048, 0.055, 0.013, shin], [-0.87, 0.029, 0.034, 0, shin]], fine ? 8 : 6,
    (k) => (fine ? (k < 4 ? SHORTS : k === 4 ? HEM : k < 11 ? SKIN : SOCK) : k < 3 ? SHORTS : SKIN));
    // Shoes, with the ball of the foot over the pedal, and the pedal under them.
    m.along(0, fine
      ? [[-0.105, 0, 0, 0.03], [-0.095, 0.028, 0.016, 0.03], [-0.04, 0.043, 0.026, 0.036], [0.03, 0.043, 0.036, 0.045], [0.09, 0.034, 0.05, 0.06], [0.15, 0.033, 0.047, 0.058], [0.172, 0, 0, 0.05]]
      : [[-0.1, 0.026, 0.015, 0.03], [0, 0.043, 0.032, 0.042], [0.16, 0.032, 0.045, 0.058]], fine ? 7 : 4, (_, j) => (Math.sin(((j + 0.5) / (fine ? 7 : 4)) * Math.PI * 2) < -0.6 ? SOLE : SHOE), foot);
    if (fine) m.along(0, [[-0.035, 0.042, 0.008, 0], [0.035, 0.042, 0.008, 0]], 4, DARK, foot, 1, 0.5);
    // Arms: short sleeves, and gloved hands over the hoods.
    m.stack(fine
      ? [[0.034, 0.012, 0.012, 0, up], [0.022, 0.036, 0.038, 0, up], [-0.025, 0.056, 0.06, 0, up], [-0.1, 0.054, 0.056, 0, up], [-0.18, 0.049, 0.05, 0, up], [-0.195, 0.048, 0.049, 0, up], [-0.26, 0.038, 0.039, 0, up], [-0.32, 0.036, 0.037, 0, elbow], [-0.38, 0.038, 0.038, 0, low], [-0.48, 0.032, 0.032, 0, low], [-0.63, 0.024, 0.026, 0, low]]
      : [[0.034, 0, 0, 0, up], [-0.035, 0.056, 0.06, 0, up], [-0.19, 0.048, 0.05, 0, up], [-0.32, 0.036, 0.037, 0, elbow], [-0.63, 0.024, 0.026, 0, low]], fine ? 7 : 5,
    (k) => (fine ? (k < 4 ? JERSEY : k === 4 ? TRIM : SKIN) : k < 2 ? JERSEY : SKIN));
    m.along(s * 0.204, fine
      ? [[-0.395, 0.024, 0.02, 0.92], [-0.44, 0.032, 0.022, 0.908], [-0.495, 0.031, 0.022, 0.903], [-0.525, 0, 0, 0.9]]
      : [[-0.395, 0.026, 0.022, 0.918], [-0.515, 0.026, 0.02, 0.902]], fine ? 6 : 4, DARK, B.steer);
  }
}

/** A rider far down the road: the outline and the colours, and legs that still go round. */
function far(m: Mould): void {
  const { bb, rear, front } = BIKE, h = B.hips, c = B.chest;
  m.hoop(rear, WHEEL_R - 0.02, 0.022, 0.02, 6, 2, TYRE, B.wheelR);
  m.hoop(front, WHEEL_R - 0.02, 0.022, 0.02, 6, 2, TYRE, B.wheelF);
  m.tube([[...bb, 0.03], [0, 0.93, 0.288, 0.02]], 3, FRAME, B.bike);
  m.tube([[...rear, 0.02], [0, 0.82, -0.31, 0.03]], 3, FRAME, B.bike);
  m.stack([[-0.12, 0, 0, 0.01, h], [0.09, 0.158, 0.112, 0, h], [0.4, 0.24, 0.13, 0, c], [0.52, 0, 0, 0, c]], 4, (k) => (k ? JERSEY : SHORTS), 0.5);
  m.stack([[-0.14, 0, 0, 0.02, B.head], [0.05, 0.1, 0.14, 0.01, B.head], [0.15, 0, 0, 0.01, B.head]], 4, (k) => (k ? JERSEY : SKIN));
  for (const s of [-1, 1]) {
    const L = s < 0, thigh = L ? B.thighL : B.thighR, shin = L ? B.shinL : B.shinR, up = L ? B.upperL : B.upperR, low = L ? B.lowerL : B.lowerR;
    m.stack([[0.1, 0, 0, 0, thigh], [0, 0.1, 0.11, 0, thigh], [-0.43, 0.058, 0.06, 0, [thigh, shin, 0.5]], [-0.87, 0.036, 0.04, 0, shin]], 3, (k) => (k > 1 ? SKIN : SHORTS));
    m.along(0, [[-0.1, 0, 0, 0.03], [0.16, 0.045, 0.05, 0.055]], 3, SHOE, L ? B.footL : B.footR);
    m.stack([[0.06, 0, 0, 0, up], [-0.02, 0.065, 0.065, 0, up], [-0.32, 0.042, 0.042, 0, [up, low, 0.5]], [-0.64, 0.032, 0.032, 0, low]], 3, (k) => (k > 1 ? SKIN : JERSEY));
  }
}

export interface RiderShape {
  shape: THREE.BufferGeometry;
  colors: Float32Array;
  own: Uint8Array;
}

/** A rider and bike in one of the three levels of detail, colours still without the rider's own. */
export function createRiderShape(detail: Detail): RiderShape {
  const m = new Mould();
  if (detail === 2) far(m);
  else {
    bike(m, detail === 0);
    rider(m, detail === 0);
  }
  return m.geometry();
}

/** The same shape with the jersey and the helmet in `hex`. The shape itself is shared. */
export function dressed(s: RiderShape, hex: string): THREE.BufferGeometry {
  const c = new THREE.Color(hex), rgb = [c.r, c.g, c.b], colors = s.colors.slice();
  for (let i = 0; i < colors.length; i++) if (s.own[Math.floor(i / 3)]) colors[i]! *= rgb[i % 3]!;
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'skinIndex', 'skinWeight']) g.setAttribute(name, s.shape.getAttribute(name));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(s.shape.index);
  return g;
}
