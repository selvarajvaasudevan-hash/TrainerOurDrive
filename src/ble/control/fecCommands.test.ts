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

  it('encodes page 55 rider and bike weight', () => {
    // rider 75 kg → 7500 = 0x1D4C; bike 9 kg → 180 = 0x0B4 split as low nibble 0x4 and high byte 0x0B
    expect(bytes(userConfigurationPage({ riderKg: 75, bikeKg: 9 }))).toEqual([
      0x37, 0x4c, 0x1d, 0xff, 0x4f, 0x0b, 0x46, 0x00,
    ]);
  });

  it('encodes page 70 asking once for page 71', () => {
    expect(bytes(requestCommandStatusPage())).toEqual([0x46, 0xff, 0xff, 0xff, 0xff, 0x01, 0x47, 0x01]);
  });
});
