import { useEffect, useState } from 'react';

const SHOW_MS = 8000;

/** True on the page Stripe sends supporters back to. */
export const isThanksVisit = (search: string): boolean => new URLSearchParams(search).get('thanks') === '1';

/** The address without `thanks`, keeping everything else (such as a room code). */
export function withoutThanks(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('thanks');
  return url.pathname + url.search + url.hash;
}

/** Thanks a supporter once: the parameter is removed, so a reload doesn't repeat it. */
export function ThanksToast() {
  const [shown, setShown] = useState(() => isThanksVisit(globalThis.location?.search ?? ''));

  useEffect(() => {
    if (isThanksVisit(window.location.search)) {
      window.history.replaceState(window.history.state, '', withoutThanks(window.location.href));
    }
  }, []);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), SHOW_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  if (!shown) return null;
  return (
    <div className="toast" role="status">
      Thank you for supporting Spinterra! <span aria-hidden="true">🧡</span>
    </div>
  );
}
