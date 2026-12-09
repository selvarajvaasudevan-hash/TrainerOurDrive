import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFecMessage } from '../parsers/fec';
import { antFrame as antTestFrame, fakeCharacteristic, view } from '../testUtils';
import type { ControlEvents } from './controller';
import type { TrainerFeedback } from '../types';
import { FecController, sameRider } from './fecController';
import { FtmsController } from './ftmsController';

function events() {
  return {
    onLog: vi.fn(),
    onSent: vi.fn(),
    onConfirmed: vi.fn(),
    onError: vi.fn(),
  } satisfies ControlEvents;
}

/** Page number of an ANT frame written to fec3. */
const pageOf = (frame: number[]) => frame[4];

describe('FecController', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends rider weight first, then the grade a second later with a page 70 status request', async () => {
    const { characteristic, writes } = fakeCharacteristic();
    const ev = events();
    const fec = new FecController(characteristic, { riderKg: 80, bikeKg: 10 }, ev);

    fec.apply({ mode: 'grade', gradePct: 4.5 });
    await vi.advanceTimersByTimeAsync(0);
    expect(writes.map(pageOf)).toEqual([55]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(writes.map(pageOf)).toEqual([55, 51, 70]);
    expect(ev.onSent).toHaveBeenCalledWith('grade 4.5 %');
  });

  it('reports the trainer confirming a command through page 71', () => {
    const { characteristic } = fakeCharacteristic();
    const ev = events();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, ev);

    const msg = parseFecMessage(antTestFrame([0x47, 51, 3, 0, 0xff, 0xe2, 0x4f, 0x50]));
    if (msg?.kind !== 'commandStatus') throw new Error('expected page 71');
    fec.onCommandStatus(msg);
    expect(ev.onConfirmed).toHaveBeenCalledWith('grade 4.5 %');

    const rejected = parseFecMessage(antTestFrame([0x47, 49, 4, 3, 0xff, 0xff, 0xe8, 0x03]));
    if (rejected?.kind !== 'commandStatus') throw new Error('expected page 71');
    fec.onCommandStatus(rejected);
    expect(ev.onError).toHaveBeenCalledWith(expect.stringContaining('ERG 250 W'));
  });

  it('handles a repeated page 71 reply once, but a new reply with the next sequence number again', () => {
    const { characteristic } = fakeCharacteristic();
    const ev = events();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, ev);
    const status = (sequence: number, grade: number[]) => {
      const msg = parseFecMessage(antTestFrame([0x47, 51, sequence, 0, 0xff, ...grade, 0x50]));
      if (msg?.kind !== 'commandStatus') throw new Error('expected page 71');
      return msg;
    };

    fec.onCommandStatus(status(7, [0x20, 0x4e]));
    fec.onCommandStatus(status(7, [0x20, 0x4e]));
    expect(ev.onConfirmed).toHaveBeenCalledTimes(1);

    fec.onCommandStatus(status(8, [0x20, 0x4e]));
    expect(ev.onConfirmed).toHaveBeenCalledTimes(2);
  });

  it('sends only the newest grade while the slider moves', async () => {
    const { characteristic, writes } = fakeCharacteristic();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, events());

    for (const g of [1, 2, 3, 4, 5]) fec.apply({ mode: 'grade', gradePct: g });
    await vi.advanceTimersByTimeAsync(3000);
    const grades = writes.filter((w) => pageOf(w) === 51);
    expect(grades).toHaveLength(1);
    expect(grades[0]!.slice(9, 11)).toEqual([0x14, 0x50]); // 5 % → 20500 = 0x5014
  });

  it('does not resend the target the trainer already has', async () => {
    const { characteristic, writes } = fakeCharacteristic();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, events());
    const grades = () => writes.filter((w) => pageOf(w) === 51).map((w) => w.slice(9, 11));

    fec.apply({ mode: 'grade', gradePct: 3 });
    await vi.advanceTimersByTimeAsync(1000);
    fec.apply({ mode: 'grade', gradePct: 3 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(grades()).toEqual([[0x4c, 0x4f]]);

    // A real change is still sent.
    fec.apply({ mode: 'erg', watts: 150 });
    await vi.advanceTimersByTimeAsync(0);
    expect(writes.filter((w) => pageOf(w) === 49)).toHaveLength(1);

    // Moving away and straight back while the next send waits its turn leaves the trainer as it is.
    fec.apply({ mode: 'grade', gradePct: 5 });
    fec.apply({ mode: 'erg', watts: 150 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(grades()).toEqual([[0x4c, 0x4f]]);
    expect(writes.filter((w) => pageOf(w) === 49)).toHaveLength(1);
  });

  it('notices missing confirmations while the slider sends every second', async () => {
    const { characteristic, writes } = fakeCharacteristic();
    const ev = events();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, ev);

    for (const g of [1, 2, 3, 4, 5, 6]) {
      fec.apply({ mode: 'grade', gradePct: g });
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(writes.filter((w) => pageOf(w) === 70)).toHaveLength(3);
    expect(ev.onLog.mock.calls.filter(([, m]) => String(m).includes("doesn't confirm"))).toHaveLength(1);
  });

  it('resends a value whose write failed', async () => {
    let fail = true;
    const { characteristic, writes } = fakeCharacteristic((bytes) => {
      if (fail && bytes[4] === 51) throw new Error('GATT error');
    });
    const ev = events();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, ev);

    fec.apply({ mode: 'grade', gradePct: 2 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(ev.onError).toHaveBeenCalled();

    fail = false;
    writes.length = 0;
    fec.apply({ mode: 'grade', gradePct: 2 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes.map(pageOf)).toEqual([51, 70]);
  });

  it('stops asking for page 71 after three requests go unanswered, and logs it once', async () => {
    const { characteristic, writes } = fakeCharacteristic();
    const ev = events();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, ev);

    for (const g of [1, 2, 3, 4]) {
      fec.apply({ mode: 'grade', gradePct: g });
      await vi.advanceTimersByTimeAsync(2500);
    }
    expect(writes.filter((w) => pageOf(w) === 70)).toHaveLength(3);
    expect(writes.filter((w) => pageOf(w) === 51)).toHaveLength(4);
    const notes = ev.onLog.mock.calls.filter(([, m]) => String(m).includes("doesn't confirm"));
    expect(notes).toHaveLength(1);
  });

  it('keeps asking for page 71 while the trainer answers', async () => {
    const { characteristic, writes } = fakeCharacteristic();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, events());
    const reply = parseFecMessage(antTestFrame([0x47, 51, 0, 0, 0xff, 0x20, 0x4e, 0x50]));
    if (reply?.kind !== 'commandStatus') throw new Error('expected page 71');

    for (const g of [1, 2, 3, 4]) {
      fec.apply({ mode: 'grade', gradePct: g });
      await vi.advanceTimersByTimeAsync(1000);
      fec.onCommandStatus(reply);
      await vi.advanceTimersByTimeAsync(1500);
    }
    expect(writes.filter((w) => pageOf(w) === 70)).toHaveLength(4);
  });

  it('sends only the spin-down request (page 1) when asked to calibrate', async () => {
    const { characteristic, writes } = fakeCharacteristic();
    const ev = events();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, ev);
    await fec.requestSpinDown();
    expect(writes).toHaveLength(1);
    expect(writes[0]!.slice(4, 12)).toEqual([0x01, 0x80, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff]);
    expect(ev.onLog).toHaveBeenCalledWith('info', expect.stringContaining('spin-down calibration request'));
  });

  describe('after an automatic reconnect', () => {
    const rider = { riderKg: 82, bikeKg: 9, wheelMm: 2096 };

    it('writes nothing for 3 s, skips page 55 when the weights are unchanged, then resends the grade', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), { riderOnTrainer: { ...rider } });
      fec.holdWrites(3000);
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      await vi.advanceTimersByTimeAsync(2900);
      expect(writes).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      expect(writes.map(pageOf)).toEqual([51, 70]);
    });

    it('sends page 55 first when the weights changed, and reports what was sent', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const sent: unknown[] = [];
      const fec = new FecController(characteristic, rider, events(), {
        riderOnTrainer: { ...rider, riderKg: 91 },
        onRiderSent: (r) => sent.push(r),
      });
      fec.holdWrites(3000);
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      await vi.advanceTimersByTimeAsync(3100);
      expect(writes.map(pageOf)).toEqual([55]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(writes.map(pageOf)).toEqual([55, 51, 70]);
      expect(sent).toEqual([rider]);
    });

    it('treats the wheel as part of the weights page', () => {
      expect(sameRider(rider, { ...rider })).toBe(true);
      expect(sameRider(rider, { ...rider, wheelMm: 2105 })).toBe(false);
      expect(sameRider({ riderKg: 75, bikeKg: 9 }, { riderKg: 75, bikeKg: 9, wheelMm: 2105 })).toBe(true); // 2105 is the default
      expect(sameRider(null, rider)).toBe(false);
    });

    it('sends nothing when the rider "changes" to the same weights', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), { riderOnTrainer: { ...rider } });
      fec.apply({ mode: 'grade', gradePct: 1 });
      await vi.advanceTimersByTimeAsync(1000);
      writes.length = 0;
      fec.setRider({ ...rider });
      await vi.advanceTimersByTimeAsync(3000);
      expect(writes).toEqual([]);
    });
  });

  describe('when the trainer says it needs user configuration (page 25 byte 6 = 0x60)', () => {
    const rider = { riderKg: 82, bikeKg: 9, wheelMm: 2096 };
    const fb = (over: Partial<TrainerFeedback> = {}): TrainerFeedback => ({
      targetPowerLimit: 'ok',
      powerCalibrationRequired: false,
      resistanceCalibrationRequired: false,
      userConfigurationRequired: false,
      statusBits: 0,
      ...over,
    });
    /** What the Vortex reported after an automatic reconnect. */
    const NEEDS_CONFIG = fb({ resistanceCalibrationRequired: true, userConfigurationRequired: true, statusBits: 0x6 });
    const same = () => ({ riderOnTrainer: { ...rider } });
    const pages = (writes: number[][]) => writes.map(pageOf);

    it('sends page 55 after the hold even though the weights are unchanged, then the grade', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), same());
      fec.holdWrites(3000);
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      fec.onTrainerFeedback(NEEDS_CONFIG); // arrives during the hold
      await vi.advanceTimersByTimeAsync(2900);
      expect(writes).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      expect(pages(writes)).toEqual([55]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(pages(writes)).toEqual([55, 51, 70]);
    });

    it('does the same for an ERG target', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), same());
      fec.holdWrites(3000); // as after a reconnect: the flag arrives before anything is written
      fec.apply({ mode: 'erg', watts: 150 });
      fec.onTrainerFeedback(NEEDS_CONFIG);
      await vi.advanceTimersByTimeAsync(4100);
      expect(pages(writes)).toEqual([55, 49, 70]);
    });

    it('resends page 55 and then the same grade when the flag comes after the grade was sent', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), same());
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      await vi.advanceTimersByTimeAsync(1000);
      expect(pages(writes)).toEqual([51, 70]);
      const firstGrade = writes[0]!;
      writes.length = 0;

      fec.onTrainerFeedback(NEEDS_CONFIG);
      await vi.advanceTimersByTimeAsync(0);
      expect(pages(writes)).toEqual([55]);
      await vi.advanceTimersByTimeAsync(1000);
      // The grade it forgot goes out again, although it is the same value as before.
      expect(pages(writes)).toEqual([55, 51, 70]);
      expect(writes[1]).toEqual(firstGrade);
    });

    it('never queues page 55 twice, even when commands arrive while it is being written', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events()); // weights not yet on the trainer
      fec.apply({ mode: 'grade', gradePct: 1 });
      fec.apply({ mode: 'grade', gradePct: 2 }); // the slider moved while page 55 is in flight
      fec.apply({ mode: 'grade', gradePct: 3 });
      await vi.advanceTimersByTimeAsync(2100);
      expect(pages(writes).filter((p) => p === 55)).toHaveLength(1);
      expect(pages(writes)[0]).toBe(55);
    });

    it('sends nothing for a status without the flag', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), same());
      fec.apply({ mode: 'grade', gradePct: 2 });
      await vi.advanceTimersByTimeAsync(1000);
      writes.length = 0;
      fec.onTrainerFeedback(fb({ resistanceCalibrationRequired: true, statusBits: 0x2 }));
      fec.onTrainerFeedback(fb());
      await vi.advanceTimersByTimeAsync(5000);
      expect(writes).toEqual([]);
    });

    it('waits for a command before sending page 55 when the trainer is only being watched', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), same());
      fec.onTrainerFeedback(NEEDS_CONFIG);
      await vi.advanceTimersByTimeAsync(3000);
      expect(writes).toEqual([]); // control is off: nothing is written to the trainer

      fec.apply({ mode: 'grade', gradePct: 3 });
      await vi.advanceTimersByTimeAsync(1100);
      expect(pages(writes)).toEqual([55, 51, 70]); // page 55 first, as for a first command
    });

    it('does not start a second page 55 while the first is still being written', async () => {
      let fec!: FecController;
      const { characteristic, writes } = fakeCharacteristic((bytes) => {
        if (bytes[4] === 55) fec.onTrainerFeedback(NEEDS_CONFIG); // page 25 arrives mid-write
      });
      fec = new FecController(characteristic, rider, events(), same());
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      fec.onTrainerFeedback(NEEDS_CONFIG);
      await vi.advanceTimersByTimeAsync(1100);
      expect(pages(writes).filter((p) => p === 55)).toHaveLength(1);
    });

    it('does not repeat page 55 while the flag is still up: one try, then at most three, then it gives up quietly', async () => {
      const ev = events();
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, ev, same());
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      // Page 25 four times a second for 40 s, the flag never clearing.
      for (let i = 0; i < 160; i++) {
        fec.onTrainerFeedback(NEEDS_CONFIG);
        await vi.advanceTimersByTimeAsync(250);
      }
      expect(pages(writes).filter((p) => p === 55)).toHaveLength(3);
      const gaveUp = ev.onLog.mock.calls.filter(([, m]) => String(m).includes('carrying on without sending it again'));
      expect(gaveUp).toHaveLength(1);
      expect(gaveUp[0]![0]).toBe('warn');
    });

    it('tries again later in the first seconds only after the retry delay', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), same());
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      await vi.advanceTimersByTimeAsync(1000);
      fec.onTrainerFeedback(NEEDS_CONFIG); // resend 1, at 1 s
      await vi.advanceTimersByTimeAsync(4500);
      fec.onTrainerFeedback(NEEDS_CONFIG); // 4.5 s after it: too soon
      expect(pages(writes).filter((p) => p === 55)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1000);
      fec.onTrainerFeedback(NEEDS_CONFIG); // 5.5 s after it: allowed
      await vi.advanceTimersByTimeAsync(10);
      expect(pages(writes).filter((p) => p === 55)).toHaveLength(2);
    });

    it('starts counting again once the flag has cleared', async () => {
      const { characteristic, writes } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, events(), same());
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      await vi.advanceTimersByTimeAsync(1000);
      for (const round of [1, 2, 3, 4]) {
        fec.onTrainerFeedback(NEEDS_CONFIG);
        await vi.advanceTimersByTimeAsync(2000);
        fec.onTrainerFeedback(fb()); // the trainer is satisfied
        await vi.advanceTimersByTimeAsync(4000); // past the retry delay
        expect(pages(writes).filter((p) => p === 55)).toHaveLength(round);
      }
    });

    it('logs what it is doing', async () => {
      const ev = events();
      const { characteristic } = fakeCharacteristic();
      const fec = new FecController(characteristic, rider, ev, same());
      fec.apply({ mode: 'grade', gradePct: 6.2 });
      fec.onTrainerFeedback(NEEDS_CONFIG);
      expect(ev.onLog).toHaveBeenCalledWith('info', 'the trainer needs user configuration: sending page 55 again (82 kg + 9 kg), then the current target');
    });
  });

  it('puts the trainer back on a flat road on release, and does nothing if it never controlled', async () => {
    const idle = fakeCharacteristic();
    await new FecController(idle.characteristic, { riderKg: 75, bikeKg: 9 }, events()).release(100);
    expect(idle.writes).toEqual([]);

    const { characteristic, writes } = fakeCharacteristic();
    const fec = new FecController(characteristic, { riderKg: 75, bikeKg: 9 }, events());
    fec.apply({ mode: 'erg', watts: 200 });
    await vi.advanceTimersByTimeAsync(1000);
    const released = fec.release(5000);
    await vi.advanceTimersByTimeAsync(1000);
    await released;
    const last51 = writes.filter((w) => pageOf(w) === 51).at(-1);
    expect(last51?.slice(9, 11)).toEqual([0x20, 0x4e]); // 0 %
  });
});

describe('FtmsController', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A trainer that answers every write with [0x80, op, result]. */
  function trainer(resultFor: (op: number) => number = () => 0x01) {
    let controller: FtmsController | null = null;
    const fake = fakeCharacteristic((bytes) => {
      const op = bytes[0]!;
      queueMicrotask(() => controller?.onControlPoint(view([0x80, op, resultFor(op)])));
    });
    const ev = events();
    controller = new FtmsController(fake.characteristic, ev);
    return { ftms: controller, writes: fake.writes, ev };
  }

  it('does nothing while off, so connecting stays read-only', async () => {
    const { ftms, writes } = trainer();
    ftms.apply({ mode: 'off' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(writes).toEqual([]);
  });

  it('requests control and starts before the first grade, then confirms it', async () => {
    const { ftms, writes, ev } = trainer();
    ftms.apply({ mode: 'grade', gradePct: 4.5 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes).toEqual([[0x00], [0x07], [0x11, 0, 0, 0xc2, 0x01, 40, 51]]);
    expect(ev.onConfirmed).toHaveBeenCalledWith('grade 4.5 %');
    expect(ev.onError).not.toHaveBeenCalled();
  });

  it('does not resend a confirmed target, but retries one the trainer rejected', async () => {
    let reject = false;
    const { ftms, writes } = trainer((op) => (reject && op === 0x11 ? 0x04 : 0x01));
    ftms.apply({ mode: 'grade', gradePct: 2 });
    await vi.advanceTimersByTimeAsync(1000);
    ftms.apply({ mode: 'grade', gradePct: 2 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes.filter((w) => w[0] === 0x11)).toHaveLength(1);

    reject = true;
    ftms.apply({ mode: 'grade', gradePct: 3 });
    await vi.advanceTimersByTimeAsync(1000);
    reject = false;
    ftms.apply({ mode: 'grade', gradePct: 3 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes.filter((w) => w[0] === 0x11)).toHaveLength(3);
  });

  it('reports a refused control request and sends no target', async () => {
    const { ftms, writes, ev } = trainer((op) => (op === 0x00 ? 0x05 : 0x01));
    ftms.apply({ mode: 'erg', watts: 200 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes).toEqual([[0x00]]);
    expect(ev.onError).toHaveBeenCalledWith(expect.stringMatching(/another app/));
  });

  it('times out when the trainer never answers', async () => {
    const fake = fakeCharacteristic();
    const ev = events();
    new FtmsController(fake.characteristic, ev).apply({ mode: 'grade', gradePct: 1 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(ev.onError).toHaveBeenCalledWith(expect.stringMatching(/didn't answer the control request/));
  });

  it('takes control again after another app claims it', async () => {
    const { ftms, writes, ev } = trainer();
    ftms.apply({ mode: 'grade', gradePct: 1 });
    await vi.advanceTimersByTimeAsync(1000);
    ftms.onMachineStatus(view([0xff]));
    expect(ev.onError).toHaveBeenCalledWith(expect.stringMatching(/took control/));

    writes.length = 0;
    ftms.apply({ mode: 'grade', gradePct: 2 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(writes.map((w) => w[0])).toEqual([0x00, 0x07, 0x11]);
  });
});
