/**
 * One colour per rider, the same in every view (street, elevation strip). Kept free of the 3D
 * code so the elevation strip doesn't pull three.js into the main bundle.
 */
export const SELF_COLOR = '#f97316';
export const STALE_COLOR = '#9aa1ae';
export const OTHER_COLORS = ['#3b82f6', '#22c55e', '#a855f7', '#ef4444', '#eab308', '#06b6d4', '#ec4899'];

/** FNV-1a: a small, stable string hash. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const riderColor = (id: string, stale = false): string =>
  stale ? STALE_COLOR : OTHER_COLORS[hashString(id) % OTHER_COLORS.length]!;
