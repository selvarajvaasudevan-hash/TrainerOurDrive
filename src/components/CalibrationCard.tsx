import { cancelCalibration, startCalibration } from '@/ble/devices';
import { type CalibrationState, isCalibrating } from '@/ble/control/calibration';
import { STALE_AFTER_MS } from '@/config';
import { useNow } from '@/hooks/useNow';
import { useLive } from '@/store/live';
import { rideInProgress, useRide } from '@/store/ride';

const seconds = (ms: number) => (ms / 1000).toFixed(1);

/**
 * Spin-down calibration for Tacx (FE-C) trainers, run from here instead of the
 * Tacx app. Experimental: the message layout comes from the ANT+ profile and
 * hasn't been checked against every trainer, so the raw pages go to the log.
 */
export function CalibrationCard() {
  const trainer = useLive((s) => s.trainer);
  const calibration = useLive((s) => s.calibration);
  const riding = useRide((s) => rideInProgress(s.ride));

  const connected = trainer.status === 'connected';
  const fec = trainer.protocol === 'fec';
  const running = isCalibrating(calibration);

  return (
    <details className="card calibration" open={running || calibration.phase === 'failed' || calibration.phase === 'done'}>
      <summary>Calibrate the trainer (spin-down, Tacx)</summary>

      <p className="muted small">
        Experimental. A spin-down teaches a wheel-on trainer how much your tyre and roller resist, so power and
        resistance are accurate. If nothing happens, calibrate in the Tacx Training app as before.
      </p>

      <ol className="small calibration__steps">
        <li>Fit the trainer tyre, inflate it to the usual pressure and set the roller as the manual says.</li>
        <li>Warm up for about 10 minutes at an easy pace. A cold trainer calibrates badly.</li>
        <li>Press Start, pedal up to the target speed, then stop pedalling and let the wheel coast. Don't touch the pedals.</li>
      </ol>

      {!connected && <p className="small">Connect the trainer first.</p>}
      {connected && !fec && (
        <p className="small">In-app calibration works over Tacx FE-C. Reconnect with Protocol set to Auto or FE-C.</p>
      )}
      {riding && <p className="small">End your ride first: calibration needs the trainer to itself.</p>}

      <CalibrationStatus calibration={calibration} />

      <div className="button-row">
        {!running && (
          <button
            type="button"
            className="btn"
            disabled={!connected || !fec || riding}
            onClick={() => void startCalibration()}
          >
            {calibration.phase === 'done' || calibration.phase === 'failed' ? 'Calibrate again' : 'Start spin-down'}
          </button>
        )}
        {running && (
          <button type="button" className="btn btn--secondary" onClick={cancelCalibration}>
            Cancel
          </button>
        )}
      </div>
    </details>
  );
}

function CalibrationStatus({ calibration }: { calibration: CalibrationState }) {
  const now = useNow(500);
  const speed = useLive((s) => s.speed);
  const stillAsks = useLive((s) => s.trainer.feedback?.resistanceCalibrationRequired === true);
  const currentKmh = speed && now - speed.at <= STALE_AFTER_MS ? speed.value * 3.6 : null;

  switch (calibration.phase) {
    case 'idle':
      return null;
    case 'requested':
      return (
        <p className="small" role="status">
          Request sent. Keep pedalling gently while the trainer gets ready…
        </p>
      );
    case 'speedUp':
      return (
        <div className="calibration__live" role="status" aria-live="polite">
          <p className="calibration__big">
            Pedal up to {calibration.targetKmh !== null ? `${calibration.targetKmh.toFixed(0)} km/h` : 'the target speed'}
          </p>
          {currentKmh !== null && <p className="small">Now {currentKmh.toFixed(1)} km/h</p>}
          {calibration.temperature === 'low' && (
            <p className="small">The trainer says it's still cold. Warming up first gives a better result.</p>
          )}
        </div>
      );
    case 'coast':
      return (
        <div className="calibration__live" role="status" aria-live="assertive">
          <p className="calibration__big">Stop pedalling. Let the wheel coast.</p>
          {currentKmh !== null && <p className="small">Wheel {currentKmh.toFixed(1)} km/h</p>}
        </div>
      );
    case 'done':
      return (
        <p className="small" role="status">
          <strong>Calibration finished.</strong>
          {calibration.spinDownMs !== null && ` The wheel took ${seconds(calibration.spinDownMs)} s to spin down.`}{' '}
          {stillAsks
            ? 'The trainer still reports that it wants calibration. Some firmware keeps saying so; if rides feel right, carry on.'
            : 'The trainer no longer asks for calibration.'}
        </p>
      );
    case 'failed':
      return (
        <p className="device-card__error" role="alert">
          {calibration.message}
        </p>
      );
  }
}
