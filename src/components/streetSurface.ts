/**
 * What the ground is made of in the street view: grass, asphalt, paint, kerbs and paving.
 *
 * All of the ground is one mesh, so the detail is worked out per pixel, from what each vertex says it is
 * and where on the road it lies. That goes into the texture coordinates, which the ground has no other
 * use for: it costs no triangles, no draw calls and no memory. The old look (`?look=0`) ignores them.
 * This file is the code for that; the pixels are in streetSurfaceLook.ts.
 */

export const SURFACE = {
  /** Land, and anything else without detail of its own. */
  land: 0,
  /** Asphalt with lanes. Across: in lanes from the left edge (0 to the number of lanes). */
  road: 1,
  /** Across: metres from the kerb. */
  sidewalk: 2,
  /** Across: metres from the road's edge, or KERB_FACE on the upright side. */
  kerb: 3,
  paint: 4,
  /** Asphalt without lanes. */
  plain: 5,
} as const;
export type Surface = (typeof SURFACE)[keyof typeof SURFACE];
export const KERB_FACE = -1;

/** Room for `across` in each kind's share of the second coordinate: -32 to 32. */
export const KIND_STEP = 64;
/** Distances along the road start again here, to stay exact far into a ride. A whole number of joints and of repair cells. */
export const ALONG_WRAP_M = 600;
export const JOINT_M = 1.5;
export const REPAIR_CELL_M = 24;

/** Where distances along the road count from in a chunk that starts at `d0`. */
export const alongOrigin = (d0: number): number => Math.floor(d0 / ALONG_WRAP_M) * ALONG_WRAP_M;
export const surfaceV = (kind: Surface, across = 0): number => kind * KIND_STEP + across;
/** The other way round, as the shader does it. */
export const readSurface = (v: number): { kind: number; across: number } => {
  const kind = Math.floor(v / KIND_STEP + 0.5);
  return { kind, across: v - kind * KIND_STEP };
};
