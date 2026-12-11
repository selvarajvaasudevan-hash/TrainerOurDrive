import { useState } from 'react';
import { SUPPORT_URL } from '@/config';
import { useSupportLinkTarget } from './supportLink';

export const STRIP_KEY = 'trainerourdrive.supportStripHiddenUntil';
export const STRIP_HIDE_MS = 30 * 24 * 60 * 60 * 1000;

/** Whether the strip was closed less than 30 days ago. False if storage can't be read. */
export function stripDismissed(now = Date.now()): boolean {
  try {
    return Number(globalThis.localStorage?.getItem(STRIP_KEY)) > now;
  } catch {
    return false;
  }
}

export function dismissStrip(now = Date.now()): void {
  try {
    globalThis.localStorage?.setItem(STRIP_KEY, String(now + STRIP_HIDE_MS));
  } catch {
    // Storage blocked or full: the strip stays closed until the next reload.
  }
}

/** A slim request for support at the top of the home page. Not for the ride view. */
export function SupportStrip() {
  const [shown, setShown] = useState(() => !stripDismissed());
  const target = useSupportLinkTarget();
  if (!SUPPORT_URL || !shown) return null;
  return (
    <aside className="support-strip small" aria-label="Support Spinterra">
      <p>
        Spinterra is free and ad-free. Enjoying it?{' '}
        <a href={SUPPORT_URL} {...target}>
          <span aria-hidden="true">☕ </span>Support Spinterra
        </a>
      </p>
      <button
        type="button"
        className="support-strip__close"
        aria-label="Hide for 30 days"
        onClick={() => {
          dismissStrip();
          setShown(false);
        }}
      >
        ✕
      </button>
    </aside>
  );
}
