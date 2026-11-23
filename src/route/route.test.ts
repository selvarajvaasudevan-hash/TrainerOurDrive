import { describe, expect, it } from 'vitest';
import { demoRoute } from './demoRoute';
import { buildRoute, elevationAt, gradeAt, maxGrade, pointAt, profileSamples } from './route';

/** A route due east along the equator; ~111.3 m per 0.001° of longitude. */
function eastRoute(eles: number[], stepDeg = 0.001) {
  return buildRoute(
    't',
    eles.map((ele, i) => ({ lat: 0, lon: i * stepDeg, ele })),
  );
}

describe('route geometry', () => {
  const r = eastRoute([0, 10, 10, 0]);
  const seg = r.totalDistance / 3;

  it('interpolates elevation and position along the route', () => {
    expect(elevationAt(r, seg / 2)).toBeCloseTo(5);
    expect(pointAt(r, seg / 2).lon).toBeCloseTo(0.0005);
    expect(elevationAt(r, -50)).toBe(0);
    expect(elevationAt(r, r.totalDistance + 50)).toBe(0);
  });

  it('works out grade over a window and clamps data spikes', () => {
    // 10 m over ~111 m ≈ 9 %
    expect(gradeAt(r, seg / 2)).toBeCloseTo(8.98, 1);
    expect(gradeAt(r, seg * 1.5)).toBeCloseTo(0);
    expect(gradeAt(r, seg * 2.5)).toBeCloseTo(-8.98, 1);
    const spike = eastRoute([0, 200, 200], 0.0005);
    expect(gradeAt(spike, 20)).toBe(25);
  });

  it('samples the profile from start to finish', () => {
    const s = profileSamples(r, 4);
    expect(s).toHaveLength(4);
    expect(s[0]).toEqual([0, 0]);
    expect(s[3]![0]).toBeCloseTo(r.totalDistance);
  });
});

describe('demoRoute', () => {
  it('is about 4.5 km with a climb of up to 6 %', () => {
    const r = demoRoute();
    expect(r.totalDistance).toBeGreaterThan(4400);
    expect(r.totalDistance).toBeLessThan(4600);
    expect(maxGrade(r)).toBeGreaterThan(5.5);
    expect(maxGrade(r)).toBeLessThan(6.5);
    expect(r.ascent).toBeGreaterThan(65);
    expect(gradeAt(r, 400)).toBeCloseTo(0, 1);
  });
});
