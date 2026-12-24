/**
 * Nearest-point queries against the route polyline in local metres, so the map data can be
 * kept to a corridor around the route without comparing every feature to every route point.
 */
export class RouteIndex {
  private readonly cells = new Map<number, number[]>();
  private readonly seg: Float64Array;

  /** `x`, `z` and `dist` are the route's points; `cell` is the size of the lookup squares, m. */
  constructor(
    readonly x: ArrayLike<number>,
    readonly z: ArrayLike<number>,
    readonly dist: ArrayLike<number>,
    private readonly cell = 250,
  ) {
    const n = x.length;
    this.seg = new Float64Array(Math.max(0, n - 1));
    for (let i = 0; i + 1 < n; i++) {
      const ax = x[i]!, az = z[i]!, bx = x[i + 1]!, bz = z[i + 1]!;
      this.seg[i] = Math.hypot(bx - ax, bz - az);
      const c0 = Math.floor(Math.min(ax, bx) / cell), c1 = Math.floor(Math.max(ax, bx) / cell);
      const r0 = Math.floor(Math.min(az, bz) / cell), r1 = Math.floor(Math.max(az, bz) / cell);
      for (let cx = c0; cx <= c1; cx++) {
        for (let cz = r0; cz <= r1; cz++) {
          const key = RouteIndex.key(cx, cz);
          const list = this.cells.get(key);
          if (list) list.push(i);
          else this.cells.set(key, [i]);
        }
      }
    }
  }

  private static key(cx: number, cz: number): number {
    return (cx + 32768) * 65536 + (cz + 32768);
  }

  /** The closest point of the route within `max` metres: how far, and how far along the route; null if none. */
  nearest(px: number, pz: number, max: number): { d: number; along: number } | null {
    const r = Math.ceil(max / this.cell);
    const cx = Math.floor(px / this.cell), cz = Math.floor(pz / this.cell);
    let best = max * max;
    let along = -1;
    for (let gx = cx - r; gx <= cx + r; gx++) {
      for (let gz = cz - r; gz <= cz + r; gz++) {
        const list = this.cells.get(RouteIndex.key(gx, gz));
        if (!list) continue;
        for (const i of list) {
          const ax = this.x[i]!, az = this.z[i]!;
          const dx = this.x[i + 1]! - ax, dz = this.z[i + 1]! - az;
          const len2 = dx * dx + dz * dz;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2)) : 0;
          const qx = ax + dx * t - px, qz = az + dz * t - pz;
          const d2 = qx * qx + qz * qz;
          if (d2 < best) {
            best = d2;
            along = this.dist[i]! + t * this.seg[i]!;
          }
        }
      }
    }
    return along < 0 ? null : { d: Math.sqrt(best), along };
  }

  within(px: number, pz: number, max: number): boolean {
    return this.nearest(px, pz, max) !== null;
  }
}
