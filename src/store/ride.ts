import { create } from 'zustand';
import type { RecordingSummary } from '@/record/recording';
import type { ResumableRide } from '@/ride/resume';
import type { RideSnapshot } from '@/ride/rideEngine';
import type { Route } from '@/route/route';

const DIFFICULTY_KEY = 'trainerourdrive.difficulty';
export const DEFAULT_DIFFICULTY = 0.5;

function loadDifficulty(): number {
  try {
    const v = Number(globalThis.localStorage?.getItem(DIFFICULTY_KEY));
    return v > 0 && v <= 1 ? v : DEFAULT_DIFFICULTY;
  } catch {
    return DEFAULT_DIFFICULTY;
  }
}

const AUTO_START_KEY = 'trainerourdrive.autostart';

/** Start and pause by pedalling. On unless the rider switched it off. */
function loadAutoStart(): boolean {
  try {
    return globalThis.localStorage?.getItem(AUTO_START_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveAutoStart(on: boolean): void {
  try {
    globalThis.localStorage?.setItem(AUTO_START_KEY, on ? 'on' : 'off');
  } catch {
    // Not saved; it still applies for this visit.
  }
}

/** What the rider has done over the line, kept for the finish banner. */
export interface FinishSummary {
  routeName: string;
  distanceM: number;
  movingMs: number;
  avgPowerW: number;
  avgSpeedKmh: number;
  climbedM: number;
}

/** The end of the route: getting close, then done (with a countdown until the ride view closes). */
export type FinishState =
  | { phase: 'approaching'; remainingM: number }
  | { phase: 'done'; endsAt: number; summary: FinishSummary };

export function saveDifficulty(v: number): void {
  try {
    globalThis.localStorage?.setItem(DIFFICULTY_KEY, String(v));
  } catch {
    // Not saved; it still applies for this visit.
  }
}

interface RideState {
  route: Route | null;
  ride: RideSnapshot | null;
  /** 0–1: share of the route grade the trainer feels. */
  difficulty: number;
  /** Problem loading a GPX file. */
  routeError: string | null;
  /** The latest recorded ride kept in this browser, for download. */
  lastRide: RecordingSummary | null;
  /** The full-screen ride view is showing. */
  viewOpen: boolean;
  setViewOpen(viewOpen: boolean): void;
  /** The finish banner, from 200 m out until the countdown after the line ends. */
  finish: FinishState | null;
  setFinish(finish: FinishState | null): void;
  /** Starting and pausing by pedalling is switched on. */
  autoStart: boolean;
  setAutoStart(on: boolean): void;
  /** The ride was paused because the rider stopped pedalling (not by the Pause button). */
  autoPaused: boolean;
  setAutoPaused(on: boolean): void;
  /** A ride that was in progress when the page was last closed, which can be resumed. */
  resumable: ResumableRide | null;
  setResumable(resumable: ResumableRide | null): void;
  /** Where the ride was resumed after a reload, m, until it is under way again; null otherwise. */
  resumedAtM: number | null;
  setResumedAt(distance: number | null): void;
  setLastRide(lastRide: RecordingSummary | null): void;
  setRoute(route: Route | null, ride: RideSnapshot | null): void;
  setRide(ride: RideSnapshot): void;
  setDifficulty(difficulty: number): void;
  setRouteError(error: string | null): void;
}

export const useRide = create<RideState>()((set) => ({
  route: null,
  ride: null,
  difficulty: loadDifficulty(),
  routeError: null,
  lastRide: null,
  viewOpen: false,
  setViewOpen: (viewOpen) => set({ viewOpen }),
  finish: null,
  setFinish: (finish) => set({ finish }),
  autoStart: loadAutoStart(),
  setAutoStart: (autoStart) => set({ autoStart }),
  autoPaused: false,
  setAutoPaused: (autoPaused) => set({ autoPaused }),
  resumable: null,
  setResumable: (resumable) => set({ resumable }),
  resumedAtM: null,
  setResumedAt: (resumedAtM) => set({ resumedAtM }),
  setLastRide: (lastRide) => set({ lastRide }),
  setRoute: (route, ride) => set({ route, ride, routeError: null }),
  setRide: (ride) => set({ ride }),
  setDifficulty: (difficulty) => set({ difficulty }),
  setRouteError: (routeError) => set({ routeError }),
}));

/** True while a ride is in progress (riding or paused), when the route owns the trainer's grade. */
export const rideInProgress = (ride: RideSnapshot | null): boolean =>
  ride?.status === 'riding' || ride?.status === 'paused';
