import { STALE_AFTER_MS } from '@/config';
import { useNow } from '@/hooks/useNow';
import { type Reading, useLive } from '@/store/live';

function fresh(reading: Reading | null, now: number): number | null {
  return reading && now - reading.at <= STALE_AFTER_MS ? reading.value : null;
}

interface TileProps {
  label: string;
  unit: string;
  value: number | null;
  digits?: number;
  primary?: boolean;
}

function Tile({ label, unit, value, digits = 0, primary = false }: TileProps) {
  return (
    <div className={primary ? 'tile tile--primary' : 'tile'}>
      <span className="tile__label">{label}</span>
      <span className="tile__value">{value === null ? '--' : value.toFixed(digits)}</span>
      <span className="tile__unit">{unit}</span>
    </div>
  );
}

export function LiveTiles() {
  const now = useNow();
  const power = useLive((s) => s.power);
  const power3s = useLive((s) => s.power3s);
  const cadence = useLive((s) => s.cadence);
  const speed = useLive((s) => s.speed);
  const heartRate = useLive((s) => s.heartRate);
  const packetRate = useLive((s) => s.packetRate);

  const speedMps = fresh(speed, now);

  return (
    <section className="tiles" aria-label="Live data" aria-live="off">
      <Tile label="Power" unit="W" value={fresh(power, now)} primary />
      <Tile label="Power 3s" unit="W" value={fresh(power3s, now)} />
      <Tile label="Cadence" unit="rpm" value={fresh(cadence, now)} />
      <Tile label="Trainer speed" unit="km/h" value={speedMps === null ? null : speedMps * 3.6} digits={1} />
      <Tile label="Heart rate" unit="bpm" value={fresh(heartRate, now)} />
      <Tile label="Trainer data" unit="msg/s" value={fresh(packetRate, now)} digits={1} />
    </section>
  );
}
