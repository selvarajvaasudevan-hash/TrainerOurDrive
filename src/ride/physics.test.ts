import { describe, expect, it } from 'vitest';
import {
  DRIVE_CAP_SPEED,
  MAX_SPEED,
  RESPONSE_MASS,
  physicsParams,
  powerRequired,
  resistingForce,
  steadySpeed,
  stepSpeed,
} from './physics';

const p = physicsParams(75, 9);
const kmh = (v: number) => v * 3.6;

describe('physics', () => {
  it('gives believable steady speeds', () => {
    // 200 W on the flat ≈ 32–36 km/h on the hoods; 250 W up 7 % ≈ 11–14 km/h.
    expect(kmh(steadySpeed(200, 0, p))).toBeGreaterThan(31);
    expect(kmh(steadySpeed(200, 0, p))).toBeLessThan(36);
    expect(kmh(steadySpeed(250, 7, p))).toBeGreaterThan(11);
    expect(kmh(steadySpeed(250, 7, p))).toBeLessThan(14);
  });

  it('round-trips power and speed', () => {
    const v = steadySpeed(180, 3, p);
    expect(powerRequired(v, 3, p)).toBeCloseTo(180, 0);
  });

  it('settles on the steady speed when integrated with inertia', () => {
    let v = 0;
    for (let t = 0; t < 120; t += 0.1) v = stepSpeed(v, 200, 0, 0.1, p);
    expect(v).toBeCloseTo(steadySpeed(200, 0, p), 1);
  });

  it('carries speed: it takes time to slow down when a climb starts', () => {
    const v0 = steadySpeed(200, 0, p);
    let v = v0;
    for (let t = 0; t < 2; t += 0.1) v = stepSpeed(v, 200, 6, 0.1, p);
    expect(v).toBeLessThan(v0);
    expect(v).toBeGreaterThan(steadySpeed(200, 6, p));
  });

  it('freewheels faster downhill and stops uphill without rolling back', () => {
    let down = 5;
    for (let t = 0; t < 30; t += 0.1) down = stepSpeed(down, 0, -6, 0.1, p);
    expect(kmh(down)).toBeGreaterThan(45);

    let up = 3;
    for (let t = 0; t < 30; t += 0.1) up = stepSpeed(up, 0, 5, 0.1, p);
    expect(up).toBe(0);
  });
});

describe('physics: slow, steep climbs (DE_Arnbach 10–14 %, 91 kg)', () => {
  const heavy = physicsParams(82, 9);
  const DT = 0.1;

  /** Integrates for `seconds`, returning every speed. */
  function trace(v0: number, power: number, grade: number, seconds: number, step = stepSpeed): number[] {
    const out = [v0];
    let v = v0;
    for (let t = 0; t < seconds; t += DT) out.push((v = step(v, power, grade, DT, heavy)));
    return out;
  }

  /** The old step, with the drive force capped at 1 m/s: kept to show what it did. */
  const oldStep = (v: number, power: number, grade: number, dt: number, p: typeof heavy) => {
    const drive = (Math.max(0, power) * p.drivetrainEff) / Math.max(v, 1);
    const next = v + ((drive - resistingForce(v, grade, p)) / (p.massKg * RESPONSE_MASS + 2)) * dt;
    return Math.min(MAX_SPEED, Math.max(0, next));
  };

  it('used to stick at 0 at 120 W on 13.7 %, though 120 W holds a crawl there', () => {
    expect(steadySpeed(120, 13.7, heavy)).toBeCloseTo(0.93, 1);
    expect(trace(0, 120, 13.7, 60, oldStep).at(-1)).toBe(0);
  });

  for (const grade of [13.7, 12.4]) {
    it(`reaches the steady speed at 120 W on ${grade} % from a standstill, without overshoot`, () => {
      const target = steadySpeed(120, grade, heavy);
      const vs = trace(0, 120, grade, 60);
      expect(vs.at(-1)!).toBeCloseTo(target, 3);
      for (let i = 1; i < vs.length; i++) {
        expect(vs[i]!).toBeGreaterThanOrEqual(vs[i - 1]! - 1e-12); // only ever rises
        expect(vs[i]!).toBeLessThanOrEqual(target * 1.001); // never above where it settles
      }
    });

    it(`slows to the same speed at 120 W on ${grade} % from 5 m/s, without undershoot`, () => {
      const target = steadySpeed(120, grade, heavy);
      const vs = trace(5, 120, grade, 60);
      expect(vs.at(-1)!).toBeCloseTo(target, 3);
      for (let i = 1; i < vs.length; i++) {
        expect(vs[i]!).toBeLessThanOrEqual(vs[i - 1]! + 1e-12); // only ever falls
        expect(vs[i]!).toBeGreaterThanOrEqual(target * 0.999);
      }
    });
  }

  it('no longer sticks at 0 at 30 W on 6 %', () => {
    const target = steadySpeed(30, 6, heavy);
    expect(target).toBeGreaterThan(DRIVE_CAP_SPEED);
    expect(trace(0, 30, 6, 60).at(-1)!).toBeCloseTo(target, 3);
  });

  it('settles without oscillating when speed is low', () => {
    // Once close, each step moves towards the steady speed and never crosses it.
    const target = steadySpeed(60, 9, heavy);
    const vs = trace(0.2, 60, 9, 60);
    let crossings = 0;
    for (let i = 1; i < vs.length; i++) if ((vs[i - 1]! - target) * (vs[i]! - target) < 0) crossings++;
    expect(crossings).toBe(0);
    expect(vs.at(-1)!).toBeCloseTo(target, 3);
  });

  it('leaves flat roads and descents exactly as before (above the cap nothing changed)', () => {
    for (const [v0, power, grade] of [
      [5, 200, 0],
      [8, 0, -6],
      [2, 150, -3],
      [12, 300, 1],
    ] as const) {
      expect(trace(v0, power, grade, 60)).toEqual(trace(v0, power, grade, 60, oldStep));
    }
    // And the flat still settles where steadySpeed says (steadySpeed itself is unchanged).
    expect(trace(0, 200, 0, 300).at(-1)!).toBeCloseTo(steadySpeed(200, 0, heavy), 3);
  });
});
