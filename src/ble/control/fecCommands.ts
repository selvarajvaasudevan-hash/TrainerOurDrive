// Page layouts follow the ANT+ FE-C profile and Auuki src/ble/fec/messages.js (AGPL-3.0).
// Differences from Auuki: reserved bytes are 0xFF as the profile requires (Auuki
// writes 0x00), and rider/bike weight come from the user instead of a fixed 75 + 8 kg.
import { type Bytes, DEFAULT_WHEEL_MM, type RiderWeights } from '../types';

/**
 * Commands to a Tacx trainer go to characteristic fec3 as a whole ANT message:
 *
 *   [0xA4 sync] [0x09 length] [0x4F acknowledged data] [0x05 channel] [8-byte page] [xor checksum]
 */
const ANT_SYNC = 0xa4;
const ANT_PAYLOAD_LENGTH = 0x09;
const ANT_ACKNOWLEDGED_DATA = 0x4f;
const ANT_CHANNEL = 0x05;
const RESERVED = 0xff;

export const FEC_PAGE = {
  calibrationRequest: 1,
  calibrationProgress: 2,
  targetPower: 49,
  trackResistance: 51,
  userConfiguration: 55,
  requestDataPage: 70,
  commandStatus: 71,
} as const;

/** Default rolling resistance for page 51: 0.004 (tarmac), the profile's own default. */
export const DEFAULT_CRR = 0.004;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Wraps an 8-byte data page in the ANT frame fec3 expects. */
export function antFrame(page: Uint8Array): Bytes {
  if (page.length !== 8) throw new Error(`ANT data page must be 8 bytes, got ${page.length}`);
  const frame = new Uint8Array(13);
  frame.set([ANT_SYNC, ANT_PAYLOAD_LENGTH, ANT_ACKNOWLEDGED_DATA, ANT_CHANNEL]);
  frame.set(page, 4);
  frame[12] = frame.subarray(0, 12).reduce((acc, b) => acc ^ b, 0);
  return frame;
}

function page(number: number): { bytes: Bytes; view: DataView } {
  const bytes = new Uint8Array(8).fill(RESERVED);
  bytes[0] = number;
  return { bytes, view: new DataView(bytes.buffer) };
}

/**
 * Page 51 Track Resistance: simulated grade.
 * Grade: uint16, 0.01 % units, offset −200 % (so 0 % = 20000). Crr: uint8, 5×10⁻⁵ units.
 */
export function trackResistancePage(gradePct: number, crr = DEFAULT_CRR): Bytes {
  const { bytes, view } = page(FEC_PAGE.trackResistance);
  view.setUint16(5, Math.round((clamp(gradePct, -200, 200) + 200) * 100), true);
  view.setUint8(7, clamp(Math.round(crr / 0.00005), 0, 254));
  return bytes;
}

/** Page 49 Target Power (ERG): uint16, 0.25 W units. */
export function targetPowerPage(watts: number): Bytes {
  const { bytes, view } = page(FEC_PAGE.targetPower);
  view.setUint16(6, clamp(Math.round(watts * 4), 0, 0xfffe), true);
  return bytes;
}

/**
 * Page 55 User Configuration.
 * Bytes 1-2 rider weight (0.01 kg). Byte 3 reserved. Byte 4: low nibble wheel
 * diameter offset (0-9 mm), high nibble = bike weight low 4 bits.
 * Byte 5 bike weight high 8 bits (12-bit field, 0.05 kg). Byte 6 wheel
 * diameter in 0.01 m steps (the offset adds the last millimetres). Byte 7 gear
 * ratio (0x00 = not set).
 *
 * The wheel is given as a circumference, as tyre tables and bike computers
 * list it; the diameter sent is circumference / π (2096 mm → 667 mm).
 */
export function userConfigurationPage({ riderKg, bikeKg, wheelMm = DEFAULT_WHEEL_MM }: RiderWeights): Bytes {
  const { bytes, view } = page(FEC_PAGE.userConfiguration);
  view.setUint16(1, clamp(Math.round(riderKg * 100), 0, 0xfffe), true);
  const bike = clamp(Math.round(bikeKg / 0.05), 0, 0xffe);
  const diameterMm = clamp(Math.round(wheelMm / Math.PI), 0, 2540);
  bytes[4] = ((bike & 0x0f) << 4) | (diameterMm % 10);
  bytes[5] = bike >> 4;
  bytes[6] = clamp(Math.floor(diameterMm / 10), 0, 254);
  bytes[7] = 0x00;
  return bytes;
}

/**
 * Page 1 Calibration Request: asks the trainer to start a spin-down
 * calibration. Byte 1: bit 7 = spin-down, bit 6 = zero offset (a power-meter
 * calibration that a Vortex doesn't have). Byte 2 is 0x00, the rest 0xFF. The
 * trainer then sends page 2 while it runs and page 1 with the result.
 *
 * Matches the request in Tacx's own BLE example app (abellono/tacx-ios-bluetooth-example,
 * `sendCalibrationRequestForSpinDown`), which ran spin-downs on a Vortex. An
 * earlier version here set bit 6, which got no reply from the trainer.
 */
export function spinDownRequestPage(): Bytes {
  const { bytes } = page(FEC_PAGE.calibrationRequest);
  bytes[1] = 0x80;
  bytes[2] = 0x00;
  return bytes;
}

/**
 * Page 70 Request Data Page, asking for page 71 Command Status once. The
 * trainer doesn't send page 71 by itself, so this is how we learn whether it
 * accepted the last command.
 */
export function requestCommandStatusPage(): Bytes {
  const { bytes } = page(FEC_PAGE.requestDataPage);
  bytes[5] = 0x01; // transmit once
  bytes[6] = FEC_PAGE.commandStatus;
  bytes[7] = 0x01; // request a data page
  return bytes;
}
