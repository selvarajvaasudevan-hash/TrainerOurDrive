import { lastRideUnsaved, type RecordingSummary } from '@/record/recording';
import type { RideSnapshot } from '@/ride/rideEngine';
import { type FinishState, rideInProgress, useRide } from '@/store/ride';

/** For a link that must leave this page as it is. */
export const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' } as const;

/**
 * Whether leaving this page would lose something: a ride in progress, or a
 * finished one still on screen (the finish banner is up, or it hasn't been
 * downloaded or saved to an account).
 */
export function mustKeepPage(s: {
  ride: RideSnapshot | null;
  finish: FinishState | null;
  lastRide: RecordingSummary | null;
}): boolean {
  if (rideInProgress(s.ride) || s.finish?.phase === 'done') return true;
  return s.ride?.status === 'finished' && lastRideUnsaved(s.lastRide);
}

/**
 * How a support link opens: in this tab, so the payment page's redirect back
 * lands here, unless that would lose a ride.
 */
export function useSupportLinkTarget(): Partial<typeof NEW_TAB> {
  return useRide(mustKeepPage) ? NEW_TAB : {};
}
