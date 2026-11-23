import { type Route, elevationAt, gradeAt } from '@/route/route';
import { type PhysicsParams, stepSpeed } from './physics';

export type RideStatus = 'ready' | 'riding' | 'paused' | 'finished';

export interface RideSnapshot {
  status: RideStatus;
  /** Distance ridden along the route, m. */
  distance: number;
  /** Simulated (virtual) speed, m/s. */
  speed: number;
  /** Time spent riding (not paused), ms. */
  movingMs: number;
  /** Route grade under the rider, %. */
  routeGrade: number;
  /** Grade to send to the trainer: looked ahead and scaled by difficulty, %. */
  trainerGrade: number;
  /** Rider energy so far, J (average power = energy / moving time). */
  energyJ: number;
  /** Elevation gained so far, m. */
  climbed: number;
}

/** Largest gap between ticks that counts as riding time; longer gaps are skipped, not simulated. */
export const MAX_TICK_GAP_S = 2;
/** Integration step, s. */
const STEP_S = 0.1;
/**
 * The trainer takes a second or two to change resistance, so it is sent the
 * grade this many seconds ahead of the rider.
 */
export const LOOKAHEAD_S = 1;

const round1 = (v: number) => Math.round(v * 10) / 10 || 0; // `|| 0` turns -0 into 0

/**
 * Solo ride along a route. Each tick integrates the rider's power through the
 * physics model to move them along the route, and works out the grade the
 * trainer should feel there.
 *
 * Trainer difficulty scales only the grade sent to the trainer (like Zwift's
 * setting): speed and time always follow the real route.
 */
export class RideEngine {
  private state: RideSnapshot;
  private lastAt: number | null = null;

  constructor(
    readonly route: Route,
    private params: PhysicsParams,
    private difficulty: number,
  ) {
    this.state = {
      status: 'ready',
      distance: 0,
      speed: 0,
      movingMs: 0,
      routeGrade: gradeAt(route, 0),
      trainerGrade: 0,
      energyJ: 0,
      climbed: 0,
    };
    this.state.trainerGrade = this.trainerGradeAt(0, 0);
  }

  get snapshot(): RideSnapshot {
    return { ...this.state };
  }

  start(now: number): void {
    if (this.state.status !== 'ready' && this.state.status !== 'paused') return;
    this.state.status = 'riding';
    this.lastAt = now;
  }

  pause(): void {
    if (this.state.status !== 'riding') return;
    this.state.status = 'paused';
    this.state.speed = 0;
    this.lastAt = null;
  }

  /** Ends the ride where it is. */
  finish(): void {
    this.state.status = 'finished';
    this.state.speed = 0;
    this.state.trainerGrade = 0;
    this.lastAt = null;
  }

  setParams(params: PhysicsParams): void {
    this.params = params;
  }

  setDifficulty(difficulty: number): void {
    this.difficulty = difficulty;
    if (this.state.status !== 'finished') {
      this.state.trainerGrade = this.trainerGradeAt(this.state.distance, this.state.speed);
    }
  }

  /** Advances the ride to `now` with the rider producing `power` watts. */
  tick(now: number, power: number): RideSnapshot {
    if (this.state.status !== 'riding' || this.lastAt === null) return this.snapshot;

    const gapS = (now - this.lastAt) / 1000;
    this.lastAt = now;
    if (gapS <= 0) return this.snapshot;
    let remaining = Math.min(gapS, MAX_TICK_GAP_S);
    const total = this.route.totalDistance;
    const s = this.state;

    while (remaining > 1e-9 && s.distance < total) {
      const h = Math.min(STEP_S, remaining);
      remaining -= h;
      const grade = gradeAt(this.route, s.distance);
      const v1 = stepSpeed(s.speed, power, grade, h, this.params);
      const eleBefore = elevationAt(this.route, s.distance);
      s.distance = Math.min(total, s.distance + ((s.speed + v1) / 2) * h);
      const rise = elevationAt(this.route, s.distance) - eleBefore;
      if (rise > 0) s.climbed += rise;
      s.speed = v1;
      s.energyJ += Math.max(0, power) * h;
      s.movingMs += h * 1000;
    }

    s.routeGrade = round1(gradeAt(this.route, s.distance));
    if (s.distance >= total) {
      this.finish();
    } else {
      s.trainerGrade = this.trainerGradeAt(s.distance, s.speed);
    }
    return this.snapshot;
  }

  private trainerGradeAt(distance: number, speed: number): number {
    const ahead = Math.min(this.route.totalDistance, distance + speed * LOOKAHEAD_S);
    return round1(gradeAt(this.route, ahead) * this.difficulty);
  }
}
