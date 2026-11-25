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
import { SupportBanner } from '@/components/SupportBanner';
import { TrainerCard } from '@/components/TrainerCard';
import { initAutoRide } from '@/ride/autoRide';

export function App() {
  // Start and pause rides by pedalling.
  useEffect(() => initAutoRide(), []);

  return (
    <div className="app">
      <header className="app-header">
        <h1>TrainerOurDrive</h1>
        <p className="muted">Milestone 5: accounts and saved rides, on top of group rooms</p>
      </header>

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
      <RideView />
    </div>
  );
}
