import type { BuildingSet, LineSet, OsmPiece, PointSet } from './types';

/**
 * The pieces loaded so far, indexed so a chunk of street can ask for what is in its box. Two
 * pieces can hold the same feature (their boxes overlap); a query returns each by id once.
 */

export interface Box {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface BuildingRef {
  set: BuildingSet;
  i: number;
  names: string[];
}
export interface LineRef {
  set: LineSet;
  i: number;
}
export interface PointRef {
  set: PointSet;
  i: number;
}

const CELL_M = 128;
const cellKey = (cx: number, cz: number): number => (cx + 4096) * 8192 + (cz + 4096);

interface Indexed {
  piece: OsmPiece;
  buildings: Map<number, number[]>;
  roads: Map<number, number[]>;
  rails: Map<number, number[]>;
  trees: Map<number, number[]>;
  lamps: Map<number, number[]>;
  signals: Map<number, number[]>;
  crossings: Map<number, number[]>;
}

function addTo(m: Map<number, number[]>, key: number, i: number): void {
  const l = m.get(key);
  if (!l) m.set(key, [i]);
  else if (l[l.length - 1] !== i) l.push(i);
}

function indexPoints(set: PointSet): Map<number, number[]> {
  const m = new Map<number, number[]>();
  for (let i = 0; i < set.n; i++) addTo(m, cellKey(Math.floor(set.x[i]! / CELL_M), Math.floor(set.z[i]! / CELL_M)), i);
  return m;
}

function indexLines(set: LineSet): Map<number, number[]> {
  const m = new Map<number, number[]>();
  for (let i = 0; i < set.n; i++) {
    for (let k = set.ptStart[i]!; k < set.ptStart[i + 1]!; k++) addTo(m, cellKey(Math.floor(set.pts[k * 2]! / CELL_M), Math.floor(set.pts[k * 2 + 1]! / CELL_M)), i);
  }
  return m;
}

function gather(m: Map<number, number[]>, box: Box, pad: number): number[] {
  const out = new Set<number>();
  for (let cx = Math.floor((box.minX - pad) / CELL_M); cx <= Math.floor((box.maxX + pad) / CELL_M); cx++) {
    for (let cz = Math.floor((box.minZ - pad) / CELL_M); cz <= Math.floor((box.maxZ + pad) / CELL_M); cz++) {
      for (const i of m.get(cellKey(cx, cz)) ?? []) out.add(i);
    }
  }
  return [...out];
}

export class OsmWorld {
  private readonly pieces = new Map<number, Indexed>();
  private lastHit: Indexed | null = null;
  /** Counts up whenever a piece is added. */
  version = 0;

  add(piece: OsmPiece): void {
    if (this.pieces.has(piece.index)) return;
    const b = piece.buildings;
    const buildings = new Map<number, number[]>();
    for (let i = 0; i < b.n; i++) addTo(buildings, cellKey(Math.floor(b.cx[i]! / CELL_M), Math.floor(b.cz[i]! / CELL_M)), i);
    this.pieces.set(piece.index, {
      piece,
      buildings,
      roads: indexLines(piece.roads),
      rails: indexLines(piece.rails),
      trees: indexPoints(piece.trees),
      lamps: indexPoints(piece.lamps),
      signals: indexPoints(piece.signals),
      crossings: indexPoints(piece.crossings),
    });
    this.version++;
  }

  has(index: number): boolean {
    return this.pieces.has(index);
  }

  get pieceCount(): number {
    return this.pieces.size;
  }

  /** Buildings in one piece (0 for a piece not loaded). */
  pieceBuildings(index: number): number {
    return this.pieces.get(index)?.piece.buildings.n ?? 0;
  }

  /** Buildings loaded in all, for telling whether the area has any. */
  get buildingCount(): number {
    let n = 0;
    for (const p of this.pieces.values()) n += p.piece.buildings.n;
    return n;
  }

  buildingsIn(box: Box): BuildingRef[] {
    const seen = new Set<number>();
    const out: BuildingRef[] = [];
    for (const p of this.pieces.values()) {
      for (const i of gather(p.buildings, box, 60)) {
        const id = p.piece.buildings.id[i]!;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ set: p.piece.buildings, i, names: p.piece.names });
      }
    }
    return out;
  }

  private lines(pick: (p: Indexed) => [LineSet, Map<number, number[]>], box: Box): LineRef[] {
    const seen = new Set<number>();
    const out: LineRef[] = [];
    for (const p of this.pieces.values()) {
      const [set, index] = pick(p);
      for (const i of gather(index, box, 0)) {
        const key = set.id[i]! * 65536 + set.run[i]!;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ set, i });
      }
    }
    return out;
  }

  roadsIn(box: Box): LineRef[] {
    return this.lines((p) => [p.piece.roads, p.roads], box);
  }
  railsIn(box: Box): LineRef[] {
    return this.lines((p) => [p.piece.rails, p.rails], box);
  }

  private points(pick: (p: Indexed) => [PointSet, Map<number, number[]>], box: Box): PointRef[] {
    const seen = new Set<number>();
    const out: PointRef[] = [];
    for (const p of this.pieces.values()) {
      const [set, index] = pick(p);
      for (const i of gather(index, box, 0)) {
        const id = set.id[i]!;
        if (seen.has(id) || set.x[i]! < box.minX || set.x[i]! > box.maxX || set.z[i]! < box.minZ || set.z[i]! > box.maxZ) continue;
        seen.add(id);
        out.push({ set, i });
      }
    }
    return out;
  }

  treesIn(box: Box): PointRef[] {
    return this.points((p) => [p.piece.trees, p.trees], box);
  }
  lampsIn(box: Box): PointRef[] {
    return this.points((p) => [p.piece.lamps, p.lamps], box);
  }
  signalsIn(box: Box): PointRef[] {
    return this.points((p) => [p.piece.signals, p.signals], box);
  }
  crossingsIn(box: Box): PointRef[] {
    return this.points((p) => [p.piece.crossings, p.crossings], box);
  }

  /** What the ground is at a point (see LAND); 0 outside every piece. */
  landAt(x: number, z: number): number {
    const inside = (p: Indexed) => x >= p.piece.box.minX && x < p.piece.box.maxX && z >= p.piece.box.minZ && z < p.piece.box.maxZ;
    let hit = this.lastHit && inside(this.lastHit) ? this.lastHit : null;
    if (!hit) {
      for (const p of this.pieces.values()) {
        if (inside(p)) {
          hit = p;
          break;
        }
      }
      this.lastHit = hit;
    }
    if (!hit) return 0;
    const g = hit.piece.land;
    const c = Math.floor((x - g.x0) / g.cell), r = Math.floor((z - g.z0) / g.cell);
    return c >= 0 && r >= 0 && c < g.w && r < g.h ? g.data[r * g.w + c]! : 0;
  }
}
