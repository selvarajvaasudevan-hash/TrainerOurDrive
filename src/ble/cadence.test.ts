import { describe, expect, it } from 'vitest';
import { CrankCadence } from './cadence';

describe('CrankCadence', () => {
  it('returns 0 until it has two events', () => {
    expect(new CrankCadence().update(10, 0, 0)).toBe(0);
  });

  it('computes rpm from revolutions over 1/1024 s ticks', () => {
    const c = new CrankCadence();
    c.update(0, 0, 0);
    expect(c.update(1, 1024, 1000)).toBe(60); // 1 rev in 1 s
    expect(c.update(3, 2048, 2000)).toBe(120); // 2 revs in 1 s
  });

  it('handles uint16 rollover of both counters', () => {
    const c = new CrankCadence();
    c.update(65535, 65024, 0);
    expect(c.update(1, 512, 1000)).toBe(120); // 2 revs in 1024 ticks
  });

  it('holds the last value while events repeat, then drops to 0', () => {
    const c = new CrankCadence(3000);
    c.update(0, 0, 0);
    c.update(1, 1024, 1000);
    expect(c.update(1, 1024, 2500)).toBe(60);
    expect(c.update(1, 1024, 4500)).toBe(0);
  });

  it('ignores implausible spikes', () => {
    const c = new CrankCadence();
    c.update(0, 0, 0);
    c.update(1, 1024, 1000);
    expect(c.update(50, 1100, 1100)).toBe(60);
  });
});
