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

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type LogLevel = 'info' | 'warn' | 'error';

/** Strings from the standard Device Information service, when readable. */
export interface DeviceInfo {
  manufacturer?: string;
  model?: string;
  firmware?: string;
}
