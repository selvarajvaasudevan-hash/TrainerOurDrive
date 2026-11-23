import { describe, expect, it } from 'vitest';
import { antFrame, view } from '../testUtils';
import { fecToTrainerData, parseFecMessage } from './fec';

describe('parseFecMessage', () => {
  it('reads page 25 power and cadence, masking the trainer status nibble', () => {
    // power 300 W = 0x12C → byte 5 = 0x2C, byte 6 low nibble = 0x1; status nibble 0x3
    const msg = parseFecMessage(antFrame([0x19, 7, 90, 0x10, 0x27, 0x2c, 0x31, 0x20]));
    expect(msg).toMatchObject({ kind: 'trainer', eventCount: 7, cadence: 90, accumulatedPower: 10000, power: 300 });
    expect(fecToTrainerData(msg!)).toEqual({ power: 300, cadence: 90 });
  });

  it('reads page 25 trainer status and target power flags', () => {
    // status nibble 0x3: power + resistance calibration required; byte 7 = 0x20: at target
    expect(parseFecMessage(antFrame([0x19, 7, 90, 0x10, 0x27, 0x2c, 0x31, 0x20]))).toMatchObject({
      feedback: {
        targetPowerLimit: 'ok',
        powerCalibrationRequired: true,
        resistanceCalibrationRequired: true,
        userConfigurationRequired: false,
      },
    });
    // status nibble 0x4: user configuration required; byte 7 bits 0-1 = 1: speed too low
    expect(parseFecMessage(antFrame([0x19, 0, 0, 0, 0, 0, 0x40, 0x31]))).toMatchObject({
      feedback: { targetPowerLimit: 'speed-too-low', userConfigurationRequired: true, powerCalibrationRequired: false },
    });
  });

  it('reads page 71 command status and keeps the echoed bytes', () => {
    const msg = parseFecMessage(antFrame([0x47, 51, 5, 0, 0xff, 0xe2, 0x4f, 0x50]));
    expect(msg).toMatchObject({ kind: 'commandStatus', lastCommand: 51, sequence: 5, status: 'pass' });
    if (msg?.kind !== 'commandStatus') throw new Error('expected page 71');
    expect(msg.data.getUint16(1, true)).toBe(20450);
    expect(fecToTrainerData(msg)).toEqual({});
  });

  it('treats 0xFFF power and 0xFF cadence as missing', () => {
    const msg = parseFecMessage(antFrame([0x19, 0, 0xff, 0, 0, 0xff, 0x0f, 0]));
    expect(fecToTrainerData(msg!)).toEqual({ power: undefined, cadence: undefined });
  });

  it('reads page 16 speed in m/s (Auuki leaves this at 0)', () => {
    // 8.333 m/s = 30 km/h → 8333 = 0x208D
    const msg = parseFecMessage(antFrame([0x10, 25, 40, 120, 0x8d, 0x20, 0xff, 0x24]));
    expect(msg).toMatchObject({ kind: 'general', elapsedTime: 10, heartRate: undefined });
    expect(fecToTrainerData(msg!).speed).toBeCloseTo(8.333, 3);
  });

  it('reads page 16 heart rate when valid', () => {
    const msg = parseFecMessage(antFrame([0x10, 25, 0, 0, 0, 0, 142, 0]));
    expect(fecToTrainerData(msg!).heartRate).toBe(142);
  });

  it('accepts a bare 8-byte data page', () => {
    const msg = parseFecMessage(view([0x19, 1, 85, 0, 0, 0xfa, 0x00, 0]));
    expect(fecToTrainerData(msg!)).toEqual({ power: 250, cadence: 85 });
  });

  it('passes other pages through without data', () => {
    const msg = parseFecMessage(antFrame([0x50, 0, 0, 0, 0, 0, 0, 0]));
    expect(msg).toEqual({ kind: 'other', page: 0x50 });
    expect(fecToTrainerData(msg!)).toEqual({});
  });

  it('rejects packets that are neither an ANT frame nor a data page', () => {
    expect(parseFecMessage(view([1, 2, 3]))).toBeNull();
  });
});
