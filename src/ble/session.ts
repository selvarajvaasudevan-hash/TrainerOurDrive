import type { Bytes, ConnectionStatus, LogLevel } from './types';

export interface SessionHooks {
  onStatus(status: ConnectionStatus): void;
  onLog(level: LogLevel, message: string): void;
  /**
   * Runs on every (re)connection with a fresh GATT server. Register listeners
   * with `signal`: it is aborted when that connection ends, so a reconnect never
   * stacks duplicate handlers.
   */
  setup(server: BluetoothRemoteGATTServer, signal: AbortSignal, info: { reconnect: boolean }): Promise<void>;
}

/** Back-off between reconnect attempts after an unexpected drop. ~15 s in total. */
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000];

/**
 * Pause before the one quiet retry of a first connection. Tacx wheel-on
 * trainers often drop the very first GATT connection and accept the next.
 */
const FIRST_CONNECT_RETRY_DELAY_MS = 1500;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const errorText = (err: unknown): string => (err instanceof Error ? err.message || err.name : String(err));

/**
 * One BLE device: chooser → GATT connect → setup, plus automatic reconnect when
 * the link drops. Wheel-on trainers like the Vortex drop briefly now and then,
 * so a silent reconnect matters mid-ride. Modelled on Auuki's Connectable, but
 * it reconnects with gatt.connect() back-off instead of watchAdvertisements,
 * which is still behind a flag in most browsers.
 */
export class BleSession {
  private device: BluetoothDevice | null = null;
  private connection: AbortController | null = null;
  private closing = false;
  private reconnecting = false;
  /** True while open() makes its first connection; drops then are open()'s to handle. */
  private opening = false;

  constructor(private readonly hooks: SessionHooks) {}

  get deviceName(): string | null {
    return this.device?.name ?? null;
  }

  /**
   * Opens the browser's device chooser and connects. Must be called from a user
   * gesture (click), with no `await` before it, or the chooser is blocked.
   * Throws a DOMException (e.g. NotFoundError when the user cancels).
   */
  async open(options: RequestDeviceOptions): Promise<void> {
    const device = await navigator.bluetooth.requestDevice(options);
    this.device = device;
    this.closing = false;
    device.addEventListener('gattserverdisconnected', this.onGattDisconnected);
    this.hooks.onStatus('connecting');
    this.hooks.onLog('info', `selected "${device.name ?? 'unnamed device'}"`);

    // Drops during the first connection are a failed attempt, not a ride
    // interruption, so they must not start the reconnect loop.
    this.opening = true;
    try {
      try {
        await this.establish();
      } catch (first) {
        if (this.closing) throw first;
        this.hooks.onLog('info', `first connection attempt failed (${errorText(first)}), retrying once`);
        this.connection?.abort();
        if (device.gatt?.connected) device.gatt.disconnect();
        await sleep(FIRST_CONNECT_RETRY_DELAY_MS);
        if (this.closing || this.device !== device) throw first;
        await this.establish();
      }
    } catch (err) {
      this.opening = false;
      await this.close();
      throw err;
    }
    this.opening = false;
  }

  async close(): Promise<void> {
    this.closing = true;
    this.connection?.abort();
    this.connection = null;
    const device = this.device;
    this.device = null;
    if (device) {
      device.removeEventListener('gattserverdisconnected', this.onGattDisconnected);
      if (device.gatt?.connected) device.gatt.disconnect();
    }
    this.hooks.onStatus('disconnected');
  }

  /** `reconnect`: an automatic reconnect after a drop, not the rider's own Connect. */
  private async establish(reconnect = false): Promise<void> {
    const gatt = this.device?.gatt;
    if (!gatt) throw new Error('The selected device has no GATT server.');

    this.connection?.abort();
    const connection = new AbortController();
    this.connection = connection;

    const server = await gatt.connect();
    await this.hooks.setup(server, connection.signal, { reconnect });
    this.hooks.onStatus('connected');
  }

  private onGattDisconnected = (): void => {
    if (this.opening) return;
    void this.reconnect();
  };

  private async reconnect(): Promise<void> {
    if (this.closing || this.reconnecting || !this.device) return;
    this.reconnecting = true;
    this.connection?.abort();
    this.hooks.onStatus('reconnecting');
    this.hooks.onLog('warn', 'connection dropped, reconnecting…');

    try {
      for (const [i, delay] of RECONNECT_DELAYS_MS.entries()) {
        await sleep(delay);
        if (this.closing || !this.device) return;
        try {
          await this.establish(true);
          this.hooks.onLog('info', `reconnected (attempt ${i + 1})`);
          return;
        } catch (err) {
          this.hooks.onLog('warn', `reconnect attempt ${i + 1} failed: ${String(err)}`);
        }
      }
      this.hooks.onLog('error', 'could not reconnect; press Connect to try again');
      await this.close();
    } finally {
      this.reconnecting = false;
    }
  }
}

/**
 * Writes to a characteristic, with a response when it supports one. Retries a
 * couple of times: a write can fail transiently ("GATT operation already in
 * progress") right after connecting.
 */
export async function writeCharacteristic(
  characteristic: BluetoothRemoteGATTCharacteristic,
  bytes: Bytes,
  attempts = 3,
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      if (characteristic.properties.write) await characteristic.writeValueWithResponse(bytes);
      else await characteristic.writeValueWithoutResponse(bytes);
      return;
    } catch (err) {
      if (attempt >= attempts) throw err;
      await sleep(250 * attempt);
    }
  }
}

/**
 * Subscribes to notifications. Retries startNotifications because Tacx
 * firmware sometimes rejects the first attempt right after connecting
 * (Auuki retries for the same reason).
 */
export async function subscribe(
  characteristic: BluetoothRemoteGATTCharacteristic,
  signal: AbortSignal,
  onValue: (value: DataView) => void,
  attempts = 5,
): Promise<void> {
  if (signal.aborted) return;

  const handler = (event: Event) => {
    const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
    if (value) onValue(value);
  };
  // @types/web-bluetooth's addEventListener overloads don't accept { signal },
  // so detach on abort by hand.
  characteristic.addEventListener('characteristicvaluechanged', handler);
  signal.addEventListener(
    'abort',
    () => characteristic.removeEventListener('characteristicvaluechanged', handler),
    { once: true },
  );

  for (let attempt = 1; ; attempt++) {
    try {
      await characteristic.startNotifications();
      return;
    } catch (err) {
      if (attempt >= attempts || signal.aborted) throw err;
      await sleep(250);
    }
  }
}
