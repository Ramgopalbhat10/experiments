import * as THREE from 'three';
import { NOISE_GLSL } from '../shaders/common.glsl.js';
import { buildTent, buildFireRing, buildFlames, buildSeats, buildStove, buildMug } from './campsite.js';

export const RECIPES = [
  { id: 'coffee', name: 'Cowboy coffee', time: 8, energy: 15, text: 'Grounds boiled in the pot. Strong enough to walk to Camp Muir.' },
  { id: 'cocoa', name: 'Hot cocoa', time: 8, energy: 15, text: 'Warm hands, cold nose, big view.' },
  { id: 'oatmeal', name: 'Huckleberry oatmeal', time: 15, energy: 35, text: 'Picked along the trail (only a few, for the bears).' },
  { id: 'smores', name: "S'mores", time: 10, energy: 20, text: 'Golden, not on fire. Mostly.' },
  { id: 'ramen', name: 'Ramen with trout', time: 20, energy: 50, text: 'Catch of the day from a cold alpine lake.' },
  { id: 'chili', name: 'Backcountry chili', time: 25, energy: 60, text: 'Beans, cornbread crumbs, and a little too much cayenne.' },
];

/**
 * A camp you can pitch anywhere reasonably flat: dome tent, stone fire ring,
 * log seats, a little stove with a pot. Light the fire, cook, sleep.
 */
export class Camp {
  constructor(atmo, hf, fireLight, props = null, paths = null) {
    this.paths = paths;
    this.atmo = atmo;
    this.hf = hf;
    this.light = fireLight;
    this.group = new THREE.Group();
    this.group.name = 'camp';
    this.group.visible = false;
    this.active = false;
    this.fireOn = false;
    this.cooking = null;
    this.t = 0;
    this.uFire = { value: new THREE.Vector4(0, -1e4, 0, 0) };   // place, and 1 while it burns
    this._build(props);
  }

  _build(props) {
    const A = this.atmo, g = this.group;
    this.tent = buildTent(A);
    this.tent.position.set(-2.7, 0, -1.6);
    this.tent.rotation.y = 0.75;
    this.ring = buildFireRing(A, props, this.uFire);
    this.flames = buildFlames(A, this.uFire);
    this.flames.visible = false;
    this.fire = new THREE.Group();   // what rises: always upright
    this.things = [this.tent, this.ring, ...buildSeats(A, props)];

    // embers & smoke: GPU-animated points
    const mkParticles = (n, frag, size, speed, spread, rise) => {
      // GLSL needs float literals: 1 must be written 1.0000
      [size, speed, spread, rise] = [size, speed, spread, rise].map((v) => Number(v).toFixed(4));
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
      const seeds = new Float32Array(n);
      for (let i = 0; i < n; i++) seeds[i] = Math.random();
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
      const m = new THREE.ShaderMaterial({
        uniforms: { uTime: A.uniforms.uTime, uOn: { value: 0 }, uAmbient: A.uniforms.uAmbient },
        vertexShader: `
          #include <common>
          #include <logdepthbuf_pars_vertex>
          attribute float aSeed;
          uniform float uTime, uOn;
          varying float vT, vS;
          void main() {
            vS = aSeed;
            float t = fract(uTime * ${speed} * (0.7 + aSeed * 0.6) + aSeed * 7.0);
            vec3 p = vec3(sin(aSeed * 91.0 + t * 3.0) * ${spread} * (0.12 + t), t * ${rise}, cos(aSeed * 57.0 + t * 2.0) * ${spread} * (0.12 + t));
            vec4 mv = modelViewMatrix * vec4(p + vec3(0.0, 0.4, 0.0), 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = ${size} * (0.5 + t) / -mv.z * uOn;
            vT = t;
            #include <logdepthbuf_vertex>
          }`,
        fragmentShader: `
          #include <common>
          #include <logdepthbuf_pars_fragment>
          ${NOISE_GLSL}
          uniform vec3 uAmbient;
          varying float vT, vS;
          // smoke and steam are lit by the sky (dark at night) and glow warm just above the fire
          vec3 litSmoke(vec3 base) {
            return base * clamp(uAmbient * 0.55, 0.0, 1.0) + vec3(1.0, 0.45, 0.15) * 0.35 * pow(1.0 - vT, 4.0);
          }
          void main() {
            #include <logdepthbuf_fragment>
            float d = length(gl_PointCoord - 0.5);
            ${frag}
          }`,
        transparent: true,
        depthWrite: false,
        blending: frag.includes('ember') ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const pts = new THREE.Points(geo, m);
      pts.frustumCulled = false;
      return pts;
    };
    // a puff is ragged, and wears thin as it climbs
    const puff = 'float w_ = fbm3(gl_PointCoord * 3.2 + vS * 31.0 - vec2(0.0, vT)); float a_ = smoothstep(0.5, 0.05, d + (0.5 - w_) * 0.35) * smoothstep(0.5, 0.32, d) * smoothstep(0.0, 0.12, vT) * (1.0 - vT);';
    // sparks are specks, cooling from yellow to red
    this.embers = mkParticles(34, '/*ember*/ gl_FragColor = vec4(mix(vec3(1.0, 0.5, 0.14), vec3(1.0, 0.12, 0.01), vT) * 9.0 * step(0.35, fract(vS * 13.0 + vT * 5.0)), smoothstep(0.5, 0.2, d) * (1.0 - vT));', 13.0, 0.42, 0.34, 2.9);
    this.smoke = mkParticles(30, `${puff} gl_FragColor = vec4(litSmoke(vec3(0.5, 0.5, 0.53)), a_ * 0.17);`, 900.0, 0.08, 1.2, 7.0);
    this.steam = mkParticles(16, `${puff} gl_FragColor = vec4(litSmoke(vec3(0.95)), a_ * 0.34);`, 130.0, 0.25, 0.06, 0.6);
    this.smoke.position.y = 0.7;
    this.embers.position.y = 0.1;
    this.fire.add(this.flames, this.embers, this.smoke);
    this.embers.renderOrder = this.smoke.renderOrder = 12;

    this.stove = buildStove(A);
    this.stove.add(this.steam);
    this.stove.position.set(1.3, 0, 0.75);
    const mug = buildMug(A);
    mug.position.set(0.2, 0.0, -0.12);
    this.stove.add(mug);
    this.things.push(this.stove);
    for (const o of this.things) o.userData.yaw = o.rotation.y;
    g.add(...this.things, this.fire);
    g.traverse((m) => { if (m.isMesh && m !== this.flames && !m.userData.flat) m.castShadow = true; if (m.isMesh) m.receiveShadow = true; });
  }

  /** Try to pitch camp in front of the player. Returns an error string or null. */
  pitch(x, z, heading) {
    const hf = this.hf;
    const cx = x + Math.sin(heading) * 3.5, cz = z + Math.cos(heading) * 3.5;
    if (hf.slopeAt(cx, cz) > 0.22) return 'Too steep to camp here. Find a flatter spot.';
    if (hf.waterAt(cx, cz) > 0.3) return "That's a bit too wet for a tent.";
    if (hf.snowAt(cx, cz) > 0.6 && this.atmo.season !== 'winter') return 'Pitching on a glacier? Find some rock or meadow.';
    const y = hf.heightAt(cx, cz);
    this.group.position.set(cx, y, cz);
    this.group.rotation.y = heading + Math.PI;
    // settle each piece on the ground as it is drawn (a trail lies a little above the land), and lean it with the slope
    const ground = (wx, wz) => { const t = this.paths?.nearest(wx, wz, 3); return hf.heightAt(wx, wz) + (t && t.dist <= 0 ? 0.12 : 0) - y; };
    const c = Math.cos(this.group.rotation.y), s = Math.sin(this.group.rotation.y), n = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), yaw = new THREE.Quaternion();
    const at = (lx, lz) => ground(cx + lx * c + lz * s, cz - lx * s + lz * c);
    for (const o of this.things) {
      const { x: lx, z: lz } = o.position, e = o === this.tent ? 1 : 0.6;
      const h = [at(lx - e, lz), at(lx + e, lz), at(lx, lz - e), at(lx, lz + e)];
      n.set(h[0] - h[1], 2 * e, h[2] - h[3]).normalize();
      o.position.y = o === this.tent ? (h[0] + h[1] + h[2] + h[3]) / 4 - 0.02 : at(lx, lz);
      o.quaternion.setFromUnitVectors(up, n).multiply(yaw.setFromAxisAngle(up, o.userData.yaw));
    }
    this.fire.position.copy(this.ring.position);
    this._clear(cx, cz, 2.3, cx + this.tent.position.x * c + this.tent.position.z * s, cz - this.tent.position.x * s + this.tent.position.z * c, 1.75);
    this.group.visible = true;
    this.active = true;
    this.setFire(false);
    return null;
  }

  /** No grass through the fire or the tent floor. */
  _clear(x0, z0, r0, x1, z1, r1) { const b = this.atmo.uniforms.uBare.value; b[0].set(x0, z0, r0); b[1].set(x1, z1, r1); }

  packUp() {
    this._clear(0, 0, 0, 0, 0, 0);
    this.active = false;
    this.group.visible = false;
    this.setFire(false);
    this.cooking = null;
  }

  setFire(on) {
    this.fireOn = on;
    this.flames.visible = on;
    if (this.active) { const p = this.ring.getWorldPosition(new THREE.Vector3()); this.uFire.value.set(p.x, p.y, p.z, on ? 1 : 0); }
    this.embers.material.uniforms.uOn.value = on ? 1 : 0;
    this.smoke.material.uniforms.uOn.value = on ? 1 : 0;
  }

  firePosition(out = new THREE.Vector3()) {
    return this.ring.getWorldPosition(out).add(new THREE.Vector3(0, 0.8, 0));
  }

  distanceTo(pos) {
    if (!this.active) return Infinity;
    return Math.hypot(pos.x - this.group.position.x, pos.z - this.group.position.z);
  }

  cook(recipe) {
    this.cooking = { recipe, t: 0 };
  }

  update(dt) {
    this.t += dt;
    const on = this.active && this.fireOn;
    if (on) {
      this.firePosition(this.light.position);
      const f = 0.8 + 0.2 * Math.sin(this.t * 13) * Math.sin(this.t * 7.3 + 1) + 0.1 * Math.sin(this.t * 23);
      this.light.intensity = THREE.MathUtils.lerp(4, 15, this.atmo.uniforms.uNight.value) * f;   // by day the sun drowns it
    } else {
      this.light.intensity = 0;
    }
    this.steam.material.uniforms.uOn.value = this.cooking ? 1 : 0;
    if (this.cooking) {
      this.cooking.t += dt * (this.fireOn ? 1.3 : 1);
      if (this.cooking.t >= this.cooking.recipe.time) {
        const r = this.cooking.recipe;
        this.cooking = null;
        return { done: r };
      }
      return { progress: this.cooking.t / this.cooking.recipe.time };
    }
    return null;
  }
}
