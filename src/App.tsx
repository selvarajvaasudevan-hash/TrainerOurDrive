import { Checklist } from '@/components/Checklist';
import { ControlCard } from '@/components/ControlCard';
import { Diagnostics } from '@/components/Diagnostics';
import { Footer } from '@/components/Footer';
import { HeartRateCard } from '@/components/HeartRateCard';
import { LiveTiles } from '@/components/LiveTiles';
import { RidePanel } from '@/components/RidePanel';
import { RideView } from '@/components/RideView';
import { RoomCard } from '@/components/RoomCard';
import { SupportBanner } from '@/components/SupportBanner';
import { TrainerCard } from '@/components/TrainerCard';

export function App() {
  return (
    <div className="app">
      <header className="app-header">
        <h1>TrainerOurDrive</h1>
        <p className="muted">Milestone 4: ride a route together in a group room</p>
      </header>

      <SupportBanner />

      <section className="devices" aria-label="Devices">
        <TrainerCard />
        <HeartRateCard />
      </section>

      <RoomCard />
      <RidePanel />
      <ControlCard />
      <LiveTiles />
      <Checklist />
      <Diagnostics />
      <Footer />
      <RideView />
    </div>
  );
}
