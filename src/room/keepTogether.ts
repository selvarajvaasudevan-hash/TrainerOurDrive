import { type Peer, isStale } from './peers';

/**
 * "Keep together": an elastic pull toward the group's centre, so riders with
 * different power stay within sight of each other instead of drifting apart.
 * Like Zwift's "Keep Everyone Together": the front is slowed a little, riders
 * behind get a small boost.
 *
 * Each rider's speed is corrected by PULL_GAIN × (metres from the group centre),
 * so two riders whose own speeds differ by Δv settle about Δv / PULL_GAIN apart
 * (1 m/s ≈ 20 m) instead of the gap growing. Power still decides who leads.
 * Every client works this out alone from the states it already receives.
 */

/** Speed correction per metre from the group centre, m/s per m (1/s). */
export const PULL_GAIN = 0.05;
/** The largest correction either way, m/s (≈ 11 km/h). */
export const MAX_ASSIST_MPS = 3;
/** Inside this distance from the centre nothing happens, so small gaps don't jitter. */
export const DEADBAND_M = 5;
/** Riders this close count fully as part of my group; the weight fades out beyond. */
export const GROUP_FULL_M = 350;
/** Riders further than this are not my group (dropped, or a late starter). */
export const GROUP_RANGE_M = 500;
/** Longest a rider's last update is extrapolated forward, s. */
const MAX_EXTRAPOLATE_S = 2;
/** Power at which a boost applies in full; below it a boost fades to nothing. */
export const FULL_BOOST_POWER_W = 100;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 1 inside GROUP_FULL_M, fading linearly to 0 at GROUP_RANGE_M. */
export function groupWeight(gapM: number): number {
  const d = Math.abs(gapM);
  if (d <= GROUP_FULL_M) return 1;
  if (d >= GROUP_RANGE_M) return 0;
  return (GROUP_RANGE_M - d) / (GROUP_RANGE_M - GROUP_FULL_M);
}

/**
 * Speed correction for me, m/s: positive when the group is ahead (a boost),
 * negative when I'm ahead of it (slowed). Zero when nobody else is riding nearby.
 *
 * Only riders who are riding right now and recently heard from count. A boost
 * needs pedalling: a rider who has stopped isn't towed along.
 */
export function groupAssist(myDistance: number, myPower: number, peers: Peer[], now: number): number {
  let weighted = 0;
  let weights = 0;
  for (const p of peers) {
    if (p.status !== 'riding' || isStale(p, now)) continue;
    const ageS = Math.min(MAX_EXTRAPOLATE_S, Math.max(0, (now - p.receivedAt) / 1000));
    const theirs = p.distance + p.speed * ageS;
    const w = groupWeight(theirs - myDistance);
    weighted += w * (theirs - myDistance);
    weights += w;
  }
  if (weights === 0) return 0;

  // Mean distance of the group (me included, weight 1) relative to me.
  const gap = weighted / (1 + weights);
  const beyond = Math.max(0, Math.abs(gap) - DEADBAND_M);
  let assist = Math.sign(gap) * clamp(PULL_GAIN * beyond, 0, MAX_ASSIST_MPS);
  if (assist > 0) assist *= clamp(myPower / FULL_BOOST_POWER_W, 0, 1);
  return assist;
}
