import type { ReactNode } from 'react';
import { SiteFooter } from '@/components/SiteFooter';
import { SpinterraLogo } from '@/components/SpinterraLogo';

/** Shown on both pages until they're no longer drafts. Change it whenever their text changes. */
export const LEGAL_UPDATED = '10 December 2026';

export function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="app legal">
      <header className="app-header">
        <a className="legal__home" href="/">
          <SpinterraLogo variant="full" size={32} />
        </a>
      </header>
      <main>
        <h1>{title}</h1>
        <p className="legal__draft">Draft — last updated {LEGAL_UPDATED}</p>
        {children}
        <p>
          <a href="/">← Back to Spinterra</a>
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
