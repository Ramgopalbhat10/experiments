import * as THREE from 'three';
import { lambert } from '../world/materials.js';
import { boulderGeometry } from '../world/foliage.js';
import { NOISE_GLSL } from '../shaders/common.glsl.js';

/*
 * What stands in a camp: tent, fire, logs to sit on, stove. Stones and wood are the scans the forest is
 * made of; the tent is cloth pulled over two crossed poles, and the flames are marched through as a volume.
 */

const X = new THREE.Vector3(1, 0, 0);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const part = (props, asset, i = 0, lod = 0) => { const p = props?.byAsset?.[asset]?.[i]; return p && (p.lods[lod] || p.lods[0]); };
/** The scan's own maps, for a material that does more than the shared one. */
const maps = (props, asset) => { const m = props.material(asset); return { map: m.map, normalMap: m.normalMap, normalScale: m.normalScale }; };

function crowd(geo, mat, list) {
  const m = new THREE.InstancedMesh(geo, mat, list.length), d = new THREE.Object3D();
  list.forEach(({ p, q, r, s }, i) => {
    d.position.copy(p); if (q) d.quaternion.copy(q); else d.rotation.set(...r);
    d.scale.set(...s); d.updateMatrix(); m.setMatrixAt(i, d.matrix);
  });
  m.computeBoundingSphere();
  return m;
}

/* ---- tent ------------------------------------------------------------------ */

const HX = 1.2, HZ = 0.95, H = 1.12;

/**
 * Cloth over two poles that cross at the top. Each side is a sheet stretched between two poles: straight
 * between them, dipping a little, with the front drawn out into a porch. uv = across, up; aSide = 0 front.
 */
function domeGeometry({ k = 1, porch = 0, hem = 0.05, nu = 26, nv = 22 }) {
  const P = [], U = [], S = [], I = [];
  const corner = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  for (let s = 0; s < 4; s++) {
    const a = corner[s], b = corner[(s + 1) % 4], base = P.length / 3, nx = (a[0] + b[0]) / 2, nz = (a[1] + b[1]) / 2;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, mid = 4 * u * (1 - u);
      const lift = hem + 0.075 * mid * (hem > 0 ? 1 : 0);      // the hem is cut in a curve between the pegs
      const v = j / nv, f = (lift + v * (Math.PI / 2 - lift));
      const c = Math.pow(Math.cos(f), 0.8), y = H * Math.pow(Math.sin(f), 0.92);
      const sag = -0.055 * mid * Math.sin(2 * f), low = 1 - y / H;
      // creases run up from where the pegs pull
      const pull = 0.006 * Math.exp(-u * 9) * Math.sin(v * 55) + 0.006 * Math.exp(-(1 - u) * 9) * Math.sin(v * 49 + 1) + 0.004 * mid * Math.sin(u * 31 + v * 7) * low;
      const out = (s === 0 ? porch * Math.pow(low, 1.15) * Math.pow(mid, 0.75) : 0) + sag + pull;
      P.push((HX * c * (a[0] + (b[0] - a[0]) * u) + nx * out) * k, y * k, (HZ * c * (a[1] + (b[1] - a[1]) * u) + nz * out) * k);
      U.push(u, v); S.push(s);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const q = base + j * (nu + 1) + i; I.push(q, q + 1, q + nu + 1, q + 1, q + nu + 2, q + nu + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(S, 1));
  g.setIndex(I); g.computeVertexNormals();
  return g;
}

export function buildTent(A) {
  const tent = new THREE.Group();
  const cloth = (key, colour) => lambert(A, { side: THREE.DoubleSide }, {
    key: `tent-${key}`, rough: 0.5,
    vertexPars: 'attribute float aSide; varying vec4 vCloth; varying vec3 vIn;',
    vertexBegin: 'vCloth = vec4(uv, aSide, position.y); vIn = position;',
    fragmentPars: 'varying vec4 vCloth; varying vec3 vIn; uniform vec3 uLightColor;',
    colorFragment: colour,
    normalFragment: /* glsl */ `{
      // ripstop: a fine raised grid, gone before it is smaller than a pixel
      vec2 rq_ = vec2(dot(vIn.xz, vec2(1.0)), vIn.y) * 130.0, rw_ = fwidth(rq_);
      vec2 rg_ = smoothstep(vec2(0.36), vec2(0.5), abs(fract(rq_) - 0.5)) * (1.0 - smoothstep(0.15, 0.5, max(rw_.x, rw_.y)));
      normal = normalize(normal + 0.12 * vec3(rg_.x - 0.1, rg_.y - 0.1, 0.0));
    }`,
    lightsEnd: /* glsl */ `{
      // thin cloth: the sun behind it shows through, and by night so does the lantern inside
      vec3 cn_ = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * uLightColor * max(-dot(cn_, uSunDir), 0.0) * terrainShadowAt(vWorldPos) * 0.09;
      vec3 lp_ = vIn - vec3(0.1, 0.42, 0.0);
      reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.0, 0.6, 0.27) * uNight * ${key === 'fly' ? '0.17' : '0.34'} / (0.22 + dot(lp_, lp_));
    }`,
  });
  const fly = new THREE.Mesh(domeGeometry({ porch: 0.62 }), cloth('fly', /* glsl */ `{
    float u_ = vCloth.x, y_ = vCloth.w;
    // the porch door is unzipped and tied back on one side
    float dw_ = 0.31 * sqrt(max(0.0, 1.0 - pow(y_ / 0.78, 2.2)));
    if (vCloth.z < 0.5 && u_ > 0.5 && u_ < 0.5 + dw_ && y_ < 0.78) discard;
    vec3 c_ = mix(vec3(0.50, 0.125, 0.022), vec3(0.42, 0.095, 0.018), step(0.5, fract(vCloth.z * 0.5)));
    float ed_ = min(u_, 1.0 - u_);
    c_ = mix(vec3(0.16, 0.17, 0.165), c_, smoothstep(0.011, 0.015, ed_));                       // taped seams along the poles
    c_ = mix(c_, vec3(0.13, 0.14, 0.135), 1.0 - smoothstep(0.012, 0.018, vCloth.y));           // bound hem
    if (vCloth.z < 0.5) c_ = mix(c_, vec3(0.05), (1.0 - smoothstep(0.004, 0.007, abs(abs(u_ - 0.5 - 0.5 * dw_) - 0.5 * dw_))) * step(y_, 0.79));   // zip
    // dust and splashed soil along the bottom
    float dirt_ = (1.0 - smoothstep(0.0, 0.3, y_)) * smoothstep(0.35, 0.7, vnoise(vWorldPos.xz * 9.0 + y_ * 14.0));
    c_ = mix(c_, vec3(0.16, 0.12, 0.08), dirt_ * 0.4);
    diffuseColor.rgb = c_ * (0.92 + 0.16 * vnoise(vIn.xy * 5.0 + vIn.z * 3.0));
  }`));
  const inner = new THREE.Mesh(domeGeometry({ k: 0.9, hem: 0 }), cloth('inner', /* glsl */ `{
    float net_ = vCloth.z < 0.5 && abs(vCloth.x - 0.55) < 0.36 && vCloth.w > 0.14 && vCloth.w < 0.8 ? 1.0 : 0.0;
    vec3 c_ = vCloth.w < 0.14 ? vec3(0.07, 0.075, 0.08) : vec3(0.42, 0.41, 0.38);
    diffuseColor.rgb = mix(c_, vec3(0.075, 0.075, 0.08), net_ * 0.8);
  }`));
  tent.add(inner, fly);
  // the open half of the door, rolled and tied
  const roll = new THREE.CatmullRomCurve3([V(0.03, 0.8, 0.72), V(0.3, 0.6, 0.97), V(0.5, 0.36, 1.13), V(0.6, 0.12, 1.2)]);
  const cord = lambert(A, { color: 0xb9b4a4 }, { key: 'cord' }), steel = lambert(A, { color: 0x8f9396 }, { key: 'peg', rough: 0.3, sheen: 3 });
  tent.add(new THREE.Mesh(new THREE.TubeGeometry(roll, 24, 0.035, 9), lambert(A, { color: new THREE.Color(0.40, 0.095, 0.018) }, { key: 'roll', rough: 0.55 })));
  // guy lines and pegs
  const peg = (x, z) => { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.004, 0.16, 6), steel); p.position.set(x, 0.05, z); p.rotation.set(-Math.sign(z) * 0.4, 0, Math.sign(x) * 0.4); tent.add(p); };
  for (const [x, z] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
    const a = V(x * HX * 0.79, H * 0.62, z * HZ * 0.79), b = V(x * 1.95, 0.05, z * 1.6), d = b.clone().sub(a);
    const line = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, d.length(), 5), cord);
    line.position.copy(a).addScaledVector(d, 0.5); line.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
    tent.add(line); peg(b.x, b.z); peg(x * HX * 1.03, z * HZ * 1.03);
  }
  return tent;
}

/* ---- fire ------------------------------------------------------------------ */

const EMBER_GLSL = /* glsl */ `
uniform vec4 uFire;   // where the fire is, and how strongly it burns
float emberAt(vec3 p) {
  float pulse_ = 0.75 + 0.25 * sin(uTime * 1.7 + vnoise3(p * 7.0) * 9.0);
  float n_ = vnoise3(p * 34.0) * 0.6 + vnoise3(p * 83.0) * 0.4;
  return smoothstep(0.5, 0.72, n_ + 0.12 * sin(uTime * 0.9 + p.x * 21.0 + p.z * 17.0)) * pulse_ * uFire.w;
}`;

export function buildFireRing(A, props, uFire) {
  const ring = new THREE.Group(), uniforms = { uFire }, rnd = ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(91);
  // --- stones, blackened on the side that faces the fire
  const soot = /* glsl */ `{
    float l_ = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
    diffuseColor.rgb = mix(vec3(l_) * vec3(1.02, 1.0, 0.97), diffuseColor.rgb, 0.4);
    float in_ = 1.0 - smoothstep(0.5, 0.86, length(vWorldPos.xz - uFire.xz) + (vnoise3(vWorldPos * 11.0) - 0.5) * 0.25);
    diffuseColor.rgb *= mix(1.0, 0.13, in_);
    gRough = mix(gRough, 0.95, in_);
  }`;
  const stoneMat = lambert(A, props ? maps(props, 'rock_moss_set_01') : { vertexColors: true }, { key: 'campstone', uniforms, fragmentPars: 'uniform vec4 uFire;', colorFragment: soot });
  const kinds = [[], [], []], N = 13;
  for (let i = 0; i < N; i++) {
    const a = (i + (rnd() - 0.5) * 0.35) / N * Math.PI * 2, w = 0.26 + rnd() * 0.12, r = 0.78 + rnd() * 0.05;
    kinds[i % 3].push({ p: V(Math.cos(a) * r, 0.03 + rnd() * 0.03, Math.sin(a) * r), r: [(rnd() - 0.5) * 0.6, -a + (rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.6], w });
  }
  kinds.forEach((list, k) => {
    const g = part(props, 'rock_moss_set_01', [1, 3, 4][k], 1) || boulderGeometry(13 + k);
    g.computeBoundingBox(); const s = g.boundingBox.getSize(V(0, 0, 0)), m = Math.max(s.x, s.y, s.z);
    ring.add(crowd(g, stoneMat, list.map((o) => ({ ...o, s: [o.w / m, o.w / m * 1.15, o.w / m] }))));
  });
  // --- ash, charcoal and live coals
  const ash = new THREE.Mesh(new THREE.LatheGeometry([[0.001, 0.075], [0.18, 0.068], [0.36, 0.045], [0.54, 0.018], [0.7, -0.03]].reverse().map(([x, y]) => new THREE.Vector2(x, y)), 40), lambert(A, { side: THREE.DoubleSide }, {
    key: 'ash', rough: 0.95, uniforms, fragmentPars: EMBER_GLSL,
    colorFragment: /* glsl */ `
      float ar_ = length(vWorldPos.xz - uFire.xz), an_ = vnoise(vWorldPos.xz * 23.0) * 0.6 + vnoise(vWorldPos.xz * 71.0) * 0.4;
      diffuseColor.rgb = mix(vec3(0.02, 0.018, 0.017), vec3(0.25, 0.235, 0.22), smoothstep(0.42, 0.72, an_ + 0.16 - ar_ * 0.5));`,
    normalFragment: 'normal = normalize(normal + vec3(vnoise(vWorldPos.xz * 60.0) - 0.5, 0.0, vnoise(vWorldPos.zx * 60.0) - 0.5) * 0.9);',
    lightsEnd: 'reflectedLight.indirectDiffuse += vec3(1.0, 0.16, 0.018) * 5.0 * emberAt(vWorldPos * 0.8) * (1.0 - smoothstep(0.16, 0.42, ar_));',
  }));
  ash.userData.flat = true;
  ring.add(ash);
  // --- wood: leaning together over the coals, burnt where they meet
  const logGeo = part(props, 'dead_tree_trunk', 0, 1) || new THREE.CylinderGeometry(0.14, 0.14, 3, 8).rotateZ(Math.PI / 2);
  const wood = lambert(A, props ? maps(props, 'dead_tree_trunk') : { color: 0x5a3a24 }, {
    key: 'firewood', uniforms, fragmentPars: EMBER_GLSL,
    colorFragment: /* glsl */ `
      float fd_ = length((vWorldPos - uFire.xyz - vec3(0.0, 0.16, 0.0)) * vec3(1.0, 0.8, 1.0)) + (vnoise3(vWorldPos * 16.0) - 0.5) * 0.16;
      float ch_ = 1.0 - smoothstep(0.17, 0.4, fd_);
      // charcoal: black, crazed into blocks, with ash on the ridges
      diffuseColor.rgb = mix(diffuseColor.rgb * 1.15, mix(vec3(0.012, 0.011, 0.011), vec3(0.17), smoothstep(0.62, 0.85, vnoise3(vWorldPos * 47.0)) * 0.6), ch_);
      gRough = mix(gRough, 0.7, ch_);`,
    lightsEnd: 'reflectedLight.indirectDiffuse += vec3(1.0, 0.17, 0.02) * 6.0 * emberAt(vWorldPos) * ch_ * ch_;',
  });
  const sticks = [];
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2 + rnd() * 0.4, foot = 0.4 + rnd() * 0.08, len = 0.62 + rnd() * 0.16;
    const f = V(Math.cos(a) * foot, 0.03, Math.sin(a) * foot), t = V(-Math.cos(a) * 0.06 + (rnd() - 0.5) * 0.08, 0.4 + rnd() * 0.08, -Math.sin(a) * 0.06 + (rnd() - 0.5) * 0.08), d = t.clone().sub(f).normalize();
    sticks.push({ p: f.clone().addScaledVector(d, len * 0.5), q: new THREE.Quaternion().setFromUnitVectors(X, d).multiply(new THREE.Quaternion().setFromAxisAngle(X, rnd() * 6)), s: [len / 3.04, 0.27 + rnd() * 0.12, 0.27 + rnd() * 0.12] });
  }
  for (const [a, x, z] of [[0.5, 0.05, 0.12], [2.2, -0.08, -0.1]]) sticks.push({ p: V(x, 0.1, z), r: [1, a, 0.06], s: [0.6 / 3.04, 0.36, 0.36] });
  ring.add(crowd(logGeo, wood, sticks));
  return ring;
}

/** Flames: hot gas torn upward, marched through inside a box. */
export function buildFlames(A, uFire) {
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: A.uniforms.uTime, uNight: A.uniforms.uNight, uFire },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vP, vC;
      void main() {
        vP = position;
        vC = transpose(mat3(modelMatrix)) * (cameraPosition - modelMatrix[3].xyz);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      ${NOISE_GLSL}
      uniform float uTime, uNight;
      uniform vec4 uFire;
      varying vec3 vP, vC;
      const float TOP = 1.45, RAD = 0.42;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 rd = normalize(vP - vC);
        vec3 b0 = (vec3(-RAD, 0.0, -RAD) - vP) / rd, b1 = (vec3(RAD, TOP, RAD) - vP) / rd, bf = max(b0, b1);
        float far = min(min(bf.x, bf.y), bf.z), dt = far / 18.0;
        float t = dt * hash12(gl_FragCoord.xy + fract(uTime) * 61.0);
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 18; i++) {
          vec3 p = vP + rd * t;
          t += dt;
          float y = p.y / TOP;
          // the column sways as a whole, more the higher it gets
          vec2 c = p.xz - vec2(sin(uTime * 2.3 + p.y * 2.6), cos(uTime * 1.9 + p.y * 3.1)) * 0.075 * y;
          float r = length(c);
          // tongues: drawn out along the flow, each reaching its own height and pinching off
          vec3 q = vec3(c.x * 8.5, p.y * 2.1 - uTime * 2.7, c.y * 8.5);
          q.xz += (vnoise3(q * 0.7 + 9.0) - 0.5) * 1.5 * y;
          float n = vnoise3(q) * 0.64 + vnoise3(q * vec3(2.2, 2.0, 2.2) + vec3(0.0, -uTime * 1.7, 7.0)) * 0.36;
          float body = 1.0 - r / (0.06 + 0.27 * pow(max(1.0 - y, 0.0), 0.6) * smoothstep(-0.05, 0.14, y));
          float d = body * 0.85 + (n - 0.52) * (1.9 + 2.6 * y) - y * 0.95;
          float heat = clamp(d, 0.0, 1.0);
          // thin sheets burn at their edge: brightest just inside it, and the heart of the fire is clear
          float sheet = smoothstep(0.0, 0.12, d) * (1.0 - 0.72 * smoothstep(0.25, 0.8, d) * (1.0 - y));
          vec3 col = mix(vec3(1.0, 0.13, 0.012), vec3(1.0, 0.42, 0.085), smoothstep(0.04, 0.3, heat));
          col = mix(col, vec3(1.0, 0.68, 0.27), smoothstep(0.3, 0.75, heat));
          sum += col * sheet * (1.0 - smoothstep(0.4, 0.92, y)) * smoothstep(0.0, 0.1, y + 0.02) * dt;
        }
        gl_FragColor = vec4(sum * mix(2.6, 3.4, uNight) * uFire.w, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.84, 1.45, 0.84).translate(0, 0.725, 0), material);
  m.position.y = 0.06;
  m.renderOrder = 11;   // over the water and mist behind it
  return m;
}

/* ---- the rest ---------------------------------------------------------------- */

const lathe = (points, seg, mat) => new THREE.Mesh(new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), seg), mat);

/** Two lengths of a fallen trunk to sit on, and a heap of dry branches for the fire: each a thing of its own, to be set on the ground. */
export function buildSeats(A, props) {
  const geo = part(props, 'dead_tree_trunk', 0, 0) || new THREE.CylinderGeometry(0.14, 0.14, 3, 9).rotateZ(Math.PI / 2);
  const mat = props ? props.material('dead_tree_trunk') : lambert(A, { color: 0x4a2e1c }, { key: 'camp' });
  const out = [[0.1, 1.95, 0.1, 0.3, 0.6, 1.25], [2.15, -0.7, 1.4, 2.1, 0.52, 1.35]].map(([x, z, yaw, roll, l, d]) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw;
    const m = new THREE.Mesh(geo, mat); m.rotation.x = roll; m.position.y = 0.1; m.scale.set(l, d, d); g.add(m);
    return g;
  });
  const heap = new THREE.Group(); heap.position.set(-1.45, 0, 0.95);
  for (let k = 0; k < 3; k++) {
    const b = part(props, 'dry_branches_medium_01', k, 1);
    if (b) heap.add(crowd(b, props.material('dry_branches_medium_01'), [0, 1, 2].map((i) => ({ p: V((i - 1) * 0.12 + k * 0.05, 0.05 + i * 0.05 + k * 0.03, (k - 1) * 0.1), r: [i * 1.3 + k, 0.5 + (i - 1) * 0.22 + k * 0.13, 0], s: [0.8, 0.8, 0.8] }))));
  }
  return [...out, heap];
}

/** Canister stove with a pot on it. */
export function buildStove(A) {
  const m = (hex, rough, sheen, key = 'campgear') => lambert(A, { color: hex, side: THREE.DoubleSide }, { key, rough, sheen });
  const g = new THREE.Group(), titan = m(0x77736c, 0.32, 4), brass = m(0x9a7838, 0.3, 4), paint = m(0x1f4f86, 0.28, 1.3), black = m(0x1b1b1c, 0.6, 1);
  g.add(lathe([[0, 0], [0.05, 0], [0.054, 0.006], [0.054, 0.05], [0.048, 0.062], [0.03, 0.074], [0.014, 0.078], [0, 0.078]], 36, paint));
  g.add(lathe([[0.0541, 0.008], [0.0552, 0.01], [0.0552, 0.014], [0.0541, 0.016]], 36, titan));
  g.add(lathe([[0.014, 0.076], [0.016, 0.1], [0.022, 0.103], [0.036, 0.114], [0.036, 0.126], [0, 0.126]], 24, brass));
  for (let i = 0; i < 3; i++) { const a = i * 2.094, arm = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.003, 0.008), titan); arm.position.set(Math.cos(a) * 0.045, 0.131, Math.sin(a) * 0.045); arm.rotation.set(0, -a, 0.2); g.add(arm); }
  const pot = lathe([[0, 0], [0.058, 0], [0.066, 0.006], [0.068, 0.014], [0.068, 0.098], [0.071, 0.101], [0.0695, 0.103], [0.066, 0.1], [0.066, 0.02]], 44, titan);
  pot.position.y = 0.137; g.add(pot);
  const lid = lathe([[0.0705, 0], [0.071, 0.004], [0.064, 0.008], [0.02, 0.012], [0, 0.012]], 44, titan);
  lid.position.y = 0.241; g.add(lid);
  const knob = lathe([[0, 0], [0.008, 0], [0.006, 0.006], [0.012, 0.012], [0.011, 0.017], [0, 0.018]], 20, black); knob.position.y = 0.252; g.add(knob);
  for (const s of [-1, 1]) { const h = new THREE.Mesh(new THREE.TorusGeometry(0.028, 0.0022, 6, 20, Math.PI), titan); h.position.set(0.0685, 0.195, s * 0.008); h.rotation.set(0, s * 0.18, -Math.PI / 2); g.add(h); }
  const valve = new THREE.Mesh(new THREE.TorusGeometry(0.011, 0.0015, 5, 16), titan); valve.position.set(-0.034, 0.094, 0); valve.rotation.y = Math.PI / 2; g.add(valve);
  return g;
}

/** Enamel mug: speckled blue, chipped steel rim. */
export function buildMug(A) {
  const g = new THREE.Group(), enamel = lambert(A, { side: THREE.DoubleSide }, {
    key: 'enamel', rough: 0.14, sheen: 1.4, vertexPars: 'varying vec3 vIn;', vertexBegin: 'vIn = position;', fragmentPars: 'varying vec3 vIn;',
    colorFragment: 'diffuseColor.rgb = mix(vec3(0.02, 0.06, 0.13), vec3(0.6), smoothstep(0.78, 0.84, vnoise3(vIn * 420.0))); if (vIn.y > 0.0825) diffuseColor.rgb = vec3(0.03);',
  });
  g.add(lathe([[0, 0], [0.036, 0], [0.041, 0.005], [0.042, 0.08], [0.0435, 0.083], [0.042, 0.085], [0.0405, 0.082], [0.0395, 0.008], [0, 0.006]], 36, enamel));
  const h = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.004, 8, 20, Math.PI), enamel); h.position.set(0.041, 0.043, 0); h.rotation.z = -Math.PI / 2; g.add(h);
  return g;
}
