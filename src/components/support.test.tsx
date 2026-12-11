import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supportUrlFrom } from '@/config';
import type { RecordingSummary } from '@/record/recording';
import type { RideSnapshot, RideStatus } from '@/ride/rideEngine';
import type { FinishState } from '@/store/ride';
import { mustKeepPage } from './supportLink';
import { OLD_DISMISSAL_KEYS, forgetStripDismissal } from './SupportStrip';
import { ThanksToast, isThanksVisit, withoutThanks } from './ThanksToast';

const URL_SET = 'https://pay.example.com/tip';
const SAME_TAB = `href="${URL_SET}">`;
const NEW_TAB = `href="${URL_SET}" target="_blank" rel="noopener noreferrer">`;

const html = (el: React.ReactElement) => renderToString(el).replace(/<!-- -->/g, '');

const summary = { routeName: 'Loop', distanceM: 1000, movingMs: 60000, avgSpeedKmh: 30, avgPowerW: 150, climbedM: 5 };
const done: FinishState = { phase: 'done', summary, endsAt: 0 };
const ride = (status: RideStatus) => ({ status }) as RideSnapshot;
const recorded = (saved: Partial<RecordingSummary> = {}) =>
  ({ samples: 600, downloaded: false, cloudSaved: false, ...saved }) as RecordingSummary;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

/**
 * The app as built with this VITE_SUPPORT_URL, with the ride store as given.
 * A server render reads a store's initial state, so that is what gets set.
 */
async function build(url: string, state: object = {}) {
  vi.stubEnv('VITE_SUPPORT_URL', url);
  vi.resetModules();
  const { useRide } = await import('@/store/ride');
  Object.assign(useRide.getInitialState(), state);
  const { App } = await import('@/App');
  const { SiteFooter } = await import('./SiteFooter');
  const { SourceNotice } = await import('./SourceNotice');
  const { SupportStrip } = await import('./SupportStrip');
  const { FinishBannerView } = await import('./FinishBanner');
  return {
    app: html(<App />),
    footer: html(<SiteFooter />),
    about: html(<SourceNotice />),
    strip: html(<SupportStrip />),
    finish: html(<FinishBannerView finish={done} now={0} />),
    approaching: html(<FinishBannerView finish={{ phase: 'approaching', remainingM: 100 }} now={0} />),
  };
}

describe('VITE_SUPPORT_URL', () => {
  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['blank', '   '],
    ['http', 'http://pay.example.com/tip'],
    ['without a scheme', 'pay.example.com/tip'],
    ['a script', 'javascript:alert(1)'],
    ['only a scheme', 'https://'],
  ])('gives no support link when %s', (_, value) => {
    expect(supportUrlFrom(value)).toBeNull();
  });

  it('is used when it is an https URL', () => {
    expect(supportUrlFrom(URL_SET)).toBe(URL_SET);
    expect(supportUrlFrom(` ${URL_SET}\n`)).toBe(URL_SET);
  });

  it.each(['', 'http://pay.example.com/tip'])('hides all support UI when it is "%s"', async (url) => {
    const ui = await build(url);
    for (const part of [ui.app, ui.footer, ui.about, ui.finish]) {
      expect(part).not.toMatch(/Support Spinterra<\/a>|support-button|support-strip|A tip keeps it running/);
    }
    expect(ui.strip).toBe('');
    // The rest is still there.
    expect(ui.footer).toContain('href="/privacy"');
    expect(ui.finish).toContain('Ride complete');
  });

  it('shows all of it for an https URL', async () => {
    const ui = await build(URL_SET);
    expect(ui.footer).toContain('class="support-button"');
    expect(ui.about).toContain('class="support-button"');
    expect(ui.strip).toContain('Spinterra is free and ad-free. Enjoying it?');
    expect(ui.finish).toContain('Nice ride! Spinterra is free. A tip keeps it running.');
    expect(ui.app.indexOf('support-strip')).toBeGreaterThan(-1);
    expect(ui.app.indexOf('support-strip')).toBeLessThan(ui.app.indexOf('app-header'));
    expect(ui.approaching).not.toMatch(/tip|Support/i);
  });
});

describe('where support links open', () => {
  it('uses the same tab for the strip, footer and About, and a new one for the finish banner', async () => {
    const ui = await build(URL_SET);
    for (const part of [ui.strip, ui.footer, ui.about]) {
      expect(part).toContain(SAME_TAB);
      expect(part).not.toContain(NEW_TAB);
    }
    expect(ui.finish).toContain(NEW_TAB);
  });

  it.each([
    ['riding', { ride: ride('riding') }],
    ['paused', { ride: ride('paused') }],
    ['on the finish banner', { ride: ride('finished'), finish: done }],
    ['finished and not yet saved', { ride: ride('finished'), lastRide: recorded() }],
  ])('uses a new tab while a ride is %s', async (_, state) => {
    const ui = await build(URL_SET, state);
    for (const part of [ui.strip, ui.footer, ui.about, ui.finish]) expect(part).toContain(NEW_TAB);
  });

  it('uses the same tab again once there is nothing to lose', () => {
    const nothing = { ride: null, finish: null, lastRide: null };
    expect(mustKeepPage(nothing)).toBe(false);
    // A route loaded but not started, even with an old unsaved ride kept in the browser.
    expect(mustKeepPage({ ...nothing, ride: ride('ready'), lastRide: recorded() })).toBe(false);
    for (const saved of [{ downloaded: true }, { cloudSaved: true }]) {
      expect(mustKeepPage({ ...nothing, ride: ride('finished'), lastRide: recorded(saved) })).toBe(false);
    }
  });
});

function fakeStorage() {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
  return items;
}

describe('support strip', () => {
  it('cannot be closed', async () => {
    const { strip } = await build(URL_SET);
    expect(strip).not.toContain('<button');
    expect(strip).not.toContain('✕');
  });

  it('has shorter wording for narrow screens', async () => {
    const { strip } = await build(URL_SET);
    expect(strip).toContain('<span class="support-strip__narrow">Enjoying Spinterra?</span>');
    expect(strip).toContain('Support<span class="support-strip__wide"> Spinterra</span>');
  });

  it('shows again after an earlier dismissal, and removes what remembered it', async () => {
    const items = fakeStorage();
    for (const key of OLD_DISMISSAL_KEYS) items.set(key, String(Date.now() + 1e9));
    items.set('trainerourdrive.difficulty', '0.5');
    expect(OLD_DISMISSAL_KEYS).toContain('trainerourdrive.supportStripDismissedAt');
    // Loading the app is enough.
    expect((await build(URL_SET)).strip).toContain('support-strip');
    expect([...items.keys()]).toEqual(['trainerourdrive.difficulty']);
  });

  it('copes with storage that throws', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(() => forgetStripDismissal()).not.toThrow();
  });
});

describe('support icon', () => {
  it('is the same decorative mug in every support link', async () => {
    const ui = await build(URL_SET);
    for (const part of [ui.strip, ui.footer, ui.about, ui.finish]) {
      const icons = part.match(/<svg[^>]*data-icon="mug-hot"[^>]*>/g);
      expect(icons).toHaveLength(1);
      expect(icons![0]).toContain('aria-hidden="true"');
      expect(icons![0]).toContain('support-icon');
    }
  });
});

describe('thank-you message', () => {
  it('shows only for ?thanks=1', () => {
    expect(isThanksVisit('?thanks=1')).toBe(true);
    expect(isThanksVisit('')).toBe(false);
    expect(isThanksVisit('?thanks=0')).toBe(false);
    vi.stubGlobal('location', { search: '?thanks=1' });
    expect(html(<ThanksToast />)).toContain('Thank you for supporting Spinterra!');
    vi.stubGlobal('location', { search: '' });
    expect(html(<ThanksToast />)).toBe('');
  });

  it('removes the parameter and keeps the rest of the address', () => {
    expect(withoutThanks('https://www.spinterra.ca/?thanks=1')).toBe('/');
    expect(withoutThanks('https://www.spinterra.ca/?room=ABC123&thanks=1#top')).toBe('/?room=ABC123#top');
  });
});
