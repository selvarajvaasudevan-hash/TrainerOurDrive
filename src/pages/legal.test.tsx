import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import vercel from '../../vercel.json';
import { App } from '@/App';
import { SiteFooter, footerVisible } from '@/components/SiteFooter';
import { RideViewLayout } from '@/components/RideView';
import { SourceNotice } from '@/components/SourceNotice';
import { CONTACT_EMAIL, KOFI_URL, SUPPORT_URL, supportUrlFrom } from '@/config';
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
  });

  it('is on the app page, with links that leave the app (and its trainer connection) open', () => {
    const html = renderToString(<App />);
    expect(html).toMatch(/<footer[\s\S]*href="\/privacy" target="_blank"/);
  });

  it('has the support button as a plain link in a new tab, in the footer and in About', () => {
    for (const el of [<SiteFooter />, <SourceNotice />]) {
      const html = renderToString(el);
      expect(html).toContain(`class="support-button" href="${SUPPORT_URL}" target="_blank" rel="noopener"`);
      expect(html).toContain('Support Spinterra');
      expect(html).not.toContain('<script');
    }
  });

  it('keeps requests for tips off the ride screen', () => {
    loadRoute(demoRoute());
    const { route, ride } = useRide.getState();
    const html = renderToString(<RideViewLayout route={route!} ride={ride!} others={[]} />);
    expect(html).not.toMatch(/ko-fi|stripe\.com|Support Spinterra|support-strip/i);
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

describe('support link', () => {
  const OTHER = 'https://pay.example.com/tip';

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  /** The footer as built with this VITE_SUPPORT_URL. */
  async function footerWith(value: string) {
    vi.stubEnv('VITE_SUPPORT_URL', value);
    vi.resetModules();
    const { SiteFooter: Footer } = await import('@/components/SiteFooter');
    return renderToString(<Footer />);
  }

  it('falls back to Ko-fi when VITE_SUPPORT_URL is missing', () => {
    expect(KOFI_URL).toBe('https://ko-fi.com/spinterra');
    expect(supportUrlFrom(undefined)).toBe(KOFI_URL);
  });

  it('falls back to Ko-fi when it is empty', () => {
    expect(supportUrlFrom('')).toBe(KOFI_URL);
    expect(supportUrlFrom('   ')).toBe(KOFI_URL);
  });

  it('falls back to Ko-fi when it is not an https URL', () => {
    for (const value of ['http://pay.example.com/tip', 'pay.example.com/tip', 'javascript:alert(1)', 'https://']) {
      expect(supportUrlFrom(value)).toBe(KOFI_URL);
    }
  });

  it('uses a valid https URL', () => {
    expect(supportUrlFrom(OTHER)).toBe(OTHER);
    expect(supportUrlFrom(` ${OTHER}\n`)).toBe(OTHER);
  });

  it('then has the button go there, with Ko-fi as a second link', async () => {
    const html = await footerWith(OTHER);
    expect(html).toContain(`class="support-button" href="${OTHER}"`);
    expect(html).toContain(`<a href="${KOFI_URL}" target="_blank" rel="noopener">or support on Ko-fi</a>`);
  });

  it('shows only one Ko-fi link when the button goes to Ko-fi', async () => {
    const html = await footerWith('');
    expect(html).toContain(`class="support-button" href="${KOFI_URL}"`);
    expect(html).not.toContain('or support on Ko-fi');
    expect(html.match(/ko-fi\.com/g)).toHaveLength(1);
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
      expect(text(page)).toContain('Draft, last updated 11 December 2026');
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
    expect(t).toContain('Tips are processed by Stripe , and by Ko-fi if you use it');
    expect(t).toContain("We don't see your card details");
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
