import type { RiderWeights } from '@/ble/types';

/**
 * Rider and bike weight, kept in this browser until accounts arrive in M5.
 * Storage can be missing or blocked (private windows, previews), so every
 * access is guarded and the defaults always work.
 */
const STORAGE_KEY = 'trainerourdrive.rider';

export const RIDER_LIMITS = {
  riderKg: { min: 30, max: 200 },
  bikeKg: { min: 4, max: 40 },
} as const;

export const DEFAULT_RIDER: RiderWeights = { riderKg: 75, bikeKg: 9 };

export function isValidRider(r: RiderWeights): boolean {
  return (
    Number.isFinite(r.riderKg) &&
    Number.isFinite(r.bikeKg) &&
    r.riderKg >= RIDER_LIMITS.riderKg.min &&
    r.riderKg <= RIDER_LIMITS.riderKg.max &&
    r.bikeKg >= RIDER_LIMITS.bikeKg.min &&
    r.bikeKg <= RIDER_LIMITS.bikeKg.max
  );
}

export function loadRider(): RiderWeights {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_RIDER;
    const parsed = JSON.parse(raw) as Partial<RiderWeights>;
    const rider = { riderKg: Number(parsed.riderKg), bikeKg: Number(parsed.bikeKg) };
    return isValidRider(rider) ? rider : DEFAULT_RIDER;
  } catch {
    return DEFAULT_RIDER;
  }
}

export function saveRider(rider: RiderWeights): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(rider));
  } catch {
    // Not saved; the value still applies for this visit.
  }
}
