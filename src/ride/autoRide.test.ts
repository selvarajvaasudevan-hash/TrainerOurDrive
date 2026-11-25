import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { demoRoute } from '@/route/demoRoute';
import { useLive } from '@/store/live';
import { useRide } from '@/store/ride';
import { useRoom } from '@/store/room';
import { checkAutoRide, resetAutoRide } from './autoRide';
import { finishRide, loadRoute, pauseRide } from './rideSession';

const startGroupRide = vi.hoisted(() => vi.fn());
vi.mock('@/room/roomSession', () => ({ startGroupRide }));

const status = () => useRide.getState().ride?.status;

/**
 * Runs `seconds` of trainer data at 4 Hz, checking auto-ride each step. A null
 * power sends nothing at all (an idle or asleep trainer); a stopped rider on a
 * live trainer sends explicit zeros, as a Vortex does.
 */
function feed(seconds: number, power: number | null, cadence = 85): void {
  for (let i = 0; i < seconds * 4; i++) {
    if (power !== null) useLive.getState().ingestTrainer({ power, cadence }, { source: 'test', hex: '' });
    vi.advanceTimersByTime(250);
    checkAutoRide();
  }
}

/** A fresh trainer: connected, with no readings left over from an earlier test. */
function connectTrainer(): void {
  useLive.setState((s) => ({ power: null, cadence: null, trainer: { ...s.trainer, status: 'connected' } }));
}

describe('auto start and pause by pedalling', () => {
  beforeAll(() => vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());

  beforeEach(() => {
    if (status() === 'riding' || status() === 'paused') finishRide();
    useRide.setState({ autoStart: true, lastRide: null, autoPaused: false, finish: null });
    useRoom.getState().reset();
    startGroupRide.mockClear();
    connectTrainer();
    loadRoute(demoRoute());
    resetAutoRide();
  });

  it('starts the ride when the rider pedals steadily', () => {
    feed(2, null); // sitting on the bike
    expect(status()).toBe('ready');
    feed(1, 120);
    expect(status()).toBe('ready'); // not yet
    feed(3, 120);
    expect(status()).toBe('riding');
    expect(useRide.getState().viewOpen).toBe(true);
  });

  it('pauses a few seconds after the rider stops, and resumes when they pedal again', () => {
    feed(2, null);
    feed(4, 150);
    expect(status()).toBe('riding');
    feed(3, 0, 0);
    expect(status()).toBe('riding'); // a short stop isn't a pause
    feed(4, 0, 0);
    expect(status()).toBe('paused');
    expect(useRide.getState().autoPaused).toBe(true);

    feed(2, 0, 0); // settles
    feed(4, 150);
    expect(status()).toBe('riding');
    expect(useRide.getState().autoPaused).toBe(false);
  });

  it('does not restart at once after a pause pressed by hand while still pedalling', () => {
    feed(2, null);
    feed(4, 150);
    expect(status()).toBe('riding');
    pauseRide(); // the Pause button
    expect(useRide.getState().autoPaused).toBe(false);
    feed(8, 150);
    expect(status()).toBe('paused');

    // Stopping for a moment re-arms it, and pedalling again then resumes.
    feed(2, 0, 0);
    feed(4, 150);
    expect(status()).toBe('riding');
  });

  it('does nothing when switched off, or when the trainer is not connected', () => {
    useRide.setState({ autoStart: false });
    feed(2, null);
    feed(6, 150);
    expect(status()).toBe('ready');

    useRide.setState({ autoStart: true });
    useLive.setState((s) => ({ trainer: { ...s.trainer, status: 'disconnected' } }));
    feed(2, null);
    feed(6, 150);
    expect(status()).toBe('ready');
  });

  it('will not replace a ride that exists only in this browser', () => {
    useRide.setState({
      lastRide: { routeName: 'x', startedAt: 1, distance: 9000, movingMs: 900_000, samples: 900, ended: true, downloaded: false, cloudSaved: false },
    });
    feed(2, null);
    feed(6, 150);
    expect(status()).toBe('ready');

    // Once it's saved to the account, nothing is at risk.
    useRide.setState({ lastRide: { ...useRide.getState().lastRide!, cloudSaved: true } });
    feed(2, 0, 0);
    feed(4, 150);
    expect(status()).toBe('riding');
  });
});

describe('auto-start in a group room', () => {
  beforeAll(() => vi.useFakeTimers());
  afterAll(() => vi.useRealTimers());

  beforeEach(() => {
    if (status() === 'riding' || status() === 'paused') finishRide();
    useRide.setState({ autoStart: true, lastRide: null, autoPaused: false, finish: null });
    startGroupRide.mockClear();
    connectTrainer();
    loadRoute(demoRoute());
    resetAutoRide();
    useRoom.getState().reset();
    useRoom.getState().patch({ status: 'joined', code: 'ABCDEF', isHost: true });
  });

  const peerRiding = () => {
    useRoom.getState().upsertPeer(
      { id: 'friend', name: 'Friend', status: 'riding', distance: 500, speed: 8, power: 200, wkg: 2.5, heartRate: null },
      Date.now(),
    );
  };

  it("the host's pedalling begins the group countdown instead of starting their own ride", () => {
    feed(2, null);
    feed(4, 150);
    expect(startGroupRide).toHaveBeenCalledTimes(1);
    expect(status()).toBe('ready');
  });

  it('other riders wait for the host, however long they pedal', () => {
    useRoom.getState().patch({ isHost: false });
    feed(2, null);
    feed(10, 150);
    expect(startGroupRide).not.toHaveBeenCalled();
    expect(status()).toBe('ready');
  });

  it('a running countdown owns the start: pedalling does nothing', () => {
    useRoom.getState().patch({ countdownEndsAt: Date.now() + 10_000 });
    feed(2, null);
    feed(6, 150);
    expect(startGroupRide).not.toHaveBeenCalled();
    expect(status()).toBe('ready');
  });

  it('once the group is out riding, a late rider or the host starts their own ride by pedalling', () => {
    useRoom.getState().patch({ isHost: false });
    feed(2, null);
    peerRiding();
    feed(4, 150);
    expect(status()).toBe('riding');
    expect(startGroupRide).not.toHaveBeenCalled();
  });

  it('still pauses and resumes by pedalling in a room', () => {
    useRoom.getState().patch({ isHost: false });
    feed(2, null);
    peerRiding();
    feed(4, 150);
    expect(status()).toBe('riding');
    feed(6, 0, 0);
    expect(status()).toBe('paused');
    feed(2, 0, 0);
    peerRiding();
    feed(4, 150);
    expect(status()).toBe('riding');
  });
});
