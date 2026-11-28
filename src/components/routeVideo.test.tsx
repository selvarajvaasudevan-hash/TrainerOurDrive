import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import arnbachGpx from '../../tests/fixtures/DE_Arnbach.gpx?raw';
import { demoRoute } from '@/route/demoRoute';
import { parseGpx } from '@/route/gpx';
import { buildRoute } from '@/route/route';
import { hasVideoTiming, pickVideoTimes, routeVideoKey } from '@/store/video';
import { ElevationProfile } from './ElevationProfile';
import { RouteMapSwitch } from './RouteMapSwitch';

const arnbach = parseGpx(arnbachGpx);

describe('choosing which times a video follows', () => {
  it('uses sync:videoTime when the video is the right length (within 2 %)', () => {
    expect(pickVideoTimes(arnbach, 1668)).toMatchObject({ source: 'sync' });
    expect(pickVideoTimes(arnbach, 1668 * 1.019)).toMatchObject({ source: 'sync' });
    expect(pickVideoTimes(arnbach, 1668 * 0.981)).toMatchObject({ source: 'sync' });
  });

  it('refuses a video of the wrong length with a message naming both lengths', () => {
    const r = pickVideoTimes(arnbach, 1300);
    expect('error' in r && r.error).toMatch(/21:40 long.*27:48 video/);
    expect(pickVideoTimes(arnbach, Number.NaN)).toHaveProperty('error');
  });

  it('falls back to recorded <time> only when the video matches the recording', () => {
    const recorded = buildRoute('rec', [
      { lat: 0, lon: 0, ele: 0, time: 0 },
      { lat: 0, lon: 0.001, ele: 0, time: 60_000 },
      { lat: 0, lon: 0.002, ele: 0, time: 120_000 },
    ]);
    expect(pickVideoTimes(recorded, 121)).toMatchObject({ source: 'recorded', times: [0, 60, 120] });
    expect(pickVideoTimes(recorded, 200)).toHaveProperty('error');
    expect(pickVideoTimes(demoRoute(), 100)).toHaveProperty('error');
  });

  it('knows which routes can have a video at all', () => {
    expect(hasVideoTiming(arnbach)).toBe(true);
    expect(hasVideoTiming(demoRoute())).toBe(false);
  });

  it('identifies a route by name, point count and length, so a reloaded GPX finds its video', () => {
    expect(routeVideoKey(arnbach)).toBe(routeVideoKey(parseGpx(arnbachGpx)));
    expect(routeVideoKey(arnbach)).toMatch(/^DE_Arnbach\|838\|11697$/);
  });
});

describe('the Video view in the view switch', () => {
  afterEach(() => vi.unstubAllGlobals());

  const props = (route = arnbach) => ({ route, distance: 0, riding: false, others: [] });

  it('offers Video only for routes with video timing', () => {
    expect(renderToString(<RouteMapSwitch {...props()} />)).toContain('>Video<');
    expect(renderToString(<RouteMapSwitch {...props(demoRoute())} />)).not.toContain('>Video<');
  });

  it('shows only the video (and the file picker) when Video is chosen, even without WebGL', () => {
    vi.stubGlobal('localStorage', { getItem: () => 'video', setItem: () => undefined });
    const html = renderToString(<RouteMapSwitch {...props()} />);
    expect(html).toContain('route-video');
    expect(html).toContain('Choose video file');
    expect(html).not.toContain('street view');
  });

  it('falls back quietly when Video was the saved choice but this route has no video timing', () => {
    vi.stubGlobal('localStorage', { getItem: () => 'video', setItem: () => undefined });
    const html = renderToString(<RouteMapSwitch {...props(demoRoute())} />);
    expect(html).not.toContain('route-video');
    expect(html).not.toContain("couldn't start");
  });
});

describe('km ticks on the elevation strip', () => {
  it('draws a tick for each distance marker, labelled without the "(x km)"', () => {
    const html = renderToString(<ElevationProfile route={arnbach} distance={0} />);
    expect(html.match(/class="profile__tick"/g)).toHaveLength(13);
    expect(html).toContain('>1 km<');
    expect(html).toContain('>11 km<');
    expect(html).toContain('>Finish<');
    expect(html).not.toContain('>Start<'); // right at the start: tick only
  });

  it('draws none for a route without markers', () => {
    expect(renderToString(<ElevationProfile route={demoRoute()} distance={0} />)).not.toContain('profile__tick');
  });
});
