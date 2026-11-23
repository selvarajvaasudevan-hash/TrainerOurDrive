import { describe, expect, it } from 'vitest';
import { parseGpx } from './gpx';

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
