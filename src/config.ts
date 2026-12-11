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
export const CONTACT_EMAIL = 'support@spinterra.ca';
/** The Ko-fi page, the other way to tip. */
export const KOFI_URL = 'https://ko-fi.com/spinterra';

/** The tip page to use for a VITE_SUPPORT_URL value: the value if it's an https URL, otherwise Ko-fi. */
export function supportUrlFrom(value: string | undefined): string {
  const url = value?.trim() ?? '';
  try {
    return new URL(url).protocol === 'https:' ? url : KOFI_URL;
  } catch {
    return KOFI_URL;
  }
}

/**
 * Where the support buttons go. Set VITE_SUPPORT_URL in the Vercel project
 * settings; without it they go to Ko-fi. Plain links only: no payment script is
 * loaded. To show the thank-you message, have the payment page redirect to
 * https://www.spinterra.ca/?thanks=1.
 */
export const SUPPORT_URL: string = supportUrlFrom(import.meta.env.VITE_SUPPORT_URL);

/** Readings older than this are shown as "--". */
export const STALE_AFTER_MS = 3000;
