import type { RideStatus } from '@/ride/rideEngine';
import { type RouteFingerprint, parseFingerprint } from './routeMatch';

export const MAX_NAME_LENGTH = 40;
/** A rider with no update for this long is shown as stale (greyed). */
export const STALE_PEER_MS = 10_000;

export type RiderStatus = RideStatus | 'idle';

/** What each rider broadcasts about themselves, about once a second. */
export interface RiderState {
  id: string;
  name: string;
  status: RiderStatus;
  /** Along the shared route, m. */
  distance: number;
  /** Simulated speed, m/s. */
  speed: number;
  power: number;
  wkg: number;
  heartRate: number | null;
}

/** Another rider as seen locally; `receivedAt` is this browser's clock, so clock differences don't matter. */
export interface Peer extends RiderState {
  receivedAt: number;
}

/** Someone present in the room (Realtime presence). */
export interface Member {
  id: string;
  name: string;
  host: boolean;
  /** Host only: the room has keep-together switched on. */
  together?: boolean;
  /** Host only: the room's route (the host's GPX and video), for riders to compare their files. */
  route?: RouteFingerprint;
}

const STATUSES: readonly RiderStatus[] = ['idle', 'ready', 'riding', 'paused', 'finished'];

const num = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : null;

export function cleanName(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  return s.slice(0, MAX_NAME_LENGTH) || 'Rider';
}

/**
 * Checks a state message from another browser. Anyone with the room code can
 * send anything, so every field is validated and clamped; returns null for
 * messages that aren't a rider state.
 */
export function parseRiderState(payload: unknown): RiderState | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p.id !== 'string' || p.id.length === 0 || p.id.length > 64) return null;
  const status = STATUSES.includes(p.status as RiderStatus) ? (p.status as RiderStatus) : null;
  const distance = num(p.distance, 0, 1e7);
  const speed = num(p.speed, 0, 50);
  const power = num(p.power, 0, 3000);
  const wkg = num(p.wkg, 0, 30);
  if (status === null || distance === null || speed === null || power === null || wkg === null) return null;
  return {
    id: p.id,
    name: cleanName(p.name),
    status,
    distance,
    speed,
    power,
    wkg,
    heartRate: num(p.heartRate, 0, 250),
  };
}

export function parseMember(meta: unknown): Member | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const m = meta as Record<string, unknown>;
  if (typeof m.id !== 'string' || m.id.length === 0 || m.id.length > 64) return null;
  const host = m.host === true;
  // Only the host's flags mean anything.
  const route = host ? parseFingerprint(m.route) : null;
  return {
    id: m.id,
    name: cleanName(m.name),
    host,
    ...(host && m.together === true ? { together: true } : {}),
    ...(route ? { route } : {}),
  };
}

export const isStale = (peer: Peer, now: number): boolean => now - peer.receivedAt > STALE_PEER_MS;

/**
 * Gap from me to another rider: "+120 m · 14 s" means they're 120 m ahead,
 * about 14 s at my speed. Under 5 m reads as "together".
 */
export function describeGap(theirDistance: number, myDistance: number, mySpeed: number): string {
  const d = theirDistance - myDistance;
  if (Math.abs(d) < 5) return 'together';
  const metres = Math.abs(d) >= 1000 ? `${(Math.abs(d) / 1000).toFixed(2)} km` : `${Math.round(Math.abs(d))} m`;
  const secs = mySpeed > 1 ? Math.round(Math.abs(d) / mySpeed) : null;
  const time = secs === null ? '' : secs >= 60 ? ` · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : ` · ${secs} s`;
  return `${d > 0 ? '+' : '−'}${metres}${time}`;
}
