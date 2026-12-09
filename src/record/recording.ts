/** One second of a ride, as written to the .FIT file. */
export interface Sample {
  /** Unix ms, on a whole second. */
  t: number;
  lat: number;
  lon: number;
  /** m */
  ele: number;
  /** Distance along the route, m. */
  distance: number;
  /** Simulated speed, m/s. */
  speed: number;
  power: number | null;
  cadence: number | null;
  heartRate: number | null;
}

/** The ride clock starting or stopping (start, pause, resume, end). */
export interface TimerEvent {
  t: number;
  kind: 'start' | 'stop';
}

export interface Recording {
  routeName: string;
  startedAt: number;
  samples: Sample[];
  events: TimerEvent[];
  /** Riding time, excluding pauses, ms. */
  movingMs: number;
  /** Elevation gained, m. */
  climbed: number;
  /** True once the ride was ended; false for a ride cut short (e.g. the tab closed). */
  ended: boolean;
  /** True once the .FIT has been downloaded at least once. */
  downloaded: boolean;
  /** True once the ride was saved to the rider's account. */
  cloudSaved?: boolean;
}

export type SampleData = Omit<Sample, 't'>;

/**
 * Collects one sample per second while riding, plus the clock's start and
 * stop events, for the .FIT export.
 */
export class RideRecorder {
  private readonly rec: Recording;
  private lastSecond = Number.NEGATIVE_INFINITY;

  constructor(routeName: string, now: number, existing: Recording | null = null) {
    if (existing) {
      this.rec = existing;
      const last = existing.samples.at(-1);
      // A sample was just taken in the last one's second: don't take another in it.
      if (last) this.lastSecond = Math.floor(last.t / 1000);
      return;
    }
    this.rec = {
      routeName,
      startedAt: now,
      samples: [],
      events: [{ t: now, kind: 'start' }],
      movingMs: 0,
      climbed: 0,
      ended: false,
      downloaded: false,
    };
  }

  /**
   * Carries on an unfinished recording after a page reload, in the same recording: its samples
   * are kept as they are and none are made up for the time the page was away. The timer is shown
   * stopped from just after the last sample until the ride is resumed (resume() adds the start),
   * so the gap counts as a pause and not as riding time. The file has changed since it was last
   * downloaded or saved to the account, so those marks are cleared.
   */
  static continuing(rec: Recording): RideRecorder {
    const recorder = new RideRecorder(rec.routeName, rec.startedAt, rec);
    // A second after the last sample, so the stop comes after it in the file.
    recorder.pause((rec.samples.at(-1)?.t ?? rec.startedAt) + 1000);
    rec.ended = false;
    rec.downloaded = false;
    rec.cloudSaved = false;
    return recorder;
  }

  get recording(): Recording {
    return this.rec;
  }

  /** Adds a sample unless one was already taken this second. Returns true when added. */
  add(now: number, data: SampleData, totals: { movingMs: number; climbed: number }): boolean {
    this.rec.movingMs = totals.movingMs;
    this.rec.climbed = totals.climbed;
    const second = Math.floor(now / 1000);
    if (second <= this.lastSecond) return false;
    this.lastSecond = second;
    this.rec.samples.push({ ...data, t: second * 1000 });
    return true;
  }

  pause(now: number): void {
    if (this.rec.events.at(-1)?.kind === 'start') this.rec.events.push({ t: now, kind: 'stop' });
  }

  resume(now: number): void {
    if (this.rec.events.at(-1)?.kind === 'stop') this.rec.events.push({ t: now, kind: 'start' });
  }

  finish(now: number): void {
    this.pause(now);
    this.rec.ended = true;
  }
}

/** Short summary for the UI. */
export interface RecordingSummary {
  routeName: string;
  startedAt: number;
  distance: number;
  movingMs: number;
  samples: number;
  ended: boolean;
  downloaded: boolean;
  cloudSaved: boolean;
}

export function summarize(rec: Recording): RecordingSummary {
  return {
    routeName: rec.routeName,
    startedAt: rec.startedAt,
    distance: rec.samples.at(-1)?.distance ?? 0,
    movingMs: rec.movingMs,
    samples: rec.samples.length,
    ended: rec.ended,
    downloaded: rec.downloaded,
    cloudSaved: rec.cloudSaved === true,
  };
}

/**
 * True when starting a new ride would replace a recorded ride that exists only
 * in this browser: long enough to matter, and neither downloaded nor saved to
 * the account.
 */
export function lastRideUnsaved(last: RecordingSummary | null): boolean {
  return last !== null && last.samples >= 60 && !last.downloaded && !last.cloudSaved;
}

/** Average power over the recorded seconds, W; null when there's no power data. */
export function averagePower(rec: Recording): number | null {
  const watts = rec.samples.map((s) => s.power).filter((p): p is number => p !== null);
  return watts.length ? watts.reduce((a, b) => a + b, 0) / watts.length : null;
}
