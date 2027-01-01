import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { osmEnabled } from '@/osm/loader';
import { DEFAULT_LOOK, QualityGovernor, Throttled, effectiveLook, lookFromUrl } from './streetAtmosphere';

const KEY = 'trainerourdrive.streetLook';
type Storage = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };

function memory(saved?: string) {
  const kept = new Map<string, string>(saved === undefined ? [] : [[KEY, saved]]);
  const storage: Storage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v), removeItem: (k) => void kept.delete(k) };
  return { kept, storage };
}

/** The app's modules as a page load with this storage would find them. */
async function load(storage: Storage) {
  vi.stubGlobal('localStorage', storage);
  vi.resetModules();
  const { useStreetSettings } = await import('./streetSettings');
  const controls = await import('./StreetLookControls');
  const { useOverlay } = await import('./overlay/overlayState');
  return { useStreetSettings, useOverlay, ...controls };
}
const saved = (s: { getState(): typeof DEFAULT_LOOK }) => {
  const { timeOfDay, quality, osm } = s.getState();
  return { timeOfDay, quality, osm };
};
const html = (el: React.ReactElement) => renderToString(el).replace(/<!-- -->/g, '');
/** The chosen option of each group, in order. */
const chosen = (h: string) => [...h.matchAll(/<input type="radio"[^>]*?value="([^"]+)"[^>]*>/g)].filter((m) => / checked=""/.test(m[0])).map((m) => m[1]);

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('saving the street view look', () => {
  it('starts at late morning, automatic quality and real map details, and writes nothing by itself', async () => {
    const { kept, storage } = memory();
    const { useStreetSettings } = await load(storage);
    expect(saved(useStreetSettings)).toEqual({ timeOfDay: 'morning', quality: 'auto', osm: true });
    expect(kept.size).toBe(0);
  });

  it('keeps all three under one key, and finds them again after a reload', async () => {
    const { kept, storage } = memory();
    const { useStreetSettings } = await load(storage);
    useStreetSettings.getState().change({ timeOfDay: 'evening' });
    useStreetSettings.getState().change({ quality: 'low', osm: false });
    expect([...kept.keys()]).toEqual([KEY]);
    expect(JSON.parse(kept.get(KEY)!)).toEqual({ timeOfDay: 'evening', quality: 'low', osm: false });
    const again = await load(storage);
    expect(saved(again.useStreetSettings)).toEqual({ timeOfDay: 'evening', quality: 'low', osm: false });
  });

  it('goes back to the defaults and forgets what was saved', async () => {
    const { kept, storage } = memory('{"timeOfDay":"noon","quality":"high","osm":false}');
    const { useStreetSettings } = await load(storage);
    useStreetSettings.getState().reset();
    expect(saved(useStreetSettings)).toEqual(DEFAULT_LOOK);
    expect(kept.has(KEY)).toBe(false);
  });

  it('uses the defaults for anything it does not know', async () => {
    for (const bad of ['not json', 'null', '7', '{"timeOfDay":"dusk","quality":"ultra","osm":"yes"}']) {
      const { useStreetSettings } = await load(memory(bad).storage);
      expect(saved(useStreetSettings), bad).toEqual(DEFAULT_LOOK);
    }
    const { useStreetSettings } = await load(memory('{"timeOfDay":"noon","quality":"ultra"}').storage);
    expect(saved(useStreetSettings)).toEqual({ ...DEFAULT_LOOK, timeOfDay: 'noon' });
  });

  it('falls back to the defaults when storage is blocked, and still works for the visit', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const { useStreetSettings } = await load({ getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(saved(useStreetSettings)).toEqual(DEFAULT_LOOK);
    useStreetSettings.getState().change({ timeOfDay: 'noon' });
    expect(useStreetSettings.getState().timeOfDay).toBe('noon');
    useStreetSettings.getState().reset();
    expect(saved(useStreetSettings)).toEqual(DEFAULT_LOOK);
  });
});

describe('the address', () => {
  const mine = { timeOfDay: 'evening', quality: 'low', osm: true } as const;
  it('wins over what was saved, one setting at a time', () => {
    expect(effectiveLook(mine, '')).toEqual(mine);
    expect(effectiveLook(mine, '?tod=noon')).toEqual({ ...mine, timeOfDay: 'noon' });
    expect(effectiveLook(mine, '?q=high&osm=0')).toEqual({ ...mine, quality: 'high', osm: false });
    expect(lookFromUrl('?tod=dusk&q=ultra&osm=1')).toEqual({});
  });
  it('agrees with the map loader about ?osm=', () => {
    for (const s of ['', '?osm=0', '?osm=1', '?look=0']) expect(effectiveLook(DEFAULT_LOOK, s).osm).toBe(osmEnabled(s));
  });
  it('shows its value, locks that group only, and leaves storage alone', async () => {
    const before = '{"timeOfDay":"evening","quality":"low","osm":true}';
    const { kept, storage } = memory(before);
    const { StreetLookOptions, useStreetSettings } = await load(storage);
    const h = html(<StreetLookOptions search="?tod=noon" />);
    expect(chosen(h)).toEqual(['noon', 'low', 'on']);
    expect(h).toContain('Set by the address (?tod=) for this visit.');
    expect(h.match(/<fieldset[^>]*disabled=""/g)).toHaveLength(1);
    expect(kept.get(KEY)).toBe(before);
    // Changing something else saves the rider's own time of day, not the address's.
    useStreetSettings.getState().change({ quality: 'high' });
    expect(JSON.parse(kept.get(KEY)!)).toEqual({ timeOfDay: 'evening', quality: 'high', osm: true });
  });
  it('says so when it asks for the old look, which has no time of day or quality', async () => {
    const { StreetLookOptions } = await load(memory().storage);
    const h = html(<StreetLookOptions search="?look=0" />);
    expect(h.match(/Not used: the address asks for the old look/g)).toHaveLength(2);
    expect(h.match(/<fieldset[^>]*disabled=""/g)).toHaveLength(2);
  });
});

describe('the controls', () => {
  it('are named radio groups with named options', async () => {
    const { StreetLookOptions } = await load(memory().storage);
    const h = html(<StreetLookOptions search="" />);
    const groups = [...h.matchAll(/<fieldset[^>]*role="radiogroup"[^>]*aria-labelledby="([^"]+)"[^>]*>(.*?)<\/fieldset>/g)];
    const names = groups.map(([, id, inside]) => new RegExp(`id="${id}"[^>]*>([^<]+)<`).exec(inside!)?.[1]);
    expect(names).toEqual(['Time of day', 'Quality', 'Real map details (OpenStreetMap)']);
    const options = groups.map(([, , inside]) => [...inside!.matchAll(/<label[^>]*><input type="radio"[^>]*><span>([^<]+)<\/span><\/label>/g)].map((m) => m[1]));
    expect(options).toEqual([['Morning', 'Noon', 'Late afternoon'], ['Auto', 'High', 'Medium', 'Low', 'Shadows off'], ['On', 'Off']]);
    // One choice per group, and a group's buttons share a name no other group has.
    expect(chosen(h)).toEqual(['morning', 'auto', 'on']);
    expect(new Set([...h.matchAll(/type="radio" name="([^"]+)"/g)].map((m) => m[1])).size).toBe(3);
  });

  it('say what Auto has chosen, only while Auto is on', async () => {
    const { StreetLookOptions, autoLabel, useStreetSettings } = await load(memory().storage);
    expect(autoLabel('high')).toBe('Auto (now High)');
    expect(autoLabel('off')).toBe('Auto (now Shadows off)');
    expect(autoLabel(null)).toBe('Auto');
    Object.assign(useStreetSettings.getInitialState(), { autoNow: 'medium' });
    expect(html(<StreetLookOptions search="" />)).toContain('Auto (now Medium)');
    Object.assign(useStreetSettings.getInitialState(), { quality: 'high' });
    expect(html(<StreetLookOptions search="" />)).not.toContain('(now');
  });

  it('are the same in Diagnostics and in the popover', async () => {
    const { storage } = memory();
    const first = await load(storage);
    first.useStreetSettings.getState().change({ timeOfDay: 'evening', quality: 'medium', osm: false });
    const { StreetSettingsButton, useOverlay } = await load(storage);
    Object.assign(useOverlay.getInitialState(), { lookOpen: true });
    const { Diagnostics } = await import('./Diagnostics');
    const inRide = html(<StreetSettingsButton />), below = html(<Diagnostics />);
    expect(chosen(inRide)).toEqual(['evening', 'medium', 'off']);
    expect(chosen(below)).toEqual(chosen(inRide));
  });
});

describe('the button in the ride view', () => {
  const actions = async (open = false) => {
    const { useOverlay } = await load(memory().storage);
    Object.assign(useOverlay.getInitialState(), { lookOpen: open });
    return (await import('./RideView')).RideActions;
  };
  it('is there in the street view only, left of the overlay switch, and goes with the overlay', async () => {
    const RideActions = await actions();
    const h = html(<RideActions view="street" hidden={false} />);
    expect(h).toMatch(/aria-label="Street view settings"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
    expect(h.indexOf('Street view settings')).toBeLessThan(h.indexOf('Hide overlay'));
    expect(h).not.toContain('role="dialog"');
    for (const view of ['2d', '3d', 'video', null] as const) expect(html(<RideActions view={view} hidden={false} />)).not.toContain('Street view settings');
    expect(html(<RideActions view="street" hidden />)).not.toContain('Street view settings');
  });
  it('opens a named dialog that the button points to', async () => {
    const RideActions = await actions(true);
    const h = html(<RideActions view="street" hidden={false} />);
    const id = /aria-expanded="true" aria-controls="([^"]+)"/.exec(h)?.[1];
    expect(id).toBeTruthy();
    expect(h).toContain(`id="${id}" class="rv-panel rv-look__panel" role="dialog" aria-label="Street view settings"`);
  });
});

describe('Esc', () => {
  const key = (k: string) => ({ key: k, ctrlKey: false, metaKey: false, altKey: false });
  const open = async () => {
    const { useOverlay } = await load(memory().storage);
    const { onRideKey } = await import('./RideView');
    const { useRide } = await import('@/store/ride');
    useRide.getState().setViewOpen(true);
    useOverlay.getState().setLookOpen(true);
    return { useOverlay, useRide, onRideKey };
  };
  it('closes the popover first, and the ride view only the next time', async () => {
    const { useOverlay, useRide, onRideKey } = await open();
    onRideKey(key('Escape'));
    expect(useOverlay.getState().lookOpen).toBe(false);
    expect(useRide.getState().viewOpen).toBe(true);
    onRideKey(key('Escape'));
    expect(useRide.getState().viewOpen).toBe(false);
  });
  it('leaves other keys to the ride, and hiding the overlay closes the popover', async () => {
    const { useOverlay, onRideKey } = await open();
    for (const k of ['ArrowLeft', 'ArrowUp', ' ', 'Enter', 'a']) onRideKey(key(k));
    expect(useOverlay.getState()).toMatchObject({ lookOpen: true, hidden: false });
    onRideKey(key('o'));
    expect(useOverlay.getState()).toMatchObject({ lookOpen: false, hidden: true });
  });
  it('does the same when the browser takes the key to leave full screen', async () => {
    const page = Object.assign(new EventTarget(), {
      fullscreenElement: null as object | null,
      documentElement: { requestFullscreen: async () => void (page.fullscreenElement = {}) },
      exitFullscreen: async () => void (page.fullscreenElement = null),
    });
    const leave = () => {
      page.fullscreenElement = null;
      page.dispatchEvent(new Event('fullscreenchange'));
    };
    vi.stubGlobal('document', page);
    const { useOverlay } = await load(memory().storage);
    const { openRideView } = await import('@/ride/rideView');
    const { useRide } = await import('@/store/ride');
    openRideView();
    await Promise.resolve();
    useOverlay.getState().setLookOpen(true);
    leave();
    expect(useOverlay.getState().lookOpen).toBe(false);
    expect(useRide.getState().viewOpen).toBe(true);
    // Full screen again with the popover shut: as before.
    openRideView();
    await Promise.resolve();
    leave();
    expect(useRide.getState().viewOpen).toBe(false);
  });
});

describe('quick clicking', () => {
  it('costs one change at once and one at the end', () => {
    const t = new Throttled('a', 350);
    const done: string[] = [];
    for (let now = 1000; now < 2000; now += 16) {
      if (now < 1300) t.ask(`click ${now}`);
      const v = t.take(now);
      if (v) done.push(v);
    }
    expect(done).toEqual(['click 1000', 'click 1288']);
    expect(t.take(5000)).toBeUndefined();
  });
  it('does nothing for a change that was taken back', () => {
    const t = new Throttled(true, 100);
    t.ask(false);
    t.ask(true);
    expect(t.take(1000)).toBeUndefined();
    t.ask(false);
    expect(t.take(1000)).toBe(false);
  });
  it('lets the automatic quality start measuring afresh after a spell of choosing by hand', () => {
    const g = new QualityGovernor('high');
    for (let i = 0; i < 200; i++) g.frame(45);
    g.restart();
    for (let i = 0; i < 1000; i++) expect(g.frame(16)).toBe(false);
    expect(g.tier).toBe('high');
  });
});
