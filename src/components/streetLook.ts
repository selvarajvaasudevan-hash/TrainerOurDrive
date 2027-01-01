import * as THREE from 'three';
import {
  type Haze, type Quality, type TimeOfDay, QUALITY, TOD, farPlaneFor, fogDensity, hazeColor, snapToTexel, sunDirection,
} from './streetAtmosphere';
import { mulberry32 } from './streetWorld';

/** The street view's light, sky, haze and shadows. The numbers are in streetAtmosphere.ts. */

// ---- noise ----

const NOISE_SIZE = 256;

/** Soft noise in 0..1 that repeats without a seam. The same every time. */
export function noiseField(size = NOISE_SIZE, seed = 11): Float32Array {
  const out = new Float32Array(size * size);
  const rnd = mulberry32(seed);
  for (let cells = 4, amp = 1; cells <= 64; cells *= 2, amp *= 0.52) {
    const g = Float32Array.from({ length: cells * cells }, rnd);
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      const a = y0 * cells, b = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % cells;
        const top = g[a + x0]! + (g[a + x1]! - g[a + x0]!) * sx, low = g[b + x0]! + (g[b + x1]! - g[b + x0]!) * sx;
        out[y * size + x]! += (top + (low - top) * sy) * amp;
      }
    }
  }
  let min = Infinity, max = -Infinity;
  for (const v of out) (min = Math.min(min, v)), (max = Math.max(max, v));
  for (let i = 0; i < out.length; i++) out[i] = (out[i]! - min) / (max - min);
  return out;
}

/** How much a frame shines next to its glass. Near-black bars a pixel wide would shimmer along a whole street. */
const FRAME = 150;
/**
 * What shines in the window and shopfront pictures (createWindowTexture, createShopTexture): x, y, w, h in px
 * of 96 from the top left, and how much (255 is glass). Later ones go on top: first the frame, then its panes.
 */
export const WINDOW_GLASS = [[26, 22, 44, 52, FRAME], [29, 25, 17, 46, 255], [50, 25, 17, 46, 255]] as const;
export const SHOP_GLASS = [[6, 10, 84, 74, FRAME], [9, 13, 78, 62, 255]] as const;

/**
 * A picture of how much each part shines, 0 on the wall. A picture of its own, so that it can be blurred with distance like any other:
 * working out "is this glass?" from the colour of an already blurred window gave dots and broken edges.
 */
export function glassMask(panes: readonly (readonly [number, number, number, number, number])[], size = 96): Uint8Array {
  const data = new Uint8Array(size * size);
  // The first row of a data texture is the bottom one.
  for (const [x, y, w, h, shine] of panes) for (let j = y; j < y + h; j++) data.fill(shine, (size - 1 - j) * size + x, (size - 1 - j) * size + x + w);
  return data;
}

function createMaskTexture(panes: Parameters<typeof glassMask>[0], anisotropy: number): THREE.DataTexture {
  const t = new THREE.DataTexture(glassMask(panes), 96, 96, THREE.RedFormat);
  t.unpackAlignment = 1;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

function createNoiseTexture(): THREE.DataTexture {
  const f = noiseField();
  const data = new Uint8Array(f.length);
  for (let i = 0; i < f.length; i++) data[i] = Math.round(f[i]! * 255);
  // Plain numbers, not a picture: no colour space.
  const t = new THREE.DataTexture(data, NOISE_SIZE, NOISE_SIZE, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

// ---- shading put into the vertex colours ----

/** A number in 0..1 that varies smoothly over the ground; `scale` is the size of a patch, m. */
export function patch(x: number, z: number, scale: number, seed: number): number {
  const fx = x / scale, fz = z / scale, x0 = Math.floor(fx), z0 = Math.floor(fz);
  const at = (i: number, j: number) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const tx = fx - x0, tz = fz - z0, sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = at(x0, z0) + (at(x0 + 1, z0) - at(x0, z0)) * sx, b = at(x0, z0 + 1) + (at(x0 + 1, z0 + 1) - at(x0, z0 + 1)) * sx;
  return a + (b - a) * sz;
}

type Attr = THREE.BufferAttribute;
const scaleColor = (c: Attr, i: number, k: number) => c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);

/** Patches of slightly lighter and darker ground or roof. Goes by place, so chunks join without a seam. */
export function varyColors(geo: THREE.BufferGeometry, scale: number, amount: number, seed: number): void {
  const p = geo.getAttribute('position') as Attr, c = geo.getAttribute('color') as Attr;
  for (let i = 0; i < p.count; i++) scaleColor(c, i, 1 + (patch(p.getX(i), p.getZ(i), scale, seed) - 0.5) * 2 * amount);
}

/** Darkens the foot of every wall, as if less of the sky reached it. */
export function shadeWallBases(geo: THREE.BufferGeometry, foot = 0.62): void {
  const p = geo.getAttribute('position') as Attr, c = geo.getAttribute('color') as Attr, idx = geo.getIndex();
  const n = idx ? idx.count : p.count;
  const low = new Uint8Array(p.count);
  for (let t = 0; t < n; t += 3) {
    const v = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
    const y = v.map((i) => p.getY(i));
    const min = Math.min(...y), max = Math.max(...y);
    if (max - min < 1) continue;
    for (let k = 0; k < 3; k++) if (y[k]! - min < 0.5 * (max - min)) low[v[k]!] = 1;
  }
  for (let i = 0; i < p.count; i++) if (low[i]) scaleColor(c, i, foot);
}

const isLeaf = (c: Attr, i: number) => c.getY(i) > c.getX(i) * 1.15 && c.getY(i) > c.getZ(i) * 1.15;

/** Tree crowns: lighter on top and dark underneath. Leaves everything that isn't green. */
export function shadeCrowns(geo: THREE.BufferGeometry): void {
  const c = geo.getAttribute('color') as Attr, n = geo.getAttribute('normal') as Attr;
  for (let i = 0; i < c.count; i++) if (isLeaf(c, i)) scaleColor(c, i, 0.9 + 0.35 * n.getY(i));
}

// ---- greens ----

/** What leaves and open grass look like (HSL as on a screen, all 0..1), and how far one tree may be from it. */
export const LEAF_GREEN = { h: 92 / 360, s: 0.4, l: 0.36 };
export const GRASS_GREEN = { h: 88 / 360, s: 0.34 };
export const GREEN_RANGE = { h: 10 / 360, s: 0.08, l: 0.08 };
/** The tints the scenery gives its trees: the middle of each range and half its width. */
const TREE_TINT = { h: [0.27, 0.025], s: [0.5, 0.05], l: [0.5, 0.1] } as const;
const hsl = { h: 0, s: 0, l: 0 };
const within = (v: number, [mid, half]: readonly [number, number]) => Math.min(1, Math.max(-1, (v - mid) / half));

/** Turns the trees' tints (3 numbers each, linear) into leaf colours: trees still differ, but each one is plainly green. */
export function leafColors(tints: Float32Array): Float32Array {
  const c = new THREE.Color(), out = new Float32Array(tints.length);
  for (let i = 0; i < tints.length; i += 3) {
    c.setRGB(tints[i]!, tints[i + 1]!, tints[i + 2]!).getHSL(hsl);
    c.setHSL(
      LEAF_GREEN.h + within(hsl.h, TREE_TINT.h) * GREEN_RANGE.h,
      LEAF_GREEN.s * (1 + within(hsl.s, TREE_TINT.s) * GREEN_RANGE.s),
      LEAF_GREEN.l * (1 + within(hsl.l, TREE_TINT.l) * GREEN_RANGE.l),
      THREE.SRGBColorSpace,
    );
    out.set([c.r, c.g, c.b], i);
  }
  return out;
}

/** Open land in hot regions is painted between straw and olive: make it grass. Leaves soil, sand, farmland, paving and paint alone. */
export function greenGrass(geo: THREE.BufferGeometry): void {
  const a = geo.getAttribute('color') as Attr, c = new THREE.Color();
  for (let i = 0; i < a.count; i++) {
    c.setRGB(a.getX(i), a.getY(i), a.getZ(i)).getHSL(hsl, THREE.SRGBColorSpace);
    if (hsl.h < 60 / 360 || hsl.h > 80 / 360 || hsl.s < 0.12 || hsl.s > 0.4) continue;
    c.setHSL(GRASS_GREEN.h, GRASS_GREEN.s, hsl.l * 0.94, THREE.SRGBColorSpace);
    a.setXYZ(i, c.r, c.g, c.b);
  }
}
const CLUMPS: readonly [x: number, y: number, z: number, rx: number, ry: number][] = [
  [0, 3.35, 0, 1.75, 1.7],
  [0.55, 4.35, -0.35, 1.25, 1.15],
  [-0.75, 3.9, 0.55, 1.15, 1.0],
];

/**
 * A tree the size of the kit's: a thin trunk and uneven clumps of leaves, rounded so light rolls over
 * them, dark underneath and inside. `fine` is for near trees; the other is about as cheap as the kit's.
 */
export function createTreeGeometry(fine: boolean): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const trunk = new THREE.CylinderGeometry(0.1, 0.17, 2.4, fine ? 6 : 3, 1, true).translate(0, 1.2, 0).toNonIndexed();
  const tp = trunk.getAttribute('position'), tn = trunk.getAttribute('normal');
  const bark = new THREE.Color('#8a7358'), leaf = new THREE.Color().setHSL(LEAF_GREEN.h, LEAF_GREEN.s, LEAF_GREEN.l, THREE.SRGBColorSpace);
  for (let i = 0; i < tp.count; i++) {
    const k = 0.9 - 0.25 * tp.getY(i);
    pos.push(tp.getX(i), tp.getY(i), tp.getZ(i));
    nor.push(tn.getX(i), tn.getY(i), tn.getZ(i));
    // Each tree's own colour is its leaves': divide that out of the trunk.
    col.push((bark.r / leaf.r) * k, (bark.g / leaf.g) * k, (bark.b / leaf.b) * k);
  }
  trunk.dispose();
  const v = new THREE.Vector3();
  CLUMPS.forEach(([cx, cy, cz, rx, ry], k) => {
    if (!fine && k === 2) return;
    const g = new THREE.IcosahedronGeometry(1, fine && k < 2 ? 1 : 0);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      v.set(p.getX(i), p.getY(i), p.getZ(i));
      // Push each corner in or out; by its direction, so the corners of neighbouring faces stay together.
      const r = 0.84 + 0.36 * patch(Math.round(v.x * 50) / 22 + k * 7, Math.round(v.z * 50) / 22 + Math.round(v.y * 50) / 15, 1, 5);
      const x = cx + v.x * r * rx, y = cy + v.y * r * ry, z = cz + v.z * r * rx;
      pos.push(x, y, z);
      const n = new THREE.Vector3(x, (y - 3.5) * 1.1, z).normalize().multiplyScalar(0.7).addScaledVector(v, 0.6).normalize();
      nor.push(n.x, n.y, n.z);
      const up = Math.min(1, Math.max(0, (y - 1.9) / 3.2));
      const shade = (0.55 + 0.6 * up) * (0.8 + 0.25 * r);
      col.push(shade, shade, shade);
    }
    g.dispose();
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Array<number>((pos.length / 3) * 2).fill(0), 2));
  return geo;
}

// ---- sky ----

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * Colours go straight to the screen (not through the tone mapping): the horizon is then exactly
 * the colour of the fog, which three.js also adds after the tone mapping.
 */
const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uZenith, uMid, uHaze, uGlow, uSun, uCloudLight, uCloudShade;
uniform sampler2D uNoise;
uniform float uCover, uDrift;
uniform bool uAmbient;
uniform vec3 uGround, uFarGround;
uniform float uDensity, uEye;
varying vec3 vDir;
float cloudAt(vec2 p) {
  return texture2D(uNoise, p * 0.052 + uDrift).r * 0.68 + texture2D(uNoise, p * 0.21 - uDrift * 1.7).r * 0.32;
}
void main() {
  vec3 dir = normalize(vDir);
  float h = max(dir.y, 0.0);
  vec3 c = mix(uHaze, uMid, smoothstep(0.015, 0.26, h));
  c = mix(c, uZenith, smoothstep(0.14, 0.85, h));
  if (dir.y < 0.0 && !uAmbient) {
    // Beyond the edge of the land that was built: level ground running on into the haze.
    float far = uEye / max(-dir.y, 1e-4);
    c = mix(uFarGround, uHaze, 1.0 - exp(-uDensity * uDensity * far * far));
  }
  float s = max(dot(dir, uSun), 0.0);
  float clear = smoothstep(0.0, 0.16, h);
  float glow = pow(s, 6.0) * 0.20 + pow(s, 40.0) * 0.28;
  c = mix(c, uGlow, glow * clear);
  // Clouds on a flat layer: they flatten and crowd together towards the horizon.
  vec2 p = dir.xz / (h + 0.16);
  float n = cloudAt(p);
  float body = smoothstep(uCover, uCover + 0.24, n);
  float toSun = cloudAt(p + uSun.xz * 0.45);
  float lit = clamp(0.62 + (n - toSun) * 2.6, 0.0, 1.0);
  vec3 cloud = mix(uCloudShade, uCloudLight, lit);
  cloud = mix(cloud, uGlow, pow(s, 10.0) * 0.5);
  c = mix(c, mix(cloud, uHaze, 1.0 - smoothstep(0.03, 0.3, h)), body * 0.9 * smoothstep(0.03, 0.2, h));
  if (uAmbient) {
    c = mix(c, uGround, smoothstep(0.0, 0.12, -dir.y));
    c = pow(c, vec3(2.2));
    // Light from all round is less blue than the sky it comes from.
    c = mix(c, vec3(dot(c, vec3(0.21, 0.72, 0.07))), 0.55);
  } else {
    c = mix(c, vec3(1.0, 0.99, 0.95), smoothstep(0.99955, 0.9998, s) * (1.0 - body * 0.8));
    // A touch of noise, so the gradient has no bands.
    c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  }
  gl_FragColor = vec4(c, 1.0);
}`;

const raw = (hex: string): THREE.Vector3 => {
  const c = new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);
  return new THREE.Vector3(c.r, c.g, c.b);
};

/** What three.js's ACES filmic tone mapping makes of a colour: linear in, screen (sRGB) out. */
export function acesToScreen([r, g, b]: [number, number, number], exposure: number): [number, number, number] {
  const e = exposure / 0.6;
  const i = [0.59719 * r + 0.35458 * g + 0.04823 * b, 0.076 * r + 0.90834 * g + 0.01566 * b, 0.0284 * r + 0.13383 * g + 0.83777 * b]
    .map((v) => v * e)
    .map((v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081)) as [number, number, number];
  const o = [1.60475 * i[0] - 0.53108 * i[1] - 0.07367 * i[2], -0.10208 * i[0] + 1.10813 * i[1] - 0.00605 * i[2], -0.00327 * i[0] - 0.07276 * i[1] + 1.07602 * i[2]];
  return o.map((v) => Math.min(1, Math.max(0, v))).map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)) as [number, number, number];
}

/** The mean colour (linear) of the corners `pick` chooses, or null when there are none. */
export function meanColor(geo: THREE.BufferGeometry, pick: (x: number, z: number) => boolean): [number, number, number] | null {
  const p = geo.getAttribute('position') as Attr, c = geo.getAttribute('color') as Attr;
  let n = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < p.count; i += 7) {
    if (!pick(p.getX(i), p.getZ(i))) continue;
    n++;
    r += c.getX(i);
    g += c.getY(i);
    b += c.getZ(i);
  }
  return n ? [r / n, g / n, b / n] : null;
}

// ---- soft blobs, when there is no shadow map ----

export class Blobs {
  readonly geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.05, 0);
  readonly material: THREE.MeshBasicMaterial;
  private readonly texture: THREE.DataTexture;
  private readonly meshes = new Set<THREE.Mesh>();
  private shown = false;
  constructor() {
    const n = 32, data = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const r = Math.hypot((x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5) * 2;
      data[(y * n + x) * 4 + 3] = Math.round(255 * 0.55 * Math.max(0, 1 - r) ** 0.8);
    }
    this.texture = new THREE.DataTexture(data, n, n);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  }
  /** A blob `w` by `l` m under an object that stands on its own origin. */
  under(object: THREE.Object3D, w: number, l: number): void {
    const m = new THREE.Mesh(this.geometry, this.material);
    m.scale.set(w, 1, l);
    m.visible = this.shown;
    this.meshes.add(m);
    object.add(m);
  }
  /** One blob for each thing in an instanced mesh. */
  underEach(of: THREE.InstancedMesh, w: number, l: number): THREE.InstancedMesh {
    const m = new THREE.InstancedMesh(this.geometry, this.material, of.count);
    const size = new THREE.Matrix4().makeScale(w, 1, l), one = new THREE.Matrix4();
    for (let i = 0; i < of.count; i++) {
      of.getMatrixAt(i, one);
      m.setMatrixAt(i, one.multiply(size));
    }
    m.visible = this.shown;
    this.meshes.add(m);
    return m;
  }
  forget(m: THREE.Mesh): void {
    this.meshes.delete(m);
  }
  show(on: boolean): void {
    this.shown = on;
    for (const m of this.meshes) m.visible = on;
  }
  dispose(): void {
    this.meshes.clear();
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

// ---- all of it together ----

export interface StreetLook {
  readonly blobs: Blobs;
  readonly quality: Quality;
  setQuality(q: Quality): void;
  setTimeOfDay(t: TimeOfDay): void;
  /** Gives a ground material fine, uneven grain. */
  grain(m: THREE.MeshLambertMaterial): void;
  /** Lets the glass in a wall's picture mirror a little of the sky, and keeps the picture sharp along the street. */
  glass(m: THREE.MeshLambertMaterial, panes: typeof WINDOW_GLASS | typeof SHOP_GLASS): void;
  /** Trees: near and far ones, and their leafy material. */
  readonly trees: { near: THREE.BufferGeometry; far: THREE.BufferGeometry; material: THREE.MeshLambertMaterial };
  /** Keep the light around the rider (at x, y, z, heading tx, tz) and the sky around the camera. */
  follow(x: number, y: number, z: number, tx: number, tz: number, now: number): void;
  /** The colour (linear) of the land round here, for the land beyond what is built. */
  setFarGround(r: number, g: number, b: number): void;
  /** Is a thing at (x, z) with this radius near enough to cast a shadow we can see? */
  casts(x: number, z: number, radius: number): boolean;
  /** Is it near enough for its trees to be drawn in detail? */
  near(x: number, z: number, radius: number): boolean;
  dispose(): void;
}

/** How far ahead of the rider the middle of the shadowed square is, as a share of its width: most of it should be in view. */
const SHADOW_LEAD = 0.28;
const SUN_DISTANCE = 160;

export function createStreetLook(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, opts: { haze: Haze; lat: number; tod: TimeOfDay; quality: Quality }): StreetLook {
  const { haze, lat } = opts;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const density = fogDensity(haze.visibility);
  const fog = new THREE.FogExp2('#ffffff', density);
  scene.fog = fog;
  camera.far = farPlaneFor(density);
  camera.updateProjectionMatrix();

  const hemi = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight();
  sun.shadow.radius = 1.6;
  scene.add(hemi, sun, sun.target);

  const noise = createNoiseTexture();
  const skyMaterial = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: {
      uZenith: { value: null }, uMid: { value: null }, uHaze: { value: null }, uGlow: { value: null },
      uSun: { value: new THREE.Vector3(0, 1, 0) }, uCloudLight: { value: null }, uCloudShade: { value: null },
      uNoise: { value: noise }, uCover: { value: 0.5 }, uDrift: { value: 0 }, uAmbient: { value: false }, uGround: { value: raw('#8f8a78') },
      uFarGround: { value: new THREE.Vector3(0.6, 0.6, 0.5) }, uDensity: { value: density }, uEye: { value: 2.5 },
    },
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false,
  });
  const u = skyMaterial.uniforms;
  const domeGeometry = new THREE.SphereGeometry(10, 32, 16);
  const dome = new THREE.Mesh(domeGeometry, skyMaterial);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);

  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const masks: THREE.Texture[] = [];
  const blobs = new Blobs();
  const trees = { near: createTreeGeometry(true), far: createTreeGeometry(false), material: new THREE.MeshLambertMaterial({ vertexColors: true }) };
  trees.material.onBeforeCompile = (shader) => {
    shader.uniforms.uNoise = { value: noise };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLeaf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLeaf = vec2(position.x + position.y * 0.6, position.z - position.y * 0.8) + instanceMatrix[3].xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLeaf;\nuniform sampler2D uNoise;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 0.65 + 0.7 * texture2D(uNoise, vLeaf * 0.13).r;');
  };
  trees.material.customProgramCacheKey = () => 'street-leaves';
  let quality = opts.quality, tod = opts.tod;
  let dir = sunDirection(tod, lat);
  let ambient: THREE.WebGLRenderTarget | null = null;
  const centre = new THREE.Vector3();

  let pmrem: THREE.PMREMGenerator | null = null;
  /** A picture of the sky, blurred once into ambient light. Only again when the time of day changes. */
  const takeAmbient = () => {
    ambient?.dispose();
    // Kept: making one compiles its shaders, which would be a hitch on every change.
    pmrem ??= new THREE.PMREMGenerator(renderer);
    const s = new THREE.Scene();
    const m = new THREE.Mesh(domeGeometry, skyMaterial);
    s.add(m);
    u.uAmbient!.value = true;
    ambient = pmrem.fromScene(s, 0.03, 0.1, 50);
    u.uAmbient!.value = false;
  };

  const applyLight = () => {
    const t = TOD[tod], tier = QUALITY[quality];
    if (tier.skyAmbient && !ambient) takeAmbient();
    scene.environment = tier.skyAmbient ? ambient!.texture : null;
    scene.environmentIntensity = t.envIntensity;
    hemi.color.set(t.skyLight);
    hemi.groundColor.set(t.bounce);
    // Without the picture of the sky, the plain sky light makes up for it.
    hemi.intensity = t.hemiIntensity + (tier.skyAmbient ? 0 : t.envIntensity * 1.9);
    sun.color.set(t.sun);
    sun.intensity = t.sunIntensity;
    renderer.toneMappingExposure = t.exposure;
    applyFarGround();
  };

  const skyLow = { value: new THREE.Color() }, skyHigh = { value: new THREE.Color() };
  const farGround = new THREE.Color('#b0aa90');
  /** Works out how level ground of that colour looks on the screen, as the land's own shader does. */
  const applyFarGround = () => {
    const t = TOD[tod], s = new THREE.Color(t.sun), a = new THREE.Color(t.skyLight);
    const env = QUALITY[quality].skyAmbient ? t.envIntensity * 0.5 * Math.PI : 0;
    const rgb = (['r', 'g', 'b'] as const).map((k) => (farGround[k] * (s[k] * sun.intensity * dir[1] + a[k] * hemi.intensity + env)) / Math.PI);
    u.uFarGround!.value.set(...acesToScreen(rgb as [number, number, number], t.exposure));
  };

  const look: StreetLook = {
    blobs,
    trees,
    get quality() {
      return quality;
    },
    setQuality(q) {
      quality = q;
      const tier = QUALITY[q];
      sun.castShadow = tier.shadowMap > 0;
      if (tier.shadowMap > 0) {
        const half = tier.shadowWidth / 2;
        Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 10, far: SUN_DISTANCE * 2 });
        sun.shadow.camera.updateProjectionMatrix();
        sun.shadow.mapSize.set(tier.shadowMap, tier.shadowMap);
        // Lift the lookup by about a texel: enough against acne, too little to part a thing from its shadow.
        const texel = tier.shadowWidth / tier.shadowMap;
        sun.shadow.normalBias = texel * 0.9;
        sun.shadow.bias = -0.00025;
      }
      // three.js makes the map again, at the new size, when it is needed.
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
      blobs.show(tier.shadowMap === 0);
      applyLight();
    },
    setTimeOfDay(t) {
      tod = t;
      dir = sunDirection(t, lat);
      const p = TOD[t], air = hazeColor(haze, t);
      fog.color.set(air);
      renderer.setClearColor(air);
      skyLow.value.set(air);
      skyHigh.value.set(p.mid);
      u.uZenith!.value = raw(p.zenith);
      u.uMid!.value = raw(p.mid);
      u.uHaze!.value = raw(air);
      u.uGlow!.value = raw(p.glow);
      u.uCloudLight!.value = raw(p.cloudLight);
      u.uCloudShade!.value = raw(p.cloudShade);
      u.uSun!.value.set(...dir);
      ambient?.dispose();
      ambient = null;
      applyLight();
    },
    grain(m) {
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uNoise = { value: noise };
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xz;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vGround;\nuniform sampler2D uNoise;')
          .replace(
            '#include <color_fragment>',
            `#include <color_fragment>
            float gBroad = texture2D(uNoise, vGround * 0.011).r - 0.5;
            float gMid = texture2D(uNoise, vGround * 0.07).r - 0.5;
            float gFine = texture2D(uNoise, vGround * 0.37).r - 0.5;
            // Roads and sidewalks are grey: less of it on them than on open ground.
            float gWarm = (max(vColor.r, vColor.g) - vColor.b) / max(vColor.g, 0.01);
            float gLand = smoothstep(0.18, 0.5, gWarm);
            // Asphalt is painted a little blue: in sunlight it is a plain, lighter grey. (Water is far bluer, and keeps its colour.)
            float gRoad = smoothstep(0.0, -0.2, gWarm) * smoothstep(-0.9, -0.6, gWarm);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))) * vec3(1.22, 1.28, 1.38), gRoad * 0.85);
            diffuseColor.rgb *= 1.0 + (gBroad * 0.55 + gMid * 0.55 + gFine * 0.6) * mix(0.22, 1.0, gLand);`,
          );
      };
      m.customProgramCacheKey = () => 'street-grain';
    },
    glass(m, panes) {
      const mask = createMaskTexture(panes, anisotropy);
      masks.push(mask);
      if (m.map) {
        m.map.minFilter = THREE.LinearMipmapLinearFilter;
        m.map.generateMipmaps = true;
        m.map.anisotropy = anisotropy;
        m.map.needsUpdate = true;
      }
      m.onBeforeCompile = (shader) => {
        shader.uniforms.uGlass = { value: mask };
        shader.uniforms.uSkyLow = skyLow;
        shader.uniforms.uSkyHigh = skyHigh;
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec3 uSkyLow, uSkyHigh;\nuniform sampler2D uGlass;')
          .replace(
            '#include <opaque_fragment>',
            `#ifdef USE_MAP
            // Each pane shows more sky the flatter you look along it.
            float pane = texture2D(uGlass, vMapUv).r;
            // Windows a few pixels across: no differences between or within them, which would only flicker.
            vec2 span = fwidth(vMapUv);
            float alike = smoothstep(0.06, 0.25, max(span.x, span.y));
            vec2 which = floor(vMapUv);
            float some = fract(sin(dot(which, vec2(12.9898, 78.233))) * 43758.5453);
            some = mix(some, 0.5, alike);
            float up = mix(fract(vMapUv.y), 0.5, alike);
            float facing = abs(dot(normalize(vViewPosition), normal));
            outgoingLight += mix(uSkyLow, uSkyHigh, up) * pane * (0.1 + 0.22 * some + 0.6 * pow(1.0 - facing, 3.0));
            #endif
            #include <opaque_fragment>`,
          );
      };
      m.customProgramCacheKey = () => 'street-glass';
    },
    follow(x, y, z, tx, tz, now) {
      dome.position.copy(camera.position);
      u.uDrift!.value = now * 1.2e-6;
      const tier = QUALITY[quality];
      const lead = tier.shadowWidth * SHADOW_LEAD;
      let p: [number, number, number] = [x + tx * lead, y, z + tz * lead];
      if (tier.shadowMap) p = snapToTexel(p, dir, tier.shadowWidth / tier.shadowMap);
      centre.set(...p);
      sun.target.position.copy(centre);
      sun.position.set(p[0] + dir[0] * SUN_DISTANCE, p[1] + dir[1] * SUN_DISTANCE, p[2] + dir[2] * SUN_DISTANCE);
      sun.target.updateMatrixWorld();
    },
    setFarGround(r, g, b) {
      farGround.setRGB(r, g, b);
      applyFarGround();
    },
    casts(x, z, radius) {
      // The square's half diagonal, and a little for long shadows that reach in from outside.
      return Math.hypot(x - centre.x, z - centre.z) < QUALITY[quality].shadowWidth * 0.71 + radius + 15;
    },
    near(x, z, radius) {
      return (quality === 'high' || quality === 'medium') && Math.hypot(x - camera.position.x, z - camera.position.z) < radius + 45;
    },
    dispose() {
      ambient?.dispose();
      pmrem?.dispose();
      noise.dispose();
      masks.forEach((t) => t.dispose());
      domeGeometry.dispose();
      skyMaterial.dispose();
      blobs.dispose();
      trees.near.dispose();
      trees.far.dispose();
      trees.material.dispose();
      sun.dispose();
      hemi.dispose();
      scene.environment = null;
    },
  };
  look.setTimeOfDay(tod);
  look.setQuality(quality);
  return look;
}
