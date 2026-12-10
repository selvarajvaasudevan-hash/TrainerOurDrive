/**
 * Writes the icon files in public/ from the logo in src/brand/logo.ts: `npm run icons`.
 * The results are committed, so builds don't need to run this. The text in og-image.png uses
 * a system font (Segoe UI on Windows).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { APP_NAME, TAGLINE, markSvg } from '../src/brand/logo.ts';

const out = new URL('../public/', import.meta.url);
mkdirSync(out, { recursive: true });
const write = (name: string, data: string | Uint8Array) => {
  writeFileSync(new URL(name, out), data);
  console.log(`public/${name}`);
};

const png = (svg: string): Buffer =>
  new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'Segoe UI' } }).render().asPng();

/** An .ico holding one PNG per size. */
function ico(sizes: number[]): Buffer {
  const images = sizes.map((s) => png(markSvg('rounded', s)));
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4); // planes
    header.writeUInt16LE(32, at + 6); // bits per pixel
    header.writeUInt32LE(images[i]!.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += images[i]!.length;
  });
  return Buffer.concat([header, ...images]);
}

/** The link preview card: the mark over the name and the tagline, on the app's dark background. */
const ogImage = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <rect width="1200" height="630" fill="#0f1115"/>
  <g transform="translate(490 70)">${markSvg('rounded', 220)}</g>
  <g text-anchor="middle" font-family="Segoe UI">
    <text x="600" y="420" font-size="88" font-weight="700" fill="#eef0f4">${APP_NAME}</text>
    <text x="600" y="510" font-size="46" fill="#9aa1ae">${TAGLINE}</text>
  </g>
</svg>`;

write('favicon.svg', markSvg());
write('favicon.ico', ico([16, 32, 48]));
write('apple-touch-icon.png', png(markSvg('square', 180)));
write('icon-192.png', png(markSvg('rounded', 192)));
write('icon-512.png', png(markSvg('rounded', 512)));
write('icon-512-maskable.png', png(markSvg('maskable', 512)));
write('og-image.png', png(ogImage));
