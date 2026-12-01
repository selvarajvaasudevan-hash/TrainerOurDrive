import { toHex } from '../bytes';
import { writeCharacteristic } from '../session';
import type { Bytes, ControlTarget, RiderWeights } from '../types';
import { CommandQueue } from './commandQueue';
import {
  COMMAND_INTERVAL_MS,
  type ControlEvents,
  type TrainerController,
  errorMessage,
  formatGrade,
  formatWatts,
  targetKey,
  timeout,
} from './controller';
import {
  FTMS_RESULT,
  FTMS_STATUS_CONTROL_LOST,
  describeFtmsOp,
  describeFtmsResult,
  parseFtmsResponse,
  requestControlCommand,
  simulationCommand,
  startCommand,
  targetPowerCommand,
} from './ftmsCommands';

/** How long to wait for the 0x80 indication that answers each control point write. */
const REPLY_TIMEOUT_MS = 3000;

interface PendingReply {
  op: number;
  resolve(result: number): void;
  reject(err: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * FTMS control point (0x2AD9). Each write is answered by an indication
 * [0x80, opcode, result]; the next command waits for it. Control is claimed
 * lazily on the first command, so connecting alone stays read-only.
 *
 * Unlike GlobeRide, this waits for the trainer's own reply rather than only
 * the GATT write acknowledgement.
 */
export class FtmsController implements TrainerController {
  private readonly queue: CommandQueue;
  private hasControl = false;
  private pending: PendingReply | null = null;
  /** targetKey() of the target last written; null when unknown or the write failed. */
  private lastKey: string | null = null;

  constructor(
    private readonly controlPoint: BluetoothRemoteGATTCharacteristic,
    private readonly events: ControlEvents,
  ) {
    this.queue = new CommandQueue({
      minIntervalMs: COMMAND_INTERVAL_MS,
      onError: (_key, err) => events.onError(errorMessage(err)),
    });
  }

  apply(target: ControlTarget): void {
    const key = targetKey(target);
    // The trainer already has this target: drop anything queued and send nothing.
    if (this.hasControl && key === this.lastKey) {
      this.queue.cancel('target');
      return;
    }
    if (target.mode === 'off') {
      this.queue.cancel('target');
      if (this.hasControl) this.queue.push('target', () => this.send(simulationCommand(0), formatGrade(0), key));
      return;
    }
    if (!this.hasControl) this.queue.push('control', () => this.takeControl());
    if (target.mode === 'grade') {
      const { gradePct } = target;
      this.queue.push('target', () => this.send(simulationCommand(gradePct), formatGrade(gradePct), key));
    } else {
      const { watts } = target;
      this.queue.push('target', () => this.send(targetPowerCommand(watts), formatWatts(watts), key));
    }
  }

  /** FTMS has no rider-weight command; the trainer uses its own model. */
  setRider(_rider: RiderWeights): void {}

  async release(timeoutMs: number): Promise<void> {
    if (!this.hasControl) return;
    this.apply({ mode: 'off' });
    await Promise.race([this.queue.whenIdle(), timeout(timeoutMs)]);
  }

  holdWrites(ms: number): void {
    this.queue.holdUntil(Date.now() + ms);
  }

  dispose(): void {
    this.queue.dispose();
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(new Error('Disconnected.'));
      this.pending = null;
    }
  }

  /** Control point indications. */
  onControlPoint(view: DataView): void {
    const reply = parseFtmsResponse(view);
    if (!reply || !this.pending || reply.requestOp !== this.pending.op) return;
    const { resolve, timer } = this.pending;
    clearTimeout(timer);
    this.pending = null;
    resolve(reply.result);
  }

  /** Fitness Machine Status (0x2ADA) notifications. */
  onMachineStatus(view: DataView): void {
    if (view.byteLength < 1 || view.getUint8(0) !== FTMS_STATUS_CONTROL_LOST) return;
    this.hasControl = false;
    this.lastKey = null;
    this.events.onError('Another app took control of the trainer. Change the grade or target to take it back.');
  }

  private async takeControl(): Promise<void> {
    const result = await this.command(requestControlCommand());
    if (result !== FTMS_RESULT.success) throw new Error(describeFtmsResult(requestControlCommand()[0], result));
    // Some trainers (Wahoo KICKR) want Start before they accept targets; others
    // don't implement it, which is harmless.
    const start = await this.command(startCommand());
    if (start !== FTMS_RESULT.success) this.events.onLog('info', `start command answered 0x${start.toString(16)}`);
    this.hasControl = true;
    this.events.onLog('info', 'took control of the trainer');
  }

  private async send(bytes: Bytes, label: string, key: string): Promise<void> {
    // If the handshake failed its error is already shown; don't pile on.
    if (!this.hasControl) return;
    // Set before writing, so a repeat of the value in flight is skipped too.
    this.lastKey = key;
    this.events.onSent(label);
    let result: number;
    try {
      result = await this.command(bytes);
    } catch (err) {
      this.lastKey = null;
      throw err;
    }
    if (result === FTMS_RESULT.success) {
      this.events.onConfirmed(label);
      return;
    }
    this.lastKey = null;
    if (result === FTMS_RESULT.notPermitted) this.hasControl = false;
    throw new Error(describeFtmsResult(bytes[0], result));
  }

  /** Writes one command and resolves with the trainer's result code. */
  private async command(bytes: Bytes): Promise<number> {
    const op = bytes[0];
    const reply = new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new Error(`The trainer didn't answer the ${describeFtmsOp(op)} command.`));
      }, REPLY_TIMEOUT_MS);
      this.pending = { op, resolve, reject, timer };
    });
    // Avoid an unhandled rejection if the write itself throws first.
    reply.catch(() => undefined);

    try {
      await writeCharacteristic(this.controlPoint, bytes);
    } catch (err) {
      if (this.pending?.op === op) {
        clearTimeout(this.pending.timer);
        this.pending = null;
      }
      throw err;
    }
    this.events.onLog('info', `tx ${describeFtmsOp(op)}: ${toHex(new DataView(bytes.buffer))}`);
    return reply;
  }
}
