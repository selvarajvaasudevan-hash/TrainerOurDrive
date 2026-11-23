import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { ElevationProfile } from './components/ElevationProfile';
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
  });

  it('loads a route ready to ride', () => {
    loadRoute(demoRoute());
    const { route, ride } = useRide.getState();
    expect(route?.name).toBe('Demo: valley climb');
    expect(ride).toMatchObject({ status: 'ready', distance: 0 });
  });

  it('draws the elevation profile with the ridden part and the rider marker', () => {
    const route = demoRoute();
    const html = renderToString(<ElevationProfile route={route} distance={route.totalDistance / 2} />);
    expect(html).toContain('50 % ridden');
    expect(html).toMatch(/<rect[^>]*width="500"/);
    expect(html).toMatch(/4\.5(<!-- -->)? km/);
  });
});
