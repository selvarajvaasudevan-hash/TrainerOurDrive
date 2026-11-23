// Opcodes and layouts follow the Bluetooth FTMS spec, cross-checked against
// Auuki src/ble/ftms/control-point.js (AGPL-3.0) and GlobeRide src/lib/ftms.ts (MIT).
import type { Bytes, ControlCapabilities } from '../types';

export const FTMS_OP = {
  requestControl: 0x00,
  reset: 0x01,
  setTargetPower: 0x05,
  startOrResume: 0x07,
  setIndoorBikeSimulation: 0x11,
  response: 0x80,
} as const;

export const FTMS_RESULT = {
  success: 0x01,
  notSupported: 0x02,
  invalidParameter: 0x03,
  failed: 0x04,
  notPermitted: 0x05,
} as const;

/** Fitness Machine Status (0x2ADA) opcode sent when another client takes control. */
export const FTMS_STATUS_CONTROL_LOST = 0xff;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export const requestControlCommand = (): Bytes => Uint8Array.of(FTMS_OP.requestControl);
export const startCommand = (): Bytes => Uint8Array.of(FTMS_OP.startOrResume);

/**
 * 0x11 Set Indoor Bike Simulation Parameters:
 * wind speed sint16 (0.001 m/s), grade sint16 (0.01 %), Crr uint8 (0.0001), Cw uint8 (0.01 kg/m).
 */
export function simulationCommand(gradePct: number, { windMps = 0, crr = 0.004, cw = 0.51 } = {}): Bytes {
  const bytes = new Uint8Array(7);
  const view = new DataView(bytes.buffer);
  bytes[0] = FTMS_OP.setIndoorBikeSimulation;
  view.setInt16(1, Math.round(clamp(windMps, -32.767, 32.767) * 1000), true);
  view.setInt16(3, Math.round(clamp(gradePct, -327.67, 327.67) * 100), true);
  bytes[5] = clamp(Math.round(crr * 10000), 0, 255);
  bytes[6] = clamp(Math.round(cw * 100), 0, 255);
  return bytes;
}

/** 0x05 Set Target Power: sint16 W. */
export function targetPowerCommand(watts: number): Bytes {
  const bytes = new Uint8Array(3);
  new DataView(bytes.buffer).setInt16(1, clamp(Math.round(watts), 0, 0x7fff), true);
  bytes[0] = FTMS_OP.setTargetPower;
  return bytes;
}

export interface FtmsResponse {
  requestOp: number;
  result: number;
}

/** Control point indication: [0x80, request opcode, result code, ...]. */
export function parseFtmsResponse(view: DataView): FtmsResponse | null {
  if (view.byteLength < 3 || view.getUint8(0) !== FTMS_OP.response) return null;
  return { requestOp: view.getUint8(1), result: view.getUint8(2) };
}

/**
 * Fitness Machine Feature (0x2ACC): uint32 machine features, then uint32
 * target-setting features. Bit 3 = power target, bit 13 = indoor bike simulation.
 */
export function parseFtmsFeatures(view: DataView): ControlCapabilities | null {
  if (view.byteLength < 8) return null;
  const targets = view.getUint32(4, true);
  return { erg: (targets & (1 << 3)) !== 0, grade: (targets & (1 << 13)) !== 0 };
}

const OP_LABEL: Record<number, string> = {
  [FTMS_OP.requestControl]: 'control request',
  [FTMS_OP.reset]: 'reset',
  [FTMS_OP.setTargetPower]: 'ERG target',
  [FTMS_OP.startOrResume]: 'start',
  [FTMS_OP.setIndoorBikeSimulation]: 'grade',
};

export const describeFtmsOp = (op: number): string => OP_LABEL[op] ?? `opcode 0x${op.toString(16).padStart(2, '0')}`;

/** Advice for a non-success result code. */
export function describeFtmsResult(op: number, result: number): string {
  const what = describeFtmsOp(op);
  switch (result) {
    case FTMS_RESULT.notSupported:
      return `The trainer doesn't support the ${what} command.`;
    case FTMS_RESULT.invalidParameter:
      return `The trainer rejected the ${what} value as out of range.`;
    case FTMS_RESULT.notPermitted:
      return `The trainer refused the ${what}: another app may be controlling it. Close Zwift, Tacx Training or similar and try again.`;
    default:
      return `The trainer reported the ${what} failed (result 0x${result.toString(16).padStart(2, '0')}).`;
  }
}
