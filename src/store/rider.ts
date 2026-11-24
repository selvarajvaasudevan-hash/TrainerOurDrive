import { DEFAULT_WHEEL_MM, type RiderWeights } from '@/ble/types';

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

export const WHEEL_LIMITS = { min: 1500, max: 2500 } as const;

/** Common sizes with their circumference in mm (the values Garmin and Tacx use). */
export const WHEEL_SIZES: { mm: number; label: string }[] = [
  { mm: 2086, label: '700x20c' },
  { mm: 2096, label: '700x23c' },
  { mm: 2105, label: '700x25c' },
  { mm: 2136, label: '700x28c' },
  { mm: 2155, label: '700x32c' },
  { mm: 2168, label: '700x35c' },
  { mm: 2200, label: '700x40c' },
  { mm: 2281, label: '29x2.25"' },
];

export const DEFAULT_RIDER: RiderWeights = { riderKg: 75, bikeKg: 9, wheelMm: DEFAULT_WHEEL_MM };

export function isValidRider(r: RiderWeights): boolean {
  const wheel = r.wheelMm ?? DEFAULT_WHEEL_MM;
  return (
    Number.isFinite(wheel) &&
    wheel >= WHEEL_LIMITS.min &&
    wheel <= WHEEL_LIMITS.max &&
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
    const rider = {
      riderKg: Number(parsed.riderKg),
      bikeKg: Number(parsed.bikeKg),
      // Saved before wheel size existed: fall back to the default.
      wheelMm: parsed.wheelMm === undefined ? DEFAULT_WHEEL_MM : Number(parsed.wheelMm),
    };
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
