export interface BluetoothSupport {
  /** navigator.bluetooth exists (Chrome, Edge, Opera on desktop and Android). */
  api: boolean;
  /** https:// or localhost. Web Bluetooth refuses to run otherwise. */
  secureContext: boolean;
  /** Whether a Bluetooth adapter is present and on; null when the browser can't tell. */
  adapterAvailable: boolean | null;
  /** iPhone, iPod or iPad. Every browser there runs on WebKit, which has no Web Bluetooth. */
  appleMobile: boolean;
}

/**
 * True for iPhone, iPod and iPad. iPadOS 13+ reports a desktop Mac user agent by
 * default, so a "Macintosh" UA with a touch screen is treated as an iPad.
 */
export function isAppleMobileDevice(userAgent: string, maxTouchPoints: number): boolean {
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

export async function detectBluetoothSupport(): Promise<BluetoothSupport> {
  const api = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const secureContext = typeof window !== 'undefined' && window.isSecureContext;
  const appleMobile =
    typeof navigator !== 'undefined' && isAppleMobileDevice(navigator.userAgent, navigator.maxTouchPoints ?? 0);

  let adapterAvailable: boolean | null = null;
  if (api && typeof navigator.bluetooth.getAvailability === 'function') {
    try {
      adapterAvailable = await navigator.bluetooth.getAvailability();
    } catch {
      adapterAvailable = null;
    }
  }

  return { api, secureContext, adapterAvailable, appleMobile };
}
