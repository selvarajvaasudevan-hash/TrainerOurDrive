import { useMemo } from 'react';
import type { Route } from '@/route/route';
import { AHEAD_M, gradeColor, gradientAhead } from './gradientWindow';

const W = 300;
const H = 70;

/**
 * The next 500 m of road, each 10 m slice coloured by its grade, with the grade under the rider
 * and the average ahead. Recomputed every 5 m, not every frame.
 */
export function GradientPanel({ route, distance, grade, trainerGrade }: { route: Route; distance: number; grade: number; trainerGrade: number }) {
  const step = Math.floor(distance / 5);
  const ahead = useMemo(() => gradientAhead(route, step * 5), [route, step]);

  const shape = useMemo(() => {
    if (!ahead) return null;
    const eles = [...ahead.slices.map((s) => s.ele), ahead.endEle];
    let lo = Math.min(...eles);
    let hi = Math.max(...eles);
    // Gentle roads aren't drawn as walls: at least 20 m of height in view.
    if (hi - lo < 20) {
      const mid = (hi + lo) / 2;
      lo = mid - 10;
      hi = mid + 10;
    }
    const x = (m: number) => (m / AHEAD_M) * W;
    const y = (e: number) => H - 4 - ((e - lo) / (hi - lo)) * (H - 10);
    return ahead.slices.map((s, i) => {
      const e1 = i + 1 < ahead.slices.length ? ahead.slices[i + 1]!.ele : ahead.endEle;
      const x0 = x(s.from);
      const x1 = x(s.from + s.length);
      return { d: `M${x0},${H}L${x0},${y(s.ele)}L${x1},${y(e1)}L${x1},${H}Z`, color: gradeColor(s.grade), key: s.from };
    });
  }, [ahead]);

  return (
    <div className="rv-gradient">
      <div className="rv-gradient__now">
        <span className="rv-gradient__grade" style={{ color: gradeColor(grade) }}>
          {grade.toFixed(1)}
          <small> %</small>
        </span>
        <span className="rv-gradient__meta">
          trainer {trainerGrade.toFixed(1)} %
          {ahead && (
            <>
              <br />
              next {Math.round(ahead.length)} m: avg {ahead.average.toFixed(1)} %, max {ahead.steepest.toFixed(1)} %
            </>
          )}
        </span>
      </div>
      {shape && (
        <svg className="rv-gradient__plot" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Gradient over the next 500 m">
          {shape.map((p) => (
            <path key={p.key} d={p.d} fill={p.color} />
          ))}
        </svg>
      )}
    </div>
  );
}
