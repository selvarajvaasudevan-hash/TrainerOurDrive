import { useLive } from '@/store/live';

/**
 * Development aid: `?sim=<watts>` makes this browser ride at a constant power with no trainer,
 * so a group room can be tested with one real trainer (or none). It stands in for a connected,
 * read-only trainer: power and cadence arrive four times a second, and resistance commands go
 * nowhere. Nothing happens without the parameter.
 *
 * With constant power from the start, starting by pedalling never arms (it waits for the rider
 * to be still first), so a simulated rider starts with Start ride or the host's countdown.
 */
const SIM_CADENCE_RPM = 85;
const SIM_EVERY_MS = 250;
const MAX_SIM_W = 1500;

/** The `?sim=` watts, or null when absent or not a sensible number. */
export function simWatts(search: string = typeof window === 'undefined' ? '' : window.location.search): number | null {
  const raw = new URLSearchParams(search).get('sim');
  if (raw === null) return null;
  const w = Number(raw);
  return Number.isFinite(w) && w > 0 && w <= MAX_SIM_W ? Math.round(w) : null;
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Starts the simulated rider when `?sim=` is present. Safe to call repeatedly. */
export function initSimRider(): void {
  const watts = simWatts();
  if (watts === null || timer) return;
  useLive.setState((s) => ({
    trainer: {
      ...s.trainer,
      status: 'connected',
      name: `Simulated rider (${watts} W)`,
      error: null,
      protocol: null,
      control: null,
    },
  }));
  const feed = () =>
    useLive.getState().ingestTrainer({ power: watts, cadence: SIM_CADENCE_RPM }, { source: 'sim', hex: '' });
  feed();
  timer = setInterval(feed, SIM_EVERY_MS);
}
