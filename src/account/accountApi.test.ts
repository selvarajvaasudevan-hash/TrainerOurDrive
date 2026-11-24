import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { RideRecorder } from '@/record/recording';
import {
  deleteRide,
  downloadRideFile,
  fetchProfile,
  parseProfile,
  parseRide,
  ridePath,
  sameProfile,
  saveProfile,
  uploadRide,
} from './accountApi';
import { friendlySignInError } from './accountSession';

type Result = { error: { message: string; code?: string } | null; data?: unknown };

/** A stand-in for the bits of the Supabase client the account API uses. */
function fakeDb(opts: { upload?: Result; insert?: Result; select?: Result; download?: Result } = {}) {
  const calls = { uploads: [] as unknown[][], inserts: [] as unknown[], upserts: [] as unknown[], removed: [] as string[][], deletedIds: [] as string[] };
  const ok: Result = { error: null };
  const storage = {
    from: () => ({
      upload: vi.fn(async (...args: unknown[]) => {
        calls.uploads.push(args);
        return opts.upload ?? ok;
      }),
      download: vi.fn(async () => opts.download ?? { data: new Blob(['fit']), error: null }),
      remove: vi.fn(async (paths: string[]) => {
        calls.removed.push(paths);
        return ok;
      }),
    }),
  };
  const table = () => ({
    insert: vi.fn(async (row: unknown) => {
      calls.inserts.push(row);
      return opts.insert ?? ok;
    }),
    upsert: vi.fn(async (row: unknown) => {
      calls.upserts.push(row);
      return ok;
    }),
    delete: () => ({
      eq: vi.fn(async (_col: string, id: string) => {
        calls.deletedIds.push(id);
        return ok;
      }),
    }),
    select: () => ({
      eq: () => ({ maybeSingle: async () => opts.select ?? { data: null, error: null } }),
    }),
  });
  const db = { storage, from: table } as unknown as SupabaseClient;
  return { db, calls };
}

function recording() {
  const r = new RideRecorder('Demo: valley climb', Date.UTC(2026, 10, 24, 6, 30, 5, 123));
  for (let s = 1; s <= 3; s++) {
    r.add(r.recording.startedAt + s * 1000, { lat: 1, lon: 2, ele: 3, distance: s * 10, speed: 5, power: 100 * s, cadence: null, heartRate: null }, { movingMs: s * 1000, climbed: 4.4 });
  }
  r.finish(r.recording.startedAt + 4000);
  return r.recording;
}

const fit = new Uint8Array([1, 2, 3]);

describe('profiles', () => {
  it('reads a row and drops fields that are out of range', () => {
    expect(parseProfile({ name: ' Vasu ', rider_kg: '75.5', bike_kg: 9, difficulty: '0.50' })).toEqual({
      name: 'Vasu',
      riderKg: 75.5,
      bikeKg: 9,
      difficulty: 0.5,
    });
    expect(parseProfile({ name: '', rider_kg: 5, bike_kg: null, difficulty: 7 })).toEqual({
      name: null,
      riderKg: null,
      bikeKg: null,
      difficulty: null,
    });
    expect(parseProfile(null)).toBeNull();
  });

  it('compares profiles field by field', () => {
    const a = { name: 'A', riderKg: 75, bikeKg: 9, difficulty: 0.5 };
    expect(sameProfile(a, { ...a })).toBe(true);
    expect(sameProfile(a, { ...a, riderKg: 76 })).toBe(false);
  });

  it('saves with an upsert on the user id, and reads one profile', async () => {
    const { db, calls } = fakeDb({ select: { data: { name: 'V', rider_kg: 80, bike_kg: 9, difficulty: 0.5 }, error: null } });
    await saveProfile(db, 'user-1', { name: 'V', riderKg: 80, bikeKg: 9, difficulty: 0.5 });
    expect(calls.upserts[0]).toMatchObject({ user_id: 'user-1', name: 'V', rider_kg: 80, bike_kg: 9, difficulty: 0.5 });
    expect(await fetchProfile(db, 'user-1')).toEqual({ name: 'V', riderKg: 80, bikeKg: 9, difficulty: 0.5 });
  });

  it('points at the migration when the tables are missing', async () => {
    const { db } = fakeDb({ select: { data: null, error: { message: 'relation does not exist', code: '42P01' } } });
    await expect(fetchProfile(db, 'u')).rejects.toThrow(/20261124000000_accounts\.sql/);
  });
});

describe('saved rides', () => {
  it('stores the file under the rider\'s folder, then the summary row', async () => {
    const { db, calls } = fakeDb();
    await uploadRide(db, 'user-1', recording(), fit);
    const path = ridePath('user-1', recording().startedAt);
    expect(path).toBe('user-1/2026-11-24T06-30-05-123Z.fit');
    expect(calls.uploads[0]![0]).toBe(path);
    expect(calls.inserts[0]).toMatchObject({
      route_name: 'Demo: valley climb',
      started_at: '2026-11-24T06:30:05.123Z',
      moving_ms: 3000,
      distance_m: 30,
      avg_power_w: 200,
      fit_path: path,
    });
  });

  it('treats saving the same ride twice as success', async () => {
    const twice = fakeDb({ upload: { error: { message: 'The resource already exists' } }, insert: { error: { message: 'duplicate key', code: '23505' } } });
    await expect(uploadRide(twice.db, 'user-1', recording(), fit)).resolves.toBeUndefined();
    expect(twice.calls.removed).toEqual([]);
  });

  it('removes the uploaded file when the row can\'t be saved, and reports it', async () => {
    const { db, calls } = fakeDb({ insert: { error: { message: 'row violates policy', code: '42501' } } });
    await expect(uploadRide(db, 'user-1', recording(), fit)).rejects.toThrow(/Couldn't save the ride/);
    expect(calls.removed).toEqual([['user-1/2026-11-24T06-30-05-123Z.fit']]);
  });

  it('reports a failed upload without writing a row', async () => {
    const { db, calls } = fakeDb({ upload: { error: { message: 'Payload too large' } } });
    await expect(uploadRide(db, 'user-1', recording(), fit)).rejects.toThrow(/Couldn't upload the ride/);
    expect(calls.inserts).toEqual([]);
  });

  it('reads ride rows and ignores broken ones', () => {
    const row = { id: 'r1', route_name: 'Col', started_at: '2026-11-24T06:30:05.123Z', moving_ms: 3600000, distance_m: 25000.5, climbed_m: 410, avg_power_w: 187, fit_path: 'u/x.fit' };
    expect(parseRide(row)).toMatchObject({ id: 'r1', startedAt: Date.UTC(2026, 10, 24, 6, 30, 5, 123), distanceM: 25000.5, avgPowerW: 187 });
    expect(parseRide({ ...row, avg_power_w: null })!.avgPowerW).toBeNull();
    expect(parseRide({ ...row, started_at: 'nope' })).toBeNull();
    expect(parseRide({ id: 5 })).toBeNull();
  });

  it('downloads a file with a readable name and deletes row then file', async () => {
    const { db, calls } = fakeDb();
    const ride = parseRide({ id: 'r1', route_name: 'Demo: valley climb', started_at: '2026-11-24T06:30:05.123Z', moving_ms: 1, distance_m: 1, fit_path: 'u/x.fit' })!;
    const file = await downloadRideFile(db, ride);
    expect(file.filename).toMatch(/^TrainerOurDrive_2026-11-24_\d{4}_Demo-valley-climb\.fit$/);
    await deleteRide(db, ride);
    expect(calls.deletedIds).toEqual(['r1']);
    expect(calls.removed).toEqual([['u/x.fit']]);
  });
});

describe('sign-in errors', () => {
  it('explains the common failures', () => {
    expect(friendlySignInError('email rate limit exceeded')).toMatch(/Wait a few minutes/);
    expect(friendlySignInError('Email address not authorized')).toMatch(/custom email sender/);
    expect(friendlySignInError('boom')).toBe("Couldn't send the sign-in email: boom");
  });
});
