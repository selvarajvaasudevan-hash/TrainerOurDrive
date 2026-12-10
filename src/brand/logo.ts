/**
 * The Spinterra mark: a white rider on an orange rounded square with a darker bottom edge.
 * This is the one definition of it; <SpinterraLogo> and the icon files in public/
 * (npm run icons) are both drawn from here.
 *
 * Rider: "person-biking" from Font Awesome Free (https://fontawesome.com), CC BY 4.0.
 */
import { faPersonBiking } from '@fortawesome/free-solid-svg-icons';

export const APP_NAME = 'Spinterra';
export const TAGLINE = 'Ride real roads indoors, with friends.';

export const ORANGE = '#f97316';
export const EDGE_ORANGE = '#c2410c';
const WHITE = '#ffffff';

/** The mark is drawn on a square of this side. 4 units are 1 px at 16 px, so the edge stays sharp. */
export const GRID = 64;
export const RADIUS = GRID * 0.22;
export const EDGE_HEIGHT = 4;

const [ICON_W, ICON_H, , , ICON_PATH] = faPersonBiking.icon;

/** Where the rider goes: `width` units wide, centred on (GRID / 2, centreY). */
export function riderBox(width: number, centreY: number) {
  const height = (width * ICON_H) / ICON_W;
  return { x: (GRID - width) / 2, y: centreY - height / 2, width, height };
}

/** The rider in the rounded mark: large, so it reads at 16 px, and centred above the edge. */
export const MARK_RIDER = riderBox(48, (GRID - EDGE_HEIGHT) / 2);

/**
 * - `rounded`: the logo itself (favicons, manifest icons).
 * - `square`: full bleed, for iOS, which rounds the corners itself.
 * - `maskable`: full bleed with the rider inside the central 80 % circle that every mask keeps.
 */
export type MarkShape = 'rounded' | 'square' | 'maskable';

export function markSvg(shape: MarkShape = 'rounded', size = GRID): string {
  const background =
    shape === 'rounded'
      ? `<rect width="${GRID}" height="${GRID}" rx="${RADIUS}" fill="${EDGE_ORANGE}"/>` +
        `<rect width="${GRID}" height="${GRID - EDGE_HEIGHT}" rx="${RADIUS}" fill="${ORANGE}"/>`
      : `<rect width="${GRID}" height="${GRID}" fill="${ORANGE}"/>`;
  const box = shape === 'rounded' ? MARK_RIDER : riderBox(shape === 'maskable' ? 36 : 44, GRID / 2);
  const path = Array.isArray(ICON_PATH) ? ICON_PATH.join('') : ICON_PATH;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${GRID} ${GRID}">` +
    '<!-- Rider icon: Font Awesome Free (https://fontawesome.com/license/free), CC BY 4.0 -->' +
    background +
    `<svg x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" viewBox="0 0 ${ICON_W} ${ICON_H}">` +
    `<path fill="${WHITE}" d="${path}"/></svg></svg>`
  );
}
