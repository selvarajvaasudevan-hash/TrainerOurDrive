import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Route, buildRoute } from '@/route/route';
import { useLive } from '@/store/live';
import { useRide } from '@/store/ride';
import { APPROACH_M, FINISH_COUNTDOWN_MS, dismissFinish, finishRide, loadRoute, startRide } from './rideSession';

/** A flat ~445 m route: short enough to finish in under a minute at 300 W. */
function shortRoute(): Route {
  return buildRoute(
    'Short loop',
    Array.from({ length: 5 }, (_, i) => ({ lat: 0, lon: i * 0.001, ele: 10 + i })),
  );
}

const finish = () => useRide.getState().finish;
const status = () => useRide.getState().ride?.status;

/** Pedals at `power` for up to `seconds`, stopping early once `until` is true. */
function pedal(seconds: number, power: number, until: () => boolean = () => false): void {
  for (let i = 0; i < seconds * 4 && !until(); i++) {
    useLive.getState().ingestTrainer({ power, cadence: 90 }, { source: 'test', hex: '' });
    vi.advanceTimersByTime(250);
  }
}

describe('finishing a ride', () => {
  beforeAll(() => vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());

  beforeEach(() => {
    if (status() === 'riding' || status() === 'paused') finishRide();
    dismissFinish();
    useRide.setState({ lastRide: null, autoStart: false });
    useLive.setState((s) => ({ trainer: { ...s.trainer, status: 'connected' } }));
    loadRoute(shortRoute());
    startRide();
  });

  it('warns "finish line in N m" over the last stretch, counting down', () => {
    expect(finish()).toBeNull();
    pedal(60, 300, () => finish()?.phase === 'approaching');
    const first = finish();
    expect(first?.phase).toBe('approaching');
    if (first?.phase !== 'approaching') return;
    expect(first.remainingM).toBeLessThanOrEqual(APPROACH_M);
    expect(first.remainingM).toBeGreaterThan(0);

    pedal(1.5, 300);
    const later = finish();
    expect(later?.phase).toBe('approaching');
    if (later?.phase === 'approaching') expect(later.remainingM).toBeLessThan(first.remainingM);
  });

  it('shows the ride summary at the line, keeps the view open, then closes after the countdown', () => {
    expect(useRide.getState().viewOpen).toBe(true);
    pedal(120, 300, () => finish()?.phase === 'done');

    const done = finish();
    expect(done?.phase).toBe('done');
    if (done?.phase !== 'done') return;
    expect(done.summary.routeName).toBe('Short loop');
    expect(done.summary.distanceM).toBeCloseTo(445, -1);
    expect(done.summary.avgPowerW).toBeGreaterThan(150);
    expect(done.summary.avgPowerW).toBeLessThanOrEqual(300);
    expect(done.summary.avgSpeedKmh).toBeGreaterThan(10);
    expect(done.summary.movingMs).toBeGreaterThan(20_000);
    expect(done.summary.climbedM).toBeCloseTo(4, 0);
    expect(done.endsAt - Date.now()).toBeCloseTo(FINISH_COUNTDOWN_MS, -2);

    // The ride is complete and saved already, and the view is still there to show the banner.
    expect(status()).toBe('finished');
    expect(useRide.getState().lastRide).toMatchObject({ ended: true });
    expect(useRide.getState().viewOpen).toBe(true);

    vi.advanceTimersByTime(FINISH_COUNTDOWN_MS - 1000);
    expect(finish()?.phase).toBe('done');
    expect(useRide.getState().viewOpen).toBe(true);
    vi.advanceTimersByTime(1100);
    expect(finish()).toBeNull();
    expect(useRide.getState().viewOpen).toBe(false);
    expect(status()).toBe('finished');
  });

  it('"Stop now" closes at once without waiting for the countdown', () => {
    pedal(120, 300, () => finish()?.phase === 'done');
    expect(finish()?.phase).toBe('done');
    finishRide();
    expect(finish()).toBeNull();
    expect(useRide.getState().viewOpen).toBe(false);
    // And the countdown doesn't fire later and close something else.
    useRide.getState().setViewOpen(true);
    vi.advanceTimersByTime(FINISH_COUNTDOWN_MS + 1000);
    expect(useRide.getState().viewOpen).toBe(true);
    useRide.getState().setViewOpen(false);
  });

  it('riding again during the countdown cancels it', () => {
    pedal(120, 300, () => finish()?.phase === 'done');
    startRide();
    expect(finish()).toBeNull();
    expect(status()).toBe('riding');
    vi.advanceTimersByTime(FINISH_COUNTDOWN_MS + 1000);
    expect(useRide.getState().viewOpen).toBe(true); // the new ride's view isn't closed by the old countdown
  });

  it('ending a ride by hand still closes immediately, with no banner', () => {
    pedal(3, 200);
    finishRide();
    expect(finish()).toBeNull();
    expect(useRide.getState().viewOpen).toBe(false);
    expect(status()).toBe('finished');
  });

  it('clears an old banner when another route is loaded', () => {
    pedal(120, 300, () => finish()?.phase === 'done');
    expect(finish()?.phase).toBe('done');
    loadRoute(shortRoute());
    expect(finish()).toBeNull();
  });
});
