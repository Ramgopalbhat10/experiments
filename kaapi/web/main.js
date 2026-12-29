import { load, buildCity, makeGame } from './blood.js'; import { createGfx } from './gfx.js'; import { createGpu, findGpu } from './gpu.js'; import { createAudio, renderSounds } from './audio.js';
const $ = (id) => document.getElementById(id), A = 'assets/', canvas = $('c'), Q = new URLSearchParams(location.search), shots = Q.has('shots'); globalThis.__shots = shots;
const ab = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`Could not load ${u}`); return r.arrayBuffer(); }, js = async (u) => (await fetch(u)).json();
const img = async (n) => createImageBitmap(await (await fetch(A + n)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
const show = (id, v) => $(id).classList.toggle('on', v);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('kaapi.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('kaapi.' + k, JSON.stringify(v)); } catch { /* private mode */ } } };
const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
let gfx, game, audio, mode = 'load', yaw = 0, pitch = -.05, last = 0, scale = 1, slow = 0, fast = 0, menuT = 0;
const keys = new Set(), touch = { mx: 0, mz: 0, jump: false, duck: false }, set = store.get('settings', { sens: 1, vol: .8, qual: 'auto', bob: true });

async function boot() {
  const step = (p, t) => { $('lb').style.width = p + '%'; if (t) $('lt').textContent = t; };
  let n = 0; const wasm = await ab('web/kaapi.wasm'); step(6);
  const half = !shots && (set.qual === 'low' || set.qual === 'auto' && (navigator.deviceMemory ?? 8) < 8);
  const pick = Q.get('gpu') || set.gpu || 'auto', adapter = pick === 'webgl' ? null : await findGpu(); if (pick === 'webgpu' && !adapter) console.warn('WebGPU is not available here; using WebGL 2'); // one canvas can only ever speak to one of them
  gfx = await (adapter ? createGpu : createGfx)(canvas, A, () => step(6 + ++n), half, adapter, +Q.get('shadow') || (set.qual === 'high' ? 4096 : 2048)); step(80, 'Laying out the ring road'); await new Promise((r) => setTimeout(r, 30));
  let city = await load(wasm); const np = city.alloc(512 * 512 * 4); city.x.kaapi_noise(np, 512 * 512 * 4, 512); gfx.setNoise(city.u8(np, 512 * 512 * 4), 512);
  const fj = await js(A + 'folk.json'), fb = await ab(A + 'folk.bin'); const w = buildCity(city, await js(A + 'props.json'), await ab(A + 'props.bin'), fj, fb); gfx.setWorld(w); const lev = w.level; step(90, 'Lighting the evening');
  const lm = await js(A + 'lm.json'); if (lm.w === w.lw && lm.h === w.lh && lm.nv === w.nv) gfx.setLightmap(await img('lm.webp'), await img('lmv.webp'), await img('lmp.webp'), await img('lmpv.webp'), lm.max); else console.warn('lightmap does not match this build of the city; run tools/bake.mjs');
  city = null; const play = await load(wasm); game = makeGame(play, lev); game.setHand(await ab(A + 'hand.bin')); game.setFolk(fj, fb, gfx); let snd = {}; if (!shots) { step(94, 'Tuning up'); const au = await load(wasm), r = renderSounds(au); for (const j of r.jobs) { j(); await new Promise((r) => setTimeout(r)); } snd = r.out; } audio = createAudio(snd); step(100);
  globalThis.G = { gfx, game, frame, setMode, get mode() { return mode; }, look: (y, p) => { yaw = y; pitch = p; } };
  apply(); show('load', false); setMode('menu'); if (!shots) requestAnimationFrame(loop);
}

function apply() { store.set('settings', set); $('sens').value = set.sens; $('vol').value = set.vol; $('qual').value = set.qual; $('gpu').value = set.gpu === 'webgl' ? 'webgl' : 'auto'; $('bobc').checked = set.bob; audio?.volume(set.vol); if (set.qual !== 'auto') scale = set.qual === 'high' ? 1 : .6; gfx.q.msaa = set.qual === 'low' ? 2 : 4; }
function setMode(m) {
  const was = mode; mode = m; show('menu', m === 'menu'); show('hud', m === 'run' || m === 'watch'); show('pause', m === 'pause'); show('end', m === 'end'); show('touch', m === 'run' && matchMedia('(pointer:coarse)').matches);
  if (m === 'menu') { game.reset(); game.title(menuT = 0); const b = store.get('best', 0); $('best').textContent = b ? `Best ${fmt(b)}` : ''; if (document.pointerLockElement) document.exitPointerLock(); }
  if ((m === 'run' || m === 'watch') && was !== 'pause') { game.reset(); yaw = 0; pitch = -.05; lastHint = -1; }
  $('dot').style.display = m === 'run' ? '' : 'none'; audio?.scene(m); if (m === 'menu') $('run').focus({ preventScroll: true });
}
const lock = () => { if (!matchMedia('(pointer:coarse)').matches) { const p = canvas.requestPointerLock?.(); p?.catch?.(() => {}); } };

const HINTS = [[3, -19, 'Run at the edge and press <b>Space</b> to jump across'], [-29, -35.5, '<b>Shift</b> to slide under the tank'], [-39.6, -43.4, 'Run at a ledge to climb it'], [-47, -53.2, 'A long drop. Tap <b>Shift</b> just before you land to roll out of it'], [-61, -70, 'Down two storeys. Keep your speed'], [-88, -91, 'Run at a low wall to go over it'], [-96, -101.6, 'Too high to jump. Jump at it and pull yourself up'], [-114, -126.4, 'Up the water tank, then jump for the cable'], [-128, -150, '<b>Space</b> lets go of the cable'], [-167, -175, 'The new metro line. Follow it north'], [-228, -237.6, 'Mind the gap'], [-274, -284.6, 'Down the scaffold, on to the bus, on to the car'], [-309, -317, 'Over the divider'], [-321, -338, 'Straight up through the jam. Not everybody is looking'], [-420, -436, 'In at the gate, up the container and the scaffold'], [-450, -461, 'Appa is up on the platform']]; let lastHint = -1;
function hud(p) {
  $('time').textContent = fmt(p[8]); { const h = Math.round(p[37]); if (h !== shown) { shown = h; $('deg').textContent = h + '\u00b0'; $('deg').style.color = `color-mix(in oklab, #ffb765 ${Math.max(0, Math.min(100, (h - 50) * 3))}%, #dfe9f2)`; } const s = Math.max(0, Math.min(1, (p[37] - 48) / 34)); $('steam').style.opacity = s; if (!calm) $('steam').style.transform = `translateY(${-1.5 + 1.5 * Math.sin(p[11] * 2.1)}px) skewX(${5 * Math.sin(p[11] * 1.3)}deg)`; } const k = Math.min(1, Math.max(0, (4.2 - p[2]) / 470.8)); $('line').firstElementChild.style.width = $('line').lastElementChild.style.left = k * 100 + '%';
  const i = mode === 'run' ? HINTS.findIndex(([a, b]) => p[2] < a && p[2] > b) : -1; if (i !== lastHint) { if (i >= 0) $('hint').innerHTML = matchMedia('(pointer:coarse)').matches ? HINTS[i][2].replace('Space', 'Jump').replace('Shift', 'Slide') : HINTS[i][2]; $('hint').style.opacity = i >= 0 ? 1 : 0; lastHint = i; }
}
let shown = -1; const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; let padJump = false, padDuck = false;
function pad(dt) { const g = navigator.getGamepads?.().find?.((x) => x); if (!g) return null; const d = (v) => Math.abs(v) < .16 ? 0 : (v - Math.sign(v) * .16) / .84; const lx = d(g.axes[2] || 0), ly = d(g.axes[3] || 0); if (mode === 'run') { yaw += lx * Math.abs(lx) * dt * 3.4 * set.sens; pitch -= ly * Math.abs(ly) * dt * 2.2 * set.sens; } padJump = g.buttons[0]?.pressed || g.buttons[5]?.pressed; padDuck = g.buttons[1]?.pressed || g.buttons[7]?.pressed; return [d(g.axes[0]), -d(g.axes[1])]; }

let watched = false; // the end card came from a watched run, so the bot keeps the camera
/** Advance and draw one frame of `dt` seconds. */
function frame(dt, W, H) {
  const k = (c) => (keys.has(c) ? 1 : 0), gp = pad(dt); let cam;
  if (mode === 'run' || mode === 'watch' || mode === 'end') {
    const i = { mx: k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft') + touch.mx + (gp ? gp[0] : 0), mz: k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown') + touch.mz + (gp ? gp[1] : 0), yaw, pitch, jump: keys.has('Space') || touch.jump || padJump, duck: keys.has('ShiftLeft') || keys.has('KeyC') || keys.has('ControlLeft') || touch.duck || padDuck, auto: mode === 'watch' || (mode === 'end' && watched), clock: mode !== 'end', level: !set.bob };
    if (mode === 'end') i.mx = i.mz = i.jump = i.duck = 0; pitch = Math.max(-1.45, Math.min(1.45, pitch));
    game.tick(i, dt); const p = game.peek(); if (mode !== 'end') hud(p); audio?.update(p, dt);
    if (p[6] === 7 && p[26] > 3.0 && mode !== 'end') finish(p);
  } else if (mode === 'menu') { menuT += dt; game.tick({ yaw: 0, pitch: 0 }, dt); game.title(menuT); audio?.weather(game.peek(), dt); }
  cam = game.draw(gfx, mode === 'pause' ? 0 : dt);
  { const p = game.peek(); cam.rain = p[38]; cam.open = p[39]; cam.flash = calm ? 0 : p[40]; } if (!set.bob) cam.blur = 0;
  gfx.q.scale = shots ? (gfx.q.shotScale || 1) : scale; gfx.render(cam, W, H);
}
function finish(p) {
  const w = watched = mode === 'watch'; setMode('end'); if (document.pointerLockElement) document.exitPointerLock(); const best = store.get('best', 0), rec = !w && (!best || p[8] < best); if (rec) store.set('best', p[8]);
const h = Math.round(p[37]); $('eh').textContent = h >= 68 ? 'Still hot.' : h >= 55 ? 'Warm enough.' : 'Gone cold. He drinks it anyway.'; $('stats').innerHTML = `<dt>Coffee</dt><dd>${h}\u00b0</dd><dt>Time</dt><dd>${fmt(p[8])}${rec ? ', your best' : ''}</dd>${best && !rec && !w ? `<dt>Best</dt><dd>${fmt(best)}</dd>` : ''}<dt>Falls</dt><dd>${p[9]}</dd><dt>Clean landings</dt><dd>${p[21] - p[13]} of ${p[21]}</dd>`; $('e1').focus();
}
function loop(t) {
  requestAnimationFrame(loop); const dt = Math.min(.05, (t - last) / 1000 || .016); last = t; const r = Math.min(devicePixelRatio || 1, 1.5), w = Math.round(innerWidth * r), h = Math.round(innerHeight * r); if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  if (document.hidden) return; frame(dt);
  // hold the frame rate by trading resolution, slowly enough not to be noticed
  if (set.qual === 'auto') { if (dt > .0195) { slow++; fast = 0; } else if (dt < .0172) { fast++; slow = Math.max(0, slow - 1); } if (slow > 24 && scale > .5) { scale = Math.max(.5, scale - .1); slow = 0; } if (fast > 420 && scale < 1) { scale = Math.min(1, scale + .05); fast = 0; } }
}

let fromMenu = false; const pause = () => { fromMenu = false; $('ph').textContent = 'Paused'; $('resume').textContent = 'Keep running'; $('again').style.display = ''; keys.clear(); setMode('pause'); };
addEventListener('keydown', (e) => { if (e.target.closest?.('input,select')) return; if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code) && mode === 'run') e.preventDefault(); keys.add(e.code); if (e.code === 'Escape' && !e.repeat) { if (mode === 'watch') setMode('menu'); else if (mode === 'run') { if (document.pointerLockElement) document.exitPointerLock(); else pause(); } } if (e.code === 'KeyR' && mode === 'run') game.respawn(); });
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
// browsers can report one huge jump as the pointer is captured, and stray spikes later: neither is a look
let lockT = 0; addEventListener('mousemove', (e) => { if (document.pointerLockElement === canvas && mode === 'run') { if (performance.now() - lockT < 120 || Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return; yaw += e.movementX * .0021 * set.sens; pitch -= e.movementY * .0021 * set.sens; } });
document.addEventListener('pointerlockchange', () => { lockT = performance.now(); if (!document.pointerLockElement && mode === 'run') pause(); });
$('run').onclick = $('e1').onclick = () => { audio.start(); setMode('run'); lock(); }; $('watch').onclick = () => { audio.start(); setMode('watch'); }; $('e2').onclick = $('quit').onclick = () => setMode('menu');
$('opts').onclick = () => { fromMenu = true; setMode('pause'); $('ph').textContent = 'Settings'; $('resume').textContent = 'Run'; $('again').style.display = 'none'; }; $('resume').onclick = () => { audio.start(); if (fromMenu) mode = 'menu'; fromMenu = false; setMode('run'); lock(); }; $('again').onclick = () => { audio.start(); mode = 'menu'; setMode('run'); lock(); };
$('sens').oninput = (e) => { set.sens = +e.target.value; apply(); }; $('vol').oninput = (e) => { set.vol = +e.target.value; apply(); }; $('qual').onchange = (e) => { set.qual = e.target.value; apply(); }; $('gpu').onchange = (e) => { set.gpu = e.target.value; apply(); location.reload(); }; $('bobc').onchange = (e) => { set.bob = e.target.checked; apply(); };
// browsers refuse to recapture the mouse for a second after Escape; a click asks again
canvas.addEventListener('click', () => { if (mode === 'run' && !document.pointerLockElement) lock(); });
// touch: left half steers the feet, right half the eyes
const fingers = new Map(); canvas.addEventListener('touchstart', (e) => { for (const t of e.changedTouches) fingers.set(t.identifier, { x: t.clientX, y: t.clientY, l: t.clientX < innerWidth * .45 }); e.preventDefault(); }, { passive: false });
canvas.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) { const f = fingers.get(t.identifier); if (!f) continue; if (f.l) { touch.mx = Math.max(-1, Math.min(1, (t.clientX - f.x) / 50)); touch.mz = Math.max(-1, Math.min(1, (f.y - t.clientY) / 50)); } else { yaw += (t.clientX - f.x) * .005 * set.sens; pitch -= (t.clientY - f.y) * .004 * set.sens; f.x = t.clientX; f.y = t.clientY; } } e.preventDefault(); }, { passive: false });
for (const n of ['touchend', 'touchcancel']) canvas.addEventListener(n, (e) => { for (const t of e.changedTouches) { if (fingers.get(t.identifier)?.l) touch.mx = touch.mz = 0; fingers.delete(t.identifier); } });
for (const [id, k] of [['tj', 'jump'], ['td', 'duck']]) { $(id).addEventListener('pointerdown', () => { touch[k] = true; }); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) $(id).addEventListener(n, () => { touch[k] = false; }); }
$('tp').onclick = () => pause();
globalThis.booted = boot().catch((e) => { $('lt').textContent = `The game could not start. ${e.message}`; console.error(e); if (shots) throw e; });
