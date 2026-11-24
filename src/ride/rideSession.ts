import { STALE_AFTER_MS } from '@/config';
import { setControlMode, setRouteGrade } from '@/ble/devices';
import { useLive } from '@/store/live';
import { saveDifficulty, useRide } from '@/store/ride';
import { saveFile } from '@/record/download';
import { encodeFit, fitFileName } from '@/record/fitEncoder';
import { type Recording, RideRecorder, summarize } from '@/record/recording';
import { loadRecording, saveRecording } from '@/record/storage';
import { groupAssist } from '@/room/keepTogether';
import { type Route, pointAt } from '@/route/route';
import { useRoom } from '@/store/room';
import { physicsParams } from './physics';
import { RideEngine, type RideSnapshot } from './rideEngine';
import { closeRideView, openRideView } from './rideView';

/**
 * Wires one RideEngine to the app: rider power from the live store, the
 * grade out to the trainer, the snapshot into the ride store.
 *
 * Ticks come from two sources. A 250 ms timer keeps the screen moving, and
 * every power reading from the trainer ticks too: Bluetooth events keep
 * arriving when the tab is in the background, where Chrome throttles timers.
 */
const TIMER_MS = 250;

let engine: RideEngine | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let unsubscribe: (() => void) | null = null;
let lastSentGrade: number | null = null;
let wakeLock: WakeLockSentinel | null = null;

/** Records the ride in progress; null when not riding. */
let recorder: RideRecorder | null = null;
/** The latest ride, in progress or done, kept for download. */
let lastRecording: Recording | null = loadRecording();
let samplesSinceSave = 0;
/** Save the recording to the browser this often while riding, in samples (seconds). */
const SAVE_EVERY = 30;

const live = () => useLive.getState();
const ride = () => useRide.getState();

if (lastRecording) ride().setLastRide(summarize(lastRecording));

const fresh = (r: { value: number; at: number } | null, now: number): number | null =>
  r && now - r.at <= STALE_AFTER_MS ? r.value : null;

function currentPower(now: number): number {
  return fresh(live().power, now) ?? 0;
}

/** The keep-together pull for this moment; 0 outside a room or when the host has it off. */
function groupAssistNow(now: number, power: number): number {
  const r = useRoom.getState();
  if (!engine || r.status !== 'joined' || !r.together) return 0;
  return groupAssist(engine.snapshot.distance, power, Object.values(r.peers), now);
}

function tick(): void {
  if (!engine) return;
  const now = Date.now();
  const before = engine.snapshot.status;
  const power = currentPower(now);
  const snap = engine.tick(now, power, groupAssistNow(now, power));
  if (before === 'riding') record(now, snap);
  publish(snap);
  if (before === 'riding' && snap.status === 'finished') stopRide();
}

function record(now: number, snap: RideSnapshot): void {
  if (!recorder || !engine) return;
  const p = pointAt(engine.route, snap.distance);
  const s = live();
  const added = recorder.add(
    now,
    {
      lat: p.lat,
      lon: p.lon,
      ele: p.ele,
      distance: snap.distance,
      speed: snap.speed,
      power: currentPower(now),
      cadence: fresh(s.cadence, now),
      heartRate: fresh(s.heartRate, now),
    },
    { movingMs: snap.movingMs, climbed: snap.climbed },
  );
  if (added && ++samplesSinceSave >= SAVE_EVERY) persist();
}

/** Saves the ride in progress to the browser and updates the summary shown. */
function persist(): void {
  if (!recorder) return;
  samplesSinceSave = 0;
  lastRecording = recorder.recording;
  saveRecording(lastRecording);
  ride().setLastRide(summarize(lastRecording));
}

// Closing or reloading the tab mid-ride keeps what was recorded.
if (typeof window !== 'undefined') window.addEventListener('pagehide', persist);

function publish(snap: RideSnapshot): void {
  ride().setRide(snap);
  if (snap.status === 'riding' && snap.trainerGrade !== lastSentGrade) {
    lastSentGrade = snap.trainerGrade;
    setRouteGrade(snap.trainerGrade);
  }
}

function startTicking(): void {
  if (!timer) timer = setInterval(tick, TIMER_MS);
  if (unsubscribe) return;
  const offPower = useLive.subscribe((s, prev) => {
    if (s.power !== prev.power) tick();
    // Weight edits during a ride change the physics too.
    if (s.rider !== prev.rider && engine) engine.setParams(physicsParams(s.rider.riderKg, s.rider.bikeKg));
    // After a manual reconnect the trainer starts with no target; give it the grade again.
    if (s.trainer.status === 'connected' && prev.trainer.status !== 'connected' && engine?.snapshot.status === 'riding') {
      lastSentGrade = null;
      publish(engine.snapshot);
    }
  });
  unsubscribe = offPower;
}

function stopTicking(): void {
  if (timer) clearInterval(timer);
  timer = null;
  unsubscribe?.();
  unsubscribe = null;
}

/** Keeps the screen on during a ride. Optional: not every browser allows it. */
async function holdScreenOn(): Promise<void> {
  try {
    if (!wakeLock && 'wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    wakeLock?.addEventListener('release', () => (wakeLock = null), { once: true });
  } catch {
    wakeLock = null;
  }
}

function releaseScreen(): void {
  void wakeLock?.release().catch(() => undefined);
  wakeLock = null;
}

// The browser drops the wake lock when the tab is hidden; take it back on return.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && engine?.snapshot.status === 'riding') void holdScreenOn();
  });
}

function newEngine(route: Route): RideEngine {
  const { riderKg, bikeKg } = live().rider;
  return new RideEngine(route, physicsParams(riderKg, bikeKg), ride().difficulty);
}

/** True while a ride is riding or paused. */
export function rideIsInProgress(): boolean {
  const status = engine?.snapshot.status;
  return status === 'riding' || status === 'paused';
}

/** Loads a route ready to ride, replacing any ride not in progress. Returns false during a ride. */
export function loadRoute(route: Route): boolean {
  if (rideIsInProgress()) return false;
  engine = newEngine(route);
  ride().setRoute(route, engine.snapshot);
  return true;
}

export function unloadRoute(): void {
  if (engine && (engine.snapshot.status === 'riding' || engine.snapshot.status === 'paused')) return;
  engine = null;
  ride().setRoute(null, null);
}

/**
 * True when starting a new ride would replace a recorded ride that was never
 * downloaded (only one ride is kept in the browser).
 */
export function wouldReplaceUnsavedRide(): boolean {
  const status = engine?.snapshot.status;
  const startsNew = status === 'ready' || status === 'finished';
  return startsNew && lastRecording !== null && !lastRecording.downloaded && lastRecording.samples.length >= 60;
}

export function startRide(): void {
  if (!engine) return;
  const now = Date.now();
  const status = engine.snapshot.status;
  if (status === 'finished') engine = newEngine(engine.route);
  if (status === 'paused' && recorder) {
    recorder.resume(now);
  } else {
    recorder = new RideRecorder(engine.route.name, now);
    samplesSinceSave = 0;
  }
  engine.start(now);
  openRideView();
  lastSentGrade = null;
  startTicking();
  void holdScreenOn();
  publish(engine.snapshot);
}

/** Pauses the clock and puts the trainer on a flat road so restarting isn't a wall. */
export function pauseRide(): void {
  if (!engine) return;
  tick();
  engine.pause();
  recorder?.pause(Date.now());
  persist();
  lastSentGrade = 0;
  setRouteGrade(0);
  releaseScreen();
  publish(engine.snapshot);
}

export function finishRide(): void {
  if (!engine) return;
  tick();
  engine.finish();
  stopRide();
}

function stopRide(): void {
  recorder?.finish(Date.now());
  persist();
  recorder = null;
  // Back to the page, where the finished ride can be downloaded.
  closeRideView();
  stopTicking();
  releaseScreen();
  lastSentGrade = null;
  // Hand the trainer back: 'off' sets a flat road and stops sending grades.
  setControlMode('off');
  if (engine) ride().setRide(engine.snapshot);
}

/** Saves the latest ride as a .FIT file. Throws if nothing was recorded. */
export function downloadLastRide(): void {
  if (!lastRecording) return;
  saveFile(encodeFit(lastRecording), fitFileName(lastRecording));

  lastRecording.downloaded = true;
  saveRecording(lastRecording);
  ride().setLastRide(summarize(lastRecording));
}

/** The latest recorded ride (in progress or done), for saving to an account. */
export function getLastRecording(): Recording | null {
  return lastRecording;
}

/** Marks the latest ride as saved to the account, so it isn't offered or uploaded again. */
export function markLastRideCloudSaved(startedAt: number): void {
  if (!lastRecording || lastRecording.startedAt !== startedAt) return;
  lastRecording.cloudSaved = true;
  saveRecording(lastRecording);
  ride().setLastRide(summarize(lastRecording));
}

export function setDifficulty(difficulty: number): void {
  ride().setDifficulty(difficulty);
  saveDifficulty(difficulty);
  if (!engine) return;
  engine.setDifficulty(difficulty);
  publish(engine.snapshot);
}
