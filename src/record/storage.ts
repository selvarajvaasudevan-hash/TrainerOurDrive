import type { Recording, Sample } from './recording';

/**
 * Keeps the latest ride in this browser so a reload or tab crash mid-ride
 * doesn't lose it, and it can be downloaded again later. Only one ride is
 * kept; saving to an account arrives in M5.
 *
 * Samples are stored as compact number arrays (about 60 bytes a second, so a
 * 4-hour ride is under 1 MB). Storage can be full, blocked or missing, so
 * every access is guarded.
 */
const KEY = 'trainerourdrive.lastRide';
const VERSION = 1;

type Row = [
  dt: number,
  lat: number,
  lon: number,
  ele: number,
  distance: number,
  speed: number,
  power: number | null,
  cadence: number | null,
  heartRate: number | null,
];

interface Stored extends Omit<Recording, 'samples'> {
  v: number;
  rows: Row[];
}

const round = (v: number, places: number) => {
  const f = 10 ** places;
  return Math.round(v * f) / f;
};
const opt = (v: number | null) => (v === null ? null : Math.round(v));

export function saveRecording(rec: Recording): boolean {
  const { samples, ...rest } = rec;
  const stored: Stored = {
    ...rest,
    v: VERSION,
    rows: samples.map((s) => [
      (s.t - rec.startedAt) / 1000,
      round(s.lat, 6),
      round(s.lon, 6),
      round(s.ele, 1),
      round(s.distance, 1),
      round(s.speed, 2),
      opt(s.power),
      opt(s.cadence),
      opt(s.heartRate),
    ]),
  };
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(stored));
    return true;
  } catch {
    return false;
  }
}

export function loadRecording(): Recording | null {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Stored;
    if (stored.v !== VERSION || !Array.isArray(stored.rows)) return null;
    const { v: _v, rows, ...rest } = stored;
    const samples: Sample[] = rows.map(([dt, lat, lon, ele, distance, speed, power, cadence, heartRate]) => ({
      t: stored.startedAt + dt * 1000,
      lat,
      lon,
      ele,
      distance,
      speed,
      power,
      cadence,
      heartRate,
    }));
    return { ...rest, samples };
  } catch {
    return null;
  }
}
