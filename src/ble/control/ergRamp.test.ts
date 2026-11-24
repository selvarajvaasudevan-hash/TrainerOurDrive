import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErgRamp, softStartFrom } from './ergRamp';

describe('softStartFrom', () => {
  it('starts at the rider\'s power, within the floor and the target', () => {
    expect(softStartFrom(150, 90)).toBe(90);
    expect(softStartFrom(150, 90.4)).toBe(90);
    expect(softStartFrom(150, 20)).toBe(50); // below the floor
    expect(softStartFrom(150, 300)).toBe(150); // already above the target: go straight there
  });

  it('starts at the floor when there is no power reading', () => {
    expect(softStartFrom(150, null)).toBe(50);
    expect(softStartFrom(150, 0)).toBe(50);
  });

  it('never starts above a low target', () => {
    expect(softStartFrom(40, null)).toBe(40);
    expect(softStartFrom(40, 10)).toBe(40);
  });
});

describe('ErgRamp', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends the start at once, then steps up a second at a time and stops at the target', () => {
    const sent: number[] = [];
    const ramp = new ErgRamp((w) => sent.push(w));
    ramp.to(150, 50);
    expect(sent).toEqual([50]);
    vi.advanceTimersByTime(10_000);
    expect(sent).toEqual([50, 65, 80, 95, 110, 125, 140, 150]);
    expect(ramp.active).toBe(false);
    expect(ramp.now).toBe(150);
  });

  it('steps down too, and sends only once when already there', () => {
    const down: number[] = [];
    new ErgRamp((w) => down.push(w)).to(100, 130);
    vi.advanceTimersByTime(5000);
    expect(down).toEqual([130, 115, 100]);

    const same: number[] = [];
    const ramp = new ErgRamp((w) => same.push(w));
    ramp.to(120, 120);
    vi.advanceTimersByTime(5000);
    expect(same).toEqual([120]);
    expect(ramp.active).toBe(false);
  });

  it('restarts from a new start when the target changes, without duplicate timers', () => {
    const sent: number[] = [];
    const ramp = new ErgRamp((w) => sent.push(w));
    ramp.to(200, 50);
    vi.advanceTimersByTime(2000); // 50, 65, 80
    ramp.to(100, ramp.now!);
    vi.advanceTimersByTime(3000);
    expect(sent).toEqual([50, 65, 80, 80, 95, 100]);
  });

  it('stops stepping on request and goes idle', () => {
    const sent: number[] = [];
    const ramp = new ErgRamp((w) => sent.push(w));
    ramp.to(150, 50);
    vi.advanceTimersByTime(1000);
    ramp.stop();
    vi.advanceTimersByTime(10_000);
    expect(sent).toEqual([50, 65]);
    expect(ramp.now).toBeNull();
    expect(ramp.active).toBe(false);
  });
});
