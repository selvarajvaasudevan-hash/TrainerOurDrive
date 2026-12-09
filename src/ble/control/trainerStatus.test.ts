import { describe, expect, it } from 'vitest';
import { parseFecMessage } from '../parsers/fec';
import { antFrame } from '../testUtils';
import type { TrainerFeedback } from '../types';
import { StatusWatcher, describeStatusBits } from './trainerStatus';

const fb = (over: Partial<TrainerFeedback> = {}): TrainerFeedback => ({
  targetPowerLimit: 'ok',
  powerCalibrationRequired: false,
  resistanceCalibrationRequired: false,
  userConfigurationRequired: false,
  statusBits: 0,
  ...over,
});

/** What the Vortex sent after an automatic reconnect: page 25 byte 6 = 0x60. */
function pageWithByte6(byte6: number): TrainerFeedback {
  const msg = parseFecMessage(antFrame([0x19, 7, 90, 0x10, 0x27, 0x2c, byte6, 0x20]));
  if (msg?.kind !== 'trainer') throw new Error('expected page 25');
  return msg.feedback;
}

describe('page 25 status bits', () => {
  it('reads 0x60 as resistance calibration AND user configuration required', () => {
    expect(pageWithByte6(0x60)).toMatchObject({
      powerCalibrationRequired: false,
      resistanceCalibrationRequired: true,
      userConfigurationRequired: true,
      statusBits: 0x6,
    });
  });

  it('ignores the power bits in the low nibble of byte 6', () => {
    expect(pageWithByte6(0x6f)).toMatchObject({ statusBits: 0x6, userConfigurationRequired: true });
    expect(pageWithByte6(0x0c)).toMatchObject({ statusBits: 0, userConfigurationRequired: false });
  });

  it('reads each bit on its own', () => {
    expect(pageWithByte6(0x10)).toMatchObject({ powerCalibrationRequired: true, resistanceCalibrationRequired: false, userConfigurationRequired: false });
    expect(pageWithByte6(0x20)).toMatchObject({ powerCalibrationRequired: false, resistanceCalibrationRequired: true, userConfigurationRequired: false });
    expect(pageWithByte6(0x40)).toMatchObject({ powerCalibrationRequired: false, resistanceCalibrationRequired: false, userConfigurationRequired: true });
  });
});

describe('describeStatusBits', () => {
  it('names each flag that is up, with the raw bits', () => {
    expect(describeStatusBits(fb())).toBe('ok, nothing required (bits 0x0)');
    expect(describeStatusBits(fb({ userConfigurationRequired: true, statusBits: 4 }))).toBe('user configuration required (bits 0x4)');
    expect(describeStatusBits(pageWithByte6(0x60))).toBe('resistance calibration required + user configuration required (bits 0x6)');
    expect(describeStatusBits(fb({ powerCalibrationRequired: true, resistanceCalibrationRequired: true, userConfigurationRequired: true, statusBits: 7 }))).toBe(
      'power calibration required + resistance calibration required + user configuration required (bits 0x7)',
    );
  });
});

describe('StatusWatcher', () => {
  it('speaks the first time it sees a status and then only when it changes', () => {
    const w = new StatusWatcher();
    const lines = [pageWithByte6(0x20), pageWithByte6(0x20), pageWithByte6(0x2a), pageWithByte6(0x60), pageWithByte6(0x60), pageWithByte6(0x00), pageWithByte6(0x20)].map((f) => w.update(f));
    expect(lines).toEqual([
      'status: resistance calibration required (bits 0x2)',
      null,
      null, // the power nibble changed, not the status
      'status: resistance calibration required + user configuration required (bits 0x6)',
      null,
      'status: ok, nothing required (bits 0x0)',
      'status: resistance calibration required (bits 0x2)',
    ]);
  });

  it('starts afresh for a new connection, so the first status after a reconnect is logged again', () => {
    const f = pageWithByte6(0x60);
    expect(new StatusWatcher().update(f)).not.toBeNull();
    expect(new StatusWatcher().update(f)).not.toBeNull();
  });
});
