import type { SupabaseClient } from '@supabase/supabase-js';
import { newRoomCode } from './roomCode';
import { MAX_ROUTE_NAME, type SharedPoint } from './routeShare';

export interface RoomRecord {
  code: string;
  routeName: string;
  route: unknown;
}

const UNIQUE_VIOLATION = '23505';
const MISSING_TABLE = '42P01';
const MISSING_FUNCTION = 'PGRST202';

function setupHint(code: string | undefined): string {
  return code === MISSING_TABLE || code === MISSING_FUNCTION
    ? ' The rooms table is missing: run supabase/migrations/*_rooms.sql in the Supabase SQL editor.'
    : '';
}

/** Stores a new room with its route and returns its code. Retries on the (rare) code collision. */
export async function createRoom(db: SupabaseClient, routeName: string, route: SharedPoint[]): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newRoomCode();
    const { error } = await db.from('rooms').insert({ code, route_name: routeName.slice(0, MAX_ROUTE_NAME), route });
    if (!error) return code;
    if (error.code !== UNIQUE_VIOLATION) {
      throw new Error(`Couldn't create the room: ${error.message}.${setupHint(error.code)}`);
    }
  }
  throw new Error("Couldn't create the room: no free code found. Try again.");
}

/** Reads a room by code; null when there's no such room (or it expired). */
export async function fetchRoom(db: SupabaseClient, code: string): Promise<RoomRecord | null> {
  const { data, error } = await db.rpc('get_room', { room_code: code });
  if (error) throw new Error(`Couldn't open room ${code}: ${error.message}.${setupHint(error.code)}`);
  const row = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
  if (!row) return null;
  return { code, routeName: String(row.route_name ?? ''), route: row.route };
}
