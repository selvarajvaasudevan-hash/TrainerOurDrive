import { create } from 'zustand';
import type { Route } from '@/route/route';

/**
 * The route video each rider picked from their own computer, kept in memory only (never
 * uploaded, never saved) so switching views or opening the full-screen view doesn't lose it.
 * A reload forgets it and the rider picks it again.
 */

/**
 * Identifies a GPX across loads (name, point count, length). A room's route carries the key of
 * the local GPX its timing came from, so the rider's video and offset follow them into the room.
 */
export function routeVideoKey(route: Route): string {
  return route.videoKey ?? `${route.name}|${route.points.length}|${Math.round(route.totalDistance)}`;
}

/** The GPX is timed for a video (sync:videoTime): the Video view is offered straight away. */
export const hasVideoTiming = (route: Route): boolean => Boolean(route.videoTimes);

/**
 * A recorded GPX (timestamps, no sync:videoTime): a video can be added if its length matches
 * the recording. Until one is, the Video view isn't offered.
 */
export const canAddRecordedVideo = (route: Route): boolean => !route.videoTimes && Boolean(route.elapsedTimes);

/** The Video view is offered: a sync GPX, or a recorded one with a matching video added. */
export const videoModeAvailable = (route: Route, file: File | null | undefined): boolean =>
  hasVideoTiming(route) || (canAddRecordedVideo(route) && Boolean(file));

interface VideoState {
  files: Record<string, File>;
  /** Length of each accepted video, s, by route key (for the room's route fingerprint). */
  durations: Record<string, number>;
  /**
   * The last route loaded from a GPX file on this computer, before any room thinned it. Joining
   * or creating a room re-attaches its video timing and markers to the room's route.
   */
  local: Route | null;
  setFile(key: string, file: File | null): void;
  setDuration(key: string, seconds: number): void;
  setLocal(route: Route | null): void;
}

export const useVideo = create<VideoState>()((set) => ({
  files: {},
  durations: {},
  local: null,
  setFile: (key, file) =>
    set((s) => {
      const files = { ...s.files };
      const durations = { ...s.durations };
      if (file) files[key] = file;
      else delete files[key];
      // A new file's length is measured again when it loads.
      delete durations[key];
      return { files, durations };
    }),
  setDuration: (key, seconds) => set((s) => ({ durations: { ...s.durations, [key]: seconds } })),
  setLocal: (local) => set({ local }),
}));

/** Reads a video file's length without playing it, s. Rejects files the browser can't open. */
export function probeVideoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    const done = () => {
      v.onloadedmetadata = null;
      v.onerror = null;
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    };
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => {
      const d = v.duration;
      done();
      resolve(d);
    };
    v.onerror = () => {
      done();
      reject(new Error("This browser can't open that video file."));
    };
    v.src = url;
  });
}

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
