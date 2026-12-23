import * as THREE from 'three';
import { lambert } from '../world/materials.js';
import { fbm, valueNoise, smoothstep } from '../core/noise.js';
import { mix, smin, smax, limbSdf, ball, slab, sculpt } from '../core/sculpt.js';

/**
 * The hiker, sculpted rather than assembled: every garment is a distance field
 * (rounded limbs blended together, folds pressed in at the elbows and knees)
 * turned into a smooth mesh when the game loads, and skinned to one skeleton.
 * Softshell jacket, trekking trousers, leather boots, a 45-litre pack and a
 * brimmed hat. Animated procedurally (walk/run cycle, idle breathing, jump pose).
 */

// joints in the rest pose (metres, feet at 0)
const HIP = [0.095, 0.9, 0], KNEE = [0.1, 0.48, 0.012], ANKLE = [0.1, 0.085, -0.01], SHO = [0.185, 1.45, -0.005], ELB = [0.225, 1.17, -0.012], WRI = [0.235, 0.915, 0.02];
const folds = (x, y, z, c, r, amp) => {
  const d = Math.hypot(x - c[0], y - c[1], z - c[2]);
  if (d > r) return 0;
  return amp * (1 - d / r) * (1 - 2 * Math.abs(Math.sin(((y - c[1]) * 62 + 4.5 * valueNoise(x * 17 + 3, z * 17 + y * 11) + (z - c[2]) * 34 + x * 18))) ** 0.7);
};

export class Character {
  /** shapes: the garments already sculpted and thinned out (assets/lite/hiker.bin), for machines without a GPU */
  constructor(atmo, shapes = null) {
    let part = 0;
    this.root = new THREE.Group();
    this.root.name = 'hiker';
    const bone = (parent, x, y, z) => { const b = new THREE.Bone(); b.position.set(x, y, z); parent.add(b); return b; };
    const body = (this.body = bone(this.root, 0, 0.95, 0)), torso = (this.torso = bone(body, 0, 0.12, 0)), head = (this.head = bone(torso, 0, 0.5, 0));
    const limb = (parent, base, s, a, b) => { const pivot = bone(parent, s * a[0], a[1] - base, a[2]); return { pivot, knee: bone(pivot, s * (b[0] - a[0]), b[1] - a[1], b[2] - a[2]) }; };
    this.armL = limb(torso, 1.07, -1, SHO, ELB); this.armR = limb(torso, 1.07, 1, SHO, ELB);
    this.legL = limb(body, 0.95, -1, HIP, KNEE); this.legR = limb(body, 0.95, 1, HIP, KNEE);
    const bones = [body, torso, head, this.armL.pivot, this.armL.knee, this.armR.pivot, this.armR.knee, this.legL.pivot, this.legL.knee, this.legR.pivot, this.legR.knee];
    this.root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);

    // cloth, leather and skin: a fine weave or grain, soft wear, darker in the folds
    const mat = (hex, { weave = 0, grain = 0.25, scale = 60, rough = '', r = 0.8 } = {}) => lambert(atmo, { color: new THREE.Color(hex) }, {
      key: `hiker-${weave}-${grain}-${scale}-${rough.length}`, rough: r,
      vertexPars: 'attribute vec3 aBind; varying vec3 vBind;', vertexBegin: 'vBind = aBind;',
      fragmentPars: 'varying vec3 vBind; float hkH(vec3 p) { return vnoise(p.xy * SC_ + p.z * SC_ * 0.7) * 0.6 + vnoise(p.zy * SC_ * 2.1 + p.x * SC_) * 0.4; }'.replaceAll('SC_', scale.toFixed(1)),
      colorFragment: `{
        float wear = vnoise(vBind.xy * 9.0 + vBind.z * 7.0) * 0.6 + vnoise(vBind.zy * 27.0) * 0.4;
        diffuseColor.rgb *= 0.78 + 0.4 * wear;
        ${weave ? `float w_ = sin(vBind.y * ${weave.toFixed(1)}) * sin((vBind.x + vBind.z) * ${weave.toFixed(1)}); diffuseColor.rgb *= 1.0 + 0.1 * w_ * (1.0 - smoothstep(1.0, 5.0, length(vWorldPos - cameraPosition)));` : ''}
        ${rough}
      }`,
      normalFragment: `{
        float e_ = 0.004, h0_ = hkH(vBind);
        vec3 g_ = vec3(hkH(vBind + vec3(e_, 0, 0)) - h0_, hkH(vBind + vec3(0, e_, 0)) - h0_, hkH(vBind + vec3(0, 0, e_)) - h0_);
        normal = normalize(normal - (viewMatrix * vec4(g_, 0.0)).xyz * ${grain.toFixed(2)});
      }`,
      // cloth catches a little light along its edge
      lightsEnd: '{ float r_ = pow(1.0 - max(dot(normal, normalize(vViewPosition)), 0.0), 3.0); reflectedLight.indirectDiffuse += diffuseColor.rgb * (uLightColor * 0.03 + uSkyRim) * r_; }'.replace('uSkyRim', 'uHorizon * 0.25'),
    });
    const M = {
      jacket: mat('#39434a', { weave: 900, r: 0.6 }), trousers: mat('#3d3b34', { weave: 1100 }), boot: mat('#4e3423', { grain: 0.5, scale: 110, r: 0.42 }), sole: mat('#1d1b1a', { r: 0.6 }),
      pack: mat('#63301f', { weave: 700, grain: 0.35, r: 0.65 }), strap: mat('#1f2123', { weave: 1500 }), roll: mat('#42473a', { grain: 0.4, scale: 40 }),
      skin: mat('#a87556', { grain: 0.08, scale: 140, r: 0.5 }), hair: mat('#33241a', { grain: 0.9, scale: 160, r: 0.5 }), hat: mat('#77674b', { weave: 800 }),
    };

    /** Skin weights: how close each vertex is to each bone it may follow. */
    const put = (make, material, rig) => {
      const geo = shapes ? shapes(part++) : make();
      const P = geo.attributes.position, si = new Uint16Array(P.count * 4), sw = new Float32Array(P.count * 4);
      for (let i = 0; i < P.count; i++) rig(P.getX(i), P.getY(i), P.getZ(i)).forEach(([b, w], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = w; });
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      const m = new THREE.SkinnedMesh(geo, material);
      m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
      this.root.add(m); m.bind(skeleton, new THREE.Matrix4());
      return m;
    };
    const rigid = (b) => () => [[b, 1]];
    const upperRig = (x, y, z) => {
      const L = x < 0, a = L ? 3 : 5, ax = Math.abs(x), arm = smoothstep(-0.035, 0.05, ax - 0.17 + (1.42 - y) * 0.08) * smoothstep(1.56, 1.46, y), fore = smoothstep(ELB[1] + 0.05, ELB[1] - 0.05, y) * arm, waist = smoothstep(1.13, 0.98, y) * (1 - arm);
      return [[a, arm - fore], [a + 1, fore], [0, waist], [1, Math.max(0, 1 - arm - waist)]];
    };
    const lowerRig = (x, y, z) => {
      const a = x < 0 ? 7 : 9, leg = smoothstep(0.96, 0.84, y), shin = smoothstep(KNEE[1] + 0.06, KNEE[1] - 0.06, y);
      return [[0, 1 - leg], [a, leg * (1 - shin)], [a + 1, leg * shin]];
    };

    // --- jacket
    const jacket = (x, y, z) => {
      const ax = Math.abs(x);
      let d = limbSdf(x, y, z, [0, 1.36, -0.012], [0, 1.02, 0], 0.158, 0.142, 0.72);
      d = smin(d, limbSdf(ax, y, z, [0.03, 1.455, -0.015], [0.15, 1.445, -0.012], 0.075, 0.066), 0.07);
      d = smin(d, limbSdf(ax, y, z, [0.02, 0.98, 0], [0.05, 0.89, 0], 0.142, 0.13, 0.78), 0.05);
      const arm = smin(limbSdf(ax, y, z, SHO, ELB, 0.064, 0.05), limbSdf(ax, y, z, ELB, WRI, 0.05, 0.038), 0.03);
      d = smin(d, arm, 0.03);
      d = smin(d, limbSdf(x, y, z, [0, 1.48, -0.012], [0, 1.545, -0.004], 0.074, 0.069), 0.025);          // collar
      d = smax(d, 0.872 - y + (ax > 0.17 ? -1 : 0), 0.008); d = smax(d, (ax > 0.17 ? 0.925 : 0) - y, 0.006);   // hem and cuffs
      d += folds(ax, y, z, ELB, 0.16, 0.006) + folds(ax, y, z, [0.13, 1.38, 0.02], 0.12, 0.003) + folds(ax, y, z, [0.07, 1.0, 0.05], 0.19, 0.0045);
      d += (Math.abs(fbm(x * 13 + 5, y * 6 + z * 9, 3) - 0.45) * 2.6 - 0.35) * 0.011;
      if (z > 0.05) d += 0.004 * Math.exp(-((x / 0.004) ** 2));   // the zip
      return d;
    };
    put(() => sculpt(jacket, [-0.34, 0.84, -0.2], [0.34, 1.6, 0.2], 0.0115), M.jacket, upperRig);
    // --- trousers
    const trousers = (x, y, z) => {
      const ax = Math.abs(x);
      let d = limbSdf(ax, y, z, [0.03, 0.97, 0], [0.055, 0.9, -0.008], 0.125, 0.125, 0.8);
      const leg = smin(limbSdf(ax, y, z, [HIP[0], 0.86, -0.006], KNEE, 0.1, 0.076), limbSdf(ax, y, z, KNEE, [ANKLE[0], 0.1, ANKLE[2]], 0.073, 0.07), 0.04);
      d = smin(d, leg, 0.045);
      d = smin(d, limbSdf(ax, y, z, [0.1, 0.37, -0.022], [0.1, 0.3, -0.02], 0.074, 0.072), 0.03);
      d = smax(d, 0.095 - y, 0.006);
      d += folds(ax, y, z, KNEE, 0.2, 0.0065) + folds(ax, y, z, [0.07, 0.86, 0.05], 0.14, 0.004) + folds(ax, y, z, [0.1, 0.13, 0], 0.15, 0.0075);
      return d + (Math.abs(fbm(x * 15 + 9, y * 5 + z * 9, 3) - 0.45) * 2.6 - 0.35) * 0.012;
    };
    put(() => sculpt(trousers, [-0.21, 0.07, -0.17], [0.21, 1.02, 0.17], 0.0115), M.trousers, lowerRig);
    // --- boots, a rubber sole under stitched leather
    for (const s of [-1, 1]) {
      const X = (x) => x * s - 0.1;
      const last = (x, z, g) => Math.hypot(Math.max(Math.abs(x - 0.008 * smoothstep(0, 0.12, z)) - (0.028 + 0.012 * smoothstep(-0.05, 0.1, z)), 0), Math.max(Math.abs(z - 0.035) - 0.098, 0)) - g;
      const up = (x0, y, z) => {
        const x = X(x0);
        let d = smin(limbSdf(x, y, z, [0, 0.18, -0.018], [0, 0.07, -0.014], 0.052, 0.05), limbSdf(x, y, z, [0.002, 0.058, -0.02], [0.006, 0.042, 0.112], 0.046, 0.038), 0.045);
        d = smax(d, 0.022 - y, 0.004); d = smax(d, y - 0.175, 0.01);
        if (z > 0.0 && z < 0.085 && Math.abs(x) < 0.024) d -= 0.004 * Math.max(0, Math.sin(z * 260 + y * 120));   // laces
        return d + (fbm(x0 * 30, z * 24 + y * 30, 2) - 0.4) * 0.004;
      };
      put(() => sculpt(up, [s * 0.1 - 0.075, 0, -0.09], [s * 0.1 + 0.075, 0.2, 0.175], 0.007), M.boot, rigid(s < 0 ? 8 : 10));
      const sole = (x0, y, z) => smax(smax(last(X(x0), z, 0.026), y - 0.034, 0.004), -y - 0.002 + 0.007 * (Math.sin(z * 190) > 0.2 ? 1 : 0), 0.002);
      put(() => sculpt(sole, [s * 0.1 - 0.085, -0.015, -0.11], [s * 0.1 + 0.085, 0.045, 0.18], 0.006), M.sole, rigid(s < 0 ? 8 : 10));
      // --- hands, relaxed
      const h0 = [WRI[0], WRI[1] + 0.02, WRI[2]], palm = [WRI[0] + 0.002, 0.845, 0.03];
      const hand = (x0, y, z) => {
        const x = x0 * s; let d = smin(limbSdf(x, y, z, h0, [palm[0], 0.89, 0.026], 0.026, 0.025), ball(x, y, z, palm, [0.019, 0.045, 0.036]), 0.02);
        for (let k = 0; k < 4; k++) { const zz = 0.052 - k * 0.0165, L = [0.05, 0.057, 0.054, 0.044][k]; d = smin(d, smin(limbSdf(x, y, z, [palm[0], 0.815, zz], [palm[0] - 0.006, 0.815 - L * 0.5, zz], 0.0088, 0.0082), limbSdf(x, y, z, [palm[0] - 0.006, 0.815 - L * 0.5, zz], [palm[0] - 0.026, 0.815 - L, zz + 0.002], 0.0082, 0.007), 0.004), 0.005); }
        return smin(d, limbSdf(x, y, z, [palm[0] - 0.006, 0.862, 0.058], [palm[0] - 0.02, 0.812, 0.078], 0.012, 0.0085), 0.012);
      };
      put(() => sculpt(hand, [s > 0 ? 0.17 : -0.29, 0.73, -0.03], [s > 0 ? 0.29 : -0.17, 0.96, 0.12], 0.0058), M.skin, rigid(s < 0 ? 4 : 6));
    }
    // --- head and neck
    const face = (x, y, z) => {
      const ax = Math.abs(x);
      let d = ball(x, y, z, [0, 1.71, -0.012], [0.077, 0.1, 0.097]);
      d = smin(d, ball(x, y, z, [0, 1.655, 0.022], [0.058, 0.074, 0.068]), 0.04);
      d = smin(d, limbSdf(x, y, z, [0, 1.62, -0.018], [0, 1.47, -0.016], 0.047, 0.047), 0.03);
      d = smin(d, limbSdf(x, y, z, [0, 1.7, 0.084], [0, 1.668, 0.102], 0.009, 0.014), 0.012);
      d = smin(d, ball(ax, y, z, [0.081, 1.69, -0.012], [0.011, 0.032, 0.02]), 0.008);
      return smin(d, ball(ax, y, z, [0.034, 1.718, 0.066], [0.022, 0.01, 0.016]), 0.012);
    };
    put(() => sculpt(face, [-0.12, 1.44, -0.14], [0.12, 1.83, 0.14], 0.0085), M.skin, (x, y) => { const w = smoothstep(1.52, 1.6, y); return [[1, 1 - w], [2, w]]; });
    // sunglasses: two dark lenses and their arms
    const shades = (x, y, z) => { const ax = Math.abs(x); return Math.min(smax(ball(ax, y, z, [0.034, 1.7, 0.062], [0.029, 0.021, 0.03]), 0.066 - z, 0.003), limbSdf(ax, y, z, [0.06, 1.708, 0.06], [0.083, 1.704, -0.03], 0.0035, 0.003), limbSdf(x, y, z, [-0.012, 1.707, 0.09], [0.012, 1.707, 0.09], 0.003, 0.003)); };
    put(() => sculpt(shades, [-0.1, 1.66, -0.05], [0.1, 1.74, 0.11], 0.005), M.strap, rigid(2));
    const hair = (x, y, z) => {
      let d = ball(x, y, z, [0, 1.712, -0.02], [0.086, 0.1, 0.1]);
      d = smax(d, -limbSdf(x, y, z, [-0.05, 1.66, 0.11], [0.05, 1.66, 0.11], 0.1, 0.1), 0.012);
      d = smax(d, 1.6 - y + z * 0.25, 0.012);
      return d + (Math.sin(x * 260 + 9 * valueNoise(y * 20, z * 20)) * 0.5 + fbm(x * 60, y * 20 + z * 50, 2) - 0.5) * 0.005;
    };
    put(() => sculpt(hair, [-0.11, 1.56, -0.14], [0.11, 1.83, 0.1], 0.0085), M.hair, rigid(2));
    // --- hat: a creased crown on a brim that dips front and back
    const hat = (x, y, z) => {
      const r = Math.hypot(x, z + 0.015), dip = 0.9 * x * x - 0.35 * z * z * Math.sign(1), by = 1.752 + dip;
      const brim = Math.max(Math.abs(y - by - (r > 0.14 ? 0.004 * Math.sin(Math.atan2(z, x) * 3) : 0)) - 0.0065, r - 0.178);
      let crown = ball(x, y, z + 0.015, [0, 1.752, 0], [0.1, 0.112, 0.114]);
      crown = smax(crown, 1.745 - y, 0.004); crown = smax(crown, -limbSdf(x, y, z, [0, 1.89, -0.08], [0, 1.888, 0.06], 0.03, 0.03), 0.02);
      return smin(brim, crown, 0.012);
    };
    put(() => sculpt(hat, [-0.2, 1.7, -0.21], [0.2, 1.88, 0.19], 0.0085), M.hat, rigid(2));
    put(() => sculpt((x, y, z) => { const r = Math.hypot(x * 1.12, z + 0.015); return Math.max(Math.abs(r - 0.1125) - 0.006, Math.abs(y - 1.772 - 0.9 * x * x * 0.4) - 0.011); }, [-0.13, 1.74, -0.15], [0.13, 1.81, 0.12], 0.0075), M.strap, rigid(2));
    // --- the pack: a tall bag with a lid, front pocket, side bottles' sleeves, and its harness
    const bag = (x, y, z) => {
      const bulge = 0.02 * (1 - ((y - 1.24) / 0.3) ** 2);
      let d = slab(x, y, z, [0, 1.235, -0.232], [0.142 + bulge, 0.255, 0.092 + bulge * 0.7], 0.06);
      d = smin(d, slab(x, y, z, [0, 1.17, -0.335], [0.1, 0.13, 0.035], 0.03), 0.012);
      d = smin(d, slab(Math.abs(x), y, z, [0.158, 1.09, -0.23], [0.025, 0.09, 0.05], 0.022), 0.01);
      d = Math.min(d, slab(x, y, z, [0, 1.515, -0.228], [0.15, 0.055, 0.115], 0.045));
      d += (fbm(x * 12 + 2, y * 10 + z * 11, 3) - 0.45) * 0.014;
      return d + 0.0025 * Math.exp(-(((Math.abs(x) - 0.085) / 0.004) ** 2));
    };
    put(() => sculpt(bag, [-0.21, 0.94, -0.4], [0.21, 1.6, -0.09], 0.0105), M.pack, rigid(1));
    const harness = (x, y, z) => {
      const ax = Math.abs(x);
      // shoulder straps hug the jacket; the belt goes round the hips
      const skin_ = jacket(x, y, z), on = Math.abs(skin_ - 0.008) - 0.007;
      const sx = mix(0.105, 0.135, smoothstep(1.4, 1.15, y)), strap = Math.max(on, Math.abs(ax - sx) - 0.026, 1.1 - y, y - 1.56 - 0.02);
      const belt = Math.max(on, Math.abs(y - 0.985 + 0.02 * smoothstep(0, 0.12, z)) - 0.023, ax - 0.185);
      const chest = Math.max(on, Math.abs(y - 1.345) - 0.0085, ax - 0.115, -z);
      let d = Math.min(ax < 0.18 || y < 1.03 ? Math.min(strap, belt) : 1, chest);
      for (const q of [-1, 1]) d = Math.min(d, Math.max(slab(x, y, z, [q * 0.085, 1.27, -0.345], [0.009, 0.3, 0.05], 0.004), -slab(x, y, z, [0, 1.235, -0.232], [0.13, 0.255, 0.1], 0.05)));
      return d;
    };
    put(() => sculpt(harness, [-0.22, 0.93, -0.4], [0.22, 1.6, 0.19], 0.0095), M.strap, (x, y) => { const w = smoothstep(1.13, 0.98, y); return [[0, w], [1, 1 - w]]; });
    // a foam mat rolled under the bag
    const roll = (x, y, z) => { const r = Math.hypot(y - 0.905, z + 0.235); return Math.max(r - 0.062 + 0.0016 * Math.sin(r * 520 + Math.atan2(y - 0.905, z + 0.235)), Math.abs(x) - 0.245) + 0.006 * Math.exp(-(((Math.abs(x) - 0.13) / 0.008) ** 2)); };
    put(() => sculpt(roll, [-0.26, 0.83, -0.31], [0.26, 0.98, -0.16], 0.0085), M.roll, rigid(1));

    this.phase = 0;
    this.blend = 0;
  }

  /** speed in m/s, grounded flag, dt seconds */
  animate(speed, grounded, dt, time) {
    const moving = Math.min(1, speed / 1.5);
    this.blend += (moving - this.blend) * Math.min(1, dt * 8);
    const run = Math.min(1, Math.max(0, (speed - 3) / 4));
    this.phase += dt * (2.2 + speed * 1.15);
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    const amp = (0.55 + run * 0.35) * this.blend;
    const b = this.blend;

    if (!grounded) {
      this.legL.pivot.rotation.x = -0.7; this.legL.knee.rotation.x = 1.0;
      this.legR.pivot.rotation.x = 0.2; this.legR.knee.rotation.x = 0.4;
      this.armL.pivot.rotation.x = -1.2; this.armR.pivot.rotation.x = -1.0;
      this.armL.pivot.rotation.z = -0.3; this.armR.pivot.rotation.z = 0.3;
      this.body.position.y = 0.95;
      return;
    }
    this.legL.pivot.rotation.x = s * amp;
    this.legR.pivot.rotation.x = -s * amp;
    this.legL.knee.rotation.x = Math.max(0, -c) * amp * 1.4 + 0.05;
    this.legR.knee.rotation.x = Math.max(0, c) * amp * 1.4 + 0.05;
    this.armL.pivot.rotation.x = -s * amp * 0.8;
    this.armR.pivot.rotation.x = s * amp * 0.8;
    this.armL.knee.rotation.x = -0.3 - run * 0.9 * b;
    this.armR.knee.rotation.x = -0.3 - run * 0.9 * b;
    this.armL.pivot.rotation.z = -0.08;
    this.armR.pivot.rotation.z = 0.08;
    const breathe = Math.sin(time * 1.8) * 0.008 * (1 - b);
    this.body.position.y = 0.95 + Math.abs(s) * 0.05 * b + breathe - 0.03 * b;
    this.torso.rotation.x = 0.08 * b + run * 0.18;
    this.torso.rotation.y = s * 0.08 * b;
    this.head.rotation.x = -this.torso.rotation.x * 0.6;
  }

  get stepPhase() { return this.phase; }
}
