/**
 * Places text labels along a strip so they stay clear of each other, of reserved areas (the
 * elevation axis labels) and of both edges. Each label wants to sit centred on its point; it
 * may slide sideways a little, move to another row, or be left out when there's no room.
 */
export interface LabelIn {
  key: string;
  /** Where the label belongs, px from the strip's left edge. */
  x: number;
  /** Text width, px. */
  width: number;
}

export interface LabelOut {
  key: string;
  /** Left edge, px. */
  left: number;
  row: number;
}

export interface LayoutOptions {
  /** Strip width, px. */
  width: number;
  /** Rows to try, in order (0 first). */
  rows: number;
  /** Space kept between labels, px. */
  gap?: number;
  /** Furthest a label may slide away from its point, px. */
  maxShift?: number;
  /** Areas kept free per row: [from, to] px. */
  reserved?: (row: number) => [number, number][];
}

const overlaps = (a0: number, a1: number, b0: number, b1: number, gap: number) => a0 < b1 + gap && b0 < a1 + gap;

/**
 * Lays labels out left to right. For each row in turn: centre on the point, keep inside the
 * strip, slide right past a reserved area or an earlier label, and accept the spot only if it
 * is still within `maxShift` of the point. A label that fits no row is left out.
 */
export function layoutLabels(labels: LabelIn[], opts: LayoutOptions): LabelOut[] {
  const { width, rows, gap = 6, maxShift = 40, reserved = () => [] } = opts;
  const placed: [number, number][][] = Array.from({ length: rows }, () => []);
  const out: LabelOut[] = [];

  for (const l of [...labels].sort((a, b) => a.x - b.x)) {
    if (l.width > width) continue;
    for (let row = 0; row < rows; row++) {
      const blocks = [...reserved(row), ...placed[row]!].sort((a, b) => a[0] - b[0]);
      let left = Math.min(width - l.width, Math.max(0, l.x - l.width / 2));
      // Slide right past anything in the way (blocks are sorted, so one pass is enough).
      for (const [b0, b1] of blocks) {
        if (overlaps(left, left + l.width, b0, b1, gap)) left = b1 + gap;
      }
      const centreShift = Math.abs(left + l.width / 2 - l.x);
      // Close enough to its point: centred within maxShift, or (at an edge) still covering it.
      const near = centreShift <= maxShift || (left <= l.x && l.x <= left + l.width);
      const fits =
        near && left + l.width <= width && !blocks.some(([b0, b1]) => overlaps(left, left + l.width, b0, b1, gap));
      if (fits) {
        placed[row]!.push([left, left + l.width]);
        out.push({ key: l.key, left, row });
        break;
      }
    }
  }
  return out;
}

let canvas: CanvasRenderingContext2D | null | undefined;

/**
 * Width of `text` in px for a CSS `font` (e.g. "600 11px system-ui"). Measured with a canvas in
 * the browser; estimated from the font size elsewhere (tests, server rendering).
 */
export function textWidth(text: string, font: string): number {
  if (canvas === undefined) {
    try {
      canvas = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    } catch {
      canvas = null;
    }
  }
  if (canvas) {
    canvas.font = font;
    return Math.ceil(canvas.measureText(text).width);
  }
  const size = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1] ?? 11);
  return Math.ceil(text.length * size * 0.58);
}
