// Power model adapted from GlobeRide src/lib/physics.ts (MIT, Copyright (c)
// 2026 Mason Wyatt), which follows Martin et al. (1998). See NOTICE.md.
// Difference: speed changes with inertia (force / mass per time step) instead
// of jumping to the steady-state speed for the current power.

export const G = 9.80665;
/** Air density at sea level, 15 °C, kg/m³. */
export const RHO = 1.225;
/** Typical chain drivetrain efficiency. */
export const DRIVETRAIN_EFFICIENCY = 0.97;
/** Road tyres on tarmac. */
export const DEFAULT_CRR = 0.004;
/** Drag area on the hoods, m². */
export const DEFAULT_CDA = 0.32;
/** Fastest speed the simulation allows, m/s (~100 km/h). */
export const MAX_SPEED = 27.8;
/**
 * How much of the real rider + bike mass resists changes of speed, 0..1. 1 is physically
 * exact: a rider coasting at 20 km/h on the flat takes about a minute to stop, so easing
 * off barely shows for seconds. Lower values make speed catch up with power sooner. The
 * speed you settle at for a given power and grade is the same at any value; only the time
 * it takes to get there changes.
 */
export const RESPONSE_MASS = 0.35;
/** Below this the bike is treated as stopped (no rolling resistance). */
const STOPPED = 0.05;
/**
 * Below this speed, m/s, the drive force is held at power·η / DRIVE_CAP_SPEED so a standing
 * start doesn't divide by zero. Low enough that a rider who can hold a crawl up a steep climb
 * can also start from a standstill: at 1 m/s, 120 W gave ~116 N, less than gravity + rolling
 * at 12–14 % for 91 kg, so speed stuck at 0 although 120 W holds ~0.93 m/s there.
 */
export const DRIVE_CAP_SPEED = 0.3;

export interface PhysicsParams {
  /** Rider + bike, kg. */
  massKg: number;
  crr: number;
  cdA: number;
  rho: number;
  drivetrainEff: number;
}

export function physicsParams(riderKg: number, bikeKg: number): PhysicsParams {
  return {
    massKg: riderKg + bikeKg,
    crr: DEFAULT_CRR,
    cdA: DEFAULT_CDA,
    rho: RHO,
    drivetrainEff: DRIVETRAIN_EFFICIENCY,
  };
}

/** Resisting force at speed `v` on `gradePct`: gravity + rolling + aero, N (+ = slows the rider). */
export function resistingForce(v: number, gradePct: number, p: PhysicsParams): number {
  const theta = Math.atan(gradePct / 100);
  const gravity = p.massKg * G * Math.sin(theta);
  const rolling = v > STOPPED ? p.massKg * G * Math.cos(theta) * p.crr : 0;
  const aero = 0.5 * p.rho * p.cdA * v * v;
  return gravity + rolling + aero;
}

/** Pedal power needed to hold speed `v` on `gradePct`, W. */
export function powerRequired(v: number, gradePct: number, p: PhysicsParams): number {
  return (resistingForce(v, gradePct, p) * v) / p.drivetrainEff;
}

/**
 * Steady-state speed for a pedal power on a grade, m/s, by bisection (the
 * required power rises monotonically with speed wherever it's positive).
 * Returns 0 when the power can't overcome the slope from a standstill.
 */
export function steadySpeed(power: number, gradePct: number, p: PhysicsParams): number {
  let lo = 0;
  let hi = MAX_SPEED;
  if (powerRequired(hi, gradePct, p) <= power) return hi;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (powerRequired(mid, gradePct, p) > power) hi = mid;
    else lo = mid;
  }
  return lo < STOPPED ? 0 : lo;
}

/**
 * Advances speed by `dt` seconds with the rider pushing `power` watts.
 * Propulsive force is P·η / v, capped at low speed so a standing start
 * doesn't divide by zero. Speed never goes negative (no rolling backwards).
 */
export function stepSpeed(v: number, power: number, gradePct: number, dt: number, p: PhysicsParams): number {
  // Cap the drive force at what the rider could push at DRIVE_CAP_SPEED.
  const drive = (Math.max(0, power) * p.drivetrainEff) / Math.max(v, DRIVE_CAP_SPEED);
  const net = drive - resistingForce(v, gradePct, p);
  // Wheels and drivetrain add a little rotating inertia (~2 kg equivalent).
  const next = v + (net / (p.massKg * RESPONSE_MASS + 2)) * dt;
  return Math.min(MAX_SPEED, Math.max(0, next));
}
