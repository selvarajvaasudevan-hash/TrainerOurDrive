export type Job = () => Promise<void>;

export interface CommandQueueOptions {
  /** Minimum time between the starts of two jobs. */
  minIntervalMs: number;
  onError(key: string, err: unknown): void;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Serialises trainer commands. Only one job runs at a time, and jobs start at
 * least `minIntervalMs` apart, so a grade slider being dragged turns into one
 * write per second instead of a flood the trainer drops or rejects.
 *
 * Jobs are keyed: pushing a key that is already waiting replaces that job in
 * place, so only the newest grade or power target is sent ("latest wins")
 * while one-off setup jobs keep their place ahead of it.
 */
export class CommandQueue {
  private readonly pending = new Map<string, Job>();
  private running = false;
  private disposed = false;
  private lastStartAt = Number.NEGATIVE_INFINITY;
  private idleWaiters: (() => void)[] = [];

  constructor(private readonly options: CommandQueueOptions) {}

  push(key: string, job: Job): void {
    if (this.disposed) return;
    this.pending.set(key, job);
    void this.pump();
  }

  /**
   * Starts no job before `t` (ms, wall clock). Jobs pushed meanwhile wait, newest per key
   * winning as usual. Used after a reconnect, to give the trainer a moment before any write.
   */
  holdUntil(t: number): void {
    this.lastStartAt = Math.max(this.lastStartAt, t - this.options.minIntervalMs);
  }

  /** Drops a waiting job. A job already running finishes. */
  cancel(key: string): void {
    this.pending.delete(key);
  }

  has(key: string): boolean {
    return this.pending.has(key);
  }

  /** Resolves once nothing is running or waiting. */
  whenIdle(): Promise<void> {
    if (!this.running && this.pending.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  /** Stops for good: waiting jobs are dropped and later pushes are ignored. */
  dispose(): void {
    this.disposed = true;
    this.pending.clear();
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (!this.disposed && this.pending.size > 0) {
        // Re-checked after each sleep: a hold may have been added meanwhile.
        for (let wait = this.lastStartAt + this.options.minIntervalMs - Date.now(); wait > 0; ) {
          await sleep(wait);
          wait = this.lastStartAt + this.options.minIntervalMs - Date.now();
        }

        const next = this.pending.entries().next();
        if (this.disposed || next.done) break;
        const [key, job] = next.value;
        this.pending.delete(key);

        this.lastStartAt = Date.now();
        try {
          await job();
        } catch (err) {
          this.options.onError(key, err);
        }
      }
    } finally {
      this.running = false;
      const waiters = this.idleWaiters;
      this.idleWaiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }
}
