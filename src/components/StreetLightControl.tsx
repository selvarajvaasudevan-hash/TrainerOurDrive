import { TIMES_OF_DAY, isTimeOfDay } from './streetAtmosphere';
import { useStreetSettings } from './streetSettings';

/** Diagnostics: the time of day in the street view. Takes effect at once. */
export function StreetLightControl() {
  const timeOfDay = useStreetSettings((s) => s.timeOfDay);
  const setTimeOfDay = useStreetSettings((s) => s.setTimeOfDay);
  return (
    <>
      <h3>Street view light</h3>
      <label className="small">
        Time of day{' '}
        <select value={timeOfDay} onChange={(e) => isTimeOfDay(e.target.value) && setTimeOfDay(e.target.value)}>
          {TIMES_OF_DAY.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
