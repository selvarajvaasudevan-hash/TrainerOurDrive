// Adapted from Auuki src/ble/fec/message.js + messages.js (AGPL-3.0).
// Difference: page 16 (speed) is decoded here; Auuki stubs it to always return 0.
import type { TrainerData } from '../types';

/**
 * Tacx FE-C over BLE.
 *
 * The trainer notifies on characteristic 6e40fec2 with a whole ANT message:
 *
 *   [0xA4 sync] [length] [message id] [channel] [8-byte ANT+ FE-C data page] [checksum]
 *
 * The checksum is not verified: Auuki doesn't either, and a strict check
 * would silently drop all data from a trainer whose firmware gets it wrong.
 */
const ANT_SYNC = 0xa4;
const PAGE_OFFSET = 4;
const PAGE_LENGTH = 8;

export type FecMessage =
  /** Page 16 (0x10): General FE Data. */
  | { kind: 'general'; elapsedTime: number; speed?: number; heartRate?: number }
  /** Page 25 (0x19): Specific Trainer / Stationary Bike Data. */
  | { kind: 'trainer'; eventCount: number; accumulatedPower: number; power?: number; cadence?: number }
  | { kind: 'other'; page: number };

/** Returns the 8-byte data page, from a full ANT frame or a bare page. */
export function fecDataPage(view: DataView): DataView | null {
  if (view.byteLength >= PAGE_OFFSET + PAGE_LENGTH && view.getUint8(0) === ANT_SYNC) {
    return new DataView(view.buffer, view.byteOffset + PAGE_OFFSET, PAGE_LENGTH);
  }
  if (view.byteLength === PAGE_LENGTH) return view;
  return null;
}

export function parseFecMessage(view: DataView): FecMessage | null {
  const p = fecDataPage(view);
  if (!p) return null;

  const page = p.getUint8(0);
  switch (page) {
    case 0x10: {
      const rawSpeed = p.getUint16(4, true); // 0.001 m/s, 0xFFFF = invalid
      const rawHr = p.getUint8(6); // 0xFF = invalid
      return {
        kind: 'general',
        elapsedTime: p.getUint8(2) * 0.25, // s, rolls over at 64 s
        speed: rawSpeed === 0xffff ? undefined : rawSpeed * 0.001,
        heartRate: rawHr === 0xff || rawHr === 0 ? undefined : rawHr,
      };
    }
    case 0x19: {
      const rawCadence = p.getUint8(2); // rpm, 0xFF = invalid
      // 12-bit power: byte 5 plus the low nibble of byte 6. The high nibble is trainer status bits.
      const rawPower = p.getUint16(5, true) & 0x0fff; // W, 0xFFF = invalid
      return {
        kind: 'trainer',
        eventCount: p.getUint8(1),
        accumulatedPower: p.getUint16(3, true),
        cadence: rawCadence === 0xff ? undefined : rawCadence,
        power: rawPower === 0xfff ? undefined : rawPower,
      };
    }
    default:
      return { kind: 'other', page };
  }
}

export function fecToTrainerData(msg: FecMessage): TrainerData {
  switch (msg.kind) {
    case 'general':
      return { speed: msg.speed, heartRate: msg.heartRate };
    case 'trainer':
      return { power: msg.power, cadence: msg.cadence };
    case 'other':
      return {};
  }
}
