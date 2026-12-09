import { toHex } from '../bytes';
import type { FecMessage } from '../parsers/fec';
import { writeCharacteristic } from '../session';
import { type Bytes, type ControlTarget, DEFAULT_WHEEL_MM, type RiderWeights, type TrainerFeedback } from '../types';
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
  FEC_PAGE,
  antFrame,
  requestCommandStatusPage,
  spinDownRequestPage,
  targetPowerPage,
  trackResistancePage,
  userConfigurationPage,
} from './fecCommands';

type CommandStatusMessage = Extract<FecMessage, { kind: 'commandStatus' }>;

/** How long to wait for page 71 after asking with page 70. */
const STATUS_REPLY_TIMEOUT_MS = 2000;
/** Stop asking for page 71 after this many requests in a row go unanswered. */
const MAX_UNANSWERED_STATUS_REQUESTS = 3;
/**
 * The trainer has lost its configuration (page 25 says "user configuration required") and we
 * send page 55 again. If the flag is still up after that, wait this long before trying again,
 * ms; the trainer can take a moment to clear it.
 */
const CONFIG_RETRY_MS = 5000;
/** …and give up on a flag that stays up after this many resends in a row (it clears once the trainer is satisfied). */
const MAX_CONFIG_RESENDS = 3;

/**
 * Tacx FE-C over BLE control. Commands go to fec3 as ANT frames; replies come
 * back on fec2 mixed in with the data pages, so TrainerConnection forwards
 * page 71 here via onCommandStatus().
 *
 * There is no control handshake: the trainer obeys whoever writes. Rider
 * weight (page 55) is sent once before the first command, again whenever
 * it changes, and again whenever the trainer says it needs it (page 25 "user
 * configuration required": it forgets after a reconnect, even with the same
 * weights), followed by the current target, which it forgot too.
 */
export class FecController implements TrainerController {
  private readonly queue: CommandQueue;
  private riderSent = false;
  /** True once a grade or ERG command has been sent on this connection. */
  private controlling = false;
  /** targetKey() of the target last written; null when none yet or the write failed. */
  private lastKey: string | null = null;
  /** False once the trainer has shown it doesn't answer page 70. */
  private askForStatus = true;
  private unansweredStatusRequests = 0;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  /** Identity of the last page 71 handled; the Vortex sends each reply twice. */
  private lastStatusKey: string | null = null;
  /** What was last asked for, so it can be sent again after page 55. */
  private target: ControlTarget | null = null;
  /** Page 25 currently says the trainer needs user configuration (page 55). */
  private userConfigRequired = false;
  /** Page 55 resends since the flag went up; back to 0 when it clears. */
  private configResends = 0;
  private configGaveUp = false;
  /** When page 55 last started to be written, ms. */
  private lastConfigSendAt = Number.NEGATIVE_INFINITY;
  /** Page 55 is being written right now. */
  private riderInFlight = false;

  constructor(
    private readonly fec3: BluetoothRemoteGATTCharacteristic,
    private rider: RiderWeights,
    private readonly events: ControlEvents,
    private readonly opts: {
      /**
       * Weights already written to this trainer successfully (e.g. before an automatic
       * reconnect). When they match `rider`, page 55 isn't sent again.
       */
      riderOnTrainer?: RiderWeights | null;
      /** Called after page 55 was written successfully. */
      onRiderSent?(rider: RiderWeights): void;
    } = {},
  ) {
    this.riderSent = sameRider(opts.riderOnTrainer ?? null, rider);
    this.queue = new CommandQueue({
      minIntervalMs: COMMAND_INTERVAL_MS,
      onError: (_key, err) => events.onError(`Could not send to the trainer: ${errorMessage(err)}`),
    });
  }

  apply(target: ControlTarget): void {
    this.target = target;
    const key = targetKey(target);
    // The trainer already has this target: drop anything queued and send nothing.
    if (key === this.lastKey) {
      this.queue.cancel('target');
      return;
    }
    if (target.mode !== 'off' && this.needsRider()) this.queue.push('rider', () => this.sendRider());
    this.queueTarget(target);
  }

  /** Queues the target's command, replacing any waiting one. Doesn't look at page 55. */
  private queueTarget(target: ControlTarget): void {
    const key = targetKey(target);
    if (target.mode === 'off') {
      this.queue.cancel('target');
      if (this.controlling) this.queue.push('target', () => this.send(trackResistancePage(0), formatGrade(0), key));
    } else if (target.mode === 'grade') {
      const { gradePct } = target;
      this.queue.push('target', () => this.send(trackResistancePage(gradePct), formatGrade(gradePct), key));
    } else {
      const { watts } = target;
      this.queue.push('target', () => this.send(targetPowerPage(watts), formatWatts(watts), key));
    }
  }

  /**
   * Asks the trainer to start a spin-down calibration. The trainer answers
   * with calibration pages that TrainerConnection forwards. Only sends the
   * request: nothing else about the trainer's state is changed.
   */
  async requestSpinDown(): Promise<void> {
    await this.write(spinDownRequestPage(), 'spin-down calibration request');
  }

  /**
   * Page 25's status, forwarded by TrainerConnection. When the trainer reports it needs user
   * configuration while we're controlling it, page 55 goes out again (even if the weights are
   * unchanged) and then the current target. Before we control it, apply() sends page 55 first anyway.
   */
  onTrainerFeedback(feedback: TrainerFeedback): void {
    this.userConfigRequired = feedback.userConfigurationRequired;
    if (!feedback.userConfigurationRequired) {
      this.configResends = 0;
      this.configGaveUp = false;
      return;
    }
    if (!this.wantsControl() || this.riderPending() || !this.canResendConfig()) return;
    this.resendRider();
  }

  /** We're controlling the trainer, or have been asked to. */
  private wantsControl(): boolean {
    return this.controlling || (this.target !== null && this.target.mode !== 'off');
  }

  /**
   * Page 55 is waiting in the queue or being written. A queued job starts at once when the queue
   * is idle, so it can be in flight but not yet marked sent: without this a second one would be
   * queued behind it.
   */
  private riderPending(): boolean {
    return this.riderInFlight || this.queue.has('rider');
  }

  /** Page 55 is due: never sent, or the trainer says it needs it (and a resend is allowed). */
  private needsRider(): boolean {
    return !this.riderPending() && (!this.riderSent || (this.userConfigRequired && this.canResendConfig()));
  }

  private canResendConfig(): boolean {
    if (this.configResends >= MAX_CONFIG_RESENDS) {
      if (!this.configGaveUp) {
        this.configGaveUp = true;
        this.events.onLog(
          'warn',
          `the trainer still reports "user configuration required" after ${MAX_CONFIG_RESENDS} resends of page 55; carrying on without sending it again`,
        );
      }
      return false;
    }
    return Date.now() - this.lastConfigSendAt >= CONFIG_RETRY_MS;
  }

  private resendRider(): void {
    const { riderKg, bikeKg } = this.rider;
    this.events.onLog(
      'info',
      `the trainer needs user configuration: sending page 55 again (${riderKg} kg + ${bikeKg} kg), then the current target`,
    );
    this.configResends++;
    this.riderSent = false;
    // It has probably forgotten the grade too: forget that we sent it, and queue it behind page 55.
    this.lastKey = null;
    this.queue.cancel('target');
    this.queue.push('rider', () => this.sendRider());
    if (this.target) this.queueTarget(this.target);
  }

  setRider(rider: RiderWeights): void {
    if (sameRider(this.rider, rider)) return;
    this.rider = rider;
    // Before the first command it's enough to remember it; apply() sends it.
    if (this.riderSent || this.controlling) this.queue.push('rider', () => this.sendRider());
  }

  holdWrites(ms: number): void {
    this.queue.holdUntil(Date.now() + ms);
  }

  async release(timeoutMs: number): Promise<void> {
    if (!this.controlling) return;
    this.apply({ mode: 'off' });
    await Promise.race([this.queue.whenIdle(), timeout(timeoutMs)]);
  }

  dispose(): void {
    this.queue.dispose();
    this.clearStatusTimer();
  }

  /** Page 71 from fec2: the trainer's answer to our page 70 request. */
  onCommandStatus(msg: CommandStatusMessage): void {
    // A repeat of the reply just handled (same sequence number, command, result
    // and echoed value) is the same answer again, not a new confirmation.
    const key = `${msg.sequence}:${msg.lastCommand}:${msg.status}:${toHex(msg.data)}`;
    if (key === this.lastStatusKey) return;
    this.lastStatusKey = key;

    this.clearStatusTimer();
    this.unansweredStatusRequests = 0;
    const label = describeCommand(msg);
    switch (msg.status) {
      case 'pass':
        this.events.onConfirmed(label);
        break;
      case 'fail':
      case 'rejected':
      case 'not-supported':
        this.events.onError(`The trainer reports the ${label} command as ${msg.status}.`);
        break;
      default:
        this.events.onLog('info', `command status for ${label}: ${msg.status}`);
    }
  }

  private async sendRider(): Promise<void> {
    // Marked before the write, so page 25 or another command arriving while it's in flight can't start a second one.
    this.lastConfigSendAt = Date.now();
    this.riderInFlight = true;
    try {
      const rider = this.rider;
      await this.write(userConfigurationPage(rider), `rider ${rider.riderKg} kg + bike ${rider.bikeKg} kg`);
      this.riderSent = true;
      this.opts.onRiderSent?.({ ...rider });
    } finally {
      this.riderInFlight = false;
    }
  }

  private async send(page: Bytes, label: string, key: string): Promise<void> {
    // Set before writing, so a repeat of the value in flight is skipped too.
    this.lastKey = key;
    try {
      await this.write(page, label);
    } catch (err) {
      this.lastKey = null;
      throw err;
    }
    this.controlling = true;
    this.events.onSent(label);
    if (this.askForStatus) await this.requestStatus();
  }

  /**
   * Asks for page 71 so we learn whether the command was accepted. Some
   * firmware never answers; the command still works, so after a few silent
   * requests we log that once and stop asking.
   */
  private async requestStatus(): Promise<void> {
    // A request still waiting got no reply in the second since it was sent.
    if (this.statusTimer) {
      this.clearStatusTimer();
      this.noteUnanswered();
      if (!this.askForStatus) return;
    }
    await writeCharacteristic(this.fec3, antFrame(requestCommandStatusPage()));
    this.statusTimer = setTimeout(() => {
      this.statusTimer = null;
      this.noteUnanswered();
    }, STATUS_REPLY_TIMEOUT_MS);
  }

  private noteUnanswered(): void {
    this.unansweredStatusRequests += 1;
    if (this.unansweredStatusRequests < MAX_UNANSWERED_STATUS_REQUESTS || !this.askForStatus) return;
    this.askForStatus = false;
    this.events.onLog(
      'info',
      "the trainer doesn't confirm commands (no reply to page 70); commands still apply, so confirmations are off for this connection",
    );
  }

  private clearStatusTimer(): void {
    if (this.statusTimer) clearTimeout(this.statusTimer);
    this.statusTimer = null;
  }

  private async write(page: Bytes, label: string): Promise<void> {
    const frame = antFrame(page);
    await writeCharacteristic(this.fec3, frame);
    this.events.onLog('info', `tx page ${page[0]} ${label}: ${toHex(new DataView(frame.buffer))}`);
  }
}

/** The same rider, bike and wheel, as far as page 55 is concerned. */
export function sameRider(a: RiderWeights | null, b: RiderWeights | null): boolean {
  if (!a || !b) return false;
  return a.riderKg === b.riderKg && a.bikeKg === b.bikeKg && (a.wheelMm ?? DEFAULT_WHEEL_MM) === (b.wheelMm ?? DEFAULT_WHEEL_MM);
}

/** Names the command page 71 reports on, using the value it echoes back. */
function describeCommand(msg: CommandStatusMessage): string {
  const data = msg.data;
  switch (msg.lastCommand) {
    case FEC_PAGE.trackResistance: {
      const raw = data.getUint16(1, true); // page bytes 5-6
      return raw === 0xffff ? 'grade' : formatGrade(raw / 100 - 200);
    }
    case FEC_PAGE.targetPower: {
      const raw = data.getUint16(2, true); // page bytes 6-7
      return formatWatts(raw / 4);
    }
    case FEC_PAGE.userConfiguration:
      return 'rider weight';
    default:
      return `page ${msg.lastCommand}`;
  }
}
