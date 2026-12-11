import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import vercel from '../../vercel.json';
import { App } from '@/App';
import { SiteFooter, footerVisible } from '@/components/SiteFooter';
import { CONTACT_EMAIL } from '@/config';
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
    expect(html).toContain(`href="mailto:${CONTACT_EMAIL}"`);
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('href="/terms"');
    // No Ko-fi link until there is an address for it.
    expect(html).not.toContain('ko-fi');
  });

  it('is on the app page, with links that leave the app (and its trainer connection) open', () => {
    const html = renderToString(<App />);
    expect(html).toMatch(/<footer[\s\S]*href="\/privacy" target="_blank"/);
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
      expect(text(page)).toContain('Draft — last updated 10 December 2026');
    }
  });

  it('privacy covers what the app stores and sends', () => {
    const t = text(<PrivacyPage />);
    for (const s of ['Supabase', 'local storage', 'OpenFreeMap', 'OpenStreetMap', 'MapTiler', 'Vercel', 'heart rate']) {
      expect(t).toContain(s);
    }
    expect(t).toContain("we don't sell or rent your data");
    expect(t).toContain('not deleted automatically');
    expect(t).toContain(CONTACT_EMAIL);
  });

  it('terms cover the points asked for', () => {
    const t = text(<TermsPage />);
    expect(t).toContain('"as is"');
    expect(t).toContain("responsible for using your trainer safely");
    expect(t).toContain('voluntary and non-refundable');
    expect(t).toContain('Affero General Public License v3.0');
    expect(t).toContain('laws of Nova Scotia, Canada');
  });
});
