import * as THREE from 'three';
import { useEffect, useRef } from 'react';
import type { Route } from '@/route/route';
import type { MapRider } from './RouteMap';
import { type Centerline, Tracker, buildCenterline, headingY, makeFrame, roadAt, roadOffset, toLonLat } from './streetGeo';
import { OsmLoader, osmEnabled, osmNote } from '@/osm/loader';
import { driveOverride, regionAt, sideSign } from '@/osm/region';
import { buildOsmChunk } from './streetOsm';
import { createOsmKit, instancedMesh } from './streetOsmKit';
import { createShopTexture, createSignTexture } from './streetOsmTextures';
import { createCyclist, createSky, wheelAngleFor, HORIZON_COLOR, type Cyclist } from './streetRiders';
import { createTraffic, lanes } from './streetTraffic';
import { type SignSpec, createSign, pickPlaceSigns, placeSign } from './streetSigns';
import { type RouteWithWaypoints, landmarks } from '@/route/routeWaypoints';
import { TILE_ZOOM, TileStore, lonLatToTile } from './streetTiles';
import { CHUNK_M, buildChunk, createWindowTexture, hashString } from './streetWorld';
import { SELF_COLOR, riderColor } from './riderColors';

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
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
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
    const side = sideSign(drive);
    const lane = lanes(drive);

    // Real surroundings from OpenStreetMap, filled in piece by piece while the ride goes on.
    const loader = osmEnabled(window.location.search) ? new OsmLoader(route, frame) : null;
    const osmKit = createOsmKit();
    const shopTexture = createShopTexture();
    const showNote = () => {
      noteEl.textContent = loader ? osmNote(loader.status) ?? '' : '';
    };
    loader?.subscribe(showNote);
    void loader?.start();

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(HORIZON_COLOR, 140, 560);
    const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 1400);
    const hemi = new THREE.HemisphereLight('#dcecff', '#8b9a6b', 1.35);
    const sun = new THREE.DirectionalLight('#fff1d6', 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 1, far: 220 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
    scene.add(hemi, sun, sun.target);
    const sky = createSky();
    scene.add(sky.group);

    const windowTexture = createWindowTexture();
    const mats = {
      ground: new THREE.MeshLambertMaterial({ vertexColors: true }),
      walls: new THREE.MeshLambertMaterial({ vertexColors: true, map: windowTexture, side: THREE.DoubleSide }),
      roofs: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      props: new THREE.MeshLambertMaterial({ vertexColors: true }),
      shop: new THREE.MeshLambertMaterial({ vertexColors: true, map: shopTexture, side: THREE.DoubleSide }),
      wires: new THREE.LineBasicMaterial({ color: '#2b2b2b' }),
    };

    // ---- world chunks ----
    const chunks = new Map<number, ChunkEntry>();
    const chunkRange = (k: number): [number, number] => [k * CHUNK_M, (k + 1) * CHUNK_M];
    const chunkTiles = (k: number) => {
      const [a, b] = chunkRange(k);
      return tilesFor(cl, frame, a, Math.min(b, cl.totalDistance));
    };
    const makeChunk = (k: number): void => {
      const [d0, d1] = chunkRange(k);
      const group = new THREE.Group();
      const disposables: { dispose(): void }[] = [];
      const add = (g: THREE.BufferGeometry | null, m: THREE.Material, cast: boolean, receive: boolean) => {
        if (!g) return;
        const mesh = new THREE.Mesh(g, m);
        mesh.castShadow = cast;
        mesh.receiveShadow = receive;
        group.add(mesh);
        disposables.push(g);
      };
      // Real data where it has arrived for this stretch, the generic scenery until then.
      if (loader && loader.usable(d0, d1)) {
        const mid = Math.min(cl.n - 1, Math.round((d0 + d1) / 2 / cl.step));
        const [lon, lat] = toLonLat(frame, cl.x[mid]!, cl.z[mid]!);
        const geo = buildOsmChunk({ cl, d0, d1, world: loader.world, look: regionAt(lat, lon).look, drive, seed: k });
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
          const mesh = instancedMesh(osmKit, geometry, batch, cast);
          if (mesh) {
            group.add(mesh);
            disposables.push({ dispose: () => mesh.dispose() });
          }
        }
        scene.add(group);
        chunks.set(k, { group, sig: loader.signature(d0, d1), osm: true, buildings: geo.counts.buildings, disposables });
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
      chunks.set(k, { group, sig: store.signature(tiles) + '|' + (loader?.signature(d0, d1) ?? ''), osm: false, buildings: geo.counts.buildings, disposables });
    };
    const dropChunk = (k: number): void => {
      const c = chunks.get(k);
      if (!c) return;
      scene.remove(c.group);
      c.disposables.forEach((d) => d.dispose());
      chunks.delete(k);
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
        const sign = createSign(spec.name);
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
    const self: Cyclist = createCyclist(SELF_COLOR, 1.5);
    self.group.rotation.order = 'YXZ';
    scene.add(self.group);
    const traffic = createTraffic(scene, cl, Math.round(cl.totalDistance) + 1, live.current.distance, { drive });
    // Riding style, smoothed so the rider eases between postures.
    const style = { grade: 0, speed: 0, stand: 0, tuck: 0, mode: 'sit' as 'sit' | 'climb' | 'sprint' | 'descent' };
    const gp = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
    const gq = { x: 0, y: 0, z: 0, tx: 0, tz: -1 };
    interface Peer {
      cyclist: Cyclist;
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
          const cyclist = createCyclist(color, 1.5);
          scene.add(cyclist.group);
          const label = document.createElement('div');
          label.className = 'street-label';
          label.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;font:700 15px/1 "Barlow Condensed","Arial Narrow",Arial,sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#fff;text-shadow:0 0 3px #000,0 1px 4px #000,0 0 8px rgba(0,0,0,.6);display:none;will-change:transform';
          labelLayer.appendChild(label);
          const lane = (0.5 + (hashString(r.id + 'lane') % 100) / 100 * 2.2) * side;
          p = { cyclist, label, lane, color, wheel: 0, last: -1 };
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
    let raf = 0, firstFrame = true, lastSig = 0, lastInfo = 0;
    let frameMs = 16, slow = 0, quality = 1;
    const dl = (name: string, v: string | number) => el.setAttribute(name, String(v));

    const frameFn = (now: number) => {
      raf = requestAnimationFrame(frameFn);
      if (lost) return;
      const dt = Math.min(0.1, (now - lastNow) / 1000);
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
      for (const k of [...chunks.keys()]) if (k < Math.floor((d - KEEP_BEHIND_M) / CHUNK_M) || k > Math.floor((d + KEEP_AHEAD_M) / CHUNK_M)) dropChunk(k);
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
      self.group.rotation.y = headingY(base);
      // Gradient over the next/last 15 m, speed from the tracker.
      const grade = (roadAt(cl, Math.min(cl.totalDistance, d + 15), gp).y - roadAt(cl, Math.max(0, d - 15), gq).y) / 30;
      self.group.rotation.x = Math.atan(grade);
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
      self.setPose(style.stand, style.tuck);
      selfWheel += lastD < 0 ? 0 : wheelAngleFor(Math.max(0, d - lastD));
      lastD = d;
      self.pedal(selfWheel);

      traffic.update(dt, d);
      if (now - signCheck > 1000) {
        signCheck = now;
        refreshSigns(d);
      }

      // Others.
      for (const [id, p] of peers) {
        const t = otherTrackers.current.get(id);
        if (!t) continue;
        const pd = Math.min(cl.totalDistance, Math.max(0, t.at(now)));
        const q = roadOffset(cl, pd, p.lane, cp);
        const dir = roadAt(cl, pd, { x: 0, y: 0, z: 0, tx: 0, tz: -1 });
        p.cyclist.group.position.set(q.x, q.y, q.z);
        p.cyclist.group.rotation.order = 'YXZ';
        p.cyclist.group.rotation.y = headingY(dir);
        p.wheel += p.last < 0 ? 0 : wheelAngleFor(Math.max(0, pd - p.last));
        p.last = pd;
        p.cyclist.pedal(p.wheel);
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

      // Light and sky follow me so the shadows stay sharp where it matters.
      sun.position.set(rp.x + 42, rp.y + 72, rp.z + 28);
      sun.target.position.set(rp.x, rp.y, rp.z);
      sun.target.updateMatrixWorld();
      sky.group.position.copy(camera.position);

      renderer.render(scene, camera);

      // If this computer struggles, turn the costly parts off.
      frameMs = frameMs * 0.92 + (performance.now() - t0 + dt * 0) * 0.08;
      if (quality > 0 && dt > 0.045) slow++;
      else slow = Math.max(0, slow - 1);
      if (quality > 0 && slow > 90) {
        quality = 0;
        sun.castShadow = false;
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
        dl('data-street-traffic', traffic.count);
        dl('data-street-signs', [...signs.values()].map((s) => `${s.spec.name}@${Math.round(s.spec.d)}`).join('|'));
        dl('data-street-style', style.mode);
        dl('data-street-quality', quality);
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
      traffic.dispose();
      for (const s of signs.values()) s.sign.dispose();
      signs.clear();
      self.dispose();
      peers.forEach((p) => p.cyclist.dispose());
      peers.clear();
      sky.dispose();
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
