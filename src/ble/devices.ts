import { type ControlState, initialControl, useLive } from '@/store/live';
import { saveRider } from '@/store/rider';
import { STALE_AFTER_MS } from '@/config';
import { toHex } from './bytes';
import { ErgRamp, softStartFrom } from './control/ergRamp';
import { describeBleError } from './errors';
import { HeartRateConnection } from './heartRateMonitor';
import { TrainerConnection } from './trainer';
import type { ControlMode, ControlTarget, ProtocolPreference, RiderWeights } from './types';

/**
 * App-wide device singletons, wired to the live store. Components call these
 * functions and read state from useLive; they never touch Bluetooth directly.
 */
const store = () => useLive.getState();

const trainer = new TrainerConnection(
  {
    onStatus: (status) => store().setStatus('trainer', status),
    onLog: (level, message) => store().addLog(level, `trainer: ${message}`),
    onSession: (session) => store().setTrainerSession(session),
    onData: (data, raw, source) => store().ingestTrainer(data, { source, hex: toHex(raw) }),
    onFeedback: (feedback) => store().setTrainerFeedback(feedback),
    control: {
      onSent: (label) => store().setControl({ sent: { label, at: Date.now() }, error: null }),
      onConfirmed: (label) => {
        store().setControl({ confirmed: { label, at: Date.now() } });
        store().addLog('info', `trainer: confirmed ${label}`);
      },
      onError: (message) => {
        store().setControl({ error: message });
        store().addLog('error', `trainer: ${message}`);
      },
    },
  },
  store().rider,
);

const heartRateMonitor = new HeartRateConnection({
  onStatus: (status) => store().setStatus('hrm', status),
  onLog: (level, message) => store().addLog(level, `hrm: ${message}`),
  onName: (name) => store().setHrmName(name),
  onData: (heartRate, _rr, raw) => store().ingestHeartRate(heartRate, { source: 'hrs', hex: toHex(raw) }),
});

// These must be called directly from a click handler: the device chooser needs
// the user gesture, so nothing may be awaited before connect().

export async function connectTrainer(preference: ProtocolPreference): Promise<void> {
  store().setError('trainer', null);
  try {
    await trainer.connect(preference);
  } catch (err) {
    reportError('trainer', err);
  }
}

export async function disconnectTrainer(): Promise<void> {
  ergRamp.stop();
  await trainer.disconnect();
  // Start the next connection read-only, rather than re-applying an old target.
  store().setControl({ ...initialControl, gradePct: store().control.gradePct, ergWatts: store().control.ergWatts });
}

function targetOf(c: Pick<ControlState, 'mode' | 'gradePct' | 'ergWatts'>): ControlTarget {
  switch (c.mode) {
    case 'off':
      return { mode: 'off' };
    case 'grade':
      return { mode: 'grade', gradePct: c.gradePct };
    case 'erg':
      return { mode: 'erg', watts: c.ergWatts };
  }
}

/**
 * ERG target changes ease in a step a second rather than jumping, so starting
 * ERG at low wheel speed isn't a wall. Switching to ERG starts from your
 * current power; changing the target while in ERG starts from where it is now.
 */
const ergRamp = new ErgRamp((watts) => {
  store().setControl({ ergNow: watts });
  trainer.setTarget({ mode: 'erg', watts });
});

function updateControl(patch: Partial<Pick<ControlState, 'mode' | 'gradePct' | 'ergWatts'>>): void {
  const before = store().control;
  store().setControl({ ...patch, error: null });
  const control = store().control;

  if (control.mode !== 'erg') {
    ergRamp.stop();
    store().setControl({ ergNow: null });
    trainer.setTarget(targetOf(control));
    return;
  }
  const entering = before.mode !== 'erg' || ergRamp.now === null;
  const power = store().power3s;
  const fresh = power && Date.now() - power.at <= STALE_AFTER_MS ? power.value : null;
  ergRamp.to(control.ergWatts, entering ? softStartFrom(control.ergWatts, fresh) : ergRamp.now!);
}

/** Used by a route ride: switches to grade mode and sets the grade in one step. */
export const setRouteGrade = (gradePct: number): void => updateControl({ mode: 'grade', gradePct });

export const setControlMode = (mode: ControlMode): void => updateControl({ mode });
export const setGrade = (gradePct: number): void => updateControl({ gradePct });
export const setErgWatts = (ergWatts: number): void => updateControl({ ergWatts });

/** Saves the weights in this browser and sends them to an FE-C trainer. */
export function setRiderWeights(rider: RiderWeights): void {
  store().setRider(rider);
  saveRider(rider);
  trainer.setRider(rider);
}

export async function connectHeartRateMonitor(): Promise<void> {
  store().setError('hrm', null);
  try {
    await heartRateMonitor.connect();
  } catch (err) {
    reportError('hrm', err);
  }
}

export async function disconnectHeartRateMonitor(): Promise<void> {
  await heartRateMonitor.disconnect();
}

function reportError(id: 'trainer' | 'hrm', err: unknown): void {
  const message = describeBleError(err);
  if (!message) return; // chooser cancelled
  store().setError(id, message);
  store().addLog('error', `${id}: ${message}`);
  console.error(`[${id}]`, err);
}
