import { STALE_AFTER_MS } from '@/config';
import { loadRoute, rideIsInProgress, startRide } from '@/ride/rideSession';
import { useLive } from '@/store/live';
import { useRide } from '@/store/ride';
import { displayName, saveName, useRoom } from '@/store/room';
import type { Member, RiderState } from './peers';
import { createRoom, fetchRoom } from './roomApi';
import { RoomChannel } from './roomChannel';
import { normalizeRoomCode } from './roomCode';
import { routeFromShared, shareRoute } from './routeShare';
import { supabase } from './supabase';

/** Group start countdown, ms. */
export const COUNTDOWN_MS = 10_000;
/** How often my state is broadcast. */
const SEND_EVERY_MS = 1000;

let channel: RoomChannel | null = null;
let sendTimer: ReturnType<typeof setInterval> | null = null;
let startTimer: ReturnType<typeof setTimeout> | null = null;

const room = () => useRoom.getState();

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** My state as broadcast to the room. */
export function myState(): RiderState {
  const { myId, name } = room();
  const ride = useRide.getState().ride;
  const live = useLive.getState();
  const now = Date.now();
  const fresh = (r: { value: number; at: number } | null) => (r && now - r.at <= STALE_AFTER_MS ? r.value : null);
  const power = ride?.status === 'riding' ? (fresh(live.power) ?? 0) : 0;
  return {
    id: myId,
    name: displayName(name),
    status: ride?.status ?? 'idle',
    distance: ride?.distance ?? 0,
    speed: ride?.speed ?? 0,
    power,
    wkg: live.rider.riderKg > 0 ? power / live.rider.riderKg : 0,
    heartRate: fresh(live.heartRate),
  };
}

function setUrlRoom(code: string | null): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  window.history.replaceState(null, '', url);
}

async function connect(code: string, host: boolean): Promise<void> {
  const db = await supabase();
  const s = room();
  const me: Member = { id: s.myId, name: displayName(s.name), host };
  const next = new RoomChannel(db, code, me, {
    onMembers: (members) => room().setMembers(members),
    onState: (state) => room().upsertPeer(state, Date.now()),
    onStart: (inMs, from) => scheduleStart(inMs, `${from} started the group ride.`),
    onLost: (message) => {
      room().patch({ error: `${message} Leave and join again to reconnect.` });
    },
  });
  await next.join();
  channel = next;
  room().patch({ status: 'joined', code, isHost: host, error: null });
  setUrlRoom(code);
  next.sendState(myState());
  sendTimer = setInterval(() => channel?.sendState(myState()), SEND_EVERY_MS);
}

function guardStart(name: string): string | null {
  if (name.trim().length === 0) return 'Enter your name first, so others know who you are.';
  if (room().status !== 'idle') return 'Leave the current room first.';
  if (rideIsInProgress()) return 'End your current ride before joining a room.';
  return null;
}

/** Creates a room for the loaded route and joins it as host. */
export async function createAndJoin(name: string): Promise<void> {
  const problem = guardStart(name);
  const route = useRide.getState().route;
  if (problem || !route) {
    room().patch({ error: problem ?? 'Load a route first: the room rides the route you have loaded.' });
    return;
  }
  saveName(name.trim());
  room().patch({ name: name.trim(), status: 'connecting', error: null, notice: null });
  try {
    const shared = shareRoute(route);
    const db = await supabase();
    const code = await createRoom(db, route.name, shared);
    // Ride the same thinned route as everyone else, so distances match exactly.
    loadRoute(routeFromShared(route.name, shared));
    await connect(code, true);
  } catch (err) {
    room().reset();
    room().patch({ error: errorText(err) });
  }
}

/** Joins a room by its code and loads its route. */
export async function joinRoom(name: string, codeInput: string): Promise<void> {
  const code = normalizeRoomCode(codeInput);
  const problem = guardStart(name) ?? (code ? null : 'A room code is 6 letters and digits, like K7M2QX.');
  if (problem || !code) {
    room().patch({ error: problem });
    return;
  }
  saveName(name.trim());
  room().patch({ name: name.trim(), status: 'connecting', error: null, notice: null });
  try {
    const db = await supabase();
    const record = await fetchRoom(db, code);
    if (!record) throw new Error(`No room ${code}. Check the code; rooms last 14 days.`);
    if (!loadRoute(routeFromShared(record.routeName, record.route))) {
      throw new Error('End your current ride before joining a room.');
    }
    await connect(code, false);
  } catch (err) {
    room().reset();
    room().patch({ error: errorText(err) });
  }
}

export async function leaveRoom(): Promise<void> {
  if (sendTimer) clearInterval(sendTimer);
  sendTimer = null;
  cancelCountdown();
  const leaving = channel;
  channel = null;
  room().reset();
  setUrlRoom(null);
  await leaving?.leave().catch(() => undefined);
}

/** Host only: turns keep-together on or off for everyone in the room. */
export async function setKeepTogether(on: boolean): Promise<void> {
  if (!channel || !room().isHost) return;
  try {
    await channel.setTogether(on);
    // Presence echoes back to every member, me included, which updates the store.
  } catch (err) {
    room().patch({ error: errorText(err) });
  }
}

/** Host only: starts everyone's ride after a countdown. */
export function startGroupRide(): void {
  if (!channel || !room().isHost) return;
  channel.sendStart(COUNTDOWN_MS);
  scheduleStart(COUNTDOWN_MS, null);
}

function cancelCountdown(): void {
  if (startTimer) clearTimeout(startTimer);
  startTimer = null;
  room().patch({ countdownEndsAt: null });
}

/**
 * Starts my ride when the countdown ends. The delay is relative, so computer
 * clocks needn't agree; network delay shifts riders by a fraction of a second.
 */
function scheduleStart(inMs: number, notice: string | null): void {
  cancelCountdown();
  room().patch({ countdownEndsAt: Date.now() + inMs, notice });
  startTimer = setTimeout(() => {
    startTimer = null;
    room().patch({ countdownEndsAt: null });
    const status = useRide.getState().ride?.status;
    const trainer = useLive.getState().trainer.status;
    if (status !== 'ready' && status !== 'finished') {
      room().patch({ notice: status ? 'You were already riding, so your ride carried on.' : null });
      return;
    }
    if (trainer !== 'connected' && trainer !== 'reconnecting') {
      room().patch({ notice: 'The group started. Connect your trainer and press Start ride to join in.' });
      return;
    }
    startRide();
    room().patch({ notice: 'Go!' });
  }, inMs);
}
