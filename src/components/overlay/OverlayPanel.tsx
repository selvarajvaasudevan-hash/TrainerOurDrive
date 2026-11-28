import type { ReactNode } from 'react';
import { type PanelId, useOverlay } from './overlayState';

/**
 * A collapsible panel of the ride view's overlay. Collapsed panels keep only their title bar,
 * and their content isn't rendered at all (so a collapsed satellite map costs nothing). The
 * state is remembered in this browser.
 */
export function OverlayPanel({ id, title, className, children }: { id: PanelId; title: string; className?: string; children: ReactNode }) {
  const collapsed = useOverlay((s) => s.collapsed[id] === true);
  const toggle = useOverlay((s) => s.toggle);
  return (
    <section className={`rv-panel${collapsed ? ' rv-panel--collapsed' : ''}${className ? ` ${className}` : ''}`} aria-label={title}>
      <button type="button" className="rv-panel__head" aria-expanded={!collapsed} onClick={() => toggle(id)}>
        <span>{title}</span>
        <span aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
      </button>
      {!collapsed && <div className="rv-panel__body">{children}</div>}
    </section>
  );
}
