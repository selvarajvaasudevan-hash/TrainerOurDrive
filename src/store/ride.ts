import { create } from 'zustand';
import type { RecordingSummary } from '@/record/recording';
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
  setLastRide: (lastRide) => set({ lastRide }),
  setRoute: (route, ride) => set({ route, ride, routeError: null }),
  setRide: (ride) => set({ ride }),
  setDifficulty: (difficulty) => set({ difficulty }),
  setRouteError: (routeError) => set({ routeError }),
}));

/** True while a ride is in progress (riding or paused), when the route owns the trainer's grade. */
export const rideInProgress = (ride: RideSnapshot | null): boolean =>
  ride?.status === 'riding' || ride?.status === 'paused';
