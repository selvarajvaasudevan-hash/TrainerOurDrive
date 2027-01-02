import * as THREE from 'three';

/** Low-poly cyclists and the sky for the street view. Plain three.js objects, no DOM. */

const WHEEL_R = 0.34;
const TIRE_TUBE_R = 0.032;
const GEAR = 2.6;
const THIGH = 0.42;
const SHIN = 0.44;
const CRANK = 0.17;

const UP = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();

/** A thin cylinder that can be re-aimed between two points each frame. */
class Segment {
  readonly mesh: THREE.Mesh;
  constructor(parent: THREE.Object3D, material: THREE.Material, radius: number, private readonly sides = 6) {
    this.mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 1, this.sides), material);
    this.mesh.castShadow = true;
    parent.add(this.mesh);
  }
  set(a: THREE.Vector3, b: THREE.Vector3): void {
    tmpDir.subVectors(b, a);
    const len = tmpDir.length();
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    this.mesh.scale.set(1, Math.max(len, 1e-4), 1);
    this.mesh.quaternion.setFromUnitVectors(UP, tmpDir.divideScalar(len || 1));
  }
}

export interface Cyclist {
  group: THREE.Group;
  /**
   * Turn the wheels and cranks for a wheel angle in radians. The cyclists of streetRiderModel.ts take the
   * angle of their cranks, and how hard they push (0 to 1), by themselves; these gear them to the wheel.
   */
  pedal(wheelAngle: number, crankAngle?: number, effort?: number): void;
  /** stand: 0 seated .. 1 out of the saddle; tuck: 0 upright .. 1 low over the bars. Takes effect on the next pedal(). */
  setPose(stand: number, tuck: number): void;
  /** Lean into a bend (positive to the left) and turn the bars, rad. Only the cyclists of streetRiderModel.ts do. */
  bank?(lean: number, steer: number): void;
  dispose(): void;
}

const mat = (hex: string) => new THREE.MeshLambertMaterial({ color: hex });

/** The wheel turns by distance: one revolution per circumference. */
export const wheelAngleFor = (metres: number): number => metres / WHEEL_R;

export function createCyclist(shirtHex: string, scale = 1.3): Cyclist {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(scale);
  // The tyres are rings of tube radius TIRE_TUBE_R around the rim: stand them on the ground, not half a tube into it.
  body.position.y = TIRE_TUBE_R * scale;
  group.add(body);
  const materials: THREE.Material[] = [];
  const m = (hex: string) => {
    const x = mat(hex);
    materials.push(x);
    return x;
  };
  const frameM = m('#2b2f3a'), tireM = m('#15171c'), skinM = m('#c98a5e'), shirtM = m(shirtHex), shortsM = m('#232733'), shoeM = m('#f2f2f2'), hubM = m('#a9adb5');
  const geos: THREE.BufferGeometry[] = [];

  // Wheels: a torus ring, a hub and three spokes that spin with it.
  const wheelRing = new THREE.TorusGeometry(WHEEL_R, TIRE_TUBE_R, 6, 20);
  const spoke = new THREE.BoxGeometry(0.012, WHEEL_R * 2 - 0.04, 0.012);
  const hub = new THREE.SphereGeometry(0.045, 6, 4);
  geos.push(wheelRing, spoke, hub);
  const wheels: THREE.Group[] = [];
  for (const z of [0.52, -0.52]) {
    const w = new THREE.Group();
    w.position.set(0, WHEEL_R, z);
    const ring = new THREE.Mesh(wheelRing, tireM);
    ring.rotation.y = Math.PI / 2;
    ring.castShadow = true;
    w.add(ring);
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Mesh(spoke, hubM);
      s.rotation.x = (i * Math.PI) / 3;
      w.add(s);
    }
    w.add(new THREE.Mesh(hub, hubM));
    body.add(w);
    wheels.push(w);
  }

  // Frame, fork, bars and saddle (fixed points).
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const bb = V(0, 0.3, 0.1), seat = V(0, 0.8, 0.24), head = V(0, 0.76, -0.4), rearHub = V(0, WHEEL_R, 0.52), frontHub = V(0, WHEEL_R, -0.52), bars = V(0, 0.86, -0.44);
  const fixed: [THREE.Vector3, THREE.Vector3][] = [[bb, seat], [seat, head], [bb, head], [bb, rearHub], [seat, rearHub], [head, frontHub], [head, bars]];
  for (const [a, b] of fixed) new Segment(body, frameM, 0.022).set(a, b);
  const saddle = new THREE.BoxGeometry(0.1, 0.04, 0.26);
  geos.push(saddle);
  const saddleMesh = new THREE.Mesh(saddle, frameM);
  saddleMesh.position.set(0, 0.82, 0.26);
  body.add(saddleMesh);

  // Rider: torso, head with helmet, arms to the bars, legs on the pedals.
  // Everything that moves with the pose is placed in `place()`.
  const TORSO = 0.516, ARM = 0.31;
  const torso = new Segment(body, shirtM, 0.115, 7);
  const headGeo = new THREE.SphereGeometry(0.115, 8, 6), helmetGeo = new THREE.SphereGeometry(0.135, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.62);
  geos.push(headGeo, helmetGeo);
  const headMesh = new THREE.Mesh(headGeo, skinM);
  headMesh.castShadow = true;
  const helmet = new THREE.Mesh(helmetGeo, shirtM);
  helmet.castShadow = true;
  body.add(headMesh, helmet);
  const arms = [-1, 1].map((side) => ({
    side,
    upper: new Segment(body, shirtM, 0.04),
    lower: new Segment(body, skinM, 0.035),
    hand: V(side * 0.114, 0.86, -0.44),
  }));
  const legs = [-0.1, 0.1].map((x, i) => ({
    x,
    phase: i * Math.PI,
    thigh: new Segment(body, shortsM, 0.06),
    shin: new Segment(body, skinM, 0.045),
    foot: new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.24), shoeM),
  }));
  for (const l of legs) {
    geos.push(l.foot.geometry);
    body.add(l.foot);
  }

  // stand: 0 seated .. 1 out of the saddle. tuck: 0 upright .. 1 low over the bars.
  const pose = { stand: 0, tuck: 0 };
  const hipV = V(0, 0.9, 0.26), shV = V(0, 1.27, -0.1), elbow = V(0, 0, 0), shArm = V(0, 0, 0);
  const place = (): void => {
    const { stand, tuck } = pose;
    hipV.set(0, 0.9 + 0.07 * stand, 0.26 - 0.1 * stand);
    const th = ((45 + 12 * stand - 20 * tuck) * Math.PI) / 180;
    shV.set(0, hipV.y + TORSO * Math.sin(th), hipV.z - TORSO * Math.cos(th));
    torso.set(hipV, shV);
    headMesh.position.set(0, shV.y + 0.15 - 0.04 * tuck, shV.z - 0.1);
    helmet.position.set(0, headMesh.position.y + 0.03, headMesh.position.z);
    for (const a of arms) {
      shArm.set(a.side * 0.133, shV.y - 0.02, shV.z);
      const dist = Math.min(shArm.distanceTo(a.hand), ARM * 2 - 0.01);
      const h = Math.sqrt(Math.max(ARM * ARM - (dist / 2) * (dist / 2), 0));
      elbow.addVectors(shArm, a.hand).multiplyScalar(0.5);
      elbow.x += a.side * 0.85 * h;
      elbow.y -= 0.5 * h;
      a.upper.set(shArm, elbow);
      a.lower.set(elbow, a.hand);
    }
  };

  const footP = V(0, 0, 0), knee = V(0, 0, 0), ankle = V(0, 0, 0), hipL = V(0, 0, 0);
  const pedal = (wheelAngle: number): void => {
    for (const w of wheels) w.rotation.x = wheelAngle;
    const crank = wheelAngle / GEAR;
    place();
    // Out of the saddle the bike rocks from side to side with each pedal stroke.
    body.rotation.z = Math.sin(crank) * pose.stand * (0.07 + 0.06 * pose.tuck);
    for (const l of legs) {
      const a = crank + l.phase;
      footP.set(l.x, bb.y - Math.sin(a) * CRANK, bb.z + Math.cos(a) * CRANK);
      hipL.set(l.x, hipV.y, hipV.z);
      // Two-bone leg: the knee bends forward.
      const dy = footP.y - hipL.y, dz = footP.z - hipL.z;
      const dist = Math.min(Math.hypot(dy, dz), THIGH + SHIN - 0.01);
      const along = (THIGH * THIGH - SHIN * SHIN + dist * dist) / (2 * dist);
      const h = Math.sqrt(Math.max(THIGH * THIGH - along * along, 0));
      const uy = dy / (dist || 1), uz = dz / (dist || 1);
      // Step `along` toward the foot, then `h` sideways in the y-z plane, to the side that points forward (-z).
      knee.set(l.x, hipL.y + uy * along - uz * h, hipL.z + uz * along + uy * h);
      ankle.copy(footP);
      l.thigh.set(hipL, knee);
      l.shin.set(knee, ankle);
      l.foot.position.set(l.x, footP.y - 0.03, footP.z - 0.04);
    }
  };
  pedal(0);

  return {
    group,
    pedal,
    setPose(stand: number, tuck: number) {
      pose.stand = Math.min(1, Math.max(0, stand));
      pose.tuck = Math.min(1, Math.max(0, tuck));
    },
    dispose() {
      geos.forEach((g) => g.dispose());
      materials.forEach((x) => x.dispose());
      group.traverse((o) => {
        if (o instanceof THREE.Mesh && o.geometry instanceof THREE.CylinderGeometry) o.geometry.dispose();
      });
    },
  };
}

// ---- sky ----

export const HORIZON_COLOR = '#d6ecf9';
const ZENITH_COLOR = '#5aa9e2';

export interface Sky {
  group: THREE.Group;
  dispose(): void;
}

/** A gradient dome with a few flat-bottomed clouds. Move `group` to the camera each frame. */
export function createSky(seed = 3): Sky {
  const group = new THREE.Group();
  const R = 900;
  const dome = new THREE.SphereGeometry(R, 24, 14);
  const top = new THREE.Color(ZENITH_COLOR), low = new THREE.Color(HORIZON_COLOR);
  const colors: number[] = [];
  const p = dome.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const t = Math.min(1, Math.max(0, p.getY(i) / R));
    const c = low.clone().lerp(top, Math.pow(t, 0.7));
    colors.push(c.r, c.g, c.b);
  }
  dome.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
  const domeMesh = new THREE.Mesh(dome, domeMat);
  domeMesh.renderOrder = -10;
  group.add(domeMesh);

  const puff = new THREE.IcosahedronGeometry(1, 1);
  const cloudMat = new THREE.MeshBasicMaterial({ color: '#ffffff', fog: false });
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 16; i++) {
    const cloud = new THREE.Group();
    const parts = 3 + Math.floor(rnd() * 3);
    for (let k = 0; k < parts; k++) {
      const mesh = new THREE.Mesh(puff, cloudMat);
      const r = 16 + rnd() * 18;
      mesh.position.set((k - parts / 2) * 22 + rnd() * 8, rnd() * 8, rnd() * 10);
      mesh.scale.set(r * 1.5, r * 0.75, r);
      cloud.add(mesh);
    }
    const a = rnd() * Math.PI * 2, d = 380 + rnd() * 380;
    cloud.position.set(Math.cos(a) * d, 120 + rnd() * 140, Math.sin(a) * d);
    cloud.rotation.y = rnd() * Math.PI;
    group.add(cloud);
  }
  return {
    group,
    dispose() {
      dome.dispose();
      domeMat.dispose();
      puff.dispose();
      cloudMat.dispose();
    },
  };
}
