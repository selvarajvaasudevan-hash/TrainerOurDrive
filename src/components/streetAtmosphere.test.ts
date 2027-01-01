import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  BUILT_AHEAD_M, OLD_LOOK, QUALITIES, QUALITY, QualityGovernor, TIMES_OF_DAY, TOD, farPlaneFor, fogAmount, fogDensity, hazeColor, hazeFor,
  lookEnabled, qualityOverride, snapToTexel, startingQuality, sunDirection, todOverride,
} from './streetAtmosphere';
import { acesToScreen, createTreeGeometry, noiseField, patch, shadeWallBases, varyColors } from './streetLook';
import { createOsmKit } from './streetOsmKit';

describe('time of day', () => {
  it('puts the sun 35 to 50 degrees up, as a unit vector', () => {
    for (const { id } of TIMES_OF_DAY) {
      const [x, y, z] = sunDirection(id);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6);
      const elevation = (Math.asin(y) * 180) / Math.PI;
      expect(elevation).toBeGreaterThanOrEqual(35 - 1e-6);
      expect(elevation).toBeLessThanOrEqual(50 + 1e-6);
      expect(elevation).toBeCloseTo(TOD[id].elevation, 6);
    }
  });

  it('has the sun in the east in the morning, highest at noon in the south, and in the west later', () => {
    const [mx, my] = sunDirection('morning'), [nx, ny, nz] = sunDirection('noon'), [ex, ey] = sunDirection('evening');
    expect(mx).toBeGreaterThan(0.3);
    expect(ex).toBeLessThan(-0.3);
    expect(Math.abs(nx)).toBeLessThan(1e-9);
    expect(nz).toBeGreaterThan(0.5); // z is south
    expect(ny).toBeGreaterThan(Math.max(my, ey));
  });

  it('has it in the north south of the equator, still rising in the east', () => {
    expect(sunDirection('noon', -34)[2]).toBeLessThan(-0.5);
    expect(sunDirection('morning', -34)[0]).toBeCloseTo(sunDirection('morning', 34)[0], 9);
  });

  it('reads ?tod= and ignores anything else', () => {
    expect(todOverride('?tod=noon')).toBe('noon');
    expect(todOverride('?tod=evening&q=low')).toBe('evening');
    expect(todOverride('?tod=midnight')).toBeNull();
    expect(todOverride('')).toBeNull();
  });
});

describe('the setting in Diagnostics', () => {
  beforeEach(() => vi.resetModules());
  const withStorage = async (saved: string | null) => {
    const kept = new Map<string, string>(saved === null ? [] : [['trainerourdrive.streetTimeOfDay', saved]]);
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
    const { useStreetSettings } = await import('./streetSettings');
    return { kept, useStreetSettings };
  };
  it('starts at late morning, and is kept', async () => {
    const { kept, useStreetSettings } = await withStorage(null);
    expect(useStreetSettings.getState().timeOfDay).toBe('morning');
    useStreetSettings.getState().setTimeOfDay('evening');
    expect(kept.get('trainerourdrive.streetTimeOfDay')).toBe('evening');
    vi.unstubAllGlobals();
  });
  it('ignores a saved value it does not know', async () => {
    const { useStreetSettings } = await withStorage('dusk');
    expect(useStreetSettings.getState().timeOfDay).toBe('morning');
    vi.unstubAllGlobals();
  });
});

describe('haze', () => {
  const places = [hazeFor('tropical', 13), hazeFor('tropical', 30), hazeFor('temperate', 42), hazeFor('temperate', 55), hazeFor('northAmerica', 45)];

  it('is thicker and warmer in the tropics than in the north', () => {
    const south = hazeFor('tropical', 13), north = hazeFor('northAmerica', 45);
    expect(south.visibility).toBeLessThan(north.visibility);
    const warmth = (hex: string) => parseInt(hex.slice(1, 3), 16) - parseInt(hex.slice(5, 7), 16);
    expect(warmth(south.color)).toBeGreaterThan(warmth(north.color));
    expect(hazeFor('tropical', -13)).toEqual(south);
  });

  it('hides the end of the built street, and the far plane is past all of it', () => {
    for (const h of places) {
      const density = fogDensity(h.visibility);
      expect(fogAmount(density, BUILT_AHEAD_M)).toBeGreaterThanOrEqual(0.97 - 1e-9);
      expect(fogAmount(density, farPlaneFor(density))).toBeCloseTo(0.999, 6);
      expect(farPlaneFor(density)).toBeGreaterThan(BUILT_AHEAD_M);
      // ...but leaves what is near clear.
      expect(fogAmount(density, 60)).toBeLessThan(0.06);
    }
  });

  it('is a colour at every hour, warmest late in the afternoon', () => {
    const h = hazeFor('northAmerica', 45);
    for (const { id } of TIMES_OF_DAY) expect(hazeColor(h, id)).toMatch(/^#[0-9a-f]{6}$/);
    const red = (hex: string) => parseInt(hex.slice(1, 3), 16);
    expect(red(hazeColor(h, 'evening'))).toBeGreaterThan(red(hazeColor(h, 'noon')));
  });
});

describe('quality', () => {
  const desktop = { coarsePointer: false, screenMin: 1080, cores: 8 };
  it('starts high on a computer, medium on a phone and low on a small phone', () => {
    expect(startingQuality(desktop)).toBe('high');
    expect(startingQuality({ coarsePointer: true, screenMin: 1024 })).toBe('high'); // a tablet or touch laptop
    expect(startingQuality({ coarsePointer: true, screenMin: 390, cores: 6 })).toBe('medium');
    expect(startingQuality({ coarsePointer: true, screenMin: 360, memory: 2, cores: 8 })).toBe('low');
  });
  it('uses a 1024 shadow map or smaller for everything a phone starts with', () => {
    expect(QUALITY.high.shadowMap).toBe(2048);
    expect(QUALITY.medium.shadowMap).toBe(1024);
    expect(QUALITY.low.shadowMap).toBe(1024);
    expect(QUALITY.off.shadowMap).toBe(0);
  });
  it('reads ?q= and ignores anything else', () => {
    for (const q of QUALITIES) expect(qualityOverride(`?q=${q}`)).toBe(q);
    expect(qualityOverride('?q=ultra')).toBeNull();
    expect(qualityOverride('')).toBeNull();
  });
  const run = (g: QualityGovernor, ms: () => number, frames: number) => {
    for (let i = 0; i < frames; i++) g.frame(ms());
  };
  it('stays put when frames are quick, or only now and then slow', () => {
    const g = new QualityGovernor('high');
    let i = 0;
    run(g, () => (++i % 60 === 0 ? 120 : 16), 3000);
    expect(g.tier).toBe('high');
    run(g, () => 5000, 50); // a hidden tab
    expect(g.tier).toBe('high');
  });
  it('steps down until frames are quick enough, and stops at off', () => {
    const cost = { high: 45, medium: 30, low: 15, off: 10 };
    const g = new QualityGovernor('high');
    run(g, () => cost[g.tier], 3000);
    expect(g.tier).toBe('low');
    const slow = new QualityGovernor('high');
    run(slow, () => 100, 5000);
    expect(slow.tier).toBe('off');
  });
  it('takes a step back when it made no difference: the browser is limiting the frame rate', () => {
    const g = new QualityGovernor('medium');
    run(g, () => 33.3, 3000);
    expect(g.tier).toBe('medium');
  });
});

describe('shadows that do not crawl', () => {
  it('moves by whole shadow pixels across the light, and by less than one from where it should be', () => {
    const sun = sunDirection('morning'), texel = 140 / 2048;
    const camera = new THREE.OrthographicCamera();
    camera.position.set(...sun);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const view = camera.matrixWorldInverse;
    const first = new THREE.Vector3(...snapToTexel([0, 0, 0], sun, texel)).applyMatrix4(view);
    for (let d = 0.013; d < 3; d += 0.171) {
      const p: [number, number, number] = [d * 0.8, d * 0.03, -d * 0.6];
      const s = snapToTexel(p, sun, texel);
      expect(Math.hypot(s[0] - p[0], s[1] - p[1], s[2] - p[2])).toBeLessThan(texel);
      const q = new THREE.Vector3(...s).applyMatrix4(view);
      for (const k of ['x', 'y'] as const) {
        const steps = (q[k] - first[k]) / texel;
        expect(Math.abs(steps - Math.round(steps))).toBeLessThan(1e-4);
      }
    }
  });
});

describe('shading in the vertex colours', () => {
  it('is the same every time', () => {
    expect(patch(12.3, -45.6, 20, 3)).toBe(patch(12.3, -45.6, 20, 3));
    expect(Array.from(noiseField(32))).toEqual(Array.from(noiseField(32)));
    const [a, b] = [createTreeGeometry(true), createTreeGeometry(true)];
    expect(a.getAttribute('position').array).toEqual(b.getAttribute('position').array);
  });
  it('varies ground by no more than asked, the same at the same place', () => {
    const make = (x0: number) => {
      const g = new THREE.PlaneGeometry(100, 100, 10, 10).rotateX(-Math.PI / 2).translate(x0, 0, 0);
      g.setAttribute('color', new THREE.Float32BufferAttribute(new Array<number>(121 * 3).fill(0.5), 3));
      varyColors(g, 40, 0.1, 1);
      return g;
    };
    const a = make(0), b = make(100);
    const at = (g: THREE.BufferGeometry, x: number, z: number) => {
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i) - x) < 1e-3 && Math.abs(p.getZ(i) - z) < 1e-3) return g.getAttribute('color').getX(i);
      throw new Error('no corner there');
    };
    for (const v of a.getAttribute('color').array) expect(Math.abs(v - 0.5)).toBeLessThanOrEqual(0.05 + 1e-6);
    for (const z of [-50, -10, 30]) expect(at(a, 50, z)).toBeCloseTo(at(b, 50, z), 6);
  });
  it('darkens the foot of a wall and not its top', () => {
    const g = new THREE.PlaneGeometry(4, 9);
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Array<number>(12).fill(1), 3));
    shadeWallBases(g, 0.6);
    const p = g.getAttribute('position'), c = g.getAttribute('color');
    for (let i = 0; i < 4; i++) expect(c.getX(i)).toBeCloseTo(p.getY(i) < 0 ? 0.6 : 1, 6);
  });
  it('makes crowns darker underneath, and far trees cheaper than near ones', () => {
    const near = createTreeGeometry(true), far = createTreeGeometry(false);
    expect(far.getAttribute('position').count).toBeLessThan(near.getAttribute('position').count);
    const p = near.getAttribute('position'), c = near.getAttribute('color');
    let low = 0, lowN = 0, high = 0, highN = 0;
    for (let i = 18 * 2; i < p.count; i++) {
      if (p.getY(i) < 2.4) (low += c.getY(i)), lowN++;
      else if (p.getY(i) > 4.5) (high += c.getY(i)), highN++;
    }
    expect(low / lowN).toBeLessThan((0.6 * high) / highN);
  });
  it('works out screen colours that stay in range and get brighter with the light', () => {
    const dim = acesToScreen([0.1, 0.1, 0.1], 0.7), lit = acesToScreen([0.5, 0.5, 0.5], 0.7);
    expect(dim[1]).toBeLessThan(lit[1]);
    for (const v of [...dim, ...lit, ...acesToScreen([50, 50, 50], 1)]) expect(v >= 0 && v <= 1).toBe(true);
  });
});

describe('?look=0', () => {
  it('is the only thing that turns the new look off', () => {
    expect(lookEnabled('?look=0')).toBe(false);
    for (const s of ['', '?look=1', '?osm=0', '?tod=noon&q=low']) expect(lookEnabled(s)).toBe(true);
  });
  it('has the old settings, number for number', () => {
    expect(OLD_LOOK).toEqual({
      fogNear: 140,
      fogFar: 560,
      cameraFar: 1400,
      hemi: { sky: '#dcecff', ground: '#8b9a6b', intensity: 1.35 },
      sun: { color: '#fff1d6', intensity: 2.2, offset: [42, 72, 28] },
      shadow: { mapSize: 2048, half: 48, near: 1, far: 220, bias: -0.0006, normalBias: 0.04 },
      maxPixelRatio: 2,
    });
  });
  it('leaves the shared tree as it was: the new trees are separate', () => {
    const kit = createOsmKit();
    const before = Array.from(kit.tree.getAttribute('color').array);
    createTreeGeometry(true);
    createTreeGeometry(false);
    expect(Array.from(kit.tree.getAttribute('color').array)).toEqual(before);
    expect(kit.tree.getAttribute('position').count).toBe(144);
    kit.dispose();
  });
});
