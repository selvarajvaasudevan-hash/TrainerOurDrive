import { describe, expect, it } from 'vitest';
import arnbachGpx from '../../tests/fixtures/DE_Arnbach.gpx?raw';
import { parseGpx } from '@/route/gpx';
import { buildRoute } from '@/route/route';
import { buildVideoIndex, slopeAt, videoTimeAt } from '@/route/videoIndex';
import { SYNC, type SyncInput, VideoSync } from './videoSync';

/** A straight 1 km road; the video runs 0.1 s per metre (36 km/h when filmed), 100 s long. */
const route = buildRoute(
  'road',
  Array.from({ length: 101 }, (_, i) => ({ lat: 0, lon: i * 0.0000898, ele: 0, videoTime: i })),
);
const index = buildVideoIndex(route, route.videoTimes)!;
const SLOPE = slopeAt(index, 500);

const input = (over: Partial<SyncInput>): SyncInput => ({
  now: 10_000,
  distance: 500,
  speed: 10,
  riding: true,
  actual: videoTimeAt(index, 500),
  seeking: false,
  duration: 100,
  ...over,
});

/** A sync that has already done its start-up seek. */
function started(): VideoSync {
  const s = new VideoSync(index);
  s.update(input({ now: 0 }));
  return s;
}

describe('VideoSync', () => {
  it('seeks once when it starts, to the frame for the rider’s distance', () => {
    const s = new VideoSync(index);
    const c = s.update(input({ actual: 0 }));
    expect(c.seekTo).toBeCloseTo(videoTimeAt(index, 500), 6);
    expect(s.update(input({ now: 10_100, actual: c.seekTo! })).seekTo).toBeNull();
  });

  it('plays at rider speed × seconds-per-metre when in step', () => {
    const c = started().update(input({}));
    expect(c.play).toBe(true);
    expect(c.seekTo).toBeNull();
    expect(c.rate).toBeCloseTo(10 * SLOPE, 2);
  });

  it('speeds up when the video is behind and slows when it is ahead, within 0.1–4', () => {
    const t = videoTimeAt(index, 500);
    const behind = started().update(input({ actual: t - 1 }));
    const ahead = started().update(input({ actual: t + 0.5 }));
    expect(behind.rate).toBeCloseTo(10 * SLOPE + SYNC.K, 2);
    expect(ahead.rate).toBeCloseTo(10 * SLOPE - SYNC.K * 0.5, 2);
    expect(started().update(input({ speed: 25, actual: t - 1.4 })).rate).toBeLessThanOrEqual(SYNC.MAX_RATE);
  });

  it('jumps only when more than 1.5 s off, at most every 2 s, and never mid-seek', () => {
    const s = started(); // seeked at now = 0
    const t = videoTimeAt(index, 500);
    expect(s.update(input({ now: 1000, actual: t - 3 })).seekTo).toBeNull(); // too soon
    expect(s.update(input({ now: 2500, actual: t - 3, seeking: true })).seekTo).toBeNull();
    expect(s.update(input({ now: 2600, actual: t - 3 })).seekTo).toBeCloseTo(t, 6);
    expect(s.update(input({ now: 3000, actual: t - 3 })).seekTo).toBeNull(); // throttled again
    expect(s.update(input({ now: 9000, actual: t - 1.4 })).seekTo).toBeNull(); // close enough to catch up
  });

  it('pauses instead of crawling when the rider stops or the ride is paused', () => {
    expect(started().update(input({ speed: 0 })).play).toBe(false);
    expect(started().update(input({ speed: 0.05 })).play).toBe(false);
    expect(started().update(input({ riding: false })).play).toBe(false);
  });

  it('waits rather than playing at the 0.1 floor when the video is ahead of a slow rider', () => {
    const s = started();
    const t = videoTimeAt(index, 500);
    // 0.5 m/s × 0.1 s/m = 0.05 base, video 0.5 s ahead: the formula says negative.
    expect(s.update(input({ speed: 0.5, actual: t + 0.5 })).play).toBe(false);
    // Hysteresis: it restarts only once the rate needed is clearly above the floor.
    expect(s.update(input({ speed: 1.2, actual: t })).play).toBe(false); // 0.12 < 0.15
    expect(s.update(input({ speed: 2, actual: t })).play).toBe(true); // 0.2
  });

  it('holds the exact frame while not riding, so offset changes show at once', () => {
    const s = started();
    const t = videoTimeAt(index, 500);
    s.offset = 0.3;
    const c = s.update(input({ now: 5000, riding: false, actual: t }));
    expect(c.play).toBe(false);
    expect(c.seekTo).toBeCloseTo(t + 0.3, 6);
  });

  it('adds the offset to the target and keeps it within the video', () => {
    const s = started();
    s.offset = -2;
    expect(s.update(input({})).target).toBeCloseTo(videoTimeAt(index, 500) - 2, 6);
    s.offset = 0;
    expect(s.update(input({ distance: -10 })).target).toBe(0);
    expect(s.update(input({ distance: 5000 })).target).toBeCloseTo(99.95, 6);
  });

  it('stops at the end of the video', () => {
    const c = started().update(input({ distance: route.totalDistance, actual: 99.96 }));
    expect(c.play).toBe(false);
  });

  it('forceSeek jumps on the next update (e.g. the tab became visible again)', () => {
    const s = started();
    const t = videoTimeAt(index, 500);
    s.forceSeek();
    expect(s.update(input({ now: 100, actual: t - 0.2 })).seekTo).toBeCloseTo(t, 6);
  });
});

describe('VideoSync on DE_Arnbach, simulated', () => {
  /**
   * A video player that plays at the commanded rate and takes 150 ms to complete a seek, ridden
   * by a rider whose speed changes (sprints, a stop, a climb crawl), at 60 frames a second.
   */
  function ride(speedAt: (t: number) => number, seconds: number) {
    const r = parseGpx(arnbachGpx);
    const ix = buildVideoIndex(r, r.videoTimes)!;
    const sync = new VideoSync(ix);
    let distance = 300;
    let video = 0;
    let seekDoneAt = -1;
    let seekTarget = 0;
    let worst = 0;
    let seeks = 0;
    const dt = 1 / 60;
    for (let t = 0; t < seconds; t += dt) {
      const now = t * 1000;
      const speed = speedAt(t);
      distance += speed * dt;
      const seeking = now < seekDoneAt;
      if (!seeking && seekDoneAt >= 0) {
        video = seekTarget;
        seekDoneAt = -1;
      }
      const c = sync.update({ now, distance, speed, riding: true, actual: video, seeking, duration: 1668 });
      if (c.seekTo !== null) {
        seeks++;
        seekTarget = c.seekTo;
        seekDoneAt = now + 150;
      } else if (c.play && !seeking) {
        video += c.rate * dt;
      }
      // Skip the first seconds (start-up seek) when measuring the steady drift.
      if (t > 3 && !seeking) worst = Math.max(worst, Math.abs(videoTimeAt(ix, distance) - video));
    }
    return { worst, seeks };
  }

  it('stays within 0.5 s through steady riding, sprints and stops', () => {
    const speed = (t: number) => {
      if (t < 60) return 8; // steady
      if (t < 75) return 14; // sprint
      if (t < 90) return 0; // stop at a junction
      if (t < 120) return 3; // crawling up a climb
      return 9;
    };
    const { worst, seeks } = ride(speed, 180);
    expect(worst).toBeLessThan(0.5);
    expect(seeks).toBe(1); // only the start-up seek: catching up by rate was enough
  });
});
