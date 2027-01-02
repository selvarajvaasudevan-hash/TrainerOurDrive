import * as THREE from 'three';
import { SPECIES, SPECIES_COUNT, type Species, isPalm } from '@/osm/species';
import { QUALITY, type Quality } from './streetAtmosphere';
import { GRASS_GREEN, GREEN_RANGE, LEAF_GREEN, leafColors } from './streetGreens';
import { CROWN, type ChunkPlants, type PlantList, type TuftList } from './streetPlants';
import { createTreeShape, createTuftShape } from './streetTreeShapes';

/**
 * Draws the trees, shrubs and grass of all chunks together: one instanced mesh for each kind of tree and
 * level of detail, however many chunks there are. Every few metres it goes through the plants again and
 * keeps those that can be seen: near trees in detail, the others plain, and grass only close by.
 */

/** What is looked at again after moving this far (m) or turning this much. */
const MOVE_M = 2.5;
const TURN_COS = Math.cos((4 * Math.PI) / 180);
/** Beyond this nobody can make out a bush, m. */
const BUSH_REACH_M = 240;
const BLOB_REACH_M = 130;
/** The wind's two rhythms both come round after this long, s: the clock starts again there without a jump. */
const WIND_PERIOD_S = 20 * Math.PI;

const WIND_HEAD = /* glsl */ `#include <common>
uniform float uTime, uWind;
float ownNumber(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// A slow lean and a quicker flutter. It dies out with distance, where it would be less than a pixel and only flicker.
vec2 windAt(float own, vec3 p, float far) {
  float calm = 1.0 - smoothstep(30.0, 65.0, far);
  return uWind * calm * vec2(sin(uTime * 1.3 + own * 6.28 + p.y * 0.35), 0.6 * sin(uTime * 2.1 + own * 11.0 + p.x * 1.3 + p.z));
}`;

interface Wind {
  uTime: { value: number };
  uWind: { value: number };
}

function createLeafMaterial(noise: THREE.Texture, wind: Wind, palm: boolean): THREE.MeshLambertMaterial {
  // The blades of a palm's leaves are seen from both sides; a leafy crown only from outside.
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: palm ? THREE.DoubleSide : THREE.FrontSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = { value: noise };
    shader.uniforms.uBase = { value: new THREE.Color().setHSL(LEAF_GREEN.h, LEAF_GREEN.s, LEAF_GREEN.l, THREE.SRGBColorSpace) };
    Object.assign(shader.uniforms, wind);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `${WIND_HEAD}\nvarying vec2 vLeaf;\nuniform vec3 uBase;`).replace(
      '#include <begin_vertex>',
      /* glsl */ `#include <begin_vertex>
      {
        vec3 foot = instanceMatrix[3].xyz;
        float own = ownNumber(foot.xz);
        vLeaf = vec2(position.x + position.y * 0.6, position.z - position.y * 0.8) + foot.xz;
        // Bark is bark, whatever green the tree's leaves are.
        vColor.rgb = mix(vColor.rgb, color * uBase, uv.y);
        // Thicker and thinner trunks, which taper more or less.
        transformed.xz += normal.xz * uv.y * (own - 0.5) * 0.09 * max(0.2, 1.0 - position.y * 0.16);
        transformed.xz += windAt(own, position, distance(cameraPosition, foot)) * uv.x * ${palm ? '0.11' : '0.045'};
      }`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLeaf;\nuniform sampler2D uNoise;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.65 + 0.7 * texture2D(uNoise, vLeaf * 0.13).r;')
      // Light comes through a leaf: the same on both sides.
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\nnormal *= faceDirection;\n#endif');
  };
  m.customProgramCacheKey = () => (palm ? 'street-palms' : 'street-leaves');
  return m;
}

function createGrassMaterial(wind: Wind, reach: { value: number }): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, wind);
    shader.uniforms.uReach = reach;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `${WIND_HEAD}\nattribute vec3 side;\nattribute float rank;\nuniform float uReach;`)
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          vec3 foot = instanceMatrix[3].xyz;
          float far = distance(cameraPosition, foot), tall = length(instanceMatrix[1].xyz);
          transformed.xz += windAt(ownNumber(foot.xz), foot, far) * uv.x * 0.16;
          // A blade is never much thinner than a pixel: a thinner one would sparkle.
          transformed += side * max(0.012, far * 0.0011) / tall;
          // Further away, tufts shrink into the ground one after another instead of all ending at a line.
          float last = uReach * (1.0 - 0.5 * rank);
          transformed.y *= 1.0 - smoothstep(last * 0.65, last, far);
          // And their light and dark ends even out.
          vColor.rgb = mix(vColor.rgb, instanceColor * 0.97, smoothstep(8.0, 26.0, far) * 0.8);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n#ifdef DOUBLE_SIDED\nnormal *= faceDirection;\n#endif');
  };
  m.customProgramCacheKey = () => 'street-grass';
  return m;
}

/** An instanced mesh that grows as needed. */
class Pool {
  mesh: THREE.InstancedMesh;
  private n = 0;
  constructor(private readonly scene: THREE.Scene, geometry: THREE.BufferGeometry, material: THREE.Material, private readonly setUp: (m: THREE.InstancedMesh) => void, private readonly coloured = true) {
    this.mesh = this.make(geometry, material, 64);
  }
  private make(geometry: THREE.BufferGeometry, material: THREE.Material, room: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(geometry, material, room);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (this.coloured) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(room * 3).fill(1), 3).setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    m.visible = false;
    this.setUp(m);
    this.scene.add(m);
    return m;
  }
  start(atMost: number): void {
    this.n = 0;
    const room = this.mesh.instanceMatrix.count;
    if (atMost <= room) return;
    const old = this.mesh;
    this.scene.remove(old);
    this.mesh = this.make(old.geometry, old.material as THREE.Material, Math.max(atMost, room * 2));
    old.dispose();
  }
  /** Copies instance `i` of some lists in. */
  take(matrices: Float32Array, colors: Float32Array | null, i: number): void {
    const to = this.n++;
    (this.mesh.instanceMatrix.array as Float32Array).set(matrices.subarray(i * 16, i * 16 + 16), to * 16);
    if (colors && this.mesh.instanceColor) (this.mesh.instanceColor.array as Float32Array).set(colors.subarray(i * 3, i * 3 + 3), to * 3);
  }
  /** Sends what was taken to the graphics card, and only that. */
  finish(): number {
    const m = this.mesh;
    m.count = this.n;
    m.visible = this.n > 0;
    if (this.n) for (const [a, size] of [[m.instanceMatrix, 16], [m.instanceColor, 3]] as const) {
      if (!a) continue;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * size);
      a.needsUpdate = true;
    }
    return this.n;
  }
  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.dispose();
  }
}

interface Stand {
  list: PlantList;
  colors: Float32Array;
  /** Part of the ground cover: goes with the grass. */
  cover: boolean;
}
interface Turf {
  count: number;
  matrices: Float32Array;
  colors: Float32Array;
  rank: Float32Array;
}

/** The instances of a chunk's tufts: greens of the same range as the ground they stand on. */
export function turfOf(t: TuftList): Turf {
  const matrices = new Float32Array(t.count * 16), colors = new Float32Array(t.count * 3), rank = new Float32Array(t.count), c = new THREE.Color();
  for (let i = 0; i < t.count; i++) {
    const h = t.place[i * 4 + 3]!, a = t.look[i * 4]!, cos = Math.cos(a) * h, sin = Math.sin(a) * h;
    matrices.set([cos, 0, -sin, 0, 0, h, 0, 0, sin, 0, cos, 0, t.place[i * 4]!, t.place[i * 4 + 1]!, t.place[i * 4 + 2]!, 1], i * 16);
    rank[i] = t.look[i * 4 + 1]!;
    const u = t.look[i * 4 + 2]! * 2 - 1, v = t.look[i * 4 + 3]! * 2 - 1;
    c.setHSL(GRASS_GREEN.h + u * GREEN_RANGE.h * 0.8, GRASS_GREEN.s * (1 + v * GREEN_RANGE.s), TUFT_LIGHT * (1 - u * GREEN_RANGE.l), THREE.SRGBColorSpace);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  return { count: t.count, matrices, colors, rank };
}
export const TUFT_LIGHT = 0.52;

export class Vegetation {
  private readonly wind: Wind = { uTime: { value: 0 }, uWind: { value: 0 } };
  private readonly reach = { value: 0 };
  private readonly leaf: THREE.MeshLambertMaterial;
  private readonly palm: THREE.MeshLambertMaterial;
  private readonly grassMaterial: THREE.MeshLambertMaterial;
  private readonly shapes = new Map<string, THREE.BufferGeometry>();
  private readonly pools = new Map<string, Pool>();
  private readonly grass: Pool;
  private readonly rank: THREE.InstancedBufferAttribute;
  private readonly ground: Pool;
  private readonly stands = new Map<number, Stand[]>();
  private readonly turf = new Map<number, Turf>();
  private quality: Quality = 'off';
  private stale = true;
  private readonly lastAt = new THREE.Vector3(Infinity, 0, 0);
  private readonly lastDir = new THREE.Vector3();
  private lastProjection = 0;
  private readonly frustum = new THREE.Frustum();
  /** People who asked their system for less motion get no wind. */
  private readonly still = typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

  constructor(private readonly scene: THREE.Scene, noise: THREE.Texture, blobs: { geometry: THREE.BufferGeometry; material: THREE.Material }) {
    this.leaf = createLeafMaterial(noise, this.wind, false);
    this.palm = createLeafMaterial(noise, this.wind, true);
    this.grassMaterial = createGrassMaterial(this.wind, this.reach);
    const most = Math.max(...Object.values(QUALITY).map((q) => q.tufts));
    const tuft = createTuftShape();
    this.rank = new THREE.InstancedBufferAttribute(new Float32Array(most), 1).setUsage(THREE.DynamicDrawUsage);
    tuft.setAttribute('rank', this.rank);
    this.shapes.set('tuft', tuft);
    this.grass = new Pool(scene, tuft, this.grassMaterial, (m) => (m.receiveShadow = true));
    this.grass.start(most);
    this.ground = new Pool(scene, blobs.geometry, blobs.material, () => {}, false);
  }

  /** The mesh for a kind of tree: 'fine' and 'plain' ones are seen, 'shade' ones only cast shadows. */
  private pool(s: Species, as: 'fine' | 'plain' | 'shade'): Pool {
    const key = `${s}${as}`;
    let p = this.pools.get(key);
    if (!p) {
      const shape = `${s}${as === 'fine' ? 'fine' : 'plain'}`;
      let g = this.shapes.get(shape);
      if (!g) this.shapes.set(shape, (g = createTreeShape(s, as === 'fine')));
      p = new Pool(this.scene, g, isPalm(s) ? this.palm : this.leaf, (m) => {
        if (as !== 'shade') {
          m.receiveShadow = true;
          // Before the ground, for the same reason as nearest first.
          m.renderOrder = as === 'fine' ? -6 : -5;
          return;
        }
        // Drawn into the shadow map alone. So shadows take one plain mesh, and the trees behind the camera that still throw one into view are not drawn twice.
        m.castShadow = true;
        let n = 0;
        m.onBeforeRender = () => ((n = m.count), (m.count = 0));
        m.onAfterRender = () => (m.count = n);
      });
      this.pools.set(key, p);
    }
    return p;
  }

  /** The plants of chunk `k`, instead of any it had. */
  set(k: number, plants: ChunkPlants): void {
    const stand = (list: PlantList, cover: boolean): Stand => ({ list, colors: leafColors(list.tints), cover });
    this.stands.set(k, [stand(plants.trees, false), ...(plants.shrubs ? [stand(plants.shrubs, true)] : [])]);
    if (plants.tufts) this.turf.set(k, turfOf(plants.tufts));
    else this.turf.delete(k);
    this.stale = true;
  }
  drop(k: number): void {
    this.stands.delete(k);
    this.turf.delete(k);
    this.stale = true;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.wind.uWind.value = this.still ? 0 : QUALITY[q].wind;
    this.reach.value = QUALITY[q].tuftReach;
    this.stale = true;
  }

  /** What is drawn now, for tests and diagnostics. */
  get drawn(): { trees: number; tufts: number } {
    let trees = 0;
    for (const [key, p] of this.pools) if (!key.endsWith('shade')) trees += p.mesh.count;
    return { trees, tufts: this.grass.mesh.count };
  }

  /** Once a frame, after the camera has moved. `casts` says whether a thing can throw a shadow that is seen. */
  update(camera: THREE.PerspectiveCamera, casts: (x: number, z: number, radius: number) => boolean, now: number): void {
    this.wind.uTime.value = (now / 1000) % WIND_PERIOD_S;
    camera.updateMatrixWorld();
    const dir = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
    const projection = camera.projectionMatrix.elements[0]! + camera.projectionMatrix.elements[5]! * 7;
    if (!this.stale && projection === this.lastProjection && dir.dot(this.lastDir) > TURN_COS && camera.position.distanceTo(this.lastAt) < MOVE_M) return;
    this.stale = false;
    this.lastProjection = projection;
    this.lastDir.copy(dir);
    this.lastAt.copy(camera.position);
    this.frustum.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.gatherTrees(camera.position, casts);
    this.gatherGrass(camera.position);
  }

  private readonly ball = new THREE.Sphere();
  /** In view, or may come into it before the next look. */
  private inView(x: number, y: number, z: number, radius: number, far: number): boolean {
    this.ball.center.set(x, y, z);
    this.ball.radius = radius + MOVE_M + far * 0.08;
    return this.frustum.intersectsSphere(this.ball);
  }

  private gatherTrees(eye: THREE.Vector3, casts: (x: number, z: number, radius: number) => boolean): void {
    const tier = QUALITY[this.quality];
    type Pick = { from: Stand; i: number; far: number };
    const fine: Pick[][] = [], plain: Pick[][] = [], shade: Pick[][] = [], blobs: Pick[] = [];
    for (let s = 0; s < SPECIES_COUNT; s++) fine.push([]), plain.push([]), shade.push([]);
    // A tree that the map has near the border of two chunks is in both: draw it once.
    const seen = new Set<number>();
    for (const stands of this.stands.values()) for (const from of stands) {
      if (from.cover && !tier.tufts) continue;
      const { list } = from, m = list.matrices;
      for (let i = 0; i < list.count; i++) {
        const id = list.ids[i]!;
        if (id) {
          if (seen.has(id)) continue;
          seen.add(id);
        }
        const x = m[i * 16 + 12]!, y = m[i * 16 + 13]!, z = m[i * 16 + 14]!, tall = m[i * 16 + 5]!, s = list.species[i]!;
        const far = Math.hypot(x - eye.x, z - eye.z);
        if (s === SPECIES.bush && far > BUSH_REACH_M) continue;
        if (tier.shadowMap && casts(x, z, 4)) shade[s]!.push({ from, i, far });
        if (!this.inView(x, y + 4 * tall, z, 6 * tall, far)) continue;
        (far < tier.fineTrees ? fine : plain)[s]!.push({ from, i, far });
        if (!tier.shadowMap && far < BLOB_REACH_M) blobs.push({ from, i, far });
      }
    }
    for (let s = 0 as Species; s < SPECIES_COUNT; s++) {
      for (const [as, picks] of [['fine', fine[s]!], ['plain', plain[s]!], ['shade', shade[s]!]] as const) {
        if (!picks.length && !this.pools.has(`${s}${as}`)) continue;
        const p = this.pool(s as Species, as);
        p.start(picks.length);
        // Nearest first: what they hide is then not worked out.
        if (as !== 'shade') picks.sort((a, b) => a.far - b.far);
        for (const { from, i } of picks) p.take(from.list.matrices, from.colors, i);
        p.finish();
      }
    }
    this.ground.start(blobs.length);
    const one = new Float32Array(16);
    for (const { from, i } of blobs) {
      const m = from.list.matrices, o = i * 16, r = CROWN[from.list.species[i] as Species].radius * Math.hypot(m[o]!, m[o + 2]!) * 2.2;
      one.set([r, 0, 0, 0, 0, 1, 0, 0, 0, 0, r, 0, m[o + 12]!, m[o + 13]!, m[o + 14]!, 1]);
      this.ground.take(one, null, 0);
    }
    this.ground.finish();
  }

  private gatherGrass(eye: THREE.Vector3): void {
    const tier = QUALITY[this.quality];
    const picks: { from: Turf; i: number; rank: number }[] = [];
    if (tier.tufts) for (const from of this.turf.values()) {
      const m = from.matrices;
      for (let i = 0; i < from.count; i++) {
        const x = m[i * 16 + 12]!, z = m[i * 16 + 14]!, far = Math.hypot(x - eye.x, z - eye.z), rank = from.rank[i]!;
        if (far > tier.tuftReach * (1 - 0.5 * rank) + MOVE_M || !this.inView(x, m[i * 16 + 13]!, z, 0.4, far)) continue;
        picks.push({ from, i, rank });
      }
    }
    // Never more than the cap. The ones to go are those that are the first to vanish anyway.
    if (picks.length > tier.tufts) {
      picks.sort((a, b) => a.rank - b.rank);
      picks.length = tier.tufts;
    }
    this.grass.start(picks.length);
    picks.forEach(({ from, i, rank }, n) => {
      this.grass.take(from.matrices, from.colors, i);
      (this.rank.array as Float32Array)[n] = rank;
    });
    if (this.grass.finish()) {
      this.rank.clearUpdateRanges();
      this.rank.addUpdateRange(0, picks.length);
      this.rank.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const p of [...this.pools.values(), this.grass, this.ground]) p.dispose();
    this.shapes.forEach((g) => g.dispose());
    for (const m of [this.leaf, this.palm, this.grassMaterial]) m.dispose();
    this.stands.clear();
    this.turf.clear();
  }
}
