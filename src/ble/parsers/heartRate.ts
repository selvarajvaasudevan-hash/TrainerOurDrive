// Adapted from Auuki src/ble/hrs/heart-rate-measurement.js (AGPL-3.0).
import { ByteReader, isBitSet } from '../bytes';

export interface HeartRateMeasurement {
  heartRate: number;
  /** RR intervals in seconds, oldest first. Kept for HRV recording later. */
  rrIntervals: number[];
}

/** Heart Rate Measurement (0x2A37). */
export function parseHeartRateMeasurement(view: DataView): HeartRateMeasurement | null {
  const r = new ByteReader(view);
  if (!r.canRead(2)) return null;
  const flags = r.u8();

  const wideValue = isBitSet(flags, 0);
  if (!r.canRead(wideValue ? 2 : 1)) return null;
  const heartRate = wideValue ? r.u16() : r.u8();

  if (isBitSet(flags, 3) && r.canRead(2)) r.skip(2); // energy expended

  const rrIntervals: number[] = [];
  if (isBitSet(flags, 4)) {
    while (r.canRead(2)) rrIntervals.push(r.u16() / 1024);
  }

  return { heartRate, rrIntervals };
}
