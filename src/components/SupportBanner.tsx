import { useEffect, useState } from 'react';
import { type BluetoothSupport, detectBluetoothSupport } from '@/ble/support';

export function SupportBanner() {
  const [support, setSupport] = useState<BluetoothSupport | null>(null);

  useEffect(() => {
    let active = true;
    void detectBluetoothSupport().then((s) => active && setSupport(s));
    return () => {
      active = false;
    };
  }, []);

  if (!support) return null;

  // Check the secure context first: Chrome hides navigator.bluetooth entirely on
  // insecure origins (e.g. http://192.168.x.x), which would otherwise look like
  // an unsupported browser.
  let message: string | null = null;
  if (!support.secureContext) {
    message =
      'Bluetooth only works on a secure page: https://, or http://localhost on the same computer. ' +
      'Opening the dev server from another computer over http:// needs the Chrome flag described in the README.';
  } else if (!support.api) {
    message =
      'This browser has no Web Bluetooth. Use Chrome or Edge on Windows, macOS or Android. Safari and iPhone/iPad browsers are not supported.';
  } else if (support.adapterAvailable === false) {
    message = 'No Bluetooth adapter found, or Bluetooth is turned off. Turn it on in Windows settings and reload.';
  }

  if (!message) return null;
  return (
    <div className="banner" role="alert">
      {message}
    </div>
  );
}
