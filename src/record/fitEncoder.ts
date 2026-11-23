// Based on GlobeRide src/lib/fitExporter.ts (MIT, Copyright (c) 2026 Mason Wyatt):
// FIT header, CRC and the record layout. See NOTICE.md.
// Differences: timer time excludes pauses (with timer start/stop events),
// sub_sport is virtual_activity like Zwift, calories use kJ ≈ kcal, and the
// session carries ascent, heart rate and cadence.
import type { Recording, Sample } from './recording';

/** Seconds between the Unix epoch and the FIT epoch (1989-12-31 00:00 UTC). */
const FIT_EPOCH_S = 631065600;
const fitTime = (ms: number) => Math.floor(ms / 1000) - FIT_EPOCH_S;
const semicircles = (deg: number) => Math.round((deg / 180) * 2 ** 31);

type FieldType = 'enum' | 'u8' | 'u16' | 's32' | 'u32' | 'u32z';

const TYPES: Record<FieldType, { base: number; size: number; invalid: number }> = {
  enum: { base: 0x00, size: 1, invalid: 0xff },
  u8: { base: 0x02, size: 1, invalid: 0xff },
  u16: { base: 0x84, size: 2, invalid: 0xffff },
  s32: { base: 0x85, size: 4, invalid: 0x7fffffff },
  u32: { base: 0x86, size: 4, invalid: 0xffffffff },
  u32z: { base: 0x8c, size: 4, invalid: 0 },
};

interface MessageDef {
  global: number;
  local: number;
  fields: [num: number, type: FieldType][];
}

const SPORT_CYCLING = 2;
const SUB_SPORT_VIRTUAL = 58;
const MANUFACTURER_DEVELOPMENT = 255;

const FILE_ID: MessageDef = {
  global: 0,
  local: 0,
  fields: [
    [0, 'enum'], // type
    [1, 'u16'], // manufacturer
    [2, 'u16'], // product
    [3, 'u32z'], // serial_number
    [4, 'u32'], // time_created
  ],
};

const EVENT: MessageDef = {
  global: 21,
  local: 1,
  fields: [
    [253, 'u32'], // timestamp
    [0, 'enum'], // event (0 = timer)
    [1, 'enum'], // event_type (0 = start, 4 = stop_all)
    [4, 'u8'], // event_group
  ],
};

const RECORD: MessageDef = {
  global: 20,
  local: 2,
  fields: [
    [253, 'u32'], // timestamp
    [0, 's32'], // position_lat, semicircles
    [1, 's32'], // position_long
    [2, 'u16'], // altitude, (m + 500) × 5
    [3, 'u8'], // heart_rate
    [4, 'u8'], // cadence
    [5, 'u32'], // distance, m × 100
    [6, 'u16'], // speed, m/s × 1000
    [7, 'u16'], // power
  ],
};

const LAP: MessageDef = {
  global: 19,
  local: 3,
  fields: [
    [253, 'u32'], // timestamp
    [254, 'u16'], // message_index
    [2, 'u32'], // start_time
    [7, 'u32'], // total_elapsed_time, s × 1000
    [8, 'u32'], // total_timer_time, s × 1000
    [9, 'u32'], // total_distance, m × 100
    [0, 'enum'], // event (9 = lap)
    [1, 'enum'], // event_type (1 = stop)
    [25, 'enum'], // sport
    [39, 'enum'], // sub_sport
  ],
};

const SESSION: MessageDef = {
  global: 18,
  local: 4,
  fields: [
    [253, 'u32'], // timestamp
    [254, 'u16'], // message_index
    [2, 'u32'], // start_time
    [7, 'u32'], // total_elapsed_time
    [8, 'u32'], // total_timer_time
    [9, 'u32'], // total_distance
    [11, 'u16'], // total_calories, kcal
    [14, 'u16'], // avg_speed, m/s × 1000
    [15, 'u16'], // max_speed
    [16, 'u8'], // avg_heart_rate
    [17, 'u8'], // max_heart_rate
    [18, 'u8'], // avg_cadence
    [20, 'u16'], // avg_power
    [21, 'u16'], // max_power
    [22, 'u16'], // total_ascent, m
    [25, 'u16'], // first_lap_index
    [26, 'u16'], // num_laps
    [0, 'enum'], // event (8 = session)
    [1, 'enum'], // event_type (1 = stop)
    [5, 'enum'], // sport
    [6, 'enum'], // sub_sport
  ],
};

const ACTIVITY: MessageDef = {
  global: 34,
  local: 5,
  fields: [
    [253, 'u32'], // timestamp
    [0, 'u32'], // total_timer_time, s × 1000
    [1, 'u16'], // num_sessions
    [2, 'enum'], // type (0 = manual)
    [3, 'enum'], // event (26 = activity)
    [4, 'enum'], // event_type (1 = stop)
    [5, 'u32'], // local_timestamp
  ],
};

class Writer {
  private buf = new Uint8Array(64 * 1024);
  private view = new DataView(this.buf.buffer);
  length = 0;

  private ensure(extra: number): void {
    if (this.length + extra <= this.buf.length) return;
    const next = new Uint8Array(Math.max(this.buf.length * 2, this.length + extra));
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): void {
    this.ensure(1);
    this.view.setUint8(this.length, v);
    this.length += 1;
  }

  value(type: FieldType, v: number | null): void {
    const t = TYPES[type];
    const raw = v === null || !Number.isFinite(v) ? t.invalid : Math.round(v);
    this.ensure(t.size);
    switch (t.size) {
      case 1:
        this.view.setUint8(this.length, raw);
        break;
      case 2:
        this.view.setUint16(this.length, raw, true);
        break;
      default:
        if (type === 's32') this.view.setInt32(this.length, raw, true);
        else this.view.setUint32(this.length, raw, true);
    }
    this.length += t.size;
  }

  define(def: MessageDef): void {
    this.u8(0x40 | def.local); // definition message header
    this.u8(0); // reserved
    this.u8(0); // little-endian
    this.ensure(2);
    this.view.setUint16(this.length, def.global, true);
    this.length += 2;
    this.u8(def.fields.length);
    for (const [num, type] of def.fields) {
      this.u8(num);
      this.u8(TYPES[type].size);
      this.u8(TYPES[type].base);
    }
  }

  data(def: MessageDef, values: (number | null)[]): void {
    if (values.length !== def.fields.length) throw new Error(`FIT message ${def.global}: wrong value count`);
    this.u8(def.local);
    def.fields.forEach(([, type], i) => this.value(type, values[i]!));
  }

  bytes(): Uint8Array {
    return this.buf.subarray(0, this.length);
  }
}

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01,
  0x8801, 0x4400,
];

export function fitCrc(bytes: Uint8Array, crc = 0): number {
  for (const b of bytes) {
    let tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[b & 0xf]!;
    tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(b >> 4) & 0xf]!;
  }
  return crc;
}

const clampTo = (v: number, max: number) => Math.max(0, Math.min(max, v));

function average(values: (number | null)[], skipZero = false): number | null {
  const ok = values.filter((v): v is number => v !== null && (!skipZero || v > 0));
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
}

function maxOf(values: (number | null)[]): number | null {
  const ok = values.filter((v): v is number => v !== null);
  return ok.length ? Math.max(...ok) : null;
}

/** Encodes a recorded ride as a FIT activity file. */
export function encodeFit(rec: Recording): Uint8Array<ArrayBuffer> {
  const samples = rec.samples;
  if (samples.length === 0) throw new Error('Nothing was recorded, so there is no ride to export.');

  const first = samples[0]!;
  const last = samples.at(-1)!;
  const startMs = Math.min(rec.startedAt, first.t);
  const endMs = Math.max(last.t, rec.events.at(-1)?.t ?? last.t);
  const elapsedS = Math.max(1, (endMs - startMs) / 1000);
  const timerS = Math.max(1, rec.movingMs / 1000);
  const distance = last.distance;

  const power = samples.map((s) => s.power);
  const hr = samples.map((s) => s.heartRate);
  const kj = power.reduce<number>((sum, p) => sum + (p ?? 0), 0) / 1000; // one sample per second

  const w = new Writer();

  w.define(FILE_ID);
  w.data(FILE_ID, [4, MANUFACTURER_DEVELOPMENT, 0, 1, fitTime(startMs)]);

  // Records and timer events, in time order.
  w.define(EVENT);
  w.define(RECORD);
  const events = [...rec.events].sort((a, b) => a.t - b.t);
  let e = 0;
  const writeEventsUntil = (t: number) => {
    while (e < events.length && events[e]!.t <= t) {
      const ev = events[e++]!;
      w.data(EVENT, [fitTime(ev.t), 0, ev.kind === 'start' ? 0 : 4, 0]);
    }
  };
  for (const s of samples) {
    writeEventsUntil(s.t);
    w.data(RECORD, recordValues(s));
  }
  writeEventsUntil(Number.POSITIVE_INFINITY);

  const end = fitTime(endMs);
  const start = fitTime(startMs);

  w.define(LAP);
  w.data(LAP, [end, 0, start, elapsedS * 1000, timerS * 1000, distance * 100, 9, 1, SPORT_CYCLING, SUB_SPORT_VIRTUAL]);

  const avgPower = average(power);
  const avgHr = average(hr);
  const avgCadence = average(
    samples.map((s) => s.cadence),
    true,
  );
  w.define(SESSION);
  w.data(SESSION, [
    end,
    0,
    start,
    elapsedS * 1000,
    timerS * 1000,
    distance * 100,
    clampTo(kj, 0xfffe),
    clampTo((distance / timerS) * 1000, 0xfffe),
    clampTo((maxOf(samples.map((s) => s.speed)) ?? 0) * 1000, 0xfffe),
    avgHr === null ? null : clampTo(avgHr, 254),
    maxOf(hr) === null ? null : clampTo(maxOf(hr)!, 254),
    avgCadence === null ? null : clampTo(avgCadence, 254),
    avgPower === null ? null : clampTo(avgPower, 0xfffe),
    maxOf(power) === null ? null : clampTo(maxOf(power)!, 0xfffe),
    clampTo(rec.climbed, 0xfffe),
    0,
    1,
    8,
    1,
    SPORT_CYCLING,
    SUB_SPORT_VIRTUAL,
  ]);

  w.define(ACTIVITY);
  const tzOffsetS = -new Date(endMs).getTimezoneOffset() * 60;
  w.data(ACTIVITY, [end, timerS * 1000, 1, 0, 26, 1, end + tzOffsetS]);

  return withHeaderAndCrc(w.bytes());
}

function recordValues(s: Sample): (number | null)[] {
  return [
    fitTime(s.t),
    semicircles(s.lat),
    semicircles(s.lon),
    clampTo((s.ele + 500) * 5, 0xfffe),
    s.heartRate === null ? null : clampTo(s.heartRate, 254),
    s.cadence === null ? null : clampTo(s.cadence, 254),
    clampTo(s.distance * 100, 0xfffffffe),
    clampTo(s.speed * 1000, 0xfffe),
    s.power === null ? null : clampTo(s.power, 0xfffe),
  ];
}

function withHeaderAndCrc(data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(14 + data.length + 2);
  const view = new DataView(out.buffer);
  out[0] = 14; // header size
  out[1] = 0x20; // protocol 2.0
  view.setUint16(2, 2140, true); // profile 21.40
  view.setUint32(4, data.length, true);
  out.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
  view.setUint16(12, fitCrc(out.subarray(0, 12)), true);
  out.set(data, 14);
  view.setUint16(out.length - 2, fitCrc(out.subarray(0, out.length - 2)), true);
  return out;
}

/** File name like "TrainerOurDrive_2026-11-23_1530_Demo-valley-climb.fit". */
export function fitFileName(rec: Recording): string {
  const d = new Date(rec.startedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  const name = rec.routeName
    .normalize('NFKD')
    .replace(/[^\w-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `TrainerOurDrive_${stamp}${name ? `_${name}` : ''}.fit`;
}
