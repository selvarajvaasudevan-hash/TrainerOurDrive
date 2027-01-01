import { create } from 'zustand';
import { DEFAULT_TIME_OF_DAY, type TimeOfDay, isTimeOfDay } from './streetAtmosphere';

const STORAGE_KEY = 'trainerourdrive.streetTimeOfDay';

function load(): TimeOfDay {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return isTimeOfDay(v) ? v : DEFAULT_TIME_OF_DAY;
  } catch {
    return DEFAULT_TIME_OF_DAY;
  }
}

interface StreetSettings {
  timeOfDay: TimeOfDay;
  setTimeOfDay(t: TimeOfDay): void;
}

/** The street view's settings, kept in this browser. */
export const useStreetSettings = create<StreetSettings>()((set) => ({
  timeOfDay: load(),
  setTimeOfDay: (timeOfDay) => {
    set({ timeOfDay });
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, timeOfDay);
    } catch {
      // Not saved; it still applies for this visit.
    }
  },
}));
