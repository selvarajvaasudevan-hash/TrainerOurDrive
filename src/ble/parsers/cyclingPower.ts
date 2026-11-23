// Adapted from Auuki src/ble/cps/cycling-power-measurement.js (AGPL-3.0).
import { ByteReader, isBitSet, readFields } from '../bytes';

export interface CyclingPowerMeasurement {
  /** Instantaneous power, W. */
  power: number;
  /** Cumulative wheel revolutions (uint32). */
  wheelRevs?: number;
  /** Last wheel event time, 1/2048 s, rolls over at 65536. */
  wheelEventTime?: number;
  /** Cumulative crank revolutions (uint16, rolls over). */
  crankRevs?: number;
  /** Last crank event time, 1/1024 s, rolls over at 65536. */
  crankEventTime?: number;
}

/**
 * Cycling Power Measurement (0x2A63). Only reads up to crank revolution data;
 * the force, torque and angle fields after it aren't needed.
 */
export function parseCyclingPowerMeasurement(view: DataView): CyclingPowerMeasurement | null {
  const r = new ByteReader(view);
  if (!r.canRead(4)) return null;
  const flags = r.u16();
  const out: CyclingPowerMeasurement = { power: r.s16() };
  const has = (bit: number) => isBitSet(flags, bit);

  readFields(r, [
    [has(0), 1], // pedal power balance
    [has(2), 2], // accumulated torque
    [
      has(4),
      6,
      (x) => {
        out.wheelRevs = x.u32();
        out.wheelEventTime = x.u16();
      },
    ],
    [
      has(5),
      4,
      (x) => {
        out.crankRevs = x.u16();
        out.crankEventTime = x.u16();
      },
    ],
  ]);

  return out;
}
