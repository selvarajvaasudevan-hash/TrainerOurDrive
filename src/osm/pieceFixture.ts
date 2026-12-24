import { OSM_DATA_VERSION, type BuildingSet, type LineSet, type OsmPiece, type PointSet, emptyPoints } from './types';

/** Small hand-made pieces, for tests: no network and no parsing involved. */

const noLines = (): LineSet => ({
  n: 0,
  id: new Float64Array(0),
  run: new Uint16Array(0),
  cls: new Uint8Array(0),
  width: new Float32Array(0),
  lanes: new Uint8Array(0),
  flags: new Uint16Array(0),
  layer: new Int8Array(0),
  surface: new Uint8Array(0),
  ptStart: new Uint32Array([0]),
  pts: new Float32Array(0),
});

/** `count` square buildings, 10 m a side, in a row from (x, z), 20 m apart. */
function buildings(count: number, x: number, z: number): BuildingSet {
  const n = count;
  const nan = () => new Float32Array(n).fill(Number.NaN);
  const pts: number[] = [];
  const ringPtStart: number[] = [0];
  const ringStart = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const bx = x + i * 20;
    pts.push(bx, z, bx + 10, z, bx + 10, z + 10, bx, z + 10);
    ringPtStart.push(pts.length / 2);
    ringStart[i] = i;
  }
  ringStart[n] = n;
  return {
    n,
    id: Float64Array.from({ length: n }, (_, i) => i + 1),
    cx: Float32Array.from({ length: n }, (_, i) => x + i * 20 + 5),
    cz: new Float32Array(n).fill(z + 5),
    height: nan(),
    minHeight: nan(),
    levels: nan(),
    minLevel: nan(),
    roofLevels: nan(),
    roofHeight: nan(),
    kind: new Uint8Array(n),
    roofShape: new Uint8Array(n),
    material: new Uint8Array(n),
    colour: new Int32Array(n).fill(-1),
    roofColour: new Int32Array(n).fill(-1),
    flags: new Uint8Array(n),
    shop: new Int32Array(n).fill(-1),
    ringStart,
    ringPtStart: Uint32Array.from(ringPtStart),
    pts: Float32Array.from(pts),
  };
}

export function pieceFixture(index: number, box = { minX: -1000, minZ: -1000, maxX: 5000, maxZ: 1000 }, buildingCount = 0, treeCount = 0): OsmPiece {
  const trees: PointSet =
    treeCount === 0
      ? emptyPoints()
      : {
          n: treeCount,
          id: Float64Array.from({ length: treeCount }, (_, i) => 100 + i),
          x: Float32Array.from({ length: treeCount }, (_, i) => i * 15),
          z: new Float32Array(treeCount).fill(-12),
          a: new Float32Array(treeCount),
          b: new Float32Array(treeCount),
        };
  return {
    version: OSM_DATA_VERSION,
    index,
    box,
    buildings: buildings(buildingCount, box.minX + 100, 20),
    roads: noLines(),
    rails: noLines(),
    trees,
    lamps: emptyPoints(),
    signals: emptyPoints(),
    crossings: emptyPoints(),
    land: { x0: box.minX, z0: box.minZ, cell: 5, w: 4, h: 4, data: new Uint8Array(16) },
    names: [],
  };
}
