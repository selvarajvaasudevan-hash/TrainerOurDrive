/**
 * Public URL of this project's source, linked in the footer. AGPL-3.0 §13
 * requires offering the source to everyone who uses the hosted site.
 * Set VITE_SOURCE_URL in .env.local and in the Vercel project settings.
 */
export const SOURCE_URL: string | null = import.meta.env.VITE_SOURCE_URL?.trim() || null;

/** Supabase project for group rooms. Both are public by design; null when not set up. */
export const SUPABASE_URL: string | null = import.meta.env.VITE_SUPABASE_URL?.trim() || null;
export const SUPABASE_KEY: string | null = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || null;

/**
 * MapTiler key for the ride view's satellite map. Public by design (it goes to every browser);
 * restrict it to this site's domains in MapTiler Cloud. Without it the satellite panel is hidden.
 * Read when called rather than once at load, so tests can set it per test (vi.stubEnv) instead
 * of depending on whatever the build machine has.
 */
export function mapTilerKey(): string | null {
  return import.meta.env.VITE_MAPTILER_KEY?.trim() || null;
}

/** The business behind the site, shown in the footer and on the Privacy and Terms pages. */
export const BUSINESS_LINE = 'Spinterra is a product of Vaasu Software Solutions, Halifax, Nova Scotia, Canada';
/** Where people write, including to have their data deleted. */
export const CONTACT_EMAIL = 'selvaraj.vaasudevan@gmail.com';
/** The Ko-fi page for tips. A plain link: no Ko-fi script is loaded. */
export const KOFI_URL = 'https://ko-fi.com/spinterra';

/** Readings older than this are shown as "--". */
export const STALE_AFTER_MS = 3000;
