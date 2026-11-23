import { describe, expect, it } from 'vitest';
import { chooseProtocol } from './protocol';
import { SERVICE } from './uuids';

// What a Tacx Flux exposes (Auuki test/ble/Tacx Flux 46731 - copy.xml), plus FE-C.
const TACX = [SERVICE.deviceInformation, SERVICE.cyclingPower, SERVICE.fitnessMachine, SERVICE.tacxFec];
const TACX_NO_FTMS = [SERVICE.deviceInformation, SERVICE.cyclingPower, SERVICE.tacxFec];

describe('chooseProtocol', () => {
  it('prefers FTMS when everything is offered', () => {
    expect(chooseProtocol(TACX, 'auto')).toBe('ftms');
  });

  it('falls back to FE-C on Tacx firmware without FTMS', () => {
    expect(chooseProtocol(TACX_NO_FTMS, 'auto')).toBe('fec');
  });

  it('falls back to Cycling Power for a plain power meter', () => {
    expect(chooseProtocol([SERVICE.cyclingPower], 'auto')).toBe('cps');
  });

  it('honours a forced protocol only when it is offered', () => {
    expect(chooseProtocol(TACX, 'fec')).toBe('fec');
    expect(chooseProtocol(TACX_NO_FTMS, 'ftms')).toBeNull();
  });

  it('matches UUIDs case-insensitively', () => {
    expect(chooseProtocol([SERVICE.tacxFec.toUpperCase()], 'auto')).toBe('fec');
  });

  it('returns null when nothing usable is offered', () => {
    expect(chooseProtocol([SERVICE.heartRate], 'auto')).toBeNull();
  });
});
