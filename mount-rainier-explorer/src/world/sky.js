import * as THREE from 'three';
import { mosaicTexture } from './mosaic.js';
import { ATMO_PARS, NOISE_GLSL } from '../shaders/common.glsl.js';

/** Cirrus at 9 km, laid over the sky's colour in direction d: ice fibres combed out along the high wind, in loose streets. */
export const CIRRUS_GLSL = /* glsl */ `
uniform float uCirrus; uniform vec3 uShift;
uniform sampler2D uNoise;
uniform vec3 uLightColor, uAmbient;
vec3 cirrus(vec3 col, vec3 d) {
  if (uCirrus <= 0.0 || d.y <= 0.01) return col;
  vec2 q = d.xz / (d.y + 0.05) * 9.0 + vec2(uTime * 0.012, uTime * 0.004);
  float ca_ = cos(uShift.z), sa_ = sin(uShift.z);
  q = mat2(ca_, sa_, -sa_, ca_) * q + uShift.xy;
  // the fibres sweep and hook as the wind shears them, and break off in tufts
  vec2 w = texture2D(uNoise, q / 95.0).rg - 0.5, w2 = texture2D(uNoise, q / 260.0 + 0.4).ba - 0.5;
  q += w2 * 11.0 + w * 2.0;
  float fib = texture2D(uNoise, vec2(q.x / 90.0, q.y / 24.0) + w * 0.12).b * 0.5
            + texture2D(uNoise, vec2(q.x / 34.0, q.y / 8.5) + w * 0.2 + 0.3).a * 0.32
            + texture2D(uNoise, vec2(q.x / 13.0, q.y / 3.1) + w * 0.3 + 0.7).r * 0.18;
  float street = smoothstep(0.44, 0.88, texture2D(uNoise, q / 230.0 + vec2(0.13, 0.58)).g);
  float a = smoothstep(0.42, 0.95, fib) * street * smoothstep(0.015, 0.16, d.y) * uCirrus;
  a *= a * 0.4 + 0.6;
  float fwd = pow(max(dot(d, uSunDir), 0.0), 12.0);
  vec3 ice = (uLightColor * (0.42 + 1.6 * fwd) + uAmbient * 0.9) * 0.31830989;
  return mix(col, max(col, ice), a * 0.44 * (1.0 - 0.75 * uNight));
}
`;

/** Sky dome: the physically based sky, the sun's and moon's discs, the Milky Way. */
export class Sky {
  constructor(atmo) {
    const geo = new THREE.SphereGeometry(1, 48, 24);
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...atmo.uniforms, uPaintClouds: { value: 0 }, uNoise: { value: mosaicTexture() }, uCirrus: { value: 1 }, uShift: { value: new THREE.Vector3(0, 0, 0) }, uGalPole: { value: new THREE.Vector3(0, 1, 0) }, uGalCenter: { value: new THREE.Vector3(1, 0, 0) } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        ${NOISE_GLSL}
        ${ATMO_PARS}
        ${CIRRUS_GLSL}
        uniform float uStars, uPaintClouds;
        uniform vec3 uGalPole, uGalCenter, uSunDisk;
        varying vec3 vDir;
        void main() {
          #include <logdepthbuf_fragment>
          vec3 d = normalize(vDir);
          vec3 col = skyColor(d);
          col = cirrus(col, d);
          // the sun's disc, limb-darkened; the moon's by night
          float sd = dot(d, uSunDir);
          const float SUN_R = 0.0068;
          if (sd > cos(SUN_R)) {
            float x = clamp(length(cross(d, uSunDir)) / SUN_R, 0.0, 1.0);
            float limb = 1.0 - 0.6 * (1.0 - sqrt(1.0 - x * x));
            col += uSunDisk * limb * smoothstep(1.0, 0.85, x) * (1.0 - uNight);
          }
          vec3 moonDir = normalize(vec3(-uSunDir.x, max(0.35, -uSunDir.y), -uSunDir.z));
          float md = smoothstep(0.99965, 0.9998, dot(d, moonDir));
          col = mix(col, vec3(0.9, 0.92, 1.0), md * uNight);
          // Milky Way along the real galactic plane (stars themselves are points)
          if (uStars > 0.0 && d.y > -0.05) {
            float lat = dot(d, uGalPole);
            float toCore = 0.5 + 0.5 * dot(d, uGalCenter), bulge = pow(toCore, 5.0);
            // galactic longitude, so the dust lanes run along the band (no seam overhead)
            vec3 gE = normalize(cross(uGalPole, uGalCenter));
            float lon = atan(dot(d, gE), dot(d, uGalCenter));
            // unresolved suns: a bright spine in a wide faint glow, a dark rift wandering down it, the finest stars just showing
            float glow = exp(-lat * lat * mix(110.0, 34.0, bulge)) * (0.45 + 0.9 * bulge) + 0.32 * exp(-lat * lat * 11.0);
            float clouds = fbm5(vec2(lon * 2.6 + 1.7, lat * 6.5)), fine = fbm3(vec2(lon * 11.0, lat * 21.0) + 7.0);
            float rift = lat - 0.05 * (fbm3(vec2(lon * 2.2, 3.0)) - 0.5);
            float dust = smoothstep(0.34, 0.66, fbm5(vec2(lon * 3.4, rift * 13.0) + 5.0) + 0.2 * (fine - 0.5)) * exp(-rift * rift * 170.0);
            float suns = 0.8 + 0.4 * vnoise3(d * 420.0) * vnoise3(d * 230.0 + 9.0) * 2.0;
            vec3 mw = mix(vec3(0.021, 0.026, 0.040), vec3(0.046, 0.039, 0.033), clamp(bulge * 1.2 + 0.3 * clouds, 0.0, 1.0)) * glow * (0.35 + 1.2 * clouds) * (0.75 + 0.5 * fine) * (1.0 - 0.8 * dust) * suns;
            col += mw * uStars * smoothstep(-0.05, 0.2, d.y);
          }
          // Firewatch clouds: flat, posterised shapes with a lit rim toward the sun
          if (uPaintClouds > 0.0 && d.y > -0.02) {
            vec2 cp = d.xz / (d.y + 0.14);
            vec2 drift = vec2(uTime * 0.003, uTime * 0.001);
            float n = fbm5(vec2(cp.x * 0.9, cp.y * 2.2) + drift) * 0.75 + fbm3(cp * 0.4 + 5.0) * 0.4;
            float band = smoothstep(-0.02, 0.1, d.y) * (1.0 - smoothstep(0.25, 0.65, d.y));
            float shape = smoothstep(0.5, 0.74, n * band + (1.0 - band) * 0.2);
            vec2 sun2 = normalize(uSunDir.xz + 1e-4);
            float n2 = fbm5(vec2(cp.x * 0.9, cp.y * 2.2) + drift - sun2 * 0.06) * 0.75 + fbm3((cp - sun2 * 0.06) * 0.4 + 5.0) * 0.4;
            float rim = shape * (1.0 - smoothstep(0.5, 0.74, n2 * band + (1.0 - band) * 0.2));
            float toSun = pow(max(dot(d, uSunDir), 0.0), 2.0);
            vec3 shade = mix(uZenith * 0.75 + uHorizon * 0.25, uHorizon * 0.9, 0.35 + 0.3 * toSun);
            vec3 lit = mix(uHorizon * 1.2, uSunColor * 1.6 + uHorizon * 0.4, 0.4 + 0.6 * toSun);
            // soft, thick cloud: darker cores, bright sun-facing edges, silver lining near the sun
            float thick = smoothstep(0.55, 0.85, n);
            vec3 cloudCol = mix(shade, lit, clamp(rim * 1.3 + (1.0 - thick) * 0.35, 0.0, 1.0));
            cloudCol *= 1.0 - thick * 0.22;
            cloudCol += uSunColor * pow(max(dot(d, uSunDir), 0.0), 8.0) * (1.0 - thick) * 0.5 * (1.0 - uNight);
            cloudCol = mix(cloudCol, uZenith * 0.5 + vec3(0.02, 0.02, 0.04), uNight * 0.85);
            col = mix(col, cloudCol, shape * 0.88);
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.scale.setScalar(120000);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = 'sky';
  }

  update(camera, stars) {
    this.mesh.position.copy(camera.position);
    if (stars) {
      this.material.uniforms.uGalPole.value.copy(stars.galPole);
      this.material.uniforms.uGalCenter.value.copy(stars.galCenter);
    }
  }
}
