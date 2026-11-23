import { useState } from 'react';
import { connectTrainer, disconnectTrainer } from '@/ble/devices';
import { PROTOCOL_LABEL, type ProtocolPreference } from '@/ble/types';
import { useLive } from '@/store/live';
import { DeviceCard } from './DeviceCard';

const PREFERENCES: { value: ProtocolPreference; label: string }[] = [
  { value: 'auto', label: 'Auto (FTMS → FE-C → Cycling Power)' },
  { value: 'ftms', label: PROTOCOL_LABEL.ftms },
  { value: 'fec', label: PROTOCOL_LABEL.fec },
  { value: 'cps', label: PROTOCOL_LABEL.cps },
];

export function TrainerCard() {
  const trainer = useLive((s) => s.trainer);
  const [preference, setPreference] = useState<ProtocolPreference>('auto');
  const locked = trainer.status !== 'disconnected';

  return (
    <DeviceCard
      title="Smart trainer"
      slot={trainer}
      onConnect={() => void connectTrainer(preference)}
      onDisconnect={() => void disconnectTrainer()}
    >
      <label className="field">
        <span>Protocol</span>
        <select
          value={preference}
          disabled={locked}
          onChange={(e) => setPreference(e.target.value as ProtocolPreference)}
        >
          {PREFERENCES.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {trainer.protocol && locked && (
        <p className="muted small">Using {PROTOCOL_LABEL[trainer.protocol]}</p>
      )}
    </DeviceCard>
  );
}
