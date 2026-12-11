import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import loopGpx from '../../tests/fixtures/sample_loop.gpx?raw';
import { parseGpx } from '@/route/gpx';
import { ElevationProfile } from './ElevationProfile';
import { layoutLabels } from './labelLayout';

const box = (l: { left: number }, width: number): [number, number] => [l.left, l.left + width];
const overlap = (a: [number, number], b: [number, number]) => a[0] < b[1] && b[0] < a[1];

describe('layoutLabels', () => {
  it('centres labels on their points when there is room', () => {
    expect(layoutLabels([{ key: 'a', x: 500, width: 40 }], { width: 1000, rows: 1 })).toEqual([{ key: 'a', left: 480, row: 0 }]);
  });

  it('keeps labels inside both edges, so the last one ends at the right edge', () => {
    const out = layoutLabels(
      [
        { key: 'start', x: 0, width: 40 },
        { key: 'finish', x: 1000, width: 40 },
      ],
      { width: 1000, rows: 1 },
    );
    expect(out).toEqual([
      { key: 'start', left: 0, row: 0 },
      { key: 'finish', left: 960, row: 0 },
    ]);
  });

  it('slides a label clear of a reserved area (the axis label), a short way only', () => {
    const reserved = () => [[0, 50]] as [number, number][];
    // 30 px from the axis label: slides right of it.
    expect(layoutLabels([{ key: 'a', x: 70, width: 30 }], { width: 1000, rows: 1, reserved })[0]!.left).toBeGreaterThanOrEqual(56);
    // Right on the axis label with nowhere close to go: left out rather than drawn far from its point.
    expect(layoutLabels([{ key: 'b', x: 5, width: 100 }], { width: 1000, rows: 1, reserved })).toEqual([]);
  });

  it('moves a crowded label to the next row, and leaves it out when no row has room', () => {
    const labels = [
      { key: 'a', x: 100, width: 80 },
      { key: 'b', x: 110, width: 80 },
      { key: 'c', x: 120, width: 80 },
    ];
    const two = layoutLabels(labels, { width: 1000, rows: 2, maxShift: 0 });
    expect(two.map((l) => [l.key, l.row])).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
    const rows = new Map(two.map((l) => [l.key, box(l, 80)]));
    expect(overlap(rows.get('a')!, rows.get('b')!)).toBe(true); // they overlap in x, but are on different rows
  });

  it('never lets two labels on one row overlap', () => {
    const labels = Array.from({ length: 30 }, (_, i) => ({ key: `l${i}`, x: 20 + i * 31, width: 45 + (i % 3) * 20 }));
    const out = layoutLabels(labels, { width: 1000, rows: 2 });
    const widths = new Map(labels.map((l) => [l.key, l.width]));
    for (const row of [0, 1]) {
      const spans = out.filter((l) => l.row === row).map((l) => box(l, widths.get(l.key)!));
      for (let i = 0; i < spans.length; i++) for (let j = i + 1; j < spans.length; j++) expect(overlap(spans[i]!, spans[j]!)).toBe(false);
    }
    for (const l of out) {
      expect(l.left).toBeGreaterThanOrEqual(0);
      expect(l.left + widths.get(l.key)!).toBeLessThanOrEqual(1000);
    }
  });
});

describe('labels on the sample_loop profile', () => {
  const sampleLoop = parseGpx(loopGpx);
  const html = renderToString(<ElevationProfile route={sampleLoop} distance={0} />);
  const lefts = (cls: string) =>
    // String.raw: in a plain template string "\d" would lose its backslash.
    Array.from(html.matchAll(new RegExp(String.raw`class="${cls}" style="left:([\d.]+)(?:px)?(?:;bottom:([\d.]+)px)?"[^>]*>([^<]+)<`, 'g')), (m) => ({
      left: Number(m[1]),
      bottom: m[2] === undefined ? null : Number(m[2]),
      text: m[3]!,
    }));

  it('keeps "Sample Loop Circuit" off the 120 m axis label by lifting it to the second row', () => {
    const circuit = lefts('profile__place').find((l) => l.text === 'Sample Loop Circuit')!;
    expect(circuit).toBeDefined();
    expect(circuit.bottom).toBe(26); // the row above the axis label
  });

  it('keeps every place name and km label clear of the bottom-left axis label', () => {
    const level = [...lefts('profile__place').filter((p) => p.bottom === 14), ...lefts('profile__tick-label')];
    expect(level.length).toBeGreaterThan(10); // the labels are really there
    for (const l of level) expect(l.left).toBeGreaterThan(40);
  });

  it('keeps "Finish" inside the right edge', () => {
    const finish = lefts('profile__tick-label').find((l) => l.text === 'Finish')!;
    expect(finish).toBeDefined();
    expect(finish.left).toBeLessThan(1000 - 20);
  });
});
