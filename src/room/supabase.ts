import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from '@/config';

/** True when the Supabase URL and publishable key are set (rooms and accounts are available). */
export const roomsConfigured = (): boolean => Boolean(SUPABASE_URL && SUPABASE_KEY);

let client: Promise<SupabaseClient> | null = null;

/**
 * The Supabase client, loaded on first use so solo riders never download it.
 *
 * It keeps a sign-in session in the browser (for optional accounts) and picks
 * up a magic-link sign-in from the page URL. Rooms work with or without a
 * session: the same policies allow the anonymous and signed-in roles.
 */
export function supabase(): Promise<SupabaseClient> {
  if (!roomsConfigured()) return Promise.reject(new Error('Group rooms are not set up on this site.'));
  client ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL!, SUPABASE_KEY!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        // The link in the email works on any device, not just the one that asked for it.
        flowType: 'implicit',
      },
    }),
  );
  return client;
}

/**
 * True when a sign-in is waiting to be picked up: a saved session, or a
 * magic-link return in the URL. The client must then be created at page load,
 * not on first use. Riders who never signed in don't download Supabase.
 */
export function signInPending(): boolean {
  if (typeof window === 'undefined') return false;
  const url = `${window.location.hash}${window.location.search}`;
  if (/access_token=|refresh_token=|error_description=/.test(url)) return true;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i) ?? '';
      if (key.startsWith('sb-') && key.endsWith('-auth-token')) return true;
    }
  } catch {
    // Storage blocked: no saved session to find.
  }
  return false;
}
