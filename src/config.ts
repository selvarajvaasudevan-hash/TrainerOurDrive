/**
 * Public URL of this project's source, linked in the footer. AGPL-3.0 §13
 * requires offering the source to everyone who uses the hosted site.
 * Set VITE_SOURCE_URL in .env.local and in the Vercel project settings.
 */
export const SOURCE_URL: string | null = import.meta.env.VITE_SOURCE_URL?.trim() || null;

/** Readings older than this are shown as "--". */
export const STALE_AFTER_MS = 3000;
