import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRoute } from '@/route/route';

const STATE_KEY = 'trainerourdrive.rideState';

/** A flat ~2.2 km route, long enough not to finish during a test. */
const route = () =>
  buildRoute(
    'Long loop',
    Array.from({ length: 21 }, (_, i) => ({ lat: 0, lon: i * 0.001, ele: 10 })),
  );

const grades: number[] = [];
let store: Map<string, string>;
let pagehide: Array<() => void>;

/** A fresh page: modules re-evaluated against the same localStorage, as after a reload. */
async function loadPage() {
  vi.resetModules();
  pagehide = [];
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: () => void) => {
      if (type === 'pagehide') pagehide.push(fn);
    },
    location: { search: '' },
  });
  vi.doMock('@/ble/devices', () => ({
    setControlMode: vi.fn(),
    setRouteGrade: (g: number) => void grades.push(g),
  }));
  const session = await import('./rideSession');
  const { useRide } = await import('@/store/ride');
  const { useLive } = await import('@/store/live');
  useLive.setState((s) => ({ trainer: { ...s.trainer, status: 'connected' } }));
  return { session, useRide, useLive };
}

type Page = Awaited<ReturnType<typeof loadPage>>;

function pedal(p: Page, seconds: number, power = 250): void {
  for (let i = 0; i < seconds * 4; i++) {
    p.useLive.getState().ingestTrainer({ power, cadence: 90 }, { source: 'test', hex: '' });
    vi.advanceTimersByTime(250);
  }
}

const saved = () => JSON.parse(store.get(STATE_KEY) ?? 'null');

describe('resuming a ride after a reload', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_800_000_000_000);
    store = new Map();
    grades.length = 0;
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock('@/ble/devices');
  });

  /** Rides 60 s, then "reloads": returns the new page. */
  async function rideAndReload(afterMs = 60_000) {
    const a = await loadPage();
    a.session.loadRoute(route());
    a.useRide.setState({ autoStart: false });
    a.session.startRide();
    pedal(a, 60);
    const before = { distance: a.useRide.getState().ride!.distance, startedAt: a.session.getLastRecording()!.startedAt };
    pagehide.forEach((fn) => fn());
    // The old page is gone: its timers stop, and time passes.
    const closedAt = Date.now();
    vi.useRealTimers();
    vi.useFakeTimers();
    vi.setSystemTime(closedAt + afterMs);
    const b = await loadPage();
    return { a, b, before };
  }

  it('saves the ride every few seconds and when the page goes', () => {
    return (async () => {
      const a = await loadPage();
      a.session.loadRoute(route());
      a.useRide.setState({ autoStart: false });
      a.session.startRide();
      expect(saved()).toMatchObject({ v: 1, status: 'riding', route: { name: 'Long loop' } });
      pedal(a, 12);
      const mid = saved();
      expect(mid.distance).toBeGreaterThan(0);
      pedal(a, 2);
      const d = a.useRide.getState().ride!.distance;
      pagehide.forEach((fn) => fn());
      expect(saved().distance).toBeCloseTo(d, 5);
      expect(saved().recordingId).toBe(a.session.getLastRecording()!.startedAt);
    })();
  });

  it('offers the ride once the same route is loaded again, and resumes it paused where the recording stopped', async () => {
    const { b, before } = await rideAndReload();
    expect(b.useRide.getState().resumable).toMatchObject({ route: { name: 'Long loop' } });
    expect(b.useRide.getState().resumable!.distance).toBeGreaterThan(0);

    b.session.loadRoute(route());
    expect(b.session.resumeSavedRide()).toBe(true);
    const r = b.useRide.getState();
    expect(r.ride).toMatchObject({ status: 'paused', speed: 0 });
    expect(r.ride!.distance).toBeGreaterThan(0);
    expect(r.ride!.distance).toBeLessThanOrEqual(before.distance + 1);
    expect(r.resumedAtM).toBe(r.ride!.distance);
    expect(r.resumable).toBeNull();
  });

  it('continues the same recording with no invented samples, and starts the trainer on the grade at Start', async () => {
    const { b, before } = await rideAndReload(10 * 60_000);
    b.session.loadRoute(route());
    b.session.resumeSavedRide();
    const rec = b.session.getLastRecording()!;
    expect(rec.startedAt).toBe(before.startedAt);
    const n = rec.samples.length;
    pedal(b, 5); // paused: nothing is recorded
    expect(rec.samples.length).toBe(n);

    grades.length = 0;
    b.session.startRide();
    expect(b.useRide.getState().ride!.status).toBe('riding');
    expect(b.useRide.getState().resumedAtM).toBeNull();
    pedal(b, 10);
    expect(grades.length).toBeGreaterThan(0); // the grade is sent again
    expect(rec.samples.length).toBeGreaterThan(n);
    const gap = rec.samples[n]!.t - rec.samples[n - 1]!.t;
    expect(gap).toBeGreaterThan(9 * 60_000); // the time away is a gap, not samples
    expect(rec.events.filter((e) => e.kind === 'stop').length).toBeGreaterThanOrEqual(1);
    expect(rec.events.at(-1)?.kind).toBe('start');
    expect(rec.ended).toBe(false);
  });

  it('does not offer it on another route, but keeps it for when the right one is loaded', async () => {
    const { b } = await rideAndReload();
    const other = buildRoute(
      'Elsewhere',
      Array.from({ length: 21 }, (_, i) => ({ lat: 1, lon: i * 0.001, ele: 10 })),
    );
    b.session.loadRoute(other);
    expect(b.session.resumeSavedRide()).toBe(false);
    expect(saved()).not.toBeNull();
  });

  it('ignores a ride older than 12 hours', async () => {
    const { b } = await rideAndReload(12 * 3_600_000 + 1000);
    expect(b.useRide.getState().resumable).toBeNull();
    b.session.loadRoute(route());
    expect(b.session.resumeSavedRide()).toBe(false);
  });

  it('saves nothing for a simulated rider (?sim=)', async () => {
    const a = await loadPage();
    (window as unknown as { location: { search: string } }).location.search = '?sim=150';
    a.session.loadRoute(route());
    a.useRide.setState({ autoStart: false });
    a.session.startRide();
    pedal(a, 12);
    pagehide.forEach((fn) => fn());
    expect(saved()).toBeNull();
  });

  it('forgets the saved ride when the ride is finished', async () => {
    const a = await loadPage();
    a.session.loadRoute(route());
    a.useRide.setState({ autoStart: false });
    a.session.startRide();
    pedal(a, 10);
    expect(saved()).not.toBeNull();
    a.session.finishRide();
    expect(saved()).toBeNull();
  });

  it('discard drops the saved ride but keeps the recording as the last ride', async () => {
    const { b } = await rideAndReload();
    expect(b.useRide.getState().resumable).not.toBeNull();
    b.session.discardSavedRide();
    expect(b.useRide.getState().resumable).toBeNull();
    expect(saved()).toBeNull();
    b.session.loadRoute(route());
    expect(b.session.resumeSavedRide()).toBe(false);
    expect(b.session.getLastRecording()?.samples.length).toBeGreaterThan(0);
  });

  it('a new ride replaces the saved one', async () => {
    const { b } = await rideAndReload();
    b.session.loadRoute(route());
    b.useRide.setState({ autoStart: false });
    b.session.startRide();
    expect(b.useRide.getState().resumable).toBeNull();
    expect(saved()).toMatchObject({ status: 'riding', distance: 0 });
  });

  it('stays resumable if the page is reloaded again before Resume is pressed', async () => {
    const { b } = await rideAndReload();
    b.session.loadRoute(route());
    b.session.resumeSavedRide();
    pagehide.forEach((fn) => fn());
    const c = await loadPage();
    expect(c.useRide.getState().resumable).not.toBeNull();
    c.session.loadRoute(route());
    expect(c.session.resumeSavedRide()).toBe(true);
    expect(c.useRide.getState().ride!.distance).toBeGreaterThan(0);
  });
});
