import { describe, expect, it } from 'vitest';
import { view } from '../testUtils';
import { parseCyclingPowerMeasurement } from './cyclingPower';

describe('parseCyclingPowerMeasurement', () => {
  it('reads power only', () => {
    expect(parseCyclingPowerMeasurement(view([0x00, 0x00, 0xfa, 0x00]))).toEqual({ power: 250 });
  });

  it('reads wheel and crank revolution data (Auuki fixture 30-00-21-00-2A-…)', () => {
    const m = parseCyclingPowerMeasurement(
      view([0x30, 0x00, 0x21, 0x00, 0x2a, 0x00, 0x00, 0x00, 0xc4, 0x60, 0x12, 0x00, 0xf7, 0x04]),
    );
    expect(m).toEqual({
      power: 33,
      wheelRevs: 42,
      wheelEventTime: 0x60c4,
      crankRevs: 18,
      crankEventTime: 0x04f7,
    });
  });

  it('skips pedal balance and accumulated torque before crank data', () => {
    // flags: balance (0) + torque (2) + crank (5) = 0b0010_0101
    const m = parseCyclingPowerMeasurement(view([0x25, 0x00, 0x2c, 0x01, 100, 0x10, 0x00, 5, 0, 0x00, 0x04]));
    expect(m).toEqual({ power: 300, crankRevs: 5, crankEventTime: 1024 });
  });

  it('returns null when too short for flags + power', () => {
    expect(parseCyclingPowerMeasurement(view([0x00, 0x00, 0x01]))).toBeNull();
  });
});
