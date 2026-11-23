import { describe, expect, it } from 'vitest';
import { view } from '../testUtils';
import {
  describeFtmsResult,
  parseFtmsFeatures,
  parseFtmsResponse,
  requestControlCommand,
  simulationCommand,
  startCommand,
  targetPowerCommand,
} from './ftmsCommands';

const bytes = (u: Uint8Array) => Array.from(u);

describe('FTMS control point commands', () => {
  it('encodes request control and start', () => {
    expect(bytes(requestControlCommand())).toEqual([0x00]);
    expect(bytes(startCommand())).toEqual([0x07]);
  });

  it('encodes 0x11 simulation with grade in 0.01 % and default Crr/Cw', () => {
    // 4.5 % → 450 = 0x01C2; Crr 0.004 → 40; Cw 0.51 → 51
    expect(bytes(simulationCommand(4.5))).toEqual([0x11, 0x00, 0x00, 0xc2, 0x01, 40, 51]);
  });

  it('encodes a negative grade as signed', () => {
    // −2.5 % → −250 = 0xFF06
    expect(bytes(simulationCommand(-2.5)).slice(3, 5)).toEqual([0x06, 0xff]);
  });

  it('encodes 0x05 target power in watts', () => {
    expect(bytes(targetPowerCommand(250))).toEqual([0x05, 0xfa, 0x00]);
    expect(bytes(targetPowerCommand(-5))).toEqual([0x05, 0, 0]);
  });

  it('parses a control point reply', () => {
    expect(parseFtmsResponse(view([0x80, 0x11, 0x01]))).toEqual({ requestOp: 0x11, result: 0x01 });
    expect(parseFtmsResponse(view([0x11, 0x00]))).toBeNull();
  });

  it('reads simulation and power support from the feature characteristic', () => {
    expect(parseFtmsFeatures(view([0, 0, 0, 0, 0x08, 0x20, 0, 0]))).toEqual({ grade: true, erg: true });
    expect(parseFtmsFeatures(view([0, 0, 0, 0, 0x08, 0, 0, 0]))).toEqual({ grade: false, erg: true });
    expect(parseFtmsFeatures(view([0, 0, 0]))).toBeNull();
  });

  it('explains a refused command', () => {
    expect(describeFtmsResult(0x00, 0x05)).toMatch(/another app/);
    expect(describeFtmsResult(0x11, 0x02)).toMatch(/doesn't support the grade/);
  });
});
