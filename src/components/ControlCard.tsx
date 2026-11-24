import { type FormEvent, useEffect, useState } from 'react';
import { setControlMode, setErgWatts, setGrade, setRiderWeights } from '@/ble/devices';
import { type ControlMode, DEFAULT_WHEEL_MM, type TrainerFeedback } from '@/ble/types';
import { type ControlState, type TrainerSlot, useLive } from '@/store/live';
import { rideInProgress, useRide } from '@/store/ride';
import { RIDER_LIMITS, WHEEL_SIZES, isValidRider } from '@/store/rider';

const GRADE = { min: -10, max: 20, step: 0.5, nudge: 0.5 };
const ERG = { min: 50, max: 800, step: 5, nudge: 10 };

const MODES: { value: ControlMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'grade', label: 'Grade' },
  { value: 'erg', label: 'ERG' },
];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function ControlCard() {
  const trainer = useLive((s) => s.trainer);
  const control = useLive((s) => s.control);

  const routeOwnsGrade = useRide((s) => rideInProgress(s.ride));

  const connected = trainer.status === 'connected' || trainer.status === 'reconnecting';
  const caps = trainer.control;
  const usable = connected && caps !== null;
  const manual = usable && !routeOwnsGrade;

  return (
    <section className="card control-card" aria-labelledby="control-title">
      <div className="control-card__head">
        <h2 id="control-title">Resistance</h2>
        {usable && control.mode !== 'off' && <span className="status status--connected">In control</span>}
      </div>

      {routeOwnsGrade && (
        <p className="muted small">The route controls the grade during a ride. End the ride to use these.</p>
      )}
      {!connected && <p className="muted small">Connect the trainer to change its resistance.</p>}
      {connected && caps === null && (
        <p className="muted small">
          This connection is read-only (Cycling Power). Disconnect, set Protocol to Auto, FE-C or FTMS, and connect
          again to control resistance.
        </p>
      )}

      <div className="segmented" role="group" aria-label="Control mode">
        {MODES.map((m) => {
          const supported = m.value === 'off' || (caps?.[m.value] ?? false);
          return (
            <button
              key={m.value}
              type="button"
              className="segmented__btn"
              aria-pressed={control.mode === m.value}
              disabled={!manual || !supported}
              title={manual && !supported ? `This trainer doesn't support ${m.label}` : undefined}
              onClick={() => setControlMode(m.value)}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {control.mode === 'off' && (
        <p className="muted small">
          The app isn't changing resistance. Pick Grade to ride a simulated slope, or ERG to hold a fixed power.
        </p>
      )}

      {control.mode === 'grade' && (
        <Stepper
          label="Grade"
          unit="%"
          value={control.gradePct}
          digits={1}
          {...GRADE}
          disabled={!manual}
          onChange={setGrade}
        />
      )}

      {control.mode === 'erg' && (
        <Stepper
          label="Target power"
          unit="W"
          value={control.ergWatts}
          digits={0}
          {...ERG}
          disabled={!manual}
          onChange={setErgWatts}
        />
      )}
      {control.mode === 'erg' && control.ergNow !== null && control.ergNow !== control.ergWatts && (
        <p className="muted small" aria-live="polite">
          Easing in: asking for {control.ergNow} W now, rising to {control.ergWatts} W. Keep pedalling smoothly.
        </p>
      )}

      {usable && <ControlStatus control={control} />}
      {usable && <FeedbackNotes trainer={trainer} mode={control.mode} />}

      <RiderFields />
    </section>
  );
}

interface StepperProps {
  label: string;
  unit: string;
  value: number;
  digits: number;
  min: number;
  max: number;
  step: number;
  nudge: number;
  disabled: boolean;
  onChange(value: number): void;
}

function Stepper({ label, unit, value, digits, min, max, step, nudge, disabled, onChange }: StepperProps) {
  const set = (v: number) => {
    const next = clamp(Math.round(v / step) * step, min, max);
    if (next !== value) onChange(next);
  };
  return (
    <div className="stepper">
      <div className="stepper__value" aria-live="polite">
        <span className="stepper__number">{value.toFixed(digits)}</span>
        <span className="stepper__unit">{unit}</span>
      </div>
      <div className="stepper__controls">
        <button
          type="button"
          className="btn btn--secondary stepper__nudge"
          disabled={disabled || value <= min}
          aria-label={`${label} down ${nudge} ${unit}`}
          onClick={() => set(value - nudge)}
        >
          −
        </button>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => set(Number(e.target.value))}
        />
        <button
          type="button"
          className="btn btn--secondary stepper__nudge"
          disabled={disabled || value >= max}
          aria-label={`${label} up ${nudge} ${unit}`}
          onClick={() => set(value + nudge)}
        >
          +
        </button>
      </div>
    </div>
  );
}

function ControlStatus({ control }: { control: ControlState }) {
  const { sent, confirmed, error } = control;
  if (error) {
    return (
      <p className="device-card__error" role="alert">
        {error}
      </p>
    );
  }
  if (!sent || control.mode === 'off') return null;
  const isConfirmed = confirmed !== null && confirmed.label === sent.label && confirmed.at >= sent.at;
  return (
    <p className="small control-status">
      {isConfirmed ? (
        <>
          <span className="control-status__ok">✓</span> Trainer confirmed {sent.label}
        </>
      ) : (
        <span className="muted">Sent {sent.label}</span>
      )}
    </p>
  );
}

function FeedbackNotes({ trainer, mode }: { trainer: TrainerSlot; mode: ControlMode }) {
  const notes = feedbackNotes(trainer.feedback, mode);
  if (notes.length === 0) return null;
  return (
    <ul className="notes small">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

function feedbackNotes(f: TrainerFeedback | null, mode: ControlMode): string[] {
  if (!f) return [];
  const notes: string[] = [];
  if (mode === 'erg' && f.targetPowerLimit === 'speed-too-low') {
    notes.push("Pedal faster or shift to a harder gear: the trainer can't reach the target at this speed.");
  }
  if (mode === 'erg' && f.targetPowerLimit === 'speed-too-high') {
    notes.push("Shift to an easier gear: you're too fast for the trainer to hold a target this low.");
  }
  if (f.powerCalibrationRequired || f.resistanceCalibrationRequired) {
    notes.push('The trainer asks for a spin-down calibration. Try the calibration card below, or the Tacx Training app.');
  }
  if (f.userConfigurationRequired && mode === 'off') {
    notes.push('The trainer is waiting for rider weight. It is sent when you pick Grade or ERG.');
  }
  return notes;
}

function RiderFields() {
  const rider = useLive((s) => s.rider);
  const [riderKg, setRiderKg] = useState(String(rider.riderKg));
  const [bikeKg, setBikeKg] = useState(String(rider.bikeKg));
  const [invalid, setInvalid] = useState(false);
  const wheelMm = rider.wheelMm ?? DEFAULT_WHEEL_MM;

  useEffect(() => {
    setRiderKg(String(rider.riderKg));
    setBikeKg(String(rider.bikeKg));
  }, [rider]);

  const commit = (e?: FormEvent, wheel = wheelMm) => {
    e?.preventDefault();
    const next = { riderKg: Number(riderKg), bikeKg: Number(bikeKg), wheelMm: wheel };
    if (!isValidRider(next)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (next.riderKg !== rider.riderKg || next.bikeKg !== rider.bikeKg || next.wheelMm !== wheelMm) {
      setRiderWeights(next);
    }
  };

  return (
    <form className="rider" onSubmit={commit} onBlur={() => commit()}>
      <label className="field">
        <span>Rider weight (kg)</span>
        <input
          type="number"
          inputMode="decimal"
          min={RIDER_LIMITS.riderKg.min}
          max={RIDER_LIMITS.riderKg.max}
          step="0.1"
          value={riderKg}
          onChange={(e) => setRiderKg(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Bike weight (kg)</span>
        <input
          type="number"
          inputMode="decimal"
          min={RIDER_LIMITS.bikeKg.min}
          max={RIDER_LIMITS.bikeKg.max}
          step="0.1"
          value={bikeKg}
          onChange={(e) => setBikeKg(e.target.value)}
        />
      </label>
      <label className="field">
        <span>Rear wheel and tyre</span>
        <select value={wheelMm} onChange={(e) => commit(undefined, Number(e.target.value))}>
          {!WHEEL_SIZES.some((w) => w.mm === wheelMm) && <option value={wheelMm}>{wheelMm} mm</option>}
          {WHEEL_SIZES.map((w) => (
            <option key={w.mm} value={w.mm}>
              {w.label} ({w.mm} mm)
            </option>
          ))}
        </select>
      </label>
      <p className={invalid ? 'device-card__error rider__hint' : 'muted small rider__hint'}>
        {invalid
          ? `Rider ${RIDER_LIMITS.riderKg.min}–${RIDER_LIMITS.riderKg.max} kg, bike ${RIDER_LIMITS.bikeKg.min}–${RIDER_LIMITS.bikeKg.max} kg.`
          : 'Saved in this browser. FE-C trainers use all three so grades feel right for you and your bike.'}
      </p>
      {/* Lets Enter submit the form. */}
      <button type="submit" hidden />
    </form>
  );
}
