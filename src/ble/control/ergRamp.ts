/** Watts added per second while easing into an ERG target. */
export const ERG_RAMP_W_PER_S = 15;
/** First step of a soft start from a standstill, W. */
export const ERG_MIN_START_W = 50;

/**
 * Where a soft start begins: the rider's current power (so the trainer
 * doesn't suddenly demand more than they're giving), but not below a gentle
 * floor and never above the target. No power reading (not pedalling) starts at the floor.
 */
export function softStartFrom(target: number, powerNow: number | null): number {
  const floor = Math.min(ERG_MIN_START_W, target);
  if (powerNow === null || !(powerNow > 0)) return floor;
  return Math.min(target, Math.max(floor, Math.round(powerNow)));
}

/**
 * Eases the ERG target from one value to another a step per second, instead
 * of jumping. Starting ERG at low wheel speed with a high target is what makes
 * it feel like hitting a wall (the rider slows, the trainer adds more, and so on).
 */
export class ErgRamp {
  private timer: ReturnType<typeof setInterval> | null = null;
  private value: number | null = null;

  constructor(
    private readonly send: (watts: number) => void,
    private readonly ratePerStep = ERG_RAMP_W_PER_S,
    private readonly intervalMs = 1000,
  ) {}

  /** The value last sent while ramping; null when idle. */
  get now(): number | null {
    return this.value;
  }

  get active(): boolean {
    return this.timer !== null;
  }

  /** Sends `from` straight away, then steps to `target`. Sends `target` at once if they're the same. */
  to(target: number, from: number): void {
    this.stop();
    this.value = from;
    this.send(from);
    if (from === target) return;
    this.timer = setInterval(() => {
      const next = this.value! < target ? Math.min(target, this.value! + this.ratePerStep) : Math.max(target, this.value! - this.ratePerStep);
      this.value = next;
      this.send(next);
      if (next === target) this.clearTimer();
    }, this.intervalMs);
  }

  /** Stops stepping. The last sent value stays in force on the trainer. */
  stop(): void {
    this.clearTimer();
    this.value = null;
  }

  private clearTimer(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
