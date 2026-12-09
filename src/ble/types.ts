/**
 * One decoded sample from a trainer.
 *
 * Field names and units deliberately match GlobeRide's `TrainerData`
 * (globeride/src/types.ts) so this layer can feed GlobeRide's ride loop later
 * without an adapter. Every field is optional: each packet carries only some.
 */
export interface TrainerData {
  /** Wheel / flywheel speed estimated by the trainer, m/s. */
  speed?: number;
  /** Instantaneous power, W. */
  power?: number;
  /** Pedalling cadence, rpm. */
  cadence?: number;
  /** Heart rate, bpm, when the trainer relays one. */
  heartRate?: number;
  /** Total distance reported by the trainer, m. */
  distance?: number;
  /** Resistance level, raw and trainer-specific. */
  resistance?: number;
}

/**
 * The Bluetooth protocol used to talk to a trainer. Only one is ever active per
 * connection: Tacx trainers expose FTMS, FE-C and Cycling Power at the same
 * time, and driving two of them makes resistance jump between both until the
 * trainer is power-cycled (lesson from Auuki's connectable.js).
 */
export type TrainerProtocol = 'ftms' | 'fec' | 'cps';
export type ProtocolPreference = 'auto' | TrainerProtocol;

export const PROTOCOL_LABEL: Record<TrainerProtocol, string> = {
  ftms: 'FTMS (Fitness Machine)',
  fec: 'Tacx FE-C over BLE',
  cps: 'Cycling Power (read-only)',
};

/**
 * What the app wants the trainer to do. 'off' means the app leaves resistance
 * alone and, if it never took control, doesn't even claim it (M1 behaviour).
 */
export type ControlTarget =
  | { mode: 'off' }
  /** Simulated road gradient in percent, + uphill. */
  | { mode: 'grade'; gradePct: number }
  /** ERG: the trainer holds this power whatever the cadence. */
  | { mode: 'erg'; watts: number };

export type ControlMode = ControlTarget['mode'];

/** Which control commands the connected trainer accepts. */
export interface ControlCapabilities {
  grade: boolean;
  erg: boolean;
}

/** Wheel circumference used when none is set, mm (700x25c). */
export const DEFAULT_WHEEL_MM = 2105;

/** Sent to FE-C trainers (page 55) so simulated grades feel right for the rider. */
export interface RiderWeights {
  riderKg: number;
  bikeKg: number;
  /** Rear wheel and tyre circumference, mm. Missing means the default (700x25c). */
  wheelMm?: number;
}

/** FE-C page 25 byte 7: whether the trainer can hold the ERG target at the current speed. */
export type TargetPowerLimit = 'ok' | 'speed-too-low' | 'speed-too-high' | 'unknown';

/** Trainer self-reported state from FE-C page 25. */
export interface TrainerFeedback {
  targetPowerLimit: TargetPowerLimit;
  powerCalibrationRequired: boolean;
  resistanceCalibrationRequired: boolean;
  userConfigurationRequired: boolean;
  /** The raw status nibble (byte 6, bits 4-7): 1 power cal, 2 resistance cal, 4 user configuration. */
  statusBits: number;
}

/** A byte buffer Web Bluetooth accepts for writes (backed by a plain ArrayBuffer). */
export type Bytes = Uint8Array<ArrayBuffer>;

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type LogLevel = 'info' | 'warn' | 'error';

/** Strings from the standard Device Information service, when readable. */
export interface DeviceInfo {
  manufacturer?: string;
  model?: string;
  firmware?: string;
}
