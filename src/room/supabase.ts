import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from '@/config';

/** True when the Supabase URL and publishable key are set (rooms are available). */
export const roomsConfigured = (): boolean => Boolean(SUPABASE_URL && SUPABASE_KEY);

let client: Promise<SupabaseClient> | null = null;

/**
 * The Supabase client, loaded on first use so solo riders never download it.
 * No auth session is kept: rooms work with the publishable key alone until
 * accounts arrive in M5.
 */
export function supabase(): Promise<SupabaseClient> {
  if (!roomsConfigured()) return Promise.reject(new Error('Group rooms are not set up on this site.'));
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL!, SUPABASE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }),
  );
  return client;
}
