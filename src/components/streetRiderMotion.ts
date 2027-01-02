import { hashString } from './riderColors';

/**
 * How the street view's cyclists move: how fast they pedal, where their knees and elbows go, how far
 * they lean. Plain numbers, no three.js, so that it can be tested on its own.
 *
 * A rider's own axes: x right, y up, z backwards. Lengths are m before the model's scale.
 */

/** One turn of a wheel, m. */
export const WHEEL_TURN_M = 2.1;
export const wheelTurnFor = (metres: number): number => (metres / WHEEL_TURN_M) * Math.PI * 2;

// ---- cadence ----

/** Slower than this nobody pedals, m/s. */
const ROLLING = 0.8;

/** A believable cadence, rpm, for somebody of whom only the speed is known: slower uphill, none on a real descent. */
export function cadenceFor(speed: number, grade = 0, vary = 0): number {
  if (!(speed > ROLLING) || grade < -0.035) return 0;
  const flat = 58 + 32 * Math.min(1, (speed - ROLLING) / 9);
  return Math.max(45, Math.min(100, flat - 90 * Math.max(0, Math.min(0.12, grade)) + vary));
}

/** What sets one rider apart from the next: where in the stroke they start, and a cadence a little of their own. */
export function riderHabits(id: string): { phase: number; vary: number } {
  const h = hashString(id + 'pedal');
  return { phase: ((h % 3600) / 3600) * Math.PI * 2, vary: (((h >>> 12) % 1000) / 1000 - 0.5) * 12 };
}

interface Reading {
  value: number;
  at: number;
}

/** My cadence, rpm: the trainer's, as long as it is fresh; else from the speed, unless the power says I'm coasting. */
export function myCadence(o: { riding: boolean; speed: number; grade: number; cadence: Reading | null; power: Reading | null; now: number; staleMs: number }): number {
  if (!o.riding) return 0;
  if (o.cadence && o.now - o.cadence.at <= o.staleMs) return Math.max(0, Math.min(200, o.cadence.value));
  if (o.power && o.now - o.power.at <= o.staleMs && o.power.value <= 0) return 0;
  return cadenceFor(o.speed, o.grade);
}

/** The cranks: they ease towards the cadence asked for, and stand still when that is 0. */
export class Cranks {
  rpm = 0;
  /** 0 with the left pedal at the top, growing as it goes over the front. */
  angle: number;
  constructor(phase = 0) {
    this.angle = phase;
  }
  turn(wantRpm: number, dt: number): number {
    const want = wantRpm > 0 ? wantRpm : 0;
    this.rpm += (want - this.rpm) * (1 - Math.exp(-dt / (want ? 0.35 : 0.15)));
    if (!want && this.rpm < 6) this.rpm = 0;
    this.angle = (this.angle + (this.rpm / 60) * Math.PI * 2 * dt) % (Math.PI * 2);
    return this.angle;
  }
}

// ---- leaning ----

/** The most a rider leans into a bend, rad. */
export const MAX_LEAN = 0.14;

/** How far to lean for a bend: `turn` is how much the road turns left per m, rad. Positive leans left. */
export const leanFor = (turn: number, speed: number): number =>
  Math.max(-MAX_LEAN, Math.min(MAX_LEAN, 0.7 * Math.atan((speed * speed * turn) / 9.81)));

// ---- limbs ----

export type Vec = [number, number, number];

/**
 * The middle joint of a limb of two bones of lengths `l1` and `l2` from `a` to `c`, bent towards `pole`.
 * When `c` is out of reach the limb is straight and points at it. Writes to `out`.
 */
export function bend(a: Vec, c: Vec, l1: number, l2: number, pole: Vec, out: Vec): Vec {
  const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2], far = Math.hypot(dx, dy, dz) || 1e-6;
  const ux = dx / far, uy = dy / far, uz = dz / far, d = Math.max(Math.abs(l1 - l2), Math.min(l1 + l2, far));
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * (d || 1e-6)), off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const k = pole[0] * ux + pole[1] * uy + pole[2] * uz;
  const px = pole[0] - k * ux, py = pole[1] - k * uy, pz = pole[2] - k * uz, pl = Math.hypot(px, py, pz) || 1;
  out[0] = a[0] + ux * along + (px / pl) * off;
  out[1] = a[1] + uy * along + (py / pl) * off;
  out[2] = a[2] + uz * along + (pz / pl) * off;
  return out;
}

// ---- detail ----

/** 0: me. 1: the others, near. 2: the others, far. */
export type Detail = 0 | 1 | 2;
/** How near the others are drawn in detail, m: far down the road, less of a rider can be seen. */
export const NEAR_M = { high: 45, medium: 32, low: 22, off: 22 } as const;
const STICK_M = 3;

/** Which shape to draw a rider with. It sticks a little, so that somebody at the limit doesn't flicker. */
export function detailFor(quality: keyof typeof NEAR_M, me: boolean, distance: number, now: Detail): Detail {
  if (me) return quality === 'high' || quality === 'medium' ? 0 : 1;
  return distance < NEAR_M[quality] + (now === 2 ? -STICK_M : STICK_M) ? 1 : 2;
}
