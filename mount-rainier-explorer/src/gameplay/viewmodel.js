import * as THREE from 'three';
import { surface, glass, plain, box, turned, knob, plate, mesh, GearSky } from './gear.js';
import { smin, smax, limbSdf, slab, sculpt } from '../core/sculpt.js';
import { fbm, smoothstep } from '../core/noise.js';

/*
 * First-person hands and held gear, drawn in their own little scene on top
 * of the world. The hands and sleeves are sculpted (core/sculpt.js); the gear is
 * modelled part by part in physically based surfaces (gear.js).
 */

const _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return { tex: t, canvas: c, ctx: g };
}

const SKIN = surface({ color: '#d9c4b6', vertexColors: true, rough: 0.56, bump: 'skin', grain: 0.00016, scale: 900, smudge: 0.16, mottle: 0.07, sheen: 0.06 }), CLOTH = surface({ color: '#fff', vertexColors: true, rough: 0.92, bump: 'weave', grain: 0.00022, scale: 1500, mottle: 0.1, sheen: 0.3 });
// moulded plastics, rubber, metals
const BLACK = surface({ color: '#17181a', rough: 0.5, grain: 0.00012, scale: 1900, wear: 0.55, wearColor: '#5c5d5f' });
const RUBBER = surface({ color: '#141515', rough: 0.82, grain: 0.0002, scale: 1500, wear: 0.4, wearColor: '#3b3c3c', smudge: 0.12 });
const STEEL = surface({ color: '#b9bcc0', rough: 0.3, metal: 1, bump: 'brushed', grain: 0.00005, scale: 1500 });

/** A gripping hand in a jacket sleeve; side = 1 right, -1 left. */
function hand(side) {
  const g = new THREE.Group();
  const knuckles = [], tips = [], seg = [];
  for (let i = 0; i < 4; i++) {
    const x = -0.029 + i * 0.0192, len = [0.9, 1.06, 1, 0.82][side > 0 ? i : i], y = 0.043 - Math.abs(i - 1.4) * 0.004;
    const A = [x, y, 0.004], B = [x * 0.97, y + 0.017, -0.031 * len], C = [x * 0.93, y + 0.017 + 0.024 * len, -0.034 * len], D = [x * 0.9, y + 0.017 + 0.041 * len, -0.022 * len];
    seg.push([A, B, 0.0102, 0.0092], [B, C, 0.0092, 0.0083], [C, D, 0.0083, 0.0068]);
    knuckles.push(A, B, C); tips.push(D);
  }
  const T0 = [0.03, -0.022, 0.006], T1 = [0.047, 0.004, 0.012], T2 = [0.034, 0.03, 0.022], T3 = [0.017, 0.043, 0.024];
  const flesh = (x0, y, z) => {
    const x = x0 * side;
    let d = slab(x, y, z, [0, 0.002, 0], [0.041, 0.05, 0.0165], 0.015);
    d = smin(d, limbSdf(x, y, z, [0.022, -0.03, 0.004], [0.036, -0.004, 0.009], 0.018, 0.014), 0.014);   // heel of the thumb
    d = smin(d, limbSdf(x, y, z, [0, -0.045, -0.001], [0, -0.16, -0.002], 0.0255, 0.029, 0.78), 0.028);
    let f = 1;
    for (const [A, B, ra, rb] of seg) f = Math.min(f, limbSdf(x, y, z, A, B, ra, rb));
    d = smin(d, f, 0.0075);
    for (const [A, B, ra, rb] of [[T0, T1, 0.0145, 0.0118], [T1, T2, 0.0118, 0.0102], [T2, T3, 0.0102, 0.0078]]) d = smin(d, limbSdf(x, y, z, A, B, ra, rb), 0.006);
    // knuckle pads and the tendons running back from them
    for (const K of knuckles) d -= 0.0011 * Math.exp(-(((x - K[0]) ** 2 + (y - K[1]) ** 2 + (z - K[2]) ** 2) / 0.00006));
    return d + (fbm(x0 * 90, y * 70 + z * 80, 2) - 0.4) * 0.0012;
  };
  const near = (x, y, z, L, r) => { let m = 9; for (const K of L) m = Math.min(m, Math.hypot(x - K[0], y - K[1], z - K[2])); return Math.exp(-((m / r) ** 2)); };
  const tint = (geo, f) => { const P = geo.attributes.position, c = new Float32Array(P.count * 3), k = new THREE.Color(); for (let i = 0; i < P.count; i++) { f(k, P.getX(i), P.getY(i), P.getZ(i)); k.toArray(c, i * 3); } geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); return geo; };
  const skin = new THREE.Color('#bd8766'), flush = new THREE.Color('#a9604a'), pale = new THREE.Color('#d3a184');
  g.add(mesh(tint(sculpt(flesh, [-0.075, -0.17, -0.06], [0.075, 0.13, 0.05], 0.0042), (k, x0, y, z) => {
    const x = x0 * side;
    k.copy(skin).lerp(flush, 0.5 * near(x, y, z, knuckles, 0.009) + 0.3 * near(x, y, z, [...tips, T3], 0.012)).lerp(pale, 0.35 * near(x, y, z, tips, 0.005)).multiplyScalar(0.86 + 0.3 * fbm(x0 * 60 + 3, y * 60 + z * 40, 3));
  }), SKIN));
  // softshell sleeve, creased where it bunches at the wrist
  const cloth = (x, y, z) => {
    let d = limbSdf(x, y, z, [0, -0.105, 0], [0, -0.42, -0.004], 0.04, 0.053, 0.9);
    d += 0.0035 * Math.sin(y * 150 + 6 * fbm(x * 30, z * 30 + y * 9, 2)) * smoothstep(-0.3, -0.12, y) + (fbm(x * 26, y * 18 + z * 22, 3) - 0.45) * 0.009;
    d -= 0.0025 * smoothstep(-0.118, -0.112, y);
    return smax(smax(d, y + 0.092, 0.003), -limbSdf(x, y, z, [0, -0.06, 0], [0, -0.13, 0], 0.036, 0.034, 0.9), 0.003);
  };
  const shell = new THREE.Color('#3f4a51'), worn = new THREE.Color('#5d6a72');
  g.add(mesh(tint(sculpt(cloth, [-0.07, -0.44, -0.065], [0.07, -0.08, 0.065], 0.0062), (k, x, y, z) => k.copy(shell).lerp(worn, 0.5 * fbm(x * 40, y * 30 + z * 34, 3)).multiplyScalar(0.8 + 0.35 * fbm(x * 160, y * 160 + z * 120, 2) - (y > -0.112 ? 0.12 : 0))), CLOTH));
  return g;
}

export class ViewModel {
  constructor({ getMapCanvas, renderer = null }) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(52, 1, 0.01, 20);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.2);
    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.position.set(0.4, 1, 0.3);
    // the gear shades itself: thumb on radio, grille slots, eyecups
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -0.32, right: 0.32, top: 0.32, bottom: -0.32, near: 0.05, far: 2 });
    this.sun.shadow.bias = (renderer?.capabilities?.reversedDepthBuffer ?? renderer?.reversedDepthBuffer) ? 0.0004 : -0.0004; this.sun.shadow.normalBias = 0.0012; this.sun.shadow.radius = 3;
    this.sun.target.position.set(0, -0.12, -0.33);
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.sky = new GearSky(renderer);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.getMapCanvas = getMapCanvas;
    this.items = {};
    this.current = 'hands';
    this.target = 'hands';
    this.raise = 1;          // 0 lowered, 1 raised
    this.phase = 0;
    this.sway = new THREE.Vector2();
    this._build();
    this._show('hands');
  }

  _build() {
    const I = this.items;
    const R = hand(1), L = hand(-1);
    this.R = R; this.L = L;

    // --- radio: a well-used orange handheld
    {
      const g = new THREE.Group();
      const orange = surface({ color: '#d9570f', rough: 0.46, grain: 0.00011, scale: 1700, wear: 0.9, wearColor: '#efb78c', coat: 0.15, coatRough: 0.3 });
      g.add(mesh(box(0.062, 0.13, 0.036, 0.0085, 6), orange));
      // rubber bumpers top and bottom, a parting line between the shells
      g.add(mesh(box(0.0635, 0.011, 0.0375, 0.0045), RUBBER, 0, -0.0585, 0));
      // front panel with the grille cut right through it
      const holes = [];
      for (let i = 0; i < 7; i++) { const y = -0.034 + i * 0.0062, w = 0.034 - Math.abs(i - 3) * 0.0026; holes.push([-w / 4 - 0.0008, y, w / 2 - 0.0016, 0.0027, 0.00125], [w / 4 + 0.0008, y, w / 2 - 0.0016, 0.0027, 0.00125]); }
      g.add(mesh(plate(0.051, 0.103, 0.0042, 0.005, [...holes, [0, 0.0335, 0.0405, 0.0185, 0.0018]]), BLACK, 0, -0.004, 0.0185));
      g.add(mesh(new THREE.PlaneGeometry(0.044, 0.05), surface({ color: '#0b0b0c', rough: 0.95, bump: 'weave', grain: 0.0003, scale: 1300 }), 0, -0.02, 0.0182));
      this.radioScreen = canvasTex(256, 96, () => {});
      const lcd = new THREE.MeshStandardMaterial({ map: this.radioScreen.tex, emissiveMap: this.radioScreen.tex, emissive: 0xffffff, emissiveIntensity: 0.12, roughness: 0.6 });
      this.lcd = lcd;
      g.add(mesh(new THREE.PlaneGeometry(0.041, 0.019), lcd, 0, 0.0295, 0.0184), mesh(new THREE.PlaneGeometry(0.0405, 0.0185), glass({ roughness: 0.08 }), 0, 0.0295, 0.0199));
      // three rubber keys under the screen
      const key = surface({ color: '#2c2e31', rough: 0.7, grain: 0.00008, scale: 1700, wear: 0.6, wearColor: '#76787c' });
      for (const x of [-0.0135, 0, 0.0135]) g.add(mesh(box(0.0098, 0.0048, 0.003, 0.0014), key, x, 0.0142, 0.0208));
      // antenna: threaded collar, ribbed boot, tapering whip
      const rib = [[0, 0], [0.0068, 0], [0.0068, 0.005]];
      for (let i = 0; i < 5; i++) rib.push([0.0058, 0.0055 + i * 0.0034], [0.0063, 0.0072 + i * 0.0034]);
      g.add(mesh(turned([...rib, [0.0052, 0.026], [0.0036, 0.118], [0.0044, 0.119], [0.0044, 0.126], [0, 0.127]], { seg: 28, bevel: 0.0006 }), RUBBER, -0.018, 0.064, 0));
      g.add(mesh(knob(0.0078, 0.013, 18, 0.0008), BLACK, 0.0165, 0.0725, 0), mesh(knob(0.0058, 0.009, 14, 0.0007), BLACK, 0.0005, 0.0705, 0));
      g.add(mesh(box(0.0011, 0.0006, 0.005, 0.0003, 2), surface({ color: '#e8e4d8' }), 0.0165, 0.0793, 0.0042));
      const led = new THREE.MeshStandardMaterial({ color: 0x401008, emissive: 0xff3010, emissiveIntensity: 0.5, roughness: 0.2 });
      g.add(mesh(new THREE.SphereGeometry(0.0016, 14, 10), led, 0.0205, 0.0425, 0.0205));
      g.add(mesh(box(0.0065, 0.036, 0.019, 0.0024), RUBBER, -0.0325, 0.012, 0), mesh(box(0.0065, 0.012, 0.015, 0.0024), RUBBER, -0.0325, -0.02, 0));
      // painted lettering, half rubbed off
      const ink = canvasTex(256, 64, (c) => { c.fillStyle = '#e9e4d6'; c.font = '600 25px Oswald, sans-serif'; c.textAlign = 'center'; c.fillText('BACKCOUNTRY  VHF', 128, 40); c.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 260; i++) { c.globalAlpha = Math.random() * 0.7; c.fillRect(Math.random() * 256, Math.random() * 64, 1 + Math.random() * 5, 1); } });
      g.add(mesh(new THREE.PlaneGeometry(0.032, 0.008), new THREE.MeshStandardMaterial({ map: ink.tex, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }), 0, -0.0455, 0.02075));
      for (const [x, y] of [[-0.0222, 0.0435], [0.0222, -0.0515], [-0.0222, -0.0515]]) g.add(mesh(turned([[0, 0], [0.0017, 0], [0.0017, 0.0007], [0, 0.0009]], { seg: 16, bevel: 0.0003 }), STEEL, x, y, 0.0205, Math.PI / 2));
      g.position.set(0.0, 0.075, 0.025);
      g.rotation.set(0.2, -0.25, 0.08);
      I.radio = { right: g, pose: { r: [0.13, -0.155, -0.34], rr: [0.3, -0.3, 0.05] } };
    }
    // --- compass (brass, with a live needle)
    {
      const g = new THREE.Group();
      const brass = surface({ color: '#b07d33', rough: 0.3, metal: 1, bump: 'brushed', grain: 0.00004, scale: 1300, wear: 0.8, wearColor: '#f0cf8a', wearMetal: 1, smudge: 0.3, mottle: 0.3 });
      // a turned cup with a stepped, fluted bezel; the card sits down inside it under a domed crystal
      g.add(mesh(turned([[0, -0.0095], [0.046, -0.0095], [0.0485, -0.007], [0.0485, 0.001], [0.0505, 0.002], [0.0505, 0.0092], [0.0485, 0.0112], [0.0452, 0.0112], [0.0436, 0.0092], [0.0436, 0.0052], [0, 0.0052]], { seg: 96, bevel: 0.0008 }), brass));
      for (let i = 0; i < 60; i++) { const a = i / 60 * Math.PI * 2; g.add(mesh(plain(new THREE.CapsuleGeometry(0.0008, 0.0046, 3, 6)), brass, Math.sin(a) * 0.0506, 0.0056, Math.cos(a) * 0.0506)); }
      const dome = new THREE.SphereGeometry(0.09, 48, 12, 0, Math.PI * 2, 0, 0.5);
      g.add(mesh(dome, glass({ roughness: 0.14, envMapIntensity: 0.55 }), 0, 0.0095 - 0.09 * Math.cos(0.5) , 0));
      const faceTex = canvasTex(1024, 1024, (c) => {
        c.scale(4, 4);
        const aged = c.createRadialGradient(128, 128, 30, 128, 128, 126); aged.addColorStop(0, '#efe6cf'); aged.addColorStop(0.75, '#e6d9b8'); aged.addColorStop(1, '#bfa878');
        c.fillStyle = aged; c.beginPath(); c.arc(128, 128, 126, 0, Math.PI * 2); c.fill();
        for (let i = 0; i < 90; i++) { c.fillStyle = `rgba(120,80,30,${Math.random() * 0.1})`; c.beginPath(); c.arc(Math.random() * 256, Math.random() * 256, Math.random() * 3, 0, 7); c.fill(); }
        // the rose
        for (let i = 0; i < 16; i++) { const a = (i < 8 ? i * 45 + 22.5 : (i - 8) * 45) * Math.PI / 180, L = i < 8 ? 26 : i % 2 ? 40 : 52; for (const sd of [-1, 1]) { c.fillStyle = sd > 0 ? '#5a4128' : '#cdb98e'; c.beginPath(); c.moveTo(128, 128); c.lineTo(128 + Math.sin(a + sd * 0.35) * 9, 128 - Math.cos(a + sd * 0.35) * 9); c.lineTo(128 + Math.sin(a) * L, 128 - Math.cos(a) * L); c.fill(); } }
        c.strokeStyle = '#3a2a1e'; c.fillStyle = '#3a2a1e';
        for (let i = 0; i < 360; i += 2) {
          const a = i / 360 * Math.PI * 2, r0 = i % 30 === 0 ? 98 : i % 10 === 0 ? 106 : 112;
          c.lineWidth = i % 30 === 0 ? 2.2 : i % 10 === 0 ? 1.2 : 0.5;
          c.beginPath(); c.moveTo(128 + Math.sin(a) * r0, 128 - Math.cos(a) * r0); c.lineTo(128 + Math.sin(a) * 118, 128 - Math.cos(a) * 118); c.stroke();
        }
        c.font = '600 27px Oswald, Georgia, serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
        [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([t, d]) => {
          const a = d * Math.PI / 180;
          c.fillStyle = t === 'N' ? '#c3361c' : '#3a2a1e';
          c.fillText(t, 128 + Math.sin(a) * 76, 128 - Math.cos(a) * 76);
        });
      });
      this.compassFace = new THREE.Group();
      const face = mesh(new THREE.CircleGeometry(0.043, 32), new THREE.MeshStandardMaterial({ map: faceTex.tex, roughness: 0.85 }), 0, 0.0055, 0);
      face.rotation.x = -Math.PI / 2;
      this.compassFace.add(face);
      g.add(this.compassFace);
      const needle = new THREE.Group();
      // a blued-steel lozenge, north half enamelled, on a brass cap
      const half = (sd) => { const h = new THREE.Shape(); h.moveTo(-0.0036, 0); h.lineTo(0, 0.036 * sd); h.lineTo(0.0036, 0); h.closePath(); return plain(new THREE.ExtrudeGeometry(h, { depth: 0.0003, bevelEnabled: true, bevelSize: 0.0003, bevelThickness: 0.0003, bevelSegments: 1 })); };
      needle.add(mesh(half(1), surface({ color: '#b3200f', rough: 0.25, coat: 1, coatRough: 0.08 }), 0, 0, 0, -Math.PI / 2), mesh(half(-1), surface({ color: '#aeb6c2', rough: 0.22, metal: 1 }), 0, 0, 0, -Math.PI / 2));
      needle.add(mesh(turned([[0, -0.003], [0.0034, -0.003], [0.0034, 0.0004], [0.002, 0.0018], [0, 0.0022]], { seg: 24, bevel: 0.0004 }), brass));
      needle.position.y = 0.0085;
      this.needle = needle;
      g.add(needle);
      g.add(mesh(turned([[0, -0.004], [0.0045, -0.004], [0.0045, 0.004], [0, 0.004]], { seg: 24 }), brass, 0, 0, -0.053, Math.PI / 2), mesh(plain(new THREE.TorusGeometry(0.0095, 0.0016, 12, 36)), brass, 0, 0, -0.065, 0.5));
      g.position.set(0, 0.07, 0.03);
      g.rotation.set(1.15, 0, 0);
      I.compass = { left: g, pose: { l: [-0.09, -0.175, -0.33], lr: [0.25, 0.3, -0.2] } };
    }
    // --- paper map held in both hands
    {
      this.mapTex = canvasTex(1024, 768, (c) => { c.fillStyle = '#efe3c8'; c.fillRect(0, 0, 1024, 768); });
      this.mapTex.ctx.scale(2, 2);
      const paper = surface({ color: '#fff', map: this.mapTex.tex, side: THREE.DoubleSide, rough: 0.88, grain: 0.0001, scale: 900, mottle: 0.05 });
      const g = new THREE.Group();
      // one sheet with three folds down and one across, bellying a little between the hands
      const geo = new THREE.PlaneGeometry(0.4, 0.26, 64, 32), P = geo.attributes.position;
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i), y = P.getY(i), u = Math.abs(((x / 0.1 + 8) % 2) - 1), v = Math.abs(y) / 0.13;
        P.setZ(i, -0.012 * u + 0.006 * (v - 0.5) - 0.055 * (x / 0.2) ** 2 * -0.35 + 0.004 * Math.sin(x * 38 + y * 21) * v);
      }
      geo.computeVertexNormals();
      g.add(mesh(geo, paper));
      g.position.set(0, -0.075, -0.4);
      g.rotation.x = -0.8;
      I.map = { free: g, pose: { l: [-0.19, -0.2, -0.36], r: [0.19, -0.2, -0.36], lr: [-0.9, 0, -0.5], rr: [-0.9, 0, 0.5] } };
    }
    // --- disposable camera, seen from the back: printed card sleeve on a black shell
    {
      const g = new THREE.Group();
      g.add(mesh(box(0.13, 0.066, 0.041, 0.009, 6), BLACK));
      const print = canvasTex(1024, 512, (c) => {
        c.fillStyle = '#e8ae1c'; c.fillRect(0, 0, 1024, 512); c.fillStyle = '#1d5b4a'; c.fillRect(0, 330, 1024, 182); c.fillStyle = '#c8431f'; c.fillRect(0, 312, 1024, 18);
        c.fillStyle = '#f5efdf'; c.beginPath(); c.moveTo(600, 330); c.lineTo(730, 236); c.lineTo(765, 252); c.lineTo(815, 206); c.lineTo(850, 226); c.lineTo(985, 330); c.fill();
        c.fillStyle = '#20231f'; c.font = '700 82px Oswald, sans-serif'; c.fillText('TRAILSIDE', 340, 128); c.font = '500 34px Oswald, sans-serif'; c.fillText('27 EXPOSURES · ISO 400', 342, 176);
        c.fillStyle = '#efe6cd'; c.font = '400 25px Oswald, sans-serif'; ['1  Wind the wheel until it stops.', '2  Frame through the window, hold still.', '3  Press. Pack out what you pack in.'].forEach((t, i) => c.fillText(t, 62, 384 + i * 40));
        // scuffs, and card showing at the corners
        for (let i = 0; i < 500; i++) { c.fillStyle = `rgba(240,232,214,${Math.random() * 0.35})`; const e = Math.random() < 0.6, x = Math.random() * 1024, y = e ? (Math.random() < 0.5 ? Math.random() * 10 : 512 - Math.random() * 10) : Math.random() * 512; c.fillRect(x, y, 2 + Math.random() * 22, 1 + Math.random() * 1.6); }
      });
      // the sleeve leaves the finder window and the wheel's corner open
      const card = surface({ color: '#fff', map: print.tex, rough: 0.42, coat: 0.35, coatRough: 0.28, grain: 0.00004, scale: 1200, mottle: 0.04 });
      const sleeve = plate(0.122, 0.055, 0.0016, 0.003, [[-0.034, 0.0165, 0.0155, 0.0115, 0.0015], [0.0475, 0.0215, 0.019, 0.0095, 0.002]], 0.0004), uv = sleeve.attributes.uv, SP = sleeve.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, SP.getX(i) / 0.122 + 0.5, SP.getY(i) / 0.055 + 0.5);
      g.add(mesh(sleeve, card, 0, -0.0025, 0.0212));
      const top = mesh(plate(0.122, 0.034, 0.0012, 0.003, [[-0.042, 0, 0.018, 0.018, 0.0088], [0.026, 0.002, 0.012, 0.008, 0.002]], 0.0003), surface({ color: '#e8ae1c', rough: 0.42, coat: 0.35, coatRough: 0.28, wear: 0.9, wearColor: '#efe6d2' }), 0, 0.0334, 0, -Math.PI / 2);
      g.add(top);
      // finder: a bevelled frame round a dark well with glass over it
      g.add(mesh(plate(0.0195, 0.0155, 0.0032, 0.0022, [[0, 0, 0.0125, 0.0085, 0.001]]), BLACK, -0.034, 0.014, 0.0222), mesh(new THREE.PlaneGeometry(0.013, 0.009), new THREE.MeshPhysicalMaterial({ color: 0x0a1218, roughness: 0.05, clearcoat: 1 }), -0.034, 0.014, 0.0212));
      // film wheel standing half out of its slot, frame counter, shutter
      g.add(mesh(knob(0.0095, 0.0052, 30, 0.0009), surface({ color: '#33363a', rough: 0.55, grain: 0.0001, wear: 0.8, wearColor: '#83878c' }), 0.0475, 0.019, 0.0162));
      g.add(mesh(turned([[0, 0], [0.0074, 0], [0.0074, 0.0024], [0.0058, 0.0036], [0, 0.0032]], { seg: 40 }), surface({ color: '#24272a', rough: 0.4, coat: 0.4, wear: 0.7, wearColor: '#7b7f84' }), -0.042, 0.0332, 0));
      const count = canvasTex(96, 64, (c) => { c.fillStyle = '#efece2'; c.fillRect(0, 0, 96, 64); c.fillStyle = '#222'; c.font = '700 44px Oswald, sans-serif'; c.textAlign = 'center'; c.fillText('24', 48, 48); });
      g.add(mesh(new THREE.PlaneGeometry(0.0115, 0.0075), new THREE.MeshStandardMaterial({ map: count.tex, roughness: 0.5 }), 0.026, 0.0333, -0.002, -Math.PI / 2), mesh(new THREE.PlaneGeometry(0.0115, 0.0075), glass({ roughness: 0.06 }), 0.026, 0.0338, -0.002, -Math.PI / 2));
      g.add(mesh(turned([[0, 0], [0.019, 0], [0.018, 0.012], [0.0135, 0.0125], [0.0125, 0.006], [0, 0.006]], { seg: 40 }), BLACK, 0.012, 0.002, -0.02, -Math.PI / 2));
      g.position.set(0, -0.1, -0.3);
      g.rotation.x = 0.12;
      I.camera = { free: g, pose: { l: [-0.1, -0.16, -0.3], r: [0.1, -0.16, -0.3], lr: [0.2, 0, -1.2], rr: [0.2, 0, 1.2] } };
    }
    // --- binoculars: armoured porro barrels, folding eyecups, coated glass
    {
      const g = new THREE.Group();
      const armour = surface({ color: '#1f2a21', rough: 0.72, bump: 'pebble', grain: 0.0004, scale: 520, wear: 0.5, wearColor: '#5b6a5c', smudge: 0.14 });
      const lensMat = new THREE.MeshPhysicalMaterial({ color: 0x04090b, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02, iridescence: 1, iridescenceIOR: 1.9, iridescenceThicknessRange: [180, 320], specularIntensity: 1 });
      for (const s of [-1, 1]) {
        const cup = [[0, -0.055], [0.0275, -0.055], [0.0285, -0.05], [0.0285, -0.03], [0.0268, -0.027], [0.026, 0.012], [0.0235, 0.026], [0.0195, 0.034], [0, 0.034]];
        g.add(mesh(turned(cup, { seg: 72, bevel: 0.0014 }), armour, s * 0.035, 0, 0, Math.PI / 2));
        g.add(mesh(turned([[0.0275, 0], [0.0292, 0.0006], [0.0292, 0.0034], [0.0275, 0.004]], { seg: 72 }), BLACK, s * 0.035, 0, -0.024, Math.PI / 2));
        // eyepiece: metal ring, then rubber folds, hollow down to the glass
        g.add(mesh(turned([[0.0192, 0], [0.0204, 0.0008], [0.0204, 0.0042], [0.0192, 0.005]], { seg: 64 }), surface({ color: '#2d3033', rough: 0.34, metal: 1, wear: 0.9, wearColor: '#b9bdc2', wearMetal: 1 }), s * 0.035, 0, 0.0335, Math.PI / 2));
        g.add(mesh(turned([[0.0185, 0], [0.0195, 0.002], [0.0182, 0.0045], [0.0196, 0.007], [0.0183, 0.0095], [0.02, 0.0125], [0.0206, 0.018], [0.0196, 0.0196], [0.0166, 0.0192], [0.0142, 0.012], [0.0128, 0.007], [0, 0.007]], { seg: 64, bevel: 0.0008 }), RUBBER, s * 0.035, 0, 0.038, Math.PI / 2));
        g.add(mesh(new THREE.SphereGeometry(0.026, 40, 14, 0, Math.PI * 2, 0, 0.5), lensMat, s * 0.035, 0, 0.0475 - 0.0228, Math.PI / 2));
        g.add(mesh(plain(new THREE.TorusGeometry(0.0042, 0.001, 10, 24)), STEEL, s * 0.0645, 0.004, 0.006, 0, Math.PI / 2));
      }
      // hinge bridge with the focus wheel between its arms
      g.add(mesh(box(0.034, 0.011, 0.014, 0.003), BLACK, 0, 0.008, -0.03), mesh(box(0.034, 0.01, 0.01, 0.003), BLACK, 0, 0.008, 0.028));
      g.add(mesh(turned([[0, -0.034], [0.0062, -0.034], [0.0062, 0.03], [0.0045, 0.0335], [0, 0.0335]], { seg: 32 }), BLACK, 0, 0.011, 0, Math.PI / 2));
      g.add(mesh(knob(0.0108, 0.019, 30, 0.0011), RUBBER, 0, 0.011, 0.01, Math.PI / 2));
      g.position.set(0, -0.1, -0.28);
      g.rotation.x = 0.1;
      I.binoculars = { free: g, pose: { l: [-0.09, -0.17, -0.3], r: [0.09, -0.17, -0.3], lr: [0.4, 0, -0.9], rr: [0.4, 0, 0.9] } };
    }
    // --- flashlight: knurled anodised tube
    {
      const g = new THREE.Group();
      const anod = { color: '#2b2d31', rough: 0.36, metal: 0.85, wear: 1, wearColor: '#c4c7cb', wearMetal: 1 };
      g.add(mesh(turned([[0, -0.08], [0.0145, -0.08], [0.0165, -0.077], [0.0165, -0.06], [0.0152, -0.058], [0.0152, -0.054], [0.0166, -0.052], [0.0166, 0.05], [0.0156, 0.053], [0.0156, 0.06], [0.0172, 0.064], [0.0245, 0.082], [0.027, 0.086], [0.027, 0.094], [0.0258, 0.096], [0.0258, 0.1], [0.027, 0.102], [0.027, 0.119], [0.0255, 0.1215], [0.0238, 0.1215], [0.0232, 0.112], [0, 0.112]], { seg: 72 }), surface(anod)));
      g.add(mesh(turned([[0.0166, -0.047], [0.0171, -0.046], [0.0171, 0.036], [0.0166, 0.037]], { seg: 72 }), surface({ ...anod, bump: 'knurl', grain: 0.0007, scale: 700 })));
      g.add(mesh(turned([[0, 0], [0.0058, 0], [0.0054, 0.0026], [0, 0.0032]], { seg: 28 }), RUBBER, 0, 0.0445, 0.0155, Math.PI / 2));
      this.lens = mesh(new THREE.CircleGeometry(0.0236, 40), new THREE.MeshBasicMaterial({ color: 0x555555 }), 0, 0.117, 0, -Math.PI / 2);
      g.add(this.lens, mesh(new THREE.CircleGeometry(0.0238, 40), glass(), 0, 0.119, 0, -Math.PI / 2));
      // lies along the upturned palm, thumb over it
      g.position.set(0, 0.035, 0.03);
      g.rotation.z = 0.06;
      I.flashlight = { right: g, pose: { r: [0.13, -0.185, -0.34], rr: [-1.22, 0.1, 0.12] } };
    }
    // --- trekking poles
    {
      this.poleL = new THREE.Group();
      this.poleR = new THREE.Group();
      for (const p of [this.poleL, this.poleR]) {
        const cork = surface({ color: '#a87a4c', rough: 0.86, bump: 'pebble', grain: 0.0004, scale: 620, mottle: 0.4 });
        const alu = surface({ color: '#8f979e', rough: 0.3, metal: 1, bump: 'brushed', grain: 0.00004, scale: 1400, wear: 0.6 });
        p.add(mesh(turned([[0, -0.052], [0.0115, -0.052], [0.0128, -0.03], [0.0112, -0.012], [0.0128, 0.004], [0.0112, 0.02], [0.0135, 0.044], [0.0148, 0.056], [0, 0.058]], { seg: 32, bevel: 0.003 }), cork, 0, 0.02, 0));
        p.add(mesh(turned([[0, 0], [0.0152, 0], [0.0165, 0.006], [0.013, 0.016], [0, 0.019]], { seg: 32, bevel: 0.002 }), RUBBER, 0, 0.076, 0));
        p.add(mesh(turned([[0, -0.6], [0.0088, -0.6], [0.0088, -0.03], [0, -0.03]], { seg: 24 }), alu, 0, 0, 0), mesh(turned([[0, -1.22], [0.0066, -1.22], [0.0066, -0.6], [0, -0.6]], { seg: 24 }), alu));
        for (const y of [-0.1, -0.106, -0.3]) p.add(mesh(turned([[0.0088, -0.0015], [0.00895, -0.0012], [0.00895, 0.0012], [0.0088, 0.0015]], { seg: 24 }), surface({ color: '#c04a1c', rough: 0.4 }), 0, y, 0));
        p.add(mesh(turned([[0, -0.012], [0.0105, -0.012], [0.0118, 0], [0.0105, 0.018], [0, 0.018]], { seg: 28 }), BLACK, 0, -0.6, 0));
        p.add(mesh(turned([[0, -0.002], [0.026, -0.002], [0.027, 0.001], [0.008, 0.007], [0, 0.007]], { seg: 32 }), BLACK, 0, -1.12, 0));
      }
      I.poles = { pose: { l: [-0.26, -0.33, -0.38], r: [0.26, -0.33, -0.38], lr: [0.5, 0, -0.1], rr: [0.5, 0, 0.1] } };
    }
    I.hands = { pose: { l: [-0.3, -0.6, -0.4], r: [0.3, -0.6, -0.4], lr: [0, 0, 0], rr: [0, 0, 0] } };
    this.root.add(R, L, this.poleL, this.poleR);
    for (const k of ['radio', 'compass', 'map', 'camera', 'binoculars', 'flashlight']) {
      const it = I[k];
      if (it.right) R.add(it.right);
      if (it.left) L.add(it.left);
      if (it.free) this.root.add(it.free);
    }
  }

  _show(name) {
    const I = this.items;
    for (const k of Object.keys(I)) {
      const it = I[k];
      for (const o of [it.right, it.left, it.free]) if (o) o.visible = k === name;
    }
    this.poleL.visible = this.poleR.visible = name === 'poles';
    this.current = name;
  }

  setItem(name) {
    if (!this.items[name]) name = 'hands';
    this.target = name;
  }

  setRadioText(line1, line2 = '') {
    const { ctx, tex } = this.radioScreen;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = '#8a9b78'; ctx.fillRect(0, 0, 128, 48);
    ctx.fillStyle = 'rgba(20,30,14,0.05)'; ctx.fillRect(0, 0, 128, 7);
    ctx.fillStyle = '#1b2416';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(line1.slice(0, 12), 6, 20);
    ctx.font = '14px monospace';
    ctx.fillText(line2.slice(0, 14), 6, 40);
    tex.needsUpdate = true;
  }

  /** Redraw the in-hand map around the player. */
  drawMap(player, hf) {
    const base = this.getMapCanvas?.();
    if (!base) return;
    const { ctx, tex } = this.mapTex;
    const S = base.width;
    const span = 3000; // metres shown
    const px = (player.x + hf.half) / hf.size * S, pz = (player.z + hf.half) / hf.size * S;
    const sw = span / hf.size * S;
    ctx.fillStyle = '#efe3c8';
    ctx.fillRect(0, 0, 512, 384);
    ctx.drawImage(base, px - sw * 0.667, pz - sw * 0.5, sw * 1.333, sw, 0, 0, 512, 384);
    ctx.save();
    ctx.translate(256, 192);
    ctx.rotate(-player.heading + Math.PI);
    ctx.fillStyle = '#c3361c';
    ctx.beginPath(); ctx.moveTo(0, -12); ctx.lineTo(8, 9); ctx.lineTo(0, 4); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(80,50,30,0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, 510, 382);
    tex.needsUpdate = true;
  }

  update(dt, { speed, time, yaw, lookDX, lookDY, light, ambient, flashOn, aspect, sunDir }) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    // swap items with a lower/raise animation
    if (this.target !== this.current) {
      this.raise = Math.max(0, this.raise - dt * 5);
      if (this.raise === 0) this._show(this.target);
    } else this.raise = Math.min(1, this.raise + dt * 4);
    const ease = this.raise * this.raise * (3 - 2 * this.raise);

    const moving = Math.min(1, speed / 3);
    this.phase += dt * (2 + speed * 1.6);
    const bobX = Math.cos(this.phase) * 0.012 * moving, bobY = Math.abs(Math.sin(this.phase)) * 0.016 * moving;
    this.sway.x += ((lookDX || 0) * -0.00012 - this.sway.x) * Math.min(1, dt * 8);
    this.sway.y += ((lookDY || 0) * 0.00012 - this.sway.y) * Math.min(1, dt * 8);
    const breathe = Math.sin(time * 1.6) * 0.004;
    this.root.position.set(bobX + this.sway.x, -bobY + breathe + this.sway.y - (1 - ease) * 0.45, 0);

    const pose = this.items[this.current].pose;
    const place = (h, p, r) => {
      if (!p) { h.visible = false; return; }
      h.visible = true;
      h.position.set(p[0], p[1], p[2]);
      h.rotation.set(r ? r[0] : 0, r ? r[1] : 0, r ? r[2] : 0);
    };
    place(this.R, pose.r, pose.rr);
    place(this.L, pose.l, pose.lr);
    if (this.current === 'hands') { this.R.visible = this.L.visible = false; }
    if (this.current === 'poles') {
      const sw = Math.sin(this.phase) * 0.35 * moving;
      this.R.position.z += sw * 0.1; this.L.position.z -= sw * 0.1;
      this.poleR.position.copy(this.R.position); this.poleL.position.copy(this.L.position);
      this.poleR.rotation.set(0.45 + sw, 0, 0.08); this.poleL.rotation.set(0.45 - sw, 0, -0.08);
      this.poleR.position.y -= 0.02; this.poleL.position.y -= 0.02;
    }
    // compass needle keeps pointing at magnetic north (well, true north)
    if (this.needle) this.needle.rotation.y += ((-yaw) - this.needle.rotation.y) * Math.min(1, dt * 6) + Math.sin(time * 7) * 0.002;
    if (this.lens) this.lens.material.color.set(flashOn ? 0xfff1c8 : 0x555555);

    // the scene is the camera's own space, so the world's sun and sky turn against the view
    const d = _d.copy(sunDir || _d.set(0.4, 0.8, 0.45)).normalize();
    this.sky.update(this.scene, ambient, light, d);
    this.scene.environmentRotation.y = -yaw;
    this.scene.environmentIntensity = 0.42;
    d.applyAxisAngle(_up, -yaw);
    this.sun.position.copy(this.sun.target.position).addScaledVector(d.setY(Math.max(d.y, 0.08)).normalize(), 0.9);
    this.hemi.color.copy(ambient).multiplyScalar(0.18);
    this.hemi.groundColor.copy(ambient).multiplyScalar(0.08);
    this.sun.color.copy(light);
    this.sun.intensity = 0.75;
  }
}
