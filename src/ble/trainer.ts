import { CrankCadence } from './cadence';
import type { ControlEvents, TrainerController } from './control/controller';
import { FecController } from './control/fecController';
import { parseFtmsFeatures } from './control/ftmsCommands';
import { FtmsController } from './control/ftmsController';
import { parseCyclingPowerMeasurement } from './parsers/cyclingPower';
import { type FecMessage, fecToTrainerData, parseFecMessage } from './parsers/fec';
import { parseIndoorBikeData } from './parsers/indoorBikeData';
import { chooseProtocol } from './protocol';
import { BleSession, subscribe } from './session';
import type {
  ConnectionStatus,
  ControlCapabilities,
  ControlTarget,
  DeviceInfo,
  LogLevel,
  ProtocolPreference,
  RiderWeights,
  TrainerData,
  TrainerFeedback,
  TrainerProtocol,
} from './types';
import { CHARACTERISTIC, SERVICE, describeService } from './uuids';

export interface TrainerSession {
  name: string | null;
  protocol: TrainerProtocol;
  /** Every service the browser let us see (those named in the chooser filters). */
  services: string[];
  info: DeviceInfo;
  /** What the app can command on this connection; null when read-only (Cycling Power). */
  control: ControlCapabilities | null;
}

export interface TrainerCallbacks {
  onStatus(status: ConnectionStatus): void;
  onLog(level: LogLevel, message: string): void;
  onSession(session: TrainerSession): void;
  /** `source` names the characteristic, e.g. "ftms" or "fec:page25", for diagnostics. */
  onData(data: TrainerData, raw: DataView, source: string): void;
  /** Flags from FE-C page 25: calibration needed, ERG target out of reach, etc. */
  onFeedback(feedback: TrainerFeedback): void;
  /** FE-C calibration pages (1 and 2), with the raw bytes for the log. */
  onCalibration(msg: Extract<FecMessage, { kind: 'calibrationProgress' | 'calibrationResult' }>, raw: DataView): void;
  control: Omit<ControlEvents, 'onLog'>;
}

/** How long Disconnect waits for the trainer to be set back to a flat road. */
const RELEASE_TIMEOUT_MS = 2500;

/**
 * The chooser lists any device with one of these services. Every service
 * we may touch must also be in optionalServices, or Chrome hides it.
 */
const REQUEST_OPTIONS: RequestDeviceOptions = {
  filters: [
    { services: [SERVICE.fitnessMachine] },
    { services: [SERVICE.tacxFec] },
    { services: [SERVICE.cyclingPower] },
  ],
  optionalServices: [
    SERVICE.fitnessMachine,
    SERVICE.tacxFec,
    SERVICE.cyclingPower,
    SERVICE.deviceInformation,
    SERVICE.battery,
  ],
};

/**
 * A smart trainer connection: live data from one protocol, plus resistance
 * control (grade or ERG) over FTMS or FE-C.
 *
 * Connecting alone never writes to the trainer. Control starts on the first
 * setTarget() other than 'off', and the target is re-sent after a reconnect.
 */
export class TrainerConnection {
  private readonly session: BleSession;
  private preference: ProtocolPreference = 'auto';
  private target: ControlTarget = { mode: 'off' };
  private controller: TrainerController | null = null;

  constructor(
    private readonly cb: TrainerCallbacks,
    private rider: RiderWeights,
  ) {
    this.session = new BleSession({
      onStatus: cb.onStatus,
      onLog: cb.onLog,
      setup: (server, signal) => this.setup(server, signal),
    });
  }

  /** Call straight from a click handler (see BleSession.open). */
  connect(preference: ProtocolPreference): Promise<void> {
    this.preference = preference;
    return this.session.open(REQUEST_OPTIONS);
  }

  /** Puts the trainer back on a flat road if the app was controlling it, then disconnects. */
  async disconnect(): Promise<void> {
    await this.controller?.release(RELEASE_TIMEOUT_MS);
    this.target = { mode: 'off' };
    return this.session.close();
  }

  /**
   * Starts a spin-down calibration. Returns false when this connection can't
   * (only FE-C is supported). Throws if the request couldn't be written.
   */
  async startSpinDown(): Promise<boolean> {
    if (!(this.controller instanceof FecController)) return false;
    await this.controller.requestSpinDown();
    return true;
  }

  setTarget(target: ControlTarget): void {
    this.target = target;
    this.controller?.apply(target);
  }

  setRider(rider: RiderWeights): void {
    this.rider = rider;
    this.controller?.setRider(rider);
  }

  private controlEvents(): ControlEvents {
    return { ...this.cb.control, onLog: this.cb.onLog };
  }

  /** Makes `controller` current for this connection and drops it when the connection ends. */
  private attach(controller: TrainerController, signal: AbortSignal): void {
    this.controller = controller;
    signal.addEventListener(
      'abort',
      () => {
        controller.dispose();
        if (this.controller === controller) this.controller = null;
      },
      { once: true },
    );
  }

  private async setup(server: BluetoothRemoteGATTServer, signal: AbortSignal): Promise<void> {
    const services = (await server.getPrimaryServices()).map((s) => s.uuid);
    this.cb.onLog('info', `services: ${services.map(describeService).join(', ') || 'none'}`);

    const protocol = chooseProtocol(services, this.preference);
    if (!protocol) {
      throw new Error(
        this.preference === 'auto'
          ? 'This device has no FTMS, FE-C or Cycling Power service.'
          : `This device doesn't offer the ${this.preference.toUpperCase()} protocol. Try "Auto".`,
      );
    }

    const info = await readDeviceInfo(server);
    if (info.firmware) this.cb.onLog('info', `firmware ${info.firmware}`);

    let control: ControlCapabilities | null = null;

    switch (protocol) {
      case 'ftms': {
        const service = await server.getPrimaryService(SERVICE.fitnessMachine);
        const ch = await service.getCharacteristic(CHARACTERISTIC.indoorBikeData);
        await subscribe(ch, signal, (v) => this.cb.onData(parseIndoorBikeData(v), v, 'ftms'));
        control = await this.setupFtmsControl(service, signal);
        break;
      }
      case 'fec': {
        const service = await server.getPrimaryService(SERVICE.tacxFec);
        const fec3 = await service.getCharacteristic(CHARACTERISTIC.tacxFecTx);
        const controller = new FecController(fec3, this.rider, this.controlEvents());
        this.attach(controller, signal);

        const ch = await service.getCharacteristic(CHARACTERISTIC.tacxFecRx);
        await subscribe(ch, signal, (v) => {
          const msg = parseFecMessage(v);
          if (!msg) return;
          if (msg.kind === 'trainer') this.cb.onFeedback(msg.feedback);
          if (msg.kind === 'commandStatus') controller.onCommandStatus(msg);
          if (msg.kind === 'calibrationProgress' || msg.kind === 'calibrationResult') this.cb.onCalibration(msg, v);
          this.cb.onData(fecToTrainerData(msg), v, fecSource(msg));
        });
        // FE-C has no feature list; every Tacx FE-C trainer takes both page 51 and page 49.
        control = { grade: true, erg: true };
        break;
      }
      case 'cps': {
        const service = await server.getPrimaryService(SERVICE.cyclingPower);
        const ch = await service.getCharacteristic(CHARACTERISTIC.cyclingPowerMeasurement);
        const cadence = new CrankCadence();
        await subscribe(ch, signal, (v) => {
          const m = parseCyclingPowerMeasurement(v);
          if (!m) return;
          const data: TrainerData = { power: m.power };
          if (m.crankRevs !== undefined && m.crankEventTime !== undefined) {
            data.cadence = cadence.update(m.crankRevs, m.crankEventTime, Date.now());
          }
          this.cb.onData(data, v, 'cps');
        });
        break;
      }
    }

    this.cb.onLog('info', `listening via ${protocol.toUpperCase()}`);
    this.cb.onSession({ name: server.device.name ?? null, protocol, services, info, control });

    // After a reconnect, pick up where we were.
    if (this.target.mode !== 'off') this.controller?.apply(this.target);
  }

  /** Subscribes to the FTMS control point and status. Returns null if the trainer has no control point. */
  private async setupFtmsControl(
    service: BluetoothRemoteGATTService,
    signal: AbortSignal,
  ): Promise<ControlCapabilities | null> {
    let controlPoint: BluetoothRemoteGATTCharacteristic;
    try {
      controlPoint = await service.getCharacteristic(CHARACTERISTIC.fitnessMachineControlPoint);
    } catch {
      this.cb.onLog('warn', 'no FTMS control point: this trainer is read-only over FTMS');
      return null;
    }

    const controller = new FtmsController(controlPoint, this.controlEvents());
    this.attach(controller, signal);
    // Indications must be on before the first write, or the replies are lost.
    await subscribe(controlPoint, signal, (v) => controller.onControlPoint(v));

    try {
      const status = await service.getCharacteristic(CHARACTERISTIC.fitnessMachineStatus);
      await subscribe(status, signal, (v) => controller.onMachineStatus(v));
    } catch {
      // Optional: only used to notice another app taking control.
    }

    try {
      const features = parseFtmsFeatures(
        await (await service.getCharacteristic(CHARACTERISTIC.fitnessMachineFeature)).readValue(),
      );
      if (features) {
        this.cb.onLog('info', `FTMS supports: grade ${features.grade ? 'yes' : 'no'}, ERG ${features.erg ? 'yes' : 'no'}`);
        return features;
      }
    } catch {
      // Some firmware refuses the read. Assume both and let the trainer's replies say otherwise.
    }
    return { grade: true, erg: true };
  }
}

function fecSource(msg: FecMessage): string {
  switch (msg.kind) {
    case 'general':
      return 'fec:page16';
    case 'trainer':
      return 'fec:page25';
    case 'commandStatus':
      return 'fec:page71';
    case 'calibrationProgress':
      return 'fec:page2';
    case 'calibrationResult':
      return 'fec:page1';
    case 'other':
      return `fec:page${msg.page}`;
  }
}

async function readDeviceInfo(server: BluetoothRemoteGATTServer): Promise<DeviceInfo> {
  let service: BluetoothRemoteGATTService;
  try {
    service = await server.getPrimaryService(SERVICE.deviceInformation);
  } catch {
    return {};
  }

  const decoder = new TextDecoder();
  const read = async (uuid: string): Promise<string | undefined> => {
    try {
      const value = await (await service.getCharacteristic(uuid)).readValue();
      return decoder.decode(value).replace(/\0+$/, '').trim() || undefined;
    } catch {
      return undefined;
    }
  };

  return {
    manufacturer: await read(CHARACTERISTIC.manufacturerName),
    model: await read(CHARACTERISTIC.modelNumber),
    firmware: await read(CHARACTERISTIC.firmwareRevision),
  };
}
