import { describe, expect, it } from 'vitest';
import { physicsParams, powerRequired, steadySpeed, stepSpeed } from './physics';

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
