import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TIMES_OF_DAY, TOD, sunDirection } from './streetAtmosphere';
import { GRASS_GREEN, GREEN_RANGE, LEAF_GREEN, SHOP_GLASS, WINDOW_GLASS, acesToScreen, glassMask, greenGrass, leafColors, varyColors } from './streetLook';
import { PALETTE } from './streetWorld';

const hslOf = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
const painted = (hexes: string[]) => {
  const g = new THREE.BufferGeometry();
  const c = hexes.flatMap((h) => new THREE.Color(h).toArray());
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.setAttribute('position', new THREE.Float32BufferAttribute(hexes.flatMap((_, i) => [i * 37, 0, i * 53]), 3));
  return g;
};
const colour = (g: THREE.BufferGeometry, i: number) => {
  const a = g.getAttribute('color');
  return hslOf(a.getX(i), a.getY(i), a.getZ(i));
};

describe('leaves', () => {
  it('stay within 10 degrees of hue and 8 % of saturation and lightness, whatever tint comes in', () => {
    const tints: number[] = [];
    for (const h of [0, 0.245, 0.27, 0.295, 0.8]) for (const s of [0, 0.45, 0.55, 1]) for (const l of [0.1, 0.4, 0.5, 0.6, 0.95]) tints.push(...new THREE.Color().setHSL(h, s, l).toArray());
    const out = leafColors(Float32Array.from(tints));
    for (let i = 0; i < out.length; i += 3) {
      const { h, s, l } = hslOf(out[i]!, out[i + 1]!, out[i + 2]!);
      expect(Math.abs(h - LEAF_GREEN.h)).toBeLessThanOrEqual(GREEN_RANGE.h + 1e-3);
      expect(Math.abs(s / LEAF_GREEN.s - 1)).toBeLessThanOrEqual(0.08 + 5e-3);
      expect(Math.abs(l / LEAF_GREEN.l - 1)).toBeLessThanOrEqual(0.08 + 5e-3);
      // Plainly green: never charcoal, never purple.
      expect(out[i + 1]!).toBeGreaterThan(1.3 * Math.max(out[i]!, out[i + 2]!));
    }
  });
  it('still differ from tree to tree', () => {
    const tint = (h: number, l: number) => new THREE.Color().setHSL(h, 0.5, l).toArray();
    const out = leafColors(Float32Array.from([...tint(0.25, 0.42), ...tint(0.29, 0.58)]));
    expect(Math.abs(hslOf(out[0]!, out[1]!, out[2]!).h - hslOf(out[3]!, out[4]!, out[5]!).h)).toBeGreaterThan(8 / 360);
  });
});

describe('grass', () => {
  it('is green where hot regions were painted straw, and stays within range once varied', () => {
    const g = painted(Array.from({ length: 60 }, (_, i) => (i % 2 ? '#b5b98a' : '#a3a878')));
    greenGrass(g);
    const plain = [colour(g, 0), colour(g, 1)];
    varyColors(g, 46, 0.07, 1);
    for (let i = 0; i < 60; i++) {
      const c = colour(g, i), was = plain[i % 2]!;
      expect(Math.abs(c.h - GRASS_GREEN.h)).toBeLessThanOrEqual(GREEN_RANGE.h);
      expect(Math.abs(c.s / was.s - 1)).toBeLessThanOrEqual(0.08);
      expect(Math.abs(c.l / was.l - 1)).toBeLessThanOrEqual(0.08);
    }
  });
  it('leaves everything that is not that straw alone', () => {
    const others = ['#8fbf6e', '#5f8a4f', '#4f86b5', '#c9c27a', '#e1d3a2', '#bdb6a6', '#a58c68', '#b09a76', '#e8c547', PALETTE.ground, PALETTE.asphalt, PALETTE.sidewalk, PALETTE.kerb, PALETTE.roadLine];
    const g = painted(others), before = Array.from(g.getAttribute('color').array);
    greenGrass(g);
    expect(Array.from(g.getAttribute('color').array)).toEqual(before);
  });
  it('is still green after the light and the tone mapping, at every hour', () => {
    const albedo = new THREE.Color().setHSL(GRASS_GREEN.h, GRASS_GREEN.s, 0.56, THREE.SRGBColorSpace);
    for (const { id } of TIMES_OF_DAY) {
      const t = TOD[id], sun = new THREE.Color(t.sun), sky = new THREE.Color(t.skyLight), up = sunDirection(id)[1];
      const lit = (['r', 'g', 'b'] as const).map((k) => (albedo[k] * (sun[k] * t.sunIntensity * up + sky[k] * t.hemiIntensity + t.envIntensity * 1.5)) / Math.PI) as [number, number, number];
      const [r, g, b] = acesToScreen(lit, t.exposure);
      const seen = new THREE.Color().setRGB(r, g, b).getHSL({ h: 0, s: 0, l: 0 });
      expect(seen.h * 360, id).toBeGreaterThan(65);
      expect(seen.h * 360, id).toBeLessThan(110);
      // No paler than the paint itself, give or take.
      expect(seen.s, id).toBeGreaterThan(GRASS_GREEN.s * 0.85);
    }
  });
});

describe('window glass', () => {
  it('covers the panes of the picture and nothing else, the right way up', () => {
    const at = (m: Uint8Array, x: number, yFromTop: number) => m[(95 - yFromTop) * 96 + x];
    const w = glassMask(WINDOW_GLASS), s = glassMask(SHOP_GLASS);
    expect([at(w, 35, 30), at(w, 60, 70), at(w, 48, 40), at(w, 35, 76), at(w, 5, 5), at(w, 35, 20)]).toEqual([255, 255, 150, 0, 0, 0]);
    expect([at(s, 40, 20), at(s, 40, 80), at(s, 40, 88)]).toEqual([255, 150, 0]);
    expect(w.filter((v) => v === 255).length).toBe(2 * 17 * 46);
  });
});
