import * as THREE from 'three';
import { hashString } from './streetWorld';

/** The picture sheets for shopfronts and shop names. These need a browser (canvas); nothing else here does. */

/** One bay of shopfront: a big window with a door's worth of dark frame and a stall riser. */
export function createShopTexture(): THREE.CanvasTexture {
  const size = 96;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, size, size);
  g.fillStyle = '#4a5560';
  g.fillRect(6, 10, 84, 74);
  g.fillStyle = '#8fb3c9';
  g.fillRect(9, 13, 78, 62);
  g.fillStyle = 'rgba(255,255,255,0.28)';
  g.beginPath();
  g.moveTo(9, 75);
  g.lineTo(38, 13);
  g.lineTo(54, 13);
  g.lineTo(25, 75);
  g.fill();
  g.fillStyle = '#d6d2c8';
  g.fillRect(4, 84, 88, 8);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export const SIGN_CELL = { w: 512, h: 64 } as const;
export const SIGN_ATLAS = { w: 1024, h: 1024 } as const;
export const SIGNS_PER_ATLAS = (SIGN_ATLAS.w / SIGN_CELL.w) * (SIGN_ATLAS.h / SIGN_CELL.h);

/** Where sign number `k` is on the sheet, as texture coordinates (u0, v0, u1, v1). */
export function signUv(k: number): [number, number, number, number] {
  const cols = SIGN_ATLAS.w / SIGN_CELL.w;
  const col = k % cols, row = Math.floor(k / cols);
  const u0 = (col * SIGN_CELL.w) / SIGN_ATLAS.w, u1 = ((col + 1) * SIGN_CELL.w) / SIGN_ATLAS.w;
  const v1 = 1 - (row * SIGN_CELL.h) / SIGN_ATLAS.h, v0 = 1 - ((row + 1) * SIGN_CELL.h) / SIGN_ATLAS.h;
  return [u0, v0, u1, v1];
}

const SIGN_COLOURS = ['#243b55', '#7b2d2d', '#2f5f3f', '#3b3b3b', '#5b4a2f', '#264653', '#6a3d5b', '#1f4e79'];

/** A sheet of shop signs: each name in plain lettering on a plain colour. No logos. */
export function createSignTexture(names: string[]): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = SIGN_ATLAS.w;
  c.height = SIGN_ATLAS.h;
  const g = c.getContext('2d')!;
  names.slice(0, SIGNS_PER_ATLAS).forEach((name, k) => {
    const cols = SIGN_ATLAS.w / SIGN_CELL.w;
    const x = (k % cols) * SIGN_CELL.w, y = Math.floor(k / cols) * SIGN_CELL.h;
    g.fillStyle = SIGN_COLOURS[hashString(name) % SIGN_COLOURS.length]!;
    g.fillRect(x, y, SIGN_CELL.w, SIGN_CELL.h);
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.lineWidth = 3;
    g.strokeRect(x + 3, y + 3, SIGN_CELL.w - 6, SIGN_CELL.h - 6);
    let size = 40;
    g.font = `700 ${size}px "Barlow Condensed","Arial Narrow",Arial,sans-serif`;
    while (g.measureText(name).width > SIGN_CELL.w - 28 && size > 14) {
      size -= 2;
      g.font = `700 ${size}px "Barlow Condensed","Arial Narrow",Arial,sans-serif`;
    }
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(name, x + SIGN_CELL.w / 2, y + SIGN_CELL.h / 2 + 2);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
