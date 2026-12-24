import type { LookKind } from './region';

/**
 * How a building is made from its OpenStreetMap tags: kind, height, roof, colour and
 * material. Pure functions of the tags, the region's look and the building's id, so the
 * same building looks the same every time, on every machine. Never Math.random.
 */

/** A well-mixed 32-bit number from an OSM id (which can exceed 32 bits, or be negative) and a salt. */
export function hash32(n: number, salt = 0): number {
  let h =
    (Math.imul(Math.floor(n % 4294967296) | 0, 0x9e3779b1) ^
      Math.imul(Math.floor(n / 4294967296) | 0, 0x85ebca6b) ^
      Math.imul(salt | 0, 0xc2b2ae35)) |
    0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

/** 0 up to (not including) 1, from an id and a salt. */
export const unit = (n: number, salt = 0): number => hash32(n, salt) / 4294967296;

// ---- tag values ----

/** A length in metres from "12", "12.5 m", "40 ft" or "40'"; NaN when it isn't one. */
export function parseLength(v: string | undefined): number {
  if (!v) return Number.NaN;
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(m|meter|meters|metre|metres|ft|feet|')?\s*(?:(\d+)\s*(?:"|in))?\s*$/i.exec(v.split(';')[0]!);
  if (!m) return Number.NaN;
  let n = Number(m[1]!.replace(',', '.'));
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'ft' || unit === 'feet' || unit === "'") n = (n + (m[3] ? Number(m[3]) / 12 : 0)) * 0.3048;
  return Number.isFinite(n) ? n : Number.NaN;
}

/** A plain number from "3" or "3.5"; NaN otherwise. */
export function parseNumber(v: string | undefined): number {
  if (!v) return Number.NaN;
  const n = Number(v.split(';')[0]!.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : Number.NaN;
}

const COLOUR_NAMES: Record<string, number> = {
  white: 0xffffff, black: 0x303030, grey: 0x9a9a9a, gray: 0x9a9a9a, silver: 0xc0c0c0, red: 0xb03a2e, maroon: 0x7b2d2d,
  orange: 0xe08a3c, yellow: 0xe8cf5a, gold: 0xd4af37, green: 0x5f9d5f, lime: 0x9acd32, olive: 0x808040, teal: 0x2f8f8f,
  cyan: 0x58c6d0, aqua: 0x58c6d0, blue: 0x3f6fb5, navy: 0x2c3e66, purple: 0x7b4f9d, pink: 0xe8a0b4, brown: 0x8b5a3c,
  beige: 0xe0d2b4, tan: 0xd2b48c, cream: 0xf3ead0, ivory: 0xf5f0dc, khaki: 0xc3b091, salmon: 0xe9967a, turquoise: 0x40c4b4,
  lightblue: 0xa9cce3, lightgreen: 0xa8d5a2, lightyellow: 0xf5eeb0, darkred: 0x7a2a22, darkgreen: 0x2f5f3f, darkgrey: 0x606060,
  darkgray: 0x606060, lightgrey: 0xcfcfcf, lightgray: 0xcfcfcf, terracotta: 0xb5523b, sand: 0xe1d3a2, stone: 0xb7b2a6,
};

/** 0xRRGGBB from "#rrggbb", "#rgb" or a common colour name; -1 when it isn't one. */
export function parseColour(v: string | undefined): number {
  if (!v) return -1;
  const s = v.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (/^#[0-9a-f]{6}$/.test(s)) return parseInt(s.slice(1), 16);
  if (/^#[0-9a-f]{3}$/.test(s)) {
    const [r, g, b] = [s[1]!, s[2]!, s[3]!];
    return parseInt(r + r + g + g + b + b, 16);
  }
  return COLOUR_NAMES[s] ?? -1;
}

// ---- building kinds ----

export const KIND = {
  yes: 0, house: 1, detached: 2, semidetached: 3, terrace: 4, residential: 5, apartments: 6, dormitory: 7,
  commercial: 8, retail: 9, office: 10, industrial: 11, warehouse: 12, church: 13, cathedral: 14, school: 15,
  university: 16, hospital: 17, hotel: 18, garage: 19, shed: 20, roof: 21, civic: 22, farm: 23, barn: 24, religious: 25,
} as const;

const KIND_BY_TAG: Record<string, number> = {
  yes: KIND.yes, house: KIND.house, detached: KIND.detached, semidetached_house: KIND.semidetached, terrace: KIND.terrace,
  residential: KIND.residential, apartments: KIND.apartments, dormitory: KIND.dormitory, bungalow: KIND.house,
  static_caravan: KIND.shed, commercial: KIND.commercial, retail: KIND.retail, supermarket: KIND.retail, kiosk: KIND.shed,
  office: KIND.office, industrial: KIND.industrial, manufacture: KIND.industrial, warehouse: KIND.warehouse,
  church: KIND.church, chapel: KIND.church, cathedral: KIND.cathedral, mosque: KIND.religious, temple: KIND.religious,
  synagogue: KIND.religious, shrine: KIND.religious, religious: KIND.religious, school: KIND.school, kindergarten: KIND.school,
  college: KIND.university, university: KIND.university, hospital: KIND.hospital, hotel: KIND.hotel, garage: KIND.garage,
  garages: KIND.garage, carport: KIND.roof, parking: KIND.garage, shed: KIND.shed, hut: KIND.shed, cabin: KIND.shed,
  roof: KIND.roof, civic: KIND.civic, public: KIND.civic, government: KIND.civic, train_station: KIND.civic,
  transportation: KIND.civic, farm: KIND.farm, farm_auxiliary: KIND.barn, barn: KIND.barn, stable: KIND.barn,
  greenhouse: KIND.shed, service: KIND.shed, hangar: KIND.warehouse,
};

export const kindCode = (v: string | undefined): number => (v ? KIND_BY_TAG[v.toLowerCase()] ?? KIND.yes : KIND.yes);

export const FLOOR_M = 3;

/** Levels [fewest, most] when nothing is tagged, in a sparse area and in a dense one. */
const DEFAULT_LEVELS: Record<number, { sparse: [number, number]; dense: [number, number] }> = {
  [KIND.yes]: { sparse: [1, 2], dense: [2, 3] },
  [KIND.house]: { sparse: [1, 2], dense: [2, 3] },
  [KIND.detached]: { sparse: [1, 2], dense: [2, 3] },
  [KIND.semidetached]: { sparse: [2, 2], dense: [2, 3] },
  [KIND.terrace]: { sparse: [2, 3], dense: [2, 3] },
  [KIND.residential]: { sparse: [2, 3], dense: [3, 4] },
  [KIND.apartments]: { sparse: [4, 6], dense: [5, 8] },
  [KIND.dormitory]: { sparse: [3, 4], dense: [3, 5] },
  [KIND.commercial]: { sparse: [2, 3], dense: [3, 4] },
  [KIND.retail]: { sparse: [1, 2], dense: [2, 4] },
  [KIND.office]: { sparse: [3, 4], dense: [3, 4] },
  [KIND.industrial]: { sparse: [1, 1], dense: [1, 2] },
  [KIND.warehouse]: { sparse: [1, 1], dense: [1, 1] },
  [KIND.school]: { sparse: [2, 3], dense: [2, 3] },
  [KIND.university]: { sparse: [3, 4], dense: [3, 5] },
  [KIND.hospital]: { sparse: [3, 5], dense: [4, 6] },
  [KIND.hotel]: { sparse: [3, 5], dense: [4, 7] },
  [KIND.civic]: { sparse: [2, 3], dense: [2, 4] },
  [KIND.farm]: { sparse: [1, 2], dense: [1, 2] },
};

/** Kinds that have a height of their own rather than a number of floors. */
const FIXED_HEIGHT: Record<number, number> = {
  [KIND.church]: 12,
  [KIND.cathedral]: 28,
  [KIND.religious]: 11,
  [KIND.garage]: 3,
  [KIND.shed]: 2.8,
  [KIND.roof]: 3.5,
  [KIND.barn]: 7,
  [KIND.warehouse]: 8,
  [KIND.industrial]: 8,
};

export const HOUSE_KINDS: readonly number[] = [KIND.house, KIND.detached, KIND.semidetached, KIND.terrace];

// ---- roofs ----

export const ROOF = { unknown: 0, flat: 1, gabled: 2, hipped: 3, other: 4 } as const;

export function roofCode(v: string | undefined): number {
  switch (v?.toLowerCase()) {
    case undefined:
    case '':
      return ROOF.unknown;
    case 'flat':
      return ROOF.flat;
    case 'gabled':
    case 'gambrel':
    case 'saltbox':
      return ROOF.gabled;
    case 'hipped':
    case 'half-hipped':
    case 'pyramidal':
      return ROOF.hipped;
    default:
      return ROOF.other;
  }
}

export interface RoofChoice {
  shape: 'flat' | 'gabled' | 'hipped';
  /** Height of the pitched part, m (0 when flat). */
  rise: number;
}

/**
 * The roof: the tagged shape when the footprint is simple enough to draw it (a rectangle), else flat.
 * With no tag, houses outside the tropics get a pitched roof; elsewhere roofs are flat.
 * `shortSide` is the footprint's short side in m; 0 when it isn't a rectangle.
 */
export function chooseRoof(
  b: { id: number; kind: number; roofShape: number; roofLevels: number; roofHeight: number },
  look: LookKind,
  shortSide: number,
): RoofChoice {
  const flat: RoofChoice = { shape: 'flat', rise: 0 };
  if (shortSide <= 0) return flat;
  let shape: RoofChoice['shape'] = 'flat';
  if (b.roofShape === ROOF.gabled) shape = 'gabled';
  else if (b.roofShape === ROOF.hipped) shape = 'hipped';
  else if (b.roofShape === ROOF.unknown && look !== 'tropical' && HOUSE_KINDS.includes(b.kind)) {
    shape = unit(b.id, 11) < (look === 'northAmerica' ? 0.7 : 0.45) ? 'gabled' : 'hipped';
  }
  if (shape === 'flat') return flat;
  const tagged = b.roofHeight > 0 ? b.roofHeight : b.roofLevels > 0 ? b.roofLevels * FLOOR_M : 0;
  const rise = tagged > 0 ? tagged : Math.min(4.5, Math.max(1.3, shortSide * 0.3));
  return { shape, rise };
}

/**
 * The corners of a ring that is a simple rectangle (four corners, near right angles, points on a
 * straight edge ignored); null for any other shape. The ring is x, z pairs.
 */
export function rectangleCorners(ring: readonly [number, number][]): [number, number][] | null {
  const pts: [number, number][] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[(i + ring.length - 1) % ring.length]!, b = ring[i]!, c = ring[(i + 1) % ring.length]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (len > 1e-6 && Math.abs(cross) / len > 0.03) pts.push(b);
  }
  if (pts.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const a = pts[i]!, b = pts[(i + 1) % 4]!, c = pts[(i + 2) % 4]!;
    const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
    const cos = Math.abs(ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
    if (cos > 0.26) return null; // more than about 15 degrees off square
  }
  return pts;
}

/** The short side of a rectangular footprint, m; 0 when the ring isn't a rectangle. */
export function rectangleShortSide(ring: readonly [number, number][]): number {
  const pts = rectangleCorners(ring);
  if (!pts) return 0;
  const e0 = Math.hypot(pts[1]![0] - pts[0]![0], pts[1]![1] - pts[0]![1]);
  const e1 = Math.hypot(pts[2]![0] - pts[1]![0], pts[2]![1] - pts[1]![1]);
  return Math.min(e0, e1);
}

// ---- heights ----

export interface HeightInput {
  id: number;
  kind: number;
  height: number;
  minHeight: number;
  levels: number;
  minLevel: number;
  /** In a built-up area, which pushes untagged buildings up to more floors. */
  dense: boolean;
}

export interface Heights {
  /** Where the walls start above the ground, m (a part that hangs over something). */
  bottom: number;
  /** Where the walls end, above the ground, m. The pitched part of a roof goes on top. */
  wallTop: number;
  /** Floors, for the rows of windows. */
  rows: number;
}

/** Floors for a building that doesn't say, from its kind, how built-up the area is and its id. */
export function defaultLevels(kind: number, dense: boolean, id: number): number {
  const row = DEFAULT_LEVELS[kind] ?? DEFAULT_LEVELS[KIND.yes]!;
  const [lo, hi] = dense ? row.dense : row.sparse;
  return lo + Math.floor(unit(id, 3) * (hi - lo + 1));
}

export const MAX_HEIGHT_M = 250;

/**
 * Wall heights. A `height` tag includes the roof, so a pitched roof's rise comes off it; floors
 * (`building:levels`) don't, so it goes on top. With neither, a default for the kind of building.
 */
export function resolveHeights(b: HeightInput, rise: number): Heights {
  const bottom = b.minHeight > 0 ? b.minHeight : b.minLevel > 0 ? b.minLevel * FLOOR_M : 0;
  let wallTop: number;
  if (b.height > 0) wallTop = Math.max(b.height - rise, bottom + 2.4);
  else if (b.levels > 0) wallTop = b.levels * FLOOR_M;
  else if (FIXED_HEIGHT[b.kind] !== undefined) wallTop = FIXED_HEIGHT[b.kind]!;
  else wallTop = defaultLevels(b.kind, b.dense, b.id) * FLOOR_M;
  wallTop = Math.min(Math.max(wallTop, bottom + 2.4), MAX_HEIGHT_M);
  return { bottom, wallTop, rows: Math.max(1, Math.round((wallTop - bottom) / FLOOR_M)) };
}

// ---- colour and material ----

export const MATERIAL = { unknown: 0, brick: 1, concrete: 2, siding: 3, stucco: 4, glass: 5, metal: 6, stone: 7 } as const;

export function materialCode(v: string | undefined): number {
  switch (v?.toLowerCase()) {
    case 'brick':
      return MATERIAL.brick;
    case 'concrete':
    case 'reinforced_concrete':
    case 'cement_block':
      return MATERIAL.concrete;
    case 'wood':
    case 'timber_framing':
    case 'timber':
      return MATERIAL.siding;
    case 'plaster':
    case 'stucco':
    case 'render':
      return MATERIAL.stucco;
    case 'glass':
      return MATERIAL.glass;
    case 'metal':
    case 'steel':
    case 'aluminium':
    case 'tin':
      return MATERIAL.metal;
    case 'stone':
    case 'sandstone':
    case 'granite':
    case 'limestone':
      return MATERIAL.stone;
    default:
      return MATERIAL.unknown;
  }
}

const hex = (s: string): number => parseInt(s.slice(1), 16);
const palette = (...s: string[]): readonly number[] => s.map(hex);

export const PALETTES: Record<number, readonly number[]> = {
  [MATERIAL.brick]: palette('#a5523a', '#8f4a35', '#b5654a', '#7d3f2e', '#9c5a42', '#c07a56'),
  [MATERIAL.siding]: palette('#e8e2d0', '#c9d3dc', '#b7c7a6', '#d9cdb0', '#9fb4c8', '#e2d5c0', '#a9a9a0', '#f0ece2'),
  [MATERIAL.concrete]: palette('#b9b8b4', '#a3a39f', '#c9c7c0', '#8f9094', '#d2cfc6'),
  [MATERIAL.stucco]: palette('#efe4cc', '#e4cfa8', '#f0d9c4', '#d9c9b0', '#f4efe2'),
  [MATERIAL.glass]: palette('#7f9db5', '#6f8fa8', '#8fb0c4', '#5f7f98'),
  [MATERIAL.metal]: palette('#9aa3a8', '#8a9398', '#b0b6ba', '#7d8a90'),
  [MATERIAL.stone]: palette('#c8bfa8', '#b9b09a', '#d3caba', '#a99f8c'),
};
/** Painted plaster in the tropics: light and bright. */
const TROPICAL_PLASTER = palette('#f4e4c1', '#f2c9a0', '#e9967a', '#f7d774', '#9fd3c7', '#9ec9e2', '#f4b6c2', '#c8e6a0', '#f08a5d', '#e8d8f0', '#ffffff', '#f6e7d8', '#8fd0e8', '#f3a6a0');

const pickFrom = (list: readonly number[], id: number, salt: number): number => list[Math.floor(unit(id, salt) * list.length)]!;

/** Which material an untagged building is made of, by region, kind and a share from its id. */
export function defaultMaterial(kind: number, look: LookKind, wallTop: number, id: number): number {
  const r = unit(id, 5);
  const big = kind === KIND.commercial || kind === KIND.retail || kind === KIND.office || kind === KIND.hotel || kind === KIND.civic;
  if (kind === KIND.industrial || kind === KIND.warehouse || kind === KIND.garage || kind === KIND.shed) {
    return r < 0.45 ? MATERIAL.metal : MATERIAL.concrete;
  }
  if (big && wallTop > 24 && r < 0.6) return MATERIAL.glass;
  switch (look) {
    case 'tropical':
      return r < 0.7 ? MATERIAL.stucco : MATERIAL.concrete;
    case 'northAmerica':
      if (HOUSE_KINDS.includes(kind) || kind === KIND.residential || kind === KIND.yes) {
        return r < 0.55 ? MATERIAL.siding : r < 0.85 ? MATERIAL.brick : MATERIAL.stucco;
      }
      return r < 0.45 ? MATERIAL.brick : r < 0.85 ? MATERIAL.concrete : MATERIAL.glass;
    default:
      return r < 0.4 ? MATERIAL.brick : r < 0.85 ? MATERIAL.stucco : MATERIAL.concrete;
  }
}

export interface Facade {
  wall: number;
  roof: number;
  material: number;
}

/** Colours for a building: the tagged ones when there are some, else a palette chosen from its id. */
export function facadeFor(
  b: { id: number; kind: number; material: number; colour: number; roofColour: number },
  look: LookKind,
  wallTop: number,
  roofShape: RoofChoice['shape'],
): Facade {
  const material = b.material !== MATERIAL.unknown ? b.material : defaultMaterial(b.kind, look, wallTop, b.id);
  let wall = b.colour;
  if (wall < 0) {
    // Brightly painted plaster and concrete in the tropics; the usual palette of the material elsewhere.
    wall = look === 'tropical' && material === MATERIAL.stucco ? pickFrom(TROPICAL_PLASTER, b.id, 7) : pickFrom(PALETTES[material] ?? PALETTES[MATERIAL.concrete]!, b.id, 7);
    if (look === 'tropical' && material === MATERIAL.concrete && unit(b.id, 9) < 0.35) wall = pickFrom(TROPICAL_PLASTER, b.id, 8);
  }
  let roof = b.roofColour;
  if (roof < 0) {
    if (roofShape === 'flat') {
      roof = look === 'tropical' ? pickFrom(palette('#cfcac0', '#b8b3a8', '#a8a49a', '#d9d4c7'), b.id, 13) : pickFrom(palette('#8c8b87', '#7a7976', '#9a9893', '#6f6e6b'), b.id, 13);
    } else if (look === 'tropical') roof = pickFrom(palette('#b0553a', '#a14b35', '#c06a4a'), b.id, 13);
    else if (look === 'northAmerica') roof = pickFrom(palette('#4a4a4f', '#5b4a42', '#6b3f35', '#3d4a55', '#55545a'), b.id, 13);
    else roof = pickFrom(palette('#a8512f', '#9c4a32', '#555b66', '#6b3f35'), b.id, 13);
  }
  return { wall, roof, material };
}
