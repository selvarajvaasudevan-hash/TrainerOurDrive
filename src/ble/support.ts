export interface BluetoothSupport {
  /** navigator.bluetooth exists (Chrome, Edge, Opera on desktop and Android). */
  api: boolean;
  /** https:// or localhost. Web Bluetooth refuses to run otherwise. */
  secureContext: boolean;
  /** Whether a Bluetooth adapter is present and on; null when the browser can't tell. */
  adapterAvailable: boolean | null;
}

export async function detectBluetoothSupport(): Promise<BluetoothSupport> {
  const api = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const secureContext = typeof window !== 'undefined' && window.isSecureContext;

  let adapterAvailable: boolean | null = null;
  if (api && typeof navigator.bluetooth.getAvailability === 'function') {
    try {
      adapterAvailable = await navigator.bluetooth.getAvailability();
    } catch {
      adapterAvailable = null;
    }
  }

  return { api, secureContext, adapterAvailable };
}
