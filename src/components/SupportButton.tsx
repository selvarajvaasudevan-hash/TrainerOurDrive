import { SUPPORT_URL } from '@/config';

/**
 * A plain link to the tip page: no payment widget or script. For the footer and
 * Diagnostics → About only, never the ride screen.
 */
export function SupportButton() {
  return (
    <a className="support-button" href={SUPPORT_URL} target="_blank" rel="noopener">
      <span aria-hidden="true">☕ </span>Support Spinterra
    </a>
  );
}
