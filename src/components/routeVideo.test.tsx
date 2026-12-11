import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import loopGpx from '../../tests/fixtures/sample_loop.gpx?raw';
import { demoRoute } from '@/route/demoRoute';
import { parseGpx } from '@/route/gpx';
import { buildRoute } from '@/route/route';
import {
  canAddRecordedVideo,
  hasVideoTiming,
  pickVideoTimes,
  routeVideoKey,
  videoModeAvailable,
} from '@/store/video';
import { ElevationProfile } from './ElevationProfile';
import { OTHER_COLORS, SELF_COLOR, STALE_COLOR, hashString, riderColor } from './riderColors';
import { RouteMapSwitch } from './RouteMapSwitch';

const sampleLoop = parseGpx(loopGpx);

describe('choosing which times a video follows', () => {
  it('uses sync:videoTime when the video is the right length (within 2 %)', () => {
    expect(pickVideoTimes(sampleLoop, 1620)).toMatchObject({ source: 'sync' });
    expect(pickVideoTimes(sampleLoop, 1620 * 1.019)).toMatchObject({ source: 'sync' });
    expect(pickVideoTimes(sampleLoop, 1620 * 0.981)).toMatchObject({ source: 'sync' });
  });

  it('refuses a video of the wrong length with a message naming both lengths', () => {
    const r = pickVideoTimes(sampleLoop, 1300);
    expect('error' in r && r.error).toMatch(/21:40 long.*27:00 video/);
    expect(pickVideoTimes(sampleLoop, Number.NaN)).toHaveProperty('error');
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

  it('offers Video straight away only for sync GPX files; a recorded one needs a matching video added', () => {
    const recorded = buildRoute('rec', [
      { lat: 0, lon: 0, ele: 0, time: 0 },
      { lat: 0, lon: 0.001, ele: 0, time: 60_000 },
    ]);
    expect(hasVideoTiming(sampleLoop)).toBe(true);
    expect(hasVideoTiming(recorded)).toBe(false);
    expect(hasVideoTiming(demoRoute())).toBe(false);
    expect(canAddRecordedVideo(recorded)).toBe(true);
    expect(canAddRecordedVideo(sampleLoop)).toBe(false); // has its own timing
    expect(canAddRecordedVideo(demoRoute())).toBe(false); // nothing to line up with
    const file = new File([new Uint8Array(4)], 'ride.mp4');
    expect(videoModeAvailable(recorded, null)).toBe(false);
    expect(videoModeAvailable(recorded, file)).toBe(true);
    expect(videoModeAvailable(demoRoute(), file)).toBe(false);
  });

  it('identifies a route by name, point count and length, so a reloaded GPX finds its video', () => {
    expect(routeVideoKey(sampleLoop)).toBe(routeVideoKey(parseGpx(loopGpx)));
    expect(routeVideoKey(sampleLoop)).toMatch(/^sample_loop\|840\|11700$/);
  });
});

describe('the Video view in the view switch', () => {
  afterEach(() => vi.unstubAllGlobals());

  const props = (route = sampleLoop) => ({ route, distance: 0, riding: false, others: [] });

  it('offers Video only for routes with video timing', () => {
    expect(renderToString(<RouteMapSwitch {...props()} />)).toContain('>Video<');
    expect(renderToString(<RouteMapSwitch {...props(demoRoute())} />)).not.toContain('>Video<');
    expect(renderToString(<RouteMapSwitch {...props()} />)).not.toContain('Add video');
  });

  it('offers "Add video…" instead of Video on a recorded GPX', () => {
    // Once a matching video is added the store holds its file and Video appears; that rule is
    // videoModeAvailable, tested above. (Server rendering reads a store's initial state, so it
    // can't show the after-state here.)
    const recorded = buildRoute('rec', [
      { lat: 0, lon: 0, ele: 0, time: 0 },
      { lat: 0, lon: 0.001, ele: 0, time: 60_000 },
    ]);
    const html = renderToString(<RouteMapSwitch {...props(recorded)} />);
    expect(html).toContain('Add video…');
    expect(html).not.toContain('>Video<');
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

describe('rider pointers on the elevation strip', () => {
  it('labels each other rider with their name and gap, in their own colour', () => {
    const html = renderToString(
      <ElevationProfile
        route={sampleLoop}
        distance={1000}
        mySpeed={10}
        others={[
          { id: 'asha', name: 'Asha', distance: 1120, stale: false },
          { id: 'ben', name: 'Ben', distance: 960, stale: true },
        ]}
      />,
    );
    expect(html).toMatch(/Asha(<!-- -->)? (<!-- -->)?\+120 m · 12 s/);
    expect(html).toMatch(/Ben(<!-- -->)? (<!-- -->)?−40 m · 4 s/);
    expect(html).toContain(`stroke:${riderColor('asha')}`);
    expect(html).toContain(`stroke:${STALE_COLOR}`); // no signal: grey
    expect(html).toContain('profile__marker'); // me, in orange (#f97316, the accent)
  });

  it('gives a rider the same colour as in the street view', () => {
    expect(riderColor('asha')).toBe(OTHER_COLORS[hashString('asha') % OTHER_COLORS.length]);
    expect(SELF_COLOR).toBe('#f97316');
  });
});

describe('km ticks on the elevation strip', () => {
  it('draws a tick for each distance marker, labelled without the "(x km)"', () => {
    const html = renderToString(<ElevationProfile route={sampleLoop} distance={0} />);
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
