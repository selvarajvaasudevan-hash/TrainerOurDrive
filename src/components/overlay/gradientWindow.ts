import { type Route, elevationAt, gradeAt } from '@/route/route';

export interface GradientSlice {
  /** Start of the slice, m ahead of the rider. */
  from: number;
  /** Length, m. */
  length: number;
  /** Elevation at its start, m. */
  ele: number;
  /** Smoothed grade at its middle, %. */
  grade: number;
}

export interface GradientAhead {
  slices: GradientSlice[];
  /** Elevation at the end of the window, m. */
  endEle: number;
  /** How far the window reaches, m (shorter near the finish). */
  length: number;
  /** Average grade over the window, %. */
  average: number;
  /** Steepest slice, %. */
  steepest: number;
}

export const AHEAD_M = 500;
export const SLICE_M = 10;

/** The road from the rider to `ahead` metres on, in 10 m slices. Null at the finish. */
export function gradientAhead(route: Route, distance: number, ahead = AHEAD_M, slice = SLICE_M): GradientAhead | null {
  const start = Math.max(0, Math.min(distance, route.totalDistance));
  const length = Math.min(ahead, route.totalDistance - start);
  if (length < 1) return null;
  const slices: GradientSlice[] = [];
  for (let from = 0; from < length; from += slice) {
    const len = Math.min(slice, length - from);
    slices.push({
      from,
      length: len,
      ele: elevationAt(route, start + from),
      grade: gradeAt(route, start + from + len / 2),
    });
  }
  const endEle = elevationAt(route, start + length);
  return {
    slices,
    endEle,
    length,
    average: ((endEle - elevationAt(route, start)) / length) * 100,
    steepest: Math.max(...slices.map((s) => s.grade)),
  };
}

/** Colour for a grade, from easy (green) to hard (red); descents blue. */
export function gradeColor(grade: number): string {
  if (grade <= -2) return '#3b82f6';
  if (grade < 2) return '#22c55e';
  if (grade < 5) return '#eab308';
  if (grade < 8) return '#f97316';
  return '#ef4444';
}
