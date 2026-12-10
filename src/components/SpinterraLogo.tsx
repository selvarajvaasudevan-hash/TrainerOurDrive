import { faPersonBiking } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { APP_NAME, EDGE_HEIGHT, EDGE_ORANGE, GRID, MARK_RIDER, ORANGE, RADIUS } from '@/brand/logo';

/**
 * The Spinterra logo. `mark` is the orange square with the rider; `full` adds the name beside it
 * in the heading font and the theme's text colour, so it works on light and dark.
 * `size` is the mark's side in px.
 */
export function SpinterraLogo({ size = 32, variant = 'mark' }: { size?: number; variant?: 'mark' | 'full' }) {
  const alone = variant === 'mark';
  const mark = (
    <svg
      className="spinterra-logo__mark"
      width={size}
      height={size}
      viewBox={`0 0 ${GRID} ${GRID}`}
      role={alone ? 'img' : undefined}
      aria-label={alone ? APP_NAME : undefined}
      aria-hidden={alone ? undefined : true}
    >
      <rect width={GRID} height={GRID} rx={RADIUS} fill={EDGE_ORANGE} />
      <rect width={GRID} height={GRID - EDGE_HEIGHT} rx={RADIUS} fill={ORANGE} />
      {/* The inline size overrides Font Awesome's 1em CSS, so it sits on the mark's grid. */}
      <FontAwesomeIcon icon={faPersonBiking} {...MARK_RIDER} style={{ ...MARK_RIDER, color: '#fff' }} />
    </svg>
  );
  if (alone) return mark;
  return (
    <span className="spinterra-logo">
      {mark}
      <span className="spinterra-logo__word" style={{ fontSize: Math.round(size * 0.72) }}>
        {APP_NAME}
      </span>
    </span>
  );
}
