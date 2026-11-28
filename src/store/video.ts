import { create } from 'zustand';
import type { Route } from '@/route/route';

/**
 * The route video each rider picked from their own computer, kept in memory only (never
 * uploaded, never saved) so switching views or opening the full-screen view doesn't lose it.
 * A reload forgets it and the rider picks it again.
 */

/** Identifies a route across loads of the same GPX (name, point count, length). */
export function routeVideoKey(route: Route): string {
  return `${route.name}|${route.points.length}|${Math.round(route.totalDistance)}`;
}

/** The route has per-point times a video could follow (sync:videoTime, or recorded <time>). */
export const hasVideoTiming = (route: Route): boolean => Boolean(route.videoTimes ?? route.elapsedTimes);

interface VideoState {
  files: Record<string, File>;
  setFile(key: string, file: File | null): void;
}

export const useVideo = create<VideoState>()((set) => ({
  files: {},
  setFile: (key, file) =>
    set((s) => {
      const files = { ...s.files };
      if (file) files[key] = file;
      else delete files[key];
      return { files };
    }),
}));

const OFFSET_KEY = 'trainerourdrive.videoOffset.';
/** The offset control's range, s. */
export const MAX_OFFSET_S = 30;

export function loadOffset(key: string): number {
  try {
    const v = Number(globalThis.localStorage?.getItem(OFFSET_KEY + key));
    return Number.isFinite(v) ? Math.max(-MAX_OFFSET_S, Math.min(MAX_OFFSET_S, v)) : 0;
  } catch {
    return 0;
  }
}

export function saveOffset(key: string, offset: number): void {
  try {
    if (offset === 0) globalThis.localStorage?.removeItem(OFFSET_KEY + key);
    else globalThis.localStorage?.setItem(OFFSET_KEY + key, String(offset));
  } catch {
    // Not saved; it still applies for this visit.
  }
}

/**
 * Which per-point times to follow for a video of `durationS` seconds, or why none fit.
 * sync:videoTime must match the video's length within 2 %; recorded <time> is used only when
 * it does (a video recorded with the GPX).
 */
export function pickVideoTimes(
  route: Route,
  durationS: number,
): { times: number[]; source: 'sync' | 'recorded' } | { error: string } {
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  const near = (expected: number) => expected > 0 && Math.abs(durationS - expected) <= expected * 0.02;
  if (!Number.isFinite(durationS) || durationS <= 0) return { error: "This file has no length; it isn't a playable video." };
  if (route.videoTimes) {
    const expected = route.videoTimes.at(-1)!;
    return near(expected)
      ? { times: route.videoTimes, source: 'sync' }
      : { error: `This video is ${fmt(durationS)} long, but the GPX is timed for a ${fmt(expected)} video. Choose the video that belongs to this GPX.` };
  }
  if (route.elapsedTimes) {
    const expected = route.elapsedTimes.at(-1)!;
    return near(expected)
      ? { times: route.elapsedTimes, source: 'recorded' }
      : {
          error: `This GPX has no video timing, and the video (${fmt(durationS)}) doesn't match the recorded ride (${fmt(expected)}), so they can't be lined up.`,
        };
  }
  return { error: 'This GPX has no timing to follow a video with.' };
}
