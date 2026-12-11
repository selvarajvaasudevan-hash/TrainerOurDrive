import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { SUPPORT_URL } from '@/config';
import { FinishBannerView } from './FinishBanner';
import { STRIP_HIDE_MS, STRIP_KEY, SupportStrip, dismissStrip, stripDismissed } from './SupportStrip';
import { ThanksToast, isThanksVisit, withoutThanks } from './ThanksToast';

const html = (el: React.ReactElement) => renderToString(el).replace(/<!-- -->/g, '');

function fakeStorage() {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  });
  return items;
}

afterEach(() => vi.unstubAllGlobals());

describe('support strip', () => {
  it('is at the top of the home page, linking to the tip page in a new tab', () => {
    const page = html(<App />);
    expect(page.indexOf('support-strip')).toBeGreaterThan(-1);
    expect(page.indexOf('support-strip')).toBeLessThan(page.indexOf('app-header'));
    const strip = html(<SupportStrip />);
    expect(strip).toContain('Spinterra is free and ad-free. Enjoying it?');
    expect(strip).toContain(`href="${SUPPORT_URL}" target="_blank" rel="noopener"`);
  });

  it('stays hidden for 30 days once closed', () => {
    const items = fakeStorage();
    const now = Date.now();
    expect(stripDismissed(now)).toBe(false);
    dismissStrip(now);
    expect(items.get(STRIP_KEY)).toBe(String(now + STRIP_HIDE_MS));
    expect(html(<SupportStrip />)).toBe('');
    expect(stripDismissed(now + STRIP_HIDE_MS - 1)).toBe(true);
    expect(stripDismissed(now + STRIP_HIDE_MS)).toBe(false);
  });

  it('copes with storage that throws', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(() => dismissStrip()).not.toThrow();
    expect(stripDismissed()).toBe(false);
  });
});

describe('finish banner', () => {
  const summary = { routeName: 'Loop', distanceM: 1000, movingMs: 60000, avgSpeedKmh: 30, avgPowerW: 150, climbedM: 5 };

  it('asks for a tip once the ride is over', () => {
    const done = html(<FinishBannerView finish={{ phase: 'done', summary, endsAt: 0 }} now={0} />);
    expect(done).toContain('Nice ride! Spinterra is free. A tip keeps it running.');
    expect(done).toContain(`href="${SUPPORT_URL}" target="_blank" rel="noopener"`);
  });

  it('never asks while still riding', () => {
    const approaching = html(<FinishBannerView finish={{ phase: 'approaching', remainingM: 100 }} now={0} />);
    expect(approaching).not.toMatch(/tip|Support/i);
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
