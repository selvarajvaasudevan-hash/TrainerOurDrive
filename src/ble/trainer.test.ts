import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECONNECT_HOLD_MS, TrainerConnection } from './trainer';
import { antFrame } from './testUtils';
import type { RiderWeights } from './types';
import { CHARACTERISTIC, SERVICE } from './uuids';

/** A notifying/writable GATT characteristic: records writes, and `emit` delivers a notification. */
class FakeCharacteristic extends EventTarget {
  value: DataView | null = null;
  properties = { write: true };
  writes: number[][] = [];
  async startNotifications() {
    return this;
  }
  private record = async (data: BufferSource) => {
    this.writes.push(Array.from(new Uint8Array(ArrayBuffer.isView(data) ? data.buffer : data)));
  };
  writeValueWithResponse = this.record;
  writeValueWithoutResponse = this.record;
  emit(frame: DataView) {
    this.value = frame;
    this.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

/** A Tacx trainer over FE-C: fec2 notifies, fec3 takes writes. It can be made to drop the link. */
function fakeTrainer() {
  const rx = new FakeCharacteristic();
  const tx = new FakeCharacteristic();
  const device = new EventTarget() as EventTarget & { name: string; gatt: unknown };
  const service = {
    getCharacteristic: async (uuid: string) => {
      if (uuid === CHARACTERISTIC.tacxFecRx) return rx;
      if (uuid === CHARACTERISTIC.tacxFecTx) return tx;
      throw new Error(`no characteristic ${uuid}`);
    },
  };
  const server = {
    device,
    connected: true,
    getPrimaryServices: async () => [{ uuid: SERVICE.tacxFec }],
    getPrimaryService: async (uuid: string) => {
      if (uuid === SERVICE.tacxFec) return service;
      throw new Error(`no service ${uuid}`); // no Device Information: that's fine
    },
  };
  device.name = 'Tacx Vortex 36548';
  device.gatt = { connected: true, connect: async () => server, disconnect: () => undefined };
  return {
    device,
    rx,
    tx,
    drop: () => device.dispatchEvent(new Event('gattserverdisconnected')),
    /** Page 25 with this status byte (byte 6), as the trainer sends it four times a second. */
    page25: (byte6: number) => rx.emit(antFrame([0x19, 1, 0, 0, 0, 0, byte6, 0x20])),
  };
}

const pageOf = (frame: number[]) => frame[4];
const rider: RiderWeights = { riderKg: 82, bikeKg: 9, wheelMm: 2096 };

function harness() {
  const trainer = fakeTrainer();
  vi.stubGlobal('navigator', { bluetooth: { requestDevice: vi.fn(async () => trainer.device) } });
  const logs: string[] = [];
  const conn = new TrainerConnection(
    {
      onStatus: vi.fn(),
      onLog: (level, message) => void logs.push(`${level}: ${message}`),
      onSession: vi.fn(),
      onData: vi.fn(),
      onFeedback: vi.fn(),
      onCalibration: vi.fn(),
      control: { onSent: vi.fn(), onConfirmed: vi.fn(), onError: vi.fn() },
    },
    rider,
  );
  return { trainer, conn, logs };
}

/** Connects, rides at 6.2 %, and waits for page 55 and the grade to be written. */
async function connectAndRide(h: ReturnType<typeof harness>) {
  const opened = h.conn.connect('auto');
  await vi.advanceTimersByTimeAsync(0);
  await opened;
  h.conn.setTarget({ mode: 'grade', gradePct: 6.2 });
  await vi.advanceTimersByTimeAsync(1500);
  expect(h.trainer.tx.writes.map(pageOf)).toEqual([55, 51, 70]);
  h.trainer.tx.writes.length = 0;
  h.logs.length = 0;
}

/** The link drops and comes back by itself (the first retry is a second later). */
async function dropAndReconnect(h: ReturnType<typeof harness>) {
  h.trainer.drop();
  await vi.advanceTimersByTimeAsync(1000);
}

describe('an automatic reconnect of a Tacx trainer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('after the hold, sends page 55 when the trainer reports "user configuration required" (byte 6 = 0x60), then the grade', async () => {
    const h = harness();
    await connectAndRide(h);
    await dropAndReconnect(h);
    expect(h.logs).toContain('info: reconnect: holding all writes for 3 s');
    expect(h.logs).toContain(
      'info: reconnect: rider and bike unchanged (82 kg + 9 kg): page 55 is sent only if the trainer reports "user configuration required"',
    );

    h.trainer.page25(0x60); // the trainer lost its configuration
    h.trainer.page25(0x60);
    expect(h.logs).toContain('info: status: resistance calibration required + user configuration required (bits 0x6)');
    expect(h.logs.filter((l) => l.includes('status:'))).toHaveLength(1); // not once per packet

    await vi.advanceTimersByTimeAsync(RECONNECT_HOLD_MS - 100);
    expect(h.trainer.tx.writes).toEqual([]); // still holding
    await vi.advanceTimersByTimeAsync(200);
    expect(h.trainer.tx.writes.map(pageOf)).toEqual([55]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.trainer.tx.writes.map(pageOf)).toEqual([55, 51, 70]);

    const order = h.logs.map((l) => l.replace(/^info: /, ''));
    const at = (needle: string) => order.findIndex((l) => l.includes(needle));
    expect(at('holding all writes')).toBeLessThan(at('status: resistance calibration required + user'));
    expect(at('status: resistance calibration required + user')).toBeLessThan(at('the trainer needs user configuration: sending page 55 again (82 kg + 9 kg)'));
    expect(at('the trainer needs user configuration')).toBeLessThan(at('hold over, writing to the trainer again'));
  });

  it('sends only the grade when the weights are unchanged and the trainer asks for nothing', async () => {
    const h = harness();
    await connectAndRide(h);
    await dropAndReconnect(h);
    h.trainer.page25(0x20); // resistance calibration only, as before: harmless
    expect(h.logs).toContain('info: status: resistance calibration required (bits 0x2)');
    await vi.advanceTimersByTimeAsync(RECONNECT_HOLD_MS + 500);
    expect(h.trainer.tx.writes.map(pageOf)).toEqual([51, 70]);
  });

  it('sends page 55 then the grade when the rider’s weight changed meanwhile, without being asked', async () => {
    const h = harness();
    await connectAndRide(h);
    h.conn.setRider({ ...rider, riderKg: 91 });
    await vi.advanceTimersByTimeAsync(1500); // goes out at once on the old link
    expect(h.trainer.tx.writes.map(pageOf)).toEqual([55]);
    h.trainer.tx.writes.length = 0;
    h.trainer.drop();
    h.logs.length = 0;
    await vi.advanceTimersByTimeAsync(1000);
    // The 91 kg was sent before the drop: unchanged now, so only the grade follows.
    await vi.advanceTimersByTimeAsync(RECONNECT_HOLD_MS + 500);
    expect(h.trainer.tx.writes.map(pageOf)).toEqual([51, 70]);
  });

  it('sends page 55 first when it never reached the trainer with the current weights', async () => {
    const h = harness();
    await connectAndRide(h);
    h.trainer.drop();
    h.conn.setRider({ ...rider, riderKg: 91 }); // changed while the link is down: nothing is written
    h.logs.length = 0;
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.logs.some((l) => l.includes('rider or bike changed since the last page 55, sending 91 kg + 9 kg after the hold'))).toBe(true);
    await vi.advanceTimersByTimeAsync(RECONNECT_HOLD_MS + 1500);
    expect(h.trainer.tx.writes.map(pageOf).slice(0, 3)).toEqual([55, 51, 70]);
  });

  it('logs the first status of every connection and every change after it', async () => {
    const h = harness();
    const opened = h.conn.connect('auto');
    await vi.advanceTimersByTimeAsync(0);
    await opened;
    h.trainer.page25(0x20);
    h.trainer.page25(0x20);
    h.trainer.page25(0x00);
    h.trainer.page25(0x60);
    expect(h.logs.filter((l) => l.includes('status:'))).toEqual([
      'info: status: resistance calibration required (bits 0x2)',
      'info: status: ok, nothing required (bits 0x0)',
      'info: status: resistance calibration required + user configuration required (bits 0x6)',
    ]);
    h.logs.length = 0;
    await dropAndReconnect(h);
    h.trainer.page25(0x60); // same status as before the drop, but this is a new connection
    expect(h.logs.filter((l) => l.includes('status:'))).toHaveLength(1);
  });

  it('does not touch the trainer when control is off, whatever it reports', async () => {
    const h = harness();
    const opened = h.conn.connect('auto');
    await vi.advanceTimersByTimeAsync(0);
    await opened;
    await dropAndReconnect(h);
    h.trainer.page25(0x60);
    await vi.advanceTimersByTimeAsync(RECONNECT_HOLD_MS + 2000);
    expect(h.trainer.tx.writes).toEqual([]);
  });
});
