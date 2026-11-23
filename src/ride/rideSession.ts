import { STALE_AFTER_MS } from '@/config';
import { setControlMode, setRouteGrade } from '@/ble/devices';
import { useLive } from '@/store/live';
import { saveDifficulty, useRide } from '@/store/ride';
import type { Route } from '@/route/route';
import { physicsParams } from './physics';
import { RideEngine, type RideSnapshot } from './rideEngine';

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

const live = () => useLive.getState();
const ride = () => useRide.getState();

function currentPower(now: number): number {
  const p = live().power;
  return p && now - p.at <= STALE_AFTER_MS ? p.value : 0;
}

function tick(): void {
  if (!engine) return;
  const now = Date.now();
  const before = engine.snapshot.status;
  const snap = engine.tick(now, currentPower(now));
  publish(snap);
  if (before === 'riding' && snap.status === 'finished') stopRide();
}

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

/** Loads a route ready to ride, replacing any ride not in progress. */
export function loadRoute(route: Route): void {
  if (engine && (engine.snapshot.status === 'riding' || engine.snapshot.status === 'paused')) return;
  engine = newEngine(route);
  ride().setRoute(route, engine.snapshot);
}

export function unloadRoute(): void {
  if (engine && (engine.snapshot.status === 'riding' || engine.snapshot.status === 'paused')) return;
  engine = null;
  ride().setRoute(null, null);
}

export function startRide(): void {
  if (!engine) return;
  if (engine.snapshot.status === 'finished') {
    engine = newEngine(engine.route);
  }
  engine.start(Date.now());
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
  stopTicking();
  releaseScreen();
  lastSentGrade = null;
  // Hand the trainer back: 'off' sets a flat road and stops sending grades.
  setControlMode('off');
  if (engine) ride().setRide(engine.snapshot);
}

export function setDifficulty(difficulty: number): void {
  ride().setDifficulty(difficulty);
  saveDifficulty(difficulty);
  if (!engine) return;
  engine.setDifficulty(difficulty);
  publish(engine.snapshot);
}
