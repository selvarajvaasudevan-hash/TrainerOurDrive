import { type ReactNode, useEffect, useState } from 'react';
import { type BluetoothSupport, detectBluetoothSupport } from '@/ble/support';

const BLUEFY_APP_STORE_URL = 'https://apps.apple.com/app/id1492822055';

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
  let message: ReactNode = null;
  if (!support.secureContext) {
    message =
      'Bluetooth only works on a secure page: https://, or http://localhost on the same computer. ' +
      'Opening the dev server from another computer over http:// needs the Chrome flag described in the README.';
  } else if (!support.api && support.appleMobile) {
    message = (
      <>
        iPhone and iPad browsers, including Chrome, can't use Bluetooth from a web page. Install the free{' '}
        <a href={BLUEFY_APP_STORE_URL} target="_blank" rel="noopener noreferrer">
          Bluefy
        </a>{' '}
        browser from the App Store and open this page in it.
      </>
    );
  } else if (!support.api) {
    message = 'This browser has no Web Bluetooth. Use Chrome or Edge on Windows, macOS or Android.';
  } else if (support.adapterAvailable === false) {
    message = 'No Bluetooth adapter found, or Bluetooth is turned off. Turn Bluetooth on in your device settings and reload.';
  }

  if (!message) return null;
  return (
    <div className="banner" role="alert">
      {message}
    </div>
  );
}
