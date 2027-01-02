import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { pieceFixture } from '@/osm/pieceFixture';
import { SPECIES, SPECIES_COUNT, type Species, TREE_TAG } from '@/osm/species';
import { LAND, type OsmPiece } from '@/osm/types';
import { OsmWorld } from '@/osm/world';
import { QUALITY, type Quality } from './streetAtmosphere';
import type { Centerline } from './streetGeo';
import { GRASS_GREEN, GREEN_RANGE, LEAF_GREEN, leafColors } from './streetGreens';
import { type OsmChunkGeometry, buildOsmChunk } from './streetOsm';
import { MAX_SHRUBS, MAX_TUFTS } from './streetPlants';
import { SURFACE, readSurface } from './streetSurface';
import { type P, type RoadSpec, box, buildingSet, centerlineOf, densify, lineSet, outAndBack } from './streetTestKit';
import { createTreeShape, createTuftShape } from './streetTreeShapes';
import { Vegetation, turfOf } from './streetVegetation';

// ---- a made-up place: a road with a bend and a slope, side streets, a path, houses, grass and a wood ----

const ROUTE: P[] = densify([[0, 0, 5], [260, 0, 9], [420, 70, 14], [640, 70, 12]]);
const ROADS: RoadSpec[] = [
  { id: 11, cls: 5, pts: [[0, 0], [260, 0], [420, 70], [640, 70]] },
  { id: 12, cls: 7, pts: [[120, -140], [120, 140]] },
  { id: 13, cls: 9, pts: [[60, 9], [240, 12]] },
  { id: 14, cls: 12, pts: [[20, -11], [250, -9]] },
];
const HOUSES = [{ id: 21, ring: box(150, 8, 14, 10) }, { id: 22, ring: box(30, -24, 12, 9) }];

function place(land: number = LAND.grass, trees: { id: number; x: number; z: number; tag: number }[] = []): OsmWorld {
  const base = pieceFixture(0, { minX: -600, minZ: -600, maxX: 1500, maxZ: 900 });
  const f = (k: (t: (typeof trees)[number]) => number) => Float32Array.from(trees.map(k));
  const piece: OsmPiece = {
    ...base,
    roads: lineSet(ROADS),
    buildings: buildingSet(HOUSES),
    land: { x0: -600, z0: -600, cell: 5, w: 420, h: 300, data: new Uint8Array(420 * 300).fill(land) },
    trees: { n: trees.length, id: Float64Array.from(trees.map((t) => t.id)), x: f((t) => t.x), z: f((t) => t.z), a: f((t) => t.tag), b: f(() => 0) },
  };
  const w = new OsmWorld();
  w.add(piece);
  return w;
}
const build = (cl: Centerline, world: OsmWorld, k: number, look: 'tropical' | 'northAmerica' = 'tropical', plants = true): OsmChunkGeometry =>
  buildOsmChunk({ cl, d0: k * 200, d1: (k + 1) * 200, world, look, drive: 'right', seed: k, chunk: k, ...(plants ? { plants: 'all' as const } : {}) });

/** Every triangle of the ground that lies over or under (x, z): its height there, and what it is made of. */
function groundUnder(g: THREE.BufferGeometry, x: number, z: number): { y: number; kind: number; land: boolean }[] {
  const p = g.getAttribute('position'), uv = g.getAttribute('uv'), idx = g.getIndex()!, out = [];
  for (let t = 0; t < idx.count; t += 3) {
    const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    const ax = p.getX(a), az = p.getZ(a), bx = p.getX(b), bz = p.getZ(b), cx = p.getX(c), cz = p.getZ(c);
    if (Math.max(ax, bx, cx) < x || Math.min(ax, bx, cx) > x || Math.max(az, bz, cz) < z || Math.min(az, bz, cz) > z) continue;
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
    if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue;
    out.push({ y: u * p.getY(a) + v * p.getY(b) + w * p.getY(c), kind: readSurface(uv.getY(a)).kind, land: readSurface(uv.getY(a)).kind === SURFACE.land });
  }
  return out;
}

describe('tufts of grass', () => {
  const cl = centerlineOf(ROUTE), world = place();
  const chunks = [0, 1, 2].map((k) => build(cl, world, k));
  const every = (g: OsmChunkGeometry) => Array.from({ length: g.plants!.tufts!.count }, (_, i) => Array.from(g.plants!.tufts!.place.subarray(i * 4, i * 4 + 4)) as [number, number, number, number]);

  it('stand on the ground that was built: none floats or sinks', () => {
    for (const g of chunks) {
      const all = every(g);
      expect(all.length).toBeGreaterThan(300);
      for (const [x, y, z] of all.filter((_, i) => i % 5 === 0)) {
        const land = groundUnder(g.ground!, x, z).filter((h) => h.land);
        expect(land.length).toBeGreaterThan(0);
        expect(Math.min(...land.map((h) => Math.abs(h.y - y)))).toBeLessThan(0.02);
      }
    }
  });

  it('are never on a road, a sidewalk, a path or a house', () => {
    const paved = new Set<number>([SURFACE.road, SURFACE.sidewalk, SURFACE.kerb, SURFACE.paint, SURFACE.plain]);
    for (const g of chunks) for (const other of chunks) for (const [x, , z] of every(g).filter((_, i) => i % 7 === 0)) {
      for (const h of groundUnder(other.ground!, x, z)) expect(paved.has(h.kind)).toBe(false);
    }
    for (const g of chunks) for (const [x, , z] of every(g)) {
      for (const h of HOUSES) expect(x > h.ring[0]![0] && x < h.ring[2]![0] && z > h.ring[0]![1] && z < h.ring[2]![1]).toBe(false);
      // The footpath is drawn in land's colours, so it is checked by its line: 20,-11 to 250,-9.
      if (x > 20 && x < 250) expect(Math.abs(z - (-11 + ((x - 20) * 2) / 230))).toBeGreaterThan(0.9);
    }
  });

  it('keep off the other side of a U-turn too', () => {
    const turn = centerlineOf(outAndBack(16, 5, 5, 300)), w = place();
    const parts = [0, 1, 2, 3].map((k) => build(turn, w, k));
    let n = 0;
    for (const g of parts) for (const other of parts) for (const [x, , z] of every(g).filter((_, i) => i % 9 === 0)) {
      n++;
      for (const h of groundUnder(other.ground!, x, z)) expect([SURFACE.road, SURFACE.sidewalk, SURFACE.kerb] as number[]).not.toContain(h.kind);
    }
    expect(n).toBeGreaterThan(50);
  });

  it('are capped, and absent from water, sand and pitches', () => {
    for (const g of chunks) {
      expect(g.plants!.tufts!.count).toBeLessThanOrEqual(MAX_TUFTS);
      expect(g.plants!.shrubs!.count).toBeLessThanOrEqual(MAX_SHRUBS);
    }
    for (const land of [LAND.water, LAND.sand, LAND.pitch]) expect(build(cl, place(land), 0).plants!.tufts!.count).toBe(0);
    // In town only a fringe along the pavement.
    const town = build(cl, place(LAND.urban), 0).plants!.tufts!.count;
    expect(town).toBeGreaterThan(0);
    expect(town).toBeLessThan(0.35 * chunks[0]!.plants!.tufts!.count);
  });

  it('are not worked out for a quality level without grass, and the trees are the same', () => {
    const bare = buildOsmChunk({ cl, d0: 0, d1: 200, world, look: 'tropical', drive: 'right', seed: 0, chunk: 0, plants: 'trees' }).plants!;
    expect(bare.tufts).toBeNull();
    expect(bare.shrubs).toBeNull();
    expect(bare.trees).toEqual(chunks[0]!.plants!.trees);
  });

  it('are as green as the ground, within its range', () => {
    const t = turfOf(chunks[0]!.plants!.tufts!), c = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 };
    for (let i = 0; i < t.count; i += 3) {
      c.fromArray(t.colors, i * 3).getHSL(hsl, THREE.SRGBColorSpace);
      expect(Math.abs(hsl.h - GRASS_GREEN.h)).toBeLessThanOrEqual(GREEN_RANGE.h + 1e-3);
      expect(Math.abs(hsl.s / GRASS_GREEN.s - 1)).toBeLessThanOrEqual(GREEN_RANGE.s + 5e-3);
    }
  });
});

describe('trees', () => {
  const cl = centerlineOf(ROUTE);
  const mapped = [
    { id: 901, x: 40, z: 9, tag: TREE_TAG.coconut },
    { id: 902, x: 60, z: -14, tag: TREE_TAG.conifer },
    ...Array.from({ length: 12 }, (_, i) => ({ id: 910 + i, x: 70 + i * 12, z: 22, tag: 0 })),
    { id: 950, x: 199, z: 20, tag: TREE_TAG.palmyra },
  ];

  it('are the same every time they are built', () => {
    const [a, b] = [build(cl, place(LAND.wood, mapped), 0).plants!, build(cl, place(LAND.wood, mapped), 0).plants!];
    expect(a).toEqual(b);
    expect(a.trees.count).toBeGreaterThan(30);
  });

  it('are the same tree in both chunks that reach one', () => {
    const w = place(LAND.grass, mapped), [a, b] = [build(cl, w, 0).plants!.trees, build(cl, w, 1).plants!.trees];
    const i = a.ids.indexOf(950), j = b.ids.indexOf(950);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(j).toBeGreaterThanOrEqual(0);
    expect(a.species[i]).toBe(SPECIES.palmyra);
    expect(b.species[j]).toBe(SPECIES.palmyra);
    for (const k of [0, 2, 4, 5, 6, 8, 10, 12, 14]) expect(a.matrices[i * 16 + k]).toBeCloseTo(b.matrices[j * 16 + k]!, 5);
  });

  it('differ in height, width and lean, with the foot where the tree stands', () => {
    const t = build(cl, place(LAND.grass, mapped), 0).plants!.trees;
    const tall = new Set<string>(), wide = new Set<string>(), lean = new Set<string>();
    for (let i = 0; i < t.count; i++) {
      const m = new THREE.Matrix4().fromArray(t.matrices, i * 16);
      tall.add(m.elements[5]!.toFixed(2)), wide.add(Math.hypot(m.elements[0]!, m.elements[2]!).toFixed(2)), lean.add(Math.hypot(m.elements[4]!, m.elements[6]!).toFixed(3));
      const foot = new THREE.Vector3(0, 0, 0).applyMatrix4(m);
      expect(foot.toArray()).toEqual([m.elements[12], m.elements[13], m.elements[14]]);
    }
    for (const s of [tall, wide, lean]) expect(s.size).toBeGreaterThan(6);
  });

  it('follow the tag, and the region without one', () => {
    const at = (look: 'tropical' | 'northAmerica') => build(cl, place(LAND.grass, mapped), 0, look).plants!.trees;
    for (const look of ['tropical', 'northAmerica'] as const) {
      const t = at(look);
      expect(t.species[t.ids.indexOf(901)]).toBe(SPECIES.coconut);
      expect(t.species[t.ids.indexOf(902)]).toBe(SPECIES.conifer);
    }
    const cold = at('northAmerica');
    for (let i = 0; i < cold.count; i++) if (cold.ids[i]! >= 910 && cold.ids[i]! < 950) expect([SPECIES.coconut, SPECIES.palmyra] as number[]).not.toContain(cold.species[i]);
  });

  it('leave the old look\'s trees as they were, and cost it nothing', () => {
    const w = place(LAND.wood, mapped), plain = build(cl, w, 0, 'tropical', false), rich = build(cl, w, 0);
    expect(plain.plants).toBeNull();
    expect(plain.trees).toEqual(rich.trees);
    expect(plain.ground!.getAttribute('position').array).toEqual(rich.ground!.getAttribute('position').array);
  });
});

describe('shapes', () => {
  const all = Array.from({ length: SPECIES_COUNT }, (_, s) => s as Species);
  it('cost no more from afar than the one tree there used to be, and are finite', () => {
    for (const s of all) {
      const plain = createTreeShape(s, false).getAttribute('position'), fine = createTreeShape(s, true).getAttribute('position');
      expect(plain.count / 3).toBeLessThanOrEqual(46);
      expect(fine.count / 3).toBeLessThanOrEqual(360);
      for (const v of [...plain.array, ...fine.array]) expect(Number.isFinite(v)).toBe(true);
    }
  });
  it('give the palmyra palm a round head of leaves for no more triangles than its first, spiky one', () => {
    for (const fine of [true, false]) {
      const g = createTreeShape(SPECIES.palmyra, fine), p = g.getAttribute('position'), uv = g.getAttribute('uv');
      const reach = Array.from({ length: 8 }, () => 0);
      let leaves = 0;
      for (let i = 0; i < p.count; i++) {
        if (uv.getY(i) === 1) continue;
        leaves++;
        const k = Math.floor(((Math.atan2(p.getZ(i), p.getX(i)) + Math.PI) / (2 * Math.PI)) * 8) % 8;
        reach[k] = Math.max(reach[k]!, Math.hypot(p.getX(i), p.getZ(i)));
      }
      expect(leaves / 3).toBeLessThanOrEqual(fine ? 312 : 26);
      // About as wide whichever way one looks.
      expect(Math.min(...reach) / Math.max(...reach)).toBeGreaterThan(0.75);
    }
  });
  it('have leaves that are plainly green, never grey or purple, in every shade', () => {
    const tint = leafColors(Float32Array.from(new THREE.Color().setHSL(0.27, 0.5, 0.5).toArray()));
    for (const s of all) for (const fine of [true, false]) {
      const g = createTreeShape(s, fine), c = g.getAttribute('color'), uv = g.getAttribute('uv');
      for (let i = 0; i < c.count; i++) {
        if (uv.getY(i) === 1) continue;
        // Shading is light alone: the hue stays the leaf's own.
        expect(c.getX(i)).toBe(c.getY(i));
        expect(c.getY(i)).toBe(c.getZ(i));
        expect(c.getX(i)).toBeGreaterThan(0.2);
      }
    }
    expect(Math.abs(new THREE.Color().fromArray(tint).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace).h - LEAF_GREEN.h)).toBeLessThan(GREEN_RANGE.h);
  });
  it('stand still at the foot', () => {
    for (const s of all) {
      const g = createTreeShape(s, true), p = g.getAttribute('position'), uv = g.getAttribute('uv');
      for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.1 && uv.getY(i) === 1) expect(uv.getX(i)).toBeLessThan(0.01);
    }
    const t = createTuftShape();
    for (let i = 0; i < t.getAttribute('position').count; i++) if (t.getAttribute('position').getY(i) < 0) expect(t.getAttribute('uv').getX(i)).toBe(0);
  });
});

describe('what is drawn', () => {
  const cl = centerlineOf(ROUTE), world = place(LAND.wood);
  const drawnAt = (q: Quality) => {
    const scene = new THREE.Scene(), v = new Vegetation(scene, new THREE.Texture(), { geometry: new THREE.BufferGeometry(), material: new THREE.Material() });
    for (const k of [0, 1, 2]) v.set(k, build(cl, world, k).plants!);
    v.setQuality(q);
    const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 900);
    camera.position.set(30, 8, -1.5);
    camera.lookAt(80, 7, 0);
    v.update(camera, (x, z, r) => Math.hypot(x - 60, z) < 70 + r, 1000);
    const meshes = scene.children.filter((o): o is THREE.InstancedMesh => o instanceof THREE.InstancedMesh && o.visible);
    return { v, scene, meshes, drawn: v.drawn };
  };
  it('has grass on High and Medium only, never more than the cap', () => {
    for (const q of ['high', 'medium'] as const) {
      const { drawn } = drawnAt(q);
      expect(drawn.tufts).toBeGreaterThan(100);
      expect(drawn.tufts).toBeLessThanOrEqual(QUALITY[q].tufts);
    }
    for (const q of ['low', 'off'] as const) {
      expect(drawnAt(q).drawn.tufts).toBe(0);
      expect(QUALITY[q].wind).toBe(0);
    }
  });
  it('takes one mesh per kind and level, however many chunks there are', () => {
    const { meshes } = drawnAt('high');
    // Seen in detail, seen plain, and the shadow, for each of 5 kinds; and the grass.
    expect(meshes.length).toBeLessThanOrEqual(5 * 3 + 1);
    expect(drawnAt('off').meshes.some((m) => m.castShadow)).toBe(false);
  });
  it('draws shadow casters only near the rider, and only into the shadow map', () => {
    const casters = drawnAt('high').meshes.filter((m) => m.castShadow);
    expect(casters.length).toBeGreaterThan(0);
    const m4 = new THREE.Matrix4();
    for (const m of casters) {
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, m4);
        expect(Math.hypot(m4.elements[12]! - 60, m4.elements[14]!)).toBeLessThan(75);
      }
      const n = m.count;
      (m.onBeforeRender as () => void)();
      expect(m.count).toBe(0);
      (m.onAfterRender as () => void)();
      expect(m.count).toBe(n);
    }
  });
  it('lets go of a chunk, and of everything at the end', () => {
    const { v, scene } = drawnAt('high');
    for (const k of [0, 1, 2]) v.drop(k);
    const camera = new THREE.PerspectiveCamera();
    v.update(camera, () => true, 2000);
    expect(v.drawn).toEqual({ trees: 0, tufts: 0 });
    v.dispose();
    expect(scene.children.length).toBe(0);
  });
});
