import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import type { Route } from '@/route/route';
import { buildVideoIndex } from '@/route/videoIndex';
import { useRide } from '@/store/ride';
import { loadOffset, pickVideoTimes, routeVideoKey, saveOffset, useVideo, MAX_OFFSET_S } from '@/store/video';
import type { MapRider } from './RouteMap';
import { Tracker } from './streetGeo';
import { VideoSync } from './videoSync';

export interface RouteVideoProps {
  route: Route;
  /** My distance along the route, m. */
  distance: number;
  riding: boolean;
  /** Other riders (shown on the elevation strip; the video shows only my own position). */
  others: MapRider[];
  full?: boolean;
  /** Called when the video can't play (decode error, stalled while riding). */
  onFail?: () => void;
}

/** A video that makes no progress for this long while it should be playing has failed. */
const STALL_MS = 5000;
/** Debug readout refresh, ms. */
const DEBUG_EVERY_MS = 250;
/** Extrapolated frame time this far from currentTime is wrong (a seek just happened): use currentTime. */
const FRAME_TRUST_S = 0.5;

const DEBUG = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');

type Status = 'empty' | 'loading' | 'ready' | 'mismatch';

/**
 * After a ride was resumed from a reload: the video file can't be kept across one, so the rider
 * chooses it again, and it jumps to where the ride resumed.
 */
export function ResumedVideoHint({ resumedAtM }: { resumedAtM: number | null }) {
  if (resumedAtM === null) return null;
  return (
    <p className="small">
      Your ride was resumed at {(resumedAtM / 1000).toFixed(2)} km. A video can't be kept across a reload: choose it again
      and it will jump to that point.
    </p>
  );
}

const signed = (v: number, digits = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`;

/**
 * The route's real-road video, played in step with the ride. The rider picks the .mp4 from
 * their own computer; it is never uploaded. The video only follows the simulated distance and
 * speed (see videoSync.ts); it never drives the ride.
 *
 * Same lifecycle as Route3DStreet: live props in a ref, its own animation-frame loop, the
 * distance glided between updates, no React re-render per frame, everything torn down on unmount.
 */
export function RouteVideo({ route, distance, riding, full = false, onFail }: RouteVideoProps) {
  const key = routeVideoKey(route);
  const file = useVideo((s) => s.files[key] ?? null);
  const resumedAtM = useRide((s) => s.resumedAtM);
  const setFile = useVideo((s) => s.setFile);
  const setDuration = useVideo((s) => s.setDuration);

  const video = useRef<HTMLVideoElement>(null);
  const debugBox = useRef<HTMLPreElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const live = useRef({ distance, riding, onFail });
  live.current = { distance, riding, onFail };
  const tracker = useRef<Tracker | null>(null);
  const sync = useRef<VideoSync | null>(null);

  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('empty');
  const [message, setMessage] = useState<string | null>(null);
  const [offset, setOffset] = useState(() => loadOffset(key));
  // While riding the sync bar folds to a small button, so it doesn't sit over the road.
  const [syncOpen, setSyncOpen] = useState(false);
  useEffect(() => {
    if (riding) setSyncOpen(false);
  }, [riding]);

  // The chosen file as a blob URL, released when it changes or the view closes.
  useEffect(() => {
    if (!file) {
      setUrl(null);
      setStatus('empty');
      return;
    }
    const u = URL.createObjectURL(file);
    setUrl(u);
    setStatus('loading');
    setMessage(null);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  // A different route: its own offset.
  useEffect(() => setOffset(loadOffset(key)), [key]);

  // Fresh position from the app: update the glide.
  useEffect(() => {
    const now = Date.now();
    if (!tracker.current) tracker.current = new Tracker(distance, now);
    tracker.current.set(distance, now);
    if (!riding) tracker.current.stop();
  }, [distance, riding]);

  // Riding (re)starts: jump to the right frame once.
  useEffect(() => {
    if (riding) sync.current?.forceSeek();
  }, [riding]);

  useEffect(() => {
    if (sync.current) sync.current.offset = offset;
    saveOffset(key, offset);
  }, [key, offset]);

  const onMetadata = () => {
    const v = video.current;
    if (!v) return;
    const picked = pickVideoTimes(route, v.duration);
    if ('error' in picked) {
      sync.current = null;
      setMessage(picked.error);
      setStatus('mismatch');
      return;
    }
    const index = buildVideoIndex(route, picked.times);
    if (!index) {
      sync.current = null;
      setMessage("This GPX's video timing can't be used (it goes backwards or never moves).");
      setStatus('mismatch');
      return;
    }
    const s = new VideoSync(index);
    s.offset = offset;
    sync.current = s;
    setDuration(key, v.duration);
    setMessage(null);
    setStatus('ready');
  };

  // The sync loop: runs while a usable video is loaded.
  useEffect(() => {
    const v = video.current;
    const s = sync.current;
    if (status !== 'ready' || !v || !s) return;
    v.muted = true; // React doesn't always reflect the muted attribute

    let raf = 0;
    let failed = false;
    // Presented frames, from requestVideoFrameCallback where the browser has it.
    let frameMedia: number | null = null;
    let frameWall = 0;
    let presented = 0;
    let frameHandle = 0;
    const hasFrameCallback = 'requestVideoFrameCallback' in v;
    const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
      frameMedia = meta.mediaTime;
      frameWall = performance.now();
      presented = meta.presentedFrames;
      frameHandle = v.requestVideoFrameCallback(onFrame);
    };
    if (hasFrameCallback) frameHandle = v.requestVideoFrameCallback(onFrame);

    // Stall watch and debug counters.
    let lastProgressAt = performance.now();
    let lastCurrent = v.currentTime;
    let debugAt = 0;
    let fpsAt = performance.now();
    let fpsPresented = presented;
    let loops = 0;
    let videoFps = 0;
    let screenFps = 0;

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') v.pause();
      else {
        s.forceSeek();
        lastProgressAt = performance.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const wall = Date.now();
      const { distance: d0, riding: isRiding } = live.current;
      const t = tracker.current;
      const d = Math.min(route.totalDistance, Math.max(0, isRiding && t ? t.at(wall) : d0));
      // The engine's own speed (not a guess from distance updates), read without a re-render.
      const speed = isRiding ? (useRide.getState().ride?.speed ?? t?.speed() ?? 0) : 0;

      // What's on screen: the last presented frame, carried forward at the playback rate.
      let actual = v.currentTime;
      if (frameMedia !== null && !v.paused && !v.seeking) {
        const carried = frameMedia + ((now - frameWall) / 1000) * v.playbackRate;
        if (Math.abs(carried - v.currentTime) <= FRAME_TRUST_S) actual = carried;
      }

      const cmd = s.update({ now: wall, distance: d, speed, riding: isRiding, actual, seeking: v.seeking, duration: v.duration });
      if (cmd.seekTo !== null) v.currentTime = cmd.seekTo;
      if (cmd.play) {
        if (Math.abs(v.playbackRate - cmd.rate) >= 0.02) v.playbackRate = cmd.rate;
        if (v.paused) void v.play().catch(() => undefined);
      } else if (!v.paused) {
        v.pause();
      }

      // A video that should be moving but isn't, for 5 s, has stalled.
      if (isRiding && cmd.play && !v.paused && !v.seeking) {
        if (v.currentTime !== lastCurrent) {
          lastCurrent = v.currentTime;
          lastProgressAt = now;
        } else if (!failed && now - lastProgressAt > STALL_MS) {
          failed = true;
          live.current.onFail?.();
        }
      } else {
        lastCurrent = v.currentTime;
        lastProgressAt = now;
      }

      if (DEBUG && debugBox.current) {
        loops++;
        if (now - fpsAt >= 1000) {
          const secs = (now - fpsAt) / 1000;
          videoFps = hasFrameCallback ? (presented - fpsPresented) / secs : Number.NaN;
          screenFps = loops / secs;
          fpsPresented = presented;
          loops = 0;
          fpsAt = now;
        }
        if (now - debugAt >= DEBUG_EVERY_MS) {
          debugAt = now;
          const dropped = v.getVideoPlaybackQuality?.().droppedVideoFrames ?? 0;
          debugBox.current.textContent =
            `drift  ${signed(cmd.drift, 2)} s\n` +
            `rate   ${cmd.play ? `${v.playbackRate.toFixed(2)}×` : 'paused'}\n` +
            `fps    video ${Number.isNaN(videoFps) ? 'n/a' : videoFps.toFixed(1)} · screen ${screenFps.toFixed(0)}\n` +
            `drop   ${dropped} frames · ${v.videoWidth}×${v.videoHeight}\n` +
            `video  ${actual.toFixed(2)} / target ${cmd.target.toFixed(2)} s\n` +
            `ride   ${d.toFixed(0)} m · ${(speed * 3.6).toFixed(1)} km/h`;
        }
      }
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      if (hasFrameCallback) v.cancelVideoFrameCallback(frameHandle);
      document.removeEventListener('visibilitychange', onVisibility);
      v.pause();
    };
  }, [status, route]);

  const choose = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ''; // let the same file be picked again
    if (f) setFile(key, f);
  };

  const nudge = (by: number) =>
    setOffset((o) => Math.max(-MAX_OFFSET_S, Math.min(MAX_OFFSET_S, Math.round((o + by) * 10) / 10)));

  return (
    <div className={full ? 'route-video route-video--full' : 'route-video'}>
      {url && (
        <video
          ref={video}
          className="route-video__video"
          src={url}
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          disableRemotePlayback
          onLoadedMetadata={onMetadata}
          onError={() => {
            // A file that can't be decoded: fall back to another view.
            if (url) live.current.onFail?.();
          }}
        />
      )}

      {status !== 'ready' && (
        <div className="route-video__pick">
          {status === 'loading' ? (
            <p>Opening the video…</p>
          ) : (
            <>
              <p>
                Choose the <strong>.mp4</strong> that belongs to <strong>{route.name}</strong>. It is played from this
                computer and never uploaded.
              </p>
              {status === 'empty' && <ResumedVideoHint resumedAtM={resumedAtM} />}
              {message && <p className="device-card__error" role="alert">{message}</p>}
              <button type="button" className="btn" onClick={() => picker.current?.click()}>
                {status === 'mismatch' ? 'Choose another video file' : 'Choose video file'}
              </button>
            </>
          )}
        </div>
      )}

      {status === 'ready' && riding && !syncOpen && (
        <button
          type="button"
          className="btn btn--secondary route-video__sync-toggle"
          onClick={() => setSyncOpen(true)}
          title="Line the video up with the ride"
        >
          Sync {signed(offset)} s
        </button>
      )}

      {status === 'ready' && (!riding || syncOpen) && (
        <div className="route-video__controls" role="group" aria-label="Video sync">
          <span className="route-video__label">Sync</span>
          <button type="button" className="btn btn--secondary" onClick={() => nudge(-0.5)} aria-label="Video 0.5 s earlier">
            −0.5
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => nudge(-0.1)} aria-label="Video 0.1 s earlier">
            −0.1
          </button>
          <button
            type="button"
            className="route-video__offset"
            title="Video offset: positive shows footage further ahead. Click to reset."
            onClick={() => setOffset(0)}
          >
            {signed(offset)} s
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => nudge(0.1)} aria-label="Video 0.1 s later">
            +0.1
          </button>
          <button type="button" className="btn btn--secondary" onClick={() => nudge(0.5)} aria-label="Video 0.5 s later">
            +0.5
          </button>
          {riding ? (
            <button type="button" className="btn btn--secondary" onClick={() => setSyncOpen(false)}>
              Done
            </button>
          ) : (
            <button type="button" className="btn btn--secondary" onClick={() => picker.current?.click()}>
              Change video
            </button>
          )}
        </div>
      )}

      {DEBUG && status === 'ready' && <pre ref={debugBox} className="route-video__debug" aria-hidden="true" />}

      <input ref={picker} type="file" accept="video/mp4" hidden onChange={choose} />
    </div>
  );
}
