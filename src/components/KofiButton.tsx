import { KOFI_URL } from '@/config';

/**
 * A plain link to the Ko-fi page: no Ko-fi widget or script. For the footer and
 * Diagnostics → About only, never the ride screen.
 */
export function KofiButton() {
  return (
    <a className="kofi-button" href={KOFI_URL} target="_blank" rel="noopener">
      <span aria-hidden="true">☕ </span>Support Spinterra
    </a>
  );
}
