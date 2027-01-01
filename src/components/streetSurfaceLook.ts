import * as THREE from 'three';
import { JOINT_M, KIND_STEP, REPAIR_CELL_M } from './streetSurface';
import { mulberry32 } from './streetWorld';

/** How the ground's surfaces look: the noise and the shader that read what streetSurface.ts wrote. */

// ---- the noise ----

const SIZE = 256;

/** Averages each row over `2r + 1` texels, wrapping round, and turns the picture on its side. A running sum: as quick for a wide one. */
function average(from: Float32Array, size: number, r: number): Float32Array {
  const to = new Float32Array(from.length), mask = size - 1, w = 2 * r + 1;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    let s = 0;
    for (let i = -r; i <= r; i++) s += from[row + (i & mask)]!;
    for (let x = 0; x < size; x++) {
      to[x * size + y] = s / w;
      s += from[row + ((x + r + 1) & mask)]! - from[row + ((x - r) & mask)]!;
    }
  }
  return to;
}

/** A blur that wraps round at the edges. Three averages each way come close to a round (Gaussian) one, alike in every direction. */
function blur(src: Float32Array, size: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  let out = src;
  for (let pass = 0; pass < 6; pass++) out = average(out, size, r);
  return out;
}

/** The size of the blobs in each channel, in texels: fine, middling, broad. */
const BLOBS = [1.4, 3, 10] as const;

/**
 * Seamless noise without a direction: random dots blurred evenly, less a wider blur, so each channel has
 * blobs of one size only and no slow drift that would show the picture repeating. Three channels (RGB) and
 * a blank fourth, 0..255 round 128. `size` is a power of two.
 */
export function surfaceNoise(size = SIZE, seed = 23): Uint8Array {
  const out = new Uint8Array(size * size * 4).fill(255);
  BLOBS.forEach((sigma, ch) => {
    const rnd = mulberry32(seed + ch), dots = Float32Array.from({ length: size * size }, rnd);
    const a = blur(dots, size, sigma), b = blur(dots, size, sigma * 2);
    let sq = 0;
    for (let i = 0; i < a.length; i++) sq += (a[i]! -= b[i]!) ** 2;
    const k = 44 / Math.sqrt(sq / a.length);
    for (let i = 0; i < a.length; i++) out[i * 4 + ch] = Math.min(255, Math.max(0, Math.round(128 + a[i]! * k)));
  });
  return out;
}

export function createSurfaceTexture(anisotropy: number): THREE.DataTexture {
  // Plain numbers, not a picture: no colour space.
  const t = new THREE.DataTexture(surfaceNoise(), SIZE, SIZE, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

// ---- the shader ----

const VERTEX_HEAD = /* glsl */ `#include <common>
varying vec2 vGround;
varying vec2 vSurface;`;

const VERTEX_BODY = /* glsl */ `#include <begin_vertex>
vGround = (modelMatrix * vec4(position, 1.0)).xz;
vSurface = uv;`;

const FRAGMENT_HEAD = /* glsl */ `#include <common>
varying vec2 vGround;
varying vec2 vSurface;
uniform sampler2D uSurface;
// How much of this pixel a thin line covers that comes back every 'period'. Too far off to see, it fades out instead of flickering.
float lineEvery(float x, float period, float width, float px) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  return clamp((max(width, px) * 0.5 - d) / px + 0.5, 0.0, 1.0) * min(1.0, width / px) * (1.0 - smoothstep(0.2, 0.5, px / period));
}
// 1 between a and b, with edges one pixel soft.
float between(float x, float a, float b, float px) {
  return clamp((x - a) / px + 0.5, 0.0, 1.0) * clamp((b - x) / px + 0.5, 0.0, 1.0);
}
float roll(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`;

const FRAGMENT_BODY = /* glsl */ `#include <color_fragment>
{
  // Three sizes of the same noise, each turned, so that their repeats never line up.
  vec3 nFine = texture2D(uSurface, vGround * 0.41).rgb - 0.5;
  vec3 nMid = texture2D(uSurface, mat2(0.829, 0.559, -0.559, 0.829) * vGround * 0.083).rgb - 0.5;
  vec3 nSlow = texture2D(uSurface, mat2(0.454, -0.891, 0.891, 0.454) * vGround * 0.0061).rgb - 0.5;

  float kind = floor(vSurface.y / ${KIND_STEP}.0 + 0.5);
  float across = vSurface.y - kind * ${KIND_STEP}.0;
  float along = vSurface.x;
  float pxAlong = max(fwidth(along), 1e-4), pxAcross = max(fwidth(across), 1e-4);

  // Asphalt is painted a little blue: in sunlight it is a plain, lighter grey. (Water is far bluer, and keeps its colour.)
  float warm = (max(vColor.r, vColor.g) - vColor.b) / max(vColor.g, 0.01);
  float grey = smoothstep(0.0, -0.2, warm) * smoothstep(-0.9, -0.6, warm);
  vec3 c = diffuseColor.rgb;
  c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * vec3(1.22, 1.28, 1.38), grey * 0.85);

  if (kind < 0.5) {
    // Land: blades and tufts close by, clumps further off, and a slow drift between fresher and drier that stays in the same green.
    float land = smoothstep(0.18, 0.5, warm);
    float detail = nFine.r * 0.5 + nFine.g * 0.55 + nMid.r * 0.35 + nMid.g * 0.3 + nMid.b * 0.16;
    c *= 1.0 + detail * mix(0.25, 0.8, land);
    float drift = (nSlow.b + nSlow.g * 0.6 + nMid.b * 0.4) * land;
    c *= vec3(1.0 + drift * 0.11, 1.0, 1.0 - drift * 0.12);
  } else if (kind < 1.5 || kind > 4.5) {
    // Asphalt: stones in it, and worn, paler stretches.
    float wear = nMid.b * 0.16 + nMid.g * 0.06 + nSlow.r * 0.1;
    float shade = 1.0 + nFine.r * 0.22 + nFine.g * 0.07 + wear;
    if (kind < 1.5) {
      float lane = floor(across), f = across - lane;
      // Tyres darken the middle of the lane, most of all where the wheels run.
      float off = abs(f - 0.5);
      float wheel = (off - 0.23) / 0.085;
      float tracks = 0.07 * (1.0 - smoothstep(0.16, 0.42, off)) + 0.1 * exp(-wheel * wheel);
      shade *= 1.0 - tracks * (1.0 + nMid.b * 1.2 + nSlow.g);
      // Here and there a repair: a darker rectangle in one lane, with a sealed edge.
      vec2 cell = vec2(floor(along / ${REPAIR_CELL_M}.0), lane);
      float r1 = roll(cell + 0.5), r2 = roll(cell + 7.5), r3 = roll(cell + 19.5);
      float s = along - cell.x * ${REPAIR_CELL_M}.0;
      float from = 2.0 + r2 * 12.0, to = from + 1.8 + r3 * 5.5;
      float left = 0.1 + 0.3 * r3, right = left + 0.3 + 0.2 * r2;
      float whole = between(s, from, to, pxAlong) * between(f, left, right, pxAcross);
      float inner = between(s, from + 0.05, to - 0.05, pxAlong) * between(f, left + 0.015, right - 0.015, pxAcross);
      shade *= 1.0 - step(r1, 0.3) * (0.17 * inner + 0.28 * (whole - inner));
    }
    c *= shade;
  } else if (kind < 2.5) {
    // Paving: slabs that differ a little, with a joint between them and along the kerb.
    float slab = roll(vec2(floor(along / ${JOINT_M.toFixed(1)}), 3.0)) - 0.5;
    c *= 1.0 + nFine.r * 0.12 + nFine.g * 0.05 + nMid.b * 0.1 + slab * 0.07 * (1.0 - smoothstep(0.3, 1.0, pxAlong));
    c *= 1.0 - 0.42 * lineEvery(along, ${JOINT_M.toFixed(1)}, 0.03, pxAlong);
  } else if (kind < 3.5) {
    // The kerb: darker than the paving, and darkest at the edge that tyres and dirt reach.
    float edge = across < -0.5 ? 0.7 : mix(0.74, 0.88, smoothstep(0.02, 0.12, across));
    c *= edge * (1.0 + nFine.r * 0.12 + nMid.g * 0.1);
    c *= 1.0 - 0.35 * lineEvery(along, ${JOINT_M.toFixed(1)}, 0.03, pxAlong);
  } else {
    // Paint: even and clean-edged, thinner in places so that a little of the road shows through.
    float thin = 0.08 + 0.3 * smoothstep(-0.05, 0.3, nMid.b + nSlow.g * 0.5) + 0.35 * smoothstep(0.16, 0.34, nFine.g + nMid.g * 0.3);
    c = mix(c * 1.04, vec3(0.105, 0.108, 0.115), min(thin, 0.5));
  }
  diffuseColor.rgb = c;
}`;

/** Gives the ground's material its surfaces. */
export function applySurfaces(m: THREE.MeshLambertMaterial, noise: THREE.Texture): void {
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uSurface = { value: noise };
    shader.vertexShader = shader.vertexShader.replace('#include <common>', VERTEX_HEAD).replace('#include <begin_vertex>', VERTEX_BODY);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', FRAGMENT_HEAD).replace('#include <color_fragment>', FRAGMENT_BODY);
  };
  m.customProgramCacheKey = () => 'street-surfaces';
}
