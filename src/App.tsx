import { useEffect } from 'react';
import { AccountCard } from '@/components/AccountCard';
import { CalibrationCard } from '@/components/CalibrationCard';
import { Checklist } from '@/components/Checklist';
import { ControlCard } from '@/components/ControlCard';
import { Diagnostics } from '@/components/Diagnostics';
import { HeartRateCard } from '@/components/HeartRateCard';
import { LiveTiles } from '@/components/LiveTiles';
import { RidePanel } from '@/components/RidePanel';
import { RideView } from '@/components/RideView';
import { RoomCard } from '@/components/RoomCard';
import { SpinterraLogo } from '@/components/SpinterraLogo';
import { SiteFooter, footerVisible } from '@/components/SiteFooter';
import { SupportBanner } from '@/components/SupportBanner';
import { SupportStrip } from '@/components/SupportStrip';
import { ThanksToast } from '@/components/ThanksToast';
import { TrainerCard } from '@/components/TrainerCard';
import { initAutoRide } from '@/ride/autoRide';
import { initSimRider, simWatts } from '@/dev/simRider';
import { devStartMetres } from '@/dev/devStart';
import { useRide } from '@/store/ride';

export function App() {
  // Start and pause rides by pedalling.
  useEffect(() => initAutoRide(), []);
  // Testing aid: ?sim=<watts> rides at constant power with no trainer.
  useEffect(() => initSimRider(), []);
  const sim = simWatts();
  const devStart = devStartMetres();
  const footer = useRide((s) => footerVisible(s.viewOpen, s.ride?.status ?? null));

  return (
    <div className="app">
      {/* Like the footer, not behind the ride view or during a ride. */}
      {footer && <SupportStrip />}
      <ThanksToast />
      <header className="app-header">
        <h1>
          <SpinterraLogo variant="full" size={40} />
        </h1>
        <p className="muted">Ride real roads indoors, with friends.</p>
      </header>

      {(sim !== null || devStart !== null) && (
        <div className="banner banner--sim" role="status">
          <strong>For testing only.</strong>
          {sim !== null && (
            <>
              {' '}
              Simulated rider: riding at {sim} W with no trainer (<code>?sim={sim}</code>); resistance commands go
              nowhere. Start with <strong>Start ride</strong> or the host's countdown.
            </>
          )}
          {devStart !== null && (
            <>
              {' '}
              Rides start at {(devStart / 1000).toFixed(2)} km along the route (<code>?start={devStart}</code>). These
              test rides aren't recorded, saved or uploaded.
            </>
          )}
        </div>
      )}

      <SupportBanner />

      <section className="devices" aria-label="Devices">
        <TrainerCard />
        <HeartRateCard />
      </section>

      <AccountCard />
      <RoomCard />
      <RidePanel />
      <ControlCard />
      <CalibrationCard />
      <LiveTiles />
      <Checklist />
      <Diagnostics />
      {/* Opens its pages in a new tab: leaving this one would disconnect the trainer. */}
      {footer && <SiteFooter newTab />}
      <RideView />
    </div>
  );
}
