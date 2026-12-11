import { SUPPORT_URL } from '@/config';
import { useNow } from '@/hooks/useNow';
import { finishRide } from '@/ride/rideSession';
import { type FinishState, useRide } from '@/store/ride';
import { SupportIcon } from './SupportIcon';
import { NEW_TAB } from './supportLink';

function duration(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/**
 * The end of the route: a "finish line in N m" strip over the last 200 m, then
 * a summary of the ride with a countdown until the ride view closes, and a
 * button to stop at once. Shown inside the full-screen view, or on the page.
 */
export function FinishBanner({ floating = false }: { floating?: boolean }) {
  const finish = useRide((s) => s.finish);
  const now = useNow(250);
  return <FinishBannerView finish={finish} now={now} floating={floating} />;
}

/** The banner itself, from props: the clock and state come from FinishBanner. */
export function FinishBannerView({ finish, now, floating = false }: { finish: FinishState | null; now: number; floating?: boolean }) {
  if (!finish) return null;
  const className = (extra: string) => `finish-banner ${extra}${floating ? ' finish-banner--floating' : ''}`;

  if (finish.phase === 'approaching') {
    return (
      <div className={className('finish-banner--approach')} role="status" aria-live="polite">
        🏁 Finish line in <strong>{finish.remainingM} m</strong>
      </div>
    );
  }

  const { summary } = finish;
  const secondsLeft = Math.max(0, Math.ceil((finish.endsAt - now) / 1000));
  return (
    <section className={className('finish-banner--done')} role="alertdialog" aria-label="Ride complete">
      <h3>🏁 Ride complete</h3>
      <p className="finish-banner__route">{summary.routeName}</p>
      <dl className="finish-banner__stats">
        <div>
          <dt>Distance</dt>
          <dd>{(summary.distanceM / 1000).toFixed(2)} km</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{duration(summary.movingMs)}</dd>
        </div>
        <div>
          <dt>Avg speed</dt>
          <dd>{summary.avgSpeedKmh.toFixed(1)} km/h</dd>
        </div>
        <div>
          <dt>Avg power</dt>
          <dd>{Math.round(summary.avgPowerW)} W</dd>
        </div>
        <div>
          <dt>Climbed</dt>
          <dd>{Math.round(summary.climbedM)} m</dd>
        </div>
      </dl>
      <p className="small finish-banner__note">
        Your ride is saved. Ease off the pedals: the trainer is flat. Closing in <strong>{secondsLeft}</strong> s.
      </p>
      <button type="button" className="btn" onClick={finishRide}>
        Stop now
      </button>
      {/* Only once the ride is over. Always a new tab, so the trainer stays connected. */}
      {SUPPORT_URL && (
        <p className="small muted">
          Nice ride! Spinterra is free. A tip keeps it running.{' '}
          <a href={SUPPORT_URL} {...NEW_TAB}>
            <SupportIcon />
            Support
          </a>
        </p>
      )}
    </section>
  );
}
