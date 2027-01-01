/**
 * Clean-up of a recorded elevation profile, sampled at an even step: the one-off jumps a GPS
 * barometer leaves (a single point far off, or a step of a couple of metres in 20 m between two
 * flat stretches) are taken out, and real climbs are left alone. Used by the street view for the
 * ground it draws and by the trainer for the resistance it is told to give.
 */

/** A rise or fall of more than this within STEP_SPAN_M, with flat ground on both sides, is a step artefact, m. */
export const STEP_JUMP_M = 1.0;
export const STEP_SPAN_M = 15;
/** How far a step is spread (a smooth ramp this long), m. */
export const STEP_SPREAD_M = 100;
/** Flat on both sides: the height varies less than this over STEP_FLAT_M on each side of the jump, m. */
const STEP_FLAT_RANGE_M = 0.7;
const STEP_FLAT_M = 60;

/** A point that differs from the median of its neighbours (+-`halfM`) by more than this is a spike, m. */
export const SPIKE_M = 1.5;

/**
 * Replaces spikes with the median of their neighbours, in place. Returns the index range that was
 * changed, or null when nothing was.
 */
export function removeSpikes(y: Float32Array, step: number, halfM = 9): [number, number] | null {
  const half = Math.max(1, Math.round(halfM / step));
  const out = Float32Array.from(y);
  let lo = Infinity, hi = -Infinity;
  const win: number[] = [];
  for (let i = 0; i < y.length; i++) {
    win.length = 0;
    for (let k = Math.max(0, i - half); k <= Math.min(y.length - 1, i + half); k++) win.push(y[k]!);
    win.sort((a, b) => a - b);
    const med = win[win.length >> 1]!;
    if (Math.abs(y[i]! - med) > SPIKE_M) {
      out[i] = med;
      lo = Math.min(lo, i), hi = Math.max(hi, i);
    }
  }
  y.set(out);
  return lo <= hi ? [lo, hi] : null;
}

/**
 * Spreads each step artefact over STEP_SPREAD_M as a smooth ramp, in place. A step is a change of
 * more than STEP_JUMP_M within STEP_SPAN_M that has level ground on both sides. Returns the index
 * ranges that were changed.
 */
export function spreadSteps(y: Float32Array, step: number): [number, number][] {
  const span = Math.max(1, Math.round(STEP_SPAN_M / step));
  const flat = Math.max(3, Math.round(STEP_FLAT_M / step));
  const spread = Math.max(span + 2, Math.round(STEP_SPREAD_M / step));
  const changed: [number, number][] = [];
  const level = (a: number, b: number): number | null => {
    if (a < 0 || b >= y.length || b - a < 3) return null;
    let lo = Infinity, hi = -Infinity, sum = 0;
    for (let k = a; k <= b; k++) (lo = Math.min(lo, y[k]!)), (hi = Math.max(hi, y[k]!)), (sum += y[k]!);
    return hi - lo <= STEP_FLAT_RANGE_M ? sum / (b - a + 1) : null;
  };
  for (let i = flat; i + span + flat < y.length; i++) {
    const jump = y[i + span]! - y[i]!;
    if (Math.abs(jump) <= STEP_JUMP_M) continue;
    // The jump's own extent: where it starts and ends (the run of steep samples).
    const before = level(i - flat, i - 1), after = level(i + span + 1, i + span + flat);
    if (before === null || after === null) continue;
    const centre = i + Math.round(span / 2);
    const a = Math.max(0, centre - (spread >> 1)), b = Math.min(y.length - 1, centre + (spread >> 1));
    const from = y[Math.max(0, a - 1)]!, to = y[Math.min(y.length - 1, b + 1)]!;
    // The levels either side are where the ramp starts and ends (so slow drift before and after stays).
    const y0 = Math.abs(from - before) < STEP_FLAT_RANGE_M ? from : before, y1 = Math.abs(to - after) < STEP_FLAT_RANGE_M ? to : after;
    for (let k = a; k <= b; k++) {
      const t = (k - a) / Math.max(1, b - a);
      const s = t * t * (3 - 2 * t);
      y[k] = y0 + (y1 - y0) * s;
    }
    changed.push([a, b]);
    i = b;
  }
  return changed;
}
