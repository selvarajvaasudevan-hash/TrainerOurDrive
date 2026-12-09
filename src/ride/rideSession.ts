import { STALE_AFTER_MS } from '@/config';
import { setControlMode, setRouteGrade } from '@/ble/devices';
import { useLive } from '@/store/live';
import { type FinishSummary, saveDifficulty, useRide } from '@/store/ride';
import { saveFile } from '@/record/download';
import { encodeFit, fitFileName } from '@/record/fitEncoder';
import { type Recording, RideRecorder, lastRideUnsaved, summarize } from '@/record/recording';
import { loadRecording, saveRecording } from '@/record/storage';
import { groupAssist } from '@/room/keepTogether';
import { createClimbAlert, unlockVoiceOnFirstInteraction } from '@/route/climbAlert';
import { type Route, pointAt } from '@/route/route';
import { useRoom } from '@/store/room';
import { devStartMetres } from '@/dev/devStart';
import { simWatts } from '@/dev/simRider';
import { physicsParams } from './physics';
import {
  STATE_SAVE_EVERY_MS,
  type SavedRide,
  clearSavedRide,
  loadSavedRide,
  planResume,
  routeId,
  sameRoute,
  saveSavedRide,
} from './resume';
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
/** Spoken "climb ahead" warnings for the ride in progress; made fresh for each new ride. */
let climbAlert: ReturnType<typeof createClimbAlert> | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let unsubscribe: (() => void) | null = null;
let lastSentGrade: number | null = null;
let wakeLock: WakeLockSentinel | null = null;

/** Records the ride in progress; null when not riding. */
let recorder: RideRecorder | null = null;
/**
 * Where a `?start=` test ride began, m; null for a normal ride. Test rides aren't recorded,
 * saved or uploaded, and their finish summary counts only what was ridden.
 */
let testStartM: number | null = null;
/** The latest ride, in progress or done, kept for download. */
let lastRecording: Recording | null = loadRecording();
let samplesSinceSave = 0;
/** Save the recording to the browser this often while riding, in samples (seconds). */
const SAVE_EVERY = 30;

/** How long the finish banner counts down before the ride view closes, ms. */
export const FINISH_COUNTDOWN_MS = 10_000;
/** The finish banner starts warning this far from the line, m. */
export const APPROACH_M = 200;
let finishTimer: ReturnType<typeof setTimeout> | null = null;

/** When the ride's snapshot was last kept in this browser, ms. */
let lastStateSaveAt = 0;
/** A ride that was in progress when the page was last closed; offered back when its route is loaded. */
let savedRide: SavedRide | null = loadSavedRide();

const live = () => useLive.getState();
const ride = () => useRide.getState();

if (lastRecording) ride().setLastRide(summarize(lastRecording));
if (savedRide) {
  // Where it would resume: the recording's last sample when there is one, else the snapshot.
  ride().setResumable({ route: savedRide.route, distance: planResume(savedRide, lastRecording).distance, savedAt: savedRide.savedAt });
}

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
  if (before === 'riding' && snap.status === 'riding') climbAlert?.(snap.distance, snap.speed, now);
  publish(snap);
  if (before === 'riding' && snap.status === 'riding' && now - lastStateSaveAt >= STATE_SAVE_EVERY_MS) persistRideState();
  if (before === 'riding' && snap.status === 'finished') completeRide();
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

/**
 * Keeps a snapshot of the ride in progress, so the ride can be offered back after a reload. Not for
 * test rides (?start=) and simulated riders (?sim=), which aren't recorded or kept.
 */
function persistRideState(): void {
  if (!engine || !recorder || testStartM !== null || simWatts() !== null) return;
  const snap = engine.snapshot;
  if (snap.status !== 'riding' && snap.status !== 'paused') return;
  lastStateSaveAt = Date.now();
  saveSavedRide({
    v: 1,
    savedAt: lastStateSaveAt,
    route: routeId(engine.route),
    status: snap.status,
    distance: snap.distance,
    movingMs: snap.movingMs,
    energyJ: snap.energyJ,
    climbed: snap.climbed,
    difficulty: ride().difficulty,
    recordingId: recorder.recording.startedAt,
  });
}

// Closing or reloading the tab mid-ride keeps what was recorded, and the ride itself.
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    persist();
    persistRideState();
  });
}

// The first click or key press unlocks spoken climb warnings, even for starts that aren't clicks.
unlockVoiceOnFirstInteraction();

function publish(snap: RideSnapshot): void {
  ride().setRide(snap);
  if (snap.status === 'riding' && snap.trainerGrade !== lastSentGrade) {
    lastSentGrade = snap.trainerGrade;
    setRouteGrade(snap.trainerGrade);
  }
  updateApproach(snap);
}

/** Warns "finish line in N m" over the last stretch. Updates every 10 m, not every tick. */
function updateApproach(snap: RideSnapshot): void {
  const current = ride().finish;
  if (current?.phase === 'done') return;
  const remaining = engine ? engine.route.totalDistance - snap.distance : Number.POSITIVE_INFINITY;
  if (snap.status === 'riding' && remaining > 0 && remaining <= APPROACH_M) {
    const rounded = Math.max(10, Math.round(remaining / 10) * 10);
    if (current?.phase !== 'approaching' || current.remainingM !== rounded) {
      ride().setFinish({ phase: 'approaching', remainingM: rounded });
    }
  } else if (current?.phase === 'approaching') {
    ride().setFinish(null);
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
  clearFinish();
  engine = newEngine(route);
  ride().setRoute(route, engine.snapshot);
  return true;
}

export function unloadRoute(): void {
  if (engine && (engine.snapshot.status === 'riding' || engine.snapshot.status === 'paused')) return;
  clearFinish();
  engine = null;
  ride().setRoute(null, null);
}

/**
 * True when starting a new ride would replace a recorded ride that was never
 * downloaded (only one ride is kept in the browser).
 */
export function wouldReplaceUnsavedRide(): boolean {
  // A ?start= test ride isn't recorded, so it replaces nothing.
  if (devStartMetres() !== null) return false;
  const status = engine?.snapshot.status;
  const startsNew = status === 'ready' || status === 'finished';
  // A ride saved to the account is safe even if it was never downloaded.
  return startsNew && lastRideUnsaved(lastRecording ? summarize(lastRecording) : null);
}

/**
 * Starts, or resumes, the ride. `auto` means pedalling triggered it: a resume
 * then doesn't pop the full-screen view open again if the rider closed it.
 */
export function startRide(opts: { auto?: boolean } = {}): void {
  if (!engine) return;
  const now = Date.now();
  const status = engine.snapshot.status;
  clearFinish();
  ride().setAutoPaused(false);
  if (status === 'finished') engine = newEngine(engine.route);
  const resuming = status === 'paused';
  ride().setResumedAt(null);
  if (!resuming) {
    // A new ride replaces any ride saved from an earlier page load.
    forgetSavedRide();
    // Dev aid: ?start=<metres> begins a test ride part-way along the route.
    const devStart = devStartMetres();
    testStartM = null;
    if (devStart !== null) {
      engine.placeAt(devStart);
      testStartM = engine.snapshot.distance;
    }
  }
  if (resuming && recorder) {
    recorder.resume(now);
  } else if (resuming) {
    // A paused test ride has no recorder: nothing to resume.
  } else {
    // A test ride is not recorded: the last real ride stays as it was.
    recorder = testStartM === null ? new RideRecorder(engine.route.name, now) : null;
    samplesSinceSave = 0;
    // A new ride gets a fresh alert; resuming after a pause keeps the old one.
    climbAlert = createClimbAlert(engine.route, { gradeScale: () => ride().difficulty });
  }
  engine.start(now);
  persistRideState();
  if (!(opts.auto && status === 'paused')) openRideView();
  lastSentGrade = null;
  startTicking();
  void holdScreenOn();
  publish(engine.snapshot);
}

/** Pauses the clock and puts the trainer on a flat road so restarting isn't a wall. */
export function pauseRide(opts: { auto?: boolean } = {}): void {
  if (!engine) return;
  tick();
  if (engine.snapshot.status !== 'riding') return; // tick() may have reached the finish
  engine.pause();
  ride().setAutoPaused(opts.auto === true);
  recorder?.pause(Date.now());
  persist();
  persistRideState();
  lastSentGrade = 0;
  setRouteGrade(0);
  releaseScreen();
  publish(engine.snapshot);
}

/**
 * Ends the ride now. Also what "Stop now" on the finish banner does, so the
 * banner's countdown is skipped.
 */
export function finishRide(): void {
  if (!engine) return;
  if (ride().finish?.phase === 'done') {
    dismissFinish();
    return;
  }
  tick(); // may reach the end of the route and open the banner
  if (ride().finish?.phase === 'done') {
    dismissFinish();
    return;
  }
  engine.finish();
  stopRide();
}

/** Stops recording, hands the trainer back and saves. Leaves the view as it is. */
function endRecording(): void {
  recorder?.finish(Date.now());
  persist();
  recorder = null;
  climbAlert = null;
  forgetSavedRide();
  ride().setResumedAt(null);
  stopTicking();
  lastSentGrade = null;
  ride().setAutoPaused(false);
  // Hand the trainer back: 'off' sets a flat road and stops sending grades.
  setControlMode('off');
  if (engine) ride().setRide(engine.snapshot);
}

/** An ended ride (End ride, or no way to continue): back to the page, where it can be downloaded. */
function stopRide(): void {
  endRecording();
  ride().setFinish(null);
  closeRideView();
  releaseScreen();
}

/**
 * The rider crossed the finish line. The ride is complete now (recording
 * stopped, ride saved, trainer flat so they can ease off) but the view stays
 * open with a banner of the ride's numbers, closing after a short countdown
 * instead of vanishing mid-pedal.
 */
function completeRide(): void {
  const snap = engine?.snapshot;
  endRecording();
  if (!engine || !snap) return;
  const hours = snap.movingMs / 3_600_000;
  // A ?start= test ride counts only what was ridden, not the jump to its start.
  const ridden = snap.distance - (testStartM ?? 0);
  const summary: FinishSummary = {
    routeName: engine.route.name,
    distanceM: ridden,
    movingMs: snap.movingMs,
    avgPowerW: snap.movingMs > 0 ? snap.energyJ / (snap.movingMs / 1000) : 0,
    avgSpeedKmh: hours > 0 ? ridden / 1000 / hours : 0,
    climbedM: snap.climbed,
  };
  ride().setFinish({ phase: 'done', endsAt: Date.now() + FINISH_COUNTDOWN_MS, summary });
  if (finishTimer) clearTimeout(finishTimer);
  finishTimer = setTimeout(dismissFinish, FINISH_COUNTDOWN_MS);
  // Keep the screen awake while the banner counts down.
  void holdScreenOn();
}

function clearFinish(): void {
  if (finishTimer) clearTimeout(finishTimer);
  finishTimer = null;
  if (ride().finish !== null) ride().setFinish(null);
}

/** Closes the finish banner and the ride view. */
export function dismissFinish(): void {
  clearFinish();
  closeRideView();
  releaseScreen();
}

/** Drops the saved ride (kept from an earlier page load), here and in this browser. */
function forgetSavedRide(): void {
  savedRide = null;
  clearSavedRide();
  if (ride().resumable !== null) ride().setResumable(null);
}

/**
 * Brings back the ride that was in progress when the page was closed, for the route now loaded:
 * paused where it was, with its recording carried on (nothing invented for the time away), the
 * climb alert and difficulty as they were. The rider connects the trainer and presses Resume (or
 * pedals); the current grade is sent then, as for any resume. Solo: rooms aren't rejoined.
 * Returns false when there is nothing to resume for this route.
 */
export function resumeSavedRide(): boolean {
  const saved = savedRide;
  if (!saved || !engine || engine.snapshot.status !== 'ready') return false;
  if (!sameRoute(saved.route, engine.route) || useRoom.getState().status !== 'idle') return false;

  const plan = planResume(saved, lastRecording);
  const now = Date.now();
  // The difficulty the ride had, before the engine works out the trainer's grade for this spot.
  if (saved.difficulty !== ride().difficulty) setDifficulty(saved.difficulty);
  engine.restore(plan);

  if (plan.recording) {
    recorder = RideRecorder.continuing(plan.recording);
  } else {
    // No recording for it yet (it was under 30 s old): start one here, its timer stopped until Resume.
    recorder = new RideRecorder(engine.route.name, now);
    recorder.pause(now);
  }
  lastRecording = recorder.recording;
  samplesSinceSave = 0;
  testStartM = null;
  climbAlert = createClimbAlert(engine.route, { gradeScale: () => ride().difficulty });
  ride().setAutoPaused(false);
  ride().setResumable(null);
  ride().setResumedAt(engine.snapshot.distance);
  savedRide = null;
  persist();
  // Keep it resumable if the page is reloaded again before Resume is pressed.
  persistRideState();
  publish(engine.snapshot);
  return true;
}

/** Drops the ride that could have been resumed. Its recording stays as the last ride, to download. */
export function discardSavedRide(): void {
  forgetSavedRide();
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
