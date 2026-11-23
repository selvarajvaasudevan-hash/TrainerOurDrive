/**
 * Turns cumulative crank revolutions + last crank event time (1/1024 s ticks),
 * as sent by Cycling Power and CSC sensors, into rpm. Both counters are uint16
 * and roll over, so deltas are taken modulo 65536.
 *
 * The sensor repeats the last event while the cranks are still, so cadence is
 * held for `stopAfterMs` and then drops to 0.
 */
export class CrankCadence {
  private last: { revs: number; time: number } | null = null;
  private lastEventAt = 0;
  private rpm = 0;

  constructor(
    private readonly stopAfterMs = 3000,
    private readonly maxRpm = 250,
  ) {}

  update(revs: number, eventTime: number, now: number): number {
    if (!this.last) {
      this.last = { revs, time: eventTime };
      this.lastEventAt = now;
      return this.rpm;
    }

    const dRevs = (revs - this.last.revs + 0x10000) % 0x10000;
    const dTicks = (eventTime - this.last.time + 0x10000) % 0x10000;

    if (dRevs > 0 && dTicks > 0) {
      const rpm = (dRevs * 60 * 1024) / dTicks;
      if (rpm <= this.maxRpm) this.rpm = Math.round(rpm);
      this.last = { revs, time: eventTime };
      this.lastEventAt = now;
    } else if (now - this.lastEventAt > this.stopAfterMs) {
      this.rpm = 0;
    }
    return this.rpm;
  }
}
