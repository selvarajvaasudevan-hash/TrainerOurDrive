import { type Frame, toLocal } from '@/components/streetGeo';
import { treeTag } from './species';
import type { OverpassElement, OverpassJson } from './overpass';
import { RouteIndex } from './routeIndex';
import { kindCode, materialCode, parseColour, parseLength, parseNumber, roofCode } from './rules';
import {
  BUILDING_FLAG,
  type BuildingSet,
  CORRIDOR_M,
  LAND,
  LINE_FLAG,
  type LandGrid,
  type LineSet,
  OSM_DATA_VERSION,
  type OsmPiece,
  type PointSet,
} from './types';

/**
 * Turns an Overpass answer (full geometry) into an OsmPiece: compact arrays in the street
 * view's local metre frame, keeping only what lies within CORRIDOR_M of the route. The
 * corridor is judged against the whole route, not the box that was asked for, so a feature
 * that two boxes both return comes out the same from each and can be told apart by its id.
 */

export interface ParseContext {
  frame: Frame;
  /** The whole route. */
  route: RouteIndex;
  index: number;
  box: { minX: number; minZ: number; maxX: number; maxZ: number };
}

type XZ = [number, number];
const GRID_CELL_M = 5;

// ---- geometry helpers ----

const toXZ = (frame: Frame, g: { lat: number; lon: number }[]): XZ[] => g.map((p) => toLocal(frame, p.lon, p.lat));
const isClosed = (g: { lat: number; lon: number }[]): boolean =>
  g.length >= 4 && g[0]!.lat === g[g.length - 1]!.lat && g[0]!.lon === g[g.length - 1]!.lon;

function signedArea(ring: XZ[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j]![0] * ring[i]![1] - ring[i]![0] * ring[j]![1];
  return a / 2;
}

function pointInRing(ring: readonly XZ[], px: number, pz: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!, [xj, zj] = ring[j]!;
    if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Closed rings made by joining ways end to end (the outlines of a multipolygon relation). */
export function joinRings(parts: { lat: number; lon: number }[][]): { lat: number; lon: number }[][] {
  const key = (p: { lat: number; lon: number }) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
  const pool = parts.filter((p) => p.length >= 2).map((p) => p.slice());
  const rings: { lat: number; lon: number }[][] = [];
  while (pool.length) {
    let cur = pool.pop()!;
    for (let guard = 0; guard < 100_000 && key(cur[0]!) !== key(cur[cur.length - 1]!); guard++) {
      const end = key(cur[cur.length - 1]!);
      const at = pool.findIndex((p) => key(p[0]!) === end || key(p[p.length - 1]!) === end);
      if (at < 0) break;
      let next = pool.splice(at, 1)[0]!;
      if (key(next[0]!) !== end) next = next.slice().reverse();
      cur = cur.concat(next.slice(1));
    }
    if (cur.length >= 4 && key(cur[0]!) === key(cur[cur.length - 1]!)) rings.push(cur);
  }
  return rings;
}

/** Points along a polyline at most `step` apart, keeping its corners. */
function densify(line: XZ[], step: number): XZ[] {
  const out: XZ[] = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[i]!;
    out.push(a);
    const b = line[i + 1];
    if (!b) break;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let k = 1; k * step < len; k++) out.push([a[0] + ((b[0] - a[0]) * k * step) / len, a[1] + ((b[1] - a[1]) * k * step) / len]);
  }
  return out;
}

/** The stretches of a polyline that lie within the corridor, thinned of points on straight lines. */
export function corridorRuns(line: XZ[], route: RouteIndex): XZ[][] {
  const runs: XZ[][] = [];
  let cur: XZ[] = [];
  for (const p of densify(line, 20)) {
    if (route.within(p[0], p[1], CORRIDOR_M)) cur.push(p);
    else if (cur.length) {
      runs.push(cur);
      cur = [];
    }
  }
  if (cur.length) runs.push(cur);
  return runs.filter((r) => r.length >= 2).map(thin);
}

function thin(run: XZ[]): XZ[] {
  const out: XZ[] = [run[0]!];
  for (let i = 1; i < run.length - 1; i++) {
    const a = out[out.length - 1]!, b = run[i]!, c = run[i + 1]!;
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    const off = Math.abs((c[0] - a[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (c[1] - a[1])) / len;
    if (off > 0.3 || Math.hypot(b[0] - a[0], b[1] - a[1]) > 80) out.push(b);
  }
  out.push(run[run.length - 1]!);
  return out;
}

// ---- tags ----

const HIGHWAY_CLASS: Record<string, number> = {
  motorway: 1, motorway_link: 1, trunk: 2, trunk_link: 2, primary: 3, primary_link: 3, secondary: 4, secondary_link: 4,
  tertiary: 5, tertiary_link: 5, unclassified: 6, road: 6, residential: 7, living_street: 8, service: 9, pedestrian: 10,
  track: 11, footway: 12, steps: 12, cycleway: 13, path: 14, bridleway: 14,
};

const SHOP_AMENITIES = new Set([
  'restaurant', 'cafe', 'fast_food', 'bar', 'pub', 'bank', 'pharmacy', 'marketplace', 'food_court', 'ice_cream', 'cinema',
  'theatre', 'nightclub', 'biergarten', 'bureau_de_change', 'clinic', 'dentist', 'doctors', 'veterinary', 'fuel', 'car_wash',
]);

const surfaceCode = (v: string | undefined): number => {
  switch (v) {
    case undefined:
      return 0;
    case 'asphalt':
    case 'paved':
    case 'concrete':
    case 'concrete:plates':
    case 'concrete:lanes':
      return 1;
    case 'paving_stones':
    case 'sett':
    case 'cobblestone':
    case 'unhewn_cobblestone':
    case 'bricks':
      return 3;
    default:
      return 2;
  }
};

const yes = (v: string | undefined): boolean => v !== undefined && v !== 'no' && v !== 'none';

function lineFlags(t: Record<string, string>): number {
  let f = 0;
  const oneway = t.oneway;
  if (oneway === 'yes' || oneway === 'true' || oneway === '1' || t.junction === 'roundabout') f |= LINE_FLAG.oneway;
  if (oneway === '-1' || oneway === 'reverse') f |= LINE_FLAG.oneway | LINE_FLAG.reverseOneway;
  if (yes(t.bridge)) f |= LINE_FLAG.bridge;
  if (yes(t.tunnel)) f |= LINE_FLAG.tunnel;
  if (t.lit === 'yes') f |= LINE_FLAG.lit;
  const both = t.sidewalk ?? t['sidewalk:both'];
  const left = t['sidewalk:left'] ?? (both === 'left' ? 'yes' : both);
  const right = t['sidewalk:right'] ?? (both === 'right' ? 'yes' : both);
  const has = (v: string | undefined) => v === 'yes' || v === 'both' || v === 'left' || v === 'right';
  if (both === 'both' || both === 'yes') f |= LINE_FLAG.sidewalkLeft | LINE_FLAG.sidewalkRight;
  else {
    if (has(left) && both !== 'right') f |= LINE_FLAG.sidewalkLeft;
    if (has(right) && both !== 'left') f |= LINE_FLAG.sidewalkRight;
  }
  if (both === 'no' || both === 'none' || both === 'separate') f |= LINE_FLAG.noSidewalk;
  if (!(f & (LINE_FLAG.sidewalkLeft | LINE_FLAG.sidewalkRight)) && (t['sidewalk:left'] === 'no' || t['sidewalk:right'] === 'no')) f |= LINE_FLAG.noSidewalk;
  return f;
}

// ---- builders ----

const f32 = (a: number[]) => Float32Array.from(a);

class Names {
  readonly list: string[] = [];
  private readonly at = new Map<string, number>();
  add(name: string): number {
    let i = this.at.get(name);
    if (i === undefined) {
      i = this.list.length;
      this.list.push(name);
      this.at.set(name, i);
    }
    return i;
  }
}

interface BuildingDraft {
  id: number;
  rings: XZ[][];
  cx: number;
  cz: number;
  area: number;
  tags: Record<string, string>;
  part: boolean;
  shop: number;
  hasShop: boolean;
}

/** Everything about one box of OpenStreetMap, ready for the street view. */
export function processPiece(json: OverpassJson, ctx: ParseContext): OsmPiece {
  const { frame, route } = ctx;
  const names = new Names();
  const drafts: BuildingDraft[] = [];
  const areas: { cls: number; rings: XZ[][] }[] = [];
  const waterLines: { pts: XZ[]; width: number }[] = [];

  const road = new LineBuilder(), rail = new LineBuilder();
  const trees = new PointBuilder(), lamps = new PointBuilder(), signals = new PointBuilder();
  const crossingNodes: { id: number; x: number; z: number }[] = [];
  const shopNodes: { x: number; z: number; name: string }[] = [];

  const near = (x: number, z: number) => route.within(x, z, CORRIDOR_M);

  const addBuilding = (id: number, outer: XZ[], inners: XZ[][], tags: Record<string, string>) => {
    if (outer.length < 3) return;
    // Anywhere along the outline within the corridor, not just the middle: a long building can run alongside it.
    if (!outer.some((p) => near(p[0], p[1])) && !near(outer.reduce((s, p) => s + p[0], 0) / outer.length, outer.reduce((s, p) => s + p[1], 0) / outer.length)) return;
    if (outer.length > 400) return;
    let cx = 0, cz = 0;
    for (const p of outer) (cx += p[0]), (cz += p[1]);
    const shopTag = yes(tags.shop) || (tags.amenity !== undefined && SHOP_AMENITIES.has(tags.amenity));
    drafts.push({
      id,
      rings: [outer, ...inners],
      cx: cx / outer.length,
      cz: cz / outer.length,
      area: Math.abs(signedArea(outer)),
      tags,
      part: tags['building:part'] !== undefined,
      shop: shopTag && tags.name ? names.add(tags.name.slice(0, 40)) : -1,
      hasShop: shopTag,
    });
  };

  for (const el of json.elements) {
    const t = el.tags ?? {};
    if (el.type === 'node') {
      if (el.lat === undefined || el.lon === undefined) continue;
      const [x, z] = toLocal(frame, el.lon, el.lat);
      if (!near(x, z)) continue;
      if (t.natural === 'tree') trees.add(el.id, x, z, treeTag(t), 0);
      else if (t.highway === 'street_lamp') lamps.add(el.id, x, z, 0, 0);
      else if (t.highway === 'traffic_signals') signals.add(el.id, x, z, 0, 0);
      else if (t.highway === 'crossing') crossingNodes.push({ id: el.id, x, z });
      if (t.name && (yes(t.shop) || (t.amenity !== undefined && SHOP_AMENITIES.has(t.amenity)))) shopNodes.push({ x, z, name: t.name.slice(0, 40) });
      continue;
    }
    if (el.type === 'way' && el.geometry?.length) {
      const line = toXZ(frame, el.geometry);
      if (t.building !== undefined || t['building:part'] !== undefined) {
        if (isClosed(el.geometry) && t.building !== 'no') addBuilding(el.id, dropClosing(line), [], t);
        continue;
      }
      if (t.highway !== undefined) {
        const cls = HIGHWAY_CLASS[t.highway];
        if (cls === undefined || t.area === 'yes') continue;
        const runs = corridorRuns(line, route);
        const width = parseLength(t.width), lanes = parseNumber(t.lanes), flags = lineFlags(t);
        runs.forEach((run, k) => road.add(el.id, k, cls, width, Number.isFinite(lanes) ? Math.min(12, Math.max(0, Math.round(lanes))) : 0, flags, Math.round(parseNumber(t.layer)) || 0, surfaceCode(t.surface), run));
        continue;
      }
      if (t.railway !== undefined) {
        if (yes(t.tunnel) || t.railway === 'subway') continue;
        corridorRuns(line, route).forEach((run, k) => rail.add(el.id, k, t.railway === 'tram' ? 2 : 1, Number.NaN, 0, 0, 0, 0, run));
        continue;
      }
      if (t.natural === 'tree_row') {
        const dense = densify(line, 1), tag = treeTag(t);
        let acc = 0, k = 0;
        for (let i = 0; i < dense.length; i++) {
          if (i > 0) acc += Math.hypot(dense[i]![0] - dense[i - 1]![0], dense[i]![1] - dense[i - 1]![1]);
          if (acc >= k * 7 && near(dense[i]![0], dense[i]![1])) {
            trees.add(el.id * 1000 + Math.min(k, 999), dense[i]![0], dense[i]![1], tag, 0);
          }
          if (acc >= k * 7) k++;
        }
        continue;
      }
      if (t.waterway !== undefined) {
        const w = parseLength(t.width);
        waterLines.push({ pts: line, width: Number.isFinite(w) ? w : t.waterway === 'river' ? 14 : t.waterway === 'canal' ? 8 : 3 });
        continue;
      }
      const cls = landClass(t);
      if (cls && isClosed(el.geometry)) areas.push({ cls, rings: [dropClosing(line)] });
      continue;
    }
    if (el.type === 'relation' && el.members) {
      const isBuilding = t.building !== undefined || t['building:part'] !== undefined;
      const cls = isBuilding ? 0 : landClass(t);
      if (!isBuilding && !cls) continue;
      const outers = joinRings(el.members.filter((m) => m.role === 'outer' && m.geometry?.length).map((m) => m.geometry!));
      const inners = joinRings(el.members.filter((m) => m.role === 'inner' && m.geometry?.length).map((m) => m.geometry!));
      const outerXZ = outers.map((r) => dropClosing(toXZ(frame, r)));
      const innerXZ = inners.map((r) => dropClosing(toXZ(frame, r)));
      outerXZ.forEach((outer, oi) => {
        const holes = innerXZ.filter((h) => pointInRing(outer, h[0]![0], h[0]![1]));
        if (isBuilding) addBuilding(-(el.id * 16 + Math.min(oi, 15)), outer, holes, t);
        else areas.push({ cls, rings: [outer, ...holes] });
      });
    }
  }

  const buildings = buildingSet(finishBuildings(drafts, shopNodes, names), names);
  const roads = road.build();
  const rails = rail.build();
  const crossings = findCrossings(crossingNodes, roads);

  return {
    version: OSM_DATA_VERSION,
    index: ctx.index,
    box: ctx.box,
    buildings,
    roads,
    rails,
    trees: trees.build(),
    lamps: lamps.build(),
    signals: signals.build(),
    crossings,
    land: paintLand(ctx.box, areas, waterLines),
    names: names.list,
  };
}

const dropClosing = (ring: XZ[]): XZ[] => {
  const a = ring[0]!, b = ring[ring.length - 1]!;
  return ring.length > 3 && a[0] === b[0] && a[1] === b[1] ? ring.slice(0, -1) : ring;
};

// ---- buildings ----

const DENSE_CELL_M = 60;
/** Share of the ground built over, in the 3 x 3 squares around a building, above which it counts as dense. */
const DENSE_COVER = 0.22;
const DENSE_COUNT = 20;

function finishBuildings(drafts: BuildingDraft[], shopNodes: { x: number; z: number; name: string }[], names: Names): { draft: BuildingDraft; dense: boolean }[] {
  const cellKey = (x: number, z: number, size: number) => `${Math.floor(x / size)},${Math.floor(z / size)}`;

  // A building that has `building:part`s inside it is drawn as its parts.
  const partAt = new Map<string, BuildingDraft[]>();
  for (const d of drafts) if (d.part) push(partAt, cellKey(d.cx, d.cz, 64), d);
  const kept = drafts.filter((d) => {
    if (d.part) return true;
    const ring = d.rings[0]!;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of ring) (minX = Math.min(minX, p[0])), (maxX = Math.max(maxX, p[0])), (minZ = Math.min(minZ, p[1])), (maxZ = Math.max(maxZ, p[1]));
    for (let gx = Math.floor(minX / 64); gx <= Math.floor(maxX / 64); gx++) {
      for (let gz = Math.floor(minZ / 64); gz <= Math.floor(maxZ / 64); gz++) {
        for (const part of partAt.get(`${gx},${gz}`) ?? []) if (pointInRing(ring, part.cx, part.cz)) return false;
      }
    }
    return true;
  });

  // Shops mapped as points belong to the building they stand in.
  const byCell = new Map<string, BuildingDraft[]>();
  for (const d of kept) if (!d.part) push(byCell, cellKey(d.cx, d.cz, 64), d);
  for (const s of shopNodes) {
    const cx = Math.floor(s.x / 64), cz = Math.floor(s.z / 64);
    let hit: BuildingDraft | null = null;
    for (let gx = cx - 1; gx <= cx + 1 && !hit; gx++) {
      for (let gz = cz - 1; gz <= cz + 1 && !hit; gz++) {
        hit = (byCell.get(`${gx},${gz}`) ?? []).find((d) => pointInRing(d.rings[0]!, s.x, s.z)) ?? null;
      }
    }
    if (hit) {
      hit.hasShop = true;
      if (hit.shop < 0) hit.shop = names.add(s.name);
    }
  }

  // How built-up the surroundings are.
  const cover = new Map<string, { area: number; count: number }>();
  for (const d of kept) {
    const k = cellKey(d.cx, d.cz, DENSE_CELL_M);
    const c = cover.get(k) ?? { area: 0, count: 0 };
    c.area += d.part ? 0 : d.area;
    c.count += d.part ? 0 : 1;
    cover.set(k, c);
  }
  return kept.map((d) => {
    const cx = Math.floor(d.cx / DENSE_CELL_M), cz = Math.floor(d.cz / DENSE_CELL_M);
    let area = 0, count = 0;
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        const c = cover.get(`${gx},${gz}`);
        if (c) (area += c.area), (count += c.count);
      }
    }
    return { draft: d, dense: count >= DENSE_COUNT && area / (9 * DENSE_CELL_M * DENSE_CELL_M) >= DENSE_COVER };
  });
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

function buildingSet(list: { draft: BuildingDraft; dense: boolean }[], _names: Names): BuildingSet {
  const n = list.length;
  const s: BuildingSet = {
    n,
    id: new Float64Array(n),
    cx: new Float32Array(n),
    cz: new Float32Array(n),
    height: new Float32Array(n),
    minHeight: new Float32Array(n),
    levels: new Float32Array(n),
    minLevel: new Float32Array(n),
    roofLevels: new Float32Array(n),
    roofHeight: new Float32Array(n),
    kind: new Uint8Array(n),
    roofShape: new Uint8Array(n),
    material: new Uint8Array(n),
    colour: new Int32Array(n),
    roofColour: new Int32Array(n),
    flags: new Uint8Array(n),
    shop: new Int32Array(n),
    ringStart: new Uint32Array(n + 1),
    ringPtStart: new Uint32Array(0),
    pts: new Float32Array(0),
  };
  const ringPtStart: number[] = [0];
  const pts: number[] = [];
  let rings = 0;
  list.forEach(({ draft: d, dense }, i) => {
    const t = d.tags;
    s.id[i] = d.id;
    s.cx[i] = d.cx;
    s.cz[i] = d.cz;
    s.height[i] = parseLength(t.height ?? t['building:height']);
    s.minHeight[i] = parseLength(t.min_height ?? t['building:min_height']);
    s.levels[i] = parseNumber(t['building:levels']);
    s.minLevel[i] = parseNumber(t['building:min_level']);
    s.roofLevels[i] = parseNumber(t['roof:levels']);
    s.roofHeight[i] = parseLength(t['roof:height']);
    s.kind[i] = kindCode(t.building ?? (d.part ? 'yes' : undefined));
    s.roofShape[i] = roofCode(t['roof:shape']);
    s.material[i] = materialCode(t['building:material'] ?? t['building:facade:material']);
    s.colour[i] = parseColour(t['building:colour'] ?? t['building:facade:colour']);
    s.roofColour[i] = parseColour(t['roof:colour'] ?? t['building:roof:colour']);
    s.flags[i] = (d.part ? BUILDING_FLAG.part : 0) | (dense ? BUILDING_FLAG.dense : 0) | (d.hasShop ? BUILDING_FLAG.shop : 0) | (parseNumber(t.layer ?? t['building:layer']) > 0 || t.man_made === 'canopy' || t.amenity === 'shelter' ? BUILDING_FLAG.overhead : 0);
    s.shop[i] = d.shop;
    s.ringStart[i] = rings;
    for (const ring of d.rings) {
      for (const p of ring) pts.push(p[0], p[1]);
      ringPtStart.push(pts.length / 2);
      rings++;
    }
  });
  s.ringStart[n] = rings;
  s.ringPtStart = Uint32Array.from(ringPtStart);
  s.pts = f32(pts);
  return s;
}

// ---- lines and points ----

class LineBuilder {
  private id: number[] = [];
  private run: number[] = [];
  private cls: number[] = [];
  private width: number[] = [];
  private lanes: number[] = [];
  private flags: number[] = [];
  private layer: number[] = [];
  private surface: number[] = [];
  private ptStart: number[] = [0];
  private pts: number[] = [];

  add(id: number, run: number, cls: number, width: number, lanes: number, flags: number, layer: number, surface: number, pts: XZ[]): void {
    this.id.push(id), this.run.push(run), this.cls.push(cls), this.width.push(width), this.lanes.push(lanes);
    this.flags.push(flags), this.layer.push(Math.max(-5, Math.min(5, layer))), this.surface.push(surface);
    for (const p of pts) this.pts.push(p[0], p[1]);
    this.ptStart.push(this.pts.length / 2);
  }

  build(): LineSet {
    return {
      n: this.id.length,
      id: Float64Array.from(this.id),
      run: Uint16Array.from(this.run),
      cls: Uint8Array.from(this.cls),
      width: f32(this.width),
      lanes: Uint8Array.from(this.lanes),
      flags: Uint16Array.from(this.flags),
      layer: Int8Array.from(this.layer),
      surface: Uint8Array.from(this.surface),
      ptStart: Uint32Array.from(this.ptStart),
      pts: f32(this.pts),
    };
  }
}

class PointBuilder {
  private id: number[] = [];
  private x: number[] = [];
  private z: number[] = [];
  private a: number[] = [];
  private b: number[] = [];
  add(id: number, x: number, z: number, a: number, b: number): void {
    this.id.push(id), this.x.push(x), this.z.push(z), this.a.push(a), this.b.push(b);
  }
  build(): PointSet {
    return { n: this.id.length, id: Float64Array.from(this.id), x: f32(this.x), z: f32(this.z), a: f32(this.a), b: f32(this.b) };
  }
}

/** Zebra crossings: a point on a road, with the road's direction there. Crossings on footpaths are left out. */
function findCrossings(nodes: { id: number; x: number; z: number }[], roads: LineSet): PointSet {
  const out = new PointBuilder();
  for (const c of nodes) {
    let best = 12 * 12, dx = 0, dz = 0;
    for (let r = 0; r < roads.n; r++) {
      if (roads.cls[r]! > 9) continue;
      for (let k = roads.ptStart[r]!; k + 1 < roads.ptStart[r + 1]!; k++) {
        const ax = roads.pts[k * 2]!, az = roads.pts[k * 2 + 1]!, bx = roads.pts[k * 2 + 2]!, bz = roads.pts[k * 2 + 3]!;
        const sx = bx - ax, sz = bz - az;
        const len2 = sx * sx + sz * sz;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((c.x - ax) * sx + (c.z - az) * sz) / len2)) : 0;
        const d2 = (ax + sx * t - c.x) ** 2 + (az + sz * t - c.z) ** 2;
        if (d2 < best) {
          best = d2;
          const len = Math.sqrt(len2) || 1;
          dx = sx / len;
          dz = sz / len;
        }
      }
    }
    if (dx !== 0 || dz !== 0) out.add(c.id, c.x, c.z, dx, dz);
  }
  return out.build();
}

// ---- land cover ----

/** Paint order: later wins. */
const LAND_ORDER = [LAND.urban, LAND.farm, LAND.grass, LAND.pitch, LAND.sand, LAND.wood, LAND.water];

export function landClass(t: Record<string, string>): number {
  if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin' || t.waterway === 'riverbank') return LAND.water;
  if (t.natural === 'wood' || t.landuse === 'forest' || t.natural === 'scrub') return LAND.wood;
  if (t.natural === 'beach' || t.natural === 'sand' || t.natural === 'bare_rock' || t.natural === 'scree' || t.landuse === 'quarry') return LAND.sand;
  if (t.leisure === 'pitch' || t.leisure === 'playground' || t.leisure === 'stadium' || t.leisure === 'track' || t.leisure === 'sports_centre') return LAND.pitch;
  if (t.landuse === 'farmland' || t.landuse === 'orchard' || t.landuse === 'vineyard' || t.landuse === 'farmyard' || t.landuse === 'allotments') return LAND.farm;
  if (t.natural === 'grassland' || t.natural === 'wetland' || t.natural === 'heath') return LAND.grass;
  if (t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'recreation_ground' || t.landuse === 'village_green' || t.landuse === 'cemetery' || t.landuse === 'greenfield') return LAND.grass;
  if (t.leisure === 'park' || t.leisure === 'garden' || t.leisure === 'common' || t.leisure === 'dog_park' || t.leisure === 'nature_reserve' || t.leisure === 'golf_course') return LAND.grass;
  if (t.landuse === 'brownfield' || t.landuse === 'construction') return LAND.sand;
  if (t.landuse === 'residential' || t.landuse === 'commercial' || t.landuse === 'retail' || t.landuse === 'industrial') return LAND.urban;
  return 0;
}

export function paintLand(
  box: { minX: number; minZ: number; maxX: number; maxZ: number },
  areas: { cls: number; rings: XZ[][] }[],
  waterLines: { pts: XZ[]; width: number }[],
): LandGrid {
  const w = Math.max(1, Math.ceil((box.maxX - box.minX) / GRID_CELL_M));
  const h = Math.max(1, Math.ceil((box.maxZ - box.minZ) / GRID_CELL_M));
  const grid: LandGrid = { x0: box.minX, z0: box.minZ, cell: GRID_CELL_M, w, h, data: new Uint8Array(w * h) };
  for (const cls of LAND_ORDER) for (const a of areas) if (a.cls === cls) fillPolygon(grid, a.rings, cls);
  for (const l of waterLines) {
    const r = Math.max(l.width / 2, GRID_CELL_M * 0.6);
    for (const p of densify(l.pts, GRID_CELL_M / 2)) stamp(grid, p[0], p[1], r, LAND.water);
  }
  return grid;
}

function fillPolygon(g: LandGrid, rings: XZ[][], cls: number): void {
  let minZ = Infinity, maxZ = -Infinity;
  for (const r of rings) for (const p of r) (minZ = Math.min(minZ, p[1])), (maxZ = Math.max(maxZ, p[1]));
  const r0 = Math.max(0, Math.floor((minZ - g.z0) / g.cell)), r1 = Math.min(g.h - 1, Math.ceil((maxZ - g.z0) / g.cell));
  const xs: number[] = [];
  for (let row = r0; row <= r1; row++) {
    const zc = g.z0 + (row + 0.5) * g.cell;
    xs.length = 0;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j]!, b = ring[i]!;
        if (a[1] > zc !== b[1] > zc) xs.push(a[0] + ((zc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k]! - g.x0) / g.cell - 0.5)), c1 = Math.min(g.w - 1, Math.floor((xs[k + 1]! - g.x0) / g.cell - 0.5));
      for (let c = c0; c <= c1; c++) g.data[row * g.w + c] = cls;
    }
  }
}

function stamp(g: LandGrid, x: number, z: number, r: number, cls: number): void {
  const c0 = Math.max(0, Math.floor((x - r - g.x0) / g.cell)), c1 = Math.min(g.w - 1, Math.floor((x + r - g.x0) / g.cell));
  const r0 = Math.max(0, Math.floor((z - r - g.z0) / g.cell)), r1 = Math.min(g.h - 1, Math.floor((z + r - g.z0) / g.cell));
  for (let row = r0; row <= r1; row++) {
    for (let c = c0; c <= c1; c++) {
      const dx = g.x0 + (c + 0.5) * g.cell - x, dz = g.z0 + (row + 0.5) * g.cell - z;
      if (dx * dx + dz * dz <= r * r + g.cell * g.cell * 0.25) g.data[row * g.w + c] = cls;
    }
  }
}

