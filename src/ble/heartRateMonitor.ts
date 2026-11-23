import { parseHeartRateMeasurement } from './parsers/heartRate';
import { BleSession, subscribe } from './session';
import type { ConnectionStatus, LogLevel } from './types';
import { CHARACTERISTIC, SERVICE } from './uuids';

export interface HeartRateCallbacks {
  onStatus(status: ConnectionStatus): void;
  onLog(level: LogLevel, message: string): void;
  onName(name: string | null): void;
  onData(heartRate: number, rrIntervals: number[], raw: DataView): void;
}

/** A Bluetooth heart rate strap (standard Heart Rate service). */
export class HeartRateConnection {
  private readonly session: BleSession;

  constructor(private readonly cb: HeartRateCallbacks) {
    this.session = new BleSession({
      onStatus: cb.onStatus,
      onLog: cb.onLog,
      setup: (server, signal) => this.setup(server, signal),
    });
  }

  /** Call straight from a click handler (see BleSession.open). */
  connect(): Promise<void> {
    return this.session.open({
      filters: [{ services: [SERVICE.heartRate] }],
      optionalServices: [SERVICE.battery],
    });
  }

  disconnect(): Promise<void> {
    return this.session.close();
  }

  private async setup(server: BluetoothRemoteGATTServer, signal: AbortSignal): Promise<void> {
    const service = await server.getPrimaryService(SERVICE.heartRate);
    const ch = await service.getCharacteristic(CHARACTERISTIC.heartRateMeasurement);
    await subscribe(ch, signal, (v) => {
      const m = parseHeartRateMeasurement(v);
      if (m) this.cb.onData(m.heartRate, m.rrIntervals, v);
    });
    this.cb.onName(server.device.name ?? null);
  }
}
