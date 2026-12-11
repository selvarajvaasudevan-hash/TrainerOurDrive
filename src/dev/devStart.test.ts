import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import loopGpx from '../../tests/fixtures/sample_loop.gpx?raw';
import { parseGpx } from '@/route/gpx';
import { gradeAt } from '@/route/route';
import { physicsParams } from '@/ride/physics';
import { RideEngine } from '@/ride/rideEngine';
import { dismissFinish, finishRide, loadRoute, startRide, wouldReplaceUnsavedRide } from '@/ride/rideSession';
import { useLive } from '@/store/live';
import { useRide } from '@/store/ride';
import { devStartMetres } from './devStart';

const sampleLoop = parseGpx(loopGpx);

describe('?start= parameter', () => {
  it('reads a distance in metres and ignores anything else', () => {
    expect(devStartMetres('?start=9400')).toBe(9400);
    expect(devStartMetres('?sim=150&start=2500.5')).toBe(2500.5);
    expect(devStartMetres('?start=0')).toBe(0);
    expect(devStartMetres('')).toBeNull();
    expect(devStartMetres('?start=')).toBeNull();
    expect(devStartMetres('?start=-5')).toBeNull();
    expect(devStartMetres('?start=far')).toBeNull();
  });
});

describe('RideEngine.placeAt', () => {
  const engine = () => new RideEngine(sampleLoop, physicsParams(82, 9), 0.5);

  it('puts a ride that has not started at that distance, with the grade there', () => {
    const e = engine();
    e.placeAt(9400);
    expect(e.snapshot.distance).toBe(9400);
    expect(e.snapshot.routeGrade).toBeCloseTo(gradeAt(sampleLoop, 9400), 1);
    expect(e.snapshot.trainerGrade).toBeCloseTo(gradeAt(sampleLoop, 9400) * 0.5, 1);
    expect(e.snapshot.trainerGrade).toBeGreaterThan(4); // the steep climb, halved
  });

  it('clamps to the route and does nothing once the ride is under way', () => {
    const e = engine();
    e.placeAt(99_999);
    expect(e.snapshot.distance).toBe(sampleLoop.totalDistance);
    const f = engine();
    f.start(0);
    f.placeAt(5000);
    expect(f.snapshot.distance).toBe(0);
  });
});

describe('a ?start= test ride', () => {
  beforeAll(() => vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());
  afterEach(() => {
    if (['riding', 'paused'].includes(useRide.getState().ride?.status ?? '')) finishRide();
    dismissFinish();
    vi.unstubAllGlobals();
  });

  function setSearch(search: string) {
    vi.stubGlobal('window', { location: { search }, addEventListener: () => undefined, removeEventListener: () => undefined });
  }

  function pedal(seconds: number) {
    for (let i = 0; i < seconds * 4; i++) {
      useLive.getState().ingestTrainer({ power: 200, cadence: 90 }, { source: 'test', hex: '' });
      vi.advanceTimersByTime(250);
    }
  }

  it('begins at that distance with that spot’s grade, and is not recorded or saved', () => {
    const before = useRide.getState().lastRide;
    setSearch('?start=9400');
    loadRoute(sampleLoop);
    expect(wouldReplaceUnsavedRide()).toBe(false);
    startRide();
    const s = useRide.getState().ride!;
    expect(s.status).toBe('riding');
    expect(s.distance).toBe(9400);
    expect(s.routeGrade).toBeGreaterThan(8);
    pedal(20);
    expect(useRide.getState().ride!.distance).toBeGreaterThan(9400);
    finishRide();
    // Nothing recorded: the last real ride (if any) is untouched.
    expect(useRide.getState().lastRide).toBe(before);
  });

  it('counts only what was ridden in the finish summary', () => {
    setSearch(`?start=${Math.round(sampleLoop.totalDistance - 60)}`);
    loadRoute(sampleLoop);
    startRide();
    for (let i = 0; i < 120 && useRide.getState().finish?.phase !== 'done'; i++) pedal(0.25);
    const finish = useRide.getState().finish;
    expect(finish?.phase).toBe('done');
    if (finish?.phase === 'done') expect(finish.summary.distanceM).toBeLessThan(70);
  });

  it('changes nothing without the parameter: rides start at 0 and are recorded', () => {
    setSearch('');
    loadRoute(sampleLoop);
    startRide();
    expect(useRide.getState().ride!.distance).toBe(0);
    pedal(5);
    finishRide();
    expect(useRide.getState().lastRide?.samples).toBeGreaterThan(0);
  });
});

describe('the testing banner', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('says rides start part-way and are not saved, only with the parameter', async () => {
    const { renderToString } = await import('react-dom/server');
    const { App } = await import('@/App');
    const { createElement } = await import('react');
    vi.stubGlobal('window', { location: { search: '?start=9400' }, addEventListener: () => undefined, removeEventListener: () => undefined });
    const html = renderToString(createElement(App));
    expect(html).toContain('For testing only.');
    expect(html).toMatch(/Rides start at (<!-- -->)?9\.40(<!-- -->)? km/);
    expect(html).toContain("aren&#x27;t recorded, saved or uploaded");

    vi.stubGlobal('window', { location: { search: '' }, addEventListener: () => undefined, removeEventListener: () => undefined });
    expect(renderToString(createElement(App))).not.toContain('For testing only.');
  });
});
