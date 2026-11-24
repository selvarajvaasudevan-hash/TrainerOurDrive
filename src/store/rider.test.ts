import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WHEEL_MM } from '@/ble/types';
import { DEFAULT_RIDER, isValidRider, loadRider, saveRider } from './rider';

function stubStorage(initial?: string) {
  const store = new Map<string, string>();
  if (initial !== undefined) store.set('trainerourdrive.rider', initial);
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
}

describe('rider settings', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('defaults to a 700x25c wheel', () => {
    expect(DEFAULT_RIDER.wheelMm).toBe(DEFAULT_WHEEL_MM);
  });

  it('keeps the wheel size when saved and loaded', () => {
    stubStorage();
    saveRider({ riderKg: 75, bikeKg: 10, wheelMm: 2096 });
    expect(loadRider()).toEqual({ riderKg: 75, bikeKg: 10, wheelMm: 2096 });
  });

  it('still loads settings saved before wheel size existed', () => {
    stubStorage(JSON.stringify({ riderKg: 91, bikeKg: 9 }));
    expect(loadRider()).toEqual({ riderKg: 91, bikeKg: 9, wheelMm: DEFAULT_WHEEL_MM });
  });

  it('falls back to the defaults for impossible values', () => {
    stubStorage(JSON.stringify({ riderKg: 75, bikeKg: 9, wheelMm: 12 }));
    expect(loadRider()).toEqual(DEFAULT_RIDER);
    expect(isValidRider({ riderKg: 75, bikeKg: 9, wheelMm: 99999 })).toBe(false);
    expect(isValidRider({ riderKg: 75, bikeKg: 9 })).toBe(true);
  });
});
