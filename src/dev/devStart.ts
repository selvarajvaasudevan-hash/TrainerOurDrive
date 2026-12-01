/**
 * Development aid: `?start=<metres>` starts each new ride that far along the route instead of at
 * 0, to test a climb or a video section without riding there. Such a ride is a test ride: it is
 * not recorded, saved or offered for upload. Nothing changes without the parameter.
 */
const MAX_START_M = 10_000_000;

/** The `?start=` distance in metres, or null when absent or not a sensible number. */
export function devStartMetres(search: string = typeof window === 'undefined' ? '' : window.location.search): number | null {
  const raw = new URLSearchParams(search).get('start');
  if (raw === null || raw.trim() === '') return null;
  const m = Number(raw);
  return Number.isFinite(m) && m >= 0 && m <= MAX_START_M ? m : null;
}
