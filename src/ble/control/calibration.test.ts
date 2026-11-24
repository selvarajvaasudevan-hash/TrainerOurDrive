import { describe, expect, it } from 'vitest';
import { parseFecMessage } from '../parsers/fec';
import { antFrame } from '../testUtils';
import {
  idleCalibration,
  isCalibrating,
  onCalibrationMessage,
  requestedCalibration,
} from './calibration';
import { antFrame as commandFrame, spinDownRequestPage } from './fecCommands';

/** Page 2: [2, status, conditions, temp, target speed LE, spin-down time LE]. Status bit 7 = spin-down, bit 6 = zero offset. */
function progress(opts: { spin?: boolean; speed?: 0 | 1 | 2; temp?: 0 | 1 | 2 | 3; targetMps?: number; temperatureC?: number }) {
  const { spin = true, speed = 1, temp = 2, targetMps = 9.722, temperatureC = 20 } = opts;
  const t = Math.round(targetMps * 1000);
  const msg = parseFecMessage(
    antFrame([0x02, spin ? 0x80 : 0x40, (speed << 6) | (temp << 4), Math.round((temperatureC + 25) * 2), t & 0xff, t >> 8, 0x10, 0x27]),
  );
  if (msg?.kind !== 'calibrationProgress') throw new Error('expected page 2');
  return msg;
}

/** Page 1 result: [1, flags, conditions, temp, zero offset LE, spin-down ms LE]. Flag bit 7 = spin-down success. */
function result(ok: boolean, ms = 4300) {
  const msg = parseFecMessage(antFrame([0x01, ok ? 0x80 : 0x00, 0x00, 0x00, 0xff, 0xff, ms & 0xff, ms >> 8]));
  if (msg?.kind !== 'calibrationResult') throw new Error('expected page 1');
  return msg;
}

describe('calibration pages', () => {
  it('reads page 2: pending flags, conditions, temperature, target speed and time', () => {
    expect(progress({ speed: 1, temp: 1, temperatureC: 18, targetMps: 9.722 })).toEqual({
      kind: 'calibrationProgress',
      spinDownPending: true,
      zeroOffsetPending: false,
      speedCondition: 'low',
      temperatureCondition: 'low',
      temperature: 18,
      targetSpeed: 9.722,
      targetSpinDownMs: 10_000,
    });
    expect(progress({ spin: false })).toMatchObject({ spinDownPending: false, zeroOffsetPending: true });
    expect(progress({ spin: true })).toMatchObject({ spinDownPending: true, zeroOffsetPending: false });
    expect(progress({ speed: 2, temp: 2 })).toMatchObject({ speedCondition: 'ok', temperatureCondition: 'ok' });
  });

  it('treats 0xFF and 0xFFFF as not reported', () => {
    const msg = parseFecMessage(antFrame([0x02, 0x80, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff]));
    expect(msg).toMatchObject({ speedCondition: 'na', temperature: undefined, targetSpeed: undefined, targetSpinDownMs: undefined });
  });

  it('reads page 1: success flags and the measured spin-down time', () => {
    expect(result(true, 4300)).toEqual({
      kind: 'calibrationResult',
      spinDownOk: true,
      zeroOffsetOk: false,
      zeroOffset: undefined,
      spinDownMs: 4300,
    });
    expect(result(false)).toMatchObject({ spinDownOk: false });
  });

  it("encodes the spin-down request like Tacx's own example app: page 1, bit 7, then 0x00 and 0xFF fill", () => {
    expect(Array.from(spinDownRequestPage())).toEqual([0x01, 0x80, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff]);
    const frame = Array.from(commandFrame(spinDownRequestPage()));
    expect(frame.slice(0, 12)).toEqual([0xa4, 0x09, 0x4f, 0x05, 0x01, 0x80, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(frame.at(-1)).toBe(frame.slice(0, 12).reduce((a, b) => a ^ b, 0));
  });
});

describe('calibration state machine', () => {
  it('walks request → pedal up → coast → done', () => {
    let s = requestedCalibration;
    expect(isCalibrating(s)).toBe(true);

    s = onCalibrationMessage(s, progress({ speed: 1 }));
    expect(s).toMatchObject({ phase: 'speedUp', targetKmh: 35 });

    s = onCalibrationMessage(s, progress({ speed: 2 }));
    expect(s.phase).toBe('coast');

    s = onCalibrationMessage(s, result(true, 4300));
    expect(s).toMatchObject({ phase: 'done', spinDownMs: 4300 });
    expect(isCalibrating(s)).toBe(false);
  });

  it('never tells the rider to pedal again once coasting, even if the speed condition drops', () => {
    let s = onCalibrationMessage(requestedCalibration, progress({ speed: 2 }));
    expect(s.phase).toBe('coast');
    s = onCalibrationMessage(s, progress({ speed: 1 }));
    expect(s.phase).toBe('coast');
  });

  it('fails with advice when the trainer reports the spin-down did not succeed', () => {
    const s = onCalibrationMessage(onCalibrationMessage(requestedCalibration, progress({ speed: 2 })), result(false));
    expect(s.phase).toBe('failed');
    expect(s.message).toMatch(/Warm up/);
  });

  it('ignores messages when no calibration is running', () => {
    expect(onCalibrationMessage(idleCalibration, progress({ speed: 2 }))).toBe(idleCalibration);
    expect(onCalibrationMessage(idleCalibration, result(true))).toBe(idleCalibration);
  });

  it('accepts either calibration flag, since only a spin-down is ever requested', () => {
    expect(onCalibrationMessage(requestedCalibration, progress({ spin: false, speed: 1 })).phase).toBe('speedUp');
    const other = parseFecMessage(antFrame([0x01, 0x40, 0x00, 0x00, 0xff, 0xff, 0xcc, 0x10]));
    if (other?.kind !== 'calibrationResult') throw new Error('expected page 1');
    expect(onCalibrationMessage(requestedCalibration, other)).toMatchObject({ phase: 'done', spinDownMs: 4300 });
    // A page with neither flag isn't a calibration in progress.
    const none = parseFecMessage(antFrame([0x02, 0x00, 0x80, 0xff, 0xff, 0xff, 0xff, 0xff]));
    if (none?.kind !== 'calibrationProgress') throw new Error('expected page 2');
    expect(onCalibrationMessage(requestedCalibration, none)).toBe(requestedCalibration);
  });

  it('keeps the last target and notes a cold trainer', () => {
    let s = onCalibrationMessage(requestedCalibration, progress({ speed: 1, temp: 1 }));
    expect(s.temperature).toBe('low');
    const noTarget = parseFecMessage(antFrame([0x02, 0x40, 0x40, 0xff, 0xff, 0xff, 0xff, 0xff]));
    if (noTarget?.kind !== 'calibrationProgress') throw new Error('expected page 2');
    s = onCalibrationMessage(s, noTarget);
    expect(s.targetKmh).toBe(35);
  });
});
