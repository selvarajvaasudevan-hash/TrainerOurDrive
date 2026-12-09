import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Recording } from '@/record/recording';
import { type Route, buildRoute } from '@/route/route';
import { shareRoute } from '@/room/routeShare';
import {
  RESUME_MAX_AGE_MS,
  type SavedRide,
  energyFromSamples,
  formatAgo,
  loadSavedRide,
  parseSavedRide,
  planResume,
  resumeOffer,
  routeId,
  sameRoute,
  saveSavedRide,
  clearSavedRide,
} from './resume';

const NOW = 1_800_000_000_000;
const START = { lat: 45, lon: 6 };
const END = { lat: 45.09, lon: 6 };
const route = (name = 'Col', totalDistance = 10_000, start = START, end = END) =>
  ({ name, totalDistance, points: [start, { lat: 45.05, lon: 6.01 }, end] }) as Route;

const saved = (over: Partial<SavedRide> = {}): SavedRide => ({
  v: 1,
  savedAt: NOW - 60_000,
  route: { name: 'Col', distanceM: 10_000, start: START, end: END },
  status: 'riding',
  distance: 4200,
  movingMs: 900_000,
  energyJ: 500_000,
  climbed: 120,
  difficulty: 0.5,
  recordingId: 1234,
  ...over,
});

const sample = (t: number, distance: number, power: number | null) => ({
  t,
  lat: 0,
  lon: 0,
  ele: 0,
  distance,
  speed: 5,
  power,
  cadence: null,
  heartRate: null,
});

const recording = (over: Partial<Recording> = {}): Recording =>
  ({
    routeName: 'Col',
    startedAt: 1234,
    samples: [sample(1000, 100, 200), sample(2000, 105, 300), sample(3000, 110, null)],
    events: [{ t: 1234, kind: 'start' }],
    movingMs: 3000,
    climbed: 7,
    ended: false,
    downloaded: false,
    cloudSaved: false,
    ...over,
  }) as Recording;

describe('sameRoute', () => {
  it('needs the same name and a length within 1 %', () => {
    const id = routeId(route());
    expect(sameRoute(id, route())).toBe(true);
    expect(sameRoute(id, route('Col', 9_920))).toBe(true);
    expect(sameRoute(id, route('Col', 9_800))).toBe(false);
    expect(sameRoute(id, route('Other', 10_000))).toBe(false);
  });
  it('allows 5 m on a short route', () => {
    const id = (distanceM: number) => ({ name: 'x', distanceM, start: START, end: END });
    expect(sameRoute(id(100), route('x', 104))).toBe(true);
    expect(sameRoute(id(100), route('x', 106))).toBe(false);
  });
  it('needs the first and last points within 50 m of the saved ones', () => {
    const id = routeId(route());
    // 0.0003° of latitude is about 33 m, 0.0006° about 67 m.
    expect(sameRoute(id, route('Col', 10_000, { ...START, lat: START.lat + 0.0003 }, END))).toBe(true);
    expect(sameRoute(id, route('Col', 10_000, START, { ...END, lat: END.lat - 0.0003 }))).toBe(true);
    expect(sameRoute(id, route('Col', 10_000, { ...START, lat: START.lat + 0.0006 }, END))).toBe(false);
    expect(sameRoute(id, route('Col', 10_000, START, { ...END, lat: END.lat + 0.0006 }))).toBe(false);
  });
  it('tells apart two different routes with the same name and length', () => {
    const here = routeId(route());
    const elsewhere = route('Col', 10_000, { lat: 46, lon: 7 }, { lat: 46.09, lon: 7 });
    expect(sameRoute(here, elsewhere)).toBe(false);
    // The same road ridden the other way round is a different ride too.
    expect(sameRoute(here, route('Col', 10_000, END, START))).toBe(false);
  });
  it("still matches a room's thinned copy of the same GPX", () => {
    const raw = Array.from({ length: 400 }, (_, i) => ({ lat: 45 + i * 0.00005, lon: 6, ele: 100 }));
    const full = buildRoute('Col', raw);
    const thinned = buildRoute(
      'Col',
      shareRoute(full).map(([lat, lon, ele]) => ({ lat, lon, ele })),
    );
    expect(thinned.points.length).toBeLessThan(full.points.length);
    expect(sameRoute(routeId(full), thinned)).toBe(true);
    expect(sameRoute(routeId(thinned), full)).toBe(true);
  });
});

describe('parseSavedRide', () => {
  it('accepts a good snapshot', () => {
    expect(parseSavedRide(JSON.parse(JSON.stringify(saved())), NOW)).toEqual(saved());
  });
  it.each([
    ['null', null],
    ['wrong version', { ...saved(), v: 2 }],
    ['bad status', { ...saved(), status: 'finished' }],
    ['negative distance', { ...saved(), distance: -1 }],
    ['NaN energy', { ...saved(), energyJ: Number.NaN }],
    ['difficulty 0', { ...saved(), difficulty: 0 }],
    ['difficulty > 1', { ...saved(), difficulty: 1.5 }],
    ['no route name', { ...saved(), route: { ...saved().route, name: '' } }],
    ['no route ends (an older snapshot)', { ...saved(), route: { name: 'Col', distanceM: 10_000 } }],
    ['route end off the globe', { ...saved(), route: { ...saved().route, end: { lat: 95, lon: 0 } } }],
    ['string recording id', { ...saved(), recordingId: '1' }],
  ])('rejects %s', (_n, raw) => {
    expect(parseSavedRide(raw, NOW)).toBeNull();
  });
  it('accepts a missing recording id (null)', () => {
    expect(parseSavedRide(saved({ recordingId: null }), NOW)?.recordingId).toBeNull();
  });
  it('expires at 12 hours and rejects a future time', () => {
    expect(parseSavedRide(saved({ savedAt: NOW - RESUME_MAX_AGE_MS + 1 }), NOW)).not.toBeNull();
    expect(parseSavedRide(saved({ savedAt: NOW - RESUME_MAX_AGE_MS }), NOW)).toBeNull();
    expect(parseSavedRide(saved({ savedAt: NOW + 1 }), NOW)).toBeNull();
  });
});

describe('saved ride storage', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    return store;
  };
  it('round-trips and clears', () => {
    stub();
    saveSavedRide(saved());
    expect(loadSavedRide(NOW)).toEqual(saved());
    clearSavedRide();
    expect(loadSavedRide(NOW)).toBeNull();
  });
  it('removes a stale or damaged entry', () => {
    const store = stub();
    saveSavedRide(saved({ savedAt: NOW - RESUME_MAX_AGE_MS - 1 }));
    expect(loadSavedRide(NOW)).toBeNull();
    expect(store.size).toBe(0);
    store.set('trainerourdrive.rideState', '{nope');
    expect(loadSavedRide(NOW)).toBeNull();
  });
  it('survives storage that throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => saveSavedRide(saved())).not.toThrow();
    expect(() => clearSavedRide()).not.toThrow();
    expect(loadSavedRide(NOW)).toBeNull();
  });
});

describe('planResume', () => {
  it('takes the numbers from the matching recording, not the newer snapshot', () => {
    const rec = recording();
    const plan = planResume(saved(), rec);
    expect(plan).toMatchObject({ distance: 110, movingMs: 3000, climbed: 7, energyJ: 500, source: 'recording' });
    expect(plan.recording).toBe(rec);
  });
  it('falls back to the snapshot when there is no recording yet', () => {
    expect(planResume(saved(), null)).toMatchObject({ distance: 4200, movingMs: 900_000, source: 'saved state', recording: null });
  });
  it.each([
    ['another ride', recording({ startedAt: 99 })],
    ['an ended ride', recording({ ended: true })],
    ['one with no samples', recording({ samples: [] })],
  ])('ignores a recording that is %s', (_n, rec) => {
    expect(planResume(saved(), rec)).toMatchObject({ distance: 4200, recording: null });
  });
  it('sums power over samples, treating gaps as zero', () => {
    expect(energyFromSamples(recording().samples)).toBe(500);
  });
});

describe('formatAgo', () => {
  it('reads naturally', () => {
    expect(formatAgo(10_000)).toBe('just now');
    expect(formatAgo(-5)).toBe('just now');
    expect(formatAgo(12 * 60_000)).toBe('12 min ago');
    expect(formatAgo(3 * 3_600_000 + 5 * 60_000)).toBe('3 h ago');
  });
});

describe('resumeOffer', () => {
  const resumable = { route: saved().route, distance: 4200, savedAt: NOW };
  it('offers the ride when the same route is loaded and ready', () => {
    expect(resumeOffer(resumable, route(), 'ready', false)).toMatchObject({ kind: 'offer', distanceM: 4200 });
  });
  it('points at the route when another one (or none) is loaded', () => {
    expect(resumeOffer(resumable, route('Other'), 'ready', false)?.kind).toBe('hint');
    expect(resumeOffer(resumable, null, null, false)?.kind).toBe('hint');
  });
  it('offers nothing in a room, during a ride, or with no saved ride', () => {
    expect(resumeOffer(resumable, route(), 'ready', true)).toBeNull();
    expect(resumeOffer(resumable, route(), 'riding', false)).toBeNull();
    expect(resumeOffer(resumable, route(), 'paused', false)).toBeNull();
    expect(resumeOffer(null, route(), 'ready', false)).toBeNull();
  });
});
