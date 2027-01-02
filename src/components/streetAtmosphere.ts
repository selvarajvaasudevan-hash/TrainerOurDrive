import type { LookKind } from '@/osm/region';

/**
 * The numbers behind the street view's light and air: time of day, haze by region, quality
 * tiers, and the settings of the old look (`?look=0`). No three.js here, so the settings page
 * and the tests can use it on its own.
 *
 * The street view's axes: x east, y up, z south.
 */

// ---- flags ----

/** `?look=0` brings the old, flat look back, for comparison. */
export const lookEnabled = (search: string): boolean => new URLSearchParams(search).get('look') !== '0';

/** The look before the lighting work, exactly as it was. `?look=0` uses these. */
export const OLD_LOOK = {
  fogNear: 140,
  fogFar: 560,
  cameraFar: 1400,
  hemi: { sky: '#dcecff', ground: '#8b9a6b', intensity: 1.35 },
  sun: { color: '#fff1d6', intensity: 2.2, offset: [42, 72, 28] },
  shadow: { mapSize: 2048, half: 48, near: 1, far: 220, bias: -0.0006, normalBias: 0.04 },
  maxPixelRatio: 2,
} as const;

// ---- time of day ----

export type TimeOfDay = 'morning' | 'noon' | 'evening';
export const DEFAULT_TIME_OF_DAY: TimeOfDay = 'morning';
export const TIMES_OF_DAY: readonly { id: TimeOfDay; label: string }[] = [
  { id: 'morning', label: 'Morning' },
  { id: 'noon', label: 'Noon' },
  { id: 'evening', label: 'Late afternoon' },
];
export const isTimeOfDay = (v: unknown): v is TimeOfDay => v === 'morning' || v === 'noon' || v === 'evening';

/** `?tod=morning|noon|evening`; null when absent or not one of those. */
export function todOverride(search: string): TimeOfDay | null {
  const v = new URLSearchParams(search).get('tod');
  return isTimeOfDay(v) ? v : null;
}

export interface TodPreset {
  /** Height of the sun over the horizon, degrees. */
  elevation: number;
  /** Compass bearing of the sun north of the equator, degrees (90 east, 180 south). */
  azimuth: number;
  sun: string;
  sunIntensity: number;
  /** Light from the sky above and bounced off the ground below. */
  skyLight: string;
  bounce: string;
  hemiIntensity: number;
  /** Strength of the light taken from the picture of the sky. */
  envIntensity: number;
  exposure: number;
  zenith: string;
  mid: string;
  glow: string;
  /** Mixed into the region's haze: the colour of the air near the horizon at this hour. */
  hazeTint: string;
  hazeTintAmount: number;
  cloudLight: string;
  cloudShade: string;
}

export const TOD: Record<TimeOfDay, TodPreset> = {
  // Late morning: the default.
  morning: {
    elevation: 42, azimuth: 122,
    sun: '#ffe9c6', sunIntensity: 4.2, skyLight: '#e3ebf6', bounce: '#a3977c', hemiIntensity: 1.0, envIntensity: 0.75, exposure: 0.68,
    zenith: '#3f7fc4', mid: '#8dbce6', glow: '#fff0cf', hazeTint: '#fff1da', hazeTintAmount: 0.12, cloudLight: '#ffffff', cloudShade: '#b9c6d6',
  },
  noon: {
    elevation: 50, azimuth: 180,
    sun: '#fff6e6', sunIntensity: 4.4, skyLight: '#e8eef7', bounce: '#a69c84', hemiIntensity: 1.0, envIntensity: 0.8, exposure: 0.66,
    zenith: '#3577c2', mid: '#86b9e8', glow: '#fffaf0', hazeTint: '#ffffff', hazeTintAmount: 0.05, cloudLight: '#ffffff', cloudShade: '#bfcad8',
  },
  evening: {
    elevation: 35, azimuth: 250,
    sun: '#ffc98a', sunIntensity: 4.3, skyLight: '#dcdfea', bounce: '#a88a68', hemiIntensity: 1.0, envIntensity: 0.75, exposure: 0.74,
    zenith: '#4a78b4', mid: '#a9bfd8', glow: '#ffd49a', hazeTint: '#ffd9ae', hazeTintAmount: 0.38, cloudLight: '#fff0dc', cloudShade: '#b3aebd',
  },
};

/** Unit vector towards the sun. South of the equator the sun crosses the northern sky. */
export function sunDirection(tod: TimeOfDay, lat = 45): [x: number, y: number, z: number] {
  const t = TOD[tod];
  const az = ((lat < 0 ? 180 - t.azimuth : t.azimuth) * Math.PI) / 180;
  const el = (t.elevation * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

// ---- haze ----

export interface Haze {
  color: string;
  /** Where things are all but gone into the haze (FOG_AT_VISIBILITY of the way), m. */
  visibility: number;
}

/** The street is always built at least this far ahead of the rider (AHEAD_M in Route3DStreet), m. */
export const BUILT_AHEAD_M = 650;
/** How much of the haze colour covers a thing at the visibility distance. */
export const FOG_AT_VISIBILITY = 0.97;
/** ...and at the far plane, past which nothing is drawn. */
const FOG_AT_FAR = 0.999;

/** Humid and warm in the tropics, clear and cool in the north, in between elsewhere. Never clearer than the draw distance allows. */
export function hazeFor(look: LookKind, lat: number): Haze {
  if (look === 'tropical') return Math.abs(lat) <= 26 ? { color: '#dbe1de', visibility: 520 } : { color: '#e0ddd0', visibility: 560 };
  if (look === 'northAmerica' || Math.abs(lat) >= 50) return { color: '#cbdcea', visibility: 640 };
  return { color: '#d1dee6', visibility: 600 };
}

/** The density of an exponential-squared fog that covers `amount` of a thing at `distance`. */
export const fogDensity = (distance: number, amount = FOG_AT_VISIBILITY): number => Math.sqrt(-Math.log(1 - amount)) / distance;
export const fogAmount = (density: number, distance: number): number => 1 - Math.exp(-((density * distance) ** 2));
/** The far plane that goes with a fog: everything past it has the colour of the haze anyway. */
export const farPlaneFor = (density: number): number => Math.sqrt(-Math.log(1 - FOG_AT_FAR)) / density;

const channel = (hex: string, i: number): number => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
export function mixHex(a: string, b: string, t: number): string {
  return '#' + [0, 1, 2].map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t).toString(16).padStart(2, '0')).join('');
}
export const hazeColor = (haze: Haze, tod: TimeOfDay): string => mixHex(haze.color, TOD[tod].hazeTint, TOD[tod].hazeTintAmount);

// ---- quality ----

export type Quality = 'high' | 'medium' | 'low' | 'off';
export const QUALITIES: readonly Quality[] = ['high', 'medium', 'low', 'off'];

export const QUALITY_LABEL: Record<Quality, string> = { high: 'High', medium: 'Medium', low: 'Low', off: 'Shadows off' };

export interface QualityTier {
  /** Shadow map size, or 0 for no shadow map (soft blobs under things instead). */
  shadowMap: number;
  /** Width of the shadowed square around the rider, m. */
  shadowWidth: number;
  maxPixelRatio: number;
  /** How many samples keep the ground sharp at a flat angle, at most. */
  anisotropy: number;
  /** Ambient light from the picture of the sky (else a stronger plain sky light). */
  skyAmbient: boolean;
  /** Trees nearer than this are drawn in detail, m. */
  fineTrees: number;
  /** Most tufts of grass drawn at once, and how far away the last of them are, m. */
  tufts: number;
  tuftReach: number;
  /** How strongly the wind moves leaves, palms and grass: 0 for not at all. */
  wind: number;
}

export const QUALITY: Record<Quality, QualityTier> = {
  high: { shadowMap: 2048, shadowWidth: 140, maxPixelRatio: 2, skyAmbient: true, anisotropy: 16, fineTrees: 45, tufts: 1900, tuftReach: 42, wind: 1 },
  medium: { shadowMap: 1024, shadowWidth: 120, maxPixelRatio: 1.5, skyAmbient: true, anisotropy: 16, fineTrees: 32, tufts: 900, tuftReach: 30, wind: 1 },
  low: { shadowMap: 1024, shadowWidth: 120, maxPixelRatio: 1, skyAmbient: false, anisotropy: 8, fineTrees: 0, tufts: 0, tuftReach: 0, wind: 0 },
  off: { shadowMap: 0, shadowWidth: 0, maxPixelRatio: 1, skyAmbient: false, anisotropy: 8, fineTrees: 0, tufts: 0, tuftReach: 0, wind: 0 },
};

/** `?q=high|medium|low|off` fixes the tier; null when absent or not one of those. */
export function qualityOverride(search: string): Quality | null {
  const v = new URLSearchParams(search).get('q');
  return QUALITIES.includes(v as Quality) ? (v as Quality) : null;
}

export interface DeviceHints {
  /** Touch is the main way to point at things. */
  coarsePointer: boolean;
  /** The shorter side of the screen, CSS px. */
  screenMin: number;
  /** GB, where the browser says. */
  memory?: number;
  cores?: number;
}
export const isPhone = (h: DeviceHints): boolean => h.coarsePointer && h.screenMin < 600;

/** Where to start: high, but on a phone medium, or low on a small one. */
export function startingQuality(h: DeviceHints): Quality {
  if (!isPhone(h)) return 'high';
  return (h.memory ?? 4) <= 3 || (h.cores ?? 8) <= 4 ? 'low' : 'medium';
}

const SLOW_MS = 24;
const VERY_SLOW_MS = 36;
const WARMUP_FRAMES = 120;
const SUSTAINED_FRAMES = 90;

/**
 * Steps the quality down when frames keep taking too long. It never steps up by itself, so it can't
 * swing back and forth, except to undo a step that made no difference: then the browser is limiting
 * the frame rate (a phone saving battery), not the drawing.
 */
export class QualityGovernor {
  private avg = 16;
  private seen = 0;
  private slow = 0;
  private before = 0;
  private settled = false;
  constructor(public tier: Quality) {}

  /** Forget what was measured (somebody else was choosing for a while), and keep the tier. */
  restart(): void {
    this.avg = 16;
    this.seen = this.slow = this.before = 0;
  }

  /** Takes the time since the last frame; true when the tier changed. */
  frame(ms: number): boolean {
    // A hidden tab or a one-off stall says nothing about the drawing.
    if (this.settled || ms > 250) return false;
    this.avg += (ms - this.avg) * 0.05;
    if (++this.seen < WARMUP_FRAMES) return false;
    if (this.before && this.seen === WARMUP_FRAMES) {
      const helped = this.avg < this.before * 0.9;
      if (!helped && this.before < VERY_SLOW_MS) {
        this.settled = true;
        this.tier = QUALITIES[QUALITIES.indexOf(this.tier) - 1]!;
        return true;
      }
    }
    this.slow = this.avg > SLOW_MS ? this.slow + 1 : 0;
    const next = QUALITIES[QUALITIES.indexOf(this.tier) + 1];
    if (this.slow < SUSTAINED_FRAMES || !next) return false;
    this.before = this.avg;
    this.tier = next;
    this.seen = this.slow = 0;
    return true;
  }
}

// ---- what the rider chose ----

export type QualityChoice = 'auto' | Quality;

export interface LookSettings {
  timeOfDay: TimeOfDay;
  quality: QualityChoice;
  /** Real buildings, roads and trees from OpenStreetMap, where there are any. */
  osm: boolean;
}
export const DEFAULT_LOOK: LookSettings = { timeOfDay: DEFAULT_TIME_OF_DAY, quality: 'auto', osm: true };

/** What the page's address fixes for this visit: `?tod=`, `?q=` and `?osm=0`. */
export function lookFromUrl(search: string): Partial<LookSettings> {
  const tod = todOverride(search), quality = qualityOverride(search);
  return {
    ...(tod ? { timeOfDay: tod } : {}),
    ...(quality ? { quality } : {}),
    ...(new URLSearchParams(search).get('osm') === '0' ? { osm: false } : {}),
  };
}

/** The settings in force: the address wins over what was saved. */
export const effectiveLook = (saved: LookSettings, search: string): LookSettings => ({
  timeOfDay: saved.timeOfDay,
  quality: saved.quality,
  osm: saved.osm,
  ...lookFromUrl(search),
});

/**
 * Hands over the latest value asked for, at most once every `gapMs`: clicking quickly through the
 * choices then costs one change at the start and one at the end, not one each.
 */
export class Throttled<T> {
  private at = -Infinity;
  private want: T;
  constructor(private current: T, private readonly gapMs: number) {
    this.want = current;
  }
  ask(v: T): void {
    this.want = v;
  }
  /** The value to change to now, or undefined when there is nothing to do yet. */
  take(now: number): T | undefined {
    if (this.want === this.current || now - this.at < this.gapMs) return undefined;
    this.at = now;
    return (this.current = this.want);
  }
}

// ---- shadows ----

/**
 * Moves a point to the nearest whole shadow-map pixel, across the direction of the light. The
 * shadow map then slides over the world a whole pixel at a time and its edges don't crawl.
 */
export function snapToTexel(p: [number, number, number], sun: readonly [number, number, number], texel: number): [number, number, number] {
  // The axes three.js gives a light that looks along -sun with y up.
  const len = Math.hypot(sun[0], sun[2]) || 1;
  const r: [number, number, number] = [sun[2] / len, 0, -sun[0] / len];
  const u: [number, number, number] = [sun[1] * r[2], sun[2] * r[0] - sun[0] * r[2], -sun[1] * r[0]];
  const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const pr = dot(p, r), pu = dot(p, u);
  const dr = Math.round(pr / texel) * texel - pr, du = Math.round(pu / texel) * texel - pu;
  return [p[0] + r[0] * dr + u[0] * du, p[1] + r[1] * dr + u[1] * du, p[2] + r[2] * dr + u[2] * du];
}
