import { useEffect, useRef } from 'react';

/** `?debug` in the page address shows frame-rate readouts. */
export const DEBUG = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('debug');

/**
 * Screen frames per second, for comparing the overlay on and off in any view (`?debug` only).
 * Writes its text directly, twice a second, so it doesn't re-render anything itself.
 */
export function FpsMeter({ overlayOn }: { overlayOn: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const on = useRef(overlayOn);
  on.current = overlayOn;

  useEffect(() => {
    let raf = 0;
    let frames = 0;
    let since = performance.now();
    let worst = 0;
    let last = since;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      frames++;
      worst = Math.max(worst, now - last);
      last = now;
      if (now - since >= 500 && box.current) {
        const fps = (frames * 1000) / (now - since);
        box.current.textContent = `screen ${fps.toFixed(0)} fps · slowest frame ${worst.toFixed(0)} ms · overlay ${on.current ? 'on' : 'off'}`;
        frames = 0;
        worst = 0;
        since = now;
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return <div ref={box} className="rv-fps" aria-hidden="true" />;
}
