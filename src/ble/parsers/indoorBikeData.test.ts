import { describe, expect, it } from 'vitest';
import { view } from '../testUtils';
import { parseIndoorBikeData } from './indoorBikeData';

// Fixtures from Auuki test/ble/indoor-bike-data.test.js
const KMH_32_74 = 32.74 / 3.6;

describe('parseIndoorBikeData', () => {
  it('reads speed, cadence and power', () => {
    const d = parseIndoorBikeData(view([0x44, 0x00, 202, 12, 160, 0, 44, 1]));
    expect(d.speed).toBeCloseTo(KMH_32_74, 5);
    expect(d.cadence).toBe(80);
    expect(d.power).toBe(300);
    expect(d.heartRate).toBeUndefined();
  });

  it('reads heart rate when bit 9 is set', () => {
    const d = parseIndoorBikeData(view([0x44, 0x02, 202, 12, 160, 0, 44, 1, 143]));
    expect(d.power).toBe(300);
    expect(d.heartRate).toBe(143);
  });

  it('reads 24-bit total distance before power', () => {
    const d = parseIndoorBikeData(view([0x54, 0x02, 202, 12, 160, 0, 211, 164, 0, 44, 1, 143]));
    expect(d).toMatchObject({ cadence: 80, distance: 42195, power: 300, heartRate: 143 });
  });

  it('omits speed when the "More Data" bit is set', () => {
    const d = parseIndoorBikeData(view([0x45, 0x00, 160, 0, 44, 1]));
    expect(d.speed).toBeUndefined();
    expect(d).toMatchObject({ cadence: 80, power: 300 });
  });

  it('skips resistance level and reads it as signed', () => {
    // flags: cadence (2) + resistance (5) + power (6) = 0b0110_0100, plus speed present
    const d = parseIndoorBikeData(view([0x64, 0x00, 0, 0, 180, 0, 0xfb, 0xff, 0xc8, 0x00]));
    expect(d).toMatchObject({ speed: 0, cadence: 90, resistance: -5, power: 200 });
  });

  it('returns the fields that fit when a packet is truncated', () => {
    const d = parseIndoorBikeData(view([0x44, 0x00, 202, 12, 160, 0, 44]));
    expect(d.cadence).toBe(80);
    expect(d.power).toBeUndefined();
  });

  it('returns nothing for an empty packet', () => {
    expect(parseIndoorBikeData(view([]))).toEqual({});
  });
});
