import { describe, expect, it } from 'vitest';
import {
  AutoPedal,
  type AutoAction,
  PEDAL_GRACE_MS,
  REARM_STILL_MS,
  START_HOLD_MS,
  STOP_HOLD_MS,
} from './autoPedal';
import type { RideStatus } from './rideEngine';

type Sample = { power: number | null; cadence?: number | null; speed?: number; grade?: number };

/** Feeds `seconds` of a constant sample at 4 Hz from `from`; returns the first action and the end time. */
function run(
  d: AutoPedal,
  status: RideStatus | null,
  from: number,
  seconds: number,
  s: Sample,
): { action: AutoAction; at: number } {
  let t = from;
  for (let i = 0; i < seconds * 4; i++) {
    t += 250;
    const action = d.update({
      now: t,
      status,
      power: s.power,
      cadence: s.cadence ?? null,
      speed: s.speed ?? 0,
      grade: s.grade ?? 0,
    });
    if (action) return { action, at: t };
  }
  return { action: null, at: t };
}

const still: Sample = { power: null };
const pedal: Sample = { power: 120, cadence: 85 };

describe('auto-start', () => {
  it('starts after the rider has been still, then pedals steadily', () => {
    const d = new AutoPedal();
    const idle = run(d, 'ready', 0, 2, still);
    expect(idle.action).toBeNull();
    const go = run(d, 'ready', idle.at, 5, pedal);
    expect(go.action).toBe('start');
    expect(go.at - idle.at).toBeGreaterThanOrEqual(START_HOLD_MS);
    expect(go.at - idle.at).toBeLessThanOrEqual(START_HOLD_MS + 500);
  });

  it('does not start from a quick bump of the pedals', () => {
    const d = new AutoPedal();
    let t = run(d, 'ready', 0, 2, still).at;
    t = run(d, 'ready', t, 1, pedal).at; // 1 s of pedalling
    expect(run(d, 'ready', t, 5, still).action).toBeNull();
  });

  it('keeps counting through a brief dip in power', () => {
    const d = new AutoPedal();
    let t = run(d, 'ready', 0, 2, still).at;
    t = run(d, 'ready', t, 1.2, pedal).at;
    t = run(d, 'ready', t, PEDAL_GRACE_MS / 1000 - 0.3, { power: 0, cadence: 0 }).at; // a dip inside the grace
    expect(run(d, 'ready', t, 3, pedal).action).toBe('start');
  });

  it('needs the rider to be still for a moment first, if already pedalling when the route loads', () => {
    const d = new AutoPedal();
    expect(run(d, 'ready', 0, 6, pedal).action).toBeNull(); // pedalling from the start: not armed
    const t = run(d, 'ready', 6000, REARM_STILL_MS / 1000 + 0.5, still).at; // stops: armed
    expect(run(d, 'ready', t, 4, pedal).action).toBe('start');
  });

  it('counts cadence as pedalling when power reads low', () => {
    const d = new AutoPedal();
    const t = run(d, 'ready', 0, 2, still).at;
    expect(run(d, 'ready', t, 4, { power: 3, cadence: 60 }).action).toBe('start');
  });

  it('fires once per arming, so a refused start does not repeat', () => {
    const d = new AutoPedal();
    const t = run(d, 'ready', 0, 2, still).at;
    const first = run(d, 'ready', t, 4, pedal);
    expect(first.action).toBe('start');
    expect(run(d, 'ready', first.at, 6, pedal).action).toBeNull();
  });

  it('does nothing after a finish, however long the rider keeps pedalling', () => {
    const d = new AutoPedal();
    expect(run(d, 'finished', 0, 30, pedal).action).toBeNull();
  });
});

describe('auto-resume', () => {
  it('resumes a paused ride when the rider pedals again after being still', () => {
    const d = new AutoPedal();
    const t = run(d, 'paused', 0, 2, still).at;
    expect(run(d, 'paused', t, 4, pedal).action).toBe('start');
  });

  it('does not resume at once after a pause pressed while still pedalling', () => {
    const d = new AutoPedal();
    expect(run(d, 'riding', 0, 5, pedal).action).toBeNull();
    // The rider presses Pause but keeps pedalling.
    expect(run(d, 'paused', 5000, 8, pedal).action).toBeNull();
  });
});

describe('auto-pause', () => {
  it('pauses a few seconds after the rider stops pedalling, even though the bike is still rolling', () => {
    const d = new AutoPedal();
    // On the flat the bike keeps coasting for a minute or more: that mustn't delay the pause.
    const stop = run(d, 'riding', 0, 10, { power: 0, cadence: 0, speed: 7, grade: 0 });
    expect(stop.action).toBe('pause');
    expect(stop.at).toBeGreaterThanOrEqual(STOP_HOLD_MS);
    expect(stop.at).toBeLessThanOrEqual(STOP_HOLD_MS + 500);
  });

  it('pauses when the power readings go stale (no data)', () => {
    expect(run(new AutoPedal(), 'riding', 0, 10, { power: null, speed: 0 }).action).toBe('pause');
  });

  it('does not pause while freewheeling down a descent at speed', () => {
    expect(run(new AutoPedal(), 'riding', 0, 60, { power: 0, cadence: 0, speed: 12, grade: -5 }).action).toBeNull();
  });

  it('pauses on a descent once the bike has come to a stop, and on a climb straight away', () => {
    expect(run(new AutoPedal(), 'riding', 0, 10, { power: 0, cadence: 0, speed: 0, grade: -5 }).action).toBe('pause');
    expect(run(new AutoPedal(), 'riding', 0, 10, { power: 0, cadence: 0, speed: 3, grade: 6 }).action).toBe('pause');
  });

  it('does not pause a slow, hard climb', () => {
    expect(run(new AutoPedal(), 'riding', 0, 60, { power: 250, cadence: 55, speed: 0.1 }).action).toBeNull();
  });

  it('starts the stop timer again after any pedalling', () => {
    const d = new AutoPedal();
    let t = run(d, 'riding', 0, 3, { power: 0, cadence: 0, speed: 0 }).at; // 3 s stopped: not yet
    t = run(d, 'riding', t, 1, pedal).at;
    expect(run(d, 'riding', t, 3, { power: 0, cadence: 0, speed: 0 }).action).toBeNull();
  });

  it('forgets everything on reset', () => {
    const d = new AutoPedal();
    run(d, 'ready', 0, 2, still);
    d.reset();
    expect(run(d, 'ready', 2000, 6, pedal).action).toBeNull(); // armed state was lost
  });
});
