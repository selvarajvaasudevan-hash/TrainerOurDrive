import { Checklist } from '@/components/Checklist';
import { Diagnostics } from '@/components/Diagnostics';
import { Footer } from '@/components/Footer';
import { HeartRateCard } from '@/components/HeartRateCard';
import { LiveTiles } from '@/components/LiveTiles';
import { SupportBanner } from '@/components/SupportBanner';
import { TrainerCard } from '@/components/TrainerCard';

export function App() {
  return (
    <div className="app">
      <header className="app-header">
        <h1>TrainerOurDrive</h1>
        <p className="muted">Milestone 1: connect your trainer and read live watts</p>
      </header>

      <SupportBanner />

      <section className="devices" aria-label="Devices">
        <TrainerCard />
        <HeartRateCard />
      </section>

      <LiveTiles />
      <Checklist />
      <Diagnostics />
      <Footer />
    </div>
  );
}
