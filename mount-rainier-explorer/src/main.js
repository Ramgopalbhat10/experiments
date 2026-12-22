import * as THREE from 'three';
import { Heightfield, FLAG_GLACIER } from './world/heightfield.js';
import { Geo } from './core/geo.js';
import { Atmosphere } from './world/atmosphere.js';
import { PhysicalAtmosphere, SUN_E } from './world/physatmo.js';
import { Terrain, TerrainShadow } from './world/terrain.js';
import { loadDetailTextures } from './world/textures.js';
import { setSurfaceDetail } from './world/materials.js';
import { loadProps } from './world/props.js';
import { Sky } from './world/sky.js';
import { PathNetwork } from './world/paths.js';
import { Vegetation } from './world/vegetation.js';
import { Lakes } from './world/water.js';
import { Waterfalls } from './world/waterfalls.js';
import { Cascades } from './world/cascades.js';
import { MeadowCarpet } from './world/meadow.js';
import { Understory } from './world/oldgrowth.js';
import { Wildflowers } from './world/flowers.js';
import { Clouds } from './world/clouds.js';
import { VolumetricClouds } from './world/volclouds.js';
import { Structures } from './world/structures.js';
import { Footbridges } from './world/footbridges.js';
import { Character } from './player/character.js';
import { Controller } from './player/controller.js';
import { Post } from './post.js';
import { SunShadows } from './shadows.js';
import { GpuTimer, Governor, runBench } from './perf.js';
import { work } from './core/work.js';
import { Ambience, MusicPlayer } from './audio.js';
import { StarSky } from './world/stars.js';
import { ViewModel } from './gameplay/viewmodel.js';
import { Camp } from './gameplay/camp.js';
import { Game } from './gameplay/game.js';
import { Jev } from './gameplay/jev.js';
import { Ranger } from './gameplay/ranger.js';
import { HUD } from './ui/hud.js';
import { Interactions } from './world/interact.js';
import { PaperMap } from './ui/map.js';
import { PLACES, REGIONS } from './data/places.js';

const ASSETS = new URL('../assets', import.meta.url).href.replace(/\/$/, '');
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);

// dpr: the canvas; px: the most pixels the scene itself is drawn with (the governor goes below when it must)
const QUALITY = {
  low: { dpr: 1, px: 1.1e6, terrainN: 96, shadow: 0, farShadow: 0, reflection: false, bake: 512, paths: 1, ao: false, shaftSteps: 12 },
  medium: { dpr: 1.5, px: 2.1e6, terrainN: 128, shadow: 1024, farShadow: 1024, reflection: true, bake: 1024, paths: 2, ao: true, shaftSteps: 18 },
  high: { dpr: 2, px: 3.8e6, terrainN: 160, shadow: 2048, farShadow: 2048, reflection: true, bake: 1024, paths: 2, ao: true, shaftSteps: 28 },
};

function setProgress(p, label) {
  $('load-bar').style.width = `${Math.round(p * 100)}%`;
  if (label) $('load-label').textContent = label;
}

const SHAFTS = +(params.get('shafts') || 1);
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

async function boot() {
  const mobile = matchMedia('(pointer: coarse)').matches;
  let quality = params.get('q') || (params.has('trailer') ? 'high' : mobile ? 'low' : 'medium');
  if (!QUALITY[quality]) quality = 'medium';

  setProgress(0.02, 'Reading the map…');
  const features = await (await fetch(`${ASSETS}/features.json`)).json();
  const meta = features.meta;
  const geo = new Geo(meta);
  const hf = new Heightfield(meta);
  const prog = [0, 0];
  // photo-scanned ground textures load alongside the heightfield (?detail=0 skips them)
  const detailLoad = params.get('detail') === '0' ? Promise.resolve(null)
    : loadDetailTextures(ASSETS, quality === 'low' ? 512 : 1024, { low: 2, medium: 3, high: 4 }[quality]).catch((e) => { console.warn('ground textures', e); return null; });
  // ?relief=0 leaves out the 10 m lidar relief
  await hf.load(ASSETS, (i, p) => {
    prog[i] = p;
    setProgress(0.05 + 0.55 * (prog[0] * 0.65 + prog[1] * 0.35), 'Surveying 1,600 km² of terrain…');
  }, { detail: params.get('relief') !== '0' });
  setProgress(0.62, 'Growing old-growth forest…');
  await frame();

  // --- renderer ---------------------------------------------------------
  const canvas = $('scene');
  const probe = document.createElement('canvas').getContext('webgl2');
  const clipControl = !!probe?.getExtension('EXT_clip_control');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    reversedDepthBuffer: clipControl,
    logarithmicDepthBuffer: !clipControl,
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY[quality].dpr));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = QUALITY[quality].shadow > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.localClippingEnabled = false;
  renderer.info.autoReset = false;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 200000);

  const atmo = new Atmosphere();
  // physically based sky and aerial perspective (adds its uniforms to atmo's before any material is built)
  const PHYS = { low: { skyW: 96, skyH: 54, apN: 16 }, medium: { skyW: 160, skyH: 90, apN: 24 }, high: { skyW: 192, skyH: 108, apN: 32 } };
  const phys = new PhysicalAtmosphere(renderer, atmo, PHYS[quality] || PHYS.medium);
  // photo-scanned rocks, ferns, logs and branches (?props=0 falls back to the procedural ones)
  const propsLoad = params.get('props') === '0' ? Promise.resolve(null)
    : loadProps(ASSETS, atmo).catch((e) => { console.warn('scanned props', e); return null; });
  atmo.uniforms.uWorld.value.set(hf.half, hf.size);
  atmo.uniforms.uSkyCover.value = hf.coverTex;
  atmo.uniforms.uSkyInfo.value.x = hf.half;
  atmo.uniforms.uHeightF.value = hf.heightTex;
  atmo.uniforms.uLightColor = { value: new THREE.Color() };
  atmo.uniforms.uWoodAir = { value: new THREE.Vector4() };
  atmo.uniforms.uAmbient = { value: new THREE.Color() };
  const season = params.get('season');
  if (season) atmo.setSeason(season);
  const hour = params.get('t');
  if (hour) atmo.hours = +hour;

  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = QUALITY[quality].shadow > 0;
  const setShadowSize = (s) => {
    sun.shadow.mapSize.set(s || 512, s || 512);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
  };
  setShadowSize(QUALITY[quality].shadow);
  const sc = sun.shadow.camera;
  sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 900;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.06;
  scene.add(sun, sun.target);
  // far sun-shadow cascade (medium and high): forests and fir clumps shade the slopes
  // out to a kilometre; materials blend it with the near map (see materials.js)
  const farSun = new THREE.DirectionalLight(0xffffff, 3);
  const fsc = farSun.shadow.camera;
  fsc.left = -1100; fsc.right = 1100; fsc.top = 1100; fsc.bottom = -1100; fsc.near = 10; fsc.far = 8000;
  farSun.shadow.bias = -0.0006;
  farSun.shadow.normalBias = 1.0;
  const setFarShadow = (s) => {
    farSun.visible = farSun.castShadow = s > 0;
    if (s) {
      farSun.shadow.mapSize.set(s, s);
      farSun.shadow.map?.dispose();
      farSun.shadow.map = null;
    }
  };
  setFarShadow(QUALITY[quality].farShadow);
  scene.add(farSun, farSun.target);
  const shadows = new SunShadows(renderer, scene, sun, farSun, camera);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  scene.add(hemi);
  // created up front (intensity 0) so switching them on never recompiles shaders
  const fireLight = new THREE.PointLight(0xff8a3a, 0, 28, 1.6);
  const flashLight = new THREE.SpotLight(0xfff1d8, 0, 80, 0.42, 0.55, 1.4);
  scene.add(fireLight, flashLight, flashLight.target);

  const detail = await detailLoad;
  setSurfaceDetail(detail);
  // Sentinel-2 colour for mid and far ground (?sat=0 turns it off)
  let satellite = null;
  if (params.get('sat') !== '0') {
    satellite = new THREE.TextureLoader().load(`${ASSETS}/satellite.webp`);
    satellite.colorSpace = THREE.SRGBColorSpace;
    satellite.anisotropy = 8;
  }
  let terrain = new Terrain(hf, atmo, { N: QUALITY[quality].terrainN, detail, satellite });
  scene.add(terrain.group);
  const bake = new TerrainShadow(renderer, hf, atmo, QUALITY[quality].bake);
  const sky = new Sky(atmo);
  sky.mesh.renderOrder = 60;   // last of the solid things: only where nothing else is
  scene.add(sky.mesh);
  const stars = new StarSky(atmo);
  scene.add(stars.group);

  setProgress(0.7, 'Tracing trails and creeks…');
  await frame();
  const props = await propsLoad;
  const paths = new PathNetwork(features, hf, atmo, { detail, props });
  scene.add(paths.group);
  const vegetation = new Vegetation(hf, paths, atmo, quality, renderer, props);
  terrain.treeFar.value = vegetation.farRadius;
  terrain.shared.uTrail.value = paths.trailTex;
  scene.add(vegetation.group);
  const meadow = new MeadowCarpet(hf, paths, atmo, quality, props?.cards);
  scene.add(meadow.group);
  const understory = props?.forest ? new Understory(hf, paths, atmo, quality, props.forest) : null;
  if (understory) { scene.add(understory.group); meadow.woods = true; vegetation.understory = understory; }
  const flowers = new Wildflowers(hf, paths, atmo, meadow, quality);
  scene.add(flowers.group);

  setProgress(0.78, 'Filling alpine lakes…');
  await frame();
  const lakes = new Lakes(features, hf, atmo, renderer);
  meadow.lakes = lakes;
  if (understory) understory.lakes = lakes;
  scene.add(lakes.mesh);
  const falls = new Waterfalls(features, hf, paths, atmo, new Cascades(hf, paths, atmo, props));
  falls.cascades.terrain = terrain;
  const bridges = new Footbridges(hf, paths, atmo, lakes);
  hf.bridges = bridges;
  scene.add(bridges.group);
  const rockReach = () => ({ low: 0.45, medium: 0.7, high: 1 }[quality]);
  falls.cascades.detail = rockReach(); falls.cascades.drops = { low: 0.35, medium: 0.7, high: 1 }[quality];
  scene.add(falls.group);
  const structures = new Structures(features, hf, atmo, geo, { assets: props ? ASSETS : null });
  scene.add(structures.group);

  const camp = new Camp(atmo, hf, fireLight);
  scene.add(camp.group);

  const hiker = new Character(atmo);
  scene.add(hiker.root);
  const controller = new Controller({ camera, dom: canvas, character: hiker, hf, lakes, vegetation, structures });

  // --- places -----------------------------------------------------------
  const [sx, sz] = geo.toWorld(46.8529, -121.7604);
  const summit = { x: sx, z: sz };
  // volumetric cumulus (?clouds=0 turns them off, ?cover=0..1 sets how much of the sky they fill)
  const CLOUDQ = {
    low: { scale: 0.34, steps: 28, lightSteps: 3, detail: true, shadowSize: 128 },
    medium: { scale: 0.4, steps: 40, lightSteps: 4, detail: true, shadowSize: 256 },
    high: { scale: 0.34, steps: 56, lightSteps: 5, detail: true, shadowSize: 256 },
  };
  const vclouds = params.get('clouds') === '0' ? null
    : new VolumetricClouds(renderer, atmo, summit, { ...(CLOUDQ[quality] || CLOUDQ.medium), coverage: params.has('cover') ? +params.get('cover') : 0.5 });
  const clouds = new Clouds(atmo, summit);
  scene.add(clouds.mesh);
  // the sky dome's own cloud layer carries the sky; the cumulus billboards are opt-in (?puffs=1)
  clouds.mesh.visible = params.get('puffs') === '1';
  vegetation.setShores(lakes);
  vegetation.footprints = structures.polys.map((p) => [Math.min(...p.map((v) => v.x)) - 3, Math.min(...p.map((v) => v.y)) - 3, Math.max(...p.map((v) => v.x)) + 3, Math.max(...p.map((v) => v.y)) + 3]);
  const findPoint = (name, x, z, maxD = 3000) => {
    let best = null, bd = maxD;
    for (const q of features.points) {
      if (q.n !== name) continue;
      const d = Math.hypot(q.x - x, q.z - z);
      if (d < bd) { bd = d; best = [q.x, q.z]; }
    }
    return best;
  };
  for (const p of PLACES) {
    let [x, z] = geo.toWorld(p.lat, p.lon);
    if (p.osm) {
      let best = findPoint(p.osm, x, z), bd = best ? Math.hypot(best[0] - x, best[1] - z) : 3000;
      for (const L of lakes.lakes) {
        if (L.name !== p.osm) continue;
        const d = Math.hypot(L.cx - x, L.cz - z);
        if (d < bd) { bd = d; best = [L.cx, L.cz]; }
      }
      if (best) [x, z] = best;
    }
    if (p.view) {
      const v = findPoint(p.view, x, z, 800);
      if (v) { p.vx = v[0]; p.vz = v[1]; }
    }
    p.x = x; p.z = z;
    p.regionLabel = REGIONS[p.region];
  }

  // can an eye at (x, z) see the point (tx, ty, tz)?
  const lineOfSight = (x, z, tx, ty, tz) => {
    const ey = hf.heightAt(x, z) + 1.7;
    let clear = 0;
    for (let i = 1; i < 24; i++) {
      const t = i / 24;
      const px = x + (tx - x) * t, pz = z + (tz - z) * t;
      if (hf.heightAt(px, pz) < ey + (ty - ey) * t - 0.5) clear++;
    }
    return clear / 23;
  };

  const dry = (x, z) => {
    for (let r = 0; r < 400; r += 6) {
      for (let a = 0; a < 12; a++) {
        const px = x + Math.cos(a * 0.5236) * r, pz = z + Math.sin(a * 0.5236) * r;
        if (lakes.levelAt(px, pz) === null && hf.waterAt(px, pz) < 0.3 && hf.slopeAt(px, pz) < 0.35) return [px, pz];
        if (r === 0) break;
      }
    }
    return [x, z];
  };

  function arrival(p) {
    let x = p.x, z = p.z, fx = summit.x, fz = summit.z;
    if (p.kind === 'waterfall') {
      const w = falls.nearest(p.x, p.z);
      if (w && w.dist < 300) {
        const f = w.fall, b = f.bottom;
        fx = (f.x + b[0]) / 2; fz = (f.z + b[2]) / 2;
        const fy = (f.y + b[1]) / 2;
        const v = falls.cascades.viewpoint(f, summit, paths);
        if (v) {
          // clear any trees in the way before the forest is planted there
          const l = Math.hypot(v[2] - v[0], v[3] - v[1]);
          if (!vegetation.vistas.some((q) => Math.hypot(q[0] - v[0], q[1] - v[1]) < 1)) vegetation.vistas.push([...v, (v[2] - v[0]) / l, (v[3] - v[1]) / l, l]);
          return v;
        }
        if (p.vx !== undefined) return [...dry(p.vx, p.vz), fx, fz];
        // pick a nearby, walkable spot with a clear view of the falls
        const off = p.standoff || 35;
        let best = null, bs = -Infinity;
        for (let r = off * 0.6; r <= off * 1.6; r += off * 0.25) {
          for (let a = 0; a < 20; a++) {
            const px = fx + Math.cos(a / 20 * Math.PI * 2) * r, pz = fz + Math.sin(a / 20 * Math.PI * 2) * r;
            if (lakes.levelAt(px, pz) !== null || hf.waterAt(px, pz) > 0.3) continue;
            const slope = hf.slopeAt(px, pz);
            const score = lineOfSight(px, pz, fx, fy, fz) * 3 - slope * 4 - Math.abs(r - off) / off;
            if (score > bs) { bs = score; best = [px, pz]; }
          }
        }
        if (best) [x, z] = best;
        return [x, z, fx, fz];
      }
    }
    if (p.kind === 'lake') {
      const named = lakes.lakes.filter((q) => q.name === p.osm && Math.hypot(q.cx - p.x, q.cz - p.z) < 1500);
      const L = named.sort((a, b) => b.area - a.area)[0] || lakes.nearestLake(p.x, p.z, 400);
      if (L) {
        // stand on a low shore spot with open water between you and the view
        const tx = p.look === 'feature' ? L.cx : summit.x, tz = p.look === 'feature' ? L.cz : summit.z;
        let best = null, bs = -Infinity;
        for (let k = 0; k < 36; k++) {
          const ang = (k / 36) * Math.PI * 2, ux = Math.cos(ang), uz = Math.sin(ang);
          for (let r = 4; r < 700; r += 4) {
            const qx = L.cx + ux * r, qz = L.cz + uz * r;
            if (lakes.levelAt(qx, qz) !== null) continue;
            const sx2 = qx + ux * 2.2, sz2 = qz + uz * 2.2;
            const above = hf.heightAt(sx2, sz2) - L.level;
            if (above < 0.12) continue;
            // facing the target across the lake, low to the water, clear sightline, not too steep
            const vx = tx - sx2, vz = tz - sz2, vl = Math.hypot(vx, vz) || 1;
            const across = -(ux * vx + uz * vz) / vl;
            const score = (p.look === 'feature' ? 0 : across * 3) + lineOfSight(sx2, sz2, L.cx, L.level + 0.5, L.cz) * 4
              - Math.max(0, above - 1.5) * 0.8 - hf.slopeAt(sx2, sz2) * 4;
            if (score > bs) { bs = score; best = [sx2, sz2]; }
            break;
          }
        }
        if (best) [x, z] = best;
        if (p.look === 'feature') { fx = L.cx; fz = L.cz; }
        return [x, z, fx, fz];
      }
    }
    if (p.trail) {
      // stand on the middle of a named trail (e.g. the Grove of the Patriarchs loop)
      const pts = [];
      for (const ln of paths.lines) {
        if (ln.name !== p.trail || Math.hypot(ln.pts[0] - x, ln.pts[1] - z) > 2500) continue;
        for (let i = 0; i < ln.pts.length; i += 2) pts.push([ln.pts[i], ln.pts[i + 1]]);
      }
      if (pts.length) {
        pts.sort((a, b) => Math.hypot(a[0] - x, a[1] - z) - Math.hypot(b[0] - x, b[1] - z));
        [x, z] = pts[0];
        const q = pts[Math.min(pts.length - 1, 4)];
        fx = x + (q[0] - x) * 50; fz = z + (q[1] - z) * 50;
        return [x, z, fx, fz];
      }
    }
    if (p.kind === 'village') {
      // stand back in the open: the buildings to one side, the mountain (or the valley) ahead
      let best = null, bs = -Infinity;
      const near = structures.polys.filter((q) => Math.hypot(q[0].x - x, q[0].y - z) < 320).map((q) => ({ x: q.reduce((s, v) => s + v.x, 0) / q.length, z: q.reduce((s, v) => s + v.y, 0) / q.length, r: Math.max(...q.map((v) => Math.hypot(v.x - q[0].x, v.y - q[0].y))) * 0.55 }));
      for (let r = 0; r < 190; r += 9) for (let k = 0; k < 24; k++) {
        const a = k / 24 * 6.283 + r, qx = p.x + Math.cos(a) * r, qz = p.z + Math.sin(a) * r;
        if (hf.waterAt(qx, qz) > 0.2 || hf.slopeAt(qx, qz) > 0.12 || lakes.levelAt(qx, qz) !== null) continue;
        const vx = summit.x - qx, vz = summit.z - qz, vl = Math.hypot(vx, vz);
        let s = -r * 0.004 - hf.forestAt(qx, qz) * 1.5 - Math.min(20, paths.trailDist(qx, qz)) * 0.06, framed = 0;
        for (const b of near) {
          const dx = b.x - qx, dz = b.z - qz, d = Math.hypot(dx, dz) - b.r, along = (dx * vx + dz * vz) / (Math.hypot(dx, dz) * vl || 1);
          if (d < 9) s -= 6;
          if (along > 0.93 && d < 90) s -= 2.5;
          if (along > 0.7 && along < 0.93 && d > 14 && d < 75) framed = Math.max(framed, 1.6 - Math.abs(d - 32) / 60);
        }
        for (let t = 12; t < 110; t += 7) s -= hf.forestAt(qx + vx / vl * t, qz + vz / vl * t) * 0.07;
        s += framed;
        if (s > bs) { bs = s; best = [qx, qz]; }
      }
      if (best) return [...best, summit.x, summit.z];
    }
    if (p.kind === 'lookout') {
      // step onto the catwalk side that faces the mountain
      const lk = structures.lookouts.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));
      if (Math.hypot(lk.x - x, lk.z - z) < 300) {
        const dx = summit.x - lk.x, dz = summit.z - lk.z, l = Math.hypot(dx, dz);
        return [lk.x + (dx / l) * 9, lk.z + (dz / l) * 9, summit.x, summit.z];
      }
    }
    [x, z] = dry(x, z);
    if (p.look === 'feature-south') { fx = x; fz = z + 1000; }
    if (p.look === 'feature-north') { fx = x; fz = z - 1000; }
    if (p.look === 'feature') { fx = p.x; fz = p.z; }
    if (Math.hypot(fx - x, fz - z) < 1) { fx = summit.x; fz = summit.z; }
    return [x, z, fx, fz];
  }

  /**
   * Build every shader before the scene is shown: one made while walking would stop the picture for
   * as long as the driver takes over it. Everything there is gets drawn once, off to the side, the
   * way each pass draws it (the mirrored lake view clips at the waterline and has programs of its own).
   */
  async function warm() {
    const rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType }), undo = [], none = renderer.clippingPlanes;
    scene.traverse((o) => {
      if (o.userData.warm && !o.visible) { o.visible = true; undo.push(() => { o.visible = false; }); }
      if (o.frustumCulled) { o.frustumCulled = false; undo.push(() => { o.frustumCulled = true; }); }
    });
    // the first of the two also draws the sun's shadow maps, which every lit shader expects to find
    sun.shadow.needsUpdate = farSun.shadow.needsUpdate = true;
    for (const planes of [none, [lakes.clip]]) {
      renderer.clippingPlanes = planes;
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      await frame();
    }
    renderer.clippingPlanes = none;
    renderer.setRenderTarget(null);
    undo.forEach((f) => f());
    rt.dispose();
  }

  const fade = $('fade');
  // offline rendering does everything afresh for every frame; the live game spreads it out
  const live = !params.has('cine') || params.has('live');
  let governor = null;
  async function travel(p, instant = false) {
    if (!instant) { fade.classList.add('on'); await new Promise((r) => setTimeout(r, 450)); }
    const [x, z, fx, fz] = arrival(p);
    work.all = true;             // under cover of the fade: build everything there is to see
    controller.teleport(x, z, fx, fz);
    controller.update(0.016, 0);
    terrain.update(camera.position);
    vegetation.update(controller.pos);
    meadow.update(controller.pos);
    understory?.update(controller.pos);
    flowers.update(controller.pos);
    falls.update(camera, 0);
    paths.update(controller.pos, QUALITY[quality].paths);
    bridges.update(controller.pos);
    const w = PLACES.indexOf(p);
    vclouds?.setWeather(w);
    sky.material.uniforms.uShift.value.set((w * 61.8) % 97, (w * 38.2) % 89, 0.35 + ((w * 0.618) % 1) * 1.1);
    shadows.touch();
    governor?.reset();
    work.all = !live;
    if (!instant) { await frame(); fade.classList.remove('on'); }
    hud.title(p.name, `${p.regionLabel} · ${p.ft.toLocaleString()} ft`);
  }

  // --- audio, HUD, map ----------------------------------------------------
  const audio = new Ambience();
  const startAudio = () => audio.start();
  if (!params.has('trailer')) {
    // the trailer plays its own score instead of the live ambience
    addEventListener('pointerdown', startAudio, { once: true });
    addEventListener('keydown', startAudio, { once: true });
  }

  for (const g of [hiker.root, paths.group, camp.group]) g.userData.small = true;   // too small for the far shadow map

  const applyQuality = (q) => {
    quality = q;
    const Q = QUALITY[q];
    post.shaftMat.defines.STEPS = Q.shaftSteps;
    post.shaftMat.needsUpdate = true;
    resize();
    thrift(governor?.level || 0);
    renderer.shadowMap.enabled = Q.shadow > 0;
    sun.castShadow = Q.shadow > 0;
    if (Q.shadow) setShadowSize(Q.shadow);
    setFarShadow(Q.farShadow);
    shadows.touch();
    vegetation.setQuality(q);
    meadow.setQuality(q);
    understory?.setQuality(q);
    flowers.setQuality(q);
    falls.cascades.detail = rockReach(); falls.cascades.drops = { low: 0.35, medium: 0.7, high: 1 }[quality];
    terrain.treeFar.value = vegetation.farRadius;
    if (terrain.N !== Q.terrainN) {
      scene.remove(terrain.group);
      terrain = new Terrain(hf, atmo, { N: Q.terrainN, detail, satellite });
      terrain.treeFar.value = vegetation.farRadius;
      terrain.shared.uTrail.value = paths.trailTex;
      scene.add(terrain.group);
      falls.cascades.rebind(terrain);
    }
    scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
  };

  const hud = new HUD({
    places: PLACES,
    atmo,
    quality,
    onTravel: (p) => travel(p),
    onSeason: (s) => { atmo.setSeason(s); vegetation.setSeason(s); meadow.setSeason(s); understory?.setSeason(); flowers.setSeason(); interact.setSeason(); bake.update(true); },
    onQuality: applyQuality,
    onVolume: (v) => audio.setVolume(v),
    onFast: () => toggleFast(),
  });
  const map = new PaperMap({
    hf, features, places: PLACES,
    onTravel: (p) => travel(p),
    getPlayer: () => ({ x: controller.pos.x, z: controller.pos.z, heading: controller.heading }),
    isDiscovered: (id) => hud.isDiscovered(id),
  });
  $('btn-map')?.addEventListener('click', () => { hud.togglePanel(null); map.toggle(); });

  const music = new MusicPlayer(audio);
  const viewmodel = new ViewModel({ getMapCanvas: () => map.ensureBase(), renderer });
  const game = new Game({
    controller, atmo, hf, audio, music, viewmodel, camp, stars, map, hud,
    fireLight, flashLight, places: PLACES, features,
  });

  // the ranger on the radio: Jev-powered when the player adds an OpenRouter key
  const ranger = new Ranger({
    jev: new Jev(), game, atmo, hf, paths, lakes, falls, places: PLACES, controller,
    travel: (p) => travel(p),
    setSeason: (s) => { atmo.setSeason(s); vegetation.setSeason(s); meadow.setSeason(s); understory?.setSeason(); flowers.setSeason(); interact.setSeason(); bake.update(true); },
    isAuto: () => !params.has('cine') && !document.body.classList.contains('trailer-mode'),
  });
  game.ranger = ranger;
  // like Firewatch, the park is seen through the hiker's eyes (V for third person;
  // the trailer and ?view=third keep the camera behind the hiker)
  if (!params.has('trailer') && !params.has('cine') && params.get('view') !== 'third') game.setView(true, true);

  const toggleFast = () => {
    controller.fast = !controller.fast;
    hud.setFast(controller.fast);
  };

  // photos (disposable camera)
  let photoReq = false;
  const takePhoto = () => { game.takePhoto(); };
  $('btn-photo')?.addEventListener('click', takePhoto);
  let hudHidden = false;

  addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.code === 'KeyM') { hud.togglePanel(null); map.toggle(); }
    if (e.code === 'KeyJ') { map.toggle(false); hud.togglePanel('panel-places'); }
    if (e.code === 'KeyO') { map.toggle(false); hud.togglePanel('panel-settings'); }
    if (e.code === 'KeyH' || e.code === 'F1') { map.toggle(false); hud.togglePanel('panel-help'); }
    if (e.code === 'KeyF') toggleFast();
    if (e.code === 'KeyQ' && controller.enabled) interact.throwStone();
    if (e.code === 'KeyP') takePhoto();
    if (e.code === 'KeyU') { hudHidden = !hudHidden; document.body.classList.toggle('hud-hidden', hudHidden); }
    if (e.code === 'KeyT') { atmo.timeScale = atmo.timeScale ? 0 : 10; $('set-flow').value = atmo.timeScale; }
    if (e.code === 'BracketRight') atmo.hours = (atmo.hours + 0.25) % 24;
    if (e.code === 'BracketLeft') atmo.hours = (atmo.hours + 23.75) % 24;
    if (e.code === 'Escape') { map.toggle(false); hud.togglePanel(null); game.closeCampMenu(); game.stopStargazing(); }
  });

  const post = new Post(renderer, { ao: QUALITY[quality].ao && params.get('ao') !== '0', shaftSteps: QUALITY[quality].shaftSteps });
  post.clouds = vclouds;
  lakes.clouds = vclouds;
  /** Fit the canvas to the window, and the scene's own resolution to the quality and the governor. */
  const fixedScale = +params.get('scale') || (live ? 0 : 1);
  const buf = new THREE.Vector2();
  function resize() {
    const Q = QUALITY[quality];
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(devicePixelRatio, Q.dpr));
    renderer.setSize(innerWidth, innerHeight);
    renderer.getDrawingBufferSize(buf);
    const all = buf.x * buf.y;
    if (governor) {
      const at = governor.scale / governor.hi;
      governor.hi = Math.min(1, Math.sqrt(Q.px / all));
      governor.lo = Math.min(governor.hi, Math.max(0.5, Math.sqrt(4.5e5 / all)));
      governor.scale = Math.max(governor.lo, governor.hi * at);
      governor.reset();
    }
    sceneScale(fixedScale || governor?.scale || 1);
    vclouds?.setSize(buf.x * Math.min(1, Math.sqrt(Q.px / all)), buf.y * Math.min(1, Math.sqrt(Q.px / all)));
  }
  function sceneScale(k) {
    post.setSize(buf.x, buf.y, k);
    lakes.size = { x: post.rt.width, y: post.rt.height };
  }
  // what goes when a smaller picture alone doesn't make the frame rate
  let reflEvery = live ? 2 : 1;
  const thrift = (l) => {
    const Q = QUALITY[quality];
    post.ao = Q.ao && params.get('ao') !== '0' && l < 2;
    post.noShafts = l >= 2;
    reflEvery = live ? (l ? 3 : 2) : 1;
    vclouds?.setEffort(l ? 0.65 : 1, live ? (l ? 8 : 4) : 1);
    meadow.setReach(l >= 3 ? 0.6 : 1);
    understory?.setReach(l >= 3 ? 0.6 : 1);
  };
  if (live && !fixedScale && params.get('governor') !== '0') governor = new Governor({ set: (k) => sceneScale(k), thrift, start: 0.9 });
  resize();
  thrift(0);
  addEventListener('resize', resize);
  const timer = new GpuTimer(renderer.getContext());
  const benchMode = params.has('bench');
  if (benchMode) { post.mark = (n) => timer.mark(n); shadows.mark = post.mark; }

  vegetation.setClearings(PLACES.map((p) => {
    const [x, z, fx, fz] = arrival(p), l = Math.hypot(fx - x, fz - z) || 1;
    return { x, z, dx: (fx - x) / l, dz: (fz - z) / l, r: p.kind === 'forest' ? 9 : 14, far: p.kind === 'forest' ? 12 : 16 };
  }));

  // --- start -------------------------------------------------------------
  setProgress(0.9, 'Lacing up boots…');
  atmo.update(0);
  bake.update(true);
  const startId = params.get('at') || 'myrtle';
  const start = PLACES.find((p) => p.id === startId) || PLACES[0];
  await travel(start, true);
  if (live) await warm();
  setProgress(1, 'Ready');
  await frame();
  $('loading').classList.add('done');
  $('start-btn').onclick = () => {
    $('intro').classList.add('gone');
    startAudio();
    if (!mobile) canvas.requestPointerLock?.();
    hud.title(start.name, `${start.regionLabel} · ${start.ft.toLocaleString()} ft`);
  };

  // --- loop --------------------------------------------------------------
  let t = 0, hudTimer = 0, fpsAcc = 0, fpsN = 0;
  const camDir = new THREE.Vector3(), sunUV = new THREE.Vector3(), sunScreen = new THREE.Vector2();
  const ambient = new THREE.Color();
  const tmpColor = new THREE.Color();
  // the sky's light also stands in for light bounced around by the terrain and trees
  const SKY_BOOST = 1.9;
  // the look of the light: how far shade is filled, how much darker it gets under trees, light in the air, glare
  const LOOK = { fill: 0.72, forest: 0, open: 1.15, air: 0.005, shafts: 0.85, stop: 0.42 };
  // daylight white balance: the sun high in the sky reads white
  const wb = (() => {
    const T = phys.transAt(6361.6, 0.75, [0, 0, 0]);
    const v = new THREE.Vector3(1 / T[0], 1 / T[1], 1 / T[2]);
    return v.multiplyScalar(1 / (0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z));
  })();
  let exposure = 6;
  const adapt = { v: 0, x: 1e9, z: 1e9, t: 0 };
  /**
   * Sun and sky light from the physical atmosphere at the camera: the sun's
   * colour is what survives the air along its path, the sky light is the
   * sky's irradiance on level ground. By night the palette's moonlight and
   * moonlit sky take over.
   */
  function applyLights() {
    phys.update(camera, live);
    const u = atmo.uniforms, n = u.uNight.value;
    const T = phys.sunT, E = phys.skyUp;
    const m = Math.max(T[0], T[1], T[2], 1e-5);
    if (atmo.moon) {
      sun.color.set('#9fb0e8');
      sun.intensity = atmo.sunIntensity * 0.35;
    } else {
      sun.color.setRGB(T[0] / m, T[1] / m, T[2] / m);
      sun.intensity = SUN_E * m;
    }
    atmo.sunColor.copy(sun.color);
    u.uSunColor.value.copy(sun.color);
    hemi.intensity = 1;
    hemi.color.setRGB(E[0], E[1], E[2]).multiplyScalar(SUN_E * SKY_BOOST);
    // shade is lit by more than the blue overhead: bright haze low in the sky, clouds and the
    // snowfields all send back whiter light, so real shadows are cool, not blue
    const skyL = 0.2126 * hemi.color.r + 0.7152 * hemi.color.g + 0.0722 * hemi.color.b;
    hemi.color.lerp(tmpColor.setRGB(skyL * 1.02, skyL, skyL * 0.98), 0.72).multiplyScalar(1.6 * THREE.MathUtils.lerp(LOOK.fill, 1, n) * (1 - LOOK.forest * adapt.v))
      .add(tmpColor.copy(atmo.hemiSky).multiplyScalar(atmo.hemiIntensity * n));
    // light bounced off the ground: vegetation and soil, or snow
    const albedo = atmo.season === 'winter' ? 0.55 : 0.18;
    const sunH = atmo.moon ? 0 : SUN_E * Math.max(0, atmo.sunDir.y);
    hemi.groundColor.setRGB(T[0] * sunH + E[0] * SUN_E, T[1] * sunH + E[1] * SUN_E, T[2] * sunH + E[2] * SUN_E).multiplyScalar(albedo * SKY_BOOST)
      .add(tmpColor.copy(atmo.hemiGround).multiplyScalar(atmo.hemiIntensity * n));
    u.uLightColor.value.copy(sun.color).multiplyScalar(sun.intensity);
    ambient.copy(hemi.color).lerp(hemi.groundColor, 0.3);
    u.uAmbient.value.copy(ambient);
    // quick sky tints (zenith, horizon) for the shaders that want one
    const z = phys.zenithL, h = phys.horizonL;
    u.uZenith.value.setRGB(z[0], z[1], z[2]).multiplyScalar(SUN_E).add(tmpColor.copy(u.uNightZenith.value).multiplyScalar(n));
    u.uHorizon.value.setRGB(h[0], h[1], h[2]).multiplyScalar(SUN_E).add(tmpColor.copy(u.uNightHorizon.value).multiplyScalar(n));
    u.uGroundSky.value.copy(u.uHorizon.value).multiplyScalar(0.45);
    u.uSunDisk.value.setRGB(T[0], T[1], T[2]).multiplyScalar(SUN_E * 8);
    // exposure follows the light on level ground, like a photographer (a sunset stays darker than noon)
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const Eg = sunH * lum(T) + SUN_E * lum(E);
    const dayExp = THREE.MathUtils.clamp(6.0 * Math.pow(1.3 / Math.max(Eg, 1e-3), 0.7), 2, 30);
    // snow throws the light back at the lens: stop down, or it burns out
    const snowy = atmo.season === 'winter' ? 0.62 : 1;
    // and the eye opens up under the trees: metered over a few metres around, and easing in as you walk
    const cp = camera.position;
    let cover = 0;
    for (let i = 0; i < 6; i++) cover += Math.min(1, hf.forestAt(cp.x + Math.cos(i * 1.047) * 14, cp.z + Math.sin(i * 1.047) * 14) * 1.5) / 6;
    const shade = THREE.MathUtils.smoothstep(cover, 0.25, 0.85) * THREE.MathUtils.smoothstep(hf.heightAt(cp.x, cp.z) + 45 - cp.y, 0, 25);
    const now = performance.now() / 1000, dtE = Math.min(4, now - (adapt.t || 0));
    adapt.v = Math.hypot(cp.x - adapt.x, cp.z - adapt.z) > 60 ? shade : adapt.v + (shade - adapt.v) * (1 - Math.exp(-dtE * 0.9));
    adapt.x = cp.x; adapt.z = cp.z; adapt.t = now;
    // the light in that air is what the sky and sunlit crowns let through
    { const A = u.uAmbient.value, k = 0.022, s = u.uLightColor.value; u.uWoodAir.value.set(A.r * k + s.r * 0.0022, A.g * k * 1.03 + s.g * 0.0024, A.b * k * 0.86 + s.b * 0.0014, LOOK.air * adapt.v); }
    u.uSkyInfo.value.y = hf.heightAt(cp.x, cp.z);
    u.uSkyInfo.value.z = 1 - n;
    u.uDamp.value *= 1 - n;   // set afresh each frame; at night there is no bright sky for wet ground to mirror
    // and looking into a low sun it stops down: silhouettes, glowing edges, a sky with colour in it
    camera.getWorldDirection(camDir);
    const into = Math.max(0, camDir.dot(atmo.sunDir)) ** 2 * (atmo.moon ? 0 : 1) * THREE.MathUtils.smoothstep(atmo.sunDir.y, -0.05, 0.04) * (1 - THREE.MathUtils.smoothstep(atmo.sunDir.y, 0.4, 0.75));
    // is this spot in the sun at all, or behind a ridge? the eye settles for whichever it is
    let ridge = 0;
    if (!atmo.moon) { const L = Math.hypot(atmo.sunDir.x, atmo.sunDir.z) || 1; for (const d of [80, 200, 450, 900, 1700, 3000, 5000, 8000]) ridge = Math.max(ridge, THREE.MathUtils.smoothstep(hf.heightAt(cp.x + atmo.sunDir.x / L * d, cp.z + atmo.sunDir.z / L * d) - cp.y - d * atmo.sunDir.y / L, -d * 0.02, d * 0.03)); }
    adapt.r = adapt.r === undefined || dtE > 1 ? ridge : adapt.r + (ridge - adapt.r) * (1 - Math.exp(-dtE * 0.9));
    adapt.s = adapt.s === undefined || dtE > 1 ? into : adapt.s + (into - adapt.s) * (1 - Math.exp(-dtE * 2.5));
    exposure = (1 - LOOK.stop * adapt.s * (1 - adapt.r) * (1 - 0.7 * adapt.v)) * (1 + 0.7 * adapt.r * (1 - n)) * THREE.MathUtils.lerp(dayExp * (1 + LOOK.open * adapt.v), 4.4, n) * snowy;
    if (vclouds) {
      // clouds are lit by the sun as it is at their height (or by the moon), the sky above and the ground below
      const Tc = phys.transAt(6363.5, atmo.sunDir.y, cloudT);
      const vis = THREE.MathUtils.smoothstep(atmo.sunDir.y, -0.04, 0.0);
      if (atmo.moon) cloudLight.radiance.set(sun.color.r, sun.color.g, sun.color.b).multiplyScalar(sun.intensity * 3);
      else cloudLight.radiance.set(Tc[0], Tc[1], Tc[2]).multiplyScalar(SUN_E * vis * 3);
      cloudLight.dir.copy(atmo.moon ? atmo.lightDir : atmo.sunDir);
      cloudLight.ambTop.set(hemi.color.r, hemi.color.g, hemi.color.b).multiplyScalar(1 / Math.PI);
      cloudLight.ambBottom.set(hemi.groundColor.r, hemi.groundColor.g, hemi.groundColor.b).multiplyScalar(1 / Math.PI);
    }
  }
  const cloudT = [0, 0, 0];
  const cloudLight = { dir: new THREE.Vector3(), radiance: new THREE.Vector3(), ambTop: new THREE.Vector3(), ambBottom: new THREE.Vector3() };
  const interact = new Interactions({ scene, hf, lakes, paths, atmo, vegetation, structures, controller, audio, camera });
  const statsEl = $('stats');
  controller.onStep = (speed) => {
    const x = controller.pos.x, z = controller.pos.z;
    let surf = 'rock';
    if (controller.water !== null) surf = 'water';
    else if (hf.snowAt(x, z) > 0.45 || hf.flagsAt(x, z) & FLAG_GLACIER || (atmo.season === 'winter' && controller.pos.y > 800)) surf = 'snow';
    else if (paths.nearest(x, z, 1.2, ['trail', 'road'])) surf = 'trail';
    else if (hf.forestAt(x, z) > 0.4) surf = 'forest';
    else if (hf.meadowAt(x, z) > 0.3) surf = 'meadow';
    const s = interact.surfaceAt(x, z);
    if (s === 'stream') surf = 'water';
    audio.step(surf, speed);
    interact.step(s, speed);
  };
  controller.onLand = (v) => interact.land(v);

  // ?cine: offline "film" mode for trailers. The loop no longer runs on its
  // own; an external driver calls __cine.step(dt) once per video frame and
  // may override the camera (cine.cam) and the streaming focus (cine.focus).
  const cineMode = params.has('cine');
  let trailerMode = params.has('trailer') && !cineMode;
  const cine = { cam: null, focus: null };
  const cineCam = () => {
    const c = cine.cam;
    if (!c) return;
    camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
    camera.up.set(Math.sin(c.roll || 0), Math.cos(c.roll || 0), 0);
    camera.lookAt(c.look[0], c.look[1], c.look[2]);
    if (c.fov && Math.abs(camera.fov - c.fov) > 1e-3) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  };

  let trailer = null;
  let last = 0, watch = null, cpuMs = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    // the display's own clock: steadier than asking the time when the callback happens to run
    const dt = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    timer.frame++;
    if (!benchMode) timer.mark('frame');
    const t0 = performance.now();
    frameStep(Math.min(Math.max(dt, 0.001), 0.05));
    cpuMs = performance.now() - t0;
    timer.mark(null);
    timer.poll((n, ms, f) => { if (benchMode) { byFrame(f, ms); watch?.gpu(n, ms, f); } else governor?.gpuFrame(ms); });
    governor?.frame(dt, cpuMs);
    watch?.frame({ dt, cpu: cpuMs });
  }
  // the pass times of a frame add up to what the governor wants to know
  let sumF = -1, sumMs = 0;
  const byFrame = (f, ms) => { if (f !== sumF) { if (sumF >= 0) governor?.gpuFrame(sumMs); sumF = f; sumMs = 0; } sumMs += ms; };

  function frameStep(dt) {
    work.start();
    trailer?.update();
    renderer.info.reset();
    t += dt;
    atmo.update(dt);

    // lights follow the sun/moon; shadow frustum follows the hiker
    const L = atmo.lightDir;
    const u = atmo.uniforms;
    u.uShadowStrength.value = atmo.moon ? 0.6 : 1;

    const panelOpen = map.open || hud.panel || $('camp-menu').classList.contains('open');
    controller.enabled = !panelOpen && $('intro').classList.contains('gone');
    controller.wade = paths.nearest(controller.pos.x, controller.pos.z, 0.2, ['stream'])?.dist === 0 ? 0.62 : 1;
    controller.update(dt, t);
    interact.update(dt);
    if (cineMode || trailerMode) cineCam();
    post.mark('sky');
    applyLights();
    vclouds?.update(dt, camera, cloudLight);
    const focus = ((cineMode || trailerMode) && cine.focus) || controller.pos;
    farSun.color.copy(sun.color);
    farSun.intensity = sun.intensity;
    u.uFocus.value.copy(focus);

    terrain.update(camera.position);
    bake.update();
    vegetation.update(focus);
    meadow.update(focus);
    understory?.update(focus);
    flowers.update(focus);
    paths.update(focus, QUALITY[quality].paths);
    bridges.update(focus);
    falls.update(camera, dt);
    // someone walking about casts a moving shadow; otherwise the maps keep
    const walking = hiker.root.visible && (controller.speed > 0.05 || !live);
    shadows.update(focus, L, { live: walking, all: !live, version: (vegetation.version || 0) + (falls.cascades.version || 0) * 1e3 + camp.group.children.length * 1e6 + bridges.version * 1e7 });
    structures.update(atmo, controller.pos);
    stars.update(camera);
    sky.update(camera, stars);
    const view = game.update(dt, { camera, time: t });
    ranger.update(dt);

    post.mark('reflection');
    lakes.updateReflection(scene, camera, [vegetation.pools.grass, vegetation.pools.flower, meadow.group, understory?.group, flowers.group, clouds.mesh, hiker.root, falls.group, paths.group, camp.group], QUALITY[quality].reflection, reflEvery);
    // god rays when looking toward a low sun
    camera.getWorldDirection(camDir);
    const sd = atmo.sunDir;
    sunUV.copy(camera.position).addScaledVector(sd, 1000).project(camera);
    const facing = camDir.dot(sd);
    const rays = facing > 0 && sd.y > -0.03 && !atmo.moon ? Math.min(1, facing * 1.3) * (0.35 + 0.65 * (1 - Math.min(1, sd.y * 2.5))) : 0;
    // the shafts and god rays were tuned against the old fixed exposure: keep their share of the frame
    const expRef = 1.85 / exposure;
    post.render(scene, camera, t, {
      overlay: view.overlay, scope: view.scope,
      sun: { uv: sunScreen.set(sunUV.x * 0.5 + 0.5, sunUV.y * 0.5 + 0.5), strength: rays * Math.sqrt(expRef), color: atmo.sunColor },
      grade: { warm: 1 - Math.min(1, Math.max(0, (atmo.sunElevation - 6) / 30)) * 0.7, night: u.uNight.value, exposure, wb },
      // sunlight scattering through the trees: strongest in the misty morning and low sun
      shafts: params.get('shafts') === '0' || atmo.moon ? null : {
        light: sun, far: farSun, hills: u,
        strength: THREE.MathUtils.smoothstep(atmo.sunElevation, -1, 5) * (0.05 + 0.34 * (1 - THREE.MathUtils.smoothstep(atmo.sunElevation, 10, 34)) + 0.7 * u.uMist.value) * SHAFTS * LOOK.shafts * expRef,
      },
    });

    if (game.photoRequested || photoReq) {
      game.photoRequested = false;
      photoReq = false;
      canvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const strip = $('photos');
        const a = document.createElement('a');
        a.href = url;
        a.download = `rainier-${Date.now()}.png`;
        a.className = 'photo';
        a.innerHTML = `<img src="${url}" alt="Photo"><span>${hud.state && $('loc-name').textContent}</span>`;
        strip.prepend(a);
        while (strip.children.length > 6) strip.lastChild.remove();
        document.body.classList.add('flash');
        setTimeout(() => document.body.classList.remove('flash'), 180);
      });
    }

    // HUD & ambience at 10 Hz
    hudTimer += dt;
    fpsAcc += dt; fpsN++;
    if (hudTimer > 0.1) {
      hudTimer = 0;
      const x = controller.pos.x, z = controller.pos.z;
      let label = '', bd = Infinity, near = null;
      for (const p of PLACES) {
        const d = Math.hypot(p.x - x, p.z - z);
        if (d < bd) { bd = d; near = p; }
      }
      if (near && bd < (near.kind === 'lake' || near.kind === 'meadow' || near.kind === 'village' ? 320 : 160)) {
        hud.discover(near);
        game.onDiscover(near);
      }
      if (bd < 1200) label = near.name;
      else {
        let pk = null, pd = 3500;
        for (const q of features.points) {
          if (!q.n || (q.k !== 'peak' && q.k !== 'waterfall')) continue;
          const d = Math.hypot(q.x - x, q.z - z);
          if (d < pd) { pd = d; pk = q; }
        }
        label = pk ? `Near ${pk.n}` : near ? near.regionLabel : 'Mount Rainier National Park';
      }
      const tr = paths.nearest(x, z, 3, ['trail', 'road']);
      const wf = falls.nearest(x, z);
      const riv = paths.nearest(x, z, 80, ['stream']);
      let waterDist = Infinity, waterSize = 0;
      if (wf && wf.dist < 900) { waterDist = wf.dist; waterSize = Math.min(3, wf.fall.drop / 18); }
      if (riv) {
        const s = riv.line.kind ? 1.2 : 0.35;
        if (riv.dist * (1 / s) < waterDist * (1 / Math.max(waterSize, 0.01))) { waterDist = riv.dist; waterSize = s; }
      }
      hud.update({
        heading: controller.heading, camYaw: controller.yaw, pos: controller.pos,
        elevation: controller.pos.y, placeLabel: label,
        trail: tr && tr.line.name ? tr.line.name : tr ? (tr.line.type === 'road' ? 'Road' : 'Unnamed trail') : '',
        summit,
      });
      audio.update({
        altitude: controller.pos.y, waterDist, waterSize,
        forest: hf.forestAt(x, z), night: atmo.uniforms.uNight.value > 0.6, dt,
      });
      if (map.open) map.draw();
      if (statsEl && params.has('stats')) {
        statsEl.textContent = `${Math.round(fpsN / fpsAcc)} fps · ${post.rt.width}×${post.rt.height} · ${renderer.info.render.calls} calls · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tris · ${vegetation.instanceCount} plants`;
        fpsAcc = 0; fpsN = 0;
      }
    }
  }
  Object.assign(cine, { step: (dt) => frameStep(dt), THREE, setQuality: applyQuality });
  if (cineMode) {
    window.__cine = cine;
    frameStep(1 / 30);
  } else {
    const makeTrailer = async (hookStart) => {
      const { Trailer } = await import('./trailer/trailer.js');
      trailer = new Trailer({
        R: { travel, PLACES, controller, hf, paths, lakes, atmo, game, camp, stars, clouds, structures, camera, vegetation, meadow },
        C: cine,
        assets: ASSETS,
        hookStart,
        muteGame: () => audio.setVolume(0),
        onExit: () => { if (params.has('trailer')) location.search = ''; else location.reload(); },
      });
      window.__trailer = trailer;
      return trailer;
    };
    if (trailerMode) await makeTrailer(true);
    // "Watch the trailer" on the title screen starts it in place (no navigation,
    // so it also works inside an embedded page)
    $('trailer-link').onclick = async (e) => {
      e.preventDefault();
      trailerMode = true;
      (trailer || (await makeTrailer(false))).play();
    };
    requestAnimationFrame(tick);
    if (benchMode) {
      $('intro').classList.add('gone');
      document.body.classList.add('hud-hidden');
      runBench({
        places: PLACES, travel, atmo, controller, hf, renderer, post, timer, governor, secs: +params.get('bench') || 1,
        info: () => `quality ${quality}, ${innerWidth} x ${innerHeight} window`,
        onFrame: (frame, gpu) => { watch = frame ? { frame, gpu } : null; },
      });
    }
  }
  window.__rainier = { shadows, work, timer, flowers, sky, stars, get governor() { return governor; }, interact, LOOK, bridges, get terrain() { return terrain; }, game, camp, stars, scene, camera, controller, atmo, hf, travel, PLACES, renderer, vegetation, lakes, falls, paths, meadow, post, structures, hiker, clouds, ranger, props, summit, phys, vclouds, cloudPuffs: params.get('puffs') === '1' };
}

boot().catch((e) => {
  console.error(e);
  $('load-label').textContent = `Something went wrong: ${e.message}`;
});
