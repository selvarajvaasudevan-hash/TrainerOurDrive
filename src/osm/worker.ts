import type { Frame } from '@/components/streetGeo';
import { runPiece } from './runPiece';
import { RouteIndex } from './routeIndex';
import type { PlannedPiece } from './planner';
import type { OsmPiece } from './types';

/**
 * The street view's map-details worker: downloads a piece of OpenStreetMap and turns it into
 * compact arrays, off the page's thread. One request at a time: the page sends the next job
 * only when the last has come back.
 */

export interface WorkerInit {
  type: 'init';
  frame: Frame;
  x: Float32Array;
  z: Float32Array;
  dist: Float32Array;
  endpoints: string[];
}
export interface WorkerRun {
  type: 'run';
  id: number;
  job: PlannedPiece;
}
export type WorkerIn = WorkerInit | WorkerRun;
export type WorkerOut = { type: 'done'; id: number; piece: OsmPiece } | { type: 'error'; id: number; message: string };

/** The buffers of a piece's arrays, to hand over without copying. */
export function transferables(piece: OsmPiece): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const visit = (v: unknown) => {
    if (ArrayBuffer.isView(v)) out.add(v.buffer as ArrayBuffer);
    else if (v && typeof v === 'object' && !Array.isArray(v)) Object.values(v).forEach(visit);
  };
  visit(piece);
  return [...out];
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null;
  postMessage(msg: WorkerOut, transfer: ArrayBuffer[]): void;
};

let route: RouteIndex | null = null;
let frame: Frame | null = null;
let endpoints: string[] = [];
const preferred = { index: 0 };

scope.onmessage = async (e) => {
  const m = e.data;
  if (m.type === 'init') {
    route = new RouteIndex(m.x, m.z, m.dist);
    frame = m.frame;
    endpoints = m.endpoints;
    return;
  }
  try {
    if (!route || !frame) throw new Error('not started');
    const piece = await runPiece(m.job, route, frame, { endpoints, preferred });
    scope.postMessage({ type: 'done', id: m.id, piece }, transferables(piece));
  } catch (err) {
    scope.postMessage({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) }, []);
  }
};
