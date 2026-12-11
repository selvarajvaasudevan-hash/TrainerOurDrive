import { BUSINESS_LINE, CONTACT_EMAIL, KOFI_URL, SOURCE_URL } from '@/config';
import type { RideStatus } from '@/ride/rideEngine';
import { KofiButton } from './KofiButton';

/** No footer during a ride: not behind the ride view, nor while one is under way on the main page. */
export const footerVisible = (viewOpen: boolean, status: RideStatus | null): boolean =>
  !viewOpen && status !== 'riding' && status !== 'paused';

export function SiteFooter({ newTab = false }: { newTab?: boolean }) {
  const target = newTab ? { target: '_blank', rel: 'noopener' } : {};
  return (
    <footer className="site-footer small muted">
      <p>{BUSINESS_LINE}</p>
      <p>
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
      </p>
      <nav aria-label="Site">
        <a href="/privacy" {...target}>
          Privacy
        </a>
        <a href="/terms" {...target}>
          Terms
        </a>
        {SOURCE_URL && (
          <a href={SOURCE_URL} target="_blank" rel="noopener">
            Source code (AGPL-3.0)
          </a>
        )}
        <a href={KOFI_URL} target="_blank" rel="noopener">
          Support on Ko-fi
        </a>
      </nav>
      <KofiButton />
    </footer>
  );
}
