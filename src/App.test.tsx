import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { ElevationProfile } from './components/ElevationProfile';
import { RideView, RideViewLayout } from './components/RideView';
import { loadRoute } from './ride/rideSession';
import { demoRoute } from './route/demoRoute';
import { useRide } from './store/ride';

describe('App', () => {
  it('renders both device cards and blank live tiles before anything connects', () => {
    const html = renderToString(<App />);
    expect(html).toContain('Smart trainer');
    expect(html).toContain('Heart rate strap');
    expect(html.match(/>Connect</g)).toHaveLength(2);
    expect(html).toContain('>--<');
    expect(html).toContain('Load GPX file');
    expect(html).toContain('Calibrate the trainer');
    expect(html).toContain('Rear wheel and tyre');
    // AGPL-3.0 §13: the hosted site must keep offering its source (inside Diagnostics).
    expect(html).toMatch(/<details class="card diagnostics">[\s\S]*Source code[\s\S]*<\/details>/);
    expect(html).toContain('GlobeRide');
  });

  it('loads a route ready to ride', () => {
    loadRoute(demoRoute());
    const { route, ride } = useRide.getState();
    expect(route?.name).toBe('Demo: valley climb');
    expect(ride).toMatchObject({ status: 'ready', distance: 0 });
  });

  it('shows the full-screen ride view only when opened, with your numbers and the ride controls', () => {
    expect(renderToString(<RideView />)).toBe('');

    loadRoute(demoRoute());
    const { route, ride } = useRide.getState();
    const html = renderToString(<RideViewLayout route={route!} ride={ride!} others={[]} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('route-map--full');
    for (const label of ['cadence', 'speed', 'heart rate', 'time']) expect(html).toContain(label);
    expect(html).toContain('profile--compact');
    expect(html).toContain('Start ride');
    // Not in a room: no riders panel.
    expect(html).not.toContain('aria-label="Riders"');
  });

  it('draws the elevation profile with the ridden part and the rider marker', () => {
    const route = demoRoute();
    const html = renderToString(<ElevationProfile route={route} distance={route.totalDistance / 2} />);
    expect(html).toContain('50 % ridden');
    expect(html).toMatch(/<rect[^>]*width="500"/);
    expect(html).toMatch(/4\.5(<!-- -->)? km/);
  });
});
