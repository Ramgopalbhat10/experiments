import { lite } from '../lite/stand.js';
import * as THREE from 'three';
import { lambert } from './materials.js';
import { ATMO_PARS, NOISE_GLSL } from '../shaders/common.glsl.js';
import { hash2, mulberry32, clamp, smoothstep } from '../core/noise.js';
import { FLAG_GLACIER } from './heightfield.js';

/**
 * How the world answers the hiker: plants bend aside and spring back, boots
 * leave prints and kick up dust, snow or spray, loose stones and fir cones
 * roll when nudged, and a thrown stone bounces, clatters off trunks, splashes
 * or skips across a lake.
 */
const N_PART = 420, N_PRINT = 160, N_BODY = 48, CELL = 2.4, REACH = 15;
const G = 9.81;

const _n = new THREE.Vector3(), _v = new THREE.Vector3(), _ax = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _c = new THREE.Color();
const _x = new THREE.Vector3(), _z = new THREE.Vector3();

export class Interactions {
  constructor({ scene, hf, lakes, paths, atmo, vegetation, structures, controller, audio, camera }) {
    Object.assign(this, { hf, lakes, paths, atmo, vegetation, structures, controller, audio, camera });
    this.group = new THREE.Group();
    this.group.name = 'interact';
    scene.add(this.group);
    this.t = 0;
    this.rnd = mulberry32(991);
    // plants: the hiker now, and the places just left, which rebound like a damped spring
    this.push = atmo.uniforms.uPush.value;
    this.wakes = [];
    this.wakeAt = new THREE.Vector3(1e9, 0, 0);
    // lakes: expanding rings
    this.rip = atmo.uniforms.uRip.value;
    this.ripN = 0;
    this.foot = 1;
    this._particles();
    this._prints();
    this._bodies();
  }

  /* ---- surfaces -------------------------------------------------------- */

  surfaceAt(x, z) {
    const { hf, paths, atmo } = this;
    if (hf.bridges?.deckAt(x, z) != null) return 'paved';
    if (this.lakes.levelAt(x, z) !== null && this.lakes.levelAt(x, z) > hf.heightAt(x, z)) return 'water';
    if (hf.snowAt(x, z) > 0.45 || (hf.flagsAt(x, z) & FLAG_GLACIER && hf.snowAt(x, z) > 0.2) || (atmo.season === 'winter' && hf.heightAt(x, z) > 800)) return 'snow';
    const t = paths.nearest(x, z, 0.5, ['trail', 'road']);
    if (t && t.dist < 0.4) return t.line.type === 'road' || t.line.paved ? 'paved' : 'trail';
    const s = paths.nearest(x, z, 0.5, ['stream']);
    if (s && s.dist <= 0) return 'stream';
    if (hf.waterAt(x, z) > 0.45) return 'gravel';
    if (hf.forestAt(x, z) > 0.4) return 'forest';
    if (hf.meadowAt(x, z) > 0.3) return 'meadow';
    return 'rock';
  }

  /** Called from the controller on every footfall. */
  step(surf, speed) {
    const p = this.controller.pos, h = this.controller.heading;
    this.foot = -this.foot;
    const sx = Math.cos(h) * 0.11 * this.foot, sz = -Math.sin(h) * 0.11 * this.foot;
    const x = p.x + sx + Math.sin(h) * 0.12, z = p.z + sz + Math.cos(h) * 0.12;
    const run = clamp(speed / 7, 0.2, 1.2);
    if (surf === 'snow') { this.print(x, z, h, 'snow'); this.burst(x, p.y + 0.04, z, 'snow', 3 + run * 9, run); }
    else if (surf === 'trail') { this.print(x, z, h, 'trail'); this.burst(x, p.y + 0.03, z, 'dust', 1 + run * 5, run); }
    else if (surf === 'forest') { if (this.rnd() < 0.5) this.burst(x, p.y + 0.03, z, 'duff', run * 4, run); }
    else if (surf === 'rock' || surf === 'gravel') this.burst(x, p.y + 0.03, z, 'dust', run * 2, run * 0.7);
    else if (surf === 'water' || surf === 'stream') {
      const lvl = surf === 'water' ? this.lakes.levelAt(x, z) : p.y + 0.2;
      this.burst(x, lvl, z, 'drop', 8 + run * 26, run);
      if (surf === 'water') this.ripple(x, z, 0.5 + run * 0.5);
    }
  }

  /** Boots hitting the ground after a jump. */
  land(v) {
    const p = this.controller.pos, k = clamp(v / 9, 0.2, 1.4), surf = this.surfaceAt(p.x, p.z);
    const kind = surf === 'snow' ? 'snow' : surf === 'water' || surf === 'stream' ? 'drop' : surf === 'paved' ? null : surf === 'forest' ? 'duff' : 'dust';
    if (kind) this.burst(p.x, p.y + 0.04, p.z, kind, 10 + k * 22, k * 1.5);
    if (surf === 'water') this.ripple(p.x, p.z, 1.4);
    this.audio.step(surf === 'stream' ? 'water' : surf === 'paved' || surf === 'gravel' ? 'trail' : surf, 6 + v);
  }

  /* ---- ripples --------------------------------------------------------- */

  ripple(x, z, amp) {
    this.rip[this.ripN].set(x, z, 0.001, amp);
    this.ripN = (this.ripN + 1) % this.rip.length;
  }

  /* ---- particles ------------------------------------------------------- */

  _particles() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const at = (n, k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(N_PART * k), k).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.pPos = at('aPos', 4);    // xyz, size
    this.pCol = at('aCol', 4);    // rgb, alpha
    this.pVel = at('aVel', 4);    // screen streak direction, softness
    g.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.atmo.uniforms, transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 aPos, aCol, aVel; varying vec4 vC; varying vec2 vQ; varying float vSoft; varying vec3 vWorldPos;
        void main() {
          vec4 mvPosition = viewMatrix * vec4(aPos.xyz, 1.0);
          vec3 v = (viewMatrix * vec4(aVel.xyz, 0.0)).xyz;
          vec2 dir = length(v.xy) > 1e-3 ? normalize(v.xy) : vec2(0.0, 1.0);
          float stretch = 1.0 + (1.0 - aVel.w) * min(length(v.xy) * 0.35, 3.0);
          mvPosition.xy += (dir * position.y * stretch + vec2(-dir.y, dir.x) * position.x) * aPos.w;
          vC = aCol; vQ = position.xy; vSoft = aVel.w; vWorldPos = aPos.xyz;
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        ${NOISE_GLSL}
        ${ATMO_PARS}
        uniform vec3 uLightColor, uAmbient;
        varying vec4 vC; varying vec2 vQ; varying float vSoft; varying vec3 vWorldPos;
        void main() {
          #include <logdepthbuf_fragment>
          float d = length(vQ);
          float a = mix(1.0 - smoothstep(0.55, 1.0, d), pow(max(1.0 - d, 0.0), 1.6) * (0.55 + 0.9 * vnoise(vQ * 2.1 + vWorldPos.xz * 3.0)), vSoft);
          a *= vC.a;
          if (a < 0.01) discard;
          float back = pow(max(dot(normalize(vWorldPos - cameraPosition), uSunDir), 0.0), 4.0);
          vec3 L = uAmbient + uLightColor * terrainShadowAt(vWorldPos) * (0.32 + 0.9 * back);
          gl_FragColor = vec4(applyFog(vC.rgb * L * RECIPROCAL_PI * 2.0, vWorldPos), a);
        }`,
    });
    this.pMesh = new THREE.Mesh(g, mat);
    this.pMesh.frustumCulled = false;
    this.pMesh.renderOrder = 8;
    this.group.add(this.pMesh);
    this.parts = [];
  }

  burst(x, y, z, kind, count, power = 1) {
    const r = this.rnd;
    const K = {
      dust: { c: [0.3, 0.235, 0.17], a: 0.2, s: [0.05, 0.12], grow: 0.55, up: 0.35, out: 0.45, drag: 2.6, g: -0.2, life: [0.7, 1.5], soft: 1 },
      snow: { c: [0.86, 0.9, 0.95], a: 0.8, s: [0.006, 0.02], grow: 0, up: 1.1, out: 0.8, drag: 1.2, g: G, life: [0.4, 0.9], soft: 0.6 },
      duff: { c: [0.13, 0.085, 0.045], a: 1, s: [0.004, 0.011], grow: 0, up: 1.0, out: 0.7, drag: 1.8, g: G, life: [0.4, 0.8], soft: 0 },
      drop: { c: [0.75, 0.82, 0.86], a: 0.7, s: [0.004, 0.012], grow: 0, up: 1.9, out: 1.0, drag: 0.3, g: G, life: [0.4, 0.9], soft: 0 },
    }[kind];
    for (let i = 0; i < count; i++) {
      if (this.parts.length >= N_PART) this.parts.shift();
      const a = r() * 6.283, o = K.out * (0.3 + r()) * power, L = K.life[0] + r() * (K.life[1] - K.life[0]);
      this.parts.push({
        K, x: x + Math.cos(a) * 0.05, y, z: z + Math.sin(a) * 0.05,
        vx: Math.cos(a) * o, vy: K.up * (0.35 + r() * 0.9) * (0.5 + 0.5 * power), vz: Math.sin(a) * o,
        s: K.s[0] + r() * r() * (K.s[1] - K.s[0]), t: 0, L, v: 0.8 + r() * 0.4,
      });
    }
  }

  _stepParticles(dt) {
    const P = this.pPos.array, C = this.pCol.array, V = this.pVel.array, keep = [];
    for (const p of this.parts) {
      p.t += dt;
      const K = p.K;
      if (p.t >= p.L) continue;
      const dr = Math.exp(-K.drag * dt);
      p.vx *= dr; p.vz *= dr; p.vy = p.vy * dr - K.g * dt;
      p.x += (p.vx + (K.soft === 1 ? 0.25 : 0)) * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const i = keep.length, q = p.t / p.L;
      P[i * 4] = p.x; P[i * 4 + 1] = p.y; P[i * 4 + 2] = p.z; P[i * 4 + 3] = p.s + K.grow * p.s * 6 * Math.sqrt(q);
      C[i * 4] = K.c[0] * p.v; C[i * 4 + 1] = K.c[1] * p.v; C[i * 4 + 2] = K.c[2] * p.v; C[i * 4 + 3] = K.a * (1 - q) * Math.min(1, p.t * 14);
      V[i * 4] = p.vx; V[i * 4 + 1] = p.vy; V[i * 4 + 2] = p.vz; V[i * 4 + 3] = K.soft;
      keep.push(p);
    }
    this.parts = keep;
    this.pMesh.geometry.instanceCount = keep.length;
    this.pMesh.visible = keep.length > 0;
    this.pPos.needsUpdate = this.pCol.needsUpdate = this.pVel.needsUpdate = true;
  }

  /* ---- bootprints ------------------------------------------------------ */

  _prints() {
    // a lugged sole: brightness = depth of the pressed surface, alpha = its outline
    const w = 128, h = 256, cv = document.createElement('canvas'), bc = document.createElement('canvas');
    cv.width = bc.width = w; cv.height = bc.height = h;
    const c = cv.getContext('2d'), b = bc.getContext('2d');
    const sole = (k, grow) => {
      k.beginPath();
      k.ellipse(64, 82, 41 + grow, 66 + grow, 0.06, 0, 7);
      k.ellipse(62, 196, 32 + grow, 44 + grow, 0, 0, 7);
      k.rect(36 - grow, 110, 54 + grow * 2, 70);
      k.fill();
    };
    b.fillStyle = '#808080'; b.fillRect(0, 0, w, h);
    b.filter = 'blur(6px)'; b.fillStyle = '#b8b8b8'; sole(b, 9);
    b.filter = 'blur(3px)'; b.fillStyle = '#383838'; sole(b, 0);
    b.filter = 'blur(1.5px)'; b.fillStyle = '#7a7a7a';
    for (let y = 26; y < 232; y += 19) if (y < 146 || y > 168) for (const s of [-1, 1]) { b.save(); b.translate(63 + s * 16, y); b.rotate(s * 0.45); b.fillRect(-12, -4, 24, 8); b.restore(); }
    c.filter = 'blur(7px)'; c.fillStyle = '#fff'; sole(c, 5);
    const tex = (q) => { const t = new THREE.CanvasTexture(q); t.anisotropy = 4; return t; };
    const g = new THREE.PlaneGeometry(0.15, 0.32).rotateX(-Math.PI / 2);
    const mat = lambert(this.atmo, { map: tex(cv), bumpMap: tex(bc), bumpScale: 5, transparent: true, depthWrite: false }, {
      key: 'print', decal: true, rough: 0.9, pullToCamera: 0.999,
      colorFragment: 'diffuseColor.rgb = vColor.rgb * (0.25 + 1.5 * texture2D(bumpMap, vMapUv).r); diffuseColor.a = texture2D(map, vMapUv).a * 0.85;',
    });
    const m = (this.printMesh = new THREE.InstancedMesh(g, mat, N_PRINT));
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N_PRINT * 3).fill(1), 3);
    m.count = 0; m.frustumCulled = false; m.receiveShadow = true; m.renderOrder = 4;
    this.printN = 0;
    this.group.add(m);
  }

  print(x, z, heading, kind) {
    const i = this.printN++ % N_PRINT, m = this.printMesh, hf = this.hf;
    hf.normalAt(x, z, _n);
    _v.set(Math.sin(heading), 0, Math.cos(heading));
    _x.crossVectors(_n, _v).normalize();
    _z.crossVectors(_x, _n).normalize();
    _m.makeBasis(_x.negate(), _n, _z.negate());
    _m.setPosition(x, hf.heightAt(x, z) + (kind === 'trail' && !lite.on ? 0.135 : 0.015), z);
    m.setMatrixAt(i, _m);
    m.setColorAt(i, kind === 'snow' ? _c.setRGB(0.6, 0.68, 0.82) : _c.setRGB(0.15, 0.115, 0.082));
    m.count = Math.min(N_PRINT, this.printN);
    m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
  }

  /* ---- loose stones and cones ------------------------------------------ */

  _bodies() {
    this.bodies = [];
    this.moved = new Set();
    this.meshes = [];
    const fam = this.vegetation.pools?.scanned?.rock?.[0];
    const add = (geo, mat, size) => {
      const m = new THREE.InstancedMesh(geo, mat, N_BODY);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(N_BODY * 3).fill(1), 3);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0; m.frustumCulled = false; m.castShadow = m.receiveShadow = true;
      geo.computeBoundingBox();
      const c = geo.boundingBox.getCenter(new THREE.Vector3());
      this.meshes.push({ m, size, c });
      this.group.add(m);
    };
    if (fam) for (const v of fam.slice(0, 3)) { const L = v.lod[Math.min(1, v.lod.length - 1)]; add(L.geometry, L.material, Math.max(...v.size)); }
    else add(new THREE.IcosahedronGeometry(0.5, 1), lambert(this.atmo, { color: 0x77726a, flatShading: true }, { key: 'pebble' }), 1);
    this.nStone = this.meshes.length;
    add(coneGeometry(), lambert(this.atmo, { vertexColors: true, side: THREE.DoubleSide }, { key: 'fircone' }), 1);
    this.lastCell = '';
  }

  /** Keep loose things lying around the hiker; the same spot always holds the same ones. */
  _populate() {
    const p = this.controller.pos, cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL), id = `${cx},${cz}`;
    if (id === this.lastCell) return;
    this.lastCell = id;
    if (this.moved.size > 4000) this.moved.clear();
    this.bodies = this.bodies.filter((b) => b.awake || Math.hypot(b.x - p.x, b.z - p.z) < REACH + 5);
    const have = new Set(this.bodies.map((b) => b.id)), R = Math.ceil(REACH / CELL);
    for (let i = -R; i <= R && this.bodies.length < N_BODY - 8; i++) for (let j = -R; j <= R; j++) {
      const X = cx + i, Z = cz + j, k = X * 73856093 ^ Z * 19349663;
      if (have.has(k) || this.moved.has(k)) continue;
      const r = mulberry32(hash2(X, Z)), x = (X + r()) * CELL, z = (Z + r()) * CELL, u = r();
      if (Math.hypot(x - p.x, z - p.z) > REACH || !this.hf.inside(x, z, 20)) continue;
      const s = this.surfaceAt(x, z);
      const dens = s === 'gravel' ? 0.5 : s === 'trail' ? 0.3 : s === 'rock' ? 0.35 : s === 'forest' ? 0.4 : 0;
      if (u > dens || this.bodies.length >= N_BODY - 8) continue;
      const cone = s === 'forest' && r() < 0.75;
      this._add(k, x, 0, z, cone ? 0.028 + r() * 0.014 : 0.025 + r() * r() * 0.075, cone, r);
    }
  }

  _add(id, x, y, z, rad, cone, r) {
    const b = {
      id, x, z, r: rad, cone, kind: cone ? this.nStone : Math.floor(r() * this.nStone), y: y || this.ground(x, z) + rad * 0.7,
      vx: 0, vy: 0, vz: 0, q: new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6)), w: new THREE.Vector3(),
      awake: false, still: 0, tone: 0.75 + r() * 0.5, sunk: 0,
    };
    this.bodies.push(b);
    return b;
  }

  ground(x, z) {
    const t = this.paths.nearest(x, z, 0.3, ['trail', 'road']);
    return this.hf.heightAt(x, z) + (t && t.dist <= 0 ? 0.12 : 0);
  }

  /** Throw a stone where the hiker is looking. */
  throwStone() {
    if (this.t < (this.nextThrow || 0)) return;
    this.nextThrow = this.t + 0.4;
    const cam = this.camera, d = cam.getWorldDirection(_v).clone(), p = this.controller.pos;
    if (this.bodies.length >= N_BODY) this.bodies.shift();
    _x.set(-d.z, 0, d.x).normalize();
    const b = this._add(this.t, p.x + _x.x * 0.28 + d.x * 0.45, p.y + 1.5, p.z + _x.z * 0.28 + d.z * 0.45, 0.034 + this.rnd() * 0.014, false, this.rnd);
    b.vx = d.x * 17 + this.controller.speed * d.x * 0.6; b.vy = d.y * 17 + 1.6; b.vz = d.z * 17 + this.controller.speed * d.z * 0.6;
    b.w.set(this.rnd() * 20, 30, this.rnd() * 20);
    b.awake = true; b.thrown = true;
    this.audio.step('throw', 3);
  }

  _stepBodies(dt) {
    const p = this.controller.pos, sp = this.controller.speed, h = this.controller.heading, hx = Math.sin(h), hz = Math.cos(h);
    const n = Math.max(1, Math.ceil(dt / 0.009)), e = dt / n;
    for (const b of this.bodies) {
      if (!b.awake) {
        const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.32 + b.r && sp > 0.4 && Math.abs(b.y - p.y) < 0.5 && dx * hx + dz * hz > -0.05) {
          const k = (0.7 + sp * 0.62) * (1 - smoothstep(0.05, 0.12, b.r) * 0.6), a = (this.rnd() - 0.5) * 0.9;
          const ux = hx * Math.cos(a) - hz * Math.sin(a), uz = hx * Math.sin(a) + hz * Math.cos(a);
          b.vx = (ux + dx * 0.8) * k; b.vz = (uz + dz * 0.8) * k; b.vy = 0.5 + k * 0.28 * this.rnd();
          b.awake = true; b.still = 0;
          this.moved.add(b.id);
          this.audio.step(b.cone ? 'forest' : 'stone', 1 + sp * 0.5);
        } else continue;
      }
      for (let i = 0; i < n && b.awake; i++) this._integrate(b, e);
    }
    this.bodies = this.bodies.filter((b) => b.sunk < 1);
    for (const M of this.meshes) M.m.count = 0;
    for (const b of this.bodies) {
      const M = this.meshes[b.kind], k = (b.r * 2.1) / M.size;
      _s.setScalar(k);
      _v.copy(M.c).multiplyScalar(-k).applyQuaternion(b.q);
      _m.compose(_v.set(b.x + _v.x, b.y + _v.y, b.z + _v.z), b.q, _s);
      const i = M.m.count++;
      M.m.setMatrixAt(i, _m);
      M.m.setColorAt(i, _c.setScalar(b.tone));
    }
    for (const M of this.meshes) { M.m.visible = M.m.count > 0; M.m.instanceMatrix.needsUpdate = M.m.instanceColor.needsUpdate = true; }
  }

  _integrate(b, dt) {
    b.vy -= G * dt;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    if (!this.hf.inside(b.x, b.z, 10)) { b.sunk = 1; b.awake = false; return; }
    const spin = b.w.length();
    if (spin > 1e-3) b.q.premultiply(_q.setFromAxisAngle(_ax.copy(b.w).divideScalar(spin), spin * dt));
    // water: a flat fast stone skips, anything else goes in
    const lvl = this.lakes.levelAt(b.x, b.z);
    if (lvl !== null && b.y < lvl && !b.wet && lvl > this.hf.heightAt(b.x, b.z)) {
      const hs = Math.hypot(b.vx, b.vz), v = Math.hypot(hs, b.vy);
      this.burst(b.x, lvl + 0.02, b.z, 'drop', 14 + v * 2.5, 0.5 + v * 0.07);
      this.ripple(b.x, b.z, clamp(0.35 + v * 0.06, 0.4, 1.5));
      this.audio.step('splash', v);
      if (hs > 5 && -b.vy < hs * 0.42 && !b.cone) { b.y = lvl + 0.01; b.vy = Math.min(-b.vy * 0.62 + 0.35, 2.4); b.vx *= 0.8; b.vz *= 0.8; }
      else if (b.cone) { b.y = lvl; b.vx = b.vy = b.vz = 0; b.awake = false; }
      else b.wet = true;
    }
    if (b.wet) {
      const k = Math.exp(-4 * dt);
      b.vx *= k; b.vz *= k; b.vy = b.vy * k + G * 0.55 * dt; b.sunk += dt * 0.8;
      if (b.sunk >= 1) b.awake = false;
      return;
    }
    // trunks and boulders
    const C = this.vegetation.colliders;
    if (b.thrown || Math.hypot(b.vx, b.vz) > 1) for (let i = 0; i < C.length; i += 3) {
      const dx = b.x - C[i], dz = b.z - C[i + 1], r = C[i + 2] * 0.8 + b.r, d2 = dx * dx + dz * dz;
      if (d2 >= r * r || d2 < 1e-6) continue;
      if (b.y > this.hf.heightAt(C[i], C[i + 1]) + (C[i + 2] > 0.7 ? C[i + 2] : 30)) continue;
      const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, vn = b.vx * nx + b.vz * nz;
      b.x = C[i] + nx * r; b.z = C[i + 1] + nz * r;
      if (vn < 0) {
        b.vx -= 1.4 * vn * nx; b.vz -= 1.4 * vn * nz; b.vx *= 0.7; b.vz *= 0.7;
        if (vn < -1) { this.audio.step('wood', -vn); this.burst(b.x, b.y, b.z, 'duff', Math.min(10, -vn), 0.5); }
      }
    }
    // ground: bounce, then roll with friction and gravity along the slope
    const gy = this.ground(b.x, b.z) + b.r * 0.72;
    if (b.y <= gy) {
      this.hf.normalAt(b.x, b.z, _n);
      const vn = b.vx * _n.x + b.vy * _n.y + b.vz * _n.z;
      b.y = gy;
      if (vn < 0) {
        const s = vn < -1.1 ? this.surfaceAt(b.x, b.z) : '';
        const soft = s === 'snow' ? 0.05 : s === 'forest' || s === 'meadow' ? 0.18 : 0.42;
        const j = -(1 + (vn < -0.5 ? soft : 0)) * vn;
        b.vx += j * _n.x; b.vy += j * _n.y; b.vz += j * _n.z;
        if (vn < -1.1) {
          const f = s === 'snow' ? 0.35 : 0.8;
          b.vx *= f; b.vz *= f;
          b.vx += (this.rnd() - 0.5) * -vn * 0.15; b.vz += (this.rnd() - 0.5) * -vn * 0.15;
          this.audio.step(s === 'snow' ? 'snow' : s === 'stream' ? 'splash' : s === 'forest' || s === 'meadow' ? 'forest' : 'stone', -vn);
          if (vn < -2) this.burst(b.x, b.y - b.r * 0.6, b.z, s === 'snow' ? 'snow' : s === 'stream' ? 'drop' : s === 'forest' ? 'duff' : 'dust', Math.min(12, -vn * 1.4), Math.min(1.2, -vn * 0.12));
        }
      }
      // rolling resistance: lumpy things stop on gentle ground and run on steep slopes
      const v = Math.hypot(b.vx, b.vy, b.vz), mu = (b.cone ? 0.5 : 0.42) * G * _n.y * dt, k = v > mu ? 1 - mu / v : 0;
      b.vx *= k; b.vy *= k; b.vz *= k;
      b.w.set(_n.y * b.vz - _n.z * b.vy, _n.z * b.vx - _n.x * b.vz, _n.x * b.vy - _n.y * b.vx).divideScalar(b.r);
      b.still = v < 0.12 ? b.still + dt : 0;
      if (b.still > 0.2) { b.awake = false; b.vx = b.vy = b.vz = 0; }
    }
    if (b.y < -100) b.sunk = 1;
  }

  /* ---- frame ----------------------------------------------------------- */

  update(dt) {
    this.t += dt;
    const c = this.controller, p = c.pos, P = this.push;
    if (c.fast) { for (const v of P) v.w = 0; } else {
      if (p.distanceTo(this.wakeAt) > 0.55) {
        if (this.wakeAt.x < 1e8 && p.distanceTo(this.wakeAt) < 3) this.wakes.unshift({ x: this.wakeAt.x, y: this.wakeAt.y, z: this.wakeAt.z, t: 0 });
        this.wakes.length = Math.min(this.wakes.length, P.length - 1);
        this.wakeAt.copy(p);
        if (c.speed > 0.5 && c.grounded && ['forest', 'meadow'].includes(this.surfaceAt(p.x, p.z))) this.audio.step('brush', c.speed);
      }
      // the live point glides; dropping it exactly where the wake takes over keeps stems from jumping
      P[0].set(p.x, p.y, p.z, c.grounded ? 1 : 0.4);
      for (let i = 1; i < P.length; i++) {
        const w = this.wakes[i - 1];
        if (!w) { P[i].w = 0; continue; }
        w.t += dt;
        const away = smoothstep(0, 0.55, Math.hypot(p.x - w.x, p.z - w.z));
        P[i].set(w.x, w.y, w.z, away * Math.exp(-w.t * 2.6) * Math.cos(w.t * 6.5));
      }
    }
    for (const r of this.rip) if (r.w > 0) { r.z += dt; if (r.z > 7) r.w = 0; }
    if (!c.fast) this._populate();
    this._stepBodies(Math.min(dt, 0.05));
    this._stepParticles(dt);
  }

  setSeason() { this.printN = 0; this.printMesh.count = 0; this.bodies = []; this.lastCell = ''; }
}

/** A Douglas-fir cone: overlapping woody scales in a spiral, unit length. */
function coneGeometry() {
  const P = [], C = [], golden = 2.39996;
  const c0 = new THREE.Color(0.2, 0.115, 0.06), c1 = new THREE.Color(0.32, 0.2, 0.11);
  const pt = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];
  for (let i = 0; i < 64; i++) {
    const q = i / 63, y = -0.45 + q * 0.86, r = 0.21 * Math.sin(Math.PI * (0.16 + q * 0.8)) + 0.015, a = i * golden, w = 0.55, o = 0.055 + 0.03 * Math.sin(q * 3);
    const A = pt(a - w, r * 0.75, y - 0.05), B = pt(a + w, r * 0.75, y - 0.05), T = pt(a, r + o, y + 0.09), L = pt(a - w * 0.7, r + o * 0.6, y + 0.05), R = pt(a + w * 0.7, r + o * 0.6, y + 0.05);
    for (const [u, v, x] of [[A, L, B], [L, R, B], [L, T, R]]) {
      P.push(...u, ...v, ...x);
      for (const k of [u, v, x]) { const c = k === T || k === L || k === R ? c1 : c0; C.push(c.r, c.g, c.b); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.computeVertexNormals();
  return g;
}
