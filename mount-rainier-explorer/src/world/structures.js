import { picture } from '../tex/squeeze.js';
import { work } from '../core/work.js';
import { lite } from '../lite/stand.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lambert } from './materials.js';
import { mulberry32, hash2 } from '../core/noise.js';

function colored(g, hex) {
  g = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

// Fire lookouts in and around the park. Firewatch's home turf.
export const LOOKOUTS = [
  { name: 'Tolmie Peak Lookout', lat: 46.9567, lon: -121.8594, osm: 'Tolmie Peak' },
  { name: 'Mount Fremont Lookout', lat: 46.9234, lon: -121.6666, osm: 'Mount Fremont' },
  { name: 'Gobblers Knob Lookout', lat: 46.7623, lon: -121.9100, osm: 'Gobblers Knob' },
  { name: 'Shriner Peak Lookout', lat: 46.8021, lon: -121.5554, osm: 'Shriner Peak' },
  { name: 'High Rock Lookout', lat: 46.6655, lon: -121.8904, osm: 'High Rock Fire Lookout' },
];

function lookoutGeometry() {
  const wood = '#6b4a32', dark = '#3b2a20', glass = '#2c3e4a', roof = '#3a4a3c', stone = '#6d6862';
  const parts = [];
  parts.push(colored(new THREE.BoxGeometry(5.6, 1.4, 5.6).translate(0, 0.2, 0), stone));
  // catwalk + railing
  parts.push(colored(new THREE.BoxGeometry(8, 0.15, 8).translate(0, 0.95, 0), wood));
  for (const s of [-1, 1]) {
    parts.push(colored(new THREE.BoxGeometry(8, 0.08, 0.08).translate(0, 2.0, s * 3.96), wood));
    parts.push(colored(new THREE.BoxGeometry(0.08, 0.08, 8).translate(s * 3.96, 2.0, 0), wood));
    for (let i = -3; i <= 3; i++) {
      parts.push(colored(new THREE.BoxGeometry(0.08, 1.0, 0.08).translate(i * 1.3, 1.5, s * 3.96), dark));
      parts.push(colored(new THREE.BoxGeometry(0.08, 1.0, 0.08).translate(s * 3.96, 1.5, i * 1.3), dark));
    }
  }
  // cabin: wainscot, window band, corner posts
  parts.push(colored(new THREE.BoxGeometry(4.8, 1.0, 4.8).translate(0, 1.5, 0), wood));
  parts.push(colored(new THREE.BoxGeometry(4.7, 1.5, 4.7).translate(0, 2.75, 0), glass));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    parts.push(colored(new THREE.BoxGeometry(0.18, 1.6, 0.18).translate(sx * 2.38, 2.75, sz * 2.38), dark));
  }
  for (let i = -1; i <= 1; i++) {
    parts.push(colored(new THREE.BoxGeometry(0.1, 1.5, 4.76).translate(i * 1.2, 2.75, 0), dark));
    parts.push(colored(new THREE.BoxGeometry(4.76, 1.5, 0.1).translate(0, 2.75, i * 1.2), dark));
  }
  parts.push(colored(new THREE.BoxGeometry(4.9, 0.25, 4.9).translate(0, 3.6, 0), wood));
  // hipped roof with a generous overhang, and the lightning rod / finial
  parts.push(colored(new THREE.ConeGeometry(4.6, 1.6, 4, 1).rotateY(Math.PI / 4).translate(0, 4.5, 0), roof));
  parts.push(colored(new THREE.CylinderGeometry(0.04, 0.04, 1.2, 4).translate(0, 5.8, 0), dark));
  // stairs
  for (let i = 0; i < 4; i++) parts.push(colored(new THREE.BoxGeometry(1.2, 0.2, 0.5).translate(0, 0.9 - i * 0.25, 4.2 + i * 0.45), wood));
  return mergeGeometries(parts);
}

/**
 * The same lookout for the photo-material house shader: every face carries its
 * surface id and planar coordinates (aB: 0 siding, 1 roof, 2 trim, 3 stone,
 * 4 glass pane), and no window rows (aW spacing far wider than the cabin).
 */
function photoLookoutGeometry() {
  const wood = new THREE.Color('#6b4a32'), trim = new THREE.Color('#5a4030'), roof = new THREE.Color('#3a4a3c'), stone = new THREE.Color('#8a857c');
  const parts = [];
  const box = (g, k, c) => {
    g = g.index ? g.toNonIndexed() : g;
    const p = g.attributes.position, n = g.attributes.normal, N = p.count;
    const col = new Float32Array(N * 3), bb = new Float32Array(N * 3), ww = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
      let u = ax > 0.5 ? z : x, v = y;
      if (ay > 0.7) { u = x; v = z; }
      if (k === 1) { u = x + z; v = y * 1.4; }
      if (k === 0) v += 5;              // above the siding shader's stone band
      col.set([c.r, c.g, c.b], i * 3);
      bb.set([k, u, v], i * 3);
      ww.set([100, 0], i * 2);
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aB', new THREE.BufferAttribute(bb, 3));
    g.setAttribute('aW', new THREE.BufferAttribute(ww, 2));
    g.deleteAttribute('uv');
    parts.push(g);
  };
  const B = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  box(B(5.6, 1.4, 5.6, 0, 0.2, 0), 3, stone);
  box(B(8, 0.15, 8, 0, 0.95, 0), 2, trim);
  for (const sd of [-1, 1]) {
    box(B(8, 0.08, 0.08, 0, 2.0, sd * 3.96), 2, trim);
    box(B(0.08, 0.08, 8, sd * 3.96, 2.0, 0), 2, trim);
    for (let i = -3; i <= 3; i++) {
      box(B(0.08, 1.0, 0.08, i * 1.3, 1.5, sd * 3.96), 2, trim);
      box(B(0.08, 1.0, 0.08, sd * 3.96, 1.5, i * 1.3), 2, trim);
    }
  }
  box(B(4.8, 1.0, 4.8, 0, 1.5, 0), 0, wood);
  box(B(4.7, 1.5, 4.7, 0, 2.75, 0), 4, wood);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(B(0.18, 1.6, 0.18, sx * 2.38, 2.75, sz * 2.38), 2, trim);
  for (let i = -1; i <= 1; i++) {
    box(B(0.1, 1.5, 4.76, i * 1.2, 2.75, 0), 2, trim);
    box(B(4.76, 1.5, 0.1, 0, 2.75, i * 1.2), 2, trim);
  }
  box(B(4.9, 0.25, 4.9, 0, 3.6, 0), 2, trim);
  box(new THREE.ConeGeometry(4.6, 1.6, 4, 1).rotateY(Math.PI / 4).translate(0, 4.5, 0), 1, roof);
  box(new THREE.CylinderGeometry(0.04, 0.04, 1.2, 4).translate(0, 5.8, 0), 2, trim);
  for (let i = 0; i < 4; i++) box(B(1.2, 0.2, 0.5, 0, 0.9 - i * 0.25, 4.2 + i * 0.45), 2, trim);
  return mergeGeometries(parts);
}

function signGeometry() {
  return mergeGeometries([
    colored(new THREE.BoxGeometry(0.14, 1.9, 0.14).translate(0, 0.95, 0), '#4a3322'),
    colored(new THREE.BoxGeometry(1.3, 0.45, 0.08).translate(0.5, 1.55, 0), '#5d4029'),
    colored(new THREE.BoxGeometry(1.1, 0.06, 0.09).translate(0.5, 1.62, 0.001), '#d9c9a0'),
    colored(new THREE.BoxGeometry(0.9, 0.06, 0.09).translate(0.45, 1.48, 0.001), '#d9c9a0'),
  ]);
}

export class Structures {
  constructor(features, hf, atmo, geo, { assets = null } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'structures';
    this.hf = hf;
    this.polys = [];
    this.boxes = [];
    this.lookouts = [];
    this.glassGlow = { value: 0 };
    const mat = lambert(atmo, { vertexColors: true, flatShading: true, side: THREE.DoubleSide }, { key: 'struct' });
    // OSM buildings: stone foundation, cedar shingle courses, framed window rows
    // (warm at night) and shingled roofs, all painted in the shader
    const houseMat = assets ? this._photoHouseMat(atmo, assets) : lambert(atmo, { vertexColors: true, flatShading: true, side: THREE.DoubleSide }, {
      key: 'house',
      uniforms: { uGlow: this.glassGlow },
      vertexPars: 'attribute vec3 aB; varying vec3 vB;',
      vertexBegin: 'vB = aB;',
      fragmentPars: 'uniform float uGlow; varying vec3 vB; float vWin;',
      colorFragment: `
        vWin = 0.0;
        float camD = length(vWorldPos - cameraPosition);
        float det = 1.0 - smoothstep(150.0, 900.0, camD);
        if (vB.x < 0.5) {
          float u = vB.y, v = vB.z;
          if (v < 0.9) {
            // river-rock foundation
            vec2 q = vec2(u * 1.6, v * 2.6);
            vec2 f = fract(q + vec2(step(1.0, mod(floor(q.y), 2.0)) * 0.5, 0.0));
            float mortar = smoothstep(0.08, 0.0, min(min(f.x, 1.0 - f.x) * 0.6, min(f.y, 1.0 - f.y)));
            vec3 stone = vec3(0.16, 0.15, 0.14) * (0.75 + 0.5 * hash12(floor(q + vec2(step(1.0, mod(floor(q.y), 2.0)) * 0.5, 0.0))));
            diffuseColor.rgb = mix(stone, vec3(0.08, 0.075, 0.07), mortar * det);
          } else {
            // shingle courses
            float course = fract(v / 0.32);
            float shade = 0.82 + 0.18 * smoothstep(0.0, 0.9, course) + (hash12(vec2(floor(u / 0.25), floor(v / 0.32))) - 0.5) * 0.2;
            diffuseColor.rgb *= mix(1.0, shade, det);
            // window rows, one per storey
            vec2 w = vec2(fract(u / 3.0), fract((v - 0.9) / 3.2));
            float inWin = step(0.34, w.x) * step(w.x, 0.66) * step(0.22, w.y) * step(w.y, 0.68) * step(1.3, v);
            float frame = inWin * (1.0 - step(0.37, w.x) * step(w.x, 0.63) * step(0.25, w.y) * step(w.y, 0.65));
            float mull = inWin * step(abs(w.x - 0.5), 0.008);
            vec3 glass = mix(vec3(0.03, 0.045, 0.06), vec3(0.09, 0.12, 0.15), w.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, glass, inWin * det);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.46, 0.38), max(frame, mull) * det);
            vWin = inWin * (1.0 - max(frame, mull)) * det * step(0.35, hash12(floor(vec2(u / 3.0, (v - 0.9) / 3.2)) + 3.7));
          }
        } else {
          // roof shingles running down the slope
          float r = fract(vB.z / 0.4);
          float tab = hash12(vec2(floor(vB.y / 0.35 + step(0.5, fract(vB.z / 0.8)) * 0.5), floor(vB.z / 0.4)));
          diffuseColor.rgb *= mix(1.0, (0.78 + 0.22 * smoothstep(0.0, 0.8, r)) * (0.9 + 0.2 * tab), det);
        }
      `,
      lightsEnd: 'reflectedLight.indirectDiffuse += vec3(1.0, 0.62, 0.3) * uGlow * vWin * 1.6;',
    });
    const glowMat = lambert(atmo, { vertexColors: true, flatShading: true, side: THREE.DoubleSide }, {
      key: 'lookout',
      uniforms: { uGlow: this.glassGlow },
      fragmentPars: 'uniform float uGlow;',
      lightsEnd: `
        float isGlass = step(vColor.r * 2.0, vColor.b) * step(vColor.b, 0.1);
        reflectedLight.indirectDiffuse += vec3(1.0, 0.62, 0.3) * uGlow * isGlass * 2.5;
      `,
    });

    // --- OSM buildings (Paradise Inn, Longmire, Sunrise lodge, cabins) --------
    // buildings that stand together are drawn together, and put up when someone comes near enough to see them
    this.houseMat = houseMat; this.sites = [];
    for (const b of features.buildings) {
      const pts = [];
      for (let i = 0; i < b.p.length; i += 2) pts.push(new THREE.Vector2(b.p[i], b.p[i + 1]));
      if (pts.length < 3) continue;
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length];
        area += a.x * c.y - c.x * a.y;
      }
      if (Math.abs(area) < 12) continue;
      if (area < 0) pts.reverse();
      let site = this.sites.find((s) => Math.hypot(s.x - pts[0].x, s.z - pts[0].y) < 160);
      if (!site) this.sites.push((site = { x: pts[0].x, z: pts[0].y, r: 0, plans: [], mesh: null }));
      site.plans.push([pts, b]); for (const p of pts) site.r = Math.max(site.r, Math.hypot(p.x - site.x, p.y - site.z) + 4);
      this.polys.push(pts);
    }

    // --- Fire lookouts ----------------------------------------------------
    const lg = assets ? photoLookoutGeometry() : lookoutGeometry();
    const lookMat = assets ? houseMat : glowMat;
    for (const L of LOOKOUTS) {
      let [x, z] = geo.toWorld(L.lat, L.lon);
      const snap = snapToOSM(features, L.osm, x, z);
      if (snap) [x, z] = snap;
      // settle on the local summit
      let best = hf.heightAt(x, z), bx = x, bz = z;
      for (let r = 5; r <= 70; r += 5) {
        for (let a = 0; a < 16; a++) {
          const px = x + Math.cos(a / 16 * Math.PI * 2) * r, pz = z + Math.sin(a / 16 * Math.PI * 2) * r;
          const h = hf.heightAt(px, pz);
          if (h > best + 0.5) { best = h; bx = px; bz = pz; }
        }
      }
      const m = new THREE.Mesh(lg, lookMat);
      m.position.set(bx, best - 0.2, bz);
      m.rotation.y = (hash2(bx | 0, bz | 0) % 360) * Math.PI / 180;
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
      this.boxes.push({ x: bx, z: bz, r: 4.2 });
      this.lookouts.push({ name: L.name, x: bx, z: bz, y: best });
    }

    // --- Trailhead signs --------------------------------------------------
    const sg = signGeometry();
    const signs = features.points.filter((p) => p.k === 'trailhead' || p.k === 'info');
    this.signs = signs;
    if (signs.length) {
      const im = new THREE.InstancedMesh(sg, mat, signs.length);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1);
      signs.forEach((p, i) => {
        const r = mulberry32(hash2(p.x, p.z))();
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r * Math.PI * 2);
        m4.compose(new THREE.Vector3(p.x, hf.heightAt(p.x, p.z) - 0.1, p.z), q, s);
        im.setMatrixAt(i, m4);
      });
      im.castShadow = true;
      this.group.add(im);
    }
  }

  /**
   * Buildings dressed in photo-scanned materials (Poly Haven, CC0): weathered
   * plank siding over a stone foundation, grey shingle roofs, each tinted by
   * the building's own colour, with window rows whose glass reflects the sky.
   */
  _photoHouseMat(atmo, assets) {
    const tex = (name, use = 'normal') => picture(`${assets}/models/tex/${name}.webp`, { use, sharp: 8, max: 1024 });
    const uniforms = {
      uGlow: this.glassGlow,
      uWallC: { value: tex('weathered_plank_siding_c', 'color') }, uWallN: { value: tex('weathered_plank_siding_n') },
      uStoneC: { value: tex('rustic_stone_wall_02_c', 'color') }, uStoneN: { value: tex('rustic_stone_wall_02_n') },
      uRoofC: { value: tex('grey_roof_01_c', 'color') }, uRoofN: { value: tex('grey_roof_01_n') },
    };
    // which surface a fragment is on and where it samples:
    // 0 stone, 1 siding, 2 roof, 3 glass, 4 painted trim
    const SURF = /* glsl */ `
      int surf; vec2 suv; float vWin; vec2 winCell; float wallAO = 1.0;
      void surface() {
        vWin = 0.0;
        if (vB.x > 3.5) { surf = 3; suv = fract(vB.yz / vec2(1.2, 1.5)); winCell = floor(vB.yz / vec2(1.2, 1.5)); return; }  // glass pane
        if (vB.x > 2.5) { surf = 0; suv = vB.yz / 2.6; return; }          // chimney stone
        if (vB.x > 1.5) { surf = 4; suv = vB.yz; return; }                // fascia and soffit
        if (vB.x < 0.5) {
          float u = vB.y, v = vB.z;
          if (v < 0.9) { surf = 0; suv = vec2(u, v) / 2.6; return; }
          surf = 1; suv = vec2(u, v) / 2.2;
          // window rows: spacing and size vary per building, and not every bay has one
          float sp = vW.x, hw = abs(vW.y) * 0.5 / sp;
          vec2 w = vec2(fract(u / sp), fract((v - 0.9) / 3.2));
          winCell = floor(vec2(u / sp, (v - 0.9) / 3.2));
          float bld = floor(vW.x * 50.0 + 0.5);
          float keep = step(0.12, hash12(winCell + bld * 3.7)) * step(vB.x, 0.15) * step(0.01, hw);
          float inWin = keep * step(0.5 - hw, w.x) * step(w.x, 0.5 + hw) * step(0.2, w.y) * step(w.y, 0.72) * step(1.3, v);
          float t = 0.035 / sp * 3.0;
          float glassIn = step(0.5 - hw + t, w.x) * step(w.x, 0.5 + hw - t) * step(0.235, w.y) * step(w.y, 0.685)
            * (1.0 - step(abs(w.x - 0.5), 0.012)) * (1.0 - step(abs(w.y - 0.47), 0.008));
          if (glassIn * inWin > 0.5) { surf = 3; suv = w; }
          else if (inWin > 0.5) { surf = 4; suv = w; }
          // the lintel and the eave above cast soft shade on the boards; a sill catches light
          float ox = max(abs(w.x - 0.5) - hw, 0.0) * sp, below = (0.2 - w.y) * 3.2;
          if (keep > 0.5 && v > 1.3 && inWin < 0.5) {
            if (ox < 0.12 && below > 0.0 && below < 0.09) surf = 4;
            else wallAO = 1.0 - 0.45 * exp(-ox * 9.0) * exp(-max(below - 0.09, 0.0) * 6.0) * step(0.0, below);
          }
          if (surf == 3) wallAO = 0.45 + 0.55 * smoothstep(0.0, 0.07, 0.685 - w.y) * smoothstep(0.0, 0.05, 0.5 + hw - t - w.x);
        } else { surf = 2; suv = vB.yz / 2.4; }
      }`;
    return lambert(atmo, { vertexColors: true, flatShading: true, side: THREE.DoubleSide }, {
      key: 'house-photo',
      uniforms,
      vertexPars: 'attribute vec3 aB; attribute vec2 aW; varying vec3 vB; varying vec2 vW;',
      vertexBegin: 'vB = aB; vW = aW;',
      fragmentPars: `uniform float uGlow, uSeason; float snowRoof = 0.0; varying vec3 vB; varying vec2 vW;
        uniform sampler2D uWallC, uWallN, uStoneC, uStoneN, uRoofC, uRoofN;
        ${SURF}
        float lum(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }`,
      colorFragment: `
        surface();
        vec3 base = diffuseColor.rgb;     // the building's own colour (vertex colour)
        // photo textures normalised by their mean so each building keeps its colour
        if (surf == 0) { vec3 st = texture2D(uStoneC, suv).rgb; diffuseColor.rgb = mix(vec3(lum(st)), st, 0.5) * 0.95; }
        else if (surf == 1) diffuseColor.rgb = lum(texture2D(uWallC, suv).rgb) / 0.054 * base;
        else if (surf == 2) {
          // two offset reads of the shakes blended by a slow noise, then streaks where the rain runs
          float k_ = smoothstep(0.35, 0.65, vnoise(vB.yz * 0.55));
          float sh_ = mix(lum(texture2D(uRoofC, suv).rgb), lum(texture2D(uRoofC, suv + vec2(0.37, 0.5)).rgb), k_) / 0.106;
          vec2 rq_ = vB.yz + 1.6 * vec2(vnoise(vB.yz * 0.7 + 3.0), vnoise(vB.yz * 0.7 + 17.0));
          float st_ = vnoise(vec2(rq_.x * 1.9, rq_.y * 0.13)) * 0.45 + vnoise(vec2(rq_.x * 5.3, rq_.y * 0.3)) * 0.35 + vnoise(rq_ * 0.23) * 0.2;
          float one_ = hash12(floor(vec2(vB.y / 0.17 + 0.5 * mod(floor(vB.z / 0.2), 2.0), vB.z / 0.2)));   // each shake its own age
          diffuseColor.rgb = pow(sh_, 0.8) * base * (0.82 + 0.34 * st_) * (0.86 + 0.28 * one_);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.06, 0.03), 0.3 * smoothstep(0.6, 0.9, vnoise(rq_ * vec2(0.8, 0.5) + 9.0)));
        }
        else if (surf == 4) diffuseColor.rgb = vB.x > 1.5 ? base * 0.55 * (0.8 + 0.4 * vnoise(vec2(vB.y * 9.0, vB.z * 1.3))) : vW.y < 0.0 ? vec3(0.055, 0.17, 0.12) : vec3(0.36, 0.33, 0.27);
        else {
          // glass: dark rooms behind, and what is in front mirrored off both its faces. No pane hangs quite true
          vec3 room = mix(vec3(0.02, 0.022, 0.025), vec3(0.06, 0.05, 0.04), hash12(winCell + 1.3));
          diffuseColor.rgb = room;
          gRough = 0.05; gSheen = 1.9;
          {
            // an upright pane looks out level: at the trees and hills across from it, and over them at a strip of sky
            vec3 V = normalize(cameraPosition - vWorldPos), n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
            n += (vec3(hash12(winCell), hash12(winCell + 5.1), hash12(winCell + 9.7)) - 0.5) * 0.07;
            vec3 R = reflect(-V, normalize(n));
            float az = atan(R.x, R.z), top = 0.1 + 0.16 * vnoise(vec2(az * 3.0, 4.0)) + 0.09 * vnoise(vec2(az * 26.0, R.y * 14.0));
            gHide = 0.93 * (1.0 - smoothstep(top - 0.03, top + 0.03, R.y));
          }
          vWin = step(0.35, hash12(winCell + 3.7));
        }
        if (surf == 2 && uSeason > 1.5) {
          // a deep winter roof: snow lies over the shingles, thinner and torn at the eave
          float sn = smoothstep(0.1, 0.9, vB.z + vnoise(vWorldPos.xz * 1.7) * 0.7);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.9), sn * smoothstep(500.0, 950.0, vWorldPos.y)); snowRoof = sn;
        }
        if (vB.x < 0.5) {
          // weather: boards bleached in streaks, damp and splashed with soil at the foot
          float streak = vnoise(vec2(vB.y * 1.7, vB.z * 0.22)) * 0.6 + vnoise(vec2(vB.y * 7.0, vB.z * 0.5)) * 0.4;
          if (surf == 1) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum(diffuseColor.rgb)) * vec3(1.12, 1.05, 0.98), 0.45 * streak) * (0.8 + 0.4 * streak);
          diffuseColor.rgb *= wallAO * mix(0.55, 1.0, smoothstep(-0.2, 0.9, vB.z));
        }`,
      normalFragment: `
        if (surf == 3) normal = normalize(normal + (vec3(hash12(winCell), hash12(winCell + 5.1), hash12(winCell + 9.7)) - 0.5) * 0.035);
        if (surf <= 2) {
          vec4 packN = surf == 0 ? texture2D(uStoneN, suv) : surf == 1 ? texture2D(uWallN, suv) : texture2D(uRoofN, suv);
          gRough = mix(packN.a, 0.8, snowRoof);
          vec3 mapN = packN.xyz * 2.0 - 1.0;
          vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition);
          vec2 st0 = dFdx(suv), st1 = dFdy(suv);
          vec3 N0 = normalize(normal);
          vec3 q1p = cross(q1, N0), q0p = cross(N0, q0);
          vec3 T = q1p * st0.x + q0p * st1.x, B = q1p * st0.y + q0p * st1.y;
          float dt = max(dot(T, T), dot(B, B));
          float sc = dt == 0.0 ? 0.0 : inversesqrt(dt);
          normal = normalize((T * (mapN.x * sc) + B * (mapN.y * sc)) * (1.0 - 0.85 * snowRoof) + N0 * mapN.z);
        }`,
      // each room its own lamp: some bright, some a glow behind a curtain, most of the light low in the frame
      lightsEnd: `{
        float rm_ = fract(sin(dot(winCell, vec2(12.99, 78.23))) * 43758.55), cu_ = fract(rm_ * 17.3);
        float in_ = vnoise(vB.yz * 5.0 + rm_ * 40.0) * 0.6 + vnoise(vB.yz * 13.0) * 0.4;
        reflectedLight.indirectDiffuse += mix(vec3(1.0, 0.44, 0.13), vec3(1.0, 0.6, 0.27), cu_) * uGlow * vWin * (0.2 + 0.75 * rm_ * rm_) * (0.55 + 0.75 * in_);
      }`,
    });
  }

  _building(pts, b, hf) {
    const rnd = mulberry32(hash2(pts[0].x | 0, pts[0].y | 0));
    let minH = Infinity, maxH = -Infinity, cx = 0, cz = 0;
    for (const p of pts) {
      const h = hf.heightAt(p.x, p.y);
      minH = Math.min(minH, h); maxH = Math.max(maxH, h);
      cx += p.x; cz += p.y;
    }
    cx /= pts.length; cz /= pts.length;
    let ext = 0;
    for (const p of pts) ext = Math.max(ext, Math.hypot(p.x - cx, p.y - cz));
    // Three ways of building here. Paradise: a vast weathered shake roof down to a single storey of
    // grey-green siding, held by slanting cedar logs. Longmire and the valleys: dark boards on river
    // boulders, porches on log posts. Higher up and outside the park: plain brown rustic.
    const paradise = Math.hypot(cx + 1500, cz - 6500) < 650 && maxH > 1450;
    const inn = paradise && /^Paradise Inn/.test(b.n || '');
    const levels = inn ? 1.45 : paradise ? Math.min(b.l || 1.2, 1.5) : Math.min(b.l || (ext > 30 ? 1.6 : 1), 2.4);
    const base = minH - 1.0;
    const top = maxH + levels * 3.2;
    const wallCol = new THREE.Color(paradise ? '#6d6d63' : ext > 22 || rnd() > 0.3 ? '#50392a' : '#665f54').multiplyScalar(0.85 + rnd() * 0.25);
    const roofCol = new THREE.Color(paradise ? '#7d766d' : ['#4d5248', '#574a40', '#56585a', '#5c463a'][Math.floor(rnd() * 4)]).multiplyScalar(paradise ? 1 : 0.9 + rnd() * 0.3);
    const logCol = new THREE.Color(paradise ? '#8f8f83' : '#6b4d36').multiplyScalar(1.45);
    const trimCol = paradise ? new THREE.Color('#587d6c') : wallCol.clone().multiplyScalar(1.5);
    const pos = [], col = [], bb = [], ww = [];
    const winSp = inn ? 2.7 : 2.4 + rnd() * 1.4, winW = inn ? 1.7 : Math.min(winSp * 0.55, 0.9 + rnd() * 0.7);
    let bay = null;
    const push = (x, y, z, c, k, u, v) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); bb.push(k, u, v); ww.push(bay ? bay[0] : winSp, (bay ? bay[1] : winW) * (paradise ? -1 : 1)); };
    const tri = (A, B, Cc, c, k) => { push(...A[0], c, k, ...A[1]); push(...B[0], c, k, ...B[1]); push(...Cc[0], c, k, ...Cc[1]); };
    const quad = (A, B, Cc, D, c, k) => {
      // A,B along the bottom, D,Cc along the top; u across, v up
      const L = Math.hypot(B[0] - A[0], B[2] - A[2]), H = Math.hypot(D[0] - A[0], D[1] - A[1], D[2] - A[2]);
      push(...A, c, k, 0, 0); push(...B, c, k, L, 0); push(...Cc, c, k, L, H);
      push(...A, c, k, 0, 0); push(...Cc, c, k, L, H); push(...D, c, k, 0, H);
    };
    /** A round timber from A to B. */
    const log = (A, B, r, c, sides = 8) => {
      const d = new THREE.Vector3(B[0] - A[0], B[1] - A[1], B[2] - A[2]), L = d.length();
      d.divideScalar(L);
      const e = new THREE.Vector3(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize(), f = new THREE.Vector3().crossVectors(d, e);
      const at = (P, k, q) => { const u = k / sides * Math.PI * 2, cu = Math.cos(u) * q, su = Math.sin(u) * q; return [P[0] + e.x * cu + f.x * su, P[1] + e.y * cu + f.y * su, P[2] + e.z * cu + f.z * su]; };
      for (let k = 0; k < sides; k++) quad(at(A, k, r), at(A, k + 1, r), at(B, k + 1, r * 0.88), at(B, k, r * 0.88), c, 2);
    };
    const n = pts.length;
    const g0 = maxH; // siding starts just above the highest ground
    let run = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i], c = pts[(i + 1) % n];
      const L = Math.hypot(c.x - a.x, c.y - a.y);
      // wall quad (CCW footprint -> outward faces); u runs around the building, v up from the ground
      // a whole number of window bays to each wall, none on the narrow returns
      const bays = Math.max(1, Math.round(L / winSp)), u0 = run * (L / bays), u1 = u0 + L;
      bay = [L / bays, L < 1.9 ? 0 : Math.min(winW, L / bays * 0.62)];
      // (the no-GPU renderer has one picture for the stone foot and another for the wall above it)
      const cuts = lite.on && base < g0 + 0.9 && top > g0 + 1 ? [base, g0 + 0.9, top] : [base, top];
      for (let k = 0; k + 1 < cuts.length; k++) {
        const lo = cuts[k], hi = cuts[k + 1];
        push(a.x, lo, a.y, wallCol, 0, u0, lo - g0); push(c.x, lo, c.y, wallCol, 0, u1, lo - g0); push(c.x, hi, c.y, wallCol, 0, u1, hi - g0);
        push(a.x, lo, a.y, wallCol, 0, u0, lo - g0); push(c.x, hi, c.y, wallCol, 0, u1, hi - g0); push(a.x, hi, a.y, wallCol, 0, u0, hi - g0);
      }
      run += bays;
      bay = null;
      // corner boards
      const ux = (c.x - a.x) / L, uz = (c.y - a.y) / L, bw = 0.22, o = 0.05;
      if (L > 1.5) for (const t of [0, L - bw]) {
        const x0 = a.x + ux * t + uz * o, z0 = a.y + uz * t - ux * o, x1 = x0 + ux * bw, z1 = z0 + uz * bw;
        quad([x0, g0 + 0.9, z0], [x1, g0 + 0.9, z1], [x1, top, z1], [x0, top, z0], trimCol, 2);
      }
      // peeled logs stand at the corners of the valley cabins
      if (!paradise && L > 2.5) log([a.x, base + 0.6, a.y], [a.x, top, a.y], 0.17, logCol);
    }
    const plan = roofPlan(pts);
    const ctx = { rnd, top, g0, wallCol, roofCol, logCol, trimCol, log, push, tri, quad, winSp, big: ext > 22, bb, inn, paradise, hf, ground: (x, z) => hf.heightAt(x, z) };
    if (plan) gableRoofs(plan, ctx);
    else hipRoof(pts, cx, cz, ext, ctx);

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aB', new THREE.Float32BufferAttribute(bb, 3));
    g.setAttribute('aW', new THREE.Float32BufferAttribute(ww, 2));
    g.computeVertexNormals();
    return g;
  }

  _put(s) {
    const m = s.mesh = new THREE.Mesh(mergeGeometries(s.plans.map(([p, b]) => this._building(p, b, this.hf))), this.houseMat);
    m.geometry.computeBoundingSphere();
    m.castShadow = m.receiveShadow = true;
    this.group.add(m); s.plans = null;
  }

  update(atmo, focus) {
    this.glassGlow.value = atmo.uniforms.uNight.value;
    // past a few kilometres a lodge is a pixel or two
    if (focus) {
      let put = false;
      for (const s of this.sites) {
        const d = Math.hypot(s.x - focus.x, s.z - focus.z), seen = d < 1200 + s.r * 60;
        if (seen && !s.mesh && (work.all || d < 700 || (!put && work.more()))) { put = true; this._put(s); }
        if (s.mesh) s.mesh.visible = seen;
      }
    }
    if (!focus || atmo.uniforms.uNight.value < 0.02) return;
    if (this.lampAt && Math.hypot(focus.x - this.lampAt.x, focus.z - this.lampAt.z) < 0.5) return;
    (this.lampAt ||= new THREE.Vector3()).copy(focus);
    // the ten stretches of lit wall nearest the hiker; each fades with its rank so none pops
    const near = [];
    for (const poly of this.polys) {
      if (Math.abs(focus.x - poly[0].x) > 190 || Math.abs(focus.z - poly[0].y) > 190) continue;
      let area = 0;
      for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; area += a.x * c.y - c.x * a.y; }
      const side = area > 0 ? 1 : -1;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], c = poly[(i + 1) % poly.length], ex = c.x - a.x, ez = c.y - a.y, L = Math.hypot(ex, ez), n = Math.max(1, Math.round(L / 9));
        if (L < 4) continue;
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n, x = a.x + ex * t + ez / L * 2.6 * side, z = a.y + ez * t - ex / L * 2.6 * side;
          near.push([Math.hypot(x - focus.x, z - focus.z), x, z]);
        }
      }
    }
    near.sort((p, q) => p[0] - q[0]);
    const cut = Math.min(120, near[10]?.[0] ?? 120);
    atmo.uniforms.uLamp.value.forEach((v, i) => {
      const p = near[i];
      if (!p) { v.set(0, -1e5, 0, 0); return; }
      v.set(p[1], this.hf.heightAt(p[1], p[2]) + 2.4, p[2], 1.5 * Math.min(1, Math.max(0, (cut - p[0]) / (cut * 0.25))));
    });
  }

  /** Keep the player out of buildings and lookouts. */
  collide(pos, radius) {
    for (const s of this.signs) {
      const dx = pos.x - s.x, dz = pos.z - s.z, d = Math.hypot(dx, dz), r = radius + 0.08;
      if (d < r && d > 1e-6) { pos.x = s.x + dx / d * r; pos.z = s.z + dz / d * r; }
    }
    for (const b of this.boxes) {
      const dx = pos.x - b.x, dz = pos.z - b.z, r = b.r + radius;
      if (Math.abs(dx) < r && Math.abs(dz) < r) {
        if (Math.abs(dx) > Math.abs(dz)) pos.x = b.x + Math.sign(dx) * r;
        else pos.z = b.z + Math.sign(dz) * r;
      }
    }
    for (const poly of this.polys) {
      const p0 = poly[0];
      if (Math.abs(pos.x - p0.x) > 150 || Math.abs(pos.z - p0.y) > 150) continue;
      if (!inside(pos.x, pos.z, poly)) continue;
      let best = Infinity, bx = 0, bz = 0;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], c = poly[(i + 1) % poly.length];
        const ex = c.x - a.x, ez = c.y - a.y;
        const t = Math.max(0, Math.min(1, ((pos.x - a.x) * ex + (pos.z - a.y) * ez) / (ex * ex + ez * ez)));
        const qx = a.x + ex * t, qz = a.y + ez * t;
        const d = Math.hypot(pos.x - qx, pos.z - qz);
        if (d < best) { best = d; bx = qx; bz = qz; }
      }
      const dx = bx - pos.x, dz = bz - pos.z, l = Math.hypot(dx, dz) || 1;
      pos.x = bx + (dx / l) * radius;
      pos.z = bz + (dz / l) * radius;
    }
  }
}

export function snapToOSM(features, name, x, z, maxD = 3000) {
  if (!name) return null;
  let best = null, bd = maxD;
  for (const q of features.points) {
    if (q.n !== name) continue;
    const d = Math.hypot(q.x - x, q.z - z);
    if (d < bd) { bd = d; best = [q.x, q.z]; }
  }
  return best;
}

function inside(x, z, poly) {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > z) !== (b.y > z) && x < ((b.x - a.x) * (z - a.y)) / (b.y - a.y) + a.x) r = !r;
  }
  return r;
}

// --- roofs ------------------------------------------------------------------

/**
 * Split a footprint into rectangles for gable roofs: find the building's own
 * axes (the edge direction giving the smallest bounding box), check the
 * outline runs along them, and cut the grid of its corner coordinates into
 * as few rectangles as possible. Near-rectangles that aren't rectilinear get
 * their oriented bounding box. Returns null for shapes that need a hip roof.
 */
function roofPlan(pts) {
  const n = pts.length;
  let best = null;
  for (let i = 0; i < n; i++) {
    const a = pts[i], c = pts[(i + 1) % n];
    const L = Math.hypot(c.x - a.x, c.y - a.y);
    if (L < 1) continue;
    const co = (c.x - a.x) / L, si = (c.y - a.y) / L;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) {
      const u = p.x * co + p.y * si, v = -p.x * si + p.y * co;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const A = (u1 - u0) * (v1 - v0);
    if (!best || A < best.A) best = { A, co, si, u0, u1, v0, v1 };
  }
  if (!best) return null;
  const { co, si } = best;
  const uv = pts.map((p) => [p.x * co + p.y * si, -p.x * si + p.y * co]);
  let area = 0, per = 0, aligned = 0;
  for (let i = 0; i < n; i++) {
    const [ua, va] = uv[i], [uc, vc] = uv[(i + 1) % n];
    area += ua * vc - uc * va;
    const L = Math.hypot(uc - ua, vc - va);
    per += L;
    const ang = Math.atan2(Math.abs(vc - va), Math.abs(uc - ua));
    if (Math.min(ang, Math.PI / 2 - ang) < 0.17) aligned += L;
  }
  area = Math.abs(area) / 2;
  const fill = area / best.A;
  const frame = { co, si, toXZ: (u, v) => [u * co - v * si, u * si + v * co] };
  const whole = [{ u0: best.u0, u1: best.u1, v0: best.v0, v1: best.v1 }];
  if (fill > 0.86) return { ...frame, rects: whole };
  if (aligned / per < 0.9) return null;
  // rectilinear: grid of the corners' (clustered) coordinates
  const cluster = (vals) => {
    vals.sort((a, b) => a - b);
    const out = [];
    for (const v of vals) (out.length && v - out[out.length - 1].last < 0.8 ? (out[out.length - 1].sum += v, out[out.length - 1].n++, out[out.length - 1].last = v) : out.push({ sum: v, n: 1, last: v }));
    return out.map((c) => c.sum / c.n);
  };
  const us = cluster(uv.map((p) => p[0])), vs = cluster(uv.map((p) => p[1]));
  const inPoly = (u, v) => {
    let r = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ua, va] = uv[i], [ub, vb] = uv[j];
      if ((va > v) !== (vb > v) && u < ((ub - ua) * (v - va)) / (vb - va) + ua) r = !r;
    }
    return r;
  };
  const NU = us.length - 1, NV = vs.length - 1;
  const cell = [], used = [];
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    cell[j * NU + i] = inPoly((us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2);
    used[j * NU + i] = false;
  }
  const rects = [];
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    if (!cell[j * NU + i] || used[j * NU + i]) continue;
    let i1 = i;
    while (i1 + 1 < NU && cell[j * NU + i1 + 1] && !used[j * NU + i1 + 1]) i1++;
    let j1 = j;
    const rowFree = (jj) => { for (let k = i; k <= i1; k++) if (!cell[jj * NU + k] || used[jj * NU + k]) return false; return true; };
    while (j1 + 1 < NV && rowFree(j1 + 1)) j1++;
    for (let jj = j; jj <= j1; jj++) for (let k = i; k <= i1; k++) used[jj * NU + k] = true;
    rects.push({ u0: us[i], u1: us[i1 + 1], v0: vs[j], v1: vs[j1 + 1] });
  }
  if (!rects.length) return null;
  return { ...frame, rects, inPoly };
}

/**
 * Pitched gable roofs, one per rectangle: overhanging eaves with fascia and
 * soffit, siding up the gable ends, stone chimneys, and dormers along the long
 * roofs of the big lodges. Where two wings meet, each roof runs on into the
 * other so they cross like real cross-gables.
 */
function gableRoofs(plan, { rnd, top, g0, wallCol, roofCol, logCol, trimCol, log, push, tri, quad, winSp, big, bb, inn, paradise, ground }) {
  const { toXZ, inPoly } = plan;
  const pitch = inn ? 47 : paradise ? 45 : (big ? 36 : 32) + rnd() * 8;
  const tp = Math.tan((pitch * Math.PI) / 180);
  const ov = inn ? 1.5 : 0.75, og = inn ? 0.9 : 0.55;
  let chimney = null, bestA = 0, main = null;
  /** A framed casement standing just proud of the boards: glass, head, sill, stiles. */
  const windowAt = (P, a, out, b, y, w, h) => {
    const g = a + out * 0.03, f = a + out * 0.075, t = 0.1, c = paradise ? trimCol : _cream;
    const start = bb.length;
    quad(P(g, b - w / 2, y), P(g, b + w / 2, y), P(g, b + w / 2, y + h), P(g, b - w / 2, y + h), c, 4);
    for (let i = start; i < bb.length; i += 3) { bb[i + 1] += 1.2 * Math.round(b * 7 + y * 3); }
    const bar = (b0, b1, y0, y1) => quad(P(f, b0, y0), P(f, b1, y0), P(f, b1, y1), P(f, b0, y1), c, 2);
    bar(b - w / 2 - t, b + w / 2 + t, y + h, y + h + t * 1.3); bar(b - w / 2 - t * 1.6, b + w / 2 + t * 1.6, y - t, y);
    bar(b - w / 2 - t, b - w / 2, y, y + h); bar(b + w / 2, b + w / 2 + t, y, y + h);
    bar(b - 0.025, b + 0.025, y, y + h); bar(b - w / 2, b + w / 2, y + h * 0.55, y + h * 0.55 + 0.04);
  };
  for (const r of plan.rects) {
    const du = r.u1 - r.u0, dv = r.v1 - r.v0;
    if (Math.min(du, dv) < 1.5) continue;
    // a = along the ridge, b = across; P(a, b, y) -> world
    const alongU = du >= dv;
    const a0 = alongU ? r.u0 : r.v0, a1 = alongU ? r.u1 : r.v1;
    const bc = alongU ? (r.v0 + r.v1) / 2 : (r.u0 + r.u1) / 2;
    const hw = (alongU ? dv : du) / 2;
    const P = (a, b, y) => { const [x, z] = alongU ? toXZ(a, bc + b) : toXZ(bc + b, a); return [x, y, z]; };
    // ends inside the footprint run on into the neighbouring wing
    const inner = (a) => inPoly && (inPoly(...(alongU ? [a, bc] : [bc, a])));
    const e0 = inner(a0 - 0.6), e1 = inner(a1 + 0.6);
    const s0 = e0 ? a0 - hw : a0 - og, s1 = e1 ? a1 + hw : a1 + og;
    const ridge = top + hw * tp, eave = top - ov * tp;
    for (const side of [-1, 1]) {
      const slope = (hw + ov) / Math.cos((pitch * Math.PI) / 180);
      const A = P(s0, side * (hw + ov), eave), B = P(s1, side * (hw + ov), eave), C = P(s1, 0, ridge), D = P(s0, 0, ridge);
      const L = s1 - s0;
      tri([A, [0, 0]], [B, [L, 0]], [C, [L, slope]], roofCol, 1);
      tri([A, [0, 0]], [C, [L, slope]], [D, [0, slope]], roofCol, 1);
      // fascia and soffit along the eave
      quad(P(s0, side * (hw + ov), eave - 0.3), P(s1, side * (hw + ov), eave - 0.3), P(s1, side * (hw + ov), eave), P(s0, side * (hw + ov), eave), roofCol, 2);
      quad(P(Math.max(s0, a0), side * hw, top), P(Math.min(s1, a1), side * hw, top), P(Math.min(s1, a1), side * (hw + ov), eave - 0.3), P(Math.max(s0, a0), side * (hw + ov), eave - 0.3), roofCol, 2);
    }
    // gable ends: siding up to the ridge (and a rake board under the overhang)
    for (const [a, ext] of [[a0, !e0], [a1, !e1]]) {
      if (!ext) continue;
      const va = top - g0;
      // (kind 0.3: boards without the painted window row; the gable's windows are built, and fit under the roof)
      tri([P(a, -hw, top), [0, va]], [P(a, hw, top), [hw * 2, va]], [P(a, 0, ridge), [hw, va + hw * tp]], wallCol, 0.3);
      const out = a === a0 ? -1 : 1;
      for (let y = 0.75, H = hw * tp; y + 1.5 < H - 0.7; y += 3) {
        const free = hw * (1 - (y + 1.75) / H) - 0.35, nw = Math.floor(free * 2 / (inn ? 2.9 : 2.5));
        const odd = paradise ? 0.62 : 0;
        for (let k = 0; k < Math.max(1, nw); k++) {
          if (free < 0.75 + odd) break;
          const b = nw < 2 ? odd : (k - (nw - 1) / 2) * (free * 2 / nw);
          if (paradise && Math.abs(b - hw * 0.24) < 1.7 && hw > 6) continue;    // the chimney stands here
          windowAt(P, a, out, b, top + y, 1.0, 1.45);
        }
      }
      if (paradise && hw > 3) {
        // strapwork: cedar poles laid over the gable, following the roof and crossing it at each floor
        const o = a + out * 0.14, H = hw * tp, r = 0.1;
        for (const sd of [-1, 1]) {
          log(P(o, sd * hw * 0.97, top), P(o, 0, ridge - 0.35), r, logCol, 6);
          log(P(o, sd * hw * 0.5, g0 + 0.9), P(o, sd * hw * 0.5, top + H * 0.46), r, logCol, 6);
        }
        for (let y = 0; y < H - 1.2; y += 3) { const w = hw * (1 - y / H) * 0.96; log(P(o, -w, top + y), P(o, w, top + y), r, logCol, 6); }
        log(P(o, 0, top), P(o, 0, ridge - 0.4), r, logCol, 6);
      } else if (!paradise) log(P(a + out * 0.4, 0, ridge - 0.28), P(a - out * 1.5, 0, ridge - 0.28), 0.14, logCol, 6);   // ridge pole
    }
    if (inn) {
      // the slanting logs that brace the long walls against twenty feet of snow
      const len_ = a1 - a0, nb = Math.max(2, Math.round(len_ / 3.1));
      for (const side of [-1, 1]) for (let k = 0; k <= nb; k++) {
        const a = a0 + 0.4 + k / nb * (len_ - 0.8), foot = P(a, side * (hw + 2.7), 0);
        if (inPoly && inPoly(...(alongU ? [a, bc + side * (hw + 1.2)] : [bc + side * (hw + 1.2), a]))) continue;
        foot[1] = ground(foot[0], foot[2]) - 0.25;
        log(foot, P(a, side * (hw + 0.75), top - 0.75 * tp - 0.1), 0.21, logCol, 10);
      }
    }
    if (!paradise) {
      // rafter tails under the eaves
      const len_ = a1 - a0, nt = Math.min(40, Math.floor(len_ / 0.95));
      for (const side of [-1, 1]) for (let k = 0; k <= nt; k++) {
        const a = a0 + 0.1 + k / Math.max(1, nt) * (len_ - 0.2), h0 = top - 0.12, h1 = top - (ov - 0.06) * tp - 0.12, w = 0.055;
        for (const q of [-1, 1]) quad(P(a + q * w, side * hw, h0 - 0.2), P(a + q * w, side * (hw + ov - 0.06), h1 - 0.16), P(a + q * w, side * (hw + ov - 0.06), h1), P(a + q * w, side * hw, h0), trimCol, 2);
        quad(P(a - w, side * hw, h0 - 0.2), P(a + w, side * hw, h0 - 0.2), P(a + w, side * (hw + ov - 0.06), h1 - 0.16), P(a - w, side * (hw + ov - 0.06), h1 - 0.16), trimCol, 2);
      }
    }
    // dormers march along the long roofs of the lodges
    const len = a1 - a0;
    if (big && len > 16 && hw > 5) {
      const nd = Math.floor(len / (inn ? 4.6 : paradise ? 6 : 9)), inset = inn ? 2.9 : 1.2;
      for (const side of [-1, 1]) {
        // none where a wing runs into this slope
        const wing = (a) => inPoly && [-1.6, 0, 1.6].some((o) => inPoly(...(alongU ? [a + o, bc + side * (hw + 0.8)] : [bc + side * (hw + 0.8), a + o])));
        for (let k = 0; k < nd; k++) {
          if (wing(a0 + (k + 0.5) * (len / nd))) continue;
          const ac = a0 + (k + 0.5) * (len / nd), dw = 1.3;
          const bf = side * (hw - inset);                      // dormer face, set in from the wall
          const yb = top + (hw - Math.abs(bf)) * tp, yt = yb + 1.9;
          const bb2 = side * (hw - inset - 1.9 / tp);             // where its roof meets the main roof
          const u0 = winSp * 0.5 - dw;
          quad(P(ac - dw, bf, yb), P(ac + dw, bf, yb), P(ac + dw, bf, yt), P(ac - dw, bf, yt), wallCol, 0);
          // put the face's coordinates in the siding frame so a window row lands in it
          for (let q = 0; q < 6; q++) {
            const o = bb.length - 18 + q * 3;
            bb[o + 1] = u0 + bb[o + 1];
            bb[o + 2] = 1.5 + bb[o + 2];
          }
          for (const sd of [-1, 1]) tri([P(ac + sd * dw, bf, yb), [0, 0]], [P(ac + sd * dw, bf, yt), [0, 1.9]], [P(ac + sd * dw, bb2, yt), [1.9 / tp, 1.9]], wallCol, 0);
          const pk = yt + dw * 0.9, bb3 = side * (hw - inset - (pk - yb) / tp);   // the little ridge runs back into the slope
          for (const sd of [-1, 1]) {
            tri([P(ac + sd * (dw + 0.25), bf + side * 0.3, yt - 0.2), [0, 0]], [P(ac, bf + side * 0.3, pk), [dw, 1]], [P(ac, bb3, pk), [dw, 3]], roofCol, 1);
            tri([P(ac + sd * (dw + 0.25), bf + side * 0.3, yt - 0.2), [0, 0]], [P(ac, bb3, pk), [dw, 3]], [P(ac + sd * (dw + 0.25), bb2, yt - 0.2), [0, 3]], roofCol, 1);
          }
          tri([P(ac - dw, bf, yt), [0, 0]], [P(ac + dw, bf, yt), [2 * dw, 0]], [P(ac, bf, pk), [dw, dw]], wallCol, 0);
        }
      }
    }
    if (hw * 2 * len > bestA) { bestA = hw * 2 * len; chimney = { P, a: a0 + len * (0.2 + rnd() * 0.6), b: (rnd() - 0.5) * hw * 0.6, ridge }; main = { P, a0, a1, hw, len, ends: [!e0, !e1], ridge, alongU, bc }; }
  }
  /** A stone stack from y0 to y1, with a cap course. */
  const stack = (P, a, b, w, d, y0, y1) => {
    const ring = (g, h0, h1) => { const c = [[a - w - g, b - d - g], [a + w + g, b - d - g], [a + w + g, b + d + g], [a - w - g, b + d + g]]; for (let i = 0; i < 4; i++) { const A = c[i], B = c[(i + 1) % 4]; quad(P(A[0], A[1], h0), P(B[0], B[1], h0), P(B[0], B[1], h1), P(A[0], A[1], h1), wallCol, 3); } quad(...c.map((q) => P(q[0], q[1], h1)), wallCol, 3); };
    ring(0, y0, y1 - 0.35);
    ring(0.12, y1 - 0.35, y1);
  };
  if (main && paradise && bestA > 200) {
    // a great chimney climbs the outside of each gable, a little off the ridge
    for (const [k, a] of [[0, main.a0], [1, main.a1]]) if (main.ends[k]) stack(main.P, a + (k ? 0.45 : -0.45), main.hw * 0.24, 0.75, 1.15, g0 - 1.5, main.ridge + 1.6);
  } else if (chimney && bestA > 60) stack(chimney.P, chimney.a, chimney.b, 0.6, 0.8, top, chimney.ridge + 1.2 + rnd());

  if (main && !inn && main.len > 5 && bestA > 24) {
    // the porch: a lean-to on log posts along the front, with a rail, steps and the door behind it
    const { P, a0, a1, hw, len, bc, alongU } = main;
    const drop = (side) => { const q = P((a0 + a1) / 2, side * (hw + 4), 0); return Math.abs(ground(q[0], q[2]) - g0); };
    const free = (side) => !(inPoly && inPoly(...(alongU ? [(a0 + a1) / 2, bc + side * (hw + 1.2)] : [bc + side * (hw + 1.2), (a0 + a1) / 2])));
    const side = !free(1) || (free(-1) && drop(-1) < drop(1)) ? -1 : 1;
    if (!free(side)) return;
    const w = Math.min(len - 0.6, big ? 13 : Math.max(4, len * 0.62)), m = (a0 + a1) / 2 + (rnd() - 0.5) * Math.max(0, len - w - 0.6) * 0.8, p0 = m - w / 2, p1 = m + w / 2;
    const depth = 2.3, bi = side * (hw + 0.02), bo = side * (hw + depth), be = side * (hw + depth + 0.45), fl = g0 + 0.3;
    const yi = Math.max(top - 0.75 * tp + 0.12, g0 + 2.75), yo = yi - 0.55, ye = yi - 0.55 - 0.45 * 0.24;
    const Ls = Math.hypot(depth + 0.45, yi - ye);
    // roof, its edge board, deck and skirt
    tri([P(p0 - 0.35, be, ye), [0, 0]], [P(p1 + 0.35, be, ye), [w, 0]], [P(p1 + 0.35, bi, yi), [w, Ls]], roofCol, 1);
    tri([P(p0 - 0.35, be, ye), [0, 0]], [P(p1 + 0.35, bi, yi), [w, Ls]], [P(p0 - 0.35, bi, yi), [0, Ls]], roofCol, 1);
    quad(P(p0 - 0.35, be, ye - 0.16), P(p1 + 0.35, be, ye - 0.16), P(p1 + 0.35, be, ye), P(p0 - 0.35, be, ye), trimCol, 2);
    quad(P(p0, bi, fl), P(p1, bi, fl), P(p1, bo, fl), P(p0, bo, fl), trimCol, 2);
    const low = Math.min(...[[p0, bo], [p1, bo], [m, bo]].map(([a, b]) => { const q = P(a, b, 0); return ground(q[0], q[2]); })) - 0.4;
    for (const [A, B] of [[[p0, bo], [p1, bo]], [[p0, bi], [p0, bo]], [[p1, bi], [p1, bo]]]) quad(P(A[0], A[1], low), P(B[0], B[1], low), P(B[0], B[1], fl), P(A[0], A[1], fl), wallCol, 3);
    log(P(p0 - 0.3, bo, yo - 0.14), P(p1 + 0.3, bo, yo - 0.14), 0.15, logCol, 8);
    const np = Math.max(2, Math.round(w / 2.6)), gap = Math.floor(np / 2), at = (k) => p0 + 0.2 + k / np * (w - 0.4);
    for (let k = 0; k <= np; k++) {
      log(P(at(k), bo, fl), P(at(k), bo, yo - 0.25), 0.16, logCol, 9);
      if (k < np && k !== gap) for (const h of [0.42, 0.9]) log(P(at(k), bo, fl + h), P(at(k + 1), bo, fl + h), 0.065, logCol, 6);
      // knee braces
      for (const q of [-1, 1]) if (k + q >= 0 && k + q <= np) log(P(at(k), bo, yo - 0.85), P(at(k) + q * 0.6, bo, yo - 0.25), 0.07, logCol, 6);
    }
    const ds = (at(gap) + at(gap + 1)) / 2, dn = side * 0.05;
    for (let k = 0; k < 3; k++) {
      const b0 = bo + side * k * 0.32, b1 = bo + side * (k + 1) * 0.32, h = fl - 0.17 * (k + 1), h2 = low;
      quad(P(ds - 0.9, b0, h), P(ds + 0.9, b0, h), P(ds + 0.9, b1, h), P(ds - 0.9, b1, h), trimCol, 2);
      quad(P(ds - 0.9, b1, h2), P(ds + 0.9, b1, h2), P(ds + 0.9, b1, h), P(ds - 0.9, b1, h), trimCol, 2);
    }
    const door = trimCol.clone().multiplyScalar(0.55);
    quad(P(ds - 0.62, bi + dn, fl), P(ds + 0.62, bi + dn, fl), P(ds + 0.62, bi + dn, fl + 2.2), P(ds - 0.62, bi + dn, fl + 2.2), logCol, 2);
    quad(P(ds - 0.5, bi + dn * 1.6, fl), P(ds + 0.5, bi + dn * 1.6, fl), P(ds + 0.5, bi + dn * 1.6, fl + 2.08), P(ds - 0.5, bi + dn * 1.6, fl + 2.08), door, 2);
  }
}

const _cream = new THREE.Color().setRGB(0.66, 0.6, 0.49);

/** Fallback for irregular footprints: a hip roof rising to an inset ridge. */
function hipRoof(pts, cx, cz, ext, { top, roofCol, push, quad }) {
  const n = pts.length;
  const roofH = Math.min(9, ext * 0.45);
  const inset = pts.map((p) => new THREE.Vector2(cx + (p.x - cx) * 0.25, cz + (p.y - cz) * 0.25));
  const eave = pts.map((p) => new THREE.Vector2(cx + (p.x - cx) * 1.08, cz + (p.y - cz) * 1.08));
  for (let i = 0; i < n; i++) {
    const a = pts[i], c = pts[(i + 1) % n];
    const ea = eave[i], ec = eave[(i + 1) % n], ia = inset[i], ic = inset[(i + 1) % n];
    const slope = Math.hypot(Math.hypot(ia.x - ea.x, ia.y - ea.y), roofH + 0.3);
    const Le = Math.hypot(ec.x - ea.x, ec.y - ea.y);
    push(ea.x, top - 0.3, ea.y, roofCol, 1, 0, 0); push(ec.x, top - 0.3, ec.y, roofCol, 1, Le, 0); push(ic.x, top + roofH, ic.y, roofCol, 1, Le, slope);
    push(ea.x, top - 0.3, ea.y, roofCol, 1, 0, 0); push(ic.x, top + roofH, ic.y, roofCol, 1, Le, slope); push(ia.x, top + roofH, ia.y, roofCol, 1, 0, slope);
    quad([ea.x, top - 0.62, ea.y], [ec.x, top - 0.62, ec.y], [ec.x, top - 0.3, ec.y], [ea.x, top - 0.3, ea.y], roofCol, 2);
    quad([a.x, top, a.y], [c.x, top, c.y], [ec.x, top - 0.62, ec.y], [ea.x, top - 0.62, ea.y], roofCol, 2);
  }
  const tris = THREE.ShapeUtils.triangulateShape(inset, []);
  for (const t of tris) {
    const A = inset[t[0]], B = inset[t[1]], Cc = inset[t[2]];
    push(A.x, top + roofH, A.y, roofCol, 1, A.x, A.y); push(Cc.x, top + roofH, Cc.y, roofCol, 1, Cc.x, Cc.y); push(B.x, top + roofH, B.y, roofCol, 1, B.x, B.y);
  }
}
