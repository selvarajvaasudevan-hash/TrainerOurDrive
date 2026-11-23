/**
 * Maps Web Bluetooth failures to advice a rider can act on.
 * Returns null when there's nothing to report (the user closed the chooser).
 */
export function describeBleError(err: unknown): string | null {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);

  if (name === 'NotFoundError' && /cancel/i.test(message)) return null;

  switch (name) {
    case 'NotFoundError':
      return 'No matching device found. Pedal to wake the trainer, check it is not connected to another app, then try again.';
    case 'SecurityError':
      return 'Bluetooth needs a secure page. Open the app over https:// or http://localhost.';
    case 'NetworkError':
      return 'Could not connect. Close Tacx Training, Zwift or any phone app using the trainer, pedal to wake it, then try again.';
    case 'NotSupportedError':
      return 'This browser does not support the required Bluetooth feature. Use Chrome or Edge.';
    case 'NotAllowedError':
      return 'Bluetooth permission was denied. Allow Bluetooth for this site in the browser settings.';
    default:
      return message || 'Unknown Bluetooth error.';
  }
}
