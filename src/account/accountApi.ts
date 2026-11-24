import type { SupabaseClient } from '@supabase/supabase-js';
import { fitFileName } from '@/record/fitEncoder';
import { type Recording, averagePower } from '@/record/recording';
import { RIDER_LIMITS } from '@/store/rider';

export const RIDES_BUCKET = 'rides';
const UNIQUE_VIOLATION = '23505';
const MISSING_TABLE = '42P01';
const MISSING_RELATION = 'PGRST205';

/** What follows the rider across devices. Null fields were never set. */
export interface Profile {
  name: string | null;
  riderKg: number | null;
  bikeKg: number | null;
  /** 0.05–1 */
  difficulty: number | null;
}

export interface SavedRide {
  id: string;
  routeName: string;
  startedAt: number;
  movingMs: number;
  distanceM: number;
  climbedM: number;
  avgPowerW: number | null;
  fitPath: string;
}

const inRange = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : null;
};

/** Reads a profiles row, dropping any field that isn't valid. */
export function parseProfile(row: unknown): Profile | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 40) : null;
  return {
    name,
    riderKg: inRange(r.rider_kg, RIDER_LIMITS.riderKg.min, RIDER_LIMITS.riderKg.max),
    bikeKg: inRange(r.bike_kg, RIDER_LIMITS.bikeKg.min, RIDER_LIMITS.bikeKg.max),
    difficulty: inRange(r.difficulty, 0.05, 1),
  };
}

export const sameProfile = (a: Profile, b: Profile): boolean =>
  a.name === b.name && a.riderKg === b.riderKg && a.bikeKg === b.bikeKg && a.difficulty === b.difficulty;

function hint(code: string | undefined): string {
  return code === MISSING_TABLE || code === MISSING_RELATION
    ? ' The account tables are missing: run supabase/migrations/20261124000000_accounts.sql in the Supabase SQL editor.'
    : '';
}

export async function fetchProfile(db: SupabaseClient, userId: string): Promise<Profile | null> {
  const { data, error } = await db.from('profiles').select('name, rider_kg, bike_kg, difficulty').eq('user_id', userId).maybeSingle();
  if (error) throw new Error(`Couldn't load your profile: ${error.message}.${hint(error.code)}`);
  return data ? parseProfile(data) : null;
}

export async function saveProfile(db: SupabaseClient, userId: string, p: Profile): Promise<void> {
  const { error } = await db.from('profiles').upsert(
    {
      user_id: userId,
      name: p.name,
      rider_kg: p.riderKg,
      bike_kg: p.bikeKg,
      difficulty: p.difficulty,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  );
  if (error) throw new Error(`Couldn't save your profile: ${error.message}.${hint(error.code)}`);
}

export function parseRide(row: unknown): SavedRide | null {
  if (typeof row !== 'object' || row === null) return null;
  const r = row as Record<string, unknown>;
  const startedAt = typeof r.started_at === 'string' ? Date.parse(r.started_at) : Number.NaN;
  if (typeof r.id !== 'string' || typeof r.fit_path !== 'string' || !Number.isFinite(startedAt)) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    id: r.id,
    routeName: typeof r.route_name === 'string' ? r.route_name : 'Ride',
    startedAt,
    movingMs: num(r.moving_ms),
    distanceM: num(r.distance_m),
    climbedM: num(r.climbed_m),
    avgPowerW: r.avg_power_w === null || r.avg_power_w === undefined ? null : num(r.avg_power_w),
    fitPath: r.fit_path,
  };
}

export async function listRides(db: SupabaseClient, limit = 30): Promise<SavedRide[]> {
  const { data, error } = await db
    .from('rides')
    .select('id, route_name, started_at, moving_ms, distance_m, climbed_m, avg_power_w, fit_path')
    .order('started_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(`Couldn't load your rides: ${error.message}.${hint(error.code)}`);
  return (data ?? []).flatMap((row) => parseRide(row) ?? []);
}

/** Where a ride's file lives: <user id>/<start time>.fit */
export const ridePath = (userId: string, startedAt: number): string =>
  `${userId}/${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}.fit`;

/**
 * Saves a ride: the .FIT file to private storage, then its summary row.
 * Saving the same ride twice is fine (the second is a no-op).
 */
export async function uploadRide(db: SupabaseClient, userId: string, rec: Recording, fit: Uint8Array<ArrayBuffer>): Promise<void> {
  const path = ridePath(userId, rec.startedAt);
  const { error: uploadError } = await db.storage
    .from(RIDES_BUCKET)
    .upload(path, fit, { contentType: 'application/vnd.ant.fit', upsert: false });
  const alreadyThere = uploadError && /already exists|duplicate/i.test(uploadError.message);
  if (uploadError && !alreadyThere) throw new Error(`Couldn't upload the ride: ${uploadError.message}.`);

  const last = rec.samples.at(-1);
  const avg = averagePower(rec);
  const { error } = await db.from('rides').insert({
    route_name: rec.routeName.slice(0, 120) || 'Ride',
    started_at: new Date(rec.startedAt).toISOString(),
    moving_ms: Math.round(rec.movingMs),
    distance_m: last?.distance ?? 0,
    climbed_m: rec.climbed,
    avg_power_w: avg === null ? null : Math.round(avg),
    fit_path: path,
  });
  if (error && error.code !== UNIQUE_VIOLATION) {
    if (!alreadyThere) await db.storage.from(RIDES_BUCKET).remove([path]).catch(() => undefined);
    throw new Error(`Couldn't save the ride: ${error.message}.${hint(error.code)}`);
  }
}

export async function downloadRideFile(db: SupabaseClient, ride: SavedRide): Promise<{ blob: Blob; filename: string }> {
  const { data, error } = await db.storage.from(RIDES_BUCKET).download(ride.fitPath);
  if (error || !data) throw new Error(`Couldn't download the ride: ${error?.message ?? 'file not found'}.`);
  const filename = fitFileName({ routeName: ride.routeName, startedAt: ride.startedAt } as Recording);
  return { blob: data, filename };
}

export async function deleteRide(db: SupabaseClient, ride: SavedRide): Promise<void> {
  // The row first: if the file removal then fails, only an invisible orphan file is left.
  const { error } = await db.from('rides').delete().eq('id', ride.id);
  if (error) throw new Error(`Couldn't delete the ride: ${error.message}.`);
  await db.storage.from(RIDES_BUCKET).remove([ride.fitPath]).catch(() => undefined);
}
