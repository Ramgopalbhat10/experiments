import * as THREE from 'three';
import { ATMO_PARS, NOISE_GLSL } from '../shaders/common.glsl.js';
import { CIRRUS_GLSL } from './sky.js';

/*
 * Image-based light. The game's own sky is the HDR image: a photographed one would be right for a
 * single hour of a single day, and this sun moves. The sky, its cirrus, the horizon haze and the
 * sunlit ground below are captured into a small panorama, which is filtered into an atlas of seven
 * bands (128 x 64 each, a full turn wide, so wrapping round needs no seam):
 *
 *   0..5   what a surface of roughness 0.1 .. 1 mirrors (GGX, split sum)
 *   6      the light that falls on a surface facing each way (diffuse irradiance / pi)
 *
 * The sun itself is left out: it is a light with a shadow, and its highlight is worked out exactly.
 * One band is refreshed per frame, and only while the light is changing.
 */
const W = 128, H = 64, BANDS = 7;

const PANO = /* glsl */ `
  const float SL_PI = 3.14159265;
  vec3 slDir(vec2 uv) { float a = (uv.x - 0.5) * 2.0 * SL_PI, t = (1.0 - uv.y) * SL_PI; return vec3(sin(t) * sin(a), cos(t), sin(t) * cos(a)); }
  vec2 slUV(vec3 d) { return vec2(atan(d.x, d.z) / (2.0 * SL_PI) + 0.5, 1.0 - acos(clamp(d.y, -1.0, 1.0)) / SL_PI); }`;

/** For materials: skyMirror(direction, roughness) and skyFrom(normal). */
export const SKYLIGHT_GLSL = /* glsl */ `
  uniform sampler2D uSkyLight;
  // (the panorama's u, without the jump in its derivatives where it closes: there is only one level)
  vec3 slBand(vec3 d, float band) {
    vec2 uv = vec2(atan(d.x, d.z) * 0.15915494 + 0.5, 1.0 - acos(clamp(d.y, -1.0, 1.0)) * 0.31830989);
    return textureLod(uSkyLight, vec2(uv.x, (band + clamp(uv.y, ${(0.5 / H).toFixed(6)}, ${(1 - 0.5 / H).toFixed(6)})) / ${BANDS}.0), 0.0).rgb;
  }
  vec3 skyMirror(vec3 d, float rough) {
    float l = clamp((rough - 0.1) / 0.18, 0.0, 5.0), a = floor(l);
    return mix(slBand(d, a), slBand(d, min(a + 1.0, 5.0)), l - a);
  }
  vec3 skyFrom(vec3 n) { return slBand(n, 6.0); }`;

export class SkyLight {
  /** What materials and passes share, to be in place before any material is made. */
  static declare(uniforms) {
    Object.assign(uniforms, {
      uSkyLight: { value: null }, uSeed: { value: 0 },
      uPast: { value: null }, uPastZ: { value: null }, uPastVP: { value: new THREE.Matrix4() }, uMirror: { value: 0 },   // shaders/mirror.glsl.js
    });
  }

  constructor(renderer, atmo, sky) {
    Object.assign(this, { renderer, atmo });
    const hdr = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    this.pano = new THREE.WebGLRenderTarget(W * 2, H * 2, { ...hdr, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.atlas = new THREE.WebGLRenderTarget(W, H * BANDS, hdr);
    this.pano.texture.wrapS = this.atlas.texture.wrapS = THREE.RepeatWrapping;
    this.ground = { value: new THREE.Color() };
    atmo.uniforms.uSkyLight.value = this.atlas.texture;
    const vs = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    const pass = (uniforms, fragmentShader, vertexShader = vs) => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false });
    this.capture = pass({ ...sky.material.uniforms, uGround: this.ground }, /* glsl */ `
      ${NOISE_GLSL}
      ${ATMO_PARS}
      ${CIRRUS_GLSL}
      ${PANO}
      uniform vec3 uGround;
      varying vec2 vUv;
      void main() {
        vec3 d = slDir(vUv);
        vec3 up = normalize(vec3(d.x, max(d.y, 0.012), d.z));
        vec3 c = cirrus(skyColor(up), up);
        // below the horizon: the lit ground, paling into the haze far off
        // (alpha: how much of this is ground)
        float g = smoothstep(0.01, -0.03, d.y), far = exp(d.y * 9.0) * 0.6;
        c = mix(c, mix(uGround, c * 0.55, far), g);
        gl_FragColor = vec4(min(c, vec3(200.0)), g * (1.0 - far));
      }`);
    this.filter = pass({ tPano: { value: this.pano.texture }, uBand: { value: 0 }, uWant: { value: new THREE.Vector3() }, uNight: { value: 0 } }, /* glsl */ `
      uniform sampler2D tPano; uniform float uBand, uNight;
      varying vec2 vUv; varying vec3 vGain;
      ${PANO}
      void main() {
        vec3 N = slDir(vUv), T = normalize(cross(abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), N)), B = cross(N, T);
        bool even = uBand > 5.5;                       // cosine weighted: light falling on a surface
        float r = 0.1 + 0.18 * uBand, a = r * r;
        vec3 sum = vec3(0.0), low = vec3(0.0); float w = 0.0;
        const int S = 48;
        for (int i = 0; i < S; i++) {
          vec2 x = vec2((float(i) + 0.5) / float(S), fract(float(i) * 0.61803399));
          float ph = 2.0 * SL_PI * x.y, ct, pdf; vec3 L; float nl;
          if (even) {
            ct = sqrt(1.0 - x.x); float st = sqrt(x.x);
            L = T * (cos(ph) * st) + B * (sin(ph) * st) + N * ct; nl = 1.0; pdf = ct / SL_PI;
          } else {
            ct = sqrt((1.0 - x.x) / (1.0 + (a * a - 1.0) * x.x)); float st = sqrt(1.0 - ct * ct);
            vec3 Hv = T * (cos(ph) * st) + B * (sin(ph) * st) + N * ct;
            L = reflect(-N, Hv); nl = dot(N, L); float q = ct * ct * (a * a - 1.0) + 1.0; pdf = a * a / (SL_PI * q * q) * 0.25;
          }
          if (nl <= 0.0) continue;
          // each sample reads the picture at a sharpness that matches the patch of sky it stands for
          float lod = clamp(0.5 * log2(${(W * 2 * H * 2).toFixed(1)} / (4.0 * SL_PI) / (float(S) * max(pdf, 1e-4))) + 1.0, 0.0, 7.0);
          vec4 p = textureLod(tPano, slUV(L), lod);
          sum += p.rgb * ((1.0 - p.a) * nl); low += p.rgb * (p.a * nl); w += nl;
        }
        sum /= max(w, 1e-4);
        // a mirror shows the sky as it is; the light it gives a rough surface is what the game's shade is tuned to:
        // paler, because snowfields and clouds send back light too
        float k = even ? 1.0 : smoothstep(0.1, 1.0, r);
        sum = mix(sum, dot(sum, vec3(0.2126, 0.7152, 0.0722)) * vec3(1.02, 1.0, 0.98), 0.72 * (1.0 - uNight) * k) * mix(vec3(1.0), vGain, k);
        gl_FragColor = vec4(sum + low / max(w, 1e-4), 1.0);   // (the ground's light is given as it should be)
      }`, /* glsl */ `
      // how far the panorama's own light on level ground is from what is wanted there
      uniform sampler2D tPano; uniform vec3 uWant; uniform float uNight;
      varying vec2 vUv; varying vec3 vGain;
      ${PANO}
      void main() {
        vec3 e = vec3(0.0);
        for (int i = 0; i < 64; i++) {
          float x = (float(i) + 0.5) / 64.0, a = 6.2831853 * fract(float(i) * 0.61803399);
          e += textureLod(tPano, slUV(vec3(cos(a) * sqrt(x), sqrt(1.0 - x), sin(a) * sqrt(x))), 3.0).rgb / 64.0;
        }
        const vec3 L = vec3(0.2126, 0.7152, 0.0722);
        // by day one factor, by night each colour its own
        vGain = clamp(mix(vec3(dot(uWant, L) / max(dot(e, L), 1e-5)), uWant / max(e, 1e-5), uNight), 0.0, 12.0);
        vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0);
      }`);
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this.quad = new THREE.Mesh(tri, this.capture);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.last = null;
    this.band = BANDS;
  }

  /**
   * After the day's light is set. hemi: its tuned sky and ground light, which the panorama's
   * is scaled to meet for level ground: this decides where light comes from and that how much there is.
   * all: refresh everything now.
   */
  update(hemi, all = false) {
    const u = this.atmo.uniforms, n = u.uNight.value, S = hemi.color, G = hemi.groundColor;
    const now = [S.r, S.g, S.b, G.r, G.g, G.b, u.uSunDir.value.x * 3, u.uSunDir.value.y * 3, u.uSunDir.value.z * 3];
    const moved = !this.last || now.some((v, i) => Math.abs(v - this.last[i]) > 0.012 * (Math.abs(this.last[i]) + (i > 5 ? 0.6 : 0.002)));
    if (moved && (all || this.band >= BANDS)) { this.last = now; this.band = -1; }
    if (this.band >= BANDS) return;
    const r = this.renderer, rt = r.getRenderTarget(), ac = r.autoClear;
    r.autoClear = false;
    do {
      if (this.band < 0) {
        const f = this.filter.uniforms;
        f.uWant.value.set(S.r, S.g, S.b).multiplyScalar(1 / Math.PI);
        f.uNight.value = n;
        this.ground.value.copy(G).multiplyScalar(1 / Math.PI);
        this.quad.material = this.capture;
        r.setRenderTarget(this.pano);
      } else {
        this.quad.material = this.filter;
        this.filter.uniforms.uBand.value = this.band;
        this.atlas.viewport.set(0, this.band * H, W, H);
        r.setRenderTarget(this.atlas);
      }
      r.render(this.scene, this.cam);
      this.band++;
    } while (all && this.band < BANDS);
    r.setRenderTarget(rt);
    r.autoClear = ac;
  }
}
