import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { setRiderWeights } from '@/ble/devices';
import { saveFile } from '@/record/download';
import { encodeFit } from '@/record/fitEncoder';
import { getLastRecording, markLastRideCloudSaved, setDifficulty } from '@/ride/rideSession';
import { roomsConfigured, signInPending, supabase } from '@/room/supabase';
import { useAccount } from '@/store/account';
import { useLive } from '@/store/live';
import { useRide } from '@/store/ride';
import { saveName, useRoom } from '@/store/room';
import {
  type Profile,
  type SavedRide,
  deleteRide,
  downloadRideFile,
  fetchProfile,
  listRides,
  sameProfile,
  saveProfile,
  uploadRide,
} from './accountApi';

/** Rides shorter than this (seconds) aren't saved automatically; the rider can still save them by hand. */
export const MIN_AUTO_SAVE_SAMPLES = 60;
/** Wait this long after a profile change before saving it. */
const PUSH_DELAY_MS = 1500;
/** Supabase limits sign-in emails; don't let a double-click burn the allowance. */
const RESEND_AFTER_MS = 60_000;

let started = false;
let db: SupabaseClient | null = null;
let attaching: Promise<SupabaseClient> | null = null;
let lastPushed: Profile | null = null;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let stopWatching: (() => void)[] = [];
const uploading = new Set<number>();

const acct = () => useAccount.getState();

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Starts account handling once at page load. Safe to call repeatedly. */
export function initAccount(): void {
  if (started) return;
  started = true;
  if (!roomsConfigured()) {
    acct().patch({ status: 'off' });
    return;
  }
  const urlError = takeUrlError();
  if (urlError) acct().patch({ error: urlError });
  if (!signInPending()) {
    acct().patch({ status: 'signedOut' });
    return;
  }
  attach().catch((err) => acct().patch({ status: 'signedOut', error: errorText(err) }));
}

/** An expired or reused magic link comes back as #error_description=… in the URL. */
function takeUrlError(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const description = params.get('error_description');
  if (!description) return null;
  const url = new URL(window.location.href);
  url.hash = '';
  window.history.replaceState(null, '', url);
  return /expired|invalid/i.test(description)
    ? 'That sign-in link has expired or was already used. Request a new one.'
    : `Sign-in failed: ${description.replace(/\+/g, ' ')}`;
}

function attach(): Promise<SupabaseClient> {
  attaching ??= supabase().then((client) => {
    db = client;
    client.auth.onAuthStateChange((_event, session) => {
      // Supabase advises against calling its API from inside this callback.
      setTimeout(() => void onSession(session), 0);
    });
    return client;
  });
  return attaching;
}

async function onSession(session: Session | null): Promise<void> {
  if (!session) {
    teardownSignedIn();
    acct().patch({ status: 'signedOut', userId: null, email: null, rides: [], busy: false });
    return;
  }
  const { user } = session;
  const already = acct().status === 'signedIn' && acct().userId === user.id;
  acct().patch({ status: 'signedIn', userId: user.id, email: user.email ?? null, error: null, sentTo: null });
  if (already) return; // a token refresh
  await syncProfile(user.id);
  void loadRides();
  watch();
}

function teardownSignedIn(): void {
  stopWatching.forEach((stop) => stop());
  stopWatching = [];
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = null;
  lastPushed = null;
}

// ----------------------------------------------------------------- sign in/out

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Emails a sign-in link. */
export async function signInWithEmail(emailInput: string): Promise<void> {
  const email = emailInput.trim().toLowerCase();
  if (!EMAIL.test(email)) {
    acct().patch({ error: 'Enter a valid email address.' });
    return;
  }
  if (Date.now() < acct().resendAt) return;
  acct().patch({ sending: true, error: null, notice: null });
  try {
    const client = await attach();
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}`, shouldCreateUser: true },
    });
    if (error) throw error;
    acct().patch({ sentTo: email, resendAt: Date.now() + RESEND_AFTER_MS });
  } catch (err) {
    acct().patch({ error: friendlySignInError(errorText(err)) });
  } finally {
    acct().patch({ sending: false });
  }
}

export function friendlySignInError(message: string): string {
  if (/rate limit|too many|seconds/i.test(message)) {
    return 'Too many sign-in emails just now. Wait a few minutes and try again.';
  }
  if (/not authorized|not allowed/i.test(message)) {
    return "The site's email sender isn't allowed to email that address yet. The site owner needs to set up a custom email sender in Supabase (see the README).";
  }
  return `Couldn't send the sign-in email: ${message}`;
}

export async function signOut(): Promise<void> {
  try {
    await db?.auth.signOut();
  } catch (err) {
    acct().patch({ error: errorText(err) });
  }
  await onSession(null);
}

// --------------------------------------------------------------------- profile

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

function currentProfile(): Profile {
  const name = useRoom.getState().name.trim().slice(0, 40);
  const { riderKg, bikeKg } = useLive.getState().rider;
  return {
    name: name || null,
    riderKg: round(riderKg, 1),
    bikeKg: round(bikeKg, 1),
    difficulty: round(useRide.getState().difficulty, 2),
  };
}

/** Takes the account's profile for any field it has, then saves back whatever it was missing. */
async function syncProfile(userId: string): Promise<void> {
  try {
    const remote = await fetchProfile(requireDb(), userId);
    if (remote) applyProfile(remote);
    lastPushed = remote;
    schedulePush(true);
  } catch (err) {
    acct().patch({ error: errorText(err) });
  }
}

function applyProfile(remote: Profile): void {
  const room = useRoom.getState();
  if (remote.name && remote.name !== room.name.trim()) {
    room.setName(remote.name);
    saveName(remote.name);
  }
  const rider = useLive.getState().rider;
  if (remote.riderKg !== null && remote.bikeKg !== null && (remote.riderKg !== rider.riderKg || remote.bikeKg !== rider.bikeKg)) {
    // The wheel size is per bike and stays on this browser.
    setRiderWeights({ riderKg: remote.riderKg, bikeKg: remote.bikeKg, wheelMm: rider.wheelMm });
  }
  if (remote.difficulty !== null && remote.difficulty !== useRide.getState().difficulty) {
    setDifficulty(remote.difficulty);
  }
}

function schedulePush(immediate = false): void {
  if (acct().status !== 'signedIn' || !acct().userId) return;
  const now = currentProfile();
  if (lastPushed && sameProfile(now, lastPushed)) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void push(), immediate ? 0 : PUSH_DELAY_MS);
}

async function push(): Promise<void> {
  pushTimer = null;
  const userId = acct().userId;
  if (!userId || !db) return;
  const profile = currentProfile();
  try {
    await saveProfile(db, userId, profile);
    lastPushed = profile;
  } catch (err) {
    acct().patch({ error: errorText(err) });
  }
}

/** Saves profile changes, and the ride when one ends, while signed in. */
function watch(): void {
  stopWatching.forEach((stop) => stop());
  stopWatching = [
    useRoom.subscribe((s, prev) => {
      if (s.name !== prev.name) schedulePush();
    }),
    useLive.subscribe((s, prev) => {
      if (s.rider !== prev.rider) schedulePush();
    }),
    useRide.subscribe((s, prev) => {
      if (s.difficulty !== prev.difficulty) schedulePush();
      const last = s.lastRide;
      if (last && last !== prev.lastRide && last.ended && !last.cloudSaved && last.samples >= MIN_AUTO_SAVE_SAMPLES) {
        void saveLastRide();
      }
    }),
  ];
}

// ----------------------------------------------------------------------- rides

function requireDb(): SupabaseClient {
  if (!db) throw new Error('Not connected to the account service.');
  return db;
}

/** Saves the latest ride to the account. Happens by itself when a ride ends while signed in. */
export async function saveLastRide(): Promise<void> {
  const rec = getLastRecording();
  const userId = acct().userId;
  if (!rec || !userId || !db || uploading.has(rec.startedAt)) return;
  uploading.add(rec.startedAt);
  acct().patch({ busy: true, error: null, notice: null });
  try {
    await uploadRide(db, userId, rec, encodeFit(rec));
    markLastRideCloudSaved(rec.startedAt);
    acct().patch({ notice: 'Ride saved to your account.' });
    await loadRides();
  } catch (err) {
    acct().patch({ error: errorText(err) });
  } finally {
    uploading.delete(rec.startedAt);
    acct().patch({ busy: false });
  }
}

export async function loadRides(): Promise<void> {
  if (!db) return;
  acct().patch({ ridesLoading: true });
  try {
    acct().patch({ rides: await listRides(db) });
  } catch (err) {
    acct().patch({ error: errorText(err) });
  } finally {
    acct().patch({ ridesLoading: false });
  }
}

export async function downloadSavedRide(ride: SavedRide): Promise<void> {
  acct().patch({ error: null });
  try {
    const { blob, filename } = await downloadRideFile(requireDb(), ride);
    saveFile(blob, filename);
  } catch (err) {
    acct().patch({ error: errorText(err) });
  }
}

export async function removeSavedRide(ride: SavedRide): Promise<void> {
  acct().patch({ error: null });
  try {
    await deleteRide(requireDb(), ride);
    acct().patch({ rides: acct().rides.filter((r) => r.id !== ride.id) });
  } catch (err) {
    acct().patch({ error: errorText(err) });
  }
}
