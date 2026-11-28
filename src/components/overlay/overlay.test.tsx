import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import arnbachGpx from '../../../tests/fixtures/DE_Arnbach.gpx?raw';
import { demoRoute } from '@/route/demoRoute';
import { parseGpx } from '@/route/gpx';
import { loadRoute } from '@/ride/rideSession';
import { useRide } from '@/store/ride';
import { ElevationProfile } from '../ElevationProfile';
import { RideViewLayout } from '../RideView';
import { AHEAD_M, gradeColor, gradientAhead } from './gradientWindow';
import { reloadOverlay, useOverlay } from './overlayState';
import { parseTileJson, tileJsonUrl } from './satellite';

const arnbach = parseGpx(arnbachGpx);

describe('gradient window', () => {
  it('covers the next 500 m in 10 m slices, with the average and steepest grade', () => {
    const route = demoRoute(); // flat to 800 m, then a 3–6 % climb
    const flat = gradientAhead(route, 100)!;
    expect(flat.slices).toHaveLength(AHEAD_M / 10);
    expect(flat.length).toBe(500);
    expect(Math.abs(flat.average)).toBeLessThan(0.5);

    const climb = gradientAhead(route, 1100)!;
    expect(climb.average).toBeGreaterThan(4);
    expect(climb.steepest).toBeGreaterThan(5);
    expect(climb.steepest).toBeLessThan(7);
  });

  it('shortens near the finish and stops at it', () => {
    const route = demoRoute();
    const end = gradientAhead(route, route.totalDistance - 120)!;
    expect(end.length).toBeCloseTo(120, 6);
    expect(end.slices).toHaveLength(12);
    expect(gradientAhead(route, route.totalDistance)).toBeNull();
  });

  it('colours grades from easy to hard', () => {
    expect(gradeColor(-5)).toBe('#3b82f6');
    expect(gradeColor(0)).toBe('#22c55e');
    expect(gradeColor(4)).toBe('#eab308');
    expect(gradeColor(7)).toBe('#f97316');
    expect(gradeColor(12)).toBe('#ef4444');
  });
});

describe('MapTiler satellite TileJSON', () => {
  it('takes the tile address MapTiler gives, keeping its key', () => {
    const t = parseTileJson(
      { tiles: ['https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=abc'], maxzoom: 20, tileSize: 512 },
      'abc',
    );
    expect(t).toEqual({ url: 'https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=abc', tileSize: 512, maxZoom: 16 });
  });

  it('adds the key when the template has none, and defaults the tile size', () => {
    const t = parseTileJson({ tiles: ['https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg'] }, 'k y');
    expect(t?.url).toBe('https://api.maptiler.com/tiles/satellite-v2/{z}/{x}/{y}.jpg?key=k%20y');
    expect(t?.tileSize).toBe(256);
  });

  it('refuses anything that is not a MapTiler tile template', () => {
    expect(parseTileJson({ tiles: ['https://evil.example/{z}/{x}/{y}.jpg'] }, 'k')).toBeNull();
    expect(parseTileJson({ tiles: ['https://api.maptiler.com/oops.jpg'] }, 'k')).toBeNull();
    expect(parseTileJson({ message: 'Invalid key' }, 'k')).toBeNull();
    expect(parseTileJson(null, 'k')).toBeNull();
  });

  it('asks MapTiler for the satellite-v2 TileJSON with the key', () => {
    expect(tileJsonUrl('abc')).toBe('https://api.maptiler.com/tiles/satellite-v2/tiles.json?key=abc');
  });
});

describe('overlay panels', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    reloadOverlay();
  });

  function stubStorage(initial?: string) {
    const store = new Map<string, string>();
    if (initial) store.set('trainerourdrive.overlay', initial);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    return store;
  }

  it('remembers collapsed panels and the overlay switch in this browser', () => {
    const store = stubStorage();
    reloadOverlay();
    useOverlay.getState().toggle('gradient');
    useOverlay.getState().toggleHidden();
    expect(JSON.parse(store.get('trainerourdrive.overlay')!)).toEqual({ hidden: true, collapsed: { gradient: true } });
    reloadOverlay();
    expect(useOverlay.getState()).toMatchObject({ hidden: true, collapsed: { gradient: true } });
  });

  it('ignores damaged saved state', () => {
    stubStorage('{nope');
    reloadOverlay();
    expect(useOverlay.getState()).toMatchObject({ hidden: false, collapsed: {} });
    stubStorage(JSON.stringify({ hidden: 'yes', collapsed: { stats: true, bogus: true } }));
    reloadOverlay();
    expect(useOverlay.getState()).toMatchObject({ hidden: false, collapsed: { stats: true } });
  });

  function layout() {
    loadRoute(arnbach);
    const { route, ride } = useRide.getState();
    return renderToString(<RideViewLayout route={route!} ride={ride!} others={[]} />);
  }

  /**
   * Renders with the overlay state saved in this browser as `saved`. Server rendering reads a
   * store's state from when its module loaded, so the modules are loaded afresh after the stub.
   */
  async function layoutWithSaved(saved: object) {
    stubStorage(JSON.stringify(saved));
    vi.resetModules();
    const [{ RideViewLayout: Layout }, rideSession, rideStore] = await Promise.all([
      import('../RideView'),
      import('@/ride/rideSession'),
      import('@/store/ride'),
    ]);
    rideSession.loadRoute(arnbach);
    const { route, ride } = rideStore.useRide.getState();
    return renderToString(<Layout route={route!} ride={ride!} others={[]} />);
  }

  it('shows the ride numbers, the gradient ahead and the profile, each foldable', () => {
    stubStorage();
    reloadOverlay();
    const html = layout();
    for (const title of ['Ride', 'Gradient', 'Route profile']) expect(html).toContain(`>${title}<`);
    expect(html).toContain('rv-stats');
    expect(html).toContain('rv-gradient');
    expect(html).toContain('profile--compact');
    expect(html).toMatch(/aria-expanded="true"/);
    expect(html).toContain('Overlay <!-- -->on');
  });

  it('drops a collapsed panel’s content but keeps its title', async () => {
    const html = await layoutWithSaved({ hidden: false, collapsed: { gradient: true, profile: true } });
    expect(html).toContain('>Gradient<');
    expect(html).not.toContain('rv-gradient');
    expect(html).not.toContain('profile--compact');
    expect(html).toContain('rv--profile-collapsed');
  });

  it('turns the whole overlay off, keeping Exit, the view buttons and the ride controls', async () => {
    const html = await layoutWithSaved({ hidden: true, collapsed: {} });
    expect(html).toContain('rv--overlay-off');
    expect(html).not.toContain('rv-stats');
    expect(html).not.toContain('profile--compact');
    expect(html).toContain('Exit');
    expect(html).toContain('Start ride');
    expect(html).toContain('Overlay <!-- -->off');
  });

  // The key is set per test: these must pass whatever the build machine's environment holds.
  it('has no satellite panel without a MapTiler key, and no riders panel outside a room', () => {
    vi.stubEnv('VITE_MAPTILER_KEY', '');
    stubStorage();
    reloadOverlay();
    const html = layout();
    expect(html).not.toContain('>Satellite<');
    expect(html).not.toContain('>Riders<');
  });

  it('shows the satellite panel, with MapTiler’s logo and credits, when there is a key', () => {
    vi.stubEnv('VITE_MAPTILER_KEY', 'dummy-key');
    stubStorage();
    reloadOverlay();
    const html = layout();
    expect(html).toContain('>Satellite<');
    expect(html).toContain('rv-satellite__map');
    expect(html).toContain('https://api.maptiler.com/resources/logo.svg');
    expect(html).toContain('© MapTiler');
    expect(html).toContain('© OpenStreetMap contributors');
    expect(html).not.toContain('>Riders<'); // still not in a room
  });

  it('hides the satellite panel when its panel is folded (the map isn’t created)', async () => {
    vi.stubEnv('VITE_MAPTILER_KEY', 'dummy-key');
    const html = await layoutWithSaved({ hidden: false, collapsed: { map: true } });
    expect(html).toContain('>Satellite<');
    expect(html).not.toContain('rv-satellite__map');
  });
});

describe('landmarks on the route profile', () => {
  it('names the places along the route', () => {
    const html = renderToString(<ElevationProfile route={arnbach} distance={0} />);
    for (const name of ['Gräfenhausen', 'Arnbach', 'Ottenhausen', 'Weiler', 'Niebelsbach']) {
      expect(html).toContain(`>${name}<`);
    }
    expect(html.match(/class="profile__place"/g)).toHaveLength(6);
  });
});
