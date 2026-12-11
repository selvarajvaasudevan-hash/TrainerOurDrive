import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import sql from '../../supabase/migrations/20261210120000_rooms_tighten.sql?raw';
import { createRoom, fetchRoom } from './roomApi';

describe('rooms and the database rules', () => {
  it('sends only the columns the database allows to be inserted', async () => {
    let sent: Record<string, unknown> = {};
    const db = {
      from: () => ({
        insert: async (row: Record<string, unknown>) => {
          sent = row;
          return { error: null };
        },
      }),
    } as unknown as SupabaseClient;
    await createRoom(db, 'Loop', [
      [1, 2, 3],
      [4, 5, 6],
    ]);
    const granted = /grant insert \(([^)]+)\) on public\.rooms/.exec(sql)![1]!.split(',').map((c) => c.trim());
    expect(Object.keys(sent).sort()).toEqual(granted.sort());
  });

  it('reads a room from what get_room returns: the name and route, not the code', async () => {
    const db = {
      rpc: async () => ({ data: [{ route_name: 'Loop', route: [[1, 2, 3]] }], error: null }),
    } as unknown as SupabaseClient;
    await expect(fetchRoom(db, 'ABC234')).resolves.toEqual({ code: 'ABC234', routeName: 'Loop', route: [[1, 2, 3]] });
    expect(sql).toContain('returns table (route_name text, route jsonb)');
  });
});
