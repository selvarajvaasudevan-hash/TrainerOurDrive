export function Checklist() {
  return (
    <details className="card checklist">
      <summary>Before you connect (Tacx Vortex and other wheel-on trainers)</summary>
      <ol>
        <li>Plug the trainer into power. It turns itself off when idle, so pedal a few strokes to wake it.</li>
        <li>
          Close Tacx Training, Zwift and any other app that may be connected to the trainer, and turn off Bluetooth
          on your phone. The trainer accepts only one Bluetooth connection.
        </li>
        <li>Pump the rear tyre to its rated pressure and set the roller contact the same way every ride.</li>
        <li>Run a spin-down calibration in the Tacx Training app first, then close it. Uncalibrated watts can be well off.</li>
        <li>Use Chrome or Edge. Press Connect and pick the trainer, usually named "Tacx Vortex" plus a number.</li>
      </ol>
    </details>
  );
}
