import { describe, expect, it } from 'vitest';
import { buildRoute } from '@/route/route';
import { physicsParams } from './physics';
import { RideEngine } from './rideEngine';

/** Flat for ~1 km, then a steady 5 % climb for ~1 km (points every ~111 m). */
function route() {
  const raw = [];
  for (let i = 0; i <= 18; i++) {
    const distance = i * 111.32;
    raw.push({ lat: 0, lon: i * 0.001, ele: i <= 9 ? 0 : (distance - 9 * 111.32) * 0.05 });
  }
  return buildRoute('test', raw);
}

const params = physicsParams(75, 9);

/** Rides for `seconds` at `power`, ticking every 250 ms from `start`. */
function ride(engine: RideEngine, start: number, seconds: number, power: number): number {
  let t = start;
  for (let i = 0; i < seconds * 4; i++) {
    t += 250;
    engine.tick(t, power);
  }
  return t;
}

describe('RideEngine', () => {
  it('does not move before the ride starts', () => {
    const e = new RideEngine(route(), params, 1);
    e.tick(5000, 300);
    expect(e.snapshot).toMatchObject({ status: 'ready', distance: 0, movingMs: 0 });
  });

  it('moves the rider by their power and keeps time and energy', () => {
    const e = new RideEngine(route(), params, 1);
    e.start(0);
    ride(e, 0, 60, 200);
    const s = e.snapshot;
    expect(s.status).toBe('riding');
    expect(s.movingMs).toBeCloseTo(60_000, -2);
    expect(s.energyJ).toBeCloseTo(200 * 60, -2);
    // About a minute on the flat at ~30 km/h, after accelerating from a standstill.
    expect(s.distance).toBeGreaterThan(400);
    expect(s.distance).toBeLessThan(600);
  });

  it('sends the trainer the grade a little ahead, scaled by difficulty', () => {
    const half = new RideEngine(route(), params, 0.5);
    const full = new RideEngine(route(), params, 1);
    for (const e of [half, full]) {
      e.start(0);
      ride(e, 0, 240, 250);
    }
    expect(full.snapshot.routeGrade).toBeCloseTo(5, 0);
    expect(full.snapshot.trainerGrade).toBeCloseTo(5, 0);
    expect(half.snapshot.trainerGrade).toBeCloseTo(2.5, 0);
    // Difficulty doesn't change speed: both riders are in the same place.
    expect(half.snapshot.distance).toBeCloseTo(full.snapshot.distance, 3);
    expect(full.snapshot.climbed).toBeGreaterThan(10);
  });

  it('adds a group assist to the speed and distance, and never goes below zero', () => {
    const plain = new RideEngine(route(), params, 1);
    const boosted = new RideEngine(route(), params, 1);
    const slowed = new RideEngine(route(), params, 1);
    let t = 0;
    for (const e of [plain, boosted, slowed]) e.start(t);
    for (let i = 0; i < 40; i++) {
      t += 250;
      plain.tick(t, 200, 0);
      boosted.tick(t, 200, 1.5);
      slowed.tick(t, 200, -50);
    }
    expect(boosted.snapshot.assist).toBeCloseTo(1.5);
    expect(boosted.snapshot.speed).toBeCloseTo(plain.snapshot.speed + 1.5);
    expect(boosted.snapshot.distance).toBeGreaterThan(plain.snapshot.distance + 10);
    expect(slowed.snapshot.speed).toBe(0);
    expect(slowed.snapshot.distance).toBe(0);
    expect(plain.snapshot.assist).toBe(0);
  });

  it('pauses the clock and stops the rider', () => {
    const e = new RideEngine(route(), params, 1);
    e.start(0);
    const t = ride(e, 0, 10, 200);
    e.pause();
    const paused = e.snapshot;
    expect(paused.speed).toBe(0);
    e.tick(t + 60_000, 200);
    expect(e.snapshot.distance).toBe(paused.distance);
    expect(e.snapshot.movingMs).toBe(paused.movingMs);

    e.start(t + 60_000);
    ride(e, t + 60_000, 5, 200);
    expect(e.snapshot.distance).toBeGreaterThan(paused.distance);
  });

  it('skips long gaps between ticks instead of simulating them', () => {
    const e = new RideEngine(route(), params, 1);
    e.start(0);
    e.tick(30_000, 200);
    expect(e.snapshot.movingMs).toBeCloseTo(2000, 6);
  });

  it('finishes at the end of the route with the trainer set flat', () => {
    const e = new RideEngine(route(), params, 1);
    e.start(0);
    ride(e, 0, 600, 300);
    expect(e.snapshot).toMatchObject({ status: 'finished', speed: 0, trainerGrade: 0 });
    expect(e.snapshot.distance).toBeCloseTo(e.route.totalDistance);
  });
});

describe('RideEngine.restore', () => {
  const saved = { distance: 600, movingMs: 120_000, energyJ: 90_000, climbed: 12 };

  it('puts a ready ride back, paused and standing', () => {
    const e = new RideEngine(route(), params, 1);
    e.restore(saved);
    expect(e.snapshot).toMatchObject({ status: 'paused', speed: 0, ...saved });
  });

  it('carries on from there once started', () => {
    const e = new RideEngine(route(), params, 1);
    e.restore(saved);
    e.start(10_000);
    ride(e, 10_000, 30, 200);
    expect(e.snapshot.status).toBe('riding');
    expect(e.snapshot.distance).toBeGreaterThan(600);
    expect(e.snapshot.movingMs).toBeGreaterThan(120_000);
  });

  it('keeps the distance inside the route and ignores a ride already under way', () => {
    const e = new RideEngine(route(), params, 1);
    e.restore({ ...saved, distance: 1e9 });
    expect(e.snapshot.distance).toBeLessThan(1e9);
    const f = new RideEngine(route(), params, 1);
    f.start(0);
    f.restore(saved);
    expect(f.snapshot).toMatchObject({ status: 'riding', distance: 0 });
  });
});
