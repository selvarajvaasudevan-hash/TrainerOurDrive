/**
 * What the street view looks like depends on where in the world the route is: which side
 * of the road traffic keeps to, what drives on it, and what buildings are made of. All are worked out from
 * a latitude and longitude, never from a place name written into the code, so every route
 * gets the same treatment wherever it is.
 *
 * The table is a set of rough boxes (south, west, north, east), not borders: near a border
 * it can be wrong. `?drive=left` or `?drive=right` in the address overrides the side.
 */

export type DriveSide = 'left' | 'right';
/** How buildings are built and finished: see rules.ts. */
export type LookKind = 'tropical' | 'northAmerica' | 'temperate';

export interface Region {
  drive: DriveSide;
  look: LookKind;
}

type Box = readonly [south: number, west: number, north: number, east: number];

/** Where traffic keeps left. Everywhere else it keeps right. */
const LEFT_HAND_TRAFFIC: readonly Box[] = [
  // Britain, Ireland and the Channel Islands.
  [49.8, -10.7, 60.9, 1.8],
  [49.1, -2.7, 49.8, -2.0],
  // Malta and Cyprus.
  [35.7, 14.1, 36.1, 14.6],
  [34.5, 32.2, 35.8, 34.7],
  // South Asia: India, Pakistan, Nepal, Bhutan, Bangladesh, Sri Lanka, the Maldives.
  [5.8, 72.0, 28.5, 92.2],
  [23.5, 60.8, 30.3, 72.0],
  [30.3, 71.0, 37.1, 75.5],
  [24.0, 92.2, 29.5, 97.4],
  [28.5, 73.5, 35.5, 80.5],
  [-1.0, 72.5, 7.5, 73.9],
  // South-East Asia: Thailand, Malaysia, Singapore, Brunei, Indonesia, Timor-Leste.
  [5.6, 97.3, 20.5, 102.3],
  [14.0, 102.3, 18.5, 105.7],
  [0.8, 99.6, 7.4, 119.4],
  [-11.1, 95.0, 6.1, 141.0],
  // East Asia and the Pacific: Japan, Hong Kong, Macau, Australia, New Zealand, PNG, Fiji.
  [31.0, 129.6, 45.6, 146.0],
  [24.0, 122.9, 28.5, 131.5],
  [22.15, 113.82, 22.5, 114.45],
  [22.1, 113.5, 22.22, 113.6],
  [-44.0, 112.9, -10.0, 154.0],
  [-47.4, 166.0, -34.0, 178.7],
  [-11.7, 140.8, -0.9, 156.0],
  [-21.0, 177.0, -12.4, 180.0],
  [-21.0, -180.0, -12.4, -178.0],
  // Southern and eastern Africa.
  [-35.0, 16.4, -22.1, 33.0],
  [-29.0, 11.7, -17.0, 25.3],
  [-26.9, 22.0, -8.2, 33.7],
  [-26.9, 30.2, -9.4, 41.0],
  [-11.8, 29.3, -1.0, 40.5],
  [-4.8, 29.5, 5.1, 42.0],
  [-20.6, 57.2, -19.9, 57.9],
  // The Caribbean and the Guianas.
  [17.7, -78.4, 18.6, -76.1],
  [20.9, -79.3, 27.3, -72.7],
  [13.0, -59.7, 13.4, -59.4],
  [10.0, -61.95, 11.4, -60.45],
  [1.1, -61.5, 8.6, -56.4],
  [1.8, -58.1, 6.1, -53.9],
  [32.2, -65.0, 32.45, -64.6],
];

/** Hot regions where buildings are plastered and flat-roofed, besides everything within the tropics. */
const HOT_REGIONS: readonly Box[] = [
  [5.8, 60.8, 37.1, 97.4], // South Asia
  [12.0, -17.5, 36.0, 62.0], // North Africa and the Middle East
];

const inBox = (lat: number, lon: number, b: Box): boolean => lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3];
const wrapLon = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180;

export function driveSideAt(lat: number, lon: number): DriveSide {
  const l = wrapLon(lon);
  return LEFT_HAND_TRAFFIC.some((b) => inBox(lat, l, b)) ? 'left' : 'right';
}

export function lookAt(lat: number, lon: number): LookKind {
  const l = wrapLon(lon);
  // The USA, Canada and Greenland.
  if (lat >= 26 && l >= -170 && l <= -52) return 'northAmerica';
  if (Math.abs(lat) <= 26) return 'tropical';
  if (HOT_REGIONS.some((b) => inBox(lat, l, b))) return 'tropical';
  return 'temperate';
}

export function regionAt(lat: number, lon: number): Region {
  return { drive: driveSideAt(lat, lon), look: lookAt(lat, lon) };
}

// ---- what drives on the roads ----

export const VEHICLE_KINDS = ['motorbike', 'scooter', 'rickshaw', 'hatchback', 'sedan', 'suv', 'van', 'pickup', 'bus', 'truck', 'bicycle'] as const;
export type VehicleKind = (typeof VEHICLE_KINDS)[number];

export interface TrafficMix {
  /** How many of each kind, as shares of all. Kinds left out don't occur. They add up to 1. */
  shares: Partial<Record<VehicleKind, number>>;
  /** How busy roads are next to the usual for their class. */
  density: number;
  /** How fast traffic goes next to the usual for the class of road. */
  pace: number;
}

/** To give another region a mix of its own: add it here, and its boxes to TRAFFIC_REGIONS. */
export const TRAFFIC = {
  /** Two-wheelers first, then auto-rickshaws and cars. */
  southAsia: {
    shares: { motorbike: 0.34, scooter: 0.2, rickshaw: 0.15, hatchback: 0.09, sedan: 0.05, suv: 0.04, bus: 0.04, truck: 0.04, bicycle: 0.05 },
    density: 1.7,
    pace: 0.85,
  },
  /** Cars of every shape: North America, Europe, and wherever nothing else is said. */
  cars: {
    shares: { hatchback: 0.16, sedan: 0.24, suv: 0.23, van: 0.1, pickup: 0.13, bus: 0.03, truck: 0.04, motorbike: 0.01, bicycle: 0.06 },
    density: 1.3,
    pace: 1,
  },
} as const satisfies Record<string, TrafficMix>;
export type TrafficKind = keyof typeof TRAFFIC;

const TRAFFIC_REGIONS: readonly (readonly [Box, TrafficKind])[] = [
  [[5.8, 60.8, 37.1, 97.4], 'southAsia'], // South Asia
  [[-1.0, 72.5, 7.5, 73.9], 'southAsia'], // the Maldives
  [[-11.1, 92.2, 23.4, 109.5], 'southAsia'], // mainland South-East Asia, Sumatra, Java
  [[-11.1, 109.5, 20.9, 127.0], 'southAsia'], // Borneo, Sulawesi, the Philippines
  [[-11.1, 127.0, 3.0, 141.0], 'southAsia'], // the Moluccas and western New Guinea
];

export function trafficKindAt(lat: number, lon: number): TrafficKind {
  const l = wrapLon(lon);
  return TRAFFIC_REGIONS.find(([b]) => inBox(lat, l, b))?.[1] ?? 'cars';
}
export const trafficAt = (lat: number, lon: number): TrafficMix => TRAFFIC[trafficKindAt(lat, lon)];

/** `?drive=left|right`, for a place the table gets wrong; null when absent. */
export function driveOverride(search: string): DriveSide | null {
  const v = new URLSearchParams(search).get('drive');
  return v === 'left' || v === 'right' ? v : null;
}

/** +1 for right-hand traffic: lateral offsets are metres to the right of the road's centre. */
export const sideSign = (drive: DriveSide): 1 | -1 => (drive === 'left' ? -1 : 1);
