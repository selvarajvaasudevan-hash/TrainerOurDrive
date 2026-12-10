import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { ElevationProfile } from './components/ElevationProfile';
import { FinishBannerView } from './components/FinishBanner';
import { AutoStartField, autoHint } from './components/RidePanel';
import { RideView, RideViewLayout } from './components/RideView';
import { loadRoute } from './ride/rideSession';
import { demoRoute } from './route/demoRoute';
import { useRide } from './store/ride';

describe('App', () => {
  it('renders both device cards and blank live tiles before anything connects', () => {
    const html = renderToString(<App />);
    expect(html).toContain('Ride real roads indoors, with friends.');
    // The old name may remain in link addresses (the repo URL), but never in text.
    expect(html.replace(/<[^>]*>/g, ' ')).not.toMatch(/Trainer ?Our ?Drive|Milestone/i);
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

  it('offers the pedalling start/pause setting, on by default', () => {
    const html = renderToString(<AutoStartField />);
    expect(html).toContain('Start and pause by pedalling');
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*checked/);
  });

  it('explains what pedalling will do in each situation, or why nothing will', () => {
    const base = { connected: true, autoStart: true, autoPaused: false, inRoom: false, isHost: false, unsaved: false };
    expect(autoHint('ready', base)).toBe('Start pedalling and the ride starts by itself.');
    expect(autoHint('ready', { ...base, inRoom: true, isHost: true })).toMatch(/begin the group countdown/);
    expect(autoHint('ready', { ...base, inRoom: true })).toMatch(/Waiting for the host's countdown/);
    expect(autoHint('ready', { ...base, unsaved: true })).toMatch(/last ride is only in this browser/);
    expect(autoHint('paused', { ...base, autoPaused: true })).toMatch(/Paused because you stopped pedalling/);
    expect(autoHint('paused', base)).toMatch(/Press Resume/);
    // Nothing to say when it's off, the trainer isn't connected, or the ride is under way.
    expect(autoHint('ready', { ...base, autoStart: false })).toBeNull();
    expect(autoHint('ready', { ...base, connected: false })).toBeNull();
    expect(autoHint('riding', base)).toBeNull();
    expect(autoHint('finished', base)).toBeNull();
  });

  it('shows the approach strip and then the ride summary with a stop button on the finish banner', () => {
    const now = 1_000_000;
    expect(renderToString(<FinishBannerView finish={null} now={now} />)).toBe('');

    const approaching = renderToString(<FinishBannerView finish={{ phase: 'approaching', remainingM: 120 }} now={now} />);
    expect(approaching).toMatch(/Finish line in <strong>120(<!-- -->)? m<\/strong>/);

    const done = {
      phase: 'done' as const,
      endsAt: now + 10_000,
      summary: { routeName: 'Demo: valley climb', distanceM: 4520, movingMs: 725_000, avgPowerW: 187.4, avgSpeedKmh: 22.4, climbedM: 71.2 },
    };
    const html = renderToString(<FinishBannerView finish={done} now={now} />);
    expect(html).toContain('Ride complete');
    expect(html).toContain('Demo: valley climb');
    expect(html).toContain('4.52');
    expect(html).toContain('12:05');
    expect(html).toContain('187');
    expect(html).toContain('22.4');
    expect(html).toContain('>Stop now<');
    expect(html).toMatch(/Closing in <strong>10<\/strong>/);
    // The seconds left follow the clock, rounding up, and never go negative.
    expect(renderToString(<FinishBannerView finish={done} now={now + 7_400} />)).toMatch(/Closing in <strong>3<\/strong>/);
    expect(renderToString(<FinishBannerView finish={done} now={now + 12_000} />)).toMatch(/Closing in <strong>0<\/strong>/);
  });

  it('draws the elevation profile with the ridden part and the rider marker', () => {
    const route = demoRoute();
    const html = renderToString(<ElevationProfile route={route} distance={route.totalDistance / 2} />);
    expect(html).toContain('50 % ridden');
    expect(html).toMatch(/<rect[^>]*width="500"/);
    expect(html).toMatch(/4\.5(<!-- -->)? km/);
  });
});
