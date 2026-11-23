import type { ReactNode } from 'react';
import type { DeviceSlot } from '@/store/live';

const STATUS_LABEL: Record<DeviceSlot['status'], string> = {
  disconnected: 'Not connected',
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
};

interface Props {
  title: string;
  slot: DeviceSlot;
  onConnect(): void;
  onDisconnect(): void;
  /** Extra controls, e.g. the protocol picker. */
  children?: ReactNode;
}

export function DeviceCard({ title, slot, onConnect, onDisconnect, children }: Props) {
  const busy = slot.status === 'connecting';
  const linked = slot.status === 'connected' || slot.status === 'reconnecting';

  return (
    <article className="card device-card">
      <div className="device-card__head">
        <h2>{title}</h2>
        <span className={`status status--${slot.status}`}>
          <span className="status__dot" aria-hidden="true" />
          {STATUS_LABEL[slot.status]}
        </span>
      </div>

      <p className="device-card__name">{slot.name ?? <span className="muted">No device selected</span>}</p>

      {children}

      {linked ? (
        <button type="button" className="btn btn--secondary" onClick={onDisconnect}>
          Disconnect
        </button>
      ) : (
        <button type="button" className="btn" onClick={onConnect} disabled={busy}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      )}

      {slot.error && (
        <p className="device-card__error" role="alert">
          {slot.error}
        </p>
      )}
    </article>
  );
}
