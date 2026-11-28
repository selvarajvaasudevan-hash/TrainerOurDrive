import { describe, expect, it } from 'vitest';
import { parseGpx } from './gpx';
import type { RouteWithWaypoints } from './routeWaypoints';

const gpx = (body: string, extra = '') =>
  `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1"${extra}>${body}</gpx>`;

describe('parseGpx', () => {
  it('reads track points, elevation and the track name', () => {
    const r = parseGpx(
      gpx(`<metadata><name>Meta name</name></metadata>
        <trk><name>Col &amp; Valley</name><trkseg>
          <trkpt lat="45.0" lon="6.0"><ele>100</ele><time>2026-01-01T00:00:00Z</time></trkpt>
          <trkpt lat="45.001" lon="6.0"><ele>110.5</ele></trkpt>
          <trkpt lon="6.0" lat='45.002'><ele>105</ele></trkpt>
        </trkseg></trk>`),
    );
    expect(r.name).toBe('Col & Valley');
    expect(r.points.map((p) => p.ele)).toEqual([100, 110.5, 105]);
    expect(r.totalDistance).toBeGreaterThan(220);
    expect(r.totalDistance).toBeLessThan(225);
    expect(r.ascent).toBeCloseTo(10.5);
    expect(r.descent).toBeCloseTo(5.5);
  });

  it('joins multiple track segments in order', () => {
    const r = parseGpx(
      gpx(`<trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.001"/></trkseg>
        <trkseg><trkpt lat="0" lon="0.002"/></trkseg></trk>`),
    );
    expect(r.points).toHaveLength(3);
  });

  it('falls back to route points and the metadata name', () => {
    const r = parseGpx(
      gpx(`<metadata><name>Planned</name></metadata><rte>
        <rtept lat="10" lon="10"><ele>5</ele></rtept><rtept lat="10.001" lon="10"><ele>6</ele></rtept></rte>`),
    );
    expect(r.name).toBe('Planned');
    expect(r.points).toHaveLength(2);
  });

  it('accepts namespace prefixes and ignores commented-out points', () => {
    const r = parseGpx(`<g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:trk><g:trkseg>
      <g:trkpt lat="1" lon="1"><g:ele>0</g:ele></g:trkpt>
      <!-- <g:trkpt lat="50" lon="50"/> -->
      <g:trkpt lat="1.001" lon="1"><g:ele>2</g:ele></g:trkpt>
    </g:trkseg></g:trk></g:gpx>`);
    expect(r.points).toHaveLength(2);
    expect(r.totalDistance).toBeLessThan(120);
  });

  it('keeps sea-level elevation of 0 and fills missing elevation from neighbours', () => {
    const r = parseGpx(
      gpx(`<trk><trkseg>
        <trkpt lat="0" lon="0"><ele>0</ele></trkpt>
        <trkpt lat="0" lon="0.001"></trkpt>
        <trkpt lat="0" lon="0.002"><ele>10</ele></trkpt>
      </trkseg></trk>`),
    );
    expect(r.points.map((p) => p.ele)).toEqual([0, 5, 10]);
    expect(r.flat).toBe(false);
  });

  it('rides flat when the file has no elevation at all', () => {
    const r = parseGpx(gpx(`<trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.001"/></trkseg></trk>`));
    expect(r.flat).toBe(true);
    expect(r.ascent).toBe(0);
  });

  it('uses the fallback name and skips points with bad coordinates', () => {
    const r = parseGpx(
      gpx(`<trk><trkseg><trkpt lat="x" lon="0"/><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.001"/></trkseg></trk>`),
      'my-file',
    );
    expect(r.name).toBe('my-file');
    expect(r.points).toHaveLength(2);
  });

  it('rejects files that are not GPX or have too few points', () => {
    expect(() => parseGpx('<kml></kml>')).toThrow(/isn't a GPX/);
    expect(() => parseGpx(gpx('<trk><trkseg><trkpt lat="0" lon="0"/></trkseg></trk>'))).toThrow(/fewer than 2/);
    expect(() => parseGpx(gpx('<trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0"/></trkseg></trk>'))).toThrow(
      /too short/,
    );
  });
});

describe('parseGpx: per-point times for the video view', () => {
  it('leaves a plain GPX exactly as before: no video or elapsed times', () => {
    const r = parseGpx(
      gpx(`<trk><trkseg><trkpt lat="0" lon="0"><ele>1</ele></trkpt><trkpt lat="0" lon="0.001"><ele>2</ele></trkpt></trkseg></trk>`),
    );
    expect(Object.keys(r).sort()).toEqual(
      ['ascent', 'descent', 'flat', 'maxElevation', 'minElevation', 'name', 'points', 'totalDistance'].sort(),
    );
  });

  it('keeps <time> as seconds since the first point when every point has one', () => {
    const r = parseGpx(
      gpx(`<trk><trkseg>
        <trkpt lat="0" lon="0"><time>2026-01-01T08:00:00Z</time></trkpt>
        <trkpt lat="0" lon="0.001"><time>2026-01-01T08:00:12.5Z</time></trkpt>
        <trkpt lat="0" lon="0.002"><time>2026-01-01T08:00:30Z</time></trkpt>
      </trkseg></trk>`),
    );
    expect(r.elapsedTimes).toEqual([0, 12.5, 30]);
    expect(r.videoTimes).toBeUndefined();
  });

  it('keeps no times at all when some points lack them', () => {
    const r = parseGpx(
      gpx(`<trk><trkseg>
        <trkpt lat="0" lon="0"><time>2026-01-01T08:00:00Z</time><extensions><sync:videoTime>0</sync:videoTime></extensions></trkpt>
        <trkpt lat="0" lon="0.001"></trkpt>
      </trkseg></trk>`),
    );
    expect(r.elapsedTimes).toBeUndefined();
    expect(r.videoTimes).toBeUndefined();
  });

  it('keeps times aligned with the points that survive, a merged stop taking the time it ended', () => {
    // The camera stood still at the second spot from 4 s to 30 s: the stop is skipped, not
    // played over the next 111 m.
    const r = parseGpx(
      gpx(`<trk><trkseg>
        <trkpt lat="0" lon="0"><extensions><sync:videoTime>0</sync:videoTime></extensions></trkpt>
        <trkpt lat="0" lon="0.001"><extensions><sync:videoTime>4</sync:videoTime></extensions></trkpt>
        <trkpt lat="0" lon="0.001"><extensions><sync:videoTime>30</sync:videoTime></extensions></trkpt>
        <trkpt lat="0" lon="0.002"><extensions><sync:videoTime>35</sync:videoTime></extensions></trkpt>
      </trkseg></trk>`),
    );
    expect(r.points).toHaveLength(3);
    expect(r.videoTimes).toEqual([0, 30, 35]);
  });

  it('counts elapsed time from the first fix, even when the ride opens with a stop', () => {
    // Waiting 20 s at the start, then riding: the video (started at the first fix) is at 20 s
    // when the rider leaves, and every later time keeps that offset.
    const r = parseGpx(
      gpx(`<trk><trkseg>
        <trkpt lat="0" lon="0"><time>2026-01-01T08:00:00Z</time></trkpt>
        <trkpt lat="0" lon="0"><time>2026-01-01T08:00:20Z</time></trkpt>
        <trkpt lat="0" lon="0.001"><time>2026-01-01T08:00:30Z</time></trkpt>
      </trkseg></trk>`),
    );
    expect(r.points).toHaveLength(2);
    expect(r.elapsedTimes).toEqual([20, 30]);
  });

  it('does not let a merged point without times spoil the times of the point it joins', () => {
    const r = parseGpx(
      gpx(`<trk><trkseg>
        <trkpt lat="0" lon="0"><extensions><sync:videoTime>0</sync:videoTime></extensions></trkpt>
        <trkpt lat="0" lon="0"></trkpt>
        <trkpt lat="0" lon="0.001"><extensions><sync:videoTime>5</sync:videoTime></extensions></trkpt>
      </trkseg></trk>`),
    );
    expect(r.videoTimes).toEqual([0, 5]);
  });
});

describe('parseGpx: waypoint kinds', () => {
  const route = `<trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.002"/><trkpt lat="0" lon="0.004"/></trkseg></trk>`;

  it('treats a waypoint with no <type> as a landmark sign, its name exactly as written', () => {
    const r = parseGpx(gpx(`<wpt lat="0" lon="0.002"><name>Café (2 km)</name></wpt>${route}`)) as RouteWithWaypoints;
    expect(r.waypoints).toEqual([{ name: 'Café (2 km)', distance: expect.any(Number), kind: 'landmark' }]);
  });

  it('strips "(x km)" only for type "Route Landmark", not other types', () => {
    const r = parseGpx(
      gpx(`<wpt lat="0" lon="0.002"><name>Summit (3.1 km)</name><type>Viewpoint</type></wpt>${route}`),
    ) as RouteWithWaypoints;
    expect(r.waypoints).toEqual([{ name: 'Summit (3.1 km)', distance: expect.any(Number), kind: 'landmark' }]);
  });

  it('keeps a distance marker’s name and strips the distance from landmarks', () => {
    const r = parseGpx(
      gpx(`<wpt lat="0" lon="0.002"><name>1 km</name><type>Distance Marker</type></wpt>
        <wpt lat="0" lon="0.004"><name>Weiler (8.38 km)</name><type>Route Landmark</type></wpt>${route}`),
    ) as RouteWithWaypoints;
    expect(r.waypoints?.map((w) => [w.name, w.kind])).toEqual([
      ['1 km', 'marker'],
      ['Weiler', 'landmark'],
    ]);
  });

  it('snaps to the first pass of a shared spot when the file gives no distance hint', () => {
    const loop = `<trk><trkseg><trkpt lat="0" lon="0"/><trkpt lat="0" lon="0.002"/><trkpt lat="0.002" lon="0.002"/><trkpt lat="0" lon="0"/></trkseg></trk>`;
    const plain = parseGpx(gpx(`<wpt lat="0" lon="0"><name>Gate</name></wpt>${loop}`)) as RouteWithWaypoints;
    expect(plain.waypoints?.[0]!.distance).toBe(0);
    const hinted = parseGpx(
      gpx(`<wpt lat="0" lon="0"><name>Finish</name><extensions><sync:distance>700</sync:distance></extensions></wpt>${loop}`),
    ) as RouteWithWaypoints;
    expect(hinted.waypoints?.[0]!.distance).toBeCloseTo(plain.totalDistance, 6);
  });
});
