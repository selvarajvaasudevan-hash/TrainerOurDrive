import * as THREE from 'three';
import type { VehicleKind } from '@/osm/region';
import { type Vec, bend } from './streetRiderMotion';
import { BODY, Mould, type Tint, own, paint } from './streetRiderShapes';

/**
 * The shapes of the traffic, made from a few boxes with slanted ends, and of the people on it, made like the
 * cyclists: no models, no pictures, no marks, names or number plates. Sizes are m, as drawn; x right, y up,
 * z backwards, standing on y = 0. Each comes near (0) and far (1). `own` parts take the vehicle's own paint.
 */
export type Level = 0 | 1;

const GLASS = paint('#2b3743'), SCREEN = paint('#3b4b59'), RUBBER = paint('#17191e'), HUB = paint('#8d9299'), UNDER = paint('#22252b'), TRIM = paint('#33373e');
const LAMP = paint('#f6efd6'), TAIL = paint('#a3262b'), AMBER = paint('#cf7f27'), CANOPY = paint('#262a2c'), SEAT = paint('#3a2f2b'), STEEL = paint('#9aa0a8'), ENGINE = paint('#4b5058');
const SKIN = paint('#c98a5e'), HAIR = paint('#211d1c'), SHOE = paint('#2a2a2e'), VISOR = paint('#1a1d23');
const PAINT = own(1), PAINT_LOW = own(0.72);

/** Cyclists are drawn half as big again as life, so that they can be seen; people on other things a little less. */
const PERSON = 1.25;

type Face = 'top' | 'side' | 'front' | 'back';
/** A slice across a body: at z, from y0 to y1, and half as wide as w0 at the bottom and w1 at the top. */
type Slice = readonly [z: number, y0: number, y1: number, w0: number, w1: number];

/** Flat-sided parts and round ones, put together in one geometry. */
class Model {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly own: number[] = [];
  private readonly index: number[] = [];

  quad(a: Vec, b: Vec, c: Vec, d: Vec, t: Tint): void {
    // Across both diagonals: right for a corner that two points share as well.
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const, v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1, at = this.pos.length / 3;
    for (const p of [a, b, c, d]) {
      this.pos.push(...p);
      this.nor.push(n[0]! / l, n[1]! / l, n[2]! / l);
      this.col.push(...t.c);
      this.own.push(t.own ? 1 : 0);
    }
    this.index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }

  /** A body through `slices` from front to back. Nobody sees it from below. */
  hull(slices: readonly Slice[], tint: Tint | ((band: number, face: Face) => Tint), x = 0): void {
    const t = (band: number, face: Face) => (typeof tint === 'function' ? tint(band, face) : tint), last = slices.length - 1;
    const p = (k: number, s: 1 | -1, top: boolean): Vec => {
      const [z, y0, y1, w0, w1] = slices[k]!;
      return [x + s * (top ? w1 : w0), top ? y1 : y0, z];
    };
    for (let k = 0; k < last; k++) {
      this.quad(p(k, 1, true), p(k, -1, true), p(k + 1, -1, true), p(k + 1, 1, true), t(k, 'top'));
      this.quad(p(k, 1, false), p(k, 1, true), p(k + 1, 1, true), p(k + 1, 1, false), t(k, 'side'));
      this.quad(p(k, -1, true), p(k, -1, false), p(k + 1, -1, false), p(k + 1, -1, true), t(k, 'side'));
    }
    this.quad(p(0, 1, false), p(0, -1, false), p(0, -1, true), p(0, 1, true), t(0, 'front'));
    this.quad(p(last, -1, false), p(last, 1, false), p(last, 1, true), p(last, -1, true), t(last - 1, 'back'));
  }
  box(x: number, y: number, z: number, w: number, h: number, l: number, t: Tint | ((band: number, face: Face) => Tint)): void {
    this.hull([[z - l / 2, y - h / 2, y + h / 2, w / 2, w / 2], [z + l / 2, y - h / 2, y + h / 2, w / 2, w / 2]], t, x);
  }
  /** A flat panel on the front (`to` -1) or the back of something. */
  panel(x: number, y: number, z: number, w: number, h: number, to: 1 | -1, t: Tint): void {
    const a = w / 2, b = h / 2;
    this.quad([x + to * a, y + b, z], [x - to * a, y + b, z], [x - to * a, y - b, z], [x + to * a, y - b, z], t);
  }
  /** One on the sides, right and left. */
  sides(x: number, y: number, z: number, h: number, l: number, t: Tint): void {
    const a = l / 2, b = h / 2;
    this.quad([x, y + b, z + a], [x, y - b, z + a], [x, y - b, z - a], [x, y + b, z - a], t);
    this.quad([-x, y + b, z - a], [-x, y - b, z - a], [-x, y - b, z + a], [-x, y + b, z + a], t);
  }
  /** A wheel whose outer side, at `x`, looks away from the middle. */
  wheel(x: number, z: number, r: number, wide: number, level: Level, both = false): void {
    const s = x < 0 ? -1 : 1, n = level ? 6 : 10;
    const ring = (rr: number, at: number): Vec[] => Array.from({ length: n }, (_, k) => {
      const a = (k / n) * Math.PI * 2;
      return [at, r + Math.cos(a) * rr, z + Math.sin(a) * rr];
    });
    const disc = (rr: number, at: number, to: number, t: Tint) => {
      const p = ring(rr, at);
      for (let k = 1; k + 1 < n; k += 2) {
        const q = [p[0]!, p[k]!, p[k + 1]!, p[Math.min(n - 1, k + 2)]!] as const;
        if (to > 0) this.quad(q[0], q[1], q[2], q[3], t);
        else this.quad(q[3], q[2], q[1], q[0], t);
      }
    };
    disc(r, x, s, RUBBER);
    if (both) disc(r, x - s * wide, -s, RUBBER);
    if (level) return;
    disc(r * 0.58, x + s * 0.008, s, HUB);
    const a = ring(r, x), b = ring(r, x - s * wide);
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      if (s > 0) this.quad(b[k]!, b[j]!, a[j]!, a[k]!, RUBBER);
      else this.quad(a[k]!, a[j]!, b[j]!, b[k]!, RUBBER);
    }
  }
  wheels(x: number, front: number, back: number, r: number, level: Level, wide = 0.2): void {
    for (const s of [1, -1]) for (const z of [front, back]) this.wheel(s * x, z, r, wide, level);
  }

  /** Round parts. */
  add(m: Mould, scale = 1, x = 0, y = 0, z = 0): void {
    const { shape, colors, own: mine } = m.geometry(), at = this.pos.length / 3, p = shape.getAttribute('position'), n = shape.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i) * scale + x, p.getY(i) * scale + y, p.getZ(i) * scale + z);
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.own.push(mine[i]!);
    }
    for (const c of colors) this.col.push(c);
    for (const i of shape.index!.array) this.index.push(at + i);
    shape.dispose();
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('own', new THREE.Float32BufferAttribute(this.own, 1));
    g.setIndex(this.index);
    return g;
  }
}

// ---- cars ----

interface CarPlan {
  /** Half the length and half the width. */
  l: number;
  w: number;
  /** Height of the sills, the bonnet, the waist and the roof. */
  sill: number;
  bonnet: number;
  waist: number;
  roof: number;
  /** From front to back: where the windscreen starts and meets the roof, and where the roof ends and the rear window does. */
  glass: readonly [number, number, number, number];
  /** Height of the back end. */
  tail: number;
  /** Radius of the wheels and how far their axles are from the ends. */
  wheel: readonly [r: number, front: number, back: number];
  /** An open bed from here on. */
  bed?: number;
}
const CARS: Partial<Record<VehicleKind, CarPlan>> = {
  hatchback: { l: 1.95, w: 0.86, sill: 0.28, bonnet: 0.86, waist: 0.96, roof: 1.52, glass: [-0.95, -0.25, 1.3, 1.82], tail: 0.94, wheel: [0.32, 0.7, 0.62] },
  sedan: { l: 2.3, w: 0.88, sill: 0.27, bonnet: 0.8, waist: 0.93, roof: 1.44, glass: [-0.95, -0.15, 0.95, 1.65], tail: 0.95, wheel: [0.33, 0.85, 0.95] },
  suv: { l: 2.3, w: 0.92, sill: 0.38, bonnet: 1.04, waist: 1.12, roof: 1.8, glass: [-1.0, -0.45, 1.85, 2.15], tail: 1.1, wheel: [0.39, 0.85, 0.85] },
  van: { l: 2.5, w: 0.96, sill: 0.32, bonnet: 1.12, waist: 1.22, roof: 2.12, glass: [-1.9, -1.15, 2.4, 2.47], tail: 1.22, wheel: [0.35, 0.8, 0.9] },
  pickup: { l: 2.75, w: 0.94, sill: 0.42, bonnet: 1.08, waist: 1.14, roof: 1.84, glass: [-1.1, -0.5, 0.55, 0.75], tail: 1.1, wheel: [0.4, 0.95, 1.05], bed: 0.82 },
};

function car(m: Model, kind: VehicleKind, p: CarPlan, level: Level): void {
  const { l, w, sill, bonnet, waist, roof, glass: [g0, g1, g2, g3], tail, wheel: [r, af, ab] } = p, van = kind === 'van';
  const paintwork = (_: number, f: Face): Tint => (f === 'front' || f === 'back' ? PAINT_LOW : PAINT);
  const low = level ? 0.2 : sill, deep = p.bed;
  if (level) m.hull([[-l, low, bonnet - 0.14, w * 0.9, w * 0.84], [g0, low, waist, w, w * 0.95], [l, low, tail, w * 0.94, w * 0.9]], paintwork);
  else {
    m.hull([[-l, low + 0.06, bonnet - 0.24, w * 0.84, w * 0.8], [-l + 0.14, low, bonnet - 0.1, w * 0.95, w * 0.9], [g0, low, waist - 0.02, w, w * 0.95], [deep ?? g2, low, waist, w, w * 0.95], ...(deep ? [] : [[l - 0.12, low, tail, w * 0.97, w * 0.92] as Slice]), [l, low + 0.05, deep ? waist : tail - 0.07, w * 0.9, w * 0.86]], (k, f) => (deep && f === 'top' && k === 3 ? UNDER : paintwork(k, f)));
    // What is under the sills is dark: the car stands on its wheels, not on its paint.
    m.hull([[-l + 0.12, 0.17, sill + 0.01, w * 0.82, w * 0.9], [l - 0.1, 0.17, sill + 0.01, w * 0.82, w * 0.9]], UNDER);
  }
  // The cabin: glass all round under a painted roof.
  const top = w * (van ? 0.86 : 0.74), foot = w * 0.9;
  m.hull([[g0, waist - 0.03, waist, foot, foot], [g1, waist - 0.03, roof, foot, top], [g2, waist - 0.03, roof - 0.02, foot, top], [g3, waist - 0.03, waist + (van ? 0.75 : 0.04), foot, foot]], (k, f) => (f === 'top' ? (k === 1 ? PAINT : k === 0 ? SCREEN : GLASS) : van && k > 0 ? PAINT : GLASS));
  if (van && !level) m.sides(w * 0.925, 1.62, -0.55, 0.5, 0.85, GLASS);
  if (!level && !van) {
    // Posts between the windows, as slanted as they are.
    const post = (z: number, half: number) => {
      for (const s of [1, -1]) {
        const out = s * 0.012, a: Vec = [s * foot + out, waist, z - half], b: Vec = [s * top + out, roof - 0.01, z - half], c: Vec = [s * top + out, roof - 0.02, z + half], d: Vec = [s * foot + out, waist, z + half];
        if (s > 0) m.quad(a, b, c, d, PAINT);
        else m.quad(d, c, b, a, PAINT);
      }
    };
    post((g1 + g2) / 2 - 0.05, 0.05);
    if (kind !== 'pickup') post(g2 - 0.02, 0.07);
  }
  if (deep) {
    // The walls of the bed stand up round its dark floor.
    for (const s of [1, -1]) m.box(s * w * 0.9, waist + 0.06, (deep + l) / 2, 0.08, 0.2, l - deep - 0.04, PAINT);
    m.box(0, waist + 0.06, l - 0.06, w * 1.8, 0.2, 0.08, PAINT);
  }
  for (const s of [1, -1]) {
    m.panel(s * w * 0.62, bonnet - 0.3, -l - 0.012, w * 0.4, 0.15, -1, LAMP);
    m.panel(s * w * 0.72, tail - 0.24, l + 0.012, w * 0.28, 0.2, 1, TAIL);
  }
  if (!level) {
    m.panel(0, bonnet - 0.36, -l - 0.01, w * 0.72, 0.2, -1, TRIM);
    m.panel(0, sill + 0.13, -l - 0.014, w * 1.5, 0.14, -1, TRIM);
    m.panel(0, sill + 0.13, l + 0.014, w * 1.5, 0.14, 1, TRIM);
  }
  m.wheels(w + 0.005, -l + af, l - ab, r, level);
}

function bus(m: Model, level: Level): void {
  const l = 5.2, w = 1.12, h = 3.05;
  m.hull([[-l, 0.42, h - 0.16, w * 0.97, w * 0.9], [-l + 0.25, 0.36, h, w, w * 0.95], [l - 0.1, 0.36, h, w, w * 0.95], [l, 0.42, h - 0.1, w * 0.98, w * 0.92]], (_, f) => (f === 'top' ? own(0.9) : PAINT));
  // A band of windows with posts, and a strip of a darker shade below it.
  const wall = (y: number) => w - ((y - 0.36) / (h - 0.36)) * w * 0.05 + 0.014;
  m.sides(wall(1.5), 2.02, 0.1, 0.92, l * 2 - 0.9, GLASS);
  m.sides(wall(0.5), 0.92, 0, 0.2, l * 2 - 0.3, PAINT_LOW);
  m.panel(0, 1.92, -l - 0.012, w * 1.72, 1.15, -1, SCREEN);
  m.panel(0, 2.68, -l - 0.012, w * 1.4, 0.24, -1, TRIM);
  m.panel(0, 2.12, l + 0.012, w * 1.5, 0.75, 1, GLASS);
  for (const s of [1, -1]) {
    m.panel(s * 0.82, 0.86, -l - 0.014, 0.34, 0.2, -1, LAMP);
    m.panel(s * 0.9, 1.05, l + 0.014, 0.2, 0.42, 1, TAIL);
  }
  m.wheels(w + 0.01, -l + 2.1, l - 2.5, 0.48, level, 0.26);
  if (level) return;
  for (let z = -3.4; z < 4.4; z += 1.32) m.sides(wall(1.5) + 0.012, 2.02, z, 0.92, 0.09, PAINT);
  m.panel(0, 0.58, -l - 0.014, w * 1.7, 0.2, -1, TRIM);
  m.panel(0, 0.58, l + 0.014, w * 1.7, 0.2, 1, TRIM);
}

function truck(m: Model, level: Level): void {
  const l = 3.2, w = 1.06, bay = -1.45, LOAD = paint('#b3a892');
  m.hull([[-l, 0.5, 1.35, w * 0.9, w * 0.88], [-l + 0.14, 0.45, 2.16, w * 0.93, w * 0.84], [bay - 0.1, 0.45, 2.24, w * 0.93, w * 0.84]], (k, f) => (k === 0 && f === 'top' ? SCREEN : PAINT));
  m.sides(w * 0.905, 1.72, -2.3, 0.55, 0.85, GLASS);
  m.box(0, 0.62, (bay + l) / 2 - 0.1, w * 1.3, 0.3, l - bay, UNDER);
  // The load bay: boarded sides.
  m.box(0, 1.79, (bay + l) / 2, w * 2, 1.76, l - bay, (_, f) => (f === 'top' ? paint('#9c927e') : LOAD));
  for (const s of [1, -1]) {
    m.panel(s * 0.7, 0.78, -l - 0.012, 0.3, 0.18, -1, LAMP);
    m.panel(s * 0.85, 0.66, l + 0.012, 0.22, 0.16, 1, TAIL);
  }
  m.wheels(w + 0.02, -l + 0.85, l - 1.25, 0.43, level, 0.26);
  if (level) return;
  m.panel(0, 0.62, -l - 0.014, w * 1.7, 0.2, -1, TRIM);
  for (let z = bay + 0.35; z < l; z += 0.78) m.sides(w + 0.012, 1.79, z, 1.76, 0.07, paint('#8d8370'));
}

// ---- people ----

interface Sitting {
  /** The middle between the hip joints, in the person's own sizes. */
  hips: Vec;
  /** How far the body tips forward, degrees. */
  lean: number;
  hand: Vec;
  ankle: Vec;
  shirt: Tint;
  legs: Tint;
  helmet: Tint | null;
  /** Which way the knees and the elbows go out. */
  knee?: Vec;
  /** Each leg's own ankle, right and left, for somebody who walks; and the hands. */
  stride?: readonly [Vec, Vec];
  swing?: readonly [Vec, Vec];
}

function foot(m: Mould, ankle: Vec, level: Level): void {
  const f: Vec = [ankle[0], ankle[1] - 0.05, ankle[2]];
  m.along(f[0], level ? [[f[2] - 0.17, 0.03, 0.03, f[1] - 0.02], [f[2] + 0.07, 0.045, 0.05, f[1]]] : [[f[2] - 0.19, 0, 0, f[1] - 0.03], [f[2] - 0.15, 0.04, 0.03, f[1] - 0.025], [f[2] + 0.07, 0.038, 0.055, f[1]], [f[2] + 0.09, 0, 0, f[1]]], level ? 3 : 5, SHOE, 0);
}

/** Somebody with the cyclists' proportions and the same rounded limbs, in everyday clothes. */
function person(p: Sitting, level: Level): Mould {
  const m = new Mould(), a = (p.lean * Math.PI) / 180, sin = Math.sin(a), cos = Math.cos(a);
  /** From the upright body's measures to where it is. */
  const at = (x: number, y: number, z = 0): Vec => [p.hips[0] + x, p.hips[1] + y * cos + z * sin, p.hips[2] - y * sin + z * cos];
  const ring = (y: number, w: number, d: number, z = 0) => ({ at: at(0, y, z), u: [w, 0, 0] as Vec, v: [0, d * sin, d * cos] as Vec, hold: 0 });
  const shirt = (k: number): Tint => (k ? p.shirt : p.legs), n = level ? 4 : 8;
  m.loft(level ? [ring(-0.1, 0.1, 0.07), ring(0.03, 0.16, 0.12), ring(0.4, 0.2, 0.12), ring(0.51, 0.05, 0.05)]
    : [ring(-0.1, 0, 0), ring(-0.02, 0.155, 0.118), ring(0.06, 0.16, 0.12), ring(0.2, 0.152, 0.112), ring(0.36, 0.178, 0.118), ring(0.44, 0.165, 0.1), ring(0.51, 0.055, 0.052)], n, (k) => shirt(level ? k : Math.max(0, k - 1)), false, level ? 0.5 : 0);
  // The head stays upright whatever the body does.
  const neck = at(0, BODY.neck), h = (y: number, w: number, d: number, z = 0) => ({ at: [neck[0], neck[1] + y, neck[2] + z - 0.03] as Vec, u: [w, 0, 0] as Vec, v: [0, 0, d] as Vec, hold: 0 });
  const face = (): Tint => (p.helmet ? VISOR : SKIN), top = p.helmet ?? HAIR, big = p.helmet ? 1.32 : 1.04;
  if (level) m.loft([h(0.02, 0.05, 0.06), h(0.11, 0.08 * big, 0.1 * big), h(0.24, 0.055 * big, 0.07 * big), h(0.26, 0, 0)], 4, (k) => (k ? top : face()), false, 0.5);
  else {
    if (!p.helmet) m.loft([h(-0.04, 0.05, 0.05), h(0.06, 0.048, 0.05)], 5, SKIN);
    m.loft([h(0.01, 0, 0), h(0.025, 0.052 * big, 0.06 * big), h(0.1, 0.074 * big, 0.092 * big), h(0.18, 0.076 * big, 0.096 * big), h(0.235, 0.058 * big, 0.074 * big), h(0.262, 0, 0)], 8, (k, j) => (p.helmet ? (k === 2 && j >= 4 && j < 8 ? VISOR : p.helmet) : k >= 3 || (k === 2 && j < 4) ? top : SKIN));
  }
  const s0 = level ? 3 : 6;
  for (const s of [1, -1] as const) {
    const i = s > 0 ? 0 : 1, ankle = p.stride ? p.stride[i] : ([s * p.ankle[0], p.ankle[1], p.ankle[2]] as Vec), hand = p.swing ? p.swing[i] : ([s * p.hand[0], p.hand[1], p.hand[2]] as Vec);
    const hip: Vec = [p.hips[0] + s * BODY.hipX, p.hips[1], p.hips[2]], knee = bend(hip, ankle, BODY.thigh, BODY.shin, p.knee ? [s * p.knee[0], p.knee[1], p.knee[2]] : [s * 0.25, 0.3, -1], [0, 0, 0]);
    m.tube([[...hip, 0.088], [...knee, 0.062], [...ankle, 0.05]], s0, p.legs, 0);
    if (level === 0 || p.stride) foot(m, ankle, level);
    const sh = at(s * BODY.shoulder[0], BODY.shoulder[1]), elbow = bend(sh, hand, BODY.upperArm, BODY.lowerArm, p.stride ? [s * 0.12, -0.3, 1] : [s * 0.6, -1, 0.5], [0, 0, 0]);
    m.tube(level ? [[...sh, 0.055], [...elbow, 0.042], [...hand, 0.03]] : [[sh[0] - s * 0.02, sh[1] + 0.03, sh[2], 0.045], [...sh, 0.058], [...elbow, 0.042], [...hand, 0.032]], level ? 3 : 5, (k) => (k === (level ? 1 : 2) ? SKIN : p.shirt), 0);
  }
  return m;
}

/** What riders wear; each is a shape of its own. */
const SHIRTS = ['#d8d4c8', '#3f6a8c', '#a8483a', '#5d7a52'].map(paint), TROUSERS = ['#2d3240', '#4a4238', '#23262d', '#39424e'].map(paint), HELMETS = ['#22252b', '#b9bcc0', '#8c2f2f', '#2c4866'].map(paint);
export const OUTFITS = SHIRTS.length;

// ---- two and three wheels ----

function motorbike(m: Model, level: Level, outfit: number, scooter: boolean): void {
  const k = PERSON, r = scooter ? 0.235 : 0.3, back = scooter ? 0.56 : 0.64, front = scooter ? -0.62 : -0.68;
  const b = new Mould(), n = level ? 3 : 6;
  const wheels = new Model();
  for (const z of [back, front]) {
    if (level) wheels.wheel(0.045, z, r, 0.09, 1, true);
    else {
      b.hoop([0, r, z], r - 0.05, scooter ? 0.055 : 0.05, 0.05, 12, 4, RUBBER, 0);
      b.disc([0, r, z], r - 0.08, 0.02, 9, TRIM, 0);
      b.disc([0, r, z], 0.06, 0.05, 6, STEEL, 0);
    }
  }
  if (scooter) {
    // A tall shield in front, a flat floor for the feet, and a rounded tail under the seat.
    b.stack([[0.28, 0.1, 0.05, -0.38, 0], [0.6, 0.18, 0.06, -0.42, 0], [0.9, 0.13, 0.07, -0.36, 0], [0.98, 0.05, 0.04, -0.34, 0]], n + 1, PAINT);
    b.along(0, [[-0.4, 0.13, 0.05, 0.28], [0.1, 0.15, 0.05, 0.28]], 4, TRIM, 0, 1, 0.5);
    b.along(0, [[0.02, 0.1, 0.13, 0.44], [0.2, 0.16, 0.22, 0.5], [0.55, 0.15, 0.18, 0.56], [0.86, 0.05, 0.08, 0.66]], n + 1, PAINT, 0);
    b.along(0, [[0.02, 0.09, 0.04, 0.74], [0.3, 0.14, 0.05, 0.75], [0.74, 0.11, 0.05, 0.79]], 4, SEAT, 0, 1, 0.5);
    if (!level) b.tube([[0, 0.5, -0.46, 0.035], [0, r, front, 0.03]], 4, TRIM, 0);
  } else {
    b.along(0, [[-0.4, 0.05, 0.05, 0.8], [-0.3, 0.12, 0.1, 0.8], [-0.08, 0.13, 0.11, 0.8], [0.1, 0.07, 0.07, 0.76]], n, PAINT, 0);
    b.along(0, [[0.02, 0.08, 0.05, 0.77], [0.3, 0.12, 0.05, 0.77], [0.8, 0.09, 0.05, 0.83]], 4, SEAT, 0, 1, 0.5);
    b.along(0, [[-0.28, 0.1, 0.13, 0.42], [0.02, 0.14, 0.17, 0.42], [0.2, 0.1, 0.12, 0.42]], n, ENGINE, 0);
    b.along(0, [[0.16, 0.1, 0.1, 0.62], [0.55, 0.11, 0.09, 0.68], [0.9, 0.05, 0.05, 0.76]], n, PAINT, 0);
    b.tube([[0, 0.9, -0.36, 0.035], [0, r, front, 0.03]], level ? 3 : 4, STEEL, 0);
    if (!level) {
      for (const s of [1, -1]) b.tube([[s * 0.06, 0.34, 0.16, 0.022], [s * 0.065, r, back, 0.025]], 4, ENGINE, 0);
      b.tube([[0.13, 0.28, -0.18, 0.025], [0.14, 0.27, 0.24, 0.032], [0.15, 0.33, 0.7, 0.045]], 5, STEEL, 0);
      b.along(0, [[front - 0.2, 0.05, 0.015, 0.58], [front, 0.065, 0.02, r * 2 + 0.05], [front + 0.24, 0.05, 0.015, 0.54]], 4, PAINT, 0, 1, 0.5);
    }
  }
  // Handlebar, headlamp, tail lamp, and mirrors on the near one.
  const bar: Vec = [0, scooter ? 1.0 : 1.02, scooter ? -0.3 : -0.32];
  b.tube([[-0.3, bar[1], bar[2], 0.018], [0.3, bar[1], bar[2], 0.018]], level ? 3 : 4, TRIM, 0);
  const lamp: Vec = scooter ? [0, 0.9, -0.44] : [0, 0.9, -0.46];
  b.along(0, [[lamp[2] + 0.06, 0.07, 0.07, lamp[1]], [lamp[2], 0.085, 0.085, lamp[1]]], n, TRIM, 0);
  if (!level) for (const s of [1, -1]) {
    b.tube([[s * 0.2, bar[1], bar[2], 0.009], [s * 0.27, bar[1] + 0.15, bar[2] - 0.02, 0.009]], 3, TRIM, 0);
    b.along(s * 0.27, [[bar[2] - 0.035, 0.05, 0.035, bar[1] + 0.17], [bar[2] - 0.005, 0.05, 0.035, bar[1] + 0.17]], 5, TRIM, 0);
  }
  m.add(b, k);
  if (level) m.add(modelMould(wheels), k);
  m.panel(0, lamp[1] * k, (lamp[2] - 0.006) * k, 0.12 * k, 0.12 * k, -1, LAMP);
  m.panel(0, (scooter ? 0.68 : 0.8) * k, (scooter ? 0.875 : 0.91) * k, 0.1 * k, 0.07 * k, 1, TAIL);
  m.add(person({
    hips: [0, scooter ? 0.87 : 0.9, scooter ? 0.3 : 0.28], lean: scooter ? 4 : 11, hand: [0.27, bar[1] + 0.02, bar[2] + 0.03],
    ankle: scooter ? [0.1, 0.43, -0.16] : [0.17, 0.42, 0.06], knee: scooter ? [0.2, 1, -0.5] : [0.3, 0.3, -1],
    shirt: SHIRTS[outfit]!, legs: TROUSERS[outfit]!, helmet: HELMETS[(outfit + (scooter ? 1 : 0)) % OUTFITS]!,
  }, level), k);
}

/** A flat-sided model as something that can be added to another. */
function modelMould(m: Model): Mould {
  const g = m.geometry(), c = g.getAttribute('color').array as Float32Array, o = g.getAttribute('own').array as Float32Array;
  return { geometry: () => ({ shape: g, colors: c, own: Uint8Array.from(o) }) } as unknown as Mould;
}

function rickshaw(m: Model, level: Level): void {
  const w = 0.7, roof = 1.92;
  // A narrow nose over the one front wheel, widening to the cabin; a flat floor; a deep back.
  m.hull([[-1.34, 0.42, 0.78, 0.2, 0.2], [-1.05, 0.34, 1.02, 0.42, 0.44], [-0.72, 0.3, 1.1, w * 0.86, w * 0.84]], (_, f) => (f === 'front' ? PAINT_LOW : PAINT));
  m.hull([[-0.72, 0.3, 0.5, w * 0.86, w * 0.86], [0.42, 0.3, 0.5, w, w]], (_, f) => (f === 'top' ? UNDER : PAINT));
  m.hull([[0.42, 0.3, 0.98, w, w], [1.2, 0.34, 1.04, w, w * 0.97], [1.4, 0.42, 1.0, w * 0.88, w * 0.86]], PAINT);
  // The canopy: a hood with a rounded edge that comes down behind, on thin posts in front.
  m.hull([[-0.82, roof - 0.14, roof - 0.07, w * 0.84, w * 0.72], [-0.55, roof - 0.16, roof, w * 0.98, w * 0.8], [1.02, roof - 0.18, roof, w * 1.02, w * 0.82], [1.28, roof - 0.34, roof - 0.14, w * 0.98, w * 0.76]], CANOPY);
  m.hull([[0.98, 1.0, roof - 0.15, w * 0.97, w], [1.3, 1.0, roof - 0.3, w * 0.94, w * 0.95]], CANOPY);
  m.panel(0, 1.4, 1.312, 0.6, 0.24, 1, GLASS);
  const post = new Mould();
  for (const s of [1, -1]) {
    post.tube([[s * w * 0.82, 1.08, -0.74, 0.024], [s * w * 0.8, roof - 0.12, -0.66, 0.024]], level ? 3 : 4, PAINT, 0);
    if (!level) post.tube([[s * w * 0.97, 0.95, 0.5, 0.022], [s * w * 0.97, roof - 0.12, 0.5, 0.022]], 4, PAINT, 0);
  }
  m.add(post);
  // Windscreen, the dark of the cabin behind it, and the bench.
  const g = w * 0.78;
  m.quad([g, 1.1, -0.76], [-g, 1.1, -0.76], [-g * 0.96, roof - 0.13, -0.69], [g * 0.96, roof - 0.13, -0.69], SCREEN);
  m.quad([-g * 0.96, 1.1, -0.74], [g * 0.96, 1.1, -0.74], [g * 0.96, roof - 0.13, -0.67], [-g * 0.96, roof - 0.13, -0.67], GLASS);
  m.hull([[0.52, 0.5, 0.82, w * 0.9, w * 0.9], [0.9, 0.5, 0.82, w * 0.9, w * 0.9], [0.98, 0.5, 1.4, w * 0.9, w * 0.88]], SEAT);
  m.box(0, 0.68, -0.05, 0.5, 0.36, 0.34, SEAT);
  m.panel(0, 0.9, -1.19, 0.2, 0.18, -1, LAMP);
  for (const s of [1, -1]) {
    m.panel(s * 0.5, 0.72, 1.41, 0.14, 0.16, 1, TAIL);
    if (!level) m.panel(s * 0.48, 0.86, -0.98, 0.1, 0.09, -1, AMBER);
  }
  for (const s of [1, -1]) m.wheel(s * (w - 0.02), 0.92, 0.27, 0.13, level);
  m.wheel(0.06, -1.06, 0.26, 0.12, level, true);
  const k = 1.06;
  if (!level) {
    m.panel(0, 0.52, 1.415, 1.0, 0.1, 1, TRIM);
    m.add(person({ hips: [0, 0.9 / k, 0], lean: 3, hand: [0.2, 1.0, -0.42], ankle: [0.13, 0.56, -0.42], knee: [0.25, 1, -0.6], shirt: paint('#a98d5c'), legs: paint('#5c5446'), helmet: null }, 1), k);
  }
}

// ---- walking ----

/** Halves of a stride: one foot in front, both together, the other in front, both together. */
export const STRIDES = 3;
function walker(m: Model, stride: number, outfit: number): void {
  const swing = (stride - 1) * 0.26, lift = stride === 1 ? 0.0 : 0.04, y = 0.93 - lift;
  m.add(person({
    hips: [0, y, 0], lean: 3, hand: [0.24, 0.8, 0], ankle: [0.09, 0.08, 0], knee: [0.02, 0, -1],
    stride: [[0.09, 0.08, -swing], [-0.09, 0.08, swing]], swing: [[0.25, 0.84, swing * 0.8 - 0.05], [-0.25, 0.84, -swing * 0.8 - 0.05]],
    shirt: PAINT, legs: TROUSERS[outfit % OUTFITS]!, helmet: null,
  }, 1), PERSON);
}

export function createVehicleShape(kind: Exclude<VehicleKind, 'bicycle'>, level: Level, outfit = 0): THREE.BufferGeometry {
  const m = new Model(), plan = CARS[kind];
  if (plan) car(m, kind, plan, level);
  else if (kind === 'bus') bus(m, level);
  else if (kind === 'truck') truck(m, level);
  else if (kind === 'rickshaw') rickshaw(m, level);
  else motorbike(m, level, outfit, kind === 'scooter');
  return m.geometry();
}
export function createWalkerShape(stride: number, outfit: number): THREE.BufferGeometry {
  const m = new Model();
  walker(m, stride, outfit);
  return m.geometry();
}
