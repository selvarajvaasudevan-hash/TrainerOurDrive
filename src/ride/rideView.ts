import { useOverlay } from '@/components/overlay/overlayState';
import { useRide } from '@/store/ride';

/**
 * The full-screen ride view: a fixed layer over the page, plus the browser's
 * real full screen (no tabs or address bar) when it's allowed.
 *
 * Browsers only allow full screen from a click, so it's requested on the whole
 * page synchronously in the click handler; the view itself is just a fixed
 * layer that fills whatever the window is. When the request isn't allowed
 * (e.g. a group ride started by the host's countdown), the view still opens,
 * filling the browser window.
 */
let enteredFullscreen = false;

export function openRideView(): void {
  useRide.getState().setViewOpen(true);
  const root = typeof document === 'undefined' ? null : document.documentElement;
  if (!root?.requestFullscreen || document.fullscreenElement) return;
  root
    .requestFullscreen({ navigationUI: 'hide' })
    .then(() => {
      enteredFullscreen = true;
    })
    .catch(() => {
      // Not allowed without a click; the view fills the window instead.
    });
}

export function closeRideView(): void {
  useRide.getState().setViewOpen(false);
  if (enteredFullscreen && typeof document !== 'undefined' && document.fullscreenElement) {
    void document.exitFullscreen().catch(() => undefined);
  }
  enteredFullscreen = false;
}

// Esc in browser full screen exits it before the page sees the key: treat that as closing the view.
if (typeof document !== 'undefined') {
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && enteredFullscreen) {
      enteredFullscreen = false;
      // With the settings popover open, Esc was meant for that: close it and stay in the ride, in the window.
      if (useOverlay.getState().lookOpen) useOverlay.getState().setLookOpen(false);
      else useRide.getState().setViewOpen(false);
    }
  });
}
