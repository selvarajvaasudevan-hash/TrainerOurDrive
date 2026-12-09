import { afterEach, describe, expect, it, vi } from 'vitest';
import { RideRecorder, summarize } from './recording';
import { loadRecording, saveRecording } from './storage';

const data = (distance: number) => ({
  lat: 1.23456789,
  lon: 2.3456789,
  ele: 10.04,
  distance,
  speed: 8.123,
  power: 200.4,
  cadence: null,
  heartRate: 140,
});

describe('RideRecorder', () => {
  it('keeps one sample per second, on the whole second', () => {
    const r = new RideRecorder('Route', 1_000_500);
    const totals = { movingMs: 0, climbed: 0 };
    expect(r.add(1_000_600, data(1), totals)).toBe(true);
    expect(r.add(1_000_900, data(2), totals)).toBe(false);
    expect(r.add(1_001_100, data(3), totals)).toBe(true);
    expect(r.recording.samples.map((s) => s.t)).toEqual([1_000_000, 1_001_000]);
  });

  it('pairs stop and start events and ignores repeats', () => {
    const r = new RideRecorder('Route', 0);
    r.pause(10);
    r.pause(11);
    r.resume(20);
    r.resume(21);
    r.finish(30);
    expect(r.recording.events).toEqual([
      { t: 0, kind: 'start' },
      { t: 10, kind: 'stop' },
      { t: 20, kind: 'start' },
      { t: 30, kind: 'stop' },
    ]);
    expect(r.recording.ended).toBe(true);
  });

  it('summarizes for the UI', () => {
    const r = new RideRecorder('Route', 0);
    r.add(1000, data(42), { movingMs: 1000, climbed: 3 });
    expect(summarize(r.recording)).toMatchObject({ routeName: 'Route', distance: 42, movingMs: 1000, samples: 1 });
  });
});

describe('ride storage', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage() {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    return store;
  }

  it('round-trips a recording, rounded to storage precision', () => {
    stubStorage();
    const r = new RideRecorder('Route', 5_000);
    r.add(6_000, data(10), { movingMs: 1000, climbed: 1 });
    r.add(7_000, data(20), { movingMs: 2000, climbed: 2 });
    r.finish(7_500);
    expect(saveRecording(r.recording)).toBe(true);

    const back = loadRecording()!;
    expect(back.routeName).toBe('Route');
    expect(back.events).toEqual(r.recording.events);
    expect(back.samples).toHaveLength(2);
    expect(back.samples[1]).toEqual({
      t: 7_000,
      lat: 1.234568,
      lon: 2.345679,
      ele: 10,
      distance: 20,
      speed: 8.12,
      power: 200,
      cadence: null,
      heartRate: 140,
    });
  });

  it('returns null for nothing stored or unreadable data, and survives a full storage', () => {
    const store = stubStorage();
    expect(loadRecording()).toBeNull();
    store.set('trainerourdrive.lastRide', '{not json');
    expect(loadRecording()).toBeNull();

    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    expect(saveRecording(new RideRecorder('x', 0).recording)).toBe(false);
  });
});

describe('RideRecorder.continuing', () => {
  const totals = { movingMs: 0, climbed: 0 };
  const earlier = () => {
    const r = new RideRecorder('Route', 1_000_000);
    r.add(1_001_000, data(10), totals);
    r.add(1_002_000, data(20), totals);
    return r.recording;
  };

  it('keeps the same recording and its samples, paused one second after the last', () => {
    const rec = earlier();
    const r = RideRecorder.continuing(rec);
    expect(r.recording).toBe(rec);
    expect(rec.startedAt).toBe(1_000_000);
    expect(rec.samples).toHaveLength(2);
    expect(rec.events).toEqual([
      { t: 1_000_000, kind: 'start' },
      { t: 1_003_000, kind: 'stop' },
    ]);
  });

  it('invents no samples for the time away, and starts a new timer run on resume', () => {
    const r = RideRecorder.continuing(earlier());
    r.resume(1_600_000);
    r.add(1_600_400, data(21), totals);
    expect(r.recording.samples.map((s) => s.t)).toEqual([1_001_000, 1_002_000, 1_600_000]);
    expect(r.recording.events.at(-1)).toEqual({ t: 1_600_000, kind: 'start' });
  });

  it('reopens a recording that had been ended or saved', () => {
    const rec = earlier();
    rec.ended = true;
    rec.downloaded = true;
    rec.cloudSaved = true;
    RideRecorder.continuing(rec);
    expect(rec).toMatchObject({ ended: false, downloaded: false, cloudSaved: false });
  });

  it('does not take a second sample in the last one\'s second', () => {
    const r = RideRecorder.continuing(earlier());
    expect(r.add(1_002_500, data(21), totals)).toBe(false);
  });
});
