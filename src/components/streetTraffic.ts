import * as THREE from 'three';
import { type Centerline, type RoadPoint, headingY, roadAt, roadOffset } from './streetGeo';
import type { DriveSide } from '@/osm/region';
import { sideSign } from '@/osm/region';
import { type Cyclist, createCyclist, wheelAngleFor } from './streetRiders';
import { RiderDrive, footing } from './streetRiderModel';
import { cadenceFor, riderHabits } from './streetRiderMotion';

/**
 * Background traffic for the street view: cars and cyclists coming towards you, and
 * cyclists going your way that you pass or that pass you. They are scenery: they keep
 * to their own lane, never touch the rider, and are recycled ahead of you.
 */

const CAR_COLORS = ['#d94f4f', '#e8e4da', '#3f6fb5', '#2f3a48', '#e2b43a', '#5a9e6f', '#8a8f99', '#c46a2c'];
const BIKE_COLORS = ['#2563eb', '#16a34a', '#9333ea', '#dc2626', '#ca8a04', '#0891b2', '#db2777'];

const BIKE_SCALE = 1.5;
/** The furthest from the middle the new cyclists ride, m: a pedal then stays clear of the kerb of the narrowest road (3 m). */
const BIKE_MAX_LATERAL = 2.7;

// Lanes, metres right (+) or left (-) of the road centre, for right-hand traffic. The rider uses +1.5.
// Where traffic keeps left they are mirrored: see TrafficOptions.drive.
export const LANE_ONCOMING_CAR = -1.9;
export const LANE_ONCOMING_BIKE = -3.1;
export const LANE_SAME_BIKE = 3.0;

/** Shared geometry and materials for the cars: one set for all of them. `lit` lamps glow in the light of the scene instead of being flat colour. */
export function createCarKit(lit = false) {
  const geos: THREE.BufferGeometry[] = [];
  const mats = new Map<string, THREE.Material>();
  const g = <T extends THREE.BufferGeometry>(x: T): T => (geos.push(x), x);
  const lambert = (hex: string) => {
    let m = mats.get(hex);
    if (!m) mats.set(hex, (m = new THREE.MeshLambertMaterial({ color: hex })));
    return m;
  };
  const basic = (hex: string) => {
    const key = `basic:${hex}`;
    let m = mats.get(key);
    if (!m) mats.set(key, (m = lit ? new THREE.MeshLambertMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.35 }) : new THREE.MeshBasicMaterial({ color: hex })));
    return m;
  };
  const bodyG = g(new THREE.BoxGeometry(1.8, 0.62, 4.3));
  const cabinG = g(new THREE.BoxGeometry(1.6, 0.5, 2.2));
  const glassG = g(new THREE.BoxGeometry(1.66, 0.28, 2.3));
  const wheelG = g(new THREE.CylinderGeometry(0.33, 0.33, 0.24, 10));
  wheelG.rotateZ(Math.PI / 2);
  const lightG = g(new THREE.BoxGeometry(0.34, 0.14, 0.05));

  /** A small car facing -z, standing on y = 0. */
  function make(hex: string): THREE.Group {
    const car = new THREE.Group();
    const part = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      car.add(m);
    };
    part(bodyG, lambert(hex), 0, 0.52, 0);
    part(cabinG, lambert(hex), 0, 1.05, 0.25);
    part(glassG, lambert('#27323f'), 0, 1.02, 0.25, false);
    for (const x of [-0.9, 0.9]) for (const z of [-1.35, 1.35]) part(wheelG, lambert('#15171c'), x, 0.33, z);
    for (const x of [-0.6, 0.6]) {
      part(lightG, basic('#fff2b8'), x, 0.6, -2.16, false);
      part(lightG, basic('#d1242a'), x, 0.6, 2.16, false);
    }
    return car;
  }
  return {
    make,
    dispose() {
      geos.forEach((x) => x.dispose());
      mats.forEach((x) => x.dispose());
    },
  };
}

interface Agent {
  kind: 'car' | 'bike';
  /** +1 goes the way the rider goes, -1 comes towards the rider. */
  dir: 1 | -1;
  d: number;
  speed: number;
  lateral: number;
  object: THREE.Object3D;
  cyclist?: Cyclist;
  /** Moves a cyclist of the new kind, and a cadence of their own. */
  drive?: RiderDrive;
  vary: number;
  wheel: number;
}

/** The lanes for a side of the road: mirrored when traffic keeps left. */
export function lanes(drive: DriveSide): { rider: number; oncomingCar: number; oncomingBike: number; sameBike: number } {
  const s = sideSign(drive);
  return { rider: 1.5 * s, oncomingCar: LANE_ONCOMING_CAR * s, oncomingBike: LANE_ONCOMING_BIKE * s, sameBike: LANE_SAME_BIKE * s };
}

export interface TrafficOptions {
  cars?: number;
  oncomingBikes?: number;
  passingBikes?: number;
  /** Where in front of the rider new traffic appears, m. */
  spawnAhead?: [number, number];
  /** Which side traffic keeps to. Right unless said otherwise. */
  drive?: DriveSide;
  /** Lamps lit by the scene. */
  lit?: boolean;
  /** Makes the cyclists, at this scale. The old, plain ones unless given. */
  bike?: (hex: string, scale: number) => Cyclist;
  /** Called with each car and cyclist made. */
  onAdd?: (object: THREE.Object3D, kind: 'car' | 'bike') => void;
}

export interface Traffic {
  /** Move everything `dt` seconds on; `riderD` is the rider's distance along the route, m. */
  update(dt: number, riderD: number): void;
  readonly count: number;
  dispose(): void;
}

export function createTraffic(scene: THREE.Scene, cl: Centerline, seed: number, riderD0: number, opts: TrafficOptions = {}): Traffic {
  const { cars = 4, oncomingBikes = 3, passingBikes = 3, spawnAhead = [220, 900], drive = 'right', lit = false, bike, onAdd } = opts;
  let s = (seed * 2654435761) % 2147483647 || 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const between = (a: number, b: number) => a + rnd() * (b - a);
  const kit = createCarKit(lit);
  const agents: Agent[] = [];
  const cyclists: Cyclist[] = [];

  const add = (kind: Agent['kind'], dir: 1 | -1): void => {
    let object: THREE.Object3D, cyclist: Cyclist | undefined, lateral: number, speed: number;
    if (kind === 'car') {
      object = kit.make(CAR_COLORS[Math.floor(rnd() * CAR_COLORS.length)]!);
      lateral = lanes(drive).oncomingCar;
      speed = between(11, 17);
    } else {
      cyclist = (bike ?? createCyclist)(BIKE_COLORS[Math.floor(rnd() * BIKE_COLORS.length)]!, BIKE_SCALE);
      cyclists.push(cyclist);
      object = cyclist.group;
      lateral = dir < 0 ? lanes(drive).oncomingBike : lanes(drive).sameBike;
      if (bike) lateral = Math.sign(lateral) * Math.min(Math.abs(lateral), BIKE_MAX_LATERAL);
      speed = between(5, 9);
    }
    object.rotation.order = 'YXZ';
    scene.add(object);
    onAdd?.(object, kind);
    // Same-direction cyclists start on both sides of the rider so some pass and some get passed.
    const d = dir > 0 ? riderD0 + between(-60, 160) : riderD0 + between(spawnAhead[0], spawnAhead[1]);
    const habits = riderHabits(`traffic ${agents.length}`);
    agents.push({ kind, dir, d, speed, lateral, object, cyclist, wheel: 0, vary: habits.vary, ...(bike && cyclist ? { drive: new RiderDrive(cyclist, habits.phase) } : {}) });
  };
  for (let i = 0; i < cars; i++) add('car', -1);
  for (let i = 0; i < oncomingBikes; i++) add('bike', -1);
  for (let i = 0; i < passingBikes; i++) add('bike', 1);

  const p: RoadPoint = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
  const q: RoadPoint = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
  const lo: RoadPoint = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
  const hi: RoadPoint = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };

  return {
    count: agents.length,
    update(dt, riderD) {
      for (const a of agents) {
        a.d += a.dir * a.speed * dt;
        if (a.dir < 0 && a.d < riderD - 70) a.d = riderD + between(spawnAhead[0], spawnAhead[1]);
        // A same-way cyclist that fell far behind or got far ahead comes round again.
        else if (a.dir > 0 && a.d < riderD - 150) a.d = riderD + between(200, 600);
        else if (a.dir > 0 && a.d > riderD + 650) a.d = riderD - between(25, 70);
        a.wheel += wheelAngleFor(a.speed * dt);
        const onRoute = a.d > 0 && a.d < cl.totalDistance - 1;
        a.object.visible = onRoute;
        if (!onRoute) continue;
        roadOffset(cl, a.d, a.lateral, p);
        roadAt(cl, a.d, q);
        if (a.drive) {
          const f = footing(cl, a.d, a.lateral, a.dir, BIKE_SCALE);
          a.object.position.set(p.x, f.y, p.z);
          a.object.rotation.y = headingY(q) + (a.dir < 0 ? Math.PI : 0);
          a.object.rotation.x = f.pitch;
          a.drive.step({ dt, metres: a.speed * dt, speed: a.speed, rpm: cadenceFor(a.speed, f.grade, a.vary), grade: f.grade, turn: f.turn });
          continue;
        }
        const pitch = Math.atan2((roadAt(cl, a.d + 2, hi).y - roadAt(cl, Math.max(0, a.d - 2), lo).y) * a.dir, 4);
        a.object.position.set(p.x, p.y, p.z);
        a.object.rotation.y = headingY(q) + (a.dir < 0 ? Math.PI : 0);
        a.object.rotation.x = pitch;
        a.cyclist?.pedal(a.wheel);
      }
    },
    dispose() {
      for (const a of agents) scene.remove(a.object);
      cyclists.forEach((c) => c.dispose());
      kit.dispose();
    },
  };
}
