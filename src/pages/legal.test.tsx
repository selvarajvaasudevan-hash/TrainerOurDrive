import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import vercel from '../../vercel.json';
import { App } from '@/App';
import { SiteFooter, footerVisible } from '@/components/SiteFooter';
import { RideViewLayout } from '@/components/RideView';
import { SourceNotice } from '@/components/SourceNotice';
import { CONTACT_EMAIL, KOFI_URL } from '@/config';
import { loadRoute } from '@/ride/rideSession';
import { demoRoute } from '@/route/demoRoute';
import { useRide } from '@/store/ride';
import { legalPageFor } from './legalRoutes';
import { PrivacyPage } from './PrivacyPage';
import { TermsPage } from './TermsPage';

/** Visible text, as a reader sees it. */
const text = (el: React.ReactElement) =>
  renderToString(el)
    .replace(/<!-- -->/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ');

describe('site footer', () => {
  it('names the business, the contact address and both pages', () => {
    const html = renderToString(<SiteFooter />);
    expect(html).toContain('Spinterra is a product of Vaasu Software Solutions, Halifax, Nova Scotia, Canada');
    expect(CONTACT_EMAIL).toBe('support@spinterra.ca');
    expect(html).toContain(`href="mailto:${CONTACT_EMAIL}"`);
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    // Ko-fi is the button alone, not a text link as well.
    expect(html).not.toContain('Support on Ko-fi');
    expect(html.match(/ko-fi\.com/g)).toHaveLength(1);
  });

  it('is on the app page, with links that leave the app (and its trainer connection) open', () => {
    const html = renderToString(<App />);
    expect(html).toMatch(/<footer[\s\S]*href="\/privacy" target="_blank"/);
  });

  it('offers Ko-fi as a plain link in a new tab, in the footer and in About', () => {
    expect(KOFI_URL).toBe('https://ko-fi.com/spinterra');
    for (const el of [<SiteFooter />, <SourceNotice />]) {
      const html = renderToString(el);
      expect(html).toContain(`class="kofi-button" href="${KOFI_URL}" target="_blank" rel="noopener"`);
      expect(html).toContain('Support Spinterra');
      expect(html).not.toContain('<script');
    }
  });

  it('keeps Ko-fi off the ride screen', () => {
    loadRoute(demoRoute());
    const { route, ride } = useRide.getState();
    const html = renderToString(<RideViewLayout route={route!} ride={ride!} others={[]} />);
    expect(html).not.toMatch(/ko-fi|Support Spinterra/i);
  });

  it('is not shown during a ride', () => {
    expect(footerVisible(false, null)).toBe(true);
    expect(footerVisible(false, 'ready')).toBe(true);
    expect(footerVisible(false, 'finished')).toBe(true);
    expect(footerVisible(false, 'riding')).toBe(false);
    expect(footerVisible(false, 'paused')).toBe(false);
    expect(footerVisible(true, 'finished')).toBe(false);
  });
});

describe('privacy and terms pages', () => {
  it('are served at their addresses, here and on Vercel', () => {
    expect(legalPageFor('/privacy')?.Page).toBe(PrivacyPage);
    expect(legalPageFor('/terms/')?.Page).toBe(TermsPage);
    expect(legalPageFor('/')).toBeNull();
    expect(vercel.rewrites.map((r) => r.source)).toEqual(['/privacy', '/terms']);
  });

  it('are both marked as dated drafts', () => {
    for (const page of [<PrivacyPage />, <TermsPage />]) {
      expect(text(page)).toContain('Draft, last updated 10 December 2026');
    }
  });

  it('privacy covers what the app stores and sends', () => {
    const t = text(<PrivacyPage />);
    for (const s of ['Supabase', 'local storage', 'OpenFreeMap', 'OpenStreetMap', 'MapTiler', 'Vercel', 'heart rate']) {
      expect(t).toContain(s);
    }
    expect(t).toContain("we don't sell or rent your data");
    expect(t).toContain('deleted automatically after 30 days');
    expect(t).toContain('within 30 days');
    expect(t).toContain('stored in the United States');
    expect(t).toContain('processed outside Canada');
    expect(t).toContain('Resend sends the sign-in emails');
    expect(t).toContain('Ko-fi may share your name, message and email address with us');
    expect(t).toContain('no analytics');
    expect(t).toContain(CONTACT_EMAIL);
  });

  it('terms cover the points asked for', () => {
    const t = text(<TermsPage />);
    expect(t).toContain('"as is"');
    expect(t).toContain("responsible for using your trainer safely");
    expect(t).toContain('voluntary and non-refundable');
    expect(t).toContain('except where the law requires a refund');
    expect(t).toContain('at least 13 years old');
    expect(t).toContain("under 18, you need a parent's or guardian's OK");
    expect(t).toContain('Affero General Public License v3.0');
    expect(t).toContain('laws of Nova Scotia, Canada');
  });
});
