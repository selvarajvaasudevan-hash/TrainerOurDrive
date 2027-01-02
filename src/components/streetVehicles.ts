import * as THREE from 'three';
import { type DriveSide, type TrafficMix, VEHICLE_KINDS, type VehicleKind, sideSign } from '@/osm/region';
import type { Quality } from './streetAtmosphere';
import { type Centerline, type RoadPoint, headingY, roadAt, roadOffset } from './streetGeo';
import { type RiderKit, type RoadCyclist, RiderDrive, footing } from './streetRiderModel';
import { cadenceFor, leanFor } from './streetRiderMotion';
import { type Other, type RoadAlong, SIZE, TrafficFlow, type Vehicle, bendSpeeds, isTwoWheeler, roll } from './streetTrafficFlow';
import { OUTFITS, STRIDES, type Level, createVehicleShape, createWalkerShape } from './streetVehicleShapes';
import { KERB_HEIGHT, SIDEWALK_WIDTH } from './streetWorld';

/**
 * Draws the traffic of streetTrafficFlow.ts, and a few people on the sidewalks. All models share one batch
 * (THREE.BatchedMesh): one draw call, and one more for the shadows, however many vehicles and kinds there are.
 */

/** From here on a vehicle is drawn plainer, m from the camera; 0 for always. And how many people walk. */
const LOOKS: Record<Quality, { near: number; walkers: number }> = {
  high: { near: 32, walkers: 8 },
  medium: { near: 22, walkers: 5 },
  low: { near: 0, walkers: 0 },
  off: { near: 22, walkers: 5 },
};
/** Plainer for two-wheelers sooner: they are small and made of many parts. */
const SMALL = 0.6;
const MOST = 30 + 8;

const CAR_PAINT = ['#e9e7e0', '#c9ccd0', '#8d9299', '#3a3f47', '#23262b', '#8f2f2c', '#2f4f7d', '#3d5f4c', '#b9ae98', '#6d2f3a'];
const PAINTS: Record<Exclude<VehicleKind, 'bicycle'>, readonly string[]> = {
  hatchback: [...CAR_PAINT, '#c2452f', '#4f86a8', '#d3a93c'],
  sedan: CAR_PAINT,
  suv: CAR_PAINT,
  van: ['#eceae4', '#eceae4', '#c9ccd0', '#5a6b7d', '#8f2f2c'],
  pickup: ['#e9e7e0', '#8d9299', '#3a3f47', '#8f2f2c', '#2f4f7d', '#4b5344'],
  bus: ['#3c7a5a', '#a8402f', '#2f6391', '#d9d3c3', '#c98a2e'],
  truck: ['#d0973a', '#b5502f', '#3f6f9a', '#e4e0d6', '#4f7a52'],
  rickshaw: ['#e3b324', '#e3b324', '#dba51c', '#3f8a4f'],
  motorbike: ['#1f2227', '#1f2227', '#8c2424', '#2c4a7c', '#5b6068', '#a86a24'],
  scooter: ['#c9ccd0', '#6f8fa6', '#8c3434', '#2b2f36', '#d8cfb4', '#4c7a78'],
};
const BIKE_COLORS = ['#e0574f', '#2f8f83', '#e0a93b', '#7a5bb5', '#3d6fa8', '#c05a8a', '#4a8f45'];
const CLOTHES = ['#a8483a', '#3f6a8c', '#d3c9b0', '#5d7a52', '#7a5b86', '#c98f3c', '#e4e1d8', '#3a4450'];
/** As big as the cyclists on the road are drawn. */
const BIKE_SCALE = 1.5;

/** One number for each shape in the batch. */
type Shapes = Map<string, number>;
const keyOf = (kind: VehicleKind, level: Level, outfit: number): string => `${kind}${level}${isTwoWheeler(kind) ? outfit : ''}`;

/** The batch's own colour goes on painted parts only: not on glass, tyres, lamps and people. */
function createPaint(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float own;')
      .replace('#include <color_vertex>', `vColor = vec4( color, 1.0 );
#ifdef USE_BATCHING_COLOR
	vColor.rgb *= mix( vec3( 1.0 ), getBatchingColor( getIndirectIndex( gl_DrawID ) ).rgb, own );
#endif`);
  };
  m.customProgramCacheKey = () => 'street-vehicles';
  return m;
}

export interface StreetTraffic {
  /** Everything `dt` seconds on. `riderD` is where I am along the route, `others` the riders round me. */
  update(dt: number, riderD: number, camera: THREE.Vector3, quality: Quality, others?: readonly Other[]): void;
  /** Vehicles on the road now, and people on the sidewalks. */
  readonly count: number;
  readonly walkers: number;
  readonly flow: TrafficFlow;
  readonly mesh: THREE.BatchedMesh;
  dispose(): void;
}

export interface StreetTrafficOptions {
  seed: number;
  drive: DriveSide;
  mix: TrafficMix;
  road: RoadAlong;
  riders: RiderKit;
  quality: Quality;
  /** Soft patches under things, for when there are no shadows. */
  blobs: { geometry: THREE.BufferGeometry; material: THREE.Material; under(o: THREE.Object3D, w: number, l: number): void };
}

export function createStreetTraffic(scene: THREE.Scene, cl: Centerline, riderD: number, opts: StreetTrafficOptions): StreetTraffic {
  const { seed, drive, mix, road, riders, blobs } = opts, side = sideSign(drive);
  const flow = new TrafficFlow(seed, mix, cl.totalDistance, road, bendSpeeds(cl), riderD, opts.quality);

  // Only the shapes that this region needs.
  const shapes: Shapes = new Map(), made: [string, THREE.BufferGeometry][] = [];
  for (const kind of VEHICLE_KINDS) {
    if (kind === 'bicycle' || !mix.shares[kind]) continue;
    for (const level of [0, 1] as const) for (let o = 0; o < (isTwoWheeler(kind) ? OUTFITS : 1); o++) made.push([keyOf(kind, level, o), createVehicleShape(kind, level, o)]);
  }
  for (let s = 0; s < STRIDES; s++) for (let o = 0; o < 2; o++) made.push([`walker${s}${o}`, createWalkerShape(s, o)]);
  const sum = (f: (g: THREE.BufferGeometry) => number) => made.reduce((a, [, g]) => a + f(g), 0);
  const material = createPaint();
  const mesh = new THREE.BatchedMesh(MOST, sum((g) => g.getAttribute('position').count), sum((g) => g.index!.count), material);
  for (const [key, g] of made) {
    shapes.set(key, mesh.addGeometry(g));
    g.dispose();
  }
  mesh.frustumCulled = false; // Each vehicle is looked at by itself.
  mesh.sortObjects = false;
  mesh.castShadow = mesh.receiveShadow = true;
  const any = shapes.values().next().value!, white = new THREE.Color('#ffffff');
  const slots = Array.from({ length: MOST }, () => {
    const id = mesh.addInstance(any);
    mesh.setColorAt(id, white);
    mesh.setVisibleAt(id, false);
    return id;
  });
  scene.add(mesh);
  const patches = new THREE.InstancedMesh(blobs.geometry, blobs.material, MOST);
  patches.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  patches.frustumCulled = patches.visible = false;
  scene.add(patches);

  // Cyclists are the same as the riders, one mesh each; those no longer on the road wait to be used again.
  interface Bike {
    hex: string;
    cyclist: RoadCyclist;
    drive: RiderDrive;
  }
  const onRoad = new Map<number, Bike>(), spare: Bike[] = [], all: Bike[] = [];
  const bikeFor = (v: Vehicle): Bike => {
    let b = onRoad.get(v.id);
    if (b) return b;
    const hex = BIKE_COLORS[Math.floor(v.looks * BIKE_COLORS.length)]!, i = spare.findIndex((x) => x.hex === hex);
    if (i >= 0) b = spare.splice(i, 1)[0]!;
    else {
      const cyclist = riders.make(hex, BIKE_SCALE);
      cyclist.group.rotation.order = 'YXZ';
      blobs.under(cyclist.group, 1.1, 2.9);
      scene.add(cyclist.group);
      b = { hex, cyclist, drive: new RiderDrive(cyclist, v.habit * Math.PI * 2) };
      all.push(b);
    }
    onRoad.set(v.id, b);
    return b;
  };

  const fore: RoadPoint = { x: 0, y: 0, z: 0, tx: 0, tz: -1 }, aft = { ...fore }, p = { ...fore };
  const one = new THREE.Matrix4(), size = new THREE.Matrix4(), turn = new THREE.Euler(0, 0, 0, 'YXZ'), at = new THREE.Vector3(), colour = new THREE.Color();
  /** What each slot of the batch has on, so that it only changes when it has to. */
  const wears: { shape: number; paint: string; shown: boolean }[] = slots.map(() => ({ shape: any, paint: '', shown: false }));
  let used = 0, patched = 0, walking = 0, clock = 0;

  const put = (shape: string, paint: string, w: number, l: number, soft: boolean): void => {
    const k = used++, id = slots[k]!, now = wears[k]!, g = shapes.get(shape)!;
    if (now.shape !== g) mesh.setGeometryIdAt(id, (now.shape = g));
    if (now.paint !== paint) mesh.setColorAt(id, colour.set((now.paint = paint)));
    if (!now.shown) mesh.setVisibleAt(id, (now.shown = true));
    mesh.setMatrixAt(id, one);
    if (soft) patches.setMatrixAt(patched++, one.multiply(size.makeScale(w * 2 + 0.7, 1, l * 2 + 0.9)));
  };

  const drawVehicle = (v: Vehicle, dt: number, camera: THREE.Vector3, quality: Quality): void => {
    const { l, w } = SIZE[v.kind], lateral = v.u * side;
    if (v.kind === 'bicycle') {
      const b = bikeFor(v), g = b.cyclist.group, f = footing(cl, v.d, lateral, v.dir, BIKE_SCALE);
      roadOffset(cl, v.d, lateral, p);
      g.position.set(p.x, f.y, p.z);
      g.rotation.set(f.pitch, headingY(roadAt(cl, v.d, aft)) + (v.dir < 0 ? Math.PI : 0), 0);
      b.drive.step({ dt, metres: v.v * dt, speed: v.v, rpm: cadenceFor(v.v, f.grade, v.habit * 2 - 1), grade: f.grade, turn: f.turn });
      return;
    }
    // On its front and its back wheels.
    const reach = l * 0.6 * v.dir, across = (v.slide * side * l * 0.6) / Math.max(4, v.v);
    roadOffset(cl, v.d + reach, lateral + across, fore);
    roadOffset(cl, v.d - reach, lateral - across, aft);
    const dx = fore.x - aft.x, dz = fore.z - aft.z, flat = Math.hypot(dx, dz) || 1;
    const lean = isTwoWheeler(v.kind) ? leanFor(footing(cl, v.d, lateral, v.dir, 1).turn, v.v) : 0;
    at.set((fore.x + aft.x) / 2, (fore.y + aft.y) / 2, (fore.z + aft.z) / 2);
    one.makeRotationFromEuler(turn.set(Math.atan2(fore.y - aft.y, flat), Math.atan2(-dx, -dz), lean)).setPosition(at);
    const near = LOOKS[quality].near * (isTwoWheeler(v.kind) ? SMALL : 1), level: Level = camera.distanceTo(at) - l < near ? 0 : 1;
    const paints = PAINTS[v.kind];
    put(keyOf(v.kind, level, Math.floor(v.looks * 97) % OUTFITS), paints[Math.floor(v.looks * paints.length)]!, w, l, quality === 'off');
  };

  // People keep to a stretch of sidewalk of their own and walk it up and down: where they are follows from the clock alone.
  const STRETCH_M = 24, WALK_REACH_M = 130, STEP_M = 0.95;
  const drawWalkers = (d: number, quality: Quality): void => {
    const most = LOOKS[quality].walkers;
    walking = 0;
    if (!most) return;
    for (let c = Math.max(0, Math.floor((d - 4) / STRETCH_M)); c <= Math.floor((d + WALK_REACH_M) / STRETCH_M) && walking < most; c++) {
      for (const s of [-1, 1] as const) {
        if (walking >= most || roll(seed, c, 300 + s) > 0.42) continue;
        const from = c * STRETCH_M, bit = s < 0 ? 1 : 2, pace = 1.15 + 0.35 * roll(seed, c, 310 + s);
        if (from + STRETCH_M > cl.totalDistance || [0, 0.5, 1].some((k) => !(road(from + k * STRETCH_M).walk & bit))) continue;
        const gone = clock * pace + roll(seed, c, 320 + s) * STRETCH_M * 2, round = gone % (STRETCH_M * 2), on = round < STRETCH_M;
        const along = from + (on ? round : STRETCH_M * 2 - round);
        const lateral = s * (road(along).half + 0.3 + SIDEWALK_WIDTH * (0.3 + 0.4 * roll(seed, c, 330 + s)));
        roadOffset(cl, along, lateral, p);
        one.makeRotationFromEuler(turn.set(0, headingY(p) + (on ? 0 : Math.PI), 0)).setPosition(p.x, p.y + KERB_HEIGHT, p.z);
        const step = [0, 1, 2, 1][Math.floor((gone / STEP_M) * 2) % 4]!, looks = roll(seed, c, 340 + s);
        put(`walker${step}${looks < 0.5 ? 0 : 1}`, CLOTHES[Math.floor(looks * CLOTHES.length)]!, 0.25, 0.1, quality === 'off');
        walking++;
      }
    }
  };

  return {
    flow,
    mesh,
    get count() {
      return flow.vehicles.length;
    },
    get walkers() {
      return walking;
    },
    update(dt, d, camera, quality, others = []) {
      clock += dt;
      flow.setQuality(quality);
      flow.update(dt, d, others.map((o) => ({ d: o.d, u: o.u * side })));
      const before = used;
      used = patched = 0;
      for (const v of flow.vehicles) drawVehicle(v, dt, camera, quality);
      drawWalkers(d, quality);
      for (let k = used; k < before; k++) {
        mesh.setVisibleAt(slots[k]!, false);
        wears[k]!.shown = false;
      }
      patches.count = patched;
      patches.visible = patched > 0;
      if (patched) patches.instanceMatrix.needsUpdate = true;
      for (const [id, b] of onRoad) if (!flow.vehicles.some((v) => v.id === id)) {
        onRoad.delete(id);
        spare.push(b);
      }
      for (const b of all) b.cyclist.group.visible = !spare.includes(b);
    },
    dispose() {
      scene.remove(mesh, patches, ...all.map((b) => b.cyclist.group));
      for (const b of all) b.cyclist.dispose();
      mesh.dispose();
      patches.dispose();
      material.dispose();
    },
  };
}
