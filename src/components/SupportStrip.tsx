import { SUPPORT_URL } from '@/config';
import { SupportIcon } from './SupportIcon';
import { useSupportLinkTarget } from './supportLink';

/** Where earlier versions remembered that the strip had been closed. */
export const OLD_DISMISSAL_KEYS = ['trainerourdrive.supportStripDismissedAt', 'trainerourdrive.supportStripHiddenUntil'];

/** The strip can't be closed any more, so what remembered that is removed. */
export function forgetStripDismissal(): void {
  try {
    for (const key of OLD_DISMISSAL_KEYS) globalThis.localStorage?.removeItem(key);
  } catch {
    // Storage blocked: nothing reads these keys anyway.
  }
}

forgetStripDismissal();

/**
 * A slim request for support at the top of the home page. Not for the ride view.
 * Narrow screens get shorter wording, to keep it to one line.
 */
export function SupportStrip() {
  const target = useSupportLinkTarget();
  if (!SUPPORT_URL) return null;
  return (
    <aside className="support-strip small" aria-label="Support Spinterra">
      <p>
        <span className="support-strip__wide">Spinterra is free and ad-free. Enjoying it?</span>
        <span className="support-strip__narrow">Enjoying Spinterra?</span>{' '}
        <a href={SUPPORT_URL} {...target}>
          <SupportIcon />
          Support<span className="support-strip__wide"> Spinterra</span>
        </a>
      </p>
    </aside>
  );
}
