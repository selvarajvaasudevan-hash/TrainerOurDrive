import { describe, expect, it } from 'vitest';
import loopGpx from '../../tests/fixtures/sample_loop.gpx?raw';
import { parseGpx } from './gpx';
import { buildRoute, gradeAt } from './route';
import { type RouteWithWaypoints, landmarks, markers } from './routeWaypoints';
import { buildVideoIndex, distanceAtVideoTime, slopeAt, videoTimeAt } from './videoIndex';

const sampleLoop = parseGpx(loopGpx) as RouteWithWaypoints;
const index = buildVideoIndex(sampleLoop, sampleLoop.videoTimes)!;

describe('sample_loop video-sync GPX', () => {
  it('keeps a video time for every one of the 840 points, from 0 to 1620 s, never going back', () => {
    expect(sampleLoop.points).toHaveLength(840);
    const times = sampleLoop.videoTimes!;
    expect(times).toHaveLength(840);
    expect(times[0]).toBe(0);
    expect(times.at(-1)).toBe(1620);
    expect(times.every((t, i) => i === 0 || t >= times[i - 1]!)).toBe(true);
    // Distances are the app's own (haversine), not the file's sync:distance of 11,712 m.
    expect(sampleLoop.totalDistance).toBeGreaterThan(11_690);
    expect(sampleLoop.totalDistance).toBeLessThan(11_710);
  });

  it('also keeps the elapsed times from <time>, as the fallback for other videos', () => {
    expect(sampleLoop.elapsedTimes).toHaveLength(840);
    expect(sampleLoop.elapsedTimes![0]).toBe(0);
    expect(sampleLoop.elapsedTimes!.at(-1)).toBeCloseTo(1620, 3);
  });

  it('maps distance to video time and back', () => {
    expect(videoTimeAt(index, 0)).toBe(0);
    expect(videoTimeAt(index, sampleLoop.totalDistance)).toBe(1620);
    let previous = -1;
    for (let d = 0; d <= sampleLoop.totalDistance; d += 7.3) {
      const t = videoTimeAt(index, d);
      expect(t).toBeGreaterThanOrEqual(previous);
      previous = t;
      expect(distanceAtVideoTime(index, t)).toBeCloseTo(d, 3);
    }
  });

  it('clamps outside the route and the video', () => {
    expect(videoTimeAt(index, -50)).toBe(0);
    expect(videoTimeAt(index, 1e6)).toBe(1620);
    expect(distanceAtVideoTime(index, -3)).toBe(0);
    expect(distanceAtVideoTime(index, 99_999)).toBeCloseTo(sampleLoop.totalDistance, 6);
  });

  it('plays more video per metre on climbs (the camera was slow) than on descents', () => {
    const all = index.slope;
    expect(Math.min(...all)).toBeGreaterThan(0.05);
    expect(Math.max(...all)).toBeLessThan(0.34);
    const sample = (filter: (g: number) => boolean) => {
      const s: number[] = [];
      for (let d = 50; d < sampleLoop.totalDistance - 50; d += 10) if (filter(gradeAt(sampleLoop, d))) s.push(slopeAt(index, d));
      return s.reduce((a, b) => a + b, 0) / s.length;
    };
    const climb = sample((g) => g >= 6);
    const flat = sample((g) => Math.abs(g) <= 1);
    const descent = sample((g) => g <= -5);
    expect(climb).toBeGreaterThan(flat);
    expect(flat).toBeGreaterThan(descent);
  });

  it('splits waypoints into 13 distance markers and 6 landmarks with clean names', () => {
    const m = markers(sampleLoop.waypoints);
    const l = landmarks(sampleLoop.waypoints);
    expect(m).toHaveLength(13);
    expect(l.map((w) => w.name)).toEqual(['Sample Loop Circuit', 'Mühlbrook', 'Alderwick', 'Fernhollow', 'Quill', 'Tamberlane']);
    expect(m[0]).toMatchObject({ name: 'Start (0.0 km)', distance: 0 });
    expect(m[1]!.name).toBe('1 km');
    expect(m[1]!.distance).toBeCloseTo(1000, -1);
  });

  it('puts a loop’s finish marker at the end, not on the start it shares a spot with', () => {
    const finish = markers(sampleLoop.waypoints).at(-1)!;
    expect(finish.name).toBe('Finish (11.71 km)');
    expect(finish.distance).toBeCloseTo(sampleLoop.totalDistance, 0);
  });
});

describe('buildVideoIndex', () => {
  /** A straight 400 m road due east with a point every ~11 m, video times from `at(i)`. */
  function road(at: (i: number) => number) {
    const raw = Array.from({ length: 37 }, (_, i) => ({ lat: 0, lon: i * 0.0001, ele: 0, videoTime: at(i) }));
    const route = buildRoute('road', raw);
    return { route, index: buildVideoIndex(route, route.videoTimes)! };
  }

  it('holds the frame where the video stands still, without dividing by zero', () => {
    // Points 10..20 all show second 10: the camera stopped for that stretch.
    const { route, index } = road((i) => (i < 10 ? i : i <= 20 ? 10 : i - 10));
    const d10 = route.points[10]!.distance;
    const d20 = route.points[20]!.distance;
    expect(videoTimeAt(index, (d10 + d20) / 2)).toBe(10);
    expect(slopeAt(index, (d10 + d20) / 2)).toBe(0);
    // Seeking to that second lands at the start of the still stretch.
    expect(distanceAtVideoTime(index, 10)).toBeCloseTo(d10, 6);
    for (const t of [0, 3.3, 9.99, 10.01, 15, 26]) expect(Number.isFinite(distanceAtVideoTime(index, t))).toBe(true);
    expect(index.slope.every(Number.isFinite)).toBe(true);
  });

  it('smooths the slope over a few segments, so one odd point is spread out', () => {
    // Steady 0.1 s/m, except one segment that is 5× as long in time.
    const { route, index } = road((i) => (i <= 18 ? i * 1.1 : i * 1.1 + 4.4));
    const spike = slopeAt(index, route.points[18]!.distance + 5);
    const raw = 5.5 / (route.points[19]!.distance - route.points[18]!.distance);
    expect(spike).toBeGreaterThan(0.1);
    expect(spike).toBeLessThan(raw / 2);
  });

  it('refuses times that are missing, the wrong length or go backwards', () => {
    const { route } = road((i) => i);
    expect(buildVideoIndex(route, undefined)).toBeNull();
    expect(buildVideoIndex(route, [0, 1])).toBeNull();
    const backwards = route.points.map((_, i) => (i === 5 ? 1 : i));
    expect(buildVideoIndex(route, backwards)).toBeNull();
    const nan = route.points.map((_, i) => (i === 5 ? Number.NaN : i));
    expect(buildVideoIndex(route, nan)).toBeNull();
    // Times that never move would be a zero-length video.
    expect(buildVideoIndex(route, route.points.map(() => 12))).toBeNull();
  });

  it('works on the shortest route there is: two points', () => {
    const route = buildRoute('short', [
      { lat: 0, lon: 0, ele: 0, videoTime: 2 },
      { lat: 0, lon: 0.0002, ele: 0, videoTime: 6 },
    ]);
    const index = buildVideoIndex(route, route.videoTimes)!;
    const half = route.totalDistance / 2;
    expect(videoTimeAt(index, half)).toBeCloseTo(4, 6);
    expect(slopeAt(index, half)).toBeCloseTo(4 / route.totalDistance, 6);
    expect(distanceAtVideoTime(index, 4)).toBeCloseTo(half, 6);
    expect(distanceAtVideoTime(index, 0)).toBe(0); // before the video starts: the route start
  });
});
