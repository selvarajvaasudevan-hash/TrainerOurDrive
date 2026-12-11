import { SUPPORT_URL } from '@/config';
import { SupportIcon } from './SupportIcon';
import { useSupportLinkTarget } from './supportLink';

/**
 * A plain link to the tip page: no payment widget or script. For the footer and
 * Diagnostics → About only, never the ride screen.
 */
export function SupportButton() {
  const target = useSupportLinkTarget();
  if (!SUPPORT_URL) return null;
  return (
    <a className="support-button" href={SUPPORT_URL} {...target}>
      <SupportIcon />
      Support Spinterra
    </a>
  );
}
