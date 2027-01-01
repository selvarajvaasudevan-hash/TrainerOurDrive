import * as THREE from 'three';
import { type Centerline, bendLimits, roadOffset } from './streetGeo';
import type { DriveSide } from '@/osm/region';
import { sideSign } from '@/osm/region';
import { KERB_FACE, SURFACE, alongOrigin, surfaceV } from './streetSurface';
import type { Building } from './streetTiles';

/**
 * The street-view world, built in chunks along the road. Everything here is plain
 * geometry (no scene, no canvas), so it can be built and tested without a browser.
 */

export const CHUNK_M = 200;

export const ROAD_HALF_WIDTH = 3.5;
export const SIDEWALK_WIDTH = 2.4;
const SIDEWALK_OUTER = ROAD_HALF_WIDTH + SIDEWALK_WIDTH;
const GROUND_REACH = 150;
export const KERB_HEIGHT = 0.13;
/** Buildings closer than this to the road centre line are left out (they'd sit on the road). */
export const BUILDING_CLEARANCE_M = 5.2;
const BUILDING_REACH_M = 130;
const POLE_SPACING_M = 36;
const WALL_TILE_M = 3;

export const PALETTE = {
  asphalt: '#4b505c',
  roadLine: '#efede4',
  sidewalk: '#cfcac0',
  kerb: '#b4b0a6',
  ground: '#a7c48a',
  groundFar: '#97b779',
  walls: ['#f2cf6e', '#ec9d82', '#a6d3b4', '#a8c3d8', '#f1e4cc', '#e58a68', '#9ccfcf', '#e9b8c4'],
  crowns: ['#5aa65a', '#4c9a55', '#78b24f', '#3f8f55'],
  trunk: '#7a5a3a',
  pole: '#8b8a84',
  wire: '#2b2b2b',
} as const;

const colorCache = new Map<string, THREE.Color>();
export const col = (hex: string): THREE.Color => {
  let c = colorCache.get(hex);
  if (!c) colorCache.set(hex, (c = new THREE.Color(hex)));
  return c;
};

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Collects triangles into one geometry. */
export class Builder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly col: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  vert(x: number, y: number, z: number, c: THREE.Color, u = 0, v = 0): number {
    this.pos.push(x, y, z);
    this.nor.push(0, 1, 0);
    this.col.push(c.r, c.g, c.b);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  /** Add a triangle that faces the way `nx,ny,nz` says (flipped if it was wound the other way). */
  tri(a: number, b: number, c: number, nx: number, ny: number, nz: number): void {
    const p = this.pos;
    const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    const flip = fx * nx + fy * ny + fz * nz < 0;
    for (const v of [a, b, c]) {
      this.nor[v * 3] = nx;
      this.nor[v * 3 + 1] = ny;
      this.nor[v * 3 + 2] = nz;
    }
    if (flip) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number, nx: number, ny: number, nz: number): void {
    this.tri(a, b, c, nx, ny, nz);
    this.tri(a, c, d, nx, ny, nz);
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  /** Append a three.js geometry, moved by `m`, in one flat colour. */
  addGeometry(geo: THREE.BufferGeometry, m: THREE.Matrix4, c: THREE.Color): void {
    const g = geo.clone().applyMatrix4(m);
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const base = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(c.r, c.g, c.b);
      this.uv.push(0, 0);
    }
    const index = g.getIndex();
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    g.dispose();
  }

  toGeometry(): THREE.BufferGeometry | null {
    if (this.empty) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

export interface ChunkGeometry {
  /** Road, markings, kerbs, sidewalks and grass: receives shadows. */
  ground: THREE.BufferGeometry | null;
  /** Building walls (textured with windows). */
  walls: THREE.BufferGeometry | null;
  roofs: THREE.BufferGeometry | null;
  /** Trees and poles. */
  props: THREE.BufferGeometry | null;
  /** Overhead wires, as line segments. */
  wires: THREE.BufferGeometry | null;
  counts: { buildings: number; trees: number; poles: number; skipped: number };
}

/** Distance from (px, pz) to the nearest road centre-line sample in [i0, i1]. */
export function distToRoad(cl: Centerline, i0: number, i1: number, px: number, pz: number): { d: number; i: number } {
  let best = Infinity;
  let bi = i0;
  for (let i = i0; i <= i1; i++) {
    const dx = cl.x[i]! - px, dz = cl.z[i]! - pz;
    const d = dx * dx + dz * dz;
    if (d < best) {
      best = d;
      bi = i;
    }
  }
  return { d: Math.sqrt(best), i: bi };
}

export function pointInRing(ring: [number, number][], px: number, pz: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!, [xj, zj] = ring[j]!;
    if (zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** True when no part of the outline comes within `clear` metres of the road. */
export function clearOfRoad(cl: Centerline, i0: number, i1: number, ring: [number, number][], clear: number): boolean {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.min(40, Math.ceil(len / 2.5)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      if (distToRoad(cl, i0, i1, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t).d < clear) return false;
    }
  }
  return true;
}

/**
 * Build the world for the stretch of road from `d0` to `d1` metres.
 * `buildings` is whatever has been loaded for that area (may be empty).
 */
export function buildChunk(cl: Centerline, d0: number, d1: number, buildings: Building[], seed: number, drive: DriveSide = 'right'): ChunkGeometry {
  const i0 = Math.max(0, Math.floor(d0 / cl.step));
  const i1 = Math.min(cl.n - 1, Math.ceil(d1 / cl.step));
  const ground = new Builder(), walls = new Builder(), roofs = new Builder(), props = new Builder();
  const wires: number[] = [];
  const counts = { buildings: 0, trees: 0, poles: 0, skipped: 0 };

  // ---- road, kerbs, sidewalks, grass: strips along the road ----
  const caps = bendLimits(cl, i0, i1);
  const at = (i: number, lateral0: number, yOff: number): [number, number, number] => {
    const k = Math.min(i1 - i0, Math.max(0, i - i0));
    const lateral = lateral0 > 0 ? Math.min(lateral0, caps.right[k]!) : Math.max(lateral0, -caps.left[k]!);
    return [cl.x[i]! - cl.tz[i]! * lateral, cl.y[i]! + yOff, cl.z[i]! + cl.tx[i]! * lateral];
  };
  const along0 = alongOrigin(d0);
  /** `v0` and `v1` say what the strip is made of (see streetSurface.ts) at its two edges. */
  const strip = (l0: number, l1: number, yOff: number, color: (i: number) => THREE.Color, v0: number, v1 = v0): void => {
    for (let i = i0; i < i1; i++) {
      const c = color(i);
      const a = at(i, l0, yOff), b = at(i, l1, yOff), e = at(i + 1, l1, yOff), f = at(i + 1, l0, yOff);
      const u0 = i * cl.step - along0, u1 = u0 + cl.step;
      ground.quad(ground.vert(...a, c, u0, v0), ground.vert(...b, c, u0, v1), ground.vert(...e, c, u1, v1), ground.vert(...f, c, u1, v0), 0, 1, 0);
    }
  };
  const flat = (hex: string) => {
    const c = col(hex);
    return () => c;
  };
  // Grass (two shades, a little darker further out) on both sides.
  for (const side of [-1, 1] as const) {
    const near = side * (SIDEWALK_OUTER - 0.05), mid = side * 28, far = side * GROUND_REACH;
    for (let i = i0; i < i1; i++) {
      const cNear = col(PALETTE.ground), cFar = col(PALETTE.groundFar);
      const p0 = at(i, near, -0.03), p1 = at(i, mid, -0.03), p2 = at(i, far, -0.03);
      const q0 = at(i + 1, near, -0.03), q1 = at(i + 1, mid, -0.03), q2 = at(i + 1, far, -0.03);
      ground.quad(ground.vert(...p0, cNear), ground.vert(...p1, cNear), ground.vert(...q1, cNear), ground.vert(...q0, cNear), 0, 1, 0);
      ground.quad(ground.vert(...p1, cNear), ground.vert(...p2, cFar), ground.vert(...q2, cFar), ground.vert(...q1, cNear), 0, 1, 0);
    }
  }
  // Base slab under road + sidewalks so nothing can show through hairline seams.
  strip(-SIDEWALK_OUTER, SIDEWALK_OUTER, -0.02, flat(PALETTE.asphalt), surfaceV(SURFACE.plain));
  // Vertical kerb risers (both faces) closing the step between road and kerb.
  for (const side of [-1, 1] as const) {
    const l = side * ROAD_HALF_WIDTH;
    for (let i = i0; i < i1; i++) {
      const c = col(PALETTE.kerb);
      const a = at(i, l, 0), b = at(i, l, KERB_HEIGHT), e = at(i + 1, l, KERB_HEIGHT), f = at(i + 1, l, 0);
      const nx = -cl.tz[i]! * -side, nz = cl.tx[i]! * -side;
      const u0 = i * cl.step - along0, u1 = u0 + cl.step, v = surfaceV(SURFACE.kerb, KERB_FACE);
      ground.quad(ground.vert(...a, c, u0, v), ground.vert(...b, c, u0, v), ground.vert(...e, c, u1, v), ground.vert(...f, c, u1, v), nx, 0, nz);
    }
  }
  const paved = [surfaceV(SURFACE.sidewalk, 0), surfaceV(SURFACE.sidewalk, SIDEWALK_WIDTH - 0.3)] as const;
  const kerb = [surfaceV(SURFACE.kerb, 0), surfaceV(SURFACE.kerb, 0.3)] as const;
  strip(-SIDEWALK_OUTER, -ROAD_HALF_WIDTH - 0.3, KERB_HEIGHT, flat(PALETTE.sidewalk), paved[1], paved[0]);
  strip(ROAD_HALF_WIDTH + 0.3, SIDEWALK_OUTER, KERB_HEIGHT, flat(PALETTE.sidewalk), ...paved);
  strip(-ROAD_HALF_WIDTH - 0.3, -ROAD_HALF_WIDTH, KERB_HEIGHT, flat(PALETTE.kerb), kerb[1], kerb[0]);
  strip(ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + 0.3, KERB_HEIGHT, flat(PALETTE.kerb), ...kerb);
  strip(-ROAD_HALF_WIDTH, ROAD_HALF_WIDTH, 0, flat(PALETTE.asphalt), surfaceV(SURFACE.road, 0), surfaceV(SURFACE.road, 2));
  // Edge lines.
  strip(-ROAD_HALF_WIDTH + 0.25, -ROAD_HALF_WIDTH + 0.4, 0.015, flat(PALETTE.roadLine), surfaceV(SURFACE.paint));
  strip(ROAD_HALF_WIDTH - 0.4, ROAD_HALF_WIDTH - 0.25, 0.015, flat(PALETTE.roadLine), surfaceV(SURFACE.paint));
  // Centre dashes: 4 m on, 5 m off, laid to the same grid for every chunk so they line up.
  const dash = col(PALETTE.roadLine);
  for (let d = Math.ceil(d0 / 9) * 9; d < Math.min(d1, cl.totalDistance - 4); d += 9) {
    const a = roadOffset(cl, d, -0.09), b = roadOffset(cl, d, 0.09), c = roadOffset(cl, d + 4, 0.09), e = roadOffset(cl, d + 4, -0.09);
    const v = (p: { x: number; y: number; z: number }) => ground.vert(p.x, p.y + 0.02, p.z, dash, 0, surfaceV(SURFACE.paint));
    ground.quad(v(a), v(b), v(c), v(e), 0, 1, 0);
  }

  // ---- buildings ----
  const kept: Building[] = [];
  const near0 = Math.max(0, i0 - 12), near1 = Math.min(cl.n - 1, i1 + 12);
  for (const b of buildings) {
    let cx = 0, cz = 0;
    for (const p of b.ring) {
      cx += p[0];
      cz += p[1];
    }
    cx /= b.ring.length;
    cz /= b.ring.length;
    const nearest = distToRoad(cl, i0, i1, cx, cz);
    // Only buildings whose middle falls beside this chunk, so none is built twice.
    if (nearest.i < i0 || nearest.i > i1 || (nearest.i === i1 && i1 < cl.n - 1)) continue;
    if (nearest.d > BUILDING_REACH_M) continue;
    if (!clearOfRoad(cl, near0, near1, b.ring, BUILDING_CLEARANCE_M)) {
      counts.skipped++;
      continue;
    }
    kept.push(b);
    const gy = cl.y[nearest.i]!;
    const base = gy - 2.5;
    const top = gy + Math.max(b.height, 3);
    const bottom = b.minHeight > 0 ? gy + b.minHeight : base;
    const hue = PALETTE.walls[hashString(b.key) % PALETTE.walls.length]!;
    const wall = col(hue);
    const roofC = wall.clone().multiplyScalar(0.78);
    // Walls.
    let along = 0;
    for (let k = 0; k < b.ring.length; k++) {
      const [ax, az] = b.ring[k]!, [bx, bz] = b.ring[(k + 1) % b.ring.length]!;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      let nx = (bz - az) / len, nz = -(bx - ax) / len;
      if (((ax + bx) / 2 - cx) * nx + ((az + bz) / 2 - cz) * nz < 0) {
        nx = -nx;
        nz = -nz;
      }
      const u0 = along / WALL_TILE_M, u1 = (along + len) / WALL_TILE_M;
      const v0 = (bottom - gy) / WALL_TILE_M, v1 = (top - gy) / WALL_TILE_M;
      walls.quad(walls.vert(ax, bottom, az, wall, u0, v0), walls.vert(bx, bottom, bz, wall, u1, v0), walls.vert(bx, top, bz, wall, u1, v1), walls.vert(ax, top, az, wall, u0, v1), nx, 0, nz);
      along += len;
    }
    // Roof.
    const contour = b.ring.map((p) => new THREE.Vector2(p[0], p[1]));
    const faces = THREE.ShapeUtils.triangulateShape(contour, []);
    const rv = b.ring.map((p) => roofs.vert(p[0], top, p[1], roofC));
    for (const f of faces) roofs.tri(rv[f[0]!]!, rv[f[1]!]!, rv[f[2]!]!, 0, 1, 0);
    counts.buildings++;
  }

  // ---- trees along both sides ----
  const rand = mulberry32(seed * 7919 + 17);
  const trunkGeo = new THREE.BoxGeometry(0.28, 1.9, 0.28);
  const crownGeo = new THREE.IcosahedronGeometry(1, 0);
  const m = new THREE.Matrix4(), s = new THREE.Matrix4();
  for (let d = Math.ceil(d0 / 11) * 11; d < Math.min(d1, cl.totalDistance); d += 11) {
    for (const side of [-1, 1] as const) {
      if (rand() > 0.55) continue;
      const lateral = side * (SIDEWALK_OUTER + 1.2 + rand() * 3.2);
      const p = roadOffset(cl, d + rand() * 6 - 3, lateral);
      if (kept.some((b) => pointInRing(b.ring, p.x, p.z))) continue;
      const size = 1.5 + rand() * 1.1;
      const crown = col(PALETTE.crowns[Math.floor(rand() * PALETTE.crowns.length)]!);
      const gy = p.y;
      props.addGeometry(trunkGeo, m.makeTranslation(p.x, gy + 0.95, p.z), col(PALETTE.trunk));
      props.addGeometry(crownGeo, m.makeTranslation(p.x, gy + 2.9 + size * 0.4, p.z).multiply(s.makeScale(size, size * 1.1, size)), crown);
      props.addGeometry(crownGeo, m.makeTranslation(p.x + 0.3, gy + 2.5 + size * 1.5, p.z - 0.2).multiply(s.makeScale(size * 0.65, size * 0.65, size * 0.65)), crown);
      counts.trees++;
    }
  }
  trunkGeo.dispose();
  crownGeo.dispose();

  // ---- utility poles on the right, with wires ----
  const poleGeo = new THREE.BoxGeometry(0.22, 7.2, 0.22);
  const armGeo = new THREE.BoxGeometry(0.14, 0.14, 2.2);
  // Poles stand on the side the traffic keeps to.
  const POLE_LATERAL = (SIDEWALK_OUTER + 0.5) * sideSign(drive);
  const WIRE_Y = 6.9;
  const k0 = Math.ceil(d0 / POLE_SPACING_M), k1 = Math.ceil(Math.min(d1, cl.totalDistance) / POLE_SPACING_M) - 1;
  for (let k = k0; k <= k1; k++) {
    const d = k * POLE_SPACING_M;
    const p = roadOffset(cl, d, POLE_LATERAL);
    props.addGeometry(poleGeo, m.makeTranslation(p.x, p.y + 3.6, p.z), col(PALETTE.pole));
    // The cross arm's long side is turned to lie across the road (its z axis onto the road's "right").
    const across = new THREE.Matrix4().makeRotationY(Math.atan2(-p.tz, p.tx));
    props.addGeometry(armGeo, m.makeTranslation(p.x, p.y + WIRE_Y + 0.1, p.z).multiply(across), col(PALETTE.pole));
    counts.poles++;
    if (d + POLE_SPACING_M <= cl.totalDistance) {
      for (const off of [-0.9, 0, 0.9]) {
        const a = roadOffset(cl, d, POLE_LATERAL + off), b = roadOffset(cl, d + POLE_SPACING_M, POLE_LATERAL + off);
        const sag = 0.7;
        let prev: [number, number, number] = [a.x, a.y + WIRE_Y, a.z];
        for (let s2 = 1; s2 <= 6; s2++) {
          const t = s2 / 6;
          const next: [number, number, number] = [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t + WIRE_Y - sag * 4 * t * (1 - t), a.z + (b.z - a.z) * t];
          wires.push(...prev, ...next);
          prev = next;
        }
      }
    }
  }
  poleGeo.dispose();
  armGeo.dispose();

  let wireGeo: THREE.BufferGeometry | null = null;
  if (wires.length) {
    wireGeo = new THREE.BufferGeometry();
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
  }
  return { ground: ground.toGeometry(), walls: walls.toGeometry(), roofs: roofs.toGeometry(), props: props.toGeometry(), wires: wireGeo, counts };
}

/** A small canvas with one window, repeated across building walls. */
export function createWindowTexture(): THREE.CanvasTexture {
  const size = 96;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, size, size);
  // Window
  g.fillStyle = '#243b55';
  g.fillRect(26, 22, 44, 52);
  g.fillStyle = '#35597d';
  g.fillRect(29, 25, 17, 46);
  g.fillRect(50, 25, 17, 46);
  // Sill and lintel
  g.fillStyle = '#e4e1d8';
  g.fillRect(22, 74, 52, 6);
  g.fillRect(22, 17, 52, 5);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
