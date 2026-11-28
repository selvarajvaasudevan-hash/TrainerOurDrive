import { type VideoIndex, slopeAt, videoTimeAt } from '@/route/videoIndex';

/**
 * Keeps a route video in step with the ride. Pure: given where the rider is and what the video
 * shows, it says whether to play, how fast, and whether to jump. The video never drives the
 * ride; it only follows the simulated distance and speed.
 *
 * Each frame:
 *   target = videoTimeAt(distance) + offset
 *   base   = rider speed × video seconds per metre here
 *   rate   = clamp(base + K × (target − actual), 0.1, 4)
 * A hard seek happens only when the video is more than 1.5 s off, at most every 2 s, and
 * never while a seek is still running. A rider who has stopped (or a paused ride) pauses the
 * video instead of crawling it at a tiny rate.
 */
export const SYNC = {
  /** Catch-up gain: seconds of rate correction per second of drift. */
  K: 0.5,
  MIN_RATE: 0.1,
  MAX_RATE: 4,
  /** A rate this low or below pauses instead; playback restarts at RESUME_RATE (hysteresis). */
  RESUME_RATE: 0.15,
  /** Off by more than this, s: jump instead of catching up. */
  SEEK_DRIFT_S: 1.5,
  /** At most one corrective jump per this many ms while riding. */
  SEEK_EVERY_MS: 2000,
  /** Rider slower than this, m/s, counts as stopped. */
  STOP_SPEED_MPS: 0.1,
  /** While not riding the frame should match exactly: jump when off by more than a frame. */
  HOLD_DRIFT_S: 1 / 25,
  /** …but no more often than this, ms (offset buttons pressed in quick succession). */
  HOLD_SEEK_EVERY_MS: 250,
} as const;

export interface SyncInput {
  /** Wall clock, ms. */
  now: number;
  /** Rider's distance along the route, m. */
  distance: number;
  /** Rider's simulated speed, m/s. */
  speed: number;
  /** The ride is under way (not ready, paused or finished). */
  riding: boolean;
  /** Video time on screen, s. */
  actual: number;
  /** A seek is still in progress. */
  seeking: boolean;
  /** Video length, s. */
  duration: number;
}

export interface SyncCommand {
  /** Where the video should be, s. */
  target: number;
  /** target − actual, s: positive when the video is behind the rider. */
  drift: number;
  /** The video should be playing. */
  play: boolean;
  /** Playback rate to use while playing. */
  rate: number;
  /** Jump here now, s; null for no jump. */
  seekTo: number | null;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export class VideoSync {
  /** Seconds added to every target, to line the footage up by eye (the offset control). */
  offset = 0;
  private lastSeekAt = Number.NEGATIVE_INFINITY;
  private forced = true; // seek once on start
  private playing = false;

  constructor(private readonly index: VideoIndex) {}

  /** Jump to the right frame on the next update (start, tab visible again, offset change). */
  forceSeek(): void {
    this.forced = true;
  }

  update(i: SyncInput): SyncCommand {
    const end = Math.max(0, i.duration - 0.05);
    const target = clamp(videoTimeAt(this.index, i.distance) + this.offset, 0, end);
    const drift = target - i.actual;
    const moving = i.riding && i.speed >= SYNC.STOP_SPEED_MPS;

    let seekTo: number | null = null;
    if (!i.seeking) {
      const due = moving
        ? Math.abs(drift) > SYNC.SEEK_DRIFT_S && i.now - this.lastSeekAt >= SYNC.SEEK_EVERY_MS
        : Math.abs(drift) > SYNC.HOLD_DRIFT_S && i.now - this.lastSeekAt >= SYNC.HOLD_SEEK_EVERY_MS;
      if (this.forced || due) {
        seekTo = target;
        this.forced = false;
        this.lastSeekAt = i.now;
      }
    }

    const base = i.speed * slopeAt(this.index, i.distance);
    // Right after a jump the actual time is stale: steer by the base rate alone.
    const raw = base + SYNC.K * (seekTo === null ? drift : 0);
    const atEnd = i.actual >= end && target >= end;
    const play = moving && !atEnd && raw >= (this.playing ? SYNC.MIN_RATE : SYNC.RESUME_RATE);
    this.playing = play;
    const rate = Math.round(clamp(raw, SYNC.MIN_RATE, SYNC.MAX_RATE) * 100) / 100;
    return { target, drift, play, rate, seekTo };
  }
}
