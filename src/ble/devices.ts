import { useLive } from '@/store/live';
import { toHex } from './bytes';
import { describeBleError } from './errors';
import { HeartRateConnection } from './heartRateMonitor';
import { TrainerConnection } from './trainer';
import type { ProtocolPreference } from './types';

/**
 * App-wide device singletons, wired to the live store. Components call these
 * functions and read state from useLive; they never touch Bluetooth directly.
 */
const store = () => useLive.getState();

const trainer = new TrainerConnection({
  onStatus: (status) => store().setStatus('trainer', status),
  onLog: (level, message) => store().addLog(level, `trainer: ${message}`),
  onSession: (session) => store().setTrainerSession(session),
  onData: (data, raw, source) => store().ingestTrainer(data, { source, hex: toHex(raw) }),
});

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
  await trainer.disconnect();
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
