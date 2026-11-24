import type { FecMessage } from '../parsers/fec';

/**
 * Spin-down calibration of a Tacx trainer over FE-C, as a state machine fed by
 * the trainer's page 2 (in progress) and page 1 (result) messages.
 *
 * The rider warms up, starts the calibration, pedals up to the trainer's
 * target speed, then stops pedalling and lets the wheel coast down while the
 * trainer times it. The phase only moves forward: once the trainer says the
 * speed is right, a later "speed too low" while coasting must not tell the
 * rider to pedal again.
 */
export type CalibrationPhase = 'idle' | 'requested' | 'speedUp' | 'coast' | 'done' | 'failed';

export interface CalibrationState {
  phase: CalibrationPhase;
  /** Speed to reach before coasting, km/h. */
  targetKmh: number | null;
  /**
   * The spin-down time the trainer reported, ms. Kept for the log only: a
   * Vortex sent 0xFFF4 here (the same as its zero-offset field) after a coast
   * that took about 9 s, so it isn't a believable measurement and isn't shown.
   */
  spinDownMs: number | null;
  temperature: 'low' | 'ok' | 'high' | null;
  /** Explains a failure. */
  message: string | null;
}

export const idleCalibration: CalibrationState = {
  phase: 'idle',
  targetKmh: null,
  spinDownMs: null,
  temperature: null,
  message: null,
};

export const requestedCalibration: CalibrationState = { ...idleCalibration, phase: 'requested' };

/** No reply at all to the request within this time means the trainer ignored it. */
export const CALIBRATION_REPLY_TIMEOUT_MS = 10_000;
/** A whole calibration should take well under this. */
export const CALIBRATION_TIMEOUT_MS = 5 * 60_000;

export const isCalibrating = (s: CalibrationState): boolean =>
  s.phase === 'requested' || s.phase === 'speedUp' || s.phase === 'coast';

export const failedCalibration = (s: CalibrationState, message: string): CalibrationState => ({
  ...s,
  phase: 'failed',
  message,
});

const ORDER: Record<CalibrationPhase, number> = { idle: 0, requested: 1, speedUp: 2, coast: 3, done: 4, failed: 4 };

type Progress = Extract<FecMessage, { kind: 'calibrationProgress' }>;
type Result = Extract<FecMessage, { kind: 'calibrationResult' }>;

const kmh = (mps: number | undefined, fallback: number | null): number | null =>
  mps !== undefined && mps > 2 && mps < 25 ? Math.round(mps * 3.6 * 10) / 10 : fallback;

// We only ever request a spin-down, so any pending or successful calibration
// the trainer reports is ours. Accepting either flag also keeps this working
// if the two flag bits turn out to be the other way round on some firmware.
function onProgress(s: CalibrationState, m: Progress): CalibrationState {
  if (!m.spinDownPending && !m.zeroOffsetPending) return s;
  const wanted: CalibrationPhase = m.speedCondition === 'ok' ? 'coast' : 'speedUp';
  return {
    ...s,
    phase: ORDER[wanted] > ORDER[s.phase] ? wanted : s.phase,
    targetKmh: kmh(m.targetSpeed, s.targetKmh),
    temperature: m.temperatureCondition === 'na' ? s.temperature : m.temperatureCondition,
  };
}

function onResult(s: CalibrationState, m: Result): CalibrationState {
  if (m.spinDownOk || m.zeroOffsetOk) {
    return { ...s, phase: 'done', spinDownMs: m.spinDownMs ?? null, message: null };
  }
  return failedCalibration(
    s,
    'The trainer reported that the spin-down did not succeed. Warm up for 10 minutes, check the tyre pressure and ' +
      'that the roller touches the tyre as in the manual, then try again.',
  );
}

/** Applies a calibration message from the trainer. Ignored unless a calibration is running. */
export function onCalibrationMessage(s: CalibrationState, m: Progress | Result): CalibrationState {
  if (!isCalibrating(s)) return s;
  return m.kind === 'calibrationProgress' ? onProgress(s, m) : onResult(s, m);
}
