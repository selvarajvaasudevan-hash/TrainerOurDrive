import { STALE_AFTER_MS } from '@/config';
import { isStale } from '@/room/peers';
import { startGroupRide } from '@/room/roomSession';
import { lastRideUnsaved } from '@/record/recording';
import { type Reading, useLive } from '@/store/live';
import { useRide } from '@/store/ride';
import { useRoom } from '@/store/room';
import { AutoPedal } from './autoPedal';
import { pauseRide, startRide } from './rideSession';

/**
 * Starts, resumes and pauses the ride by pedalling, so you can climb on the
 * bike and go without going back to the laptop.
 *
 *  - Alone: pedal steadily and your ride starts; stop and it pauses; pedal and it resumes.
 *  - In a room, before the group has gone: only the host's pedalling does
 *    anything, and it begins the usual group countdown. The countdown always
 *    owns the start; nobody's ride starts ahead of it.
 *  - In a room, once others are riding: pedal to join in at your own start.
 *
 * Pausing and resuming work the same everywhere. Switch it all off with the
 * "Start and pause by pedalling" setting.
 */
const CHECK_MS = 500;

const detector = new AutoPedal();
let started = false;

const fresh = (r: Reading | null, now: number): number | null => (r && now - r.at <= STALE_AFTER_MS ? r.value : null);

/** Someone else in the room is out riding, so the group has already started. */
function groupUnderway(now: number): boolean {
  return Object.values(useRoom.getState().peers).some((p) => p.status === 'riding' && !isStale(p, now));
}

/** One look at the trainer and the ride. Exported so tests can drive it. */
export function checkAutoRide(now = Date.now()): void {
  const rideState = useRide.getState();
  const snap = rideState.ride;
  if (rideState.autoPaused && snap?.status !== 'paused') rideState.setAutoPaused(false);
  if (!snap || !rideState.autoStart) {
    detector.reset();
    return;
  }

  const live = useLive.getState();
  const action = detector.update({
    now,
    status: snap.status,
    power: fresh(live.power, now),
    cadence: fresh(live.cadence, now),
    speed: snap.speed,
    grade: snap.routeGrade,
  });
  if (!action) return;

  if (action === 'pause') {
    pauseRide({ auto: true });
    return;
  }

  // action === 'start' (a first start from 'ready', or a resume from 'paused')
  if (live.trainer.status !== 'connected') return;
  if (snap.status === 'paused') {
    startRide({ auto: true });
    return;
  }

  const room = useRoom.getState();
  // A countdown is already on its way and will start us.
  if (room.countdownEndsAt !== null) return;
  if (room.status === 'joined' && !groupUnderway(now)) {
    // Before the group goes, only the host's pedalling counts, and it starts the countdown.
    if (room.isHost) startGroupRide();
    return;
  }
  // Never replace a ride that exists only in this browser without the rider's say-so (the
  // Start ride button asks); the ride panel explains why nothing happened.
  if (lastRideUnsaved(rideState.lastRide)) return;
  startRide({ auto: true });
}

/** Forgets what was seen so far, so the next ride state starts from scratch. For tests. */
export function resetAutoRide(): void {
  detector.reset();
}

/** Begins watching. Safe to call repeatedly. */
export function initAutoRide(): void {
  if (started) return;
  started = true;
  // The timer covers stale readings and the hold times; power readings give quick reactions
  // and keep working in a background tab, where timers are throttled.
  setInterval(() => checkAutoRide(), CHECK_MS);
  useLive.subscribe((s, prev) => {
    if (s.power !== prev.power) checkAutoRide();
  });
}
