import { CrankCadence } from './cadence';
import { parseCyclingPowerMeasurement } from './parsers/cyclingPower';
import { fecToTrainerData, parseFecMessage } from './parsers/fec';
import { parseIndoorBikeData } from './parsers/indoorBikeData';
import { chooseProtocol } from './protocol';
import { BleSession, subscribe } from './session';
import type {
  ConnectionStatus,
  DeviceInfo,
  LogLevel,
  ProtocolPreference,
  TrainerData,
  TrainerProtocol,
} from './types';
import { CHARACTERISTIC, SERVICE, describeService } from './uuids';

export interface TrainerSession {
  name: string | null;
  protocol: TrainerProtocol;
  /** Every service the browser let us see (those named in the chooser filters). */
  services: string[];
  info: DeviceInfo;
}

export interface TrainerCallbacks {
  onStatus(status: ConnectionStatus): void;
  onLog(level: LogLevel, message: string): void;
  onSession(session: TrainerSession): void;
  /** `source` names the characteristic, e.g. "ftms" or "fec:page25", for diagnostics. */
  onData(data: TrainerData, raw: DataView, source: string): void;
}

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
 * A smart trainer connection. Milestone 1 is read-only on purpose: it only
 * subscribes to data notifications and never writes to a control point, so it
 * can't change resistance or fight another app over control. Resistance and
 * gradient control (FTMS 0x2AD9 / FE-C page 51) come in milestone 2.
 */
export class TrainerConnection {
  private readonly session: BleSession;
  private preference: ProtocolPreference = 'auto';

  constructor(private readonly cb: TrainerCallbacks) {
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

  disconnect(): Promise<void> {
    return this.session.close();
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

    switch (protocol) {
      case 'ftms': {
        const service = await server.getPrimaryService(SERVICE.fitnessMachine);
        const ch = await service.getCharacteristic(CHARACTERISTIC.indoorBikeData);
        await subscribe(ch, signal, (v) => this.cb.onData(parseIndoorBikeData(v), v, 'ftms'));
        break;
      }
      case 'fec': {
        const service = await server.getPrimaryService(SERVICE.tacxFec);
        const ch = await service.getCharacteristic(CHARACTERISTIC.tacxFecRx);
        await subscribe(ch, signal, (v) => {
          const msg = parseFecMessage(v);
          if (!msg) return;
          const source =
            msg.kind === 'other' ? `fec:page${msg.page}` : msg.kind === 'general' ? 'fec:page16' : 'fec:page25';
          this.cb.onData(fecToTrainerData(msg), v, source);
        });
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
    this.cb.onSession({ name: server.device.name ?? null, protocol, services, info });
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
