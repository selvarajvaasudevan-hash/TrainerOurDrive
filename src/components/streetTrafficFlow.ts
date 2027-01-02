import type { TrafficMix, VehicleKind } from '@/osm/region';
import type { Quality } from './streetAtmosphere';
import { type Centerline, headingY, roadAt } from './streetGeo';

/**
 * Who drives where: a small traffic simulation along the route. No drawing here.
 *
 * Across the road, `u` is metres from its middle towards the side the rider keeps to, so the same numbers
 * serve both driving sides: the rider is at RIDER_U, traffic the other way at less than 0. Along it, `d` is
 * metres from the route's start. Which vehicles there are comes from numbered places and a hash, never from
 * chance: the same ride gets the same traffic.
 */

export const RIDER_U = 1.5;
/** Half of what a cyclist takes up of the road, as drawn: along it, and across it. */
export const RIDER_HALF_L = 1.3, RIDER_HALF_W = 0.38;

/** What the road is like at a place along the route. */
export interface RoadHere {
  /** See HIGHWAY_CLASS in osm/parse.ts. */
  cls: number;
  half: number;
  /** 0 both ways, 1 only the way of the route, -1 only against it. */
  flow: -1 | 0 | 1;
  /** Sidewalks: bit 0 on the left of the route, bit 1 on the right. */
  walk: number;
}
/** Where the map says nothing: an ordinary two-lane road. */
export const PLAIN_ROAD: RoadHere = { cls: 5, half: 3.5, flow: 0, walk: 0 };
export type RoadAlong = (d: number) => RoadHere;

/** Half the size of each kind as drawn, m. The models in streetVehicleShapes.ts keep to these. */
export const SIZE: Record<VehicleKind, { l: number; w: number }> = {
  motorbike: { l: 1.28, w: 0.39 },
  scooter: { l: 1.16, w: 0.39 },
  rickshaw: { l: 1.4, w: 0.7 },
  hatchback: { l: 1.95, w: 0.86 },
  sedan: { l: 2.3, w: 0.88 },
  suv: { l: 2.3, w: 0.92 },
  van: { l: 2.5, w: 0.96 },
  pickup: { l: 2.75, w: 0.94 },
  bus: { l: 5.2, w: 1.12 },
  truck: { l: 3.2, w: 1.06 },
  bicycle: { l: 1.3, w: 0.34 },
};
export const isTwoWheeler = (k: VehicleKind): boolean => k === 'motorbike' || k === 'scooter';

/** By class of road: how fast traffic goes, m/s, and how many vehicles there are to the kilometre each way in the fullest setting. */
const PACE: Record<number, number> = { 1: 26, 2: 20, 3: 15, 4: 14, 5: 12.5, 6: 11, 7: 9, 8: 4.5, 9: 5 };
const PER_KM: Record<number, number> = { 1: 22, 2: 21, 3: 19, 4: 14, 5: 10, 6: 6, 7: 4, 8: 1.5, 9: 0.8 };
/** All the traffic of a one-way road goes the one way. */
const ONE_WAY_MORE = 1.5;
/** From here on up it isn't a road for motors. */
const NOT_A_ROAD = 10;

/** The road of a stretch of the route, sample by sample from `i0`, `step` m apart. */
export interface RoadStretch {
  i0: number;
  cls: Uint8Array;
  half: Float32Array;
  flow: Int8Array;
  walk: Uint8Array;
}

/**
 * The road for the traffic, from the road as it is drawn. Where a footbridge or a side road lies over the
 * route for a few metres, the map's nearest way is briefly another one: traffic stays on the road it is on.
 */
export function roadStretch(i0: number, p: { cls: Uint8Array; half: Float32Array; flow: Int8Array; sidewalk: Uint8Array }): RoadStretch {
  const cls = p.cls.slice(), flow = p.flow.slice(), n = cls.length;
  const same = (a: number, b: number) => cls[a]! >= NOT_A_ROAD === cls[b]! >= NOT_A_ROAD && flow[a] === flow[b];
  for (let a = 0; a < n; ) {
    let b = a + 1;
    while (b < n && same(a, b)) b++;
    const brief = b - a < (cls[a]! >= NOT_A_ROAD ? 24 : 8), from = a > 0 ? a - 1 : b < n ? b : -1;
    if (brief && from >= 0) for (let k = a; k < b; k++) (cls[k] = cls[from]!), (flow[k] = flow[from]!);
    a = b;
  }
  return { i0, cls, half: p.half, flow, walk: p.sidewalk };
}
/** What a stretch says at `d`. */
export function stretchAt(r: RoadStretch, d: number, step: number): RoadHere {
  const k = Math.max(0, Math.min(r.cls.length - 1, Math.round(d / step) - r.i0));
  return { cls: r.cls[k]!, half: r.half[k]!, flow: r.flow[k] as RoadHere['flow'], walk: r.walk[k]! };
}

/** How much of the fullest traffic each level of quality has, and the most vehicles at once. Without shadows there is as much as in Medium. */
export const TRAFFIC_TIER: Record<Quality, { share: number; most: number; bicycles: number }> = {
  high: { share: 1, most: 30, bicycles: 3 },
  medium: { share: 0.6, most: 18, bicycles: 2 },
  low: { share: 0.3, most: 9, bicycles: 1 },
  off: { share: 0.6, most: 18, bicycles: 2 },
};

export const densityAt = (road: RoadHere, mix: TrafficMix): number => (PER_KM[road.cls] ?? 0) * mix.density * (road.flow ? ONE_WAY_MORE : 1);
export const paceAt = (road: RoadHere, mix: TrafficMix): number => (PACE[road.cls] ?? 5) * mix.pace;

/** How far ahead traffic goes on, and where what comes from behind sets out: out of sight, behind the camera. */
export const AHEAD_M = 340;
const START_BEHIND_M = 16, SET_OUT_M = 6;
/** Past me by this much it is out of the picture. */
const GONE_BEHIND_M = 15;
/** Places for vehicles along the road are this far apart, m. */
const PLACE_M = 10;
/** Kept between two vehicles whatever happens. */
export const MIN_GAP_M = 1.5;
/** Kept across the road between two that are side by side. */
const SIDE_GAP_M = 0.08;
const SHIFT_MS = 1.1, SPEED_UP = 2.2, SLOW_DOWN = 5;
/** A vehicle goes past me at least this much faster than I go. */
const PASS_MS = 2.5;
/** What the slower cyclists do. */
const CYCLIST_MS = 5.5;
/** In front of me by this much, whoever passed moves back to their own half. */
const BACK_IN_M = 8;
/** From this half-width on, two-way roads have a second lane my way, beyond me and clear of parked cars. */
const WIDE_HALF_M = 6.5, WIDE_LANE_U = 3.72;
/** From this half-width on there is a second lane on the other half. */
const TWO_LANES_HALF_M = 5.2;

export interface Vehicle {
  readonly id: number;
  readonly kind: VehicleKind;
  /** 1 the rider's way, -1 towards them. */
  readonly dir: 1 | -1;
  d: number;
  u: number;
  /** m/s. */
  v: number;
  /** How fast it is going across the road, the way of `u`, m/s. */
  slide: number;
  /** Two numbers of its own, 0..1, for its habits and its looks. */
  readonly habit: number;
  readonly looks: number;
}

/** 0..1, always the same for the same numbers. */
export function roll(seed: number, a: number, b: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(a + 0x7ed55d16, 0xc2b2ae35) ^ Math.imul(b + 0x165667b1, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** One kind out of the mix, of those that go on this road; `r` is 0..1. */
export function pickKind(mix: TrafficMix, road: RoadHere, r: number, without?: (k: VehicleKind) => boolean): VehicleKind | null {
  const fits = (k: VehicleKind): boolean => {
    if (without?.(k)) return false;
    if (k === 'bus' || k === 'truck') return road.cls <= 6;
    if (k === 'bicycle' || k === 'rickshaw') return road.cls > 1;
    return true;
  };
  const from = (Object.entries(mix.shares) as [VehicleKind, number][]).filter(([k]) => fits(k));
  let left = r * from.reduce((a, [, w]) => a + w, 0);
  for (const [k, w] of from) if ((left -= w) < 0) return k;
  return from[0]?.[0] ?? null;
}

/** Where a vehicle belongs across the road. `passing`: on the way past the rider, or still behind. */
export function laneOf(kind: VehicleKind, dir: 1 | -1, habit: number, road: RoadHere, passing: boolean): number {
  const { half, flow } = road, two = isTwoWheeler(kind), big = SIZE[kind].w > 1;
  const edge = Math.min(half - 0.42, 5);
  if (kind === 'bicycle') return dir * Math.min(3.6, Math.max(2.7, half - 0.3));
  if (dir > 0 && flow === 0) {
    if (half >= WIDE_HALF_M) return big ? 3.5 : two ? 3.3 + habit : WIDE_LANE_U;
    // Two-wheelers slip past along the middle of the road; the rest take the other half for a moment.
    if (passing) return two ? 0.05 : -1.5;
    return two ? 0.9 + 0.9 * habit : 1.15;
  }
  // The other half of the road: all of it is for the one direction.
  if (two) return habit < 0.55 ? -edge : -1.1 - (habit - 0.55);
  if (half >= TWO_LANES_HALF_M && habit < 0.5) return -(half - 1.35);
  return half < 3.6 ? -1.5 : -1.7;
}

/** May a vehicle going this way be on this road at all? */
export const mayDrive = (kind: VehicleKind, dir: 1 | -1, road: RoadHere): boolean => (kind === 'bicycle' ? road.cls !== 1 && road.cls !== 12 : road.cls < NOT_A_ROAD) && (road.flow === 0 || road.flow === dir);

/** Do two things meet if they are at the same place along the road? */
const across = (u1: number, w1: number, u2: number, w2: number): boolean => Math.abs(u1 - u2) < w1 + w2 + SIDE_GAP_M;

/** How fast one can take the bends, by sample of the road, either way: with the braking before them. */
export function bendSpeeds(cl: Centerline): (d: number, dir: 1 | -1) => number {
  const top = 40, n = cl.n, on = new Float32Array(n), back = new Float32Array(n), a = { x: 0, y: 0, z: 0, tx: 0, tz: -1 }, b = { ...a };
  for (let i = 0; i < n; i++) {
    const turned = headingY(roadAt(cl, i * cl.step + 6, b)) - headingY(roadAt(cl, i * cl.step - 6, a));
    const bend = Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned))) / 12;
    on[i] = back[i] = Math.max(3.5, Math.min(top, Math.sqrt(2.6 / Math.max(1e-4, bend))));
  }
  const slow = 2 * 1.8 * cl.step;
  for (let i = n - 2; i >= 0; i--) on[i] = Math.min(on[i]!, Math.sqrt(on[i + 1]! ** 2 + slow));
  for (let i = 1; i < n; i++) back[i] = Math.min(back[i]!, Math.sqrt(back[i - 1]! ** 2 + slow));
  return (d, dir) => (dir > 0 ? on : back)[Math.max(0, Math.min(n - 1, Math.round(d / cl.step)))]!;
}

export interface Other {
  d: number;
  u: number;
}

export class TrafficFlow {
  /** In no particular order. */
  readonly vehicles: Vehicle[] = [];
  private nextId = 1;
  private lastD: number;
  /** The rider's speed, smoothed. */
  private riderV = 0;
  private quality: Quality;
  private others: readonly Other[] = [];
  /** How far the stream each way has come past its starting place, m, and the next one waiting to set out. */
  private readonly came = { on: 0, back: 0, ahead: 0 };
  private readonly next: Record<'on' | 'back' | 'ahead', number | null> = { on: null, back: null, ahead: null };
  private waited = 0;

  constructor(
    private readonly seed: number,
    private readonly mix: TrafficMix,
    private readonly length: number,
    private readonly road: RoadAlong,
    private readonly bends: (d: number, dir: 1 | -1) => number,
    riderD: number,
    quality: Quality,
  ) {
    this.lastD = riderD;
    this.quality = quality;
    this.fill(riderD);
  }

  private get tier() {
    return TRAFFIC_TIER[this.quality];
  }
  private chance(road: RoadHere): number {
    return Math.min(0.9, (densityAt(road, this.mix) * this.tier.share * PLACE_M) / 1000);
  }

  /** Traffic all along the road round the rider, from the numbers of its places alone. */
  fill(riderD: number): void {
    this.vehicles.length = 0;
    this.came.on = this.came.back = this.came.ahead = 0;
    this.next.on = this.next.back = this.next.ahead = null;
    this.waited = 0;
    for (const dir of [-1, 1] as const) {
      for (let p = Math.ceil((riderD + 14) / PLACE_M); p * PLACE_M < Math.min(this.length, riderD + AHEAD_M); p++) {
        const d = p * PLACE_M, road = this.road(d);
        if (roll(this.seed, p, dir) < this.chance(road)) this.enter(dir, d, p, riderD, this.others);
      }
    }
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    const same = TRAFFIC_TIER[q].share === this.tier.share;
    this.quality = q;
    if (!same) this.fill(this.lastD);
  }

  private speedOf(kind: VehicleKind, habit: number, road: RoadHere): number {
    if (kind === 'bicycle') return 5.2 + 2.6 * habit;
    const own = 0.9 + 0.18 * habit, v = paceAt(road, this.mix) * own;
    return kind === 'rickshaw' ? Math.min(v, 9 + habit * 1.5) : kind === 'bus' || kind === 'truck' ? v * 0.88 : v;
  }

  /** Is the road open to `kind` all the way between two places? */
  private open(kind: VehicleKind, dir: 1 | -1, a: number, b: number): boolean {
    for (let d = Math.max(0, Math.min(a, b)); d <= Math.min(this.length, Math.max(a, b)); d += 9) if (!mayDrive(kind, dir, this.road(d))) return false;
    return true;
  }

  /** One on the wrong half of a two-way road: nobody may come towards it. */
  private wrongSide(v: Vehicle, road = this.road(v.d)): boolean {
    return v.dir > 0 && road.flow === 0 && v.kind !== 'bicycle' && v.u - SIZE[v.kind].w < -0.45;
  }

  /** Lets the vehicle with this number in at `d`, if there is room for it. */
  private enter(dir: 1 | -1, d: number, number: number, riderD: number, others: readonly Other[] = [], from: 'along' | 'behind' | 'ahead' = 'along'): boolean {
    const road = this.road(d), { most, bicycles } = this.tier;
    if (this.vehicles.length >= most || d < 0 || d > this.length) return false;
    const r = (k: number) => roll(this.seed, number, k * 2 + (dir > 0 ? 101 : 100));
    const noBicycle = this.vehicles.filter((v) => v.kind === 'bicycle').length >= bicycles;
    const shared = dir > 0 && road.flow === 0 && road.half < WIDE_HALF_M;
    const kind = pickKind(this.mix, road, r(1), (k) => (k === 'bicycle' && (noBicycle || (dir > 0 && road.half >= WIDE_HALF_M))) || (shared && (k === 'bus' || k === 'truck')));
    if (!kind || !mayDrive(kind, dir, road)) return false;
    if (!this.open(kind, dir, riderD, dir < 0 ? d : Math.min(this.length, riderD + 60))) return false;
    const habit = r(2), u = laneOf(kind, dir, habit, road, from === 'behind'), { l, w } = SIZE[kind];
    const v = Math.min(this.speedOf(kind, habit, road), this.bends(d, dir));
    // Out of sight behind me only the faster ones set out, and far ahead only those I catch up with.
    if (from === 'behind' && v < this.riderV + (shared && kind !== 'bicycle' ? PASS_MS : 0.5)) return false;
    if (from === 'ahead') {
      // On a road with one lane my way I would only push them along. And the slower they go, the more of them I meet.
      if (shared && kind !== 'bicycle') return false;
      if (r(4) * (this.riderV - CYCLIST_MS) > this.riderV - v) return false;
    }
    for (const o of this.vehicles) {
      if (o.dir !== dir) {
        // Towards each other on the same strip of road: never.
        if (dir < 0 ? this.wrongSide(o) && o.d < d : across(u, w, o.u, SIZE[o.kind].w) && o.d > d) return false;
        continue;
      }
      const gap = Math.abs(o.d - d) - l - SIZE[o.kind].l, follower = (o.d - d) * dir > 0 ? v : o.v;
      if (across(u, w, o.u, SIZE[o.kind].w) && gap < 2 + follower * 0.6) return false;
      if (gap < 0.5 && !(isTwoWheeler(kind) || isTwoWheeler(o.kind) || kind === 'bicycle' || o.kind === 'bicycle' || road.half >= TWO_LANES_HALF_M)) return false;
    }
    if (from === 'behind' && kind !== 'bicycle' && !this.clearToPass(kind, u, l, v, riderD, others)) return false;
    for (const o of others) if (across(u, w, o.u, RIDER_HALF_W) && Math.abs(o.d - d) < l + RIDER_HALF_L + 4) return false;
    this.vehicles.push({ id: this.nextId++, kind, dir, d, u, v, slide: 0, habit, looks: r(3) });
    return true;
  }

  /** May one that sets out behind me go by now? */
  private clearToPass(kind: VehicleKind, u: number, l: number, v: number, riderD: number, others: readonly Other[]): boolean {
    const time = (START_BEHIND_M + SET_OUT_M + l + BACK_IN_M + RIDER_HALF_L) / Math.max(0.5, v - this.riderV) + 3;
    const end = Math.min(this.length, riderD + v * time + 10);
    let shares = false;
    for (let d = riderD - START_BEHIND_M; d <= end; d += 9) {
      const r = this.road(d);
      if (!mayDrive(kind, 1, r)) return false;
      if (r.flow === 0 && (r.half < WIDE_HALF_M || u < 0)) shares = true;
    }
    // In company, only by a lane of its own.
    if (others.some((o) => o.d > riderD - 40 && o.d < riderD + AHEAD_M)) {
      if (shares || this.road(riderD).flow === 0) return false;
    }
    if (!shares || isTwoWheeler(kind)) return true;
    return this.vehicles.every((o) => o.dir > 0 || o.d < riderD - 5 || o.d - Math.max(o.v, paceAt(this.road(o.d), this.mix)) * 1.1 * time > end);
  }

  /** `dt` seconds on. `riderD` is how far I am, `others` the riders round me. */
  update(dt: number, riderD: number, others: readonly Other[] = []): void {
    const went = riderD - this.lastD;
    this.lastD = riderD;
    this.others = others;
    if (Math.abs(went) > 40) {
      this.riderV = 0;
      this.fill(riderD);
      return;
    }
    if (dt <= 0) return;
    this.riderV += (Math.max(0, Math.min(30, went / dt)) - this.riderV) * (1 - Math.exp(-dt / 0.8));
    const cyclists: Other[] = [{ d: riderD, u: RIDER_U }, ...others];
    this.drive(dt, cyclists);
    this.leave(riderD);
    this.arrive(dt, riderD, others);
  }

  private drive(dt: number, cyclists: readonly Other[]): void {
    for (const dir of [1, -1] as const) {
      // From the front one to the last.
      const line = this.vehicles.filter((v) => v.dir === dir).sort((a, b) => (b.d - a.d) * dir);
      // The least each may be at so that whoever comes up behind has room: those I ride up to go on.
      const floor = new Map<Vehicle, number>();
      if (dir > 0) for (let i = line.length - 1; i >= 0; i--) {
        const v = line[i]!, { l, w } = SIZE[v.kind];
        let least = -Infinity;
        for (const c of cyclists) if (v.d > c.d && across(v.u, w, c.u, RIDER_HALF_W)) least = Math.max(least, c.d + RIDER_HALF_L + l + MIN_GAP_M);
        for (let j = i + 1; j < line.length; j++) {
          const o = line[j]!, f = floor.get(o);
          if (f !== undefined && across(v.u, w, o.u, SIZE[o.kind].w)) least = Math.max(least, f + SIZE[o.kind].l + l + MIN_GAP_M);
        }
        if (least > -Infinity) floor.set(v, least);
      }
      line.forEach((v, i) => {
        const { l, w } = SIZE[v.kind], road = this.road(v.d);
        let want = Math.min(this.speedOf(v.kind, v.habit, road), this.bends(v.d, dir)), limit = Infinity;
        // Behind someone: no faster than they go by the time I am there.
        const behind = (gap: number, speed: number) => {
          want = Math.min(want, Math.max(0, speed + (gap - 2 - 0.5 * speed) / 1.4));
          limit = Math.min(limit, gap - MIN_GAP_M);
        };
        for (let j = 0; j < i; j++) {
          const o = line[j]!;
          if (across(v.u, w, o.u, SIZE[o.kind].w)) behind((o.d - v.d) * dir - l - SIZE[o.kind].l, o.v);
        }
        if (dir > 0) for (const [k, c] of cyclists.entries()) {
          const ahead = c.d - v.d;
          if (across(v.u, w, c.u, RIDER_HALF_W)) {
            if (ahead > 0) behind(ahead - l - RIDER_HALF_L, k ? 6 : this.riderV);
            else if (-ahead - l - RIDER_HALF_L < 14) want = Math.max(want, this.riderV + 1);
          } else if (!k && v.kind !== 'bicycle' && road.flow === 0 && road.half < WIDE_HALF_M && v.d - l < c.d + BACK_IN_M) want = Math.max(want, Math.min(this.riderV + PASS_MS, 30));
        }
        v.v += Math.max(-SLOW_DOWN * dt, Math.min(SPEED_UP * dt, want - v.v));
        let step = Math.max(0, Math.min(v.v * dt, limit));
        const f = floor.get(v);
        if (f !== undefined) step = Math.max(step, f - v.d);
        v.d += step * dir;
        this.shift(v, dt, road, line, cyclists);
      });
    }
  }

  /** Eases a vehicle across to where it belongs, unless somebody is there. */
  private shift(v: Vehicle, dt: number, road: RoadHere, line: readonly Vehicle[], cyclists: readonly Other[]): void {
    const { l, w } = SIZE[v.kind];
    const passing = v.dir > 0 && v.kind !== 'bicycle' && cyclists.some((c) => v.d - l < c.d + BACK_IN_M && v.d + l > c.d - START_BEHIND_M - 2 * l - 6);
    const to = laneOf(v.kind, v.dir, v.habit, road, passing);
    const slide = Math.max(-SHIFT_MS, Math.min(SHIFT_MS, (to - v.u) * 1.3));
    v.slide += Math.max(-1.6 * dt, Math.min(1.6 * dt, slide - v.slide));
    const u = v.u + v.slide * dt, held = v.slide;
    v.slide = 0;
    const near = (d: number, half: number, room: number) => Math.abs(d - v.d) < l + half + room;
    for (const o of line) {
      if (o === v) continue;
      const s = SIZE[o.kind];
      if (near(o.d, s.l, MIN_GAP_M + 0.5) && across(u, w, o.u, s.w) && !across(v.u, w, o.u, s.w)) return;
    }
    if (v.dir > 0) for (const c of cyclists) if (near(c.d, RIDER_HALF_L, MIN_GAP_M + 1) && across(u, w, c.u, RIDER_HALF_W) && !across(v.u, w, c.u, RIDER_HALF_W)) return;
    v.u = u;
    v.slide = held;
  }

  private leave(riderD: number): void {
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i]!, { l, w } = SIZE[v.kind], ahead = v.d - riderD;
      let gone = v.d <= 0 || v.d >= this.length || !mayDrive(v.kind, v.dir, this.road(v.d));
      if (v.dir < 0) gone ||= ahead + l < -GONE_BEHIND_M || ahead > AHEAD_M + 60;
      else gone ||= ahead > AHEAD_M + 20 || ahead + l < -START_BEHIND_M - 14;
      // The map arrived late and the road is not as it seemed: no crash, one of them was never there.
      if (v.dir < 0) gone ||= this.vehicles.some((o) => o.dir > 0 && o.d < v.d && v.d - o.d < l + SIZE[o.kind].l + 3 && across(v.u, w, o.u, SIZE[o.kind].w));
      if (gone) this.vehicles.splice(i, 1);
    }
  }

  private arrive(dt: number, riderD: number, others: readonly Other[]): void {
    const start = { back: Math.min(this.length, riderD + AHEAD_M), on: riderD - START_BEHIND_M };
    const here = this.road(start.on), there = this.road(start.back), { came, next } = this;
    /** The streams go past their starting places; now and then there is somebody in them. */
    const flow = (way: 'on' | 'back' | 'ahead', speed: number, road: RoadHere): void => {
      const before = Math.floor(came[way] / PLACE_M);
      came[way] += Math.max(0, speed) * dt;
      for (let p = before + 1; p <= Math.floor(came[way] / PLACE_M); p++) {
        const number = p + (way === 'ahead' ? 2_000_003 : 1_000_003);
        if (next[way] === null && roll(this.seed, number, way === 'back' ? -1 : 1) < this.chance(road)) next[way] = number;
      }
    };
    flow('back', paceAt(there, this.mix) + this.riderV, there);
    flow('on', paceAt(here, this.mix) - this.riderV, here);
    flow('ahead', this.riderV - CYCLIST_MS, there);

    // Nobody comes out of nothing at the end of the road, right in front of me.
    const wrong = this.vehicles.some((v) => this.wrongSide(v));
    const wantsBy = this.waited > 5 && this.waited < 40;
    if (next.back !== null && start.back - riderD > 150 && !wrong && !wantsBy && (this.enter(-1, start.back - 0.01, next.back, riderD, others) || there.flow > 0 || there.cls >= NOT_A_ROAD)) next.back = null;
    if (next.ahead !== null) {
      this.enter(1, start.back - 0.01, next.ahead, riderD, others, 'ahead');
      next.ahead = null;
    }
    if (next.on !== null) {
      if (start.on < 0 || here.flow < 0 || here.cls >= NOT_A_ROAD || this.waited > 60) (next.on = null), (this.waited = 0);
      else if (this.enter(1, start.on - SET_OUT_M, next.on, riderD, others, 'behind')) (next.on = null), (this.waited = 0);
      else this.waited += dt;
    }
  }
}
