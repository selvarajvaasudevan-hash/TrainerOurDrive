import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { type Member, type RiderState, parseMember, parseRiderState } from './peers';
import type { RouteFingerprint } from './routeMatch';

export interface RoomChannelEvents {
  /** Everyone currently in the room, me included. */
  onMembers(members: Member[]): void;
  /** Another rider's latest state. */
  onState(state: RiderState): void;
  /** The host started the group countdown; the ride starts in `inMs`. */
  onStart(inMs: number, from: string): void;
  /** The connection dropped for good (not the transient reconnects Realtime handles itself). */
  onLost(message: string): void;
}

/** Longest countdown accepted from the network. */
const MAX_COUNTDOWN_MS = 60_000;
const JOIN_TIMEOUT_MS = 15_000;

/**
 * One Realtime channel per room, "room:<code>":
 *  - presence: who's in the room (id, name, host), keyed by rider id;
 *  - broadcast "state": each rider's position and numbers, ~1/s;
 *  - broadcast "start": the host's group countdown.
 * Broadcasts aren't echoed back to the sender.
 */
export class RoomChannel {
  private channel: RealtimeChannel | null = null;
  private left = false;

  constructor(
    private readonly db: SupabaseClient,
    readonly code: string,
    private me: Member,
    private readonly events: RoomChannelEvents,
  ) {}

  /** Subscribes and announces me. Rejects if the channel can't be joined. */
  join(): Promise<void> {
    const channel = this.db.channel(`room:${this.code}`, {
      config: { presence: { key: this.me.id }, broadcast: { self: false, ack: false } },
    });
    this.channel = channel;

    channel
      .on('presence', { event: 'sync' }, () => this.events.onMembers(this.members()))
      .on('broadcast', { event: 'state' }, ({ payload }) => {
        const state = parseRiderState(payload);
        if (state && state.id !== this.me.id) this.events.onState(state);
      })
      .on('broadcast', { event: 'start' }, ({ payload }) => {
        const p = payload as { inMs?: unknown; from?: unknown } | null;
        const inMs = typeof p?.inMs === 'number' && Number.isFinite(p.inMs) ? p.inMs : null;
        if (inMs === null || inMs < 0 || inMs > MAX_COUNTDOWN_MS) return;
        // Ignore starts not from the room's host. Clients are trusted (friends-only
        // app, see SYSTEM_DESIGN.md), so this filters mistakes, not a determined faker.
        const host = this.members().find((m) => m.host);
        if (!host || host.id !== p?.from) return;
        this.events.onStart(inMs, host.name);
      });

    return new Promise((resolve, reject) => {
      let joined = false;
      const timer = setTimeout(() => {
        if (!joined) reject(new Error("Couldn't reach the room server. Check your connection and try again."));
      }, JOIN_TIMEOUT_MS);

      channel.subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          if (joined) return; // re-subscribed after a reconnect; presence is re-sent by track below
          joined = true;
          clearTimeout(timer);
          void channel.track({ ...this.me }).then(() => resolve(), reject);
        } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !joined) {
          clearTimeout(timer);
          reject(new Error(`Couldn't join the room${err?.message ? `: ${err.message}` : ''}.`));
        } else if (status === 'CLOSED' && joined && !this.left) {
          this.events.onLost('Disconnected from the room.');
        }
      });
    });
  }

  members(): Member[] {
    const state = this.channel?.presenceState() ?? {};
    const out: Member[] = [];
    for (const metas of Object.values(state)) {
      const m = parseMember(metas[0]);
      if (m && !out.some((o) => o.id === m.id)) out.push(m);
    }
    return out;
  }

  /** Host only: switches keep-together for the room. It travels in the host's presence, so late joiners get it too. */
  async setTogether(on: boolean): Promise<void> {
    if (!this.me.host) return;
    this.me = { ...this.me, together: on };
    await this.channel?.track({ ...this.me });
  }

  /** Host only: the room's route fingerprint (GPX, and video once chosen), carried in presence. */
  async setRoute(route: RouteFingerprint): Promise<void> {
    if (!this.me.host) return;
    this.me = { ...this.me, route };
    await this.channel?.track({ ...this.me });
  }

  sendState(state: RiderState): void {
    void this.channel?.send({ type: 'broadcast', event: 'state', payload: state });
  }

  sendStart(inMs: number): void {
    void this.channel?.send({ type: 'broadcast', event: 'start', payload: { inMs, from: this.me.id } });
  }

  async leave(): Promise<void> {
    this.left = true;
    const channel = this.channel;
    this.channel = null;
    if (channel) await this.db.removeChannel(channel);
  }
}
