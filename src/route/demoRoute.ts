import { type Route, buildRoute } from './route';

/** [length m, grade %] sections of the demo route, ridden in order. */
const SECTIONS: [number, number][] = [
  [800, 0],
  [300, 3],
  [500, 5],
  [300, 6],
  [300, 4],
  [400, 0.5],
  [600, -5],
  [400, -3],
  [900, 0],
];

const STEP_M = 20;
/** Arbitrary start point; the route heads east and bends gently so it isn't a ruler line. */
const START = { lat: 45.5, lon: 6.0, ele: 300 };
const M_PER_DEG_LAT = 111_320;

/**
 * A ~4.5 km test route: flat warm-up, a 3–6 % climb of about 1.4 km, a short
 * top, a descent and a flat finish. Good for checking that the trainer follows
 * the grade without needing a GPX file.
 */
export function demoRoute(): Route {
  const raw = [{ lat: START.lat, lon: START.lon, ele: START.ele }];
  let ele = START.ele;
  let travelled = 0;
  const mPerDegLon = M_PER_DEG_LAT * Math.cos((START.lat * Math.PI) / 180);
  let lat = START.lat;
  let lon = START.lon;

  for (const [length, grade] of SECTIONS) {
    for (let done = 0; done < length; done += STEP_M) {
      const step = Math.min(STEP_M, length - done);
      travelled += step;
      const heading = (Math.PI / 2) * (1 - 0.25 * Math.sin(travelled / 700)); // radians from north
      lat += (step * Math.cos(heading)) / M_PER_DEG_LAT;
      lon += (step * Math.sin(heading)) / mPerDegLon;
      ele += (step * grade) / 100;
      raw.push({ lat, lon, ele });
    }
  }
  return buildRoute('Demo: valley climb', raw);
}
