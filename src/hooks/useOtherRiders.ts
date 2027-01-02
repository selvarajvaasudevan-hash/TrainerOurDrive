import { useMemo } from 'react';
import { isStale } from '@/room/peers';
import { useRoom } from '@/store/room';
import { useNow } from './useNow';

export interface OtherRider {
  id: string;
  name: string;
  distance: number;
  stale: boolean;
  /** W. */
  power: number;
}

/** Other riders in the room, for the map and profile. Staleness is re-checked every second. */
export function useOtherRiders(): OtherRider[] {
  const peers = useRoom((s) => s.peers);
  const now = useNow(1000);
  return useMemo(
    () => Object.values(peers).map((p) => ({ id: p.id, name: p.name, distance: p.distance, stale: isStale(p, now), power: p.power })),
    [peers, now],
  );
}
