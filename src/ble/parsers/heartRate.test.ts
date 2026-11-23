import { describe, expect, it } from 'vitest';
import { view } from '../testUtils';
import { parseHeartRateMeasurement } from './heartRate';

// Fixtures from Auuki test/ble/heart-rate-measurement.test.js
describe('parseHeartRateMeasurement', () => {
  it('reads an 8-bit heart rate', () => {
    expect(parseHeartRateMeasurement(view([0, 81]))).toEqual({ heartRate: 81, rrIntervals: [] });
  });

  it('reads a 16-bit heart rate', () => {
    expect(parseHeartRateMeasurement(view([0b1, 44, 1]))?.heartRate).toBe(300);
  });

  it('reads RR intervals in seconds', () => {
    const m = parseHeartRateMeasurement(view([0b1_0000, 68, 114, 3, 138, 3]));
    expect(m).toEqual({ heartRate: 68, rrIntervals: [882 / 1024, 906 / 1024] });
  });

  it('skips energy expended before RR intervals', () => {
    const m = parseHeartRateMeasurement(view([0b1_1000, 67, 208, 7, 114, 3]));
    expect(m).toEqual({ heartRate: 67, rrIntervals: [882 / 1024] });
  });

  it('returns null for a truncated packet', () => {
    expect(parseHeartRateMeasurement(view([0b1, 44]))).toBeNull();
  });
});
