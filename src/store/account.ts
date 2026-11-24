import { create } from 'zustand';
import type { SavedRide } from '@/account/accountApi';

/**
 * off: accounts aren't set up on this site (no Supabase). loading: checking
 * for a saved sign-in. signedOut / signedIn: the two normal states.
 */
export type AccountStatus = 'off' | 'loading' | 'signedOut' | 'signedIn';

interface AccountState {
  status: AccountStatus;
  userId: string | null;
  email: string | null;
  rides: SavedRide[];
  ridesLoading: boolean;
  /** A sign-in email is being sent. */
  sending: boolean;
  /** Local time before which another email can't be requested (Supabase rate-limits them). */
  resendAt: number;
  /** Where the last sign-in email went. */
  sentTo: string | null;
  /** Saving the last ride, or another account action, is in progress. */
  busy: boolean;
  error: string | null;
  notice: string | null;
  patch(p: Partial<Omit<AccountState, 'patch'>>): void;
}

export const useAccount = create<AccountState>()((set) => ({
  status: 'loading',
  userId: null,
  email: null,
  rides: [],
  ridesLoading: false,
  sending: false,
  resendAt: 0,
  sentTo: null,
  busy: false,
  error: null,
  notice: null,
  patch: (p) => set(p),
}));
