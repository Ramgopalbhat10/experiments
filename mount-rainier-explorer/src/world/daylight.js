import * as THREE from 'three';
import { SUN_E } from './physatmo.js';

// the sky's light also stands in for light bounced around by the terrain and trees
const SKY_BOOST = 1.9;
// the look of the light: how far shade is filled, how much darker it gets under trees, light in the air, glare
export const LOOK = { fill: 0.72, forest: 0, open: 1.15, air: 0.005, shafts: 0.85, stop: 0.42 };

const DUST = [0, 0.05, 0.155];   // what one more thickness of air takes from red, green and blue
const camDir = new THREE.Vector3(), ambient = new THREE.Color(), tmpColor = new THREE.Color();

export class Daylight {
  /** sun, hemi: the scene's lights, which this sets along with the atmosphere's uniforms. */
  constructor({ atmo, phys, hf, sun, hemi }) {
    Object.assign(this, { atmo, phys, hf, sun, hemi });
    this.exposure = 6; this.low = [1, 1, 1];
    this.adapt = { v: 0, x: 1e9, z: 1e9, t: 0 };
    // daylight white balance: the sun high in the sky reads white
    const T = phys.transAt(6361.6, 0.75, [0, 0, 0]);
    this.wb = new THREE.Vector3(1 / T[0], 1 / T[1], 1 / T[2]);
    this.wb.multiplyScalar(1 / (0.2126 * this.wb.x + 0.7152 * this.wb.y + 0.0722 * this.wb.z));
  }

  /** How the picture is graded in this light (see post.js). */
  grade() {
    const { atmo, exposure, wb } = this;
    return { warm: 1 - Math.min(1, Math.max(0, (atmo.sunElevation - 6) / 30)) * 0.7, night: atmo.uniforms.uNight.value, exposure, wb };
  }

  /**
   * Sun and sky light from the physical atmosphere at the camera: the sun's
   * colour is what survives the air along its path, the sky light is the
   * sky's irradiance on level ground. By night the palette's moonlight and
   * moonlit sky take over.
   */
  update(camera) {
    const { atmo, phys, hf, sun, hemi, adapt } = this;
    const u = atmo.uniforms, n = u.uNight.value;
    const E = phys.skyUp, T = this.low;
    // a late-summer sky holds dust, smoke and pollen that the clear-air atmosphere lacks: the lower the sun, the more
    // of it the light comes through, and the more amber it is (air mass after Kasten and Young, 1 overhead)
    const el = Math.max(0, atmo.sunElevation), mass = 1 / (Math.sin(el * Math.PI / 180) + 0.50572 * (el + 6.07995) ** -1.6364);
    for (let c = 0; c < 3; c++) T[c] = phys.sunT[c] * Math.exp(-DUST[c] * Math.min(9, Math.max(0, mass - 1.35)) * (atmo.season === 'winter' ? 0.5 : 1));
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
    // by the game's clock, so a filmed frame does not depend on how long it took to draw
    const now = u.uTime.value, moved = Math.hypot(cp.x - adapt.x, cp.z - adapt.z) > 60 || Math.abs(atmo.hours - adapt.h) > 0.5;
    const dtE = moved || adapt.t === undefined ? 4 : THREE.MathUtils.clamp(now - adapt.t, 0, 4);
    adapt.v = moved ? shade : adapt.v + (shade - adapt.v) * (1 - Math.exp(-dtE * 0.9));
    adapt.x = cp.x; adapt.z = cp.z; adapt.t = now; adapt.h = atmo.hours;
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
    this.exposure = (1 - LOOK.stop * adapt.s * (1 - adapt.r) * (1 - 0.7 * adapt.v)) * (1 + 0.7 * adapt.r * (1 - n)) * THREE.MathUtils.lerp(dayExp * (1 + LOOK.open * adapt.v), 4.4, n) * snowy;
  }
}
