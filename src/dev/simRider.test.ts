import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLive } from '@/store/live';
import { initSimRider, simWatts } from './simRider';

describe('?sim simulated rider', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads a sensible wattage from the URL and ignores anything else', () => {
    expect(simWatts('?sim=150')).toBe(150);
    expect(simWatts('?room=ABCDEF&sim=212.6')).toBe(213);
    expect(simWatts('')).toBeNull();
    expect(simWatts('?sim=')).toBeNull();
    expect(simWatts('?sim=0')).toBeNull();
    expect(simWatts('?sim=-50')).toBeNull();
    expect(simWatts('?sim=99999')).toBeNull();
    expect(simWatts('?sim=fast')).toBeNull();
  });

  it('does nothing without the parameter', () => {
    vi.stubGlobal('window', { location: { search: '' } });
    const before = useLive.getState().trainer;
    initSimRider();
    expect(useLive.getState().trainer).toBe(before);
  });

  it('acts as a connected trainer sending constant power', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { location: { search: '?sim=150' } });
    initSimRider();
    expect(useLive.getState().trainer).toMatchObject({ status: 'connected', name: 'Simulated rider (150 W)', control: null });
    vi.advanceTimersByTime(1000);
    expect(useLive.getState().power?.value).toBe(150);
    expect(useLive.getState().cadence?.value).toBe(85);
  });
});
