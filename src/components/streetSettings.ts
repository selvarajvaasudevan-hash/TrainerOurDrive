import { create } from 'zustand';
import { DEFAULT_LOOK, type LookSettings, QUALITIES, type Quality, isTimeOfDay } from './streetAtmosphere';

export const STREET_LOOK_KEY = 'trainerourdrive.streetLook';

function load(): LookSettings {
  try {
    const raw = globalThis.localStorage?.getItem(STREET_LOOK_KEY);
    const v = (raw ? JSON.parse(raw) : null) as Partial<Record<keyof LookSettings, unknown>> | null;
    return {
      timeOfDay: isTimeOfDay(v?.timeOfDay) ? v.timeOfDay : DEFAULT_LOOK.timeOfDay,
      quality: QUALITIES.includes(v?.quality as Quality) ? (v!.quality as Quality) : DEFAULT_LOOK.quality,
      osm: typeof v?.osm === 'boolean' ? v.osm : DEFAULT_LOOK.osm,
    };
  } catch {
    return { ...DEFAULT_LOOK };
  }
}

interface StreetSettings extends LookSettings {
  /** What "Auto" has chosen, while a street view is open. Not saved. */
  autoNow: Quality | null;
  change(part: Partial<LookSettings>): void;
  reset(): void;
  setAutoNow(q: Quality | null): void;
}

/**
 * How the rider likes the street view to look. The ride's settings popover and Diagnostics both show
 * this one store. Kept in this browser only: never sent to the room or to the account.
 * What the page's address fixes (`lookFromUrl`) is applied on top where it is used, and never saved.
 */
export const useStreetSettings = create<StreetSettings>()((set, get) => ({
  ...load(),
  autoNow: null,
  change: (part) => {
    set(part);
    const { timeOfDay, quality, osm } = get();
    try {
      globalThis.localStorage?.setItem(STREET_LOOK_KEY, JSON.stringify({ timeOfDay, quality, osm }));
    } catch {
      // Not saved; it still applies for this visit.
    }
  },
  reset: () => {
    set({ ...DEFAULT_LOOK });
    try {
      globalThis.localStorage?.removeItem(STREET_LOOK_KEY);
    } catch {
      // As above.
    }
  },
  setAutoNow: (autoNow) => set({ autoNow }),
}));
