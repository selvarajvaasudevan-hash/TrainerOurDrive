import { describe, expect, it } from 'vitest';
import { physicsParams, steadySpeed } from '@/ride/physics';
import { RideEngine } from '@/ride/rideEngine';
import { buildRoute } from '@/route/route';
import {
  DEADBAND_M,
  GROUP_RANGE_M,
  MAX_ASSIST_MPS,
  PULL_GAIN,
  groupAssist,
  groupWeight,
} from './keepTogether';
import type { Peer } from './peers';

const NOW = 100_000;

const peer = (distance: number, over: Partial<Peer> = {}): Peer => ({
  id: `p${distance}`,
  name: 'P',
  status: 'riding',
  distance,
  speed: 0,
  power: 200,
  wkg: 2,
  heartRate: null,
  receivedAt: NOW,
  ...over,
});

describe('groupWeight', () => {
  it('is 1 up close, fades out, and is 0 beyond the range', () => {
    expect(groupWeight(100)).toBe(1);
    expect(groupWeight(-350)).toBe(1);
    expect(groupWeight(425)).toBeCloseTo(0.5);
    expect(groupWeight(GROUP_RANGE_M)).toBe(0);
    expect(groupWeight(2000)).toBe(0);
  });
});

describe('groupAssist', () => {
  it('does nothing alone or with nobody riding nearby', () => {
    expect(groupAssist(1000, 200, [], NOW)).toBe(0);
    expect(groupAssist(1000, 200, [peer(1100, { status: 'paused' }), peer(1100, { status: 'finished' })], NOW)).toBe(0);
    expect(groupAssist(1000, 200, [peer(1100, { receivedAt: NOW - 11_000 })], NOW)).toBe(0); // no signal
    expect(groupAssist(1000, 200, [peer(1000 + GROUP_RANGE_M + 100)], NOW)).toBe(0); // out of range
  });

  it('pulls the two riders of a pair toward the middle, equally and oppositely', () => {
    // 100 m apart: the middle is 50 m from each → 0.05 × (50 − 5) = 2.25 m/s
    expect(groupAssist(1000, 200, [peer(1100)], NOW)).toBeCloseTo(PULL_GAIN * (50 - DEADBAND_M));
    expect(groupAssist(1100, 200, [peer(1000)], NOW)).toBeCloseTo(-PULL_GAIN * (50 - DEADBAND_M));
  });

  it('leaves small gaps alone and caps the correction', () => {
    expect(groupAssist(1000, 200, [peer(1008)], NOW)).toBe(0); // 4 m to the middle: inside the deadband
    expect(groupAssist(1000, 200, [peer(1400)], NOW)).toBe(MAX_ASSIST_MPS);
    expect(groupAssist(1400, 200, [peer(1000)], NOW)).toBe(-MAX_ASSIST_MPS);
  });

  it('uses the middle of a bigger group, counting only riders who are riding', () => {
    // Me at 1000; others at 1040 and 1080 → the middle of all three is 1040, 40 m ahead.
    const withTwo = groupAssist(1000, 200, [peer(1040), peer(1080)], NOW);
    expect(withTwo).toBeCloseTo(PULL_GAIN * (40 - DEADBAND_M));
    // A rider who stopped doesn't pull anyone: the middle of me and the one at 1040 is 20 m ahead.
    expect(groupAssist(1000, 200, [peer(1040), peer(1080, { status: 'paused' })], NOW)).toBeCloseTo(
      PULL_GAIN * (20 - DEADBAND_M),
    );
  });

  it('fades smoothly as a rider drifts out of range, with no jump', () => {
    const near = groupAssist(1000, 200, [peer(1000 + GROUP_RANGE_M - 20)], NOW);
    const edge = groupAssist(1000, 200, [peer(1000 + GROUP_RANGE_M)], NOW);
    expect(Math.abs(near)).toBeLessThan(MAX_ASSIST_MPS);
    expect(edge).toBe(0);
    expect(near).toBeGreaterThan(0);
  });

  it('guesses where others are now from their last update and speed', () => {
    // Heard 2 s ago at 1100 doing 10 m/s → about 1120 now.
    const stale = groupAssist(1000, 200, [peer(1100, { speed: 10, receivedAt: NOW - 2000 })], NOW);
    expect(stale).toBeCloseTo(PULL_GAIN * (60 - DEADBAND_M));
  });

  it('needs pedalling for a boost, but a slowdown always applies', () => {
    expect(groupAssist(1000, 0, [peer(1100)], NOW)).toBe(0);
    expect(groupAssist(1000, 50, [peer(1100)], NOW)).toBeCloseTo(0.5 * PULL_GAIN * (50 - DEADBAND_M));
    expect(groupAssist(1100, 0, [peer(1000)], NOW)).toBeLessThan(0);
  });
});

describe('keeping two riders of different strength together', () => {
  /** A long flat east-west route. */
  const route = buildRoute('flat', Array.from({ length: 400 }, (_, i) => ({ lat: 0, lon: i * 0.001, ele: 0 })));
  const params = physicsParams(75, 9);

  function simulate(together: boolean, seconds: number) {
    const strong = new RideEngine(route, params, 1);
    const weak = new RideEngine(route, params, 1);
    let t = 0;
    strong.start(t);
    weak.start(t);
    for (let i = 0; i < seconds * 4; i++) {
      t += 250;
      const a = strong.snapshot;
      const b = weak.snapshot;
      const asState = (e: typeof a, id: string): Peer => ({ ...peer(e.distance, { id, speed: e.speed, power: 200 }), receivedAt: t });
      const assistStrong = together ? groupAssist(a.distance, 250, [asState(b, 'weak')], t) : 0;
      const assistWeak = together ? groupAssist(b.distance, 150, [asState(a, 'strong')], t) : 0;
      strong.tick(t, 250, assistStrong);
      weak.tick(t, 150, assistWeak);
    }
    return { strong: strong.snapshot, weak: weak.snapshot };
  }

  it('without the pull, the gap keeps growing', () => {
    const { strong, weak } = simulate(false, 300);
    expect(strong.distance - weak.distance).toBeGreaterThan(500);
  });

  it('with the pull, the stronger rider leads by a steady few tens of metres', () => {
    const { strong, weak } = simulate(true, 300);
    const gap = strong.distance - weak.distance;
    expect(gap).toBeGreaterThan(5); // power still decides who leads
    expect(gap).toBeLessThan(60);
    // Both ride at about the same speed, between their own natural speeds.
    expect(strong.speed).toBeLessThan(steadySpeed(250, 0, params));
    expect(weak.speed).toBeGreaterThan(steadySpeed(150, 0, params));
    expect(Math.abs(strong.speed - weak.speed)).toBeLessThan(0.3);
    expect(strong.assist).toBeLessThan(0);
    expect(weak.assist).toBeGreaterThan(0);
  });
});
