import * as THREE from 'three';
import { BASE_LEAF } from './streetTreeShapes';

/** The greens of the street view's leaves and grass, and the range they keep to. */

/** What leaves and open grass look like (HSL as on a screen, all 0..1), and how far one tree may be from it. */
export const LEAF_GREEN = BASE_LEAF;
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
  const a = geo.getAttribute('color') as THREE.BufferAttribute, c = new THREE.Color();
  for (let i = 0; i < a.count; i++) {
    c.setRGB(a.getX(i), a.getY(i), a.getZ(i)).getHSL(hsl, THREE.SRGBColorSpace);
    if (hsl.h < 60 / 360 || hsl.h > 80 / 360 || hsl.s < 0.12 || hsl.s > 0.4) continue;
    c.setHSL(GRASS_GREEN.h, GRASS_GREEN.s, hsl.l * 0.94, THREE.SRGBColorSpace);
    a.setXYZ(i, c.r, c.g, c.b);
  }
}
