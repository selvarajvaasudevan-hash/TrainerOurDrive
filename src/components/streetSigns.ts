import * as THREE from 'three';
import { type Centerline, headingY, roadAt } from './streetGeo';
import type { Place } from './streetTiles';

/** Green overhead road signs naming the places along the route. */

export interface SignSpec {
  name: string;
  /** Distance along the route, m. */
  d: number;
}

/** A place is only used when the road passes this close to it, m. */
export const PLACE_MAX_OFFSET_M = 350;
/** No two signs closer than this along the road, m. */
export const SIGN_MIN_GAP_M = 600;

/**
 * Choose signs from map place names: the road must pass close to the place, bigger places win,
 * a name appears once, and signs keep their distance from each other and from `existing` ones.
 */
export function pickPlaceSigns(cl: Centerline, places: Place[], existing: SignSpec[] = [], range?: [number, number]): SignSpec[] {
  const lo = range ? Math.max(0, Math.floor((range[0] - PLACE_MAX_OFFSET_M) / cl.step)) : 0;
  const hi = range ? Math.min(cl.n - 1, Math.ceil((range[1] + PLACE_MAX_OFFSET_M) / cl.step)) : cl.n - 1;
  const cands: { name: string; d: number; rank: number; off: number }[] = [];
  for (const p of places) {
    let best = Infinity, bi = 0;
    for (let i = lo; i <= hi; i++) {
      const dx = cl.x[i]! - p.x, dz = cl.z[i]! - p.z;
      const dd = dx * dx + dz * dz;
      if (dd < best) {
        best = dd;
        bi = i;
      }
    }
    const off = Math.sqrt(best);
    const d = bi * cl.step;
    if (off <= PLACE_MAX_OFFSET_M && bi > 0 && bi < cl.n - 1 && (!range || (d >= range[0] && d <= range[1]))) cands.push({ name: p.name, d, rank: p.rank, off });
  }
  cands.sort((a, b) => b.rank - a.rank || a.off - b.off);
  const chosen: SignSpec[] = [];
  const names = new Set(existing.map((s) => s.name.toLowerCase()));
  for (const c of cands) {
    const key = c.name.toLowerCase();
    if (names.has(key)) continue;
    if ([...existing, ...chosen].some((s) => Math.abs(s.d - c.d) < SIGN_MIN_GAP_M)) continue;
    names.add(key);
    chosen.push({ name: c.name, d: c.d });
  }
  return chosen.sort((a, b) => a.d - b.d);
}

const GREEN = '#0b6b3a';

function nameTexture(name: string): THREE.CanvasTexture {
  const w = 1024, h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.fillStyle = GREEN;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 8;
  g.strokeRect(10, 10, w - 20, h - 20);
  let size = 130;
  const font = (px: number) => `700 ${px}px "Barlow Condensed","Arial Narrow",Arial,sans-serif`;
  g.font = font(size);
  while (g.measureText(name).width > w - 90 && size > 30) {
    size -= 4;
    g.font = font(size);
  }
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(name, w / 2, h / 2 + 4);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** A gantry over the whole road with the name on a green panel facing the oncoming rider. */
export function createSign(name: string, lit = false): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  const disposables: { dispose(): void }[] = [];
  const steel = new THREE.MeshLambertMaterial({ color: '#8d939c' });
  const back = new THREE.MeshLambertMaterial({ color: '#5d6570' });
  const tex = nameTexture(name);
  // Lit like everything else, with a little glow so the name stays readable in the shade.
  const face = lit ? new THREE.MeshLambertMaterial({ map: tex, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.25 }) : new THREE.MeshBasicMaterial({ map: tex });
  disposables.push(steel, back, tex, face);
  const post = new THREE.CylinderGeometry(0.13, 0.15, 7.2, 8);
  const beam = new THREE.BoxGeometry(9.4, 0.28, 0.28);
  const panel = new THREE.BoxGeometry(7.2, 1.8, 0.1);
  disposables.push(post, beam, panel);
  for (const x of [-4.6, 4.6]) {
    const m = new THREE.Mesh(post, steel);
    m.position.set(x, 3.6, 0);
    m.castShadow = true;
    group.add(m);
  }
  const b = new THREE.Mesh(beam, steel);
  b.position.set(0, 7.0, 0);
  b.castShadow = true;
  group.add(b);
  // Box faces: +x -x +y -y +z -z. The readable face is +z, towards the rider behind.
  const p = new THREE.Mesh(panel, [back, back, back, back, face, back]);
  p.position.set(0, 5.9, 0.12);
  p.castShadow = true;
  group.add(p);
  return { group, dispose: () => disposables.forEach((d) => d.dispose()) };
}

/** Sets a sign on the road at distance `d`, square across it and readable from behind. */
export function placeSign(group: THREE.Group, cl: Centerline, d: number): void {
  const p = roadAt(cl, d);
  group.position.set(p.x, p.y, p.z);
  group.rotation.y = headingY(p);
}
