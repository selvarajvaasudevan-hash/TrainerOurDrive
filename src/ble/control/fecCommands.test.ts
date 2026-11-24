import { describe, expect, it } from 'vitest';
import {
  antFrame,
  requestCommandStatusPage,
  targetPowerPage,
  trackResistancePage,
  userConfigurationPage,
} from './fecCommands';

const bytes = (u: Uint8Array) => Array.from(u);

describe('FE-C command pages', () => {
  it('wraps a page in an acknowledged-data ANT frame with an xor checksum', () => {
    expect(bytes(antFrame(trackResistancePage(0)))).toEqual([
      0xa4, 0x09, 0x4f, 0x05, 0x33, 0xff, 0xff, 0xff, 0xff, 0x20, 0x4e, 0x50, 0xea,
    ]);
  });

  it('refuses a page that is not 8 bytes', () => {
    expect(() => antFrame(new Uint8Array(7))).toThrow();
  });

  it('encodes page 51 grade with the −200 % offset and default Crr 0.004', () => {
    // 4.5 % → (4.5 + 200) × 100 = 20450 = 0x4FE2
    expect(bytes(trackResistancePage(4.5))).toEqual([0x33, 0xff, 0xff, 0xff, 0xff, 0xe2, 0x4f, 0x50]);
    // −5 % → 19500 = 0x4C2C
    expect(bytes(trackResistancePage(-5)).slice(5, 7)).toEqual([0x2c, 0x4c]);
  });

  it('clamps page 51 grade to the ±200 % the field can hold', () => {
    expect(bytes(trackResistancePage(300)).slice(5, 7)).toEqual([0x40, 0x9c]); // 40000
  });

  it('encodes page 49 target power in 0.25 W units', () => {
    // 250 W → 1000 = 0x03E8
    expect(bytes(targetPowerPage(250))).toEqual([0x31, 0xff, 0xff, 0xff, 0xff, 0xff, 0xe8, 0x03]);
    expect(bytes(targetPowerPage(-20)).slice(6)).toEqual([0, 0]);
  });

  it('encodes page 55 rider weight, bike weight and the default 700x25c wheel', () => {
    // rider 75 kg → 7500 = 0x1D4C; bike 9 kg → 180 = 0x0B4 split as low nibble 0x4 and high byte 0x0B
    // 2105 mm circumference → 670 mm diameter: byte 6 = 67 (0x43), offset 0
    expect(bytes(userConfigurationPage({ riderKg: 75, bikeKg: 9 }))).toEqual([
      0x37, 0x4c, 0x1d, 0xff, 0x40, 0x0b, 0x43, 0x00,
    ]);
  });

  it('encodes the wheel as diameter in 0.01 m plus a 0-9 mm offset', () => {
    // 700x23c, 2096 mm → 667 mm: byte 6 = 66 (0x42), offset 7 in the low nibble of byte 4
    const page = bytes(userConfigurationPage({ riderKg: 75, bikeKg: 9, wheelMm: 2096 }));
    expect(page[6]).toBe(0x42);
    expect(page[4]! & 0x0f).toBe(7);
    expect(page[4]! >> 4).toBe(4); // bike weight bits are untouched
    // 29x2.25", 2281 mm → 726 mm: 72 cm and 6 mm
    const big = bytes(userConfigurationPage({ riderKg: 75, bikeKg: 9, wheelMm: 2281 }));
    expect(big[6]).toBe(72);
    expect(big[4]! & 0x0f).toBe(6);
  });

  it('encodes page 70 asking once for page 71', () => {
    expect(bytes(requestCommandStatusPage())).toEqual([0x46, 0xff, 0xff, 0xff, 0xff, 0x01, 0x47, 0x01]);
  });
});
