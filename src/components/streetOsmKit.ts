import * as THREE from 'three';
import { Builder } from './streetWorld';

/**
 * The shared pieces for the things the street view draws many times: trees, street lamps,
 * traffic signals and parked cars. One geometry and material each, however many there are:
 * every chunk draws them as one instanced mesh per kind.
 */

export interface InstanceBatch {
  count: number;
  /** 16 numbers per instance (a column-major matrix). */
  matrices: Float32Array;
  /** 3 numbers per instance, or null when all are drawn as they are. */
  colors: Float32Array | null;
}

export const emptyBatch = (): InstanceBatch => ({ count: 0, matrices: new Float32Array(0), colors: null });

/** Collects instances: a place, a turn about the vertical, a size and optionally a tint. */
export class InstanceList {
  private m: number[] = [];
  private c: number[] = [];
  private tinted = false;

  get count(): number {
    return this.m.length / 16;
  }

  add(x: number, y: number, z: number, rotY: number, scale = 1, tint?: THREE.Color): void {
    const c = Math.cos(rotY) * scale, s = Math.sin(rotY) * scale;
    this.m.push(c, 0, -s, 0, 0, scale, 0, 0, s, 0, c, 0, x, y, z, 1);
    if (tint) {
      this.tinted = true;
      this.c.push(tint.r, tint.g, tint.b);
    } else this.c.push(1, 1, 1);
  }

  batch(): InstanceBatch {
    return { count: this.count, matrices: Float32Array.from(this.m), colors: this.tinted ? Float32Array.from(this.c) : null };
  }
}

const TRUNK = new THREE.Color('#7a5a3a');
const CROWN = new THREE.Color('#4f9a52');
const PALE = new THREE.Color('#d8d6cc');
const DARK = new THREE.Color('#2b2f36');
const LAMP_HEAD = new THREE.Color('#f3e7b0');

export interface OsmKit {
  tree: THREE.BufferGeometry;
  lamp: THREE.BufferGeometry;
  signal: THREE.BufferGeometry;
  car: THREE.BufferGeometry;
  material: THREE.MeshLambertMaterial;
  dispose(): void;
}

export function createOsmKit(): OsmKit {
  const m = new THREE.Matrix4();
  const box = (b: Builder, w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.Color) => {
    const g = new THREE.BoxGeometry(w, h, d);
    b.addGeometry(g, m.makeTranslation(x, y, z), c);
    g.dispose();
  };

  // A tree: trunk and two blobs of crown. The instance tint varies the crown's green.
  const tree = new Builder();
  box(tree, 0.28, 1.9, 0.28, 0, 0.95, 0, TRUNK);
  const blob = new THREE.IcosahedronGeometry(1, 0);
  tree.addGeometry(blob, new THREE.Matrix4().makeTranslation(0, 3.3, 0).multiply(new THREE.Matrix4().makeScale(1.9, 2.0, 1.9)), CROWN);
  tree.addGeometry(blob, new THREE.Matrix4().makeTranslation(0.3, 4.4, -0.2).multiply(new THREE.Matrix4().makeScale(1.2, 1.2, 1.2)), CROWN);
  blob.dispose();

  // A street lamp: pole, an arm reaching towards the road (+z) and the lamp.
  const lamp = new Builder();
  box(lamp, 0.14, 6.4, 0.14, 0, 3.2, 0, PALE);
  box(lamp, 0.1, 0.1, 1.3, 0, 6.35, 0.6, PALE);
  box(lamp, 0.34, 0.1, 0.6, 0, 6.28, 1.2, LAMP_HEAD);

  // A traffic signal: pole and a head with three lights facing the road (+z).
  const signal = new Builder();
  box(signal, 0.14, 4.6, 0.14, 0, 2.3, 0, DARK);
  box(signal, 0.4, 1.1, 0.3, 0, 4.3, 0.1, DARK);
  box(signal, 0.2, 0.2, 0.06, 0, 4.6, 0.27, new THREE.Color('#d1242a'));
  box(signal, 0.2, 0.2, 0.06, 0, 4.3, 0.27, new THREE.Color('#e8b100'));
  box(signal, 0.2, 0.2, 0.06, 0, 4.0, 0.27, new THREE.Color('#2e9d4f'));

  // A parked car, facing -z, in white so the instance tint is its paint.
  const car = new Builder();
  const white = new THREE.Color('#ffffff');
  box(car, 1.8, 0.62, 4.3, 0, 0.52, 0, white);
  box(car, 1.6, 0.5, 2.2, 0, 1.05, 0.25, white);
  box(car, 1.66, 0.28, 2.3, 0, 1.02, 0.25, new THREE.Color('#27323f'));
  const wheel = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 8);
  wheel.rotateZ(Math.PI / 2);
  for (const x of [-0.9, 0.9]) for (const z of [-1.35, 1.35]) car.addGeometry(wheel, m.makeTranslation(x, 0.33, z), new THREE.Color('#15171c'));
  wheel.dispose();

  const geos = { tree: tree.toGeometry()!, lamp: lamp.toGeometry()!, signal: signal.toGeometry()!, car: car.toGeometry()! };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  return {
    ...geos,
    material,
    dispose() {
      Object.values(geos).forEach((g) => g.dispose());
      material.dispose();
    },
  };
}

/** One instanced mesh for a batch, or null when it is empty. The mesh shares the kit's geometry and material. */
export function instancedMesh(kit: OsmKit, geometry: THREE.BufferGeometry, batch: InstanceBatch, castShadow: boolean): THREE.InstancedMesh | null {
  if (!batch.count) return null;
  const mesh = new THREE.InstancedMesh(geometry, kit.material, batch.count);
  mesh.instanceMatrix = new THREE.InstancedBufferAttribute(batch.matrices, 16);
  if (batch.colors) mesh.instanceColor = new THREE.InstancedBufferAttribute(batch.colors, 3);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}
