import { create } from 'zustand';
import { type Member, type Peer, type RiderState, cleanName } from '@/room/peers';
import type { RouteFingerprint } from '@/room/routeMatch';

const NAME_KEY = 'trainerourdrive.name';

function loadName(): string {
  try {
    return globalThis.localStorage?.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveName(name: string): void {
  try {
    globalThis.localStorage?.setItem(NAME_KEY, name);
  } catch {
    // Not saved; it still applies for this visit.
  }
}

/** Fresh per page load, so two tabs on one computer are two riders (handy for testing). */
function newRiderId(): string {
  return globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
}

export type RoomStatus = 'idle' | 'connecting' | 'joined';

interface RoomState {
  myId: string;
  name: string;
  status: RoomStatus;
  code: string | null;
  isHost: boolean;
  members: Member[];
  /** The host has keep-together on (pulls the group closer). */
  together: boolean;
  /** The room's route as the host has it (GPX, video), from the host's presence. */
  hostRoute: RouteFingerprint | null;
  /** Other riders' latest states, by id. */
  peers: Record<string, Peer>;
  /** Local clock time the group ride starts, while a countdown runs. */
  countdownEndsAt: number | null;
  error: string | null;
  /** Something worth telling the rider that isn't an error. */
  notice: string | null;

  setName(name: string): void;
  patch(p: Partial<Omit<RoomState, 'patch' | 'setName' | 'upsertPeer' | 'setMembers' | 'reset'>>): void;
  upsertPeer(state: RiderState, receivedAt: number): void;
  setMembers(members: Member[]): void;
  reset(): void;
}

export const useRoom = create<RoomState>()((set) => ({
  myId: newRiderId(),
  name: loadName(),
  status: 'idle',
  code: null,
  isHost: false,
  members: [],
  together: false,
  hostRoute: null,
  peers: {},
  countdownEndsAt: null,
  error: null,
  notice: null,

  setName: (name) => set({ name }),
  patch: (p) => set(p),
  upsertPeer: (state, receivedAt) => set((s) => ({ peers: { ...s.peers, [state.id]: { ...state, receivedAt } } })),
  // Riders who left the room drop off the list.
  setMembers: (members) =>
    set((s) => ({
      members,
      together: members.find((m) => m.host)?.together === true,
      hostRoute: members.find((m) => m.host)?.route ?? null,
      peers: Object.fromEntries(Object.entries(s.peers).filter(([id]) => members.some((m) => m.id === id))),
    })),
  reset: () =>
    set({
      status: 'idle',
      code: null,
      isHost: false,
      members: [],
      together: false,
      hostRoute: null,
      peers: {},
      countdownEndsAt: null,
      notice: null,
    }),
}));

export const displayName = (name: string): string => cleanName(name);
