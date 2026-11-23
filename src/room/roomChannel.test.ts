import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomChannel, type RoomChannelEvents } from './roomChannel';

type Handler = (msg: { payload: unknown }) => void;

/** A stand-in for a Supabase Realtime channel: records sends, lets tests fire events. */
function fakeDb(subscribeStatus: string = 'SUBSCRIBED') {
  const handlers = new Map<string, Handler | (() => void)>();
  let presence: Record<string, unknown[]> = {};
  const sent: unknown[] = [];
  const channel = {
    on(type: string, filter: { event: string }, cb: Handler) {
      handlers.set(`${type}:${filter.event}`, cb);
      return channel;
    },
    subscribe(cb: (status: string, err?: Error) => void) {
      queueMicrotask(() => cb(subscribeStatus));
      return channel;
    },
    track: vi.fn(async () => 'ok'),
    presenceState: () => presence,
    send: vi.fn(async (msg: unknown) => void sent.push(msg)),
  };
  const db = {
    channel: vi.fn(() => channel),
    removeChannel: vi.fn(async () => 'ok'),
  } as unknown as SupabaseClient;
  return {
    db,
    channel,
    sent,
    setPresence(p: Record<string, unknown[]>) {
      presence = p;
      (handlers.get('presence:sync') as () => void)();
    },
    broadcast(event: string, payload: unknown) {
      (handlers.get(`broadcast:${event}`) as Handler)({ payload });
    },
  };
}

function events() {
  return { onMembers: vi.fn(), onState: vi.fn(), onStart: vi.fn(), onLost: vi.fn() } satisfies RoomChannelEvents;
}

const me = { id: 'me', name: 'Vasu', host: false };
const state = (id: string) => ({ id, name: 'X', status: 'riding', distance: 10, speed: 5, power: 100, wkg: 1.2, heartRate: null });

describe('RoomChannel', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('joins room:<code>, announces me, and lists members', async () => {
    const f = fakeDb();
    const ev = events();
    const room = new RoomChannel(f.db, 'K7M2QX', me, ev);
    await room.join();
    expect(f.db.channel).toHaveBeenCalledWith('room:K7M2QX', expect.anything());
    expect(f.channel.track).toHaveBeenCalledWith(me);

    f.setPresence({ me: [{ ...me }], h: [{ id: 'h', name: 'Host', host: true }], junk: [{ name: 'no id' }] });
    expect(ev.onMembers).toHaveBeenLastCalledWith([me, { id: 'h', name: 'Host', host: true }]);
  });

  it('passes on valid states from others and drops junk and my own echo', async () => {
    const f = fakeDb();
    const ev = events();
    await new RoomChannel(f.db, 'K7M2QX', me, ev).join();
    f.broadcast('state', state('other'));
    f.broadcast('state', state('me'));
    f.broadcast('state', { id: 'x', status: 'nope' });
    expect(ev.onState).toHaveBeenCalledTimes(1);
    expect(ev.onState.mock.calls[0]![0]).toMatchObject({ id: 'other' });
  });

  it('accepts a start only from the host, with a sane countdown', async () => {
    const f = fakeDb();
    const ev = events();
    await new RoomChannel(f.db, 'K7M2QX', me, ev).join();
    f.setPresence({ me: [me], h: [{ id: 'h', name: 'Host', host: true }], o: [{ id: 'o', name: 'Other', host: false }] });

    f.broadcast('start', { inMs: 10_000, from: 'o' });
    f.broadcast('start', { inMs: 10_000_000, from: 'h' });
    expect(ev.onStart).not.toHaveBeenCalled();
    f.broadcast('start', { inMs: 10_000, from: 'h' });
    expect(ev.onStart).toHaveBeenCalledWith(10_000, 'Host');
  });

  it('sends my state and the start as broadcasts', async () => {
    const f = fakeDb();
    const room = new RoomChannel(f.db, 'K7M2QX', { ...me, host: true }, events());
    await room.join();
    room.sendState(state('me') as never);
    room.sendStart(10_000);
    expect(f.sent).toEqual([
      { type: 'broadcast', event: 'state', payload: state('me') },
      { type: 'broadcast', event: 'start', payload: { inMs: 10_000, from: 'me' } },
    ]);
    await room.leave();
    expect(f.db.removeChannel).toHaveBeenCalled();
  });

  it('fails to join with a readable error', async () => {
    await expect(new RoomChannel(fakeDb('CHANNEL_ERROR').db, 'K7M2QX', me, events()).join()).rejects.toThrow(
      /Couldn't join the room/,
    );
    const silent = new RoomChannel(fakeDb('NEVER').db, 'K7M2QX', me, events()).join();
    const failed = expect(silent).rejects.toThrow(/Couldn't reach the room server/);
    await vi.advanceTimersByTimeAsync(15_000);
    await failed;
  });
});
