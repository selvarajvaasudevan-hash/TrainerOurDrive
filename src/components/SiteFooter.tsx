import { BUSINESS_LINE, CONTACT_EMAIL, KOFI_URL } from '@/config';
import type { RideStatus } from '@/ride/rideEngine';

/** No footer during a ride: not behind the ride view, nor while one is under way on the main page. */
export const footerVisible = (viewOpen: boolean, status: RideStatus | null): boolean =>
  !viewOpen && status !== 'riding' && status !== 'paused';

export function SiteFooter({ newTab = false }: { newTab?: boolean }) {
  const target = newTab ? { target: '_blank', rel: 'noopener' } : {};
  return (
    <footer className="site-footer small muted">
      <p>{BUSINESS_LINE}</p>
      <nav aria-label="Site">
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
        <a href="/privacy" {...target}>
          Privacy
        </a>
        <a href="/terms" {...target}>
          Terms
        </a>
        {KOFI_URL && (
          <a href={KOFI_URL} target="_blank" rel="noreferrer">
            Support us on Ko-fi
          </a>
        )}
      </nav>
    </footer>
  );
}
