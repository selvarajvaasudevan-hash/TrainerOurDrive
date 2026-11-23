/**
 * Room codes: 6 characters from an alphabet without look-alikes (no I, O, 0, 1),
 * so they're easy to read out over a call. 32⁶ ≈ 1 billion codes.
 * Must match the check constraint in supabase/migrations/*_rooms.sql.
 */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;

export function newRoomCode(random: (n: number) => Uint8Array = randomBytes): string {
  // 256 is a multiple of 32, so `byte % 32` is unbiased.
  return Array.from(random(CODE_LENGTH), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

/** Tidies what someone typed or pasted ("abc-def", " ABC DEF ") into a code, or null if it can't be one. */
export function normalizeRoomCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, '');
  return CODE_RE.test(code) ? code : null;
}

/** The room code in a page URL's ?room= parameter, if valid. */
export function roomCodeFromUrl(search: string): string | null {
  const raw = new URLSearchParams(search).get('room');
  return raw ? normalizeRoomCode(raw) : null;
}
