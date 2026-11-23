// Adapted from Auuki src/ble/ftms/indoor-bike-data.js (AGPL-3.0).
import { ByteReader, isBitSet, readFields } from '../bytes';
import type { TrainerData } from '../types';

/**
 * FTMS 4.9 Indoor Bike Data (0x2AD2).
 *
 * Fields appear in a fixed order, each gated by a flag bit. Bit 0 is inverted:
 * "More Data" = 0 means Instantaneous Speed IS present.
 */
export function parseIndoorBikeData(view: DataView): TrainerData {
  const out: TrainerData = {};
  const r = new ByteReader(view);
  if (!r.canRead(2)) return out;
  const flags = r.u16();
  const has = (bit: number) => isBitSet(flags, bit);

  readFields(r, [
    [!has(0), 2, (x) => (out.speed = (x.u16() * 0.01) / 3.6)], // 0.01 km/h → m/s
    [has(1), 2], // average speed
    [has(2), 2, (x) => (out.cadence = x.u16() * 0.5)], // 0.5 rpm
    [has(3), 2], // average cadence
    [has(4), 3, (x) => (out.distance = x.u24())], // m
    [has(5), 2, (x) => (out.resistance = x.s16())],
    [has(6), 2, (x) => (out.power = x.s16())], // W
    [has(7), 2], // average power
    [has(8), 5], // total energy, energy/hour, energy/minute
    [
      has(9),
      1,
      (x) => {
        const hr = x.u8();
        if (hr > 0) out.heartRate = hr;
      },
    ],
  ]);

  return out;
}
