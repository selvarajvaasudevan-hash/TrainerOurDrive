import type { ControlTarget, LogLevel, RiderWeights } from '../types';

export interface ControlEvents {
  onLog(level: LogLevel, message: string): void;
  /** A command was written to the trainer, e.g. "grade 4.5 %". */
  onSent(label: string): void;
  /** The trainer confirmed a command. */
  onConfirmed(label: string): void;
  onError(message: string): void;
}

/**
 * Sends resistance commands over one protocol. Created per GATT connection, so
 * a reconnect gets a fresh controller that redoes its handshake.
 */
export interface TrainerController {
  /** Queues the target. Non-blocking: results arrive through ControlEvents. */
  apply(target: ControlTarget): void;
  setRider(rider: RiderWeights): void;
  /** If the app has been controlling the trainer, sets it back to a flat road and waits up to `timeoutMs`. */
  release(timeoutMs: number): Promise<void>;
  /** Writes nothing for `ms`; commands asked for meanwhile wait (the newest target wins). */
  holdWrites(ms: number): void;
  dispose(): void;
}

/** Minimum gap between commands: the trainers we target handle about one per second. */
export const COMMAND_INTERVAL_MS = 1000;

/**
 * Identity of what a target makes the trainer do, used to skip re-sending the
 * command it already has. 'off' is a flat road, the same as grade 0.
 */
export function targetKey(target: ControlTarget): string {
  switch (target.mode) {
    case 'off':
      return 'grade:0';
    case 'grade':
      return `grade:${target.gradePct}`;
    case 'erg':
      return `erg:${target.watts}`;
  }
}

export const formatGrade = (pct: number): string => `grade ${pct.toFixed(1)} %`;
export const formatWatts = (watts: number): string => `ERG ${Math.round(watts)} W`;

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function timeout(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
