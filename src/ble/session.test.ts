import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BleSession } from './session';

/**
 * A device whose GATT connect() runs each scripted outcome in turn. 'drop'
 * connects and then drops the link mid-setup, as a Tacx trainer does on a
 * failed first connection.
 */
function fakeDevice(outcomes: ('ok' | 'drop')[]) {
  const device = new EventTarget() as EventTarget & { name: string; gatt: unknown };
  let connected = false;
  const gatt = {
    get connected() {
      return connected;
    },
    connect: vi.fn(async () => {
      const outcome = outcomes.shift() ?? 'ok';
      connected = true;
      if (outcome === 'drop') {
        connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
        throw new DOMException('GATT Server is disconnected.', 'NetworkError');
      }
      return { device, connected: true };
    }),
    disconnect: vi.fn(() => {
      connected = false;
    }),
  };
  device.name = 'Tacx Vortex 36548';
  device.gatt = gatt;
  return { device, gatt };
}

function harness(outcomes: ('ok' | 'drop')[]) {
  const { device, gatt } = fakeDevice(outcomes);
  vi.stubGlobal('navigator', { bluetooth: { requestDevice: vi.fn(async () => device) } });
  const hooks = { onStatus: vi.fn(), onLog: vi.fn(), setup: vi.fn(async () => undefined) };
  const session = new BleSession(hooks);
  const logs = () => hooks.onLog.mock.calls.map(([level, message]) => `${level}: ${message}`);
  return { session, hooks, gatt, logs };
}

describe('BleSession.open', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('retries a failed first connection once, quietly, without starting the reconnect loop', async () => {
    const { session, hooks, gatt, logs } = harness(['drop', 'ok']);
    const opened = session.open({ acceptAllDevices: true });
    await vi.advanceTimersByTimeAsync(2000);
    await opened;

    expect(gatt.connect).toHaveBeenCalledTimes(2);
    expect(hooks.onStatus.mock.calls.map(([s]) => s)).toEqual(['connecting', 'connected']);
    expect(logs().some((l) => l.includes('reconnecting'))).toBe(false);
    expect(logs().some((l) => l.startsWith('info: first connection attempt failed'))).toBe(true);
  });

  it('gives up after the retry and reports the error once', async () => {
    const { session, hooks, gatt, logs } = harness(['drop', 'drop']);
    const opened = session.open({ acceptAllDevices: true });
    const failed = expect(opened).rejects.toMatchObject({ name: 'NetworkError' });
    await vi.advanceTimersByTimeAsync(2000);
    await failed;

    expect(gatt.connect).toHaveBeenCalledTimes(2);
    expect(hooks.onStatus.mock.calls.at(-1)?.[0]).toBe('disconnected');
    expect(logs().some((l) => l.includes('reconnecting'))).toBe(false);
    // Nothing keeps retrying in the background.
    await vi.advanceTimersByTimeAsync(20000);
    expect(gatt.connect).toHaveBeenCalledTimes(2);
  });

  it('tells setup whether a connection is the rider’s own or an automatic reconnect', async () => {
    const { session, hooks } = harness(['ok']);
    const opened = session.open({ acceptAllDevices: true });
    await vi.advanceTimersByTimeAsync(0);
    await opened;
    expect(hooks.setup).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { reconnect: false });

    const device = (await navigator.bluetooth.requestDevice()) as unknown as EventTarget;
    device.dispatchEvent(new Event('gattserverdisconnected'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(hooks.setup).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), { reconnect: true });
  });

  it('still reconnects when an established connection drops mid-ride', async () => {
    const { session, gatt, logs } = harness(['ok']);
    const opened = session.open({ acceptAllDevices: true });
    await vi.advanceTimersByTimeAsync(0);
    await opened;

    const device = (await navigator.bluetooth.requestDevice()) as unknown as EventTarget;
    device.dispatchEvent(new Event('gattserverdisconnected'));
    await vi.advanceTimersByTimeAsync(1000);

    expect(logs()).toContain('warn: connection dropped, reconnecting…');
    expect(gatt.connect).toHaveBeenCalledTimes(2);
  });
});
