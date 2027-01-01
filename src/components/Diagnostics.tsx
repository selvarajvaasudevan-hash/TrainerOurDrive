import { PROTOCOL_LABEL } from '@/ble/types';
import { describeService } from '@/ble/uuids';
import { useLive } from '@/store/live';
import { MapCacheControl } from './MapCacheControl';
import { SourceNotice } from './SourceNotice';
import { StreetLookOptions } from './StreetLookControls';

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false });

/**
 * Shows what the trainer actually exposes and the raw bytes it sends. This is
 * how we confirm whether a given Vortex firmware speaks FTMS or only FE-C.
 */
export function Diagnostics() {
  const trainer = useLive((s) => s.trainer);
  const packets = useLive((s) => s.packets);
  const log = useLive((s) => s.log);

  const rows: [string, string | undefined][] = [
    ['Device', trainer.name ?? undefined],
    ['Manufacturer', trainer.info.manufacturer],
    ['Model', trainer.info.model],
    ['Firmware', trainer.info.firmware],
    ['Protocol in use', trainer.protocol ? PROTOCOL_LABEL[trainer.protocol] : undefined],
  ];

  return (
    <details className="card diagnostics">
      <summary>Diagnostics</summary>

      <h3>Trainer</h3>
      <dl className="kv">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v ?? '—'}</dd>
          </div>
        ))}
        <div>
          <dt>Services seen</dt>
          <dd>{trainer.services.length ? trainer.services.map(describeService).join(', ') : '—'}</dd>
        </div>
      </dl>

      <h3>Last {packets.length} packets</h3>
      <pre className="mono-list">
        {packets.length
          ? packets.map((p) => `${time(p.at)}  ${p.source.padEnd(11)} ${p.hex}`).join('\n')
          : 'Nothing received yet.'}
      </pre>

      <h3>Log</h3>
      <pre className="mono-list">
        {log.length
          ? log.map((e) => `${time(e.at)}  ${e.level.toUpperCase().padEnd(5)} ${e.message}`).join('\n')
          : 'Nothing logged yet.'}
      </pre>

      <h3>Street view look</h3>
      <StreetLookOptions />

      <MapCacheControl />

      <h3>About</h3>
      <SourceNotice />
    </details>
  );
}
