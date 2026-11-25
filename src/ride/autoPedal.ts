import type { RideStatus } from './rideEngine';

/**
 * Decides when pedalling should start, resume or pause a ride. Pure and
 * driven by timestamps, so it's testable without a trainer.
 *
 * Starting: the rider has to pedal steadily for START_HOLD_MS. It only fires
 * once the rider has first been seen NOT pedalling for REARM_STILL_MS since
 * the ride last changed state ("armed"). That stops two surprises: a rider
 * who pauses by hand while still pedalling being restarted at once, and a
 * rider who is still pedalling after a finish starting another ride.
 *
 * Pausing: when the rider stops pedalling for STOP_HOLD_MS. The one
 * exception is freewheeling down a descent, which is legitimate (the bike
 * carries its speed), so the ride carries on while the road points down. On
 * the flat or a climb the simulated bike would coast for a minute or more
 * after the rider has gone, so it can't be used to wait for them.
 */

/** Power at or above this counts as pedalling, W. */
export const START_POWER_W = 20;
/** Cadence at or above this counts as pedalling, rpm. */
export const START_CADENCE_RPM = 25;
/** Pedal steadily this long to start or resume, ms. */
export const START_HOLD_MS = 2000;
/** A dip below the pedalling level shorter than this doesn't restart the hold, ms. */
export const PEDAL_GRACE_MS = 800;
/** Be still this long before auto-start arms, ms. */
export const REARM_STILL_MS = 1500;

/** Below these the rider has stopped. */
export const STOP_POWER_W = 5;
export const STOP_CADENCE_RPM = 5;
/** A bike moving faster than this, m/s (~1 km/h), on a road this steep downhill or more, is coasting. */
export const STOP_SPEED_MPS = 0.3;
export const COAST_GRADE_PCT = -1.5;
/** Stopped for this long pauses the ride, ms. */
export const STOP_HOLD_MS = 5000;

export type AutoAction = 'start' | 'pause' | null;

export interface PedalInput {
  now: number;
  /** null when no route is loaded. */
  status: RideStatus | null;
  /** Fresh trainer power, W; null when there's no recent reading. */
  power: number | null;
  /** Fresh trainer cadence, rpm; null when there's no recent reading. */
  cadence: number | null;
  /** Simulated bike speed, m/s. */
  speed: number;
  /** Route grade under the rider, %; negative is downhill. */
  grade: number;
}

export class AutoPedal {
  private status: RideStatus | null = null;
  private armed = false;
  private pedallingSince: number | null = null;
  private lastPedalAt: number | null = null;
  private stillSince: number | null = null;
  private stoppedSince: number | null = null;

  /** Forgets everything, e.g. when auto-start is switched off. */
  reset(): void {
    this.status = null;
    this.clear();
  }

  private clear(): void {
    this.armed = false;
    this.pedallingSince = null;
    this.lastPedalAt = null;
    this.stillSince = null;
    this.stoppedSince = null;
  }

  update(i: PedalInput): AutoAction {
    // Any change of ride state starts afresh and has to be re-armed.
    if (i.status !== this.status) {
      this.status = i.status;
      this.clear();
    }
    const power = i.power ?? 0;
    const cadence = i.cadence ?? 0;

    if (i.status === 'ready' || i.status === 'paused') {
      const pedalling = power >= START_POWER_W || cadence >= START_CADENCE_RPM;
      if (pedalling) {
        this.lastPedalAt = i.now;
        this.stillSince = null;
        this.pedallingSince ??= i.now;
        if (this.armed && i.now - this.pedallingSince >= START_HOLD_MS) {
          // Once per arming: if the start is refused, the rider has to stop and pedal again.
          this.armed = false;
          this.pedallingSince = null;
          return 'start';
        }
        return null;
      }
      if (this.lastPedalAt !== null && i.now - this.lastPedalAt > PEDAL_GRACE_MS) this.pedallingSince = null;
      this.stillSince ??= i.now;
      if (!this.armed && i.now - this.stillSince >= REARM_STILL_MS) this.armed = true;
      return null;
    }

    if (i.status === 'riding') {
      const notPedalling = power < STOP_POWER_W && cadence < STOP_CADENCE_RPM;
      const coasting = i.grade <= COAST_GRADE_PCT && i.speed >= STOP_SPEED_MPS;
      if (!notPedalling || coasting) {
        this.stoppedSince = null;
        return null;
      }
      this.stoppedSince ??= i.now;
      if (i.now - this.stoppedSince >= STOP_HOLD_MS) {
        this.stoppedSince = null;
        return 'pause';
      }
    }
    return null;
  }
}
