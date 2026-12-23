/*
 * The WebGPU preview (?webgpu): Rainier's terrain, sky, air and light, drawn by the game's own
 * classes on three.js's WebGPU renderer. The rest of the world is still to come over.
 *
 *   ?webgpu            WebGPU
 *   ?webgpu=0          the same scene on WebGL, to compare against (tools/gpu/compare.mjs)
 *   &q= &at= &t= &season=   quality, place id, hour, season
 */
import * as THREE from 'three';
import { Heightfield } from '../world/heightfield.js';
import { Geo } from '../core/geo.js';
import { Atmosphere } from '../world/atmosphere.js';
import { PhysicalAtmosphere } from '../world/physatmo.js';
import { Daylight } from '../world/daylight.js';
import { Terrain, TerrainShadow } from '../world/terrain.js';
import { loadDetailTextures } from '../world/textures.js';
import { Sky } from '../world/sky.js';
import { SkyLight } from '../world/skylight.js';
import { Post } from '../post.js';
import { PLACES } from '../data/places.js';

const ASSETS = new URL('../../assets', import.meta.url).href.replace(/\/$/, '');
const QUALITY = {
  low: { dpr: 1, terrainN: 96, bake: 512, tex: 512, sharp: 2, sky: { skyW: 96, skyH: 54, apN: 16 } },
  medium: { dpr: 1.5, terrainN: 128, bake: 1024, tex: 1024, sharp: 3, sky: { skyW: 160, skyH: 90, apN: 24 } },
  high: { dpr: 2, terrainN: 160, bake: 1024, tex: 1024, sharp: 4, sky: { skyW: 192, skyH: 108, apN: 32 } },
};

async function webgpu(canvas) {
  if (!navigator.gpu || !(await navigator.gpu.requestAdapter())) throw new Error('this browser has no WebGPU. Remove ?webgpu from the address to play the game.');
  const [{ WebGPURenderer }, { adopt }] = await Promise.all([import('three/webgpu'), import('./program.js')]);
  const r = new WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
  r.outputColorSpace = THREE.LinearSRGBColorSpace;   // the grade writes finished sRGB values
  await r.init();
  return adopt(r);
}
function webgl(canvas) {
  const reversed = !!document.createElement('canvas').getContext('webgl2')?.getExtension('EXT_clip_control');
  return new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: reversed, logarithmicDepthBuffer: !reversed });
}

export async function start(params) {
  const $ = (id) => document.getElementById(id);
  const progress = (p, label) => { $('load-bar').style.width = `${p * 100}%`; $('load-label').textContent = label; };
  const onGPU = params.get('webgpu') !== '0', Q = QUALITY[params.get('q')] || QUALITY.medium;

  progress(0.05, onGPU ? 'Starting WebGPU…' : 'Starting WebGL…');
  const canvas = $('scene'), renderer = onGPU ? await webgpu(canvas) : webgl(canvas);
  progress(0.1, 'Reading the map…');
  const { meta } = await (await fetch(`${ASSETS}/features.json`)).json();
  const geo = new Geo(meta), hf = new Heightfield(meta);
  const detailLoad = loadDetailTextures(ASSETS, Q.tex, Q.sharp);
  await hf.load(ASSETS, () => {}, { detail: true });
  const detail = await detailLoad;
  const satellite = await new THREE.TextureLoader().loadAsync(`${ASSETS}/satellite.webp`);
  satellite.colorSpace = THREE.SRGBColorSpace;
  satellite.anisotropy = 8;
  progress(0.8, 'Raising the mountain…');

  renderer.setPixelRatio(Math.min(devicePixelRatio, Q.dpr));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(55, 1, 0.3, 200000);
  const atmo = new Atmosphere(), u = atmo.uniforms;
  const phys = new PhysicalAtmosphere(renderer, atmo, Q.sky);
  phys.apRT.isRenderTarget3D = true;   // how the WebGPU renderer knows to draw into its slices
  u.uWorld.value.set(hf.half, hf.size);
  u.uSkyCover.value = hf.coverTex;
  u.uSkyInfo.value.x = hf.half;
  u.uHeightF.value = hf.heightTex;
  u.uLightColor = { value: new THREE.Color() };
  u.uWoodAir = { value: new THREE.Vector4() };
  u.uAmbient = { value: new THREE.Color() };
  if (params.get('season')) atmo.setSeason(params.get('season'));
  if (params.get('t')) atmo.hours = +params.get('t');

  const sun = new THREE.DirectionalLight(0xffffff, 3), hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  scene.add(sun, sun.target, hemi);
  const light = new Daylight({ atmo, phys, hf, sun, hemi });
  const terrain = new Terrain(hf, atmo, { N: Q.terrainN, detail, satellite });
  const bake = new TerrainShadow(renderer, hf, atmo, Q.bake);
  const sky = new Sky(atmo);
  sky.mesh.renderOrder = 60;
  scene.add(terrain.group, sky.mesh);
  const skylight = new SkyLight(renderer, atmo, sky);
  const post = new Post(renderer, { ao: params.get('q') !== 'low', taa: params.get('taa') !== '0', blur: params.get('mblur') !== '0' });
  post.attach(u);

  const [sx, sz] = geo.toWorld(46.8529, -121.7604);
  const eye = { yaw: 0, pitch: 0, up: 1.7 };
  const place = (id) => {
    const p = PLACES.find((q) => q.id === id) || PLACES.find((q) => q.id === 'paradise');
    const [x, z] = geo.toWorld(p.lat, p.lon);
    camera.position.set(x, 0, z);
    eye.yaw = Math.atan2(sx - x, sz - z); eye.pitch = 0.05; eye.up = 1.7;
  };
  place(params.get('at'));

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    post.setSize(canvas.width, canvas.height, 1);
  };
  resize();
  addEventListener('resize', resize);

  let time = 0;
  const dir = new THREE.Vector3(), sunAt = new THREE.Vector3(), sunUV = new THREE.Vector2();
  function step(dt) {
    time += dt;
    atmo.update(dt);
    u.uShadowStrength.value = atmo.moon ? 0.6 : 1;
    const p = camera.position;
    p.y = hf.heightAt(p.x, p.z) + eye.up;
    dir.set(Math.sin(eye.yaw) * Math.cos(eye.pitch), Math.sin(eye.pitch), Math.cos(eye.yaw) * Math.cos(eye.pitch));
    camera.lookAt(p.x + dir.x, p.y + dir.y, p.z + dir.z);
    camera.updateMatrixWorld();
    phys.update(camera);
    light.update(camera);
    skylight.update(hemi, params.has('hold'));
    sun.position.copy(p).addScaledVector(atmo.lightDir, 400);
    sun.target.position.copy(p);
    u.uFocus.value.copy(p);
    terrain.update(p);
    bake.update();
    sky.update(camera);
    const s = atmo.sunDir, facing = dir.dot(s);
    sunAt.copy(p).addScaledVector(s, 1000).project(camera);
    const rays = facing > 0 && s.y > -0.03 && !atmo.moon ? Math.min(1, facing * 1.3) * (0.35 + 0.65 * (1 - Math.min(1, s.y * 2.5))) : 0;
    post.render(scene, camera, time, {
      sun: { uv: sunUV.set(sunAt.x * 0.5 + 0.5, sunAt.y * 0.5 + 0.5), strength: rays * Math.sqrt(1.85 / light.exposure), color: atmo.sunColor },
      grade: light.grade(),
      sunDir: atmo.lightDir,
    });
  }
  if (!params.has("hold")) step(0);

  // walk and look: WASD or arrows, drag, Shift to hurry, E and Q for height, [ and ] for the hour
  const keys = new Set();
  addEventListener('keydown', (e) => keys.add(e.code));
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId));
  canvas.addEventListener('pointermove', (e) => {
    if (!e.buttons) return;
    eye.yaw += e.movementX * 0.003;
    eye.pitch = THREE.MathUtils.clamp(eye.pitch + e.movementY * 0.003, -1.4, 1.4);
  });
  const held = (...k) => (k.some((c) => keys.has(c)) ? 1 : 0);
  function move(dt) {
    const f = held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown'), r = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft');
    const v = (held('ShiftLeft', 'ShiftRight') ? 60 : 6) * Math.max(1, eye.up / 12) * dt, s = Math.sin(eye.yaw), c = Math.cos(eye.yaw);
    camera.position.x = THREE.MathUtils.clamp(camera.position.x + (s * f - c * r) * v, -hf.half * 0.98, hf.half * 0.98);
    camera.position.z = THREE.MathUtils.clamp(camera.position.z + (c * f + s * r) * v, -hf.half * 0.98, hf.half * 0.98);
    eye.up = THREE.MathUtils.clamp(eye.up * (1 + (held('KeyE') - held('KeyQ')) * dt * 1.5), 1.7, 4000);
    atmo.hours = (atmo.hours + (held('BracketRight') - held('BracketLeft')) * dt * 1.5 + 24) % 24;
  }
  let last = 0;
  const tick = (now) => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
    last = now;
    move(dt);
    step(dt);
  };
  $('intro').remove();
  const note = Object.assign(document.createElement('div'), { textContent: `${onGPU ? 'WebGPU' : 'WebGL'} preview: terrain and sky. WASD to walk, drag to look, Shift to hurry, E / Q for height, [ ] for the hour.` });
  note.style.cssText = 'position:fixed;left:16px;bottom:12px;font:13px/1.4 system-ui,sans-serif;color:#fff;text-shadow:0 1px 3px #000a;pointer-events:none';
  document.body.classList.add('hud-hidden');
  if (!params.has('still')) { document.body.append(note); requestAnimationFrame(tick); }
  window.__stage = { canvas, step, place, eye, camera, atmo, bake, renderer, terrain, sky, post, light, scene, phys, hf };
}
