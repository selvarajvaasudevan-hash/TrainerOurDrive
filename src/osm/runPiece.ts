import type { Frame } from '@/components/streetGeo';
import { type FetchOptions, fetchOverpass, overpassQuery } from './overpass';
import { processPiece } from './parse';
import type { RouteIndex } from './routeIndex';
import type { PlannedPiece } from './planner';
import type { OsmPiece } from './types';

/** Downloads and processes one piece. Runs in the worker, or on the page when there is no worker. */
export async function runPiece(job: PlannedPiece, route: RouteIndex, frame: Frame, fetchOpts: FetchOptions): Promise<OsmPiece> {
  const json = await fetchOverpass(overpassQuery(job.bbox), fetchOpts);
  return processPiece(json, { frame, route, index: job.index, box: job.box });
}
