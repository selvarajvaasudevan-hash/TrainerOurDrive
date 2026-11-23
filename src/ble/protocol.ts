import type { ProtocolPreference, TrainerProtocol } from './types';
import { SERVICE } from './uuids';

/** Auto-selection order: FTMS is the open standard, FE-C is the Tacx fallback, CPS is read-only. */
export const PROTOCOL_ORDER: readonly TrainerProtocol[] = ['ftms', 'fec', 'cps'];

export const PROTOCOL_SERVICE: Record<TrainerProtocol, string> = {
  ftms: SERVICE.fitnessMachine,
  fec: SERVICE.tacxFec,
  cps: SERVICE.cyclingPower,
};

/** Picks the single protocol to use from the services the device exposed. */
export function chooseProtocol(
  availableServices: readonly string[],
  preference: ProtocolPreference,
): TrainerProtocol | null {
  const available = new Set(availableServices.map((u) => u.toLowerCase()));
  if (preference !== 'auto') {
    return available.has(PROTOCOL_SERVICE[preference]) ? preference : null;
  }
  return PROTOCOL_ORDER.find((p) => available.has(PROTOCOL_SERVICE[p])) ?? null;
}
