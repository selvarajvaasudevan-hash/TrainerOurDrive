import { useEffect, useState } from 'react';
import type { SavedRide } from '@/account/accountApi';
import {
  downloadSavedRide,
  initAccount,
  removeSavedRide,
  saveLastRide,
  signInWithEmail,
  signOut,
} from '@/account/accountSession';
import { useNow } from '@/hooks/useNow';
import { useAccount } from '@/store/account';
import { useRide } from '@/store/ride';
import { formatTime } from './RidePanel';

/**
 * Optional account: sign in with an emailed link to keep your name, weight and
 * difficulty on every device and to save finished rides online. Everything
 * else works without signing in.
 */
export function AccountCard() {
  const status = useAccount((s) => s.status);
  const error = useAccount((s) => s.error);
  const notice = useAccount((s) => s.notice);

  useEffect(() => initAccount(), []);

  if (status === 'off') return null;

  return (
    <section className="card account-card" aria-labelledby="account-title">
      <div className="control-card__head">
        <h2 id="account-title">Account</h2>
        {status === 'signedIn' && <span className="status status--connected">Signed in</span>}
      </div>

      {status === 'loading' && <p className="muted small">Checking sign-in…</p>}
      {status === 'signedOut' && <SignInForm />}
      {status === 'signedIn' && <SignedIn />}

      {notice && <p className="small">{notice}</p>}
      {error && (
        <p className="device-card__error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function SignInForm() {
  const sending = useAccount((s) => s.sending);
  const sentTo = useAccount((s) => s.sentTo);
  const resendAt = useAccount((s) => s.resendAt);
  const [email, setEmail] = useState('');
  const now = useNow(1000);
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));

  return (
    <form
      className="account-form"
      onSubmit={(e) => {
        e.preventDefault();
        void signInWithEmail(email);
      }}
    >
      <p className="muted small">
        Optional. Sign in to keep your name, weight and difficulty on every device, and to save your rides online. No
        password: we email you a link.
      </p>
      <div className="account-form__row">
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </label>
        <button type="submit" className="btn" disabled={sending || wait > 0 || email.trim() === ''}>
          {sending ? 'Sending…' : wait > 0 ? `Resend in ${wait} s` : sentTo ? 'Send again' : 'Email me a link'}
        </button>
      </div>
      {sentTo && (
        <p className="small" role="status">
          Link sent to <strong>{sentTo}</strong>. Open it on this device and you're signed in. Check spam if it
          doesn't arrive in a minute or two.
        </p>
      )}
    </form>
  );
}

function SignedIn() {
  const email = useAccount((s) => s.email);
  const busy = useAccount((s) => s.busy);
  const rides = useAccount((s) => s.rides);
  const ridesLoading = useAccount((s) => s.ridesLoading);
  const lastRide = useRide((s) => s.lastRide);
  const canSaveLast = lastRide !== null && lastRide.ended && !lastRide.cloudSaved && lastRide.samples > 0;

  return (
    <div className="account-in">
      <div className="account-in__who">
        <span>
          Signed in as <strong>{email ?? 'you'}</strong>
        </span>
        <button type="button" className="btn btn--secondary" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
      <p className="muted small">Your name, weight and difficulty are saved to your account and follow you to other devices.</p>

      {canSaveLast && (
        <div className="account-in__save">
          <span className="small">
            Your last ride ({lastRide.routeName}) isn't saved to your account yet.
          </span>
          <button type="button" className="btn" disabled={busy} onClick={() => void saveLastRide()}>
            {busy ? 'Saving…' : 'Save to my account'}
          </button>
        </div>
      )}

      <h3 className="account-in__heading">My rides</h3>
      {ridesLoading && rides.length === 0 && <p className="muted small">Loading…</p>}
      {!ridesLoading && rides.length === 0 && (
        <p className="muted small">No saved rides yet. Rides over a minute long are saved here when you end them.</p>
      )}
      {rides.length > 0 && (
        <ul className="rides-list">
          {rides.map((r) => (
            <RideItem key={r.id} ride={r} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RideItem({ ride }: { ride: SavedRide }) {
  const when = new Date(ride.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <li className="rides-list__item">
      <div>
        <p className="small">
          <strong>{ride.routeName}</strong> · {when}
        </p>
        <p className="muted small">
          {(ride.distanceM / 1000).toFixed(2)} km · {formatTime(ride.movingMs)}
          {ride.avgPowerW !== null && ` · ${Math.round(ride.avgPowerW)} W avg`}
          {ride.climbedM >= 1 && ` · ${Math.round(ride.climbedM)} m up`}
        </p>
      </div>
      <div className="button-row">
        <button type="button" className="btn btn--secondary" onClick={() => void downloadSavedRide(ride)}>
          Download .FIT
        </button>
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => {
            if (window.confirm(`Delete "${ride.routeName}" from ${when}? This can't be undone.`)) void removeSavedRide(ride);
          }}
        >
          Delete
        </button>
      </div>
    </li>
  );
}
