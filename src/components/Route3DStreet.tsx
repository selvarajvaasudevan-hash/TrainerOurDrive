import * as THREE from 'three';
import { useEffect, useRef } from 'react';
import type { Route } from '@/route/route';
import type { MapRider } from './RouteMap';
import { type Centerline, Tracker, buildCenterline, earlierLeg, headingY, makeFrame, roadAt, roadOffset, toLonLat } from './streetGeo';
import { OsmLoader, osmDebugEnabled, osmNote } from '@/osm/loader';
import { driveOverride, regionAt, sideSign, trafficAt } from '@/osm/region';
import { type OsmDebugRecord, buildOsmChunk } from './streetOsm';
import { createOsmKit, instancedMesh } from './streetOsmKit';
import { createShopTexture, createSignTexture } from './streetOsmTextures';
import { createCyclist, createSky, wheelAngleFor, HORIZON_COLOR, type Cyclist } from './streetRiders';
import { RiderDrive, createRiderKit, footing } from './streetRiderModel';
import { cadenceFor, myCadence, riderHabits } from './streetRiderMotion';
import { createTraffic, lanes } from './streetTraffic';
import { PLAIN_ROAD, type RoadHere, type RoadStretch, roadStretch, stretchAt } from './streetTrafficFlow';
import { createStreetTraffic } from './streetVehicles';
import { type SignSpec, createSign, pickPlaceSigns, placeSign } from './streetSigns';
import { type RouteWithWaypoints, landmarks } from '@/route/routeWaypoints';
import { TILE_ZOOM, TileStore, lonLatToTile } from './streetTiles';
import { CHUNK_M, buildChunk, createWindowTexture, hashString } from './streetWorld';
import { SELF_COLOR, riderColor } from './riderColors';
import { OLD_LOOK, QUALITY, QualityGovernor, Throttled, effectiveLook, hazeFor, lookEnabled, startingQuality } from './streetAtmosphere';
import { SHOP_GLASS, WINDOW_GLASS, createStreetLook, greenGrass, meanColor, shadeCrowns, shadeWallBases, varyColors } from './streetLook';
import { useStreetSettings } from './streetSettings';
import { STALE_AFTER_MS } from '@/config';
import { useLive } from '@/store/live';

export interface Route3DStreetProps {
  route: Route;
  /** My distance along the route, m. */
  distance: number;
  riding: boolean;
  others: MapRider[];
  full?: boolean;
  /** Called when the street view can't run (no WebGL, lost context). */
  onFail?: () => void;
}

const CAM_BACK_M = 5.0;
const CAM_HEIGHT_M = 2.5;
const LOOK_AHEAD_M = 15;
const AHEAD_M = 650;
const BEHIND_M = 120;
const KEEP_BEHIND_M = 420;
const KEEP_AHEAD_M = 950;
const LABEL_RANGE_M = 90;
const BUILD_BUDGET_MS = 12;
const RIDER_SCALE = 1.5;
/** Power, W, at which a rider visibly works as hard as they can. */
const FULL_EFFORT_W = 350;
/** The look changes at most this often, however fast somebody clicks: the sky's light is worked out again each time. */
const LOOK_GAP_MS = 350;
/** ...and the scenery, which is built again. */
const SCENERY_GAP_MS = 1500;
const SIGN_AHEAD_M = 650;
const SIGN_BEHIND_M = 40;
const SIGN_KEEP_BEHIND_M = 150;
const SIGN_KEEP_AHEAD_M = 900;
const SIGN_PLACE_PAD_M = 400;

interface ChunkEntry {
  group: THREE.Group;
  sig: string;
  /** Built from OpenStreetMap data (else the generic scenery). */
  osm: boolean;
  buildings: number;
  disposables: { dispose(): void }[];
  /** Buildings this chunk drew and holds the claim on, and the chunks whose presence changed what it drew. */
  claimed?: number[];
  deps?: number[];
  /** Where the chunk is, to tell whether its shadows can be seen, and the meshes that cast them. */
  at?: { x: number; z: number; r: number };
  casters?: THREE.Object3D[];
  /** Built without grass, for a quality level that has none. */
  bare?: boolean;
  /** The route's road as the map has it, sample by sample from `i0`. */
  road?: RoadStretch;
  /** The colour of its land away from the road. */
  land?: [number, number, number] | null;
  /** `?osmdebug=1` only: what the chunk drew near the road. */
  debug?: OsmDebugRecord[];
}

/** The most the rider may turn per second, rad/s: far more than any real bend, so it only stops a glitch. */
const MAX_YAW_RATE = 7;
/** How quickly the rider's heading settles on the road's, s. */
const YAW_SETTLE_S = 0.05;
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** `?osmdebug=1`: building outlines (green drawn, red left out) and a post where a bridge or layered road was drawn. */
function debugOutlines(records: OsmDebugRecord[], cl: Centerline): THREE.LineSegments | null {
  const pos: number[] = [], col: number[] = [];
  const push = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, c: [number, number, number]) => {
    pos.push(ax, ay, az, bx, by, bz);
    col.push(...c, ...c);
  };
  for (const r of records) {
    if (r.kind === 'building' && r.outline && r.outline.length > 1) {
      const c: [number, number, number] = r.built ? [0.1, 0.9, 0.2] : [1, 0.15, 0.15];
      const y = Number.isFinite(r.y0) ? r.y0 : cl.y[Math.min(cl.n - 1, Math.max(0, Math.round(0)))]!;
      for (let k = 0; k < r.outline.length; k++) {
        const a = r.outline[k]!, b = r.outline[(k + 1) % r.outline.length]!;
        push(a[0], y + 0.3, a[1], b[0], y + 0.3, b[1], c);
      }
      push(r.x, y, r.z, r.x, y + 12, r.z, c);
    } else if (r.kind === 'road') {
      push(r.x, r.g0, r.z, r.x, r.y1 + 3, r.z, [0.2, 0.5, 1]);
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false }));
  lines.renderOrder = 10;
  return lines;
}

/** The lights, fog and sky from before the lighting work: `?look=0`. */
function createOldLook(scene: THREE.Scene) {
  const o = OLD_LOOK;
  scene.fog = new THREE.Fog(HORIZON_COLOR, o.fogNear, o.fogFar);
  const hemi = new THREE.HemisphereLight(o.hemi.sky, o.hemi.ground, o.hemi.intensity);
  const sun = new THREE.DirectionalLight(o.sun.color, o.sun.intensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(o.shadow.mapSize, o.shadow.mapSize);
  Object.assign(sun.shadow.camera, { left: -o.shadow.half, right: o.shadow.half, top: o.shadow.half, bottom: -o.shadow.half, near: o.shadow.near, far: o.shadow.far });
  sun.shadow.bias = o.shadow.bias;
  sun.shadow.normalBias = o.shadow.normalBias;
  scene.add(hemi, sun, sun.target);
  const sky = createSky();
  scene.add(sky.group);
  return {
    sun,
    follow(x: number, y: number, z: number, camera: THREE.Camera) {
      sun.position.set(x + o.sun.offset[0], y + o.sun.offset[1], z + o.sun.offset[2]);
      sun.target.position.set(x, y, z);
      sun.target.updateMatrixWorld();
      sky.group.position.copy(camera.position);
    },
    dispose: () => sky.dispose(),
  };
}

function tilesFor(cl: Centerline, frame: ReturnType<typeof makeFrame>, d0: number, d1: number, pad = 135): { z: number; x: number; y: number }[] {
  const i0 = Math.max(0, Math.floor(d0 / cl.step)), i1 = Math.min(cl.n - 1, Math.ceil(d1 / cl.step));
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = i0; i <= i1; i++) {
    minX = Math.min(minX, cl.x[i]!);
    maxX = Math.max(maxX, cl.x[i]!);
    minZ = Math.min(minZ, cl.z[i]!);
    maxZ = Math.max(maxZ, cl.z[i]!);
  }
  const [lonA, latA] = toLonLat(frame, minX - pad, maxZ + pad); // south-west
  const [lonB, latB] = toLonLat(frame, maxX + pad, minZ - pad); // north-east
  const a = lonLatToTile(lonA, latA), b = lonLatToTile(lonB, latB);
  const out: { z: number; x: number; y: number }[] = [];
  for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) for (let y = Math.min(a.y, b.y); y <= Math.max(a.y, b.y); y++) out.push({ z: TILE_ZOOM, x, y });
  return out;
}

/**
 * The route as a stylised 3D street you ride along, seen from behind you.
 * Buildings come from map tiles; the road, trees and poles are drawn from the route.
 */
export function Route3DStreet({ route, distance, riding, others, full = false, onFail }: Route3DStreetProps) {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const live = useRef({ distance, riding, others, onFail });
  live.current = { distance, riding, others, onFail };
  const selfTracker = useRef<Tracker | null>(null);
  const otherTrackers = useRef(new Map<string, Tracker>());

  // Fresh position from the app: update the glide.
  useEffect(() => {
    const now = performance.now();
    if (!selfTracker.current) selfTracker.current = new Tracker(distance, now);
    selfTracker.current.set(distance, now);
    if (!riding) selfTracker.current.stop();
  }, [distance, riding]);

  useEffect(() => {
    const now = performance.now();
    const seen = new Set<string>();
    for (const r of others) {
      seen.add(r.id);
      const t = otherTrackers.current.get(r.id);
      if (t) t.set(r.distance, now);
      else otherTrackers.current.set(r.id, new Tracker(r.distance, now));
      if (r.stale) otherTrackers.current.get(r.id)!.stop();
    }
    for (const id of otherTrackers.current.keys()) if (!seen.has(id)) otherTrackers.current.delete(id);
  }, [others]);

  useEffect(() => {
    const el = host.current, labelLayer = labels.current, noteEl = note.current;
    if (!el || !labelLayer || !noteEl) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      live.current.onFail?.();
      return;
    }
    // `?look=0`: the old look, untouched.
    const newLook = lookEnabled(window.location.search);
    const settings = () => effectiveLook(useStreetSettings.getState(), window.location.search);
    let wanted = settings();
    const governor = new QualityGovernor(
      startingQuality({
        coarsePointer: window.matchMedia?.('(pointer: coarse)').matches ?? false,
        screenMin: Math.min(window.screen.width, window.screen.height),
        memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
        cores: navigator.hardwareConcurrency,
      }),
    );
    if (newLook) useStreetSettings.getState().setAutoNow(governor.tier);
    const tier = () => (wanted.quality === 'auto' ? governor.tier : wanted.quality);
    const time = new Throttled(wanted.timeOfDay, LOOK_GAP_MS);
    const quality3d = new Throttled(tier(), LOOK_GAP_MS);
    const scenery = new Throttled(wanted.osm, SCENERY_GAP_MS);
    const pixelRatio = () => Math.min(window.devicePixelRatio || 1, newLook ? QUALITY[tier()].maxPixelRatio : OLD_LOOK.maxPixelRatio);
    renderer.setPixelRatio(pixelRatio());
    renderer.setClearColor(HORIZON_COLOR);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block';
    el.appendChild(renderer.domElement);
    let lost = false;
    const onLost = (e: Event) => {
      e.preventDefault();
      lost = true;
      live.current.onFail?.();
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);

    const frame = makeFrame(route);
    const cl = buildCenterline(route, frame);
    const store = new TileStore(frame);

    // Which side traffic keeps to follows the route's place in the world, and so does the look of the buildings.
    let latSum = 0, lonSum = 0;
    for (const p of route.points) (latSum += p.lat), (lonSum += p.lon);
    const centre = route.points.length ? { lat: latSum / route.points.length, lon: lonSum / route.points.length } : { lat: 0, lon: 0 };
    const drive = driveOverride(window.location.search) ?? regionAt(centre.lat, centre.lon).drive;
    const mix = trafficAt(centre.lat, centre.lon);
    const side = sideSign(drive);
    const lane = lanes(drive);

    // Real surroundings from OpenStreetMap, filled in piece by piece while the ride goes on.
    let loader: OsmLoader | null = null;
    const osmKit = createOsmKit();
    const shopTexture = createShopTexture();
    const showNote = () => {
      noteEl.textContent = loader ? osmNote(loader.status) ?? '' : '';
    };
    /** Real map details on or off. Turned off, downloading stops too; the chunks then see they are out of date. */
    const showOsm = (on: boolean) => {
      loader?.dispose();
      loader = on ? new OsmLoader(route, frame) : null;
      loader?.subscribe(showNote);
      void loader?.start();
      showNote();
    };
    showOsm(wanted.osm);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(62, 1, 0.3, OLD_LOOK.cameraFar);
    const fx = newLook
      ? createStreetLook(renderer, scene, camera, {
          haze: hazeFor(regionAt(centre.lat, centre.lon).look, centre.lat),
          lat: centre.lat,
          tod: wanted.timeOfDay,
          quality: tier(),
        })
      : null;
    const old = newLook ? null : createOldLook(scene);
    // Changes made while riding (the popover, Diagnostics). The frame loop picks them up.
    const unsubscribe = useStreetSettings.subscribe(() => {
      const was = wanted;
      wanted = settings();
      if (wanted.quality === 'auto' && was.quality !== 'auto') governor.restart();
      time.ask(wanted.timeOfDay);
      quality3d.ask(tier());
      scenery.ask(wanted.osm);
    });

    const windowTexture = createWindowTexture();
    const mats = {
      ground: new THREE.MeshLambertMaterial({ vertexColors: true }),
      walls: new THREE.MeshLambertMaterial({ vertexColors: true, map: windowTexture, side: THREE.DoubleSide }),
      roofs: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      props: new THREE.MeshLambertMaterial({ vertexColors: true }),
      shop: new THREE.MeshLambertMaterial({ vertexColors: true, map: shopTexture, side: THREE.DoubleSide }),
      wires: new THREE.LineBasicMaterial({ color: '#2b2b2b' }),
    };
    if (fx) {
      fx.surfaces(mats.ground);
      fx.glass(mats.walls, WINDOW_GLASS);
      fx.glass(mats.shop, SHOP_GLASS);
    }
    /** Where the middle of a chunk is and how far it reaches along the road. */
    const placeOf = (k: number) => {
      const i0 = Math.min(cl.n - 1, Math.round((k * CHUNK_M) / cl.step)), i1 = Math.min(cl.n - 1, Math.round(((k + 1) * CHUNK_M) / cl.step));
      const x = (cl.x[i0]! + cl.x[i1]!) / 2, z = (cl.z[i0]! + cl.z[i1]!) / 2;
      let r = 0;
      for (let i = i0; i <= i1; i += 4) r = Math.max(r, Math.hypot(cl.x[i]! - x, cl.z[i]! - z));
      return { x, z, r };
    };

    // ---- world chunks ----
    const chunks = new Map<number, ChunkEntry>();
    // Every building is drawn once, by one chunk, however many legs of the route pass it.
    const claims = new Map<number, number>();
    const debugOn = osmDebugEnabled(window.location.search);
    const chunkRange = (k: number): [number, number] => [k * CHUNK_M, (k + 1) * CHUNK_M];
    const chunkTiles = (k: number) => {
      const [a, b] = chunkRange(k);
      return tilesFor(cl, frame, a, Math.min(b, cl.totalDistance));
    };
    const grassy = () => fx !== null && QUALITY[fx.quality].tufts > 0;
    const makeChunk = (k: number): void => {
      const [d0, d1] = chunkRange(k);
      const group = new THREE.Group();
      const disposables: { dispose(): void }[] = [];
      const casters: THREE.Object3D[] = [];
      const extra: Pick<ChunkEntry, 'at' | 'casters' | 'land' | 'bare' | 'road'> = fx ? { at: placeOf(k), casters } : {};
      const add = (g: THREE.BufferGeometry | null, m: THREE.Material, cast: boolean, receive: boolean) => {
        if (!g) return;
        if (fx) {
          if (m === mats.ground) {
            greenGrass(g);
            varyColors(g, 46, 0.03, 1);
            const i0 = Math.floor(d0 / cl.step), i1 = Math.min(cl.n - 1, Math.ceil(d1 / cl.step));
            extra.land = meanColor(g, (x, z) => {
              for (let i = i0; i <= i1; i += 8) if (Math.hypot(cl.x[i]! - x, cl.z[i]! - z) < 70) return false;
              return true;
            });
          }
          else if (m === mats.roofs) varyColors(g, 17, 0.12, 2 + k);
          else if (m === mats.walls || m === mats.shop) shadeWallBases(g);
          else if (m === mats.props) shadeCrowns(g);
        }
        const mesh = new THREE.Mesh(g, m);
        mesh.castShadow = cast;
        mesh.receiveShadow = receive;
        if (cast) casters.push(mesh);
        group.add(mesh);
        disposables.push(g);
      };
      // Real data where it has arrived for this stretch, the generic scenery until then.
      if (loader && loader.usable(d0, d1)) {
        const mid = Math.min(cl.n - 1, Math.round((d0 + d1) / 2 / cl.step));
        const [lon, lat] = toLonLat(frame, cl.x[mid]!, cl.z[mid]!);
        const debug: OsmDebugRecord[] | undefined = debugOn ? [] : undefined;
        const geo = buildOsmChunk({ cl, d0, d1, world: loader.world, look: regionAt(lat, lon).look, drive, seed: k, chunk: k, claims, isLive: (o) => chunks.has(o), ...(fx ? { plants: grassy() ? 'all' as const : 'trees' as const } : {}), ...(debug ? { debug } : {}) });
        extra.road = roadStretch(geo.road.i0, geo.road.profile);
        if (debug) {
          const outline = debugOutlines(debug, cl);
          if (outline) {
            group.add(outline);
            disposables.push(outline.geometry, outline.material as THREE.Material);
          }
        }
        add(geo.ground, mats.ground, false, true);
        add(geo.walls, mats.walls, true, true);
        add(geo.shopWalls, mats.shop, true, true);
        add(geo.roofs, mats.roofs, true, true);
        if (geo.signs) {
          const texture = createSignTexture(geo.signNames);
          const material = new THREE.MeshLambertMaterial({ map: texture, side: THREE.DoubleSide });
          add(geo.signs, material, false, false);
          disposables.push(texture, material);
        }
        for (const [batch, geometry, cast] of [
          [geo.trees, osmKit.tree, true],
          [geo.lamps, osmKit.lamp, true],
          [geo.signals, osmKit.signal, true],
          [geo.cars, osmKit.car, true],
        ] as const) {
          // The new look draws all chunks' trees together.
          if (fx && geometry === osmKit.tree) continue;
          const mesh = instancedMesh(osmKit, geometry, batch, cast);
          if (mesh) {
            if (fx) {
              // Skip what is behind the camera, and give each thing a soft blob for when there are no shadows.
              mesh.frustumCulled = true;
              casters.push(mesh);
              if (geometry === osmKit.car) {
                const blob = fx.blobs.underEach(mesh, 2.6, 5.4);
                group.add(blob);
                disposables.push({ dispose: () => (fx.blobs.forget(blob), blob.dispose()) });
              }
            }
            group.add(mesh);
            disposables.push({ dispose: () => mesh.dispose() });
          }
        }
        if (fx && geo.plants) {
          extra.bare = !geo.plants.tufts;
          fx.plants.set(k, geo.plants);
          disposables.push({ dispose: () => fx.plants.drop(k) });
        }
        scene.add(group);
        // A chunk that is on another leg of the same road has been drawing this one's road as a side street: redo it.
        for (let i = Math.max(0, Math.floor(d0 / cl.step)); i <= Math.min(cl.n - 1, Math.ceil(d1 / cl.step)); i += 4) {
          const j = earlierLeg(cl, i, 40);
          const other = j < 0 ? -1 : Math.floor((j * cl.step) / CHUNK_M);
          const o = other >= 0 ? chunks.get(other) : undefined;
          if (o && other !== k && !o.deps?.includes(k)) o.sig = '\u0000stale';
        }
        chunks.set(k, { group, sig: loader.signature(d0, d1), osm: true, buildings: geo.counts.buildings, disposables, claimed: geo.claimed, deps: geo.deps, ...extra, ...(debug ? { debug } : {}) });
        return;
      }
      const tiles = chunkTiles(k);
      store.ensure(tiles);
      const geo = buildChunk(cl, d0, d1, store.buildingsIn(tiles), k, drive);
      add(geo.ground, mats.ground, false, true);
      add(geo.walls, mats.walls, true, true);
      add(geo.roofs, mats.roofs, true, true);
      add(geo.props, mats.props, true, true);
      if (geo.wires) {
        group.add(new THREE.LineSegments(geo.wires, mats.wires));
        disposables.push(geo.wires);
      }
      scene.add(group);
      chunks.set(k, { group, sig: store.signature(tiles) + '|' + (loader?.signature(d0, d1) ?? ''), osm: false, buildings: geo.counts.buildings, disposables, ...extra });
    };
    const dropChunk = (k: number, leaving = false): void => {
      const c = chunks.get(k);
      if (!c) return;
      scene.remove(c.group);
      c.disposables.forEach((d) => d.dispose());
      chunks.delete(k);
      for (const id of c.claimed ?? []) if (claims.get(id) === k) claims.delete(id);
      // Chunks that left out a building, or a road, because this one had it: they have to draw it now.
      if (leaving) for (const o of chunks.values()) if (o.deps?.includes(k)) o.sig = '\u0000stale';
    };

    // ---- place signs: GPX landmarks if the file has them, else place names from the map ----
    // Distance markers ("1 km") are ticks on the elevation strip, not signs.
    const waypoints = landmarks((route as RouteWithWaypoints).waypoints);
    const signs = new Map<string, { spec: SignSpec; sign: ReturnType<typeof createSign> }>();
    let signCheck = -1e9;
    const refreshSigns = (d: number): void => {
      let specs: SignSpec[];
      if (waypoints?.length) specs = waypoints.map((w) => ({ name: w.name, d: w.distance }));
      else {
        const tiles = tilesFor(cl, frame, Math.max(0, d - SIGN_BEHIND_M), Math.min(cl.totalDistance, d + SIGN_AHEAD_M), SIGN_PLACE_PAD_M);
        store.ensure(tiles);
        const have = [...signs.values()].map((s) => s.spec);
        specs = pickPlaceSigns(cl, store.placesIn(tiles), have, [d - SIGN_BEHIND_M, d + SIGN_AHEAD_M]);
      }
      for (const spec of specs) {
        if (spec.d < d - SIGN_BEHIND_M || spec.d > d + SIGN_AHEAD_M) continue;
        const key = `${spec.name}@${Math.round(spec.d)}`;
        if (signs.has(key)) continue;
        const sign = createSign(spec.name, newLook);
        placeSign(sign.group, cl, spec.d);
        scene.add(sign.group);
        signs.set(key, { spec, sign });
      }
      for (const [key, s] of signs) {
        if (s.spec.d >= d - SIGN_KEEP_BEHIND_M && s.spec.d <= d + SIGN_KEEP_AHEAD_M) continue;
        scene.remove(s.sign.group);
        s.sign.dispose();
        signs.delete(key);
      }
    };

    // ---- riders ----
    // The old look keeps the old, plain cyclists.
    const riders = fx ? createRiderKit() : null;
    const self: Cyclist = riders ? riders.make(SELF_COLOR, RIDER_SCALE, true) : createCyclist(SELF_COLOR, RIDER_SCALE);
    const selfDrive = riders ? new RiderDrive(self) : null;
    self.group.rotation.order = 'YXZ';
    scene.add(self.group);
    fx?.blobs.under(self.group, 1.1, 2.9);
    /** The road as the map has it, where that has arrived. */
    const roadAlong = (d: number): RoadHere => {
      const r = chunks.get(Math.floor(d / CHUNK_M))?.road;
      return r ? stretchAt(r, d, cl.step) : PLAIN_ROAD;
    };
    /** The chunk I was in, and whether the map was there yet. */
    let was = { k: -1, mapped: false };
    const seed = Math.round(cl.totalDistance) + 1;
    // The old look keeps the old traffic: the same few cars and cyclists everywhere.
    const traffic = fx && riders ? createStreetTraffic(scene, cl, live.current.distance, { seed, drive, mix, road: roadAlong, riders, quality: fx.quality, blobs: fx.blobs }) : null;
    const oldTraffic = traffic ? null : createTraffic(scene, cl, seed, live.current.distance, { drive });
    // Riding style, smoothed so the rider eases between postures.
    const style = { grade: 0, speed: 0, stand: 0, tuck: 0, mode: 'sit' as 'sit' | 'climb' | 'sprint' | 'descent' };
    const gp = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
    const gq = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
    interface Peer {
      cyclist: Cyclist;
      drive: RiderDrive | null;
      /** A cadence of their own, rpm more or less than usual. */
      vary: number;
      label: HTMLDivElement;
      lane: number;
      color: string;
      wheel: number;
      last: number;
    }
    const peers = new Map<string, Peer>();
    const syncPeers = (list: MapRider[]) => {
      const seen = new Set<string>();
      for (const r of list) {
        seen.add(r.id);
        const color = riderColor(r.id, r.stale);
        let p = peers.get(r.id);
        if (p && p.color !== color) {
          scene.remove(p.cyclist.group);
          p.cyclist.dispose();
          p = undefined;
          peers.get(r.id)?.label.remove();
          peers.delete(r.id);
        }
        if (!p) {
          const cyclist = riders ? riders.make(color, RIDER_SCALE) : createCyclist(color, RIDER_SCALE), habits = riderHabits(r.id);
          scene.add(cyclist.group);
          fx?.blobs.under(cyclist.group, 1.1, 2.9);
          const label = document.createElement('div');
          label.className = 'street-label';
          label.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;font:700 15px/1 "Barlow Condensed","Arial Narrow",Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#fff;text-shadow:0 0 3px #000,0 1px 4px #000,0 0 8px rgba(0,0,0,.6);display:none;will-change:transform';
          labelLayer.appendChild(label);
          const lane = (0.5 + (hashString(r.id + 'lane') % 100) / 100 * 2.2) * side;
          p = { cyclist, drive: riders ? new RiderDrive(cyclist, habits.phase) : null, vary: habits.vary, label, lane, color, wheel: 0, last: -1 };
          peers.set(r.id, p);
        }
        p.label.textContent = r.name;
      }
      for (const [id, p] of peers) {
        if (seen.has(id)) continue;
        scene.remove(p.cyclist.group);
        p.cyclist.dispose();
        p.label.remove();
        peers.delete(id);
      }
    };
    let peerKey = '';

    // ---- size ----
    const resize = () => {
      const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // ---- frame loop ----
    const rp = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
    const cp = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
    const look = new THREE.Vector3();
    const lookTarget = new THREE.Vector3();
    const proj = new THREE.Vector3();
    let selfWheel = 0, lastD = -1, lastNow = performance.now();
    let far: [number, number, number] | null = null;
    let yaw: number | null = null, yawAt = 0, debugAt = 0;
    /** `?osmdebug=1`: what is near the rider, with OSM ids and heights, in the console. */
    const printNearby = (d: number, x: number, y: number, z: number): void => {
      const lines: string[] = [];
      for (const [k, c] of chunks) {
        for (const r of c.debug ?? []) {
          const dist = Math.hypot(r.x - x, r.z - z);
          if (dist > 45) continue;
          lines.push(`chunk ${k} ${r.kind} ${r.id} ${r.built ? 'drawn' : 'left out: ' + (r.why ?? '?')} ${r.info} | y ${r.y0.toFixed(1)}..${r.y1.toFixed(1)} over ground ${r.g0.toFixed(1)}..${r.g1.toFixed(1)} | ${dist.toFixed(0)} m away`);
        }
      }
      console.log(`[osmdebug] d=${d.toFixed(0)} rider y=${y.toFixed(2)} chunks=${[...chunks.keys()].join(',')} claims=${claims.size}${lines.length ? '\n  ' + lines.join('\n  ') : ''}`);
    };
    let raf = 0, firstFrame = true, lastSig = 0, lastInfo = 0;
    let frameMs = 16, slow = 0, quality = 1;
    const dl = (name: string, v: string | number) => el.setAttribute(name, String(v));

    const frameFn = (now: number) => {
      raf = requestAnimationFrame(frameFn);
      if (lost) return;
      const rawMs = now - lastNow;
      const dt = Math.min(0.1, rawMs / 1000);
      lastNow = now;
      const t0 = performance.now();
      const { riding: isRiding, others: peerList } = live.current;

      const key = peerList.map((r) => `${r.id}:${r.name}:${r.stale ? 1 : 0}`).join('|');
      if (key !== peerKey) {
        peerKey = key;
        syncPeers(peerList);
      }

      const tracker = selfTracker.current ?? new Tracker(live.current.distance, now);
      selfTracker.current = tracker;
      const d = Math.min(cl.totalDistance, Math.max(0, isRiding ? tracker.at(now) : live.current.distance));

      const newTime = time.take(now), newTier = quality3d.take(now), newScenery = scenery.take(now);
      if (newTime) fx?.setTimeOfDay(newTime);
      if (newTier && fx) {
        fx.setQuality(newTier);
        // Grass wasn't worked out for a level without it: build those chunks again, a few at a time.
        if (grassy()) for (const c of chunks.values()) if (c.bare) c.sig = '\u0000stale';
        renderer.setPixelRatio(pixelRatio());
        resize();
      }
      if (newScenery !== undefined) showOsm(newScenery);

      loader?.setRiderDistance(d);
      // World: make the chunks around the rider, a few per frame.
      const first = Math.max(0, Math.floor((d - BEHIND_M) / CHUNK_M)), last = Math.floor(Math.min(cl.totalDistance, d + AHEAD_M) / CHUNK_M);
      let spent = 0;
      for (let k = first; k <= last; k++) {
        if (chunks.has(k)) continue;
        if (!firstFrame && spent > BUILD_BUDGET_MS) break;
        const s = performance.now();
        makeChunk(k);
        spent += performance.now() - s;
      }
      for (const k of [...chunks.keys()]) if (k < Math.floor((d - KEEP_BEHIND_M) / CHUNK_M) || k > Math.floor((d + KEEP_AHEAD_M) / CHUNK_M)) dropChunk(k, true);
      if (now - lastSig > 500) {
        lastSig = now;
        // Tiles that arrived since a chunk was built: rebuild it with its buildings.
        for (const [k, c] of chunks) {
          const [c0, c1] = chunkRange(k);
          const sig = c.osm ? (loader?.signature(c0, c1) ?? '') : store.signature(chunkTiles(k)) + '|' + (loader?.signature(c0, c1) ?? '');
          if (sig === c.sig && !(loader && !c.osm && loader.usable(c0, c1))) continue;
          if (performance.now() - t0 > BUILD_BUDGET_MS) break;
          dropChunk(k);
          makeChunk(k);
        }
      }

      // Me.
      roadOffset(cl, d, lane.rider, rp);
      const base = roadAt(cl, d, cp);
      self.group.position.set(rp.x, rp.y, rp.z);
      // The heading settles on the road's quickly, and can't whip round in a frame.
      const wantYaw = headingY(base);
      if (yaw === null || Math.abs(d - yawAt) > 40) yaw = wantYaw;
      else {
        const diff = wrapAngle(wantYaw - yaw);
        const stepYaw = diff * (1 - Math.exp(-dt / YAW_SETTLE_S));
        yaw = wrapAngle(yaw + Math.max(-MAX_YAW_RATE * dt, Math.min(MAX_YAW_RATE * dt, stepYaw)));
      }
      yawAt = d;
      self.group.rotation.y = yaw;
      // `?osmdebug=1`: let a test driver look at the scene (a measuring aid; nothing uses it otherwise).
      if (debugOn) (window as unknown as { __street?: unknown }).__street = { cl, scene, camera, rider: self.group, mats, chunks, d, riderLane: lane.rider };
      if (debugOn && now - debugAt > 1000) {
        debugAt = now;
        printNearby(d, rp.x, rp.y, rp.z);
      }
      // Gradient over the next/last 15 m, speed from the tracker.
      const under = selfDrive ? footing(cl, d, lane.rider, 1, RIDER_SCALE) : null;
      if (under) self.group.position.y = under.y;
      const grade = (roadAt(cl, Math.min(cl.totalDistance, d + 15), gp).y - roadAt(cl, Math.max(0, d - 15), gq).y) / 30;
      self.group.rotation.x = under ? under.pitch : Math.atan(grade);
      style.grade += (grade - style.grade) * (1 - Math.exp(-dt / 0.8));
      style.speed += ((isRiding ? tracker.speed() : 0) - style.speed) * (1 - Math.exp(-dt / 1.5));
      const v = style.speed;
      const g = style.grade;
      // Hysteresis: easier to stay in a posture than to enter it.
      const m = style.mode;
      if (v < 1) style.mode = 'sit';
      else if (v > (m === 'sprint' ? 7 : 8.3) && g > -0.02) style.mode = 'sprint';
      else if (g > (m === 'climb' ? 0.035 : 0.05)) style.mode = 'climb';
      else if (g < (m === 'descent' ? -0.03 : -0.045) && v > 9) style.mode = 'descent';
      else style.mode = 'sit';
      const wantStand = style.mode === 'climb' || style.mode === 'sprint' ? 1 : 0;
      const wantTuck = style.mode === 'sprint' || style.mode === 'descent' ? 1 : 0;
      const k = 1 - Math.exp(-dt / 0.35);
      style.stand += (wantStand - style.stand) * k;
      style.tuck += (wantTuck - style.tuck) * k;
      const went = lastD < 0 ? 0 : Math.max(0, d - lastD);
      lastD = d;
      if (selfDrive && under) {
        const { cadence, power, power3s } = useLive.getState();
        const rpm = myCadence({ riding: isRiding, speed: v, grade: under.grade, cadence, power, now: Date.now(), staleMs: STALE_AFTER_MS });
        selfDrive.step({ dt, metres: went, speed: v, rpm, grade: under.grade, turn: under.turn, effort: (power3s?.value ?? 150) / FULL_EFFORT_W, tuck: style.mode === 'descent' ? 1 : style.mode === 'sprint' ? 0.5 : 0 });
      } else {
        self.setPose(style.stand, style.tuck);
        selfWheel += wheelAngleFor(went);
        self.pedal(selfWheel);
      }

      if (traffic && fx) {
        const k = Math.floor(d / CHUNK_M), mapped = !!chunks.get(k)?.road;
        // The map has just arrived round me, and with it the streets: the traffic that belongs there comes along.
        if (mapped && !was.mapped && was.k === k) traffic.flow.fill(d);
        was = { k, mapped };
        const near = [...peers.values()].filter((p) => p.last >= 0 && Math.abs(p.last - d) < 400);
        traffic.update(dt, d, camera.position, fx.quality, near.map((p) => ({ d: p.last, u: p.lane })));
      } else oldTraffic?.update(dt, d);
      if (now - signCheck > 1000) {
        signCheck = now;
        refreshSigns(d);
      }

      // Others.
      for (const r of peerList) {
        const id = r.id, p = peers.get(id);
        if (!p) continue;
        const t = otherTrackers.current.get(id);
        if (!t) continue;
        const pd = Math.min(cl.totalDistance, Math.max(0, t.at(now)));
        const q = roadOffset(cl, pd, p.lane, cp);
        const dir = roadAt(cl, pd, { x: 0, y: 0, z: 0, tx: 0, tz: -1 });
        p.cyclist.group.position.set(q.x, q.y, q.z);
        p.cyclist.group.rotation.order = 'YXZ';
        p.cyclist.group.rotation.y = headingY(dir);
        const rolled = p.last < 0 ? 0 : Math.max(0, pd - p.last);
        p.last = pd;
        if (p.drive) {
          const f = footing(cl, pd, p.lane, 1, RIDER_SCALE), speed = t.speed();
          p.cyclist.group.position.y = f.y;
          p.cyclist.group.rotation.x = f.pitch;
          // Nobody sends their cadence: it comes from how fast they go, and stops when they push no watts.
          p.drive.step({ dt, metres: rolled, speed, rpm: r.power === 0 ? 0 : cadenceFor(speed, f.grade, p.vary), grade: f.grade, turn: f.turn, effort: (r.power ?? 150) / FULL_EFFORT_W });
        } else {
          p.wheel += wheelAngleFor(rolled);
          p.cyclist.pedal(p.wheel);
        }
        // Label above the head, only when it is ahead and close enough to read.
        proj.set(q.x, q.y + 2.7, q.z);
        const dist = proj.distanceTo(camera.position);
        proj.project(camera);
        if (proj.z < 1 && proj.z > -1 && dist < LABEL_RANGE_M && dist > 1.5) {
          const x = (proj.x * 0.5 + 0.5) * el.clientWidth, y = (-proj.y * 0.5 + 0.5) * el.clientHeight;
          p.label.style.display = 'block';
          p.label.style.opacity = String(Math.max(0, Math.min(1, (LABEL_RANGE_M - dist) / 30)));
          p.label.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
        } else p.label.style.display = 'none';
      }

      // Camera: behind and above me, looking down the road.
      const back = d < CAM_BACK_M ? CAM_BACK_M - d : 0;
      roadOffset(cl, Math.max(0, d - CAM_BACK_M), lane.rider, cp);
      camera.position.set(cp.x - base.tx * back, cp.y + CAM_HEIGHT_M, cp.z - base.tz * back);
      roadOffset(cl, Math.min(cl.totalDistance, d + LOOK_AHEAD_M), lane.rider * 0.5, cp);
      lookTarget.set(cp.x, cp.y + 1.1, cp.z);
      if (firstFrame) look.copy(lookTarget);
      else look.lerp(lookTarget, 1 - Math.exp(-dt / 0.18));
      camera.lookAt(look);
      firstFrame = false;
      if (fx) riders?.update(camera.position, fx.quality);

      // Light and sky follow me so the shadows stay sharp where it matters.
      if (fx) {
        fx.follow(rp.x, rp.y, rp.z, base.tx, base.tz, now);
        // The land further out takes the colour of the land in view, and changes slowly.
        let n = 0, r = 0, gr = 0, b = 0;
        for (const c of chunks.values()) if (c.land) (n++, (r += c.land[0]), (gr += c.land[1]), (b += c.land[2]));
        if (n) {
          const e = far ? 1 - Math.exp(-dt / 2) : 1;
          far ??= [0, 0, 0];
          far = [far[0] + (r / n - far[0]) * e, far[1] + (gr / n - far[1]) * e, far[2] + (b / n - far[2]) * e];
          fx.setFarGround(...far);
        }
        for (const c of chunks.values()) {
          const cast = c.at ? fx.casts(c.at.x, c.at.z, c.at.r) : true;
          for (const o of c.casters ?? []) o.castShadow = cast;
        }
        fx.plants.update(camera, fx.casts, now);
      } else old?.follow(rp.x, rp.y, rp.z, camera);

      renderer.render(scene, camera);

      // If this computer struggles, turn the costly parts off.
      frameMs = frameMs * 0.92 + (performance.now() - t0 + dt * 0) * 0.08;
      if (fx) {
        if (wanted.quality === 'auto' && isRiding && governor.frame(rawMs)) {
          useStreetSettings.getState().setAutoNow(governor.tier);
          quality3d.ask(governor.tier);
        }
      } else if (quality > 0 && dt > 0.045) slow++;
      else slow = Math.max(0, slow - 1);
      if (old && quality > 0 && slow > 90) {
        quality = 0;
        old.sun.castShadow = false;
        renderer.setPixelRatio(1);
        resize();
      }
      if (now - lastInfo > 400) {
        lastInfo = now;
        let b = 0;
        chunks.forEach((c) => (b += c.buildings));
        dl('data-street-distance', Math.round(d));
        dl('data-street-chunks', chunks.size);
        dl('data-street-buildings', b);
        dl('data-street-riders', peers.size);
        dl('data-street-traffic', (traffic ?? oldTraffic)!.count);
        dl('data-street-signs', [...signs.values()].map((s) => `${s.spec.name}@${Math.round(s.spec.d)}`).join('|'));
        dl('data-street-style', style.mode);
        dl('data-street-quality', fx ? fx.quality : quality);
        dl('data-street-drive', drive);
        dl('data-street-osm', loader ? loader.status.phase : 'off');
        dl('data-street-osm-error', loader?.status.lastError ?? '');
        dl('data-street-osm-pieces', loader ? `${loader.status.done}/${loader.status.total}` : '0/0');
        dl('data-street-osm-chunks', [...chunks.values()].filter((c) => c.osm).length);
        dl('data-street-frame-ms', frameMs.toFixed(1));
        dl('data-street-calls', renderer.info.render.calls);
        dl('data-street-triangles', renderer.info.render.triangles);
      }
    };
    raf = requestAnimationFrame(frameFn);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      store.dispose();
      loader?.dispose();
      osmKit.dispose();
      shopTexture.dispose();
      for (const k of [...chunks.keys()]) dropChunk(k);
      (traffic ?? oldTraffic)!.dispose();
      for (const s of signs.values()) s.sign.dispose();
      signs.clear();
      self.dispose();
      peers.forEach((p) => p.cyclist.dispose());
      peers.clear();
      riders?.dispose();
      unsubscribe();
      useStreetSettings.getState().setAutoNow(null);
      fx?.dispose();
      old?.dispose();
      windowTexture.dispose();
      Object.values(mats).forEach((m) => m.dispose());
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      labelLayer.replaceChildren();
    };
  }, [route]);

  return (
    <div className={full ? 'route-map route-map--full' : 'route-map'}>
      <div ref={host} className="route-map__canvas" role="img" aria-label="Street view of the route" />
      <div ref={labels} style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }} />
      <div ref={note} className="street-osm-note" style={{ position: 'absolute', left: 6, bottom: 4, fontSize: 11, color: '#fff', textShadow: '0 0 3px #000, 0 0 6px #000', pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', right: 6, bottom: 4, fontSize: 11, color: '#fff', textShadow: '0 0 3px #000, 0 0 6px #000', pointerEvents: 'none' }}>
        © OpenStreetMap contributors · OpenFreeMap
      </div>
    </div>
  );
}
