import { connectHeartRateMonitor, disconnectHeartRateMonitor } from '@/ble/devices';
import { useLive } from '@/store/live';
import { DeviceCard } from './DeviceCard';

export function HeartRateCard() {
  const hrm = useLive((s) => s.hrm);
  return (
    <DeviceCard
      title="Heart rate strap"
      slot={hrm}
      onConnect={() => void connectHeartRateMonitor()}
      onDisconnect={() => void disconnectHeartRateMonitor()}
    >
      <p className="muted small">Optional. Any Bluetooth heart rate strap or watch broadcasting HR.</p>
    </DeviceCard>
  );
}
