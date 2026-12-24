import { describe, expect, it } from 'vitest';
import { makeFrame } from '@/components/streetGeo';
import { routeLocal } from './loader';
import { planPieces } from './planner';
import { straightRoute } from './testRoute';

const planFor = (km: number, back: boolean) => {
  const r = straightRoute(44.65, -63.57, km, back);
  const f = makeFrame(r);
  const l = routeLocal(r, f);
  return { r, plan: planPieces(l.x, l.z, l.dist, f) };
};

describe('planning the pieces', () => {
  it('splits a long route into pieces of about 2 km', () => {
    const { plan } = planFor(9, false);
    expect(plan.pieces.length).toBeGreaterThanOrEqual(4);
    expect(plan.pieces.length).toBeLessThanOrEqual(6);
    for (const p of plan.pieces) expect(p.d1 - p.d0).toBeLessThanOrEqual(2100);
    const first = plan.pieces[0]!;
    expect(first.bbox.south).toBeLessThan(first.bbox.north);
    expect(first.bbox.west).toBeLessThan(first.bbox.east);
  });

  it('plans the way back of an out-and-back route as nothing new', () => {
    const one = planFor(9, false).plan.pieces.length;
    const both = planFor(9, true).plan.pieces.length;
    expect(both).toBe(one);
  });

  it('finds the pieces around a stretch', () => {
    const { plan } = planFor(9, false);
    const near0 = plan.piecesFor(0, 100);
    expect(near0).toContain(0);
    expect(plan.piecesFor(0, 9000).length).toBe(plan.pieces.length);
    // Return leg distances map to the pieces planned on the way out.
    const back = planFor(9, true).plan;
    expect(back.piecesFor(17900, 18000)).toContain(0);
  });
});
