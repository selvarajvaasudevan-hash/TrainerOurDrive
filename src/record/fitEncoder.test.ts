import { describe, expect, it } from 'vitest';
import { encodeFit, fitCrc, fitFileName } from './fitEncoder';
import { RideRecorder } from './recording';

/** Minimal FIT reader for tests: checks framing and CRCs, returns messages as {global, fields}. */
function decodeFit(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = bytes[0]!;
  expect(headerSize).toBe(14);
  expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('.FIT');
  expect(fitCrc(bytes.subarray(0, 12))).toBe(view.getUint16(12, true));
  const dataSize = view.getUint32(4, true);
  expect(bytes.length).toBe(headerSize + dataSize + 2);
  // A CRC over the whole file, its own CRC included, is zero.
  expect(fitCrc(bytes)).toBe(0);

  const defs = new Map<number, { global: number; fields: [number, number, number][] }>();
  const messages: { global: number; fields: Record<number, number> }[] = [];
  let i = headerSize;
  const end = headerSize + dataSize;
  while (i < end) {
    const header = bytes[i++]!;
    const local = header & 0x0f;
    if (header & 0x40) {
      i += 2; // reserved, architecture (little-endian only)
      const global = view.getUint16(i, true);
      i += 2;
      const n = bytes[i++]!;
      const fields: [number, number, number][] = [];
      for (let f = 0; f < n; f++, i += 3) fields.push([bytes[i]!, bytes[i + 1]!, bytes[i + 2]!]);
      defs.set(local, { global, fields });
    } else {
      const def = defs.get(local);
      if (!def) throw new Error(`data message for undefined local ${local}`);
      const fields: Record<number, number> = {};
      for (const [num, size, base] of def.fields) {
        fields[num] =
          size === 1
            ? view.getUint8(i)
            : size === 2
              ? view.getUint16(i, true)
              : base === 0x85
                ? view.getInt32(i, true)
                : view.getUint32(i, true);
        i += size;
      }
      messages.push({ global: def.global, fields });
    }
  }
  expect(i).toBe(end);
  return messages;
}

const FIT_EPOCH_S = 631065600;
const T0 = Date.UTC(2026, 10, 23, 15, 0, 0);

/** 10 s riding, 30 s paused, 5 s riding; HR strap for part of it. */
function recording() {
  const r = new RideRecorder('Demo: valley climb', T0);
  const sample = (s: number) => ({
    lat: 45.5 + s * 1e-5,
    lon: 6 + s * 1e-5,
    ele: 300 + s * 0.5,
    distance: s * 8,
    speed: 8 + (s % 3),
    power: 150 + s,
    cadence: s < 2 ? 0 : 85,
    heartRate: s < 5 ? null : 130 + s,
  });
  for (let s = 0; s < 10; s++) r.add(T0 + s * 1000 + 300, sample(s), { movingMs: (s + 1) * 1000, climbed: s * 0.5 });
  r.pause(T0 + 10_000);
  r.resume(T0 + 40_000);
  for (let s = 10; s < 15; s++) {
    r.add(T0 + 30_000 + s * 1000 + 300, sample(s), { movingMs: (s + 1) * 1000, climbed: 7 });
  }
  r.finish(T0 + 45_000);
  return r.recording;
}

describe('encodeFit', () => {
  const msgs = decodeFit(encodeFit(recording()));
  const byType = (g: number) => msgs.filter((m) => m.global === g).map((m) => m.fields);

  it('writes a valid FIT activity with one record per second', () => {
    expect(msgs[0]!.global).toBe(0);
    expect(byType(0)[0]![0]).toBe(4); // file type: activity
    const records = byType(20);
    expect(records).toHaveLength(15);
    const times = records.map((r) => r[253]!);
    expect(times.every((t, i) => i === 0 || t > times[i - 1]!)).toBe(true);
    expect(times[0]).toBe(T0 / 1000 - FIT_EPOCH_S);
  });

  it('encodes position, altitude, distance, speed, power, cadence and heart rate', () => {
    const r = byType(20)[5]!;
    expect((r[0]! / 2 ** 31) * 180).toBeCloseTo(45.50005, 6);
    expect((r[1]! / 2 ** 31) * 180).toBeCloseTo(6.00005, 6);
    // FIT altitude has 0.2 m resolution.
    expect(Math.abs(r[2]! / 5 - 500 - 302.5)).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(r[5]).toBe(4000); // 40 m
    expect(r[6]).toBe(10_000); // 10 m/s
    expect(r[7]).toBe(155);
    expect(r[4]).toBe(85);
    expect(r[3]).toBe(135);
    expect(byType(20)[0]![3]).toBe(0xff); // no HR yet → invalid
  });

  it('records the pause as timer stop/start events, in time order with the records', () => {
    const order = msgs.filter((m) => m.global === 20 || m.global === 21).map((m) => (m.global === 21 ? `e${m.fields[1]}` : 'r'));
    expect(order.join('')).toBe(`e0${'r'.repeat(10)}e4e0${'r'.repeat(5)}e4`);
  });

  it('separates elapsed time from moving time and marks the ride as virtual cycling', () => {
    const [session] = byType(18);
    expect(session![7]).toBe(45_000); // elapsed, s × 1000
    expect(session![8]).toBe(15_000); // timer (moving)
    expect(session![9]).toBe(11_200); // 112 m × 100
    expect(session![5]).toBe(2); // cycling
    expect(session![6]).toBe(58); // virtual_activity
    expect(session![22]).toBe(7); // ascent
    expect(session![20]).toBe(157); // avg power of 150..164
    expect(session![21]).toBe(164);
    expect(session![16]).toBe(140); // avg HR over samples that have it: 135..144 → 139.5
    expect(session![17]).toBe(144);
    expect(session![18]).toBe(85); // zero cadence ignored in the average
    expect(session![11]).toBe(2); // 2355 J ≈ 2 kcal
    expect(byType(19)[0]![8]).toBe(15_000);
    expect(byType(34)[0]![0]).toBe(15_000);
  });

  it('refuses an empty recording', () => {
    const empty = new RideRecorder('x', T0).recording;
    expect(() => encodeFit(empty)).toThrow(/Nothing was recorded/);
  });

  it('names the file after the date and route', () => {
    const rec = recording();
    expect(fitFileName(rec)).toMatch(/^TrainerOurDrive_2026-11-2\d_\d{4}_Demo-valley-climb\.fit$/);
  });
});
