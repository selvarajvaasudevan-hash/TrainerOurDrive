import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import manifestText from '../../public/manifest.webmanifest?raw';
import { TAGLINE, markSvg } from '@/brand/logo';
import { SpinterraLogo } from './SpinterraLogo';

describe('SpinterraLogo', () => {
  it('draws the mark at the asked size, named for screen readers', () => {
    const html = renderToString(<SpinterraLogo size={16} />);
    expect(html).toContain('width="16"');
    expect(html).toContain('aria-label="Spinterra"');
    expect(html).toContain('data-icon="person-biking"');
    expect(html).toContain('#f97316');
    expect(html).not.toContain('spinterra-logo__word');
  });

  it('adds the name in the full variant, and says it only once', () => {
    const html = renderToString(<SpinterraLogo variant="full" />);
    expect(html).toMatch(/spinterra-logo__word[^>]*>Spinterra</);
    expect(html).not.toContain('aria-label="Spinterra"');
  });

  it('keeps the maskable icon full-bleed and the rounded one rounded', () => {
    expect(markSvg('maskable')).not.toContain('rx=');
    expect(markSvg('rounded')).toContain('rx="14.08"');
  });

  it('is wired into the page head', () => {
    expect(indexHtml).toContain('<title>Spinterra</title>');
    expect(indexHtml).toContain('name="theme-color" content="#f97316"');
    expect(indexHtml).toContain('property="og:title" content="Spinterra"');
    for (const file of ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/manifest.webmanifest']) {
      expect(indexHtml).toContain(`href="${file}"`);
    }
  });

  it('uses the one tagline in the page descriptions and the manifest', () => {
    expect(indexHtml).toContain(`name="description" content="${TAGLINE}`);
    expect(indexHtml).toContain(`property="og:description" content="${TAGLINE}"`);
    expect(JSON.parse(manifestText).description).toBe(TAGLINE);
  });

  it('gives link previews and search engines full URLs on the domain', () => {
    expect(indexHtml).toContain('rel="canonical" href="https://www.spinterra.ca/"');
    expect(indexHtml).toContain('property="og:url" content="https://www.spinterra.ca/"');
    expect(indexHtml).toContain('property="og:image" content="https://www.spinterra.ca/og-image.png"');
    expect(indexHtml).toContain('name="twitter:card" content="summary_large_image"');
  });

  it('is installable: a manifest with the name, colours and all three icons', () => {
    const manifest = JSON.parse(manifestText);
    expect(manifest).toMatchObject({
      name: 'Spinterra',
      short_name: 'Spinterra',
      start_url: '/',
      display: 'standalone',
      theme_color: '#f97316',
      background_color: '#0f1115',
    });
    expect(manifest.icons.map((i: { src: string; purpose: string }) => `${i.src} ${i.purpose}`)).toEqual([
      '/icon-192.png any',
      '/icon-512.png any',
      '/icon-512-maskable.png maskable',
    ]);
  });
});
