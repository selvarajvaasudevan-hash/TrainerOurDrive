import { toHex } from '../bytes';
import type { FecMessage } from '../parsers/fec';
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
  timeout,
} from './controller';
import {
  FEC_PAGE,
  antFrame,
  requestCommandStatusPage,
  targetPowerPage,
  trackResistancePage,
  userConfigurationPage,
} from './fecCommands';

type CommandStatusMessage = Extract<FecMessage, { kind: 'commandStatus' }>;

/**
 * Tacx FE-C over BLE control. Commands go to fec3 as ANT frames; replies come
 * back on fec2 mixed in with the data pages, so TrainerConnection forwards
 * page 71 here via onCommandStatus().
 *
 * There is no control handshake: the trainer obeys whoever writes. Rider
 * weight (page 55) is sent once before the first command and again whenever
 * it changes.
 */
export class FecController implements TrainerController {
  private readonly queue: CommandQueue;
  private riderSent = false;
  /** True once a grade or ERG command has been sent on this connection. */
  private controlling = false;

  constructor(
    private readonly fec3: BluetoothRemoteGATTCharacteristic,
    private rider: RiderWeights,
    private readonly events: ControlEvents,
  ) {
    this.queue = new CommandQueue({
      minIntervalMs: COMMAND_INTERVAL_MS,
      onError: (_key, err) => events.onError(`Could not send to the trainer: ${errorMessage(err)}`),
    });
  }

  apply(target: ControlTarget): void {
    if (target.mode === 'off') {
      this.queue.cancel('target');
      if (this.controlling) this.queue.push('target', () => this.send(trackResistancePage(0), formatGrade(0)));
      return;
    }
    if (!this.riderSent) this.queue.push('rider', () => this.sendRider());
    if (target.mode === 'grade') {
      const { gradePct } = target;
      this.queue.push('target', () => this.send(trackResistancePage(gradePct), formatGrade(gradePct)));
    } else {
      const { watts } = target;
      this.queue.push('target', () => this.send(targetPowerPage(watts), formatWatts(watts)));
    }
  }

  setRider(rider: RiderWeights): void {
    this.rider = rider;
    // Before the first command it's enough to remember it; apply() sends it.
    if (this.riderSent || this.controlling) this.queue.push('rider', () => this.sendRider());
  }

  async release(timeoutMs: number): Promise<void> {
    if (!this.controlling) return;
    this.apply({ mode: 'off' });
    await Promise.race([this.queue.whenIdle(), timeout(timeoutMs)]);
  }

  dispose(): void {
    this.queue.dispose();
  }

  /** Page 71 from fec2: the trainer's answer to our page 70 request. */
  onCommandStatus(msg: CommandStatusMessage): void {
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
    const { riderKg, bikeKg } = this.rider;
    await this.write(userConfigurationPage(this.rider), `rider ${riderKg} kg + bike ${bikeKg} kg`);
    this.riderSent = true;
  }

  private async send(page: Bytes, label: string): Promise<void> {
    await this.write(page, label);
    this.controlling = true;
    this.events.onSent(label);
    // Ask for page 71 so we learn whether it was accepted. Not every firmware
    // answers; the command still works without the confirmation.
    await writeCharacteristic(this.fec3, antFrame(requestCommandStatusPage()));
  }

  private async write(page: Bytes, label: string): Promise<void> {
    const frame = antFrame(page);
    await writeCharacteristic(this.fec3, frame);
    this.events.onLog('info', `tx page ${page[0]} ${label}: ${toHex(new DataView(frame.buffer))}`);
  }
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
