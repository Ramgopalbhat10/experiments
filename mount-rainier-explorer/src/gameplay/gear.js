import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/*
 * The held gear as physical objects: turned, bevelled and slotted parts in
 * surfaces that behave like moulded plastic, anodised metal, brass, rubber, cork
 * and glass. Grain, smudges and edge wear are computed per pixel in the object's own
 * space, and everything reflects a small copy of the current sky (GearSky).
 */

const NOISE = /* glsl */ `
  varying vec3 vOP; varying float vEdge;
  float gh_(vec3 p) { p = fract(p * vec3(0.1031, 0.103, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float gn_(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(gh_(i), gh_(i + vec3(1, 0, 0)), f.x), mix(gh_(i + vec3(0, 1, 0)), gh_(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(gh_(i + vec3(0, 0, 1)), gh_(i + vec3(1, 0, 1)), f.x), mix(gh_(i + vec3(0, 1, 1)), gh_(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }
  // pebbled leatherette: distance to the nearest of a scatter of cells
  float gc_(vec3 p) { vec3 i = floor(p), f = fract(p); float d = 1.0; for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) { vec3 o = vec3(x, y, z), c = o + vec3(gh_(i + o), gh_(i + o + 17.0), gh_(i + o + 41.0)) - f; d = min(d, dot(c, c)); } return d; }
`;

/** A physical material with procedural surface detail. Lengths are metres; bump heights are in metres too. */
export function surface({ color = '#888', rough = 0.5, metal = 0, coat = 0, coatRough = 0.15, grain = 0, scale = 1400, bump = 'grain', wear = 0, wearColor = '#c9c4ba', wearMetal = 0, smudge = 0.18, mottle = 0.12, sheen = 0, ...rest } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color), roughness: rough, metalness: metal, clearcoat: coat, clearcoatRoughness: coatRough, sheen, sheenRoughness: 0.6, sheenColor: new THREE.Color('#8a93a0'), ...rest });
  const H = {
    grain: 'gn_(p * S) * 0.6 + gn_(p * S * 2.3) * 0.4',
    pebble: 'min(1.0, gc_(p * S) * 2.2)',
    brushed: 'gn_(vec3(p.x * S * 0.1, p.y * S * 2.0, p.z * S * 0.1))',
    knurl: '(abs(fract((atan(p.x, p.z) * 3.6 + p.y * 230.0)) - 0.5) + abs(fract((atan(p.x, p.z) * 3.6 - p.y * 230.0)) - 0.5))',
    weave: '(0.5 + 0.5 * sin(p.y * S * 3.0 + 1.5 * sin(p.x * S * 0.4)) * sin((p.x + p.z) * S * 3.0))',
    skin: 'min(1.0, gc_(p * S * vec3(1.0, 0.62, 1.0)) * 1.8) * 0.7 + gn_(p * vec3(300.0, 1100.0, 300.0)) * 0.5',
  }[bump];
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uGear: { value: new THREE.Vector4(grain, scale, wear, smudge) }, uWearC: { value: new THREE.Color(wearColor) }, uWearM: { value: new THREE.Vector2(wearMetal, mottle) } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aEdge; varying vec3 vOP; varying float vEdge;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vEdge = aEdge;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${NOISE}\nuniform vec4 uGear; uniform vec3 uWearC; uniform vec2 uWearM;\nfloat gearH(vec3 p) { float S = uGear.y; return (${H}) * uGear.x; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float gm_ = gn_(vOP * 90.0) * 0.6 + gn_(vOP * 310.0 + 7.0) * 0.4;
        diffuseColor.rgb *= 1.0 + (gm_ - 0.5) * 2.0 * uWearM.y;
        // edges rub through first, in chips; scratches wander across the flats
        float wz_ = smoothstep(0.38, 0.72, gn_(vOP * 75.0 + 11.0));   // only where hands and rock have been at it
        float wr_ = smoothstep(0.62, 0.8, vEdge * 0.7 + (gn_(vOP * 480.0) * 0.55 + gn_(vOP * 1500.0) * 0.45 - 0.5) * 0.8 + wz_ * 0.22) * smoothstep(0.1, 0.4, vEdge);
        float sc_ = smoothstep(0.975, 0.995, gn_(vec3(vOP.x * 700.0 + vOP.y * 160.0, vOP.y * 45.0, vOP.z * 420.0))) * 0.4;
        wr_ = clamp(max(wr_, sc_) * uGear.z, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, uWearC, wr_);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float sm_ = smoothstep(0.35, 0.75, gn_(vOP * 60.0 + 3.0) * 0.65 + gn_(vOP * 190.0) * 0.35);
        roughnessFactor = clamp(roughnessFactor + (sm_ - 0.4) * uGear.w + wr_ * 0.12, 0.04, 1.0);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, uWearM.x, wr_);')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uGear.x > 0.0) {
          vec3 dx_ = dFdx(vOP), dy_ = dFdy(vOP); float px_ = max(length(dx_), length(dy_));
          float k_ = 1.0 - smoothstep(0.35, 1.1, px_ * uGear.y);   // finer than a pixel: leave it to roughness
          float h_ = gearH(vOP); vec2 dh_ = vec2(gearH(vOP + dx_) - h_, gearH(vOP + dy_) - h_) * k_;
          vec3 sx_ = dFdx(-vViewPosition), sy_ = dFdy(-vViewPosition), r1_ = cross(sy_, normal), r2_ = cross(normal, sx_);
          float dt_ = dot(sx_, r1_);
          normal = normalize(abs(dt_) * normal - sign(dt_) * (dh_.x * r1_ + dh_.y * r2_));
        }`);
  };
  m.customProgramCacheKey = () => 'gear-' + bump;
  return m;
}

/** Clear glass: nothing but what it reflects. */
export const glass = (o = {}) => new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.03, metalness: 0, ior: 1.6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, ...o });

const edged = (g, f) => { const n = g.attributes.position.count, e = new Float32Array(n); if (f) for (let i = 0; i < n; i++) e[i] = f(i); g.setAttribute('aEdge', new THREE.BufferAttribute(e, 1)); return g; };
export const plain = (g) => edged(g);

/** Rounded box whose edges are marked for wear. */
export function box(w, h, d, r = 0.004, seg = 4) {
  const g = new RoundedBoxGeometry(w, h, d, seg, r), N = g.attributes.normal;
  return edged(g, (i) => { const m = Math.max(Math.abs(N.getX(i)), Math.abs(N.getY(i)), Math.abs(N.getZ(i))); return Math.min(1, (1 - m) * 3.6); });
}

/** A part turned on a lathe from [radius, y] points, every corner broken with a small bevel. */
export function turned(pts, { seg = 56, bevel = 0.0009 } = {}) {
  const out = [], flag = [];
  pts.forEach((p, i) => {
    const a = pts[i - 1], c = pts[i + 1];
    if (!a || !c) { out.push(new THREE.Vector2(...p)); flag.push(0); return; }
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lc = Math.hypot(c[0] - p[0], c[1] - p[1]), b = Math.min(bevel, la * 0.22, lc * 0.22);
    const at = (q, l, t) => new THREE.Vector2(p[0] + (q[0] - p[0]) / l * t, p[1] + (q[1] - p[1]) / l * t), A = at(a, la, b), C = at(c, lc, b);
    out.push(at(a, la, b * 2), A, new THREE.Vector2((A.x + C.x + p[0] * 2) / 4, (A.y + C.y + p[1] * 2) / 4), C, at(c, lc, b * 2));
    flag.push(0, 0.6, 1, 0.6, 0);
  });
  out.forEach((v) => { v.x = Math.max(v.x, 1e-5); });
  const g = new THREE.LatheGeometry(out, seg);
  return edged(g, (i) => flag[i % out.length]);
}

/** A ridged knob: `n` flutes round a cylinder with bevelled ends. */
export function knob(r, h, n = 24, depth = 0.0006) {
  const g = turned([[0, -h / 2], [r, -h / 2], [r, h / 2], [r * 0.45, h / 2], [r * 0.4, h / 2 - 0.0006], [0, h / 2 - 0.0006]], { seg: n * 6, bevel: 0.0007 }), P = g.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), z = P.getZ(i), q = Math.hypot(x, z); if (q < r * 0.8) continue;
    const k = 1 - depth * (0.5 + 0.5 * Math.cos(Math.atan2(x, z) * n)) / q; P.setX(i, x * k); P.setZ(i, z * k);
  }
  g.computeVertexNormals();
  return g;
}

const rr = (T, w, h, r, x = 0, y = 0) => { const s = new T(), a = x - w / 2, b = y - h / 2; s.moveTo(a + r, b); s.lineTo(a + w - r, b); s.quadraticCurveTo(a + w, b, a + w, b + r); s.lineTo(a + w, b + h - r); s.quadraticCurveTo(a + w, b + h, a + w - r, b + h); s.lineTo(a + r, b + h); s.quadraticCurveTo(a, b + h, a, b + h - r); s.lineTo(a, b + r); s.quadraticCurveTo(a, b, a + r, b); return s; };
/** A plate with rounded slots cut through it: holes = [[x, y, w, h, r]]. */
export function plate(w, h, d, r, holes = [], bevel = 0.0005) {
  const s = rr(THREE.Shape, w - bevel * 2, h - bevel * 2, r);
  for (const [x, y, a, b, q] of holes) s.holes.push(rr(THREE.Path, a, b, q, x, y));
  const g = new THREE.ExtrudeGeometry(s, { depth: d - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 }).translate(0, 0, bevel - d / 2), N = g.attributes.normal;
  return edged(g, (i) => { const m = Math.max(Math.abs(N.getX(i)), Math.abs(N.getY(i)), Math.abs(N.getZ(i))); return m < 0.95 && Math.abs(N.getZ(i)) > 0.2 ? 0.7 : 0; });
}

export function mesh(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  if (!geo.attributes.aEdge) plain(geo);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  m.castShadow = !mat.transparent; m.receiveShadow = true;
  return m;
}

/** What the gear reflects: the captured sky (world/skylight.js), the sun, a dark treeline and the ground, prefiltered. Rebuilt as the light changes. */
export class GearSky {
  constructor(renderer) {
    this.gpu = renderer?.isWebGPURenderer;
    this.pmrem = renderer && !renderer.soft && new THREE.PMREMGenerator(renderer);
    this.key = '';
    this.scene = new THREE.Scene();
    this.mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false,
      uniforms: { uSky: { value: new THREE.Color() }, uSun: { value: new THREE.Color() }, uDir: { value: new THREE.Vector3(0, 1, 0) }, tPano: { value: null } },
      vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `varying vec3 vD; uniform vec3 uSky, uSun, uDir; uniform sampler2D tPano;
        void main() {
          vec3 d = normalize(vD); float a = atan(d.x, d.z), s = max(0.0, dot(d, uDir));
          vec3 sky = textureLod(tPano, vec2(a * 0.15915494 + 0.5, 1.0 - acos(clamp(d.y, -1.0, 1.0)) * 0.31830989), 1.0).rgb * 3.14159;
          sky += uSun * (0.35 * pow(s, 24.0) + 26.0 * smoothstep(0.9965, 0.9985, s));
          float tree = 0.06 + 0.02 * abs(sin(a * 17.0)) + 0.04 * abs(sin(a * 7.0)) + 0.04 * sin(a * 2.0);
          vec3 gnd = (uSky * 0.35 + uSun * 0.3 * max(uDir.y, 0.0)) * vec3(0.32, 0.27, 0.17);
          vec3 c = mix(uSky * 0.1 + uSun * 0.012, sky, smoothstep(tree - 0.035, tree + 0.035, d.y));
          gl_FragColor = vec4(mix(gnd, c, smoothstep(-0.04, 0.0, d.y)), 1.0);
        }`,
    });
    this.scene.add(new THREE.Mesh(new THREE.SphereGeometry(5, 48, 32), this.mat));
  }

  update(target, sky, sun, dir) {
    if (!this.pmrem) return;
    const q = (v, k) => Math.round(v * k), key = [sky.r, sky.g, sky.b, sun.r, sun.g, sun.b].map((v) => Math.round(Math.log2(v + 0.01) * 5)).join() + [dir.x, dir.y, dir.z].map((v) => q(v, 14)).join();
    if (key === this.key) return;
    this.key = key;
    const u = this.mat.uniforms;
    u.tPano.value = this.pano;
    u.uSky.value.copy(sky); u.uSun.value.copy(sun); u.uDir.value.copy(dir).normalize();
    const rt = this.pmrem.fromScene(this.scene, 0, 0.1, 20);
    this.rt?.dispose();
    this.rt = rt;
    (this.gpu ? target.userData : target).environment = rt.texture;   // (see gpu/program.js)
  }
}
