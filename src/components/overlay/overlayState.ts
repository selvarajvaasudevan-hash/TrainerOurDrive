import { create } from 'zustand';

/** The ride view's overlay panels. */
export type PanelId = 'stats' | 'gradient' | 'map' | 'riders' | 'profile';

const STORAGE_KEY = 'trainerourdrive.overlay';

interface Saved {
  /** The whole overlay is off (only Exit, the view buttons and ride controls remain). */
  hidden: boolean;
  collapsed: Partial<Record<PanelId, boolean>>;
}

function load(): Saved {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    const v = raw ? (JSON.parse(raw) as Partial<Saved>) : {};
    const collapsed: Partial<Record<PanelId, boolean>> = {};
    for (const id of ['stats', 'gradient', 'map', 'riders', 'profile'] as const) {
      if (v.collapsed?.[id] === true) collapsed[id] = true;
    }
    return { hidden: v.hidden === true, collapsed };
  } catch {
    return { hidden: false, collapsed: {} };
  }
}

function save(s: Saved): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Not saved; it still applies for this visit.
  }
}

interface OverlayState extends Saved {
  /** The satellite map couldn't load this visit (bad key, no tiles): its panel stays hidden. */
  satelliteFailed: boolean;
  /** The street view's settings popover is open. Not saved. */
  lookOpen: boolean;
  setLookOpen(open: boolean): void;
  toggle(id: PanelId): void;
  toggleHidden(): void;
  setSatelliteFailed(): void;
}

export const useOverlay = create<OverlayState>()((set, get) => ({
  ...load(),
  satelliteFailed: false,
  lookOpen: false,
  setLookOpen: (lookOpen) => set({ lookOpen }),
  toggle: (id) => {
    const collapsed = { ...get().collapsed, [id]: !get().collapsed[id] };
    set({ collapsed });
    save({ hidden: get().hidden, collapsed });
  },
  toggleHidden: () => {
    const hidden = !get().hidden;
    set({ hidden, lookOpen: false });
    save({ hidden, collapsed: get().collapsed });
  },
  setSatelliteFailed: () => set({ satelliteFailed: true }),
}));

/** Re-reads saved state (for tests). */
export const reloadOverlay = (): void => useOverlay.setState({ ...load(), satelliteFailed: false });
