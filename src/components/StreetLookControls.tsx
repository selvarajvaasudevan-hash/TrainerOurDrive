import { faSliders } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useEffect, useId, useRef } from 'react';
import { useOverlay } from './overlay/overlayState';
import { QUALITIES, QUALITY_LABEL, type Quality, type QualityChoice, TIMES_OF_DAY, effectiveLook, lookEnabled, lookFromUrl } from './streetAtmosphere';
import { useStreetSettings } from './streetSettings';

/** "Auto", with what it has chosen once a street view is open. */
export const autoLabel = (now: Quality | null): string => (now ? `Auto (now ${QUALITY_LABEL[now]})` : 'Auto');

interface RadioGroupProps<T extends string> {
  label: string;
  value: T;
  options: readonly { id: T; label: string; wide?: boolean }[];
  onChange: (v: T) => void;
  /** Why it can't be changed just now. */
  fixed?: string | null;
}

/** One choice out of a few, side by side. Real radio buttons underneath: Tab reaches the group, arrows move in it. */
function RadioGroup<T extends string>({ label, value, options, onChange, fixed }: RadioGroupProps<T>) {
  // Its own name: Diagnostics and the popover can be on the page at the same time.
  const id = useId();
  return (
    <fieldset className="look-group" role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={fixed ? `${id}-fixed` : undefined} disabled={Boolean(fixed)}>
      <span id={`${id}-label`} className="look-group__label">
        {label}
      </span>
      <span className="look-group__options">
        {options.map((o) => (
          <label key={o.id} className={o.wide ? 'look-option look-option--wide' : 'look-option'}>
            <input type="radio" name={id} value={o.id} checked={o.id === value} onChange={() => onChange(o.id)} />
            <span>{o.label}</span>
          </label>
        ))}
      </span>
      {fixed && (
        <span id={`${id}-fixed`} className="look-group__fixed">
          {fixed}
        </span>
      )}
    </fieldset>
  );
}

const pageSearch = (): string => (typeof window === 'undefined' ? '' : (window.location?.search ?? ''));

/** The street view's look: the same controls in the ride's popover and in Diagnostics. Changes apply at once. */
export function StreetLookOptions({ search = pageSearch() }: { search?: string }) {
  const saved = useStreetSettings();
  const { change, reset, autoNow } = saved;
  const now = effectiveLook(saved, search), url = lookFromUrl(search);
  const oldLook = lookEnabled(search) ? null : 'Not used: the address asks for the old look (?look=0).';
  const byUrl = (on: boolean, what: string) => (on ? `Set by the address (${what}) for this visit.` : null);
  return (
    <div className="look-options">
      <RadioGroup
        label="Time of day"
        value={now.timeOfDay}
        options={TIMES_OF_DAY}
        onChange={(timeOfDay) => change({ timeOfDay })}
        fixed={oldLook ?? byUrl(url.timeOfDay !== undefined, '?tod=')}
      />
      <RadioGroup<QualityChoice>
        label="Quality"
        value={now.quality}
        options={[
          { id: 'auto', label: now.quality === 'auto' ? autoLabel(autoNow) : 'Auto', wide: true },
          ...QUALITIES.map((q) => ({ id: q, label: QUALITY_LABEL[q] })),
        ]}
        onChange={(quality) => change({ quality })}
        fixed={oldLook ?? byUrl(url.quality !== undefined, '?q=')}
      />
      <RadioGroup
        label="Real map details (OpenStreetMap)"
        value={now.osm ? 'on' : 'off'}
        options={[
          { id: 'on', label: 'On' },
          { id: 'off', label: 'Off' },
        ]}
        onChange={(v) => change({ osm: v === 'on' })}
        fixed={byUrl(url.osm !== undefined, '?osm=0')}
      />
      <button type="button" className="look-reset" onClick={reset}>
        Reset to defaults
      </button>
    </div>
  );
}

/** Chromium can hand Esc to the page in full screen; elsewhere rideView.ts copes with the browser taking it. */
type KeyboardLock = { lock?(keys: string[]): Promise<void>; unlock?(): void };

/** The button among the ride view's actions, and the popover under it (a sheet above the ride controls on a phone). */
export function StreetSettingsButton() {
  const open = useOverlay((s) => s.lookOpen);
  const setOpen = useOverlay((s) => s.setLookOpen);
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // The button goes when the view changes or the overlay is hidden, and the popover with it.
  useEffect(() => () => setOpen(false), [setOpen]);

  useEffect(() => {
    if (!open) return;
    const box = panel.current, opener = button.current;
    box?.querySelector<HTMLElement>('input:checked:not(:disabled), input:not(:disabled)')?.focus({ preventScroll: true });
    // Only listens: the click still does whatever it was meant to do.
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    const keyboard = (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;
    if (document.fullscreenElement) void keyboard?.lock?.(['Escape']).catch(() => undefined);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      keyboard?.unlock?.();
      // Closed from inside (Esc, the close button): back to the button. Otherwise leave the focus where it went.
      const at = document.activeElement;
      if (!at || at === document.body || box?.contains(at)) opener?.focus({ preventScroll: true });
    };
  }, [open, setOpen]);

  return (
    <div className="rv-look" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="btn btn--secondary rv-look__button"
        aria-label="Street view settings"
        title="Street view settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <FontAwesomeIcon icon={faSliders} aria-hidden="true" />
      </button>
      {open && (
        <div ref={panel} id={id} className="rv-panel rv-look__panel" role="dialog" aria-label="Street view settings">
          <div className="rv-look__head">
            <span>Street view</span>
            <button type="button" className="rv-look__close" aria-label="Close street view settings" onClick={() => setOpen(false)}>
              ✕
            </button>
          </div>
          <StreetLookOptions />
        </div>
      )}
    </div>
  );
}
