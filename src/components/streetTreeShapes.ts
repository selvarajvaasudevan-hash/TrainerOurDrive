import * as THREE from 'three';
import { SPECIES, type Species } from '@/osm/species';

/**
 * The shapes of the street view's trees, palms, bushes and grass, made from a few formulas: no models,
 * no pictures. Each kind has a detailed shape for near ones and a plain one for the rest. Sizes are m,
 * the foot is at the origin.
 *
 * Every corner carries, besides its place and normal:
 *  - color: how light it is. The plant's own green multiplies it, so trunks have the green divided out.
 *  - uv.x: how much the wind moves it, 0 to 1.
 *  - uv.y: 1 on a trunk, whose thickness varies from tree to tree; 0 on leaves.
 */

/** The middle of the green every leaf keeps to: see LEAF_GREEN in streetLook.ts. */
export const BASE_LEAF = { h: 92 / 360, s: 0.4, l: 0.36 } as const;

type V = readonly [number, number, number];
const TAU = Math.PI * 2;

/** A number in 0..1 for corner `n`, always the same. */
const wobble = (n: number): number => {
  const s = Math.sin(n * 12.9898 + 4.1) * 43758.5453;
  return s - Math.floor(s);
};

class Shape {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly uv: number[] = [];
  private readonly leaf = new THREE.Color().setHSL(BASE_LEAF.h, BASE_LEAF.s, BASE_LEAF.l, THREE.SRGBColorSpace);

  point(p: V, n: V, light: number, sway: number): void {
    const l = Math.hypot(...n) || 1;
    this.pos.push(...p);
    this.nor.push(n[0] / l, n[1] / l, n[2] / l);
    this.col.push(light, light, light);
    this.uv.push(sway, 0);
  }

  /** A flat piece with its light and sway at each corner, turned so that its front is where its normals point. */
  face(corners: readonly [readonly [V, V, number, number], readonly [V, V, number, number], readonly [V, V, number, number]]): void {
    const [a, b, c] = corners, p = a[0], u = b[0].map((v, i) => v - p[i]!) as unknown as V, w = c[0].map((v, i) => v - p[i]!) as unknown as V;
    const f: V = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const n = [0, 1, 2].map((i) => a[1][i]! + b[1][i]! + c[1][i]!);
    for (const q of f[0] * n[0]! + f[1] * n[1]! + f[2] * n[2]! < 0 ? [a, c, b] : [a, b, c]) this.point(...q);
  }

  /** A trunk or limb along `path` (x, y, z, radius), open at both ends. */
  limb(path: readonly (readonly [number, number, number, number])[], sides: number, hex: string, sway: (y: number) => number): void {
    const c = new THREE.Color(hex), ring = (k: number, j: number): { p: V; n: V } => {
      const [x, y, z, r] = path[k]!, a = (j / sides) * TAU;
      return { p: [x + Math.cos(a) * r, y, z + Math.sin(a) * r], n: [Math.cos(a), 0.15, Math.sin(a)] };
    };
    const top = path[path.length - 1]![1];
    for (let k = 0; k + 1 < path.length; k++) for (let j = 0; j < sides; j++) {
      const a = ring(k, j), b = ring(k, j + 1), d = ring(k + 1, j), e = ring(k + 1, j + 1);
      for (const q of [a, d, b, b, d, e]) {
        // Darker towards the crown, which shades it.
        const shade = 1 - 0.35 * (q.p[1] / top);
        this.pos.push(...q.p);
        this.nor.push(...q.n);
        this.col.push((c.r / this.leaf.r) * shade, (c.g / this.leaf.g) * shade, (c.b / this.leaf.b) * shade);
        this.uv.push(sway(q.p[1]), 1);
      }
    }
  }

  /**
   * A clump of leaves: an uneven ball, lit as part of the whole crown round `mid` and darker low down.
   * `detail` 0 is 20 triangles, 1 is 80.
   */
  clump([cx, cy, cz]: V, rx: number, ry: number, detail: 0 | 1, crown: { mid: V; low: number; high: number }, seed: number): void {
    const g = new THREE.IcosahedronGeometry(1, detail), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // By its direction, so that the corners of neighbouring faces stay together.
      const out = 0.82 + 0.34 * wobble(Math.round(x * 40) + Math.round(y * 40) * 7.3 + Math.round(z * 40) * 3.7 + seed * 19.1);
      const q: V = [cx + x * out * rx, cy + y * out * ry, cz + z * out * rx];
      this.point(...this.leafy(q, [x, y, z], crown, 0.82 + 0.22 * out));
    }
    g.dispose();
  }

  /** Sprays of leaves that lie on a clump and stand a little off it, which break up its smooth faces and its outline. */
  sprays([cx, cy, cz]: V, rx: number, ry: number, many: number, size: number, crown: { mid: V; low: number; high: number }, seed: number): void {
    for (let k = 0; k < many; k++) {
      const up = 1 - (1.7 * (k + 0.5)) / many, a = k * 2.39996 + seed, flat = Math.sqrt(Math.max(0, 1 - up * up));
      const d: V = [Math.cos(a) * flat, up, Math.sin(a) * flat], side: V = [-Math.sin(a), 0, Math.cos(a)];
      const s = size * (0.75 + 0.5 * wobble(k + seed * 31)), at = (r: number, across: number, down: number): V =>
        [cx + d[0] * rx * r + side[0] * across, cy + d[1] * ry * r - down * flat, cz + d[2] * rx * r + side[2] * across];
      // Rooted inside the clump; the tip hangs over it.
      const l = at(0.86, s * 0.75, -s * 0.35), r = at(0.86, -s * 0.75, -s * 0.35), tip = at(1.1, 0, s * 0.55);
      const light = 0.9 + 0.28 * wobble(k * 3 + seed);
      this.face([this.leafy(l, d, crown, light * 0.94), this.leafy(r, d, crown, light * 0.94), this.leafy(tip, d, crown, light * 1.08)]);
    }
  }

  private leafy(q: V, n: V, crown: { mid: V; low: number; high: number }, light: number): [V, V, number, number] {
    const up = Math.min(1, Math.max(0, (q[1] - crown.low) / (crown.high - crown.low)));
    const m = [q[0] - crown.mid[0], (q[1] - crown.mid[1]) * 1.1, q[2] - crown.mid[2]] as const, l = Math.hypot(...m) || 1;
    return [q, [(m[0] / l) * 0.75 + n[0] * 0.55, (m[1] / l) * 0.75 + n[1] * 0.55, (m[2] / l) * 0.75 + n[2] * 0.55], (0.55 + 0.6 * up) * light, 0.3 + 0.7 * up];
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    return g;
  }
}

const BARK = '#8a7358', PALM_BARK = '#94806a';
/** The trunk of a leafy tree moves only a little, at the top. */
const still = (y: number) => Math.min(0.3, Math.max(0, y - 1) * 0.1);

function round(s: Shape, fine: boolean): void {
  const crown = { mid: [0, 3.5, 0] as V, low: 1.9, high: 5.4 };
  s.limb(fine ? [[0, 0, 0, 0.19], [0.05, 2.6, 0, 0.09]] : [[0, 0, 0, 0.17], [0.05, 2.5, 0, 0.1]], fine ? 6 : 3, BARK, still);
  if (!fine) {
    s.clump([0, 3.4, 0], 1.85, 1.6, 0, crown, 1);
    s.clump([0.5, 4.3, -0.35], 1.3, 1.15, 0, crown, 2);
    return;
  }
  s.clump([0.1, 3.35, 0], 1.55, 1.35, 1, crown, 1);
  s.clump([0.45, 4.3, -0.4], 1.15, 1.0, 1, crown, 2);
  s.clump([-0.95, 3.8, 0.45], 0.95, 0.85, 0, crown, 3);
  s.clump([0.6, 3.0, 1.0], 0.95, 0.75, 0, crown, 4);
  s.clump([-0.3, 2.95, -1.15], 0.95, 0.7, 0, crown, 5);
  s.sprays([0.1, 3.35, 0], 1.55, 1.35, 30, 0.42, crown, 1);
  s.sprays([0.45, 4.3, -0.4], 1.15, 1.0, 20, 0.36, crown, 2);
  s.sprays([-0.95, 3.8, 0.45], 0.95, 0.85, 12, 0.34, crown, 3);
}

function oval(s: Shape, fine: boolean): void {
  const crown = { mid: [0, 4.1, 0] as V, low: 1.8, high: 6.5 };
  s.limb(fine ? [[0, 0, 0, 0.18], [0, 0.5, 0, 0.13], [0.03, 2.6, 0, 0.08]] : [[0, 0, 0, 0.16], [0.03, 2.4, 0, 0.09]], fine ? 6 : 3, BARK, still);
  if (!fine) {
    s.clump([0, 3.5, 0], 1.4, 1.75, 0, crown, 6);
    s.clump([0.1, 5.1, 0], 1.0, 1.5, 0, crown, 7);
    return;
  }
  s.clump([0, 3.3, 0], 1.3, 1.45, 1, crown, 6);
  s.clump([0.12, 4.7, 0.05], 1.05, 1.35, 1, crown, 7);
  s.clump([-0.1, 5.8, -0.05], 0.62, 0.9, 0, crown, 8);
  s.clump([0.75, 3.7, 0.5], 0.7, 0.85, 0, crown, 9);
  s.clump([-0.7, 4.1, -0.45], 0.7, 0.85, 0, crown, 10);
  s.sprays([0, 3.3, 0], 1.3, 1.45, 28, 0.38, crown, 4);
  s.sprays([0.12, 4.7, 0.05], 1.05, 1.35, 24, 0.34, crown, 5);
  s.sprays([-0.1, 5.8, -0.05], 0.62, 0.9, 8, 0.28, crown, 6);
}

/** A spruce or fir: tiers of drooping boughs, each a cone with an uneven rim, and dark underneath. */
function conifer(s: Shape, fine: boolean): void {
  const tiers = fine ? 7 : 3, sides = fine ? 10 : 5, foot = 0.6, top = 7.2, high = top - foot;
  s.limb([[0, 0, 0, 0.17], [0, fine ? 1.8 : 1.4, 0, 0.12]], fine ? 6 : 3, '#7d6650', () => 0);
  for (let t = 0; t < tiers; t++) {
    const k = t / tiers, y0 = foot + high * k, tall = (high / tiers) * (fine ? 1.75 : 1.6), r = 1.75 * (1 - k) ** 0.85 + 0.12;
    const tip: V = [0, Math.min(top, y0 + tall), 0];
    const rim = (j: number): V => {
      const i = ((j % sides) + sides) % sides, a = (i / sides) * TAU + t * 0.9;
      // Every other bough is longer and hangs lower.
      const reach = r * (fine ? (i % 2 ? 0.74 : 1) * (0.92 + 0.16 * wobble(t * 17 + i)) : 1);
      return [Math.cos(a) * reach, y0 - (fine && i % 2 === 0 ? 0.16 : 0), Math.sin(a) * reach];
    };
    for (let j = 0; j < sides; j++) {
      const a = rim(j), b = rim(j + 1), low = 0.52 + 0.3 * k, sway = 0.15 + 0.6 * k;
      const out = (p: V): V => [p[0], r * 0.62, p[2]];
      s.face([[tip, [(a[0] + b[0]) / 2, r * 0.7, (a[2] + b[2]) / 2], low + 0.34, sway + 0.1], [b, out(b), low + 0.1, sway], [a, out(a), low + 0.1, sway]]);
      if (!fine) continue;
      const under: V = [0, y0 + 0.28, 0];
      s.face([[under, [0, -1, 0], 0.3, sway], [a, [a[0], -r, a[2]], 0.42, sway], [b, [b[0], -r, b[2]], 0.42, sway]]);
    }
  }
}

function bush(s: Shape, fine: boolean): void {
  const crown = { mid: [0, 0.35, 0] as V, low: -1.1, high: 1.3 };
  s.clump([0, 0.5, 0], 0.85, 0.72, 0, crown, 11);
  if (!fine) {
    s.clump([0.45, 0.4, 0.3], 0.6, 0.55, 0, crown, 12);
    return;
  }
  s.clump([0.5, 0.42, 0.3], 0.6, 0.55, 0, crown, 12);
  s.clump([-0.42, 0.45, -0.34], 0.62, 0.62, 0, crown, 13);
  s.sprays([0, 0.5, 0], 0.85, 0.72, 30, 0.3, crown, 7);
  s.sprays([0.5, 0.42, 0.3], 0.6, 0.55, 14, 0.24, crown, 12);
  s.sprays([-0.42, 0.45, -0.34], 0.62, 0.62, 14, 0.24, crown, 13);
}

/** A rain tree: forked low, with a wide, flat crown. */
function spreading(s: Shape, fine: boolean): void {
  const crown = { mid: [0, 3.7, 0] as V, low: 3.2, high: 5.7 };
  if (!fine) {
    s.limb([[0, 0, 0, 0.26], [0, 3.9, 0, 0.14]], 3, BARK, still);
    s.clump([0.3, 4.5, 0.2], 3.1, 1.05, 0, crown, 14);
    s.clump([-0.7, 5.0, -0.5], 1.9, 0.8, 0, crown, 15);
    return;
  }
  s.limb([[0, 0, 0, 0.32], [0, 0.6, 0, 0.23], [0.05, 2.0, 0, 0.2]], 6, BARK, still);
  for (const [x, z] of [[1.5, 0.5], [-1.2, 1.0], [-0.3, -1.5]] as const) s.limb([[0.05, 1.8, 0, 0.15], [x * 0.5, 2.9, z * 0.5, 0.11], [x, 4.2, z, 0.06]], 4, BARK, still);
  s.clump([0.1, 4.85, 0], 1.95, 1.05, 1, crown, 14);
  s.clump([1.75, 4.5, 0.6], 1.35, 0.8, 0, crown, 15);
  s.clump([-1.5, 4.55, 1.2], 1.4, 0.8, 0, crown, 16);
  s.clump([-0.5, 4.45, -1.8], 1.4, 0.8, 0, crown, 17);
  s.clump([1.2, 4.6, -1.3], 1.1, 0.6, 0, crown, 18);
  s.sprays([0.1, 4.85, 0], 1.95, 1.05, 30, 0.46, crown, 8);
  s.sprays([1.75, 4.5, 0.6], 1.35, 0.8, 10, 0.4, crown, 9);
  s.sprays([-1.5, 4.55, 1.2], 1.4, 0.8, 10, 0.4, crown, 10);
  s.sprays([-0.5, 4.45, -1.8], 1.4, 0.8, 10, 0.4, crown, 11);
}

/** Where the top of the curved trunk is, and how it gets there. */
const COCO_TOP: V = [0.75, 7.6, 0];
const cocoTrunk = (t: number): readonly [number, number, number, number] => [0.75 * t * t, 7.6 * t, 0, 0.19 - 0.09 * t + (t < 0.05 ? 0.08 : 0)];

/** A coconut palm: a slender trunk that curves, and long fronds that arch over and hang, each a comb of narrow leaflets. */
function coconut(s: Shape, fine: boolean): void {
  const steps = fine ? 6 : 2;
  s.limb(Array.from({ length: steps + 1 }, (_, k) => cocoTrunk(k / steps)), fine ? 6 : 3, PALM_BARK, (y) => 0.5 * (y / 7.6) ** 2);
  const many = fine ? 15 : 8, [tx, ty, tz] = COCO_TOP;
  for (let f = 0; f < many; f++) {
    const a = f * 2.39996, rise = fine ? 0.95 - 1.35 * ((f + 0.5) / many) : 0.45 - 0.5 * (f % 2), len = 2.95 * (0.88 + 0.2 * wobble(f + 3));
    const ca = Math.cos(a), sa = Math.sin(a);
    /** The midrib: out and up, then over and down. */
    const rib = (t: number): V => {
      const out = len * (t - 0.16 * t * t);
      return [tx + ca * out, ty + len * (rise * t - (0.62 + 0.25 * rise) * t * t), tz + sa * out];
    };
    const light = 0.72 + 0.34 * Math.max(0, Math.min(1, (rise + 0.4) / 1.35));
    if (!fine) {
      // Two flat pieces: out to the bend, and hanging from it.
      const w = 0.42, p0 = rib(0), p1 = rib(0.55), p2 = rib(1);
      const l: V = [p1[0] - sa * w, p1[1] - 0.1, p1[2] + ca * w], r: V = [p1[0] + sa * w, p1[1] - 0.1, p1[2] - ca * w];
      for (const [q, k] of [[p0, 0.9], [l, 1], [r, 1], [l, 1], [p2, 0.95], [r, 1]] as const) s.point(q, [ca * 0.35, 1, sa * 0.35], light * k, q === p0 ? 0.4 : 0.8);
      continue;
    }
    const leaflets = 8;
    for (let k = 0; k < leaflets; k++) {
      const t0 = 0.1 + (0.88 * k) / leaflets, t1 = t0 + 0.135, p0 = rib(t0), p1 = rib(Math.min(1, t1));
      // Long in the middle of the frond, short at both ends; swept forward and hanging.
      const long = 0.3 + 0.62 * Math.sin(Math.PI * Math.min(1, t0 * 0.92 + 0.1)) ** 0.7;
      for (const side of [-1, 1] as const) {
        const ox = -sa * side, oz = ca * side, tip = rib(Math.min(1.12, t0 + 0.2));
        const q: V = [tip[0] + ox * long, tip[1] - long * 0.55, tip[2] + oz * long];
        const n: V = [ox * 0.45 + ca * 0.2, 1, oz * 0.45 + sa * 0.2];
        s.point(p0, n, light * 0.86, 0.45 + 0.35 * t0);
        s.point(side > 0 ? p1 : q, n, light * (side > 0 ? 0.95 : 1.1), 0.5 + 0.5 * t0);
        s.point(side > 0 ? q : p1, n, light * (side > 0 ? 1.1 : 0.95), 0.5 + 0.5 * t0);
      }
    }
  }
}

/** A palmyra palm: a straight, stout trunk and a round head of broad leaves, each an open fan that droops at its edge. */
function palmyra(s: Shape, fine: boolean): void {
  const top = 7.4;
  s.limb(fine ? [[0, 0, 0, 0.28], [0, 0.7, 0, 0.18], [0.05, 4, 0, 0.15], [0, top + 0.32, 0, 0.13]] : [[0, 0, 0, 0.23], [0, top + 0.32, 0, 0.13]], fine ? 7 : 3, '#85745f', (y) => 0.25 * (y / top) ** 2);
  // In rings, so that the head is round from every side: how many leaves, how far up they point, how long their stalks are.
  // 17 leaves of 18 triangles near by, 8 of 3 from afar.
  const rings = fine ? [[4, 0.88, 0.42], [7, 0.36, 0.5], [6, -0.3, 0.6]] as const : [[3, 0.84, 0.15], [5, -0.05, 0.2]] as const, folds = fine ? 6 : 3, spread = fine ? 3.9 : 3;
  const leaves = rings.flatMap(([many, up, stalk], ring) => Array.from({ length: many }, (_, k) => ({ up, stalk, a: ((k + 0.3 * wobble(k + ring * 11)) / many) * TAU + ring * 0.7 })));
  for (const [f, { up: aim, stalk, a }] of leaves.entries()) {
    const up = aim + 0.16 * (wobble(f + 60) - 0.5), flat = Math.sqrt(1 - up * up), ca = Math.cos(a), sa = Math.sin(a);
    // Hung forward from where its stalk points, least at the top, and rolled a little, so that its face shows.
    const hang = 0.5 - 0.3 * Math.max(0, up), along = Math.cos(hang), fall = Math.sin(hang), roll = (wobble(f + 70) - 0.5) * 1.1, cr = Math.cos(roll), sr = Math.sin(roll);
    const d: V = [ca * flat, up, sa * flat], out: V = [up * ca, -flat, up * sa], across: V = [-sa, 0, ca];
    const ahead = d.map((v, i) => v * along + out[i]! * fall), low = out.map((v, i) => v * along - d[i]! * fall);
    const side = across.map((v, i) => v * cr + low[i]! * sr), under = low.map((v, i) => v * cr - across[i]! * sr);
    const light = (0.74 + 0.34 * (up * 0.5 + 0.5)) * (0.8 + 0.4 * wobble(f + 90)), size = (fine ? 1 : 1.2) * (0.93 + 0.14 * wobble(f + 80));
    for (let k = 0; k < folds; k++) {
      // Each fold of the fan is lit as one piece, in turn lighter and darker, like a pleat.
      const pleat = light * (k % 2 ? 0.8 : 1.08);
      const at = (edge: number, r: number, bright: number): void => {
        const e = ((k + edge) / folds - 0.5) * spread, c = Math.cos(e) * r * size, w = Math.sin(e) * r * size, sag = 0.3 * size * r * r;
        const q = [0, 1, 2].map((i) => d[i]! * stalk + ahead[i]! * c + side[i]! * w + under[i]! * sag) as unknown as V;
        s.point([q[0], top + 0.12 + q[1], q[2]], [q[0] * 0.6 - under[0]! * 0.3, 0.75 + q[1] * 0.3, q[2] * 0.6 - under[2]! * 0.3], pleat * bright, 0.3 + 0.4 * r);
      };
      if (!fine) {
        at(0, 0, 0.6), at(0, 1, 1.15), at(1, 1, 1.15);
        continue;
      }
      // Bent half way out: that is the droop.
      at(0, 0, 0.5), at(0, 0.55, 0.88), at(1, 0.55, 0.88);
      at(0, 0.55, 0.88), at(0, 1, 1.25), at(1, 1, 1.25);
      at(0, 0.55, 0.88), at(1, 1, 1.25), at(1, 0.55, 0.88);
    }
  }
}

const MAKE: Record<Species, (s: Shape, fine: boolean) => void> = {
  [SPECIES.round]: round,
  [SPECIES.oval]: oval,
  [SPECIES.conifer]: conifer,
  [SPECIES.bush]: bush,
  [SPECIES.coconut]: coconut,
  [SPECIES.palmyra]: palmyra,
  [SPECIES.spreading]: spreading,
};

/** One kind of tree, in detail (`fine`) or plain. */
export function createTreeShape(species: Species, fine: boolean): THREE.BufferGeometry {
  const s = new Shape();
  MAKE[species](s, fine);
  return s.geometry();
}

export const TUFT_BLADES = 5;

/**
 * A tuft of grass, 1 m high and to be scaled: single-triangle blades that lean out. All of a blade's corners
 * lie on its middle line; `side` says which way each goes, so that the shader can keep far blades wide enough to see.
 */
export function createTuftShape(): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], uv: number[] = [], side: number[] = [];
  for (let b = 0; b < TUFT_BLADES; b++) {
    const a = b * 2.39996, tall = 0.72 + 0.28 * wobble(b + 40), out = 0.3 + 0.35 * wobble(b + 50), turn = a + 1.2 + wobble(b + 60);
    const foot: V = [Math.cos(a) * 0.16, -0.05, Math.sin(a) * 0.16], tip: V = [Math.cos(a) * (0.16 + out), tall, Math.sin(a) * (0.16 + out)];
    for (const [p, k] of [[foot, -1], [foot, 1], [tip, 0]] as const) {
      pos.push(...p);
      // Lit like the ground it grows from.
      nor.push(0, 1, 0);
      const light = k === 0 ? 1.12 : 0.55;
      col.push(light, light, light);
      uv.push(k === 0 ? 1 : 0, 0);
      side.push(Math.cos(turn) * k, 0, Math.sin(turn) * k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('side', new THREE.Float32BufferAttribute(side, 3));
  return g;
}
