import * as THREE from 'three';

/**
 * From a drawn scene to a finished picture:
 *
 *   scene       once, without multisampling, its view nudged by a fraction of a pixel each frame
 *   depth       linear, at half size, for everything below that asks how far away things are
 *   occlusion   what blocks the sky close by, and short contact shadows toward the sun
 *   light       the two applied where they belong: occlusion to skylight, contact shadows to sunlight
 *   clouds      over the scene
 *   motion      how far each pixel moved on screen: the camera's move, then the hiker's own limbs
 *   temporal    this frame woven into the ones before it: anti-aliasing, and detail beyond the size drawn
 *   blur        along each pixel's own motion, as long as a film shutter would be open
 *   lens        out of focus as a real lens has it, when something is close or a photo is being framed
 *   gear        what the hiker holds, always sharp
 *   bloom       light scattered in the lens, over six sizes; it moves light about and adds none
 *   grade       white balance, exposure, AgX tone curve, contrast, vignette, grain
 *
 * How each pixel's light divides between sun and sky comes with the scene: materials leave the part that
 * is not direct sunlight in alpha (see world/materials.js), and blended things push it toward one. A minus
 * sign marks leaves and grass: the wind moves them, which the motion buffer does not know.
 *
 * The scene is drawn at the size the governor allows (see perf.js) and the temporal pass rebuilds it at
 * full size, so a slower machine loses little sharpness. The canvas and the HUD never change.
 */
const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LUM = 'float lum3(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }';
const IGN = 'float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }';
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
const _m = new THREE.Matrix4(), _v = new THREE.Vector4(), _p = new THREE.Vector3(), _d = new THREE.Vector3();

export class Post {
  constructor(renderer, { ao = true, contact = ao, taa = true, blur = true, shaftSteps = 28 } = {}) {
    Object.assign(this, { renderer, ao, contact, taa, motionBlur: blur });
    this.scale = this.full = 1;
    const HDR = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const target = (o) => new THREE.WebGLRenderTarget(4, 4, { ...HDR, ...o });
    this.rt = target({ depthBuffer: true });
    this.rt.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
    this.zRT = target({ type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.hdr = target();                                   // the scene with light, occlusion and clouds settled
    const two = { type: THREE.UnsignedByteType, format: THREE.RGFormat };
    this.aoRT = target(two);                               // red: open to the sky, green: open to the sun
    this.aoBlurRT = target(two);
    this.velRT = target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.history = [target(), target()];
    this.outRT = target();
    this.pastRT = target();                                // what the next frame's water mirrors: the picture, and its depth in alpha
    this.tileRT = target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.nearRT = target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.overRT = null;                                    // the hiker's gear, made when it first comes out
    this.focusRT = [0, 1].map(() => target({ minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));   // one pixel: what the lens is focused on, in dioptres
    for (const rt of this.focusRT) rt.setSize(1, 1);
    this.lensRT = null;                                    // the picture through the lens, and two halves on the way there
    this.lensAmount = 0;
    this.bloomRT = Array.from({ length: 6 }, () => target());
    this.raysRT = target({ type: THREE.UnsignedByteType, format: THREE.RedFormat });
    this.shaftRT = target({ format: THREE.RedFormat });
    this.shaftBlurRT = target({ format: THREE.RedFormat });
    this.dynamic = [];                                     // skinned things that move by themselves
    this.frame = 0;
    this.stale = true;                                     // nothing worth keeping from the frames before
    this.prevVP = new THREE.Matrix4();
    this.prevCam = { p: new THREE.Vector3(1e9, 0, 0), d: new THREE.Vector3(), fov: 0 };
    this.lastTime = 0;
    this.jitter = new THREE.Vector2();
    this.mark = () => {};                                  // the benchmark's pass timer hooks in here
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const vs = VS;
    const pass = (uniforms, fragmentShader, more) => new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader, depthTest: false, depthWrite: false, ...more });
    const tex = (t = null) => ({ value: t }), v2 = (x = 0, y = 0) => ({ value: new THREE.Vector2(x, y) }), num = (x) => ({ value: x });

    // god rays: radial blur of the bright, open sky around the sun
    this.rays = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uAspect: { value: 1 } },
      vertexShader: vs,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse; uniform vec2 uSun; uniform float uAspect; varying vec2 vUv;
        float mask(vec2 uv) {
          vec3 c = texture2D(tDiffuse, uv).rgb;
          float l = dot(c, vec3(0.3, 0.55, 0.15));
          return smoothstep(0.55, 1.3, l);
        }
        void main() {
          vec2 dir = (uSun - vUv) / 40.0;
          vec2 uv = vUv;
          float acc = 0.0, w = 1.0;
          for (int i = 0; i < 40; i++) {
            acc += mask(uv) * w;
            w *= 0.965;
            uv += dir;
          }
          vec2 q = (vUv - uSun) * vec2(uAspect, 1.0);
          float fall = exp(-dot(q, q) * 2.2);
          gl_FragColor = vec4(vec3(acc / 40.0 * fall), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });

    // --- depth ----------------------------------------------------------------
    const DEPTH = /* glsl */ `
      uniform sampler2D tDepth;
      uniform float uNear, uFar, uLog;
      uniform vec2 uProj; // projectionMatrix[0][0], [1][1]
      float viewZ(float d) {
        if (uLog > 0.5) return exp2(d * log2(uFar + 1.0)) - 1.0;
        return (uFar * uNear / (uFar - uNear)) / (d + uNear / (uFar - uNear));
      }
      vec3 viewPos(vec2 uv) {
        float z = viewZ(texture2D(tDepth, uv).r);
        vec2 ndc = uv * 2.0 - 1.0;
        return vec3(ndc.x * z / uProj.x, ndc.y * z / uProj.y, -z);
      }`;
    for (const [k, v] of Object.entries(this)) for (const rt of [v].flat()) if (rt?.isRenderTarget) rt.texture.name = k;   // for the browser's GPU tools
    const depthUniforms = () => ({ tDepth: tex(this.rt.depthTexture), uNear: num(0.3), uFar: num(1000), uLog: num(0), uProj: v2(1, 1) });
    // (half the size: the middle of each pixel is a corner of four, so one is named, or rounding picks now one row and
    // now the next, and flat ground seems to have steps in it)
    this.zMat = pass({ ...depthUniforms(), uTexel: v2() }, `${DEPTH} uniform vec2 uTexel; varying vec2 vUv; void main() { gl_FragColor = vec4(viewZ(texture2D(tDepth, vUv - 0.5 * uTexel).r), 0.0, 0.0, 1.0); }`);
    this.pastMat = pass({ tNow: tex(), tZ: tex(this.zRT.texture) }, `uniform sampler2D tNow, tZ; varying vec2 vUv;
      void main() { gl_FragColor = vec4(min(texture2D(tNow, vUv).rgb, vec3(20.0)), min(texture2D(tZ, vUv).r, 60000.0)); }`);
    const LINEAR = /* glsl */ `
      uniform sampler2D tZ; uniform vec2 uProj;
      vec3 viewPos(vec2 uv) { float z = texture2D(tZ, uv).r; vec2 ndc = uv * 2.0 - 1.0; return vec3(ndc.x * z / uProj.x, ndc.y * z / uProj.y, -z); }`;
    const zUniforms = () => ({ tZ: tex(this.zRT.texture), uProj: v2(1, 1), uTexel: v2() });

    // --- what stands in the way of the sky, and of the sun -----------------------
    this.aoMat = pass({ ...zUniforms(), uRadius: num(1.6), uIntensity: num(1.75), uPxScale: num(1), uSeed: num(0), uSunV: { value: new THREE.Vector3(0, 1, 0) }, uContact: num(1), uReach: num(0), uSky: num(1) }, /* glsl */ `
      ${LINEAR}
      uniform vec2 uTexel; uniform float uRadius, uIntensity, uPxScale, uSeed, uContact, uReach, uSky; uniform vec3 uSunV;
      varying vec2 vUv;
      ${IGN}
      float skyOpen(vec3 P, vec3 N, float z, float rnd) {
        float R = uRadius * (1.0 + z * 0.012);
        float px = clamp(R * uPxScale / z, 3.0, 90.0);
        float ao = 0.0;
        const int S = 12;
        for (int i = 0; i < S; i++) {
          float t = (float(i) + 0.5) / float(S);
          float a = (float(i) * 2.39996 + rnd * 6.2832);
          vec2 off = vec2(cos(a), sin(a)) * px * sqrt(t) * uTexel;
          vec3 v = viewPos(vUv + off) - P;
          float vv = dot(v, v);
          float vn = dot(v, N);
          float fall = 1.0 - smoothstep(0.4 * R * R, R * R, vv);
          ao += max(0.0, vn - 0.03 * R) / (vv + 0.02 * R * R) * R * fall;
        }
        ao *= uIntensity / float(S);
        ao = 1.0 / (1.0 + ao * (1.0 + 0.6 * ao));   // (never black: light comes through leaves and off the ground)
        return mix(ao, 1.0, smoothstep(140.0, 260.0, z));
      }
      // walk toward the sun across the picture: whatever comes in front of the ray, close enough to be the
      // thing itself and not something nearer the eye, casts a shadow too fine for the shadow maps
      float sunOpen(vec3 P, vec3 N, float z, float rnd) {
        if (uContact <= 0.0 || dot(N, uSunV) < 0.02) return 1.0;
        // (and near by, far enough to meet the shadow map's, which start a little way off so nothing shades itself)
        float len = max(0.12 + 0.035 * z, uReach * (1.0 - smoothstep(8.0, 24.0, z))), thick = 0.05 + 0.022 * z;
        vec3 o = P + N * (0.004 + 0.0016 * z);
        const int S = 12;
        for (int i = 0; i < S; i++) {
          float t = (float(i) + rnd) / float(S);
          t = t * t * 0.8 + t * 0.2;
          vec3 q = o + uSunV * (len * t + 0.0015 * z);
          if (q.z > -0.05) break;
          vec2 uv = vec2(q.x * uProj.x, q.y * uProj.y) / -q.z * 0.5 + 0.5;
          if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
          float d = -q.z - texture2D(tZ, uv).r;
          if (d > 0.0008 * z && d < thick) return mix(1.0 - uContact * (1.0 - 0.6 * t * t), 1.0, smoothstep(55.0, 110.0, z));
        }
        return 1.0;
      }
      void main() {
        vec3 P = viewPos(vUv);
        float z = -P.z;
        if (z > 260.0) { gl_FragColor = vec4(1.0); return; }
        // normal from the flatter of the two neighbour differences on each axis
        vec3 l = viewPos(vUv - vec2(uTexel.x, 0.0)), r = viewPos(vUv + vec2(uTexel.x, 0.0));
        vec3 d = viewPos(vUv - vec2(0.0, uTexel.y)), u = viewPos(vUv + vec2(0.0, uTexel.y));
        vec3 dx = abs(r.z - P.z) < abs(P.z - l.z) ? r - P : P - l;
        vec3 dy = abs(u.z - P.z) < abs(P.z - d.z) ? u - P : P - d;
        vec3 N = normalize(cross(dx, dy));
        float rnd = fract(ign(gl_FragCoord.xy) + uSeed);
        gl_FragColor = vec4(uSky > 0.5 ? skyOpen(P, N, z, rnd) : 1.0, sunOpen(P, N, z, fract(rnd * 7.0 + uSeed)), 0.0, 1.0);
      }`);
    this.aoBlur = pass({ ...zUniforms(), tAO: tex() }, /* glsl */ `
      uniform sampler2D tZ, tAO; uniform vec2 uTexel;
      varying vec2 vUv;
      void main() {
        float z0 = texture2D(tZ, vUv).r, w = 0.0, wc = 0.0;
        vec2 s = vec2(0.0);
        for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
          vec2 o = vec2(x, y) + 0.5, uv = vUv + o * uTexel;
          float z = texture2D(tZ, uv).r;
          float k = 1.0 / (1.0 + abs(z - z0) / (0.02 * z0 + 0.05) * 4.0), kc = k * exp(-dot(o, o) * 0.7);   // contact shadows stay crisper
          vec2 a = texture2D(tAO, uv).rg;
          s += a * vec2(k, kc);
          w += k; wc += kc;
        }
        gl_FragColor = vec4(s / vec2(w, wc), 0.0, 1.0);
      }`);

    // --- volumetric light shafts: march each view ray through the sun's shadow
    // map, so sunlight scatters in the air only where it actually reaches ------
    this.shaftMat = new THREE.ShaderMaterial({
      uniforms: {
        ...depthUniforms(),
        tShadow: { value: null },
        uShadowM: { value: new THREE.Matrix4() },
        tShadow2: { value: null },
        uShadowM2: { value: new THREE.Matrix4() },
        uFarOn: { value: 0 },
        tHills: { value: null },
        uWorld: { value: new THREE.Vector2(1, 1) },
        uCamWorld: { value: new THREE.Matrix4() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMaxD: { value: 140 },
        uGround: { value: 0 },
      },
      defines: { STEPS: shaftSteps },
      vertexShader: vs,
      fragmentShader: /* glsl */ `
        precision highp sampler2DShadow;
        ${DEPTH}
        uniform sampler2DShadow tShadow, tShadow2;
        uniform mat4 uShadowM, uShadowM2, uCamWorld;
        uniform float uFarOn;
        uniform sampler2D tHills;
        uniform vec2 uWorld;
        uniform vec3 uSunDir;
        uniform float uMaxD, uGround;
        varying vec2 vUv;
        float lit(vec3 wp) {
          vec4 sc = uShadowM * vec4(wp, 1.0);
          sc.xyz /= sc.w;
          vec2 e = abs(sc.xy - 0.5);
          float in_ = 1.0 - smoothstep(0.42, 0.495, max(e.x, e.y));
          // the near map holds the trees close by, the far one the woods behind them; air is lit only if neither
          // stands in the way. Without a far map, air past the near one counts as half shaded
          float near = in_ > 0.0 ? mix(1.0, texture(tShadow, sc.xyz), in_) : 1.0;
          // nor do the hills: where they shade the ground, they shade the air low over it
          vec2 h = (wp.xz + uWorld.x) / uWorld.y;
          near *= mix(texture2D(tHills, h).r, 1.0, smoothstep(8.0, 90.0, wp.y - uGround));
          if (near < 0.004) return 0.0;
          if (uFarOn < 0.5) return near * mix(0.4, 1.0, in_);
          vec4 s2 = uShadowM2 * vec4(wp, 1.0);
          return near * texture(tShadow2, s2.xyz / s2.w);
        }
        void main() {
          float d = texture2D(tDepth, vUv).r;
          vec3 vp = viewPos(vUv);
          float dist = length(vp);
          // the sky (far plane) counts as open air out to the march range
          if (dist > 0.99 * uFar || d >= 1.0 || d <= 0.0) dist = uMaxD;
          vec3 ro = (uCamWorld * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vec3 rd = normalize((uCamWorld * vec4(vp, 0.0)).xyz);
          float L = min(dist, uMaxD);
          const int N = STEPS;
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float acc = 0.0;
          for (int i = 0; i < N; i++) {
            // denser samples near the camera, where shafts are sharpest
            float t = (float(i) + ign) / float(N);
            float s = t * t * L;
            vec3 p = ro + rd * s;
            // haze thins with height above the camera's ground
            float dens = exp(-max(p.y - uGround, 0.0) / 60.0);
            acc += lit(p) * dens * (2.0 * t * L / float(N));
          }
          float cosT = dot(rd, uSunDir);
          // Henyey-Greenstein forward scatter plus a little isotropic haze
          float g = 0.72;
          float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosT, 1.5) * 0.08;
          float ph = 0.05 + hg;
          gl_FragColor = vec4(acc / uMaxD * ph, 0.0, 0.0, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.shaftBlur = new THREE.ShaderMaterial({
      uniforms: { ...depthUniforms(), tAO: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: vs,
      fragmentShader: /* glsl */ `
        ${DEPTH}
        uniform sampler2D tAO; uniform vec2 uTexel;
        varying vec2 vUv;
        void main() {
          float z0 = viewZ(texture2D(tDepth, vUv).r);
          float s = 0.0, w = 0.0;
          for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
            vec2 uv = vUv + (vec2(x, y) + 0.5) * uTexel;
            float z = viewZ(texture2D(tDepth, uv).r);
            float k = 1.0 / (1.0 + abs(z - z0) / (0.02 * z0 + 0.05) * 4.0);
            s += texture2D(tAO, uv).r * k;
            w += k;
          }
          gl_FragColor = vec4(vec3(s / w), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });

    this.base = pass({ tDiffuse: tex(this.rt.texture), tAO: tex(this.aoBlurRT.texture), uStrength: num(1) }, /* glsl */ `
      uniform sampler2D tDiffuse, tAO; uniform float uStrength; varying vec2 vUv;
      void main() {
        vec4 c = texture2D(tDiffuse, vUv);
        if (uStrength > 0.0) {
          vec2 o = texture2D(tAO, vUv).rg;
          float sun = clamp(1.0 - abs(c.a), 0.0, 1.0);
          // light that gets into a hollow has bounced on the way: never quite black, a little warmer
          vec3 sky = mix(vec3(0.2, 0.19, 0.185), vec3(1.0), o.r);
          // and a crevice too fine for any shadow map keeps some of the sun out as well
          c.rgb *= sun * o.g * mix(0.6, 1.0, o.r) + (1.0 - sun) * sky;
        }
        gl_FragColor = vec4(min(c.rgb, vec3(500.0)), c.a < 0.0 ? 0.0 : 1.0);     // alpha from here on: does it keep still
      }`);

    // --- how far everything moved on screen -------------------------------------
    this.velMat = pass({ ...depthUniforms(), uJit: v2(), uReproj: { value: new THREE.Matrix4() } }, /* glsl */ `
      ${DEPTH}
      uniform vec2 uJit; uniform mat4 uReproj;
      varying vec2 vUv;
      void main() {
        float z = viewZ(texture2D(tDepth, vUv).r);
        vec2 now = vUv - uJit, ndc = now * 2.0 - 1.0;
        vec4 p = uReproj * vec4(ndc.x * z / uProj.x, ndc.y * z / uProj.y, -z, 1.0);
        gl_FragColor = vec4(now - (p.xy / p.w * 0.5 + 0.5), min(z, 60000.0), 1.0);
      }`);
    this.skinVel = new THREE.ShaderMaterial({
      uniforms: { ...depthUniforms(), uPrevBones: tex(), uPrevVP: { value: this.prevVP }, uNowVP: { value: new THREE.Matrix4() }, uSize: v2(1, 1) },
      vertexShader: /* glsl */ `
        #include <common>
        #include <skinning_pars_vertex>
        uniform mat4 uPrevVP, uNowVP;
        varying vec4 vNow, vPrev; varying float vZ;
        #ifdef USE_SKINNING
        uniform highp sampler2D uPrevBones;
        mat4 prevBone(float i) {
          int j = int(i) * 4;
          return mat4(texelFetch(uPrevBones, ivec2(j, 0), 0), texelFetch(uPrevBones, ivec2(j + 1, 0), 0), texelFetch(uPrevBones, ivec2(j + 2, 0), 0), texelFetch(uPrevBones, ivec2(j + 3, 0), 0));
        }
        #endif
        void main() {
          #include <skinbase_vertex>
          #include <begin_vertex>
          #include <skinning_vertex>
          vec4 before = vec4(position, 1.0);
          #ifdef USE_SKINNING
            // (bone matrices reach all the way to the world, so where the body stood is in them already)
            vec4 b = bindMatrix * vec4(position, 1.0);
            before = vec4((prevBone(skinIndex.x) * b * skinWeight.x + prevBone(skinIndex.y) * b * skinWeight.y + prevBone(skinIndex.z) * b * skinWeight.z + prevBone(skinIndex.w) * b * skinWeight.w).xyz, 1.0);
          #endif
          vec4 w = modelMatrix * vec4(transformed, 1.0), mv = viewMatrix * w;
          vNow = uNowVP * w;
          vPrev = uPrevVP * before;
          vZ = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        ${DEPTH}
        uniform vec2 uSize; varying vec4 vNow, vPrev; varying float vZ;
        void main() {
          if (vZ > viewZ(texture2D(tDepth, gl_FragCoord.xy / uSize).r) * 1.01 + 0.02) discard;   // something is in front of it
          gl_FragColor = vec4((vNow.xy / vNow.w - vPrev.xy / vPrev.w) * 0.5, vZ, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });

    // --- this frame woven into the last ones --------------------------------------
    this.taaMat = pass({ tNow: tex(this.hdr.texture), tPast: tex(), tVel: tex(this.velRT.texture), uIn: v2(1, 1), uOut: v2(1, 1), uJit: v2(), uExp: num(1), uKeep: num(1) }, /* glsl */ `
      uniform sampler2D tNow, tPast, tVel; uniform vec2 uIn, uOut, uJit; uniform float uExp, uKeep;
      varying vec2 vUv;
      // worked out in brightness as the eye will see it, so that one glint cannot outweigh its neighbours
      vec3 enc(vec3 c) { c *= uExp; c /= 1.0 + max(c.r, max(c.g, c.b)); return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
      vec3 dec(vec3 y) { vec3 c = max(vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z), 0.0); return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.002) / uExp; }
      vec3 past(vec2 uv) {   // Catmull-Rom from five reads
        vec2 p = uv * uOut, c = floor(p - 0.5) + 0.5, f = p - c, px = 1.0 / uOut;
        vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
        vec2 w12 = w1 + w2, t0 = (c - 1.0) * px, t3 = (c + 2.0) * px, t12 = (c + w2 / w12) * px;
        vec4 s = vec4(texture2D(tPast, vec2(t12.x, t0.y)).rgb, 1.0) * (w12.x * w0.y) + vec4(texture2D(tPast, vec2(t0.x, t12.y)).rgb, 1.0) * (w0.x * w12.y)
               + vec4(texture2D(tPast, t12).rgb, 1.0) * (w12.x * w12.y)
               + vec4(texture2D(tPast, vec2(t3.x, t12.y)).rgb, 1.0) * (w3.x * w12.y) + vec4(texture2D(tPast, vec2(t12.x, t3.y)).rgb, 1.0) * (w12.x * w3.y);
        return max(s.rgb / s.a, 0.0);
      }
      void main() {
        // where this pixel's content was drawn this frame, and the nine samples around it
        vec2 pos = (vUv + uJit) * uIn, mid = floor(pos) + 0.5, px = 1.0 / uIn;
        float k = uOut.x / uIn.x, best = 1e9, wsum = 0.0, near = 0.0, sway = 0.0;
        vec3 sum = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0), lo = vec3(9.0), hi = vec3(-9.0);
        vec2 at = mid;
        float sharp = min(3.7 * k * k, 9.0);       // a pixel wide, whichever size of pixel
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 q = mid + vec2(x, y), d = q - pos;
          vec4 s = texture2D(tNow, q * px);
          vec3 c = enc(s.rgb);
          sway += 1.0 - s.a;
          float w = exp(-sharp * dot(d, d));
          sum += c * w; wsum += w; near = max(near, w);
          m1 += c; m2 += c * c;
          lo = min(lo, c); hi = max(hi, c);
          float z = texture2D(tVel, q * px).b;
          if (z < best) { best = z; at = q; }       // edges move with whatever is in front
        }
        vec3 now = sum / wsum;
        vec2 vel = texture2D(tVel, at * px).rg, was = vUv - vel;
        if (uKeep < 0.5 || was.x < 0.0 || was.y < 0.0 || was.x > 1.0 || was.y > 1.0) { gl_FragColor = vec4(dec(now), 1.0); return; }
        // what was here before counts only as far as it could be here still
        vec3 h = enc(past(was)), mean = m1 / 9.0, dev = sqrt(max(m2 / 9.0 - mean * mean, 0.0));
        float speed = length(vel * uOut);
        vec3 e = dev * mix(1.35, 0.9, clamp(speed * 0.1, 0.0, 1.0)) + 0.0015;
        vec3 a = max(mean - e, lo), b = min(mean + e, hi), c0 = 0.5 * (a + b), ext = 0.5 * (b - a) + 1e-4, dv = h - c0, un = abs(dv / ext);
        float out_ = max(un.x, max(un.y, un.z));
        if (out_ > 1.0) h = c0 + dv / out_;
        // alpha counts the frames gathered here: a plain average at first, then the older ones fade. History that
        // had to be bent hard belongs to something that has moved on, so its count drops
        float n = texture2D(tPast, was).a * mix(1.0, 0.45, clamp(out_ * 0.25 - 0.4, 0.0, 1.0));
        float f = max(1.0 / (n + 1.0), mix(mix(0.06, 0.14, clamp(speed * 0.08, 0.0, 1.0)), 0.3, clamp(sway * 0.16, 0.0, 1.0) * smoothstep(28.0, 5.0, best)));
        // when scaling up, a pixel with no sample close by this time leans on the frames that had one
        f = mix(f, f * near, clamp((k - 1.0) * 1.4, 0.0, 0.85) * clamp(n * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(dec(mix(h, now, f)), min(n + 1.0, 24.0));
      }`);

    // --- motion blur (after McGuire): the fastest motion near each pixel decides how far to look ---
    this.tileMat = pass({ tVel: tex(this.velRT.texture), uCell: v2() }, /* glsl */ `
      uniform sampler2D tVel; uniform vec2 uCell; varying vec2 vUv;
      void main() {
        vec2 m = vec2(0.0); float b = 0.0;
        for (int y = 0; y < 7; y++) for (int x = 0; x < 7; x++) {
          vec2 v = texture2D(tVel, vUv + ((vec2(x, y) + 0.5) / 7.0 - 0.5) * uCell).rg; float l = dot(v, v);
          if (l > b) { b = l; m = v; }
        }
        gl_FragColor = vec4(m, 0.0, 1.0);
      }`);
    this.nearMat = pass({ tVel: tex(this.tileRT.texture), uCell: v2() }, /* glsl */ `
      uniform sampler2D tVel; uniform vec2 uCell; varying vec2 vUv;
      void main() {
        vec2 m = vec2(0.0); float b = 0.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 v = texture2D(tVel, vUv + vec2(x, y) * uCell).rg; float l = dot(v, v);
          if (l > b) { b = l; m = v; }
        }
        gl_FragColor = vec4(m, 0.0, 1.0);
      }`);
    this.blurMat = pass({ tDiffuse: tex(), tVel: tex(this.velRT.texture), tNear: tex(this.nearRT.texture), uOut: v2(1, 1), uOpen: num(0.5), uSeed: num(0) }, /* glsl */ `
      uniform sampler2D tDiffuse, tVel, tNear; uniform vec2 uOut; uniform float uOpen, uSeed;
      varying vec2 vUv;
      ${IGN}
      vec2 limit(vec2 v) { v *= uOpen * uOut; float l = length(v), m = uOut.y * 0.028; return l > m ? v * (m / l) : v; }   // pixels
      void main() {
        vec3 c0 = texture2D(tDiffuse, vUv).rgb;
        float r = fract(ign(gl_FragCoord.xy) + uSeed) - 0.5;
        vec2 vn = limit(texture2D(tNear, vUv).rg);
        float ln = length(vn);
        if (ln < 0.8) { gl_FragColor = vec4(c0, 1.0); return; }
        vec4 me = texture2D(tVel, vUv);
        float lm = length(limit(me.rg)), w = 1.0 / max(lm, 0.6);
        vec3 s = c0 * w;
        const int N = 11;
        for (int i = 0; i < N; i++) {
          float t = (float(i) + 0.5 + r * 0.9) / float(N) - 0.5;
          vec2 uv = vUv + vn * t / uOut;
          vec4 q = texture2D(tVel, uv);
          float lq = length(limit(q.rg)), d = abs(t) * ln, soft = 1.0 / (0.04 * min(me.b, q.b) + 0.05);
          float front = clamp(1.0 - (q.b - me.b) * soft, 0.0, 1.0), back = clamp(1.0 - (me.b - q.b) * soft, 0.0, 1.0);
          // it smears over this pixel, or this pixel smears and uncovers it, or both move together
          float k = front * clamp(1.0 - d / max(lq, 0.5), 0.0, 1.0) + back * clamp(1.0 - d / max(lm, 0.5), 0.0, 1.0)
                  + (1.0 - smoothstep(0.95 * lq, 1.05 * lq + 0.01, d)) * (1.0 - smoothstep(0.95 * lm, 1.05 * lm + 0.01, d)) * 2.0;
          s += texture2D(tDiffuse, uv).rgb * k; w += k;
        }
        gl_FragColor = vec4(s / w, 1.0);
      }`);

    // --- the lens ------------------------------------------------------------------
    // In dioptres (one over metres) blur is a straight line: so many pixels for each dioptre a thing is off the focus.
    // Focus: what stands in the middle of the picture, nearer things counting for more, followed as an eye would.
    this.focusMat = pass({ tZ: tex(this.zRT.texture), tPast: tex(), uKeep: num(0), uAspect: num(1) }, /* glsl */ `
      uniform sampler2D tZ, tPast; uniform float uKeep, uAspect; varying vec2 vUv;
      void main() {
        float s = 0.0, w = 0.0;
        for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
          float q = 1.0 / max(texture2D(tZ, vec2(0.5) + vec2(float(x) / uAspect, float(y)) * 0.014).r, 0.15);
          s += q * q; w += q;
        }
        gl_FragColor = vec4(mix(s / max(w, 1e-6), texture2D(tPast, vec2(0.5)).r, uKeep), 0.0, 0.0, 1.0);
      }`);
    // half size: colour, and how far each pixel spreads (a radius in these pixels; below zero nearer than the focus)
    this.spreadMat = pass({ tDiffuse: tex(), tZ: tex(this.zRT.texture), tFocus: tex(), uTexel: v2(), uK: num(0), uMost: num(10), uCap: num(10) }, /* glsl */ `
      uniform sampler2D tDiffuse, tZ, tFocus; uniform vec2 uTexel; uniform float uK, uMost, uCap; varying vec2 vUv;
      void main() {
        vec3 c = (texture2D(tDiffuse, vUv + uTexel * vec2(-0.5, -0.5)).rgb + texture2D(tDiffuse, vUv + uTexel * vec2(0.5, -0.5)).rgb
                + texture2D(tDiffuse, vUv + uTexel * vec2(-0.5, 0.5)).rgb + texture2D(tDiffuse, vUv + uTexel * vec2(0.5, 0.5)).rgb) * 0.25;
        float z = max(texture2D(tZ, vUv).r, 0.1);
        gl_FragColor = vec4(min(c, vec3(uCap)), clamp((texture2D(tFocus, vec2(0.5)).r - 1.0 / z) * uK, -uMost, uMost));
      }`);
    // each pixel gathers those that spread as far as itself; what lies behind it cannot spread over it
    this.gatherMat = pass({ tDiffuse: tex(), uTexel: v2(), uMost: num(10) }, /* glsl */ `
      uniform sampler2D tDiffuse; uniform vec2 uTexel; uniform float uMost; varying vec2 vUv;
      ${IGN}
      void main() {
        vec4 me = texture2D(tDiffuse, vUv);
        float mine = abs(me.a), turn = ign(gl_FragCoord.xy) * 6.2832;
        vec4 s = vec4(me.rgb, mine); float n = 1.0;
        const int N = 44;
        for (int i = 0; i < N; i++) {
          float r = sqrt((float(i) + 0.5) / float(N)) * uMost, a = float(i) * 2.39996323 + turn;
          vec4 q = texture2D(tDiffuse, vUv + vec2(cos(a), sin(a)) * r * uTexel);
          float far = abs(q.a);
          if (q.a > me.a) far = min(far, mine * 2.0);
          float k = smoothstep(r - 0.75, r + 0.75, far);
          s += mix(s / n, vec4(q.rgb, far), k); n += 1.0;
        }
        gl_FragColor = s / n;
      }`);
    // the turned pattern leaves a grain: a small tent smooths it, and only what is out of focus is replaced
    this.lensMat = pass({ tDiffuse: tex(), tSoft: tex(), uTexel: v2() }, /* glsl */ `
      uniform sampler2D tDiffuse, tSoft; uniform vec2 uTexel; varying vec2 vUv;
      void main() {
        vec4 b = vec4(0.0);
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) b += texture2D(tSoft, vUv + vec2(float(x), float(y)) * uTexel) * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
        b /= 16.0;
        gl_FragColor = vec4(mix(texture2D(tDiffuse, vUv).rgb, b.rgb, smoothstep(0.3, 0.95, b.a)), 1.0);
      }`);

    // --- bloom ---------------------------------------------------------------------
    this.downMat = pass({ tDiffuse: tex(), uTexel: v2(), uFirst: num(0), uExp: num(1) }, /* glsl */ `
      uniform sampler2D tDiffuse; uniform vec2 uTexel; uniform float uFirst, uExp; varying vec2 vUv;
      ${LUM}
      vec3 at(float x, float y) { return texture2D(tDiffuse, vUv + vec2(x, y) * uTexel).rgb; }
      // at the first step single bright pixels are held back, or they would twinkle in the glow
      vec4 box(vec3 a, vec3 b, vec3 c, vec3 d, float w) { vec3 m = (a + b + c + d) * 0.25; w *= uFirst > 0.5 ? 1.0 / (1.0 + lum3(m) * uExp) : 1.0; return vec4(m, 1.0) * w; }
      void main() {
        vec3 a = at(-2.0, 2.0), b = at(0.0, 2.0), c = at(2.0, 2.0), d = at(-2.0, 0.0), e = at(0.0, 0.0), f = at(2.0, 0.0), g = at(-2.0, -2.0), h = at(0.0, -2.0), i = at(2.0, -2.0);
        vec4 s = box(at(-1.0, 1.0), at(1.0, 1.0), at(-1.0, -1.0), at(1.0, -1.0), 0.5) + box(a, b, d, e, 0.125) + box(b, c, e, f, 0.125) + box(d, e, g, h, 0.125) + box(e, f, h, i, 0.125);
        gl_FragColor = vec4(s.rgb / s.a, 1.0);
      }`);
    this.upMat = pass({ tDiffuse: tex(), uTexel: v2() }, /* glsl */ `
      uniform sampler2D tDiffuse; uniform vec2 uTexel; varying vec2 vUv;
      vec3 at(float x, float y) { return texture2D(tDiffuse, vUv + vec2(x, y) * uTexel).rgb; }
      void main() {
        vec3 s = at(0.0, 0.0) * 4.0 + (at(-1.0, 0.0) + at(1.0, 0.0) + at(0.0, -1.0) + at(0.0, 1.0)) * 2.0 + at(-1.0, -1.0) + at(1.0, -1.0) + at(-1.0, 1.0) + at(1.0, 1.0);
        gl_FragColor = vec4(s / 16.0, 0.62);
      }`, { transparent: true });          // each size over the next smaller one, sixty parts in a hundred

    this.copy = pass({ tDiffuse: tex() }, 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }');
    this.over = pass({ tDiffuse: tex() }, this.copy.fragmentShader, {
      transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });

    this.grade = pass({
      tDiffuse: tex(),
      uSrc: { value: new THREE.Vector3(1, 1, 0) },   // the picture's size; 1 when it has to be scaled up
      tBloom: tex(this.bloomRT[0].texture), uBloom: num(0.04),
      tRays: tex(this.raysRT.texture), uRays: num(0),
      tShafts: tex(this.shaftRT.texture), uShafts: num(0),
      uRayColor: { value: new THREE.Color(1, 0.8, 0.55) },
      uScope: num(0), uAspect: num(1), uTime: num(0),
      uExposure: num(1.85),
      uWB: { value: new THREE.Vector3(1, 1, 1) },   // white balance (daylight: the noon sun reads white)
      uWarm: num(0.5),      // golden-hour warmth of the highlights (0..1), set per frame
      uNight: num(0), uGrain: num(0.022), uSharp: num(0.5),
    }, /* glsl */ `
        uniform sampler2D tDiffuse, tBloom, tRays, tShafts;
        uniform float uTime, uExposure, uWarm, uNight, uGrain, uRays, uScope, uAspect, uShafts, uBloom, uSharp;
        uniform vec3 uWB, uSrc;
        uniform vec3 uRayColor;
        varying vec2 vUv;
        // AgX (Troy Sobotka; Blender, Filament and three.js use it): a log
        // encoding and sigmoid in a wider gamut, so bright saturated colours
        // (a deep blue sky, a sunset) roll off toward white without skewing hue
        vec3 agx(vec3 color) {
          const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
          const mat3 toSRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
          const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
                                  vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
                                  vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
          const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
                                   vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
                                   vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
          const float minEv = -12.47393, maxEv = 4.026069;
          color = inset * (toRec2020 * color);
          color = clamp((log2(max(color, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
          vec3 x2 = color * color, x4 = x2 * x2;
          color = 15.5 * x4 * x2 - 40.14 * x4 * color + 31.96 * x4 - 6.868 * x2 * color + 0.4298 * x2 + 0.1191 * color - 0.00232;
          // look: a little more contrast and colour than AgX's neutral base
          color = pow(max(color, 0.0), vec3(1.2));
          float l = dot(color, vec3(0.2126, 0.7152, 0.0722));
          color = l + 1.15 * (color - l);
          color = outset * color;
          color = pow(max(color, 0.0), vec3(2.2));
          return clamp(toSRGB * color, 0.0, 1.0);
        }
        float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
        vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
        // scaling up: a Catmull-Rom kernel from five bilinear reads, held to the range of the
        // four nearest pixels so bright edges don't ring
        vec3 upscale(vec2 uv) {
          vec2 p = uv * uSrc.xy, c = floor(p - 0.5) + 0.5, f = p - c, px = 1.0 / uSrc.xy;
          vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
          vec2 w12 = w1 + w2, t0 = (c - 1.0) * px, t3 = (c + 2.0) * px, t12 = (c + w2 / w12) * px;
          vec3 s = texture2D(tDiffuse, vec2(t12.x, t0.y)).rgb * w12.x * w0.y + texture2D(tDiffuse, vec2(t0.x, t12.y)).rgb * w0.x * w12.y
                 + texture2D(tDiffuse, t12).rgb * w12.x * w12.y
                 + texture2D(tDiffuse, vec2(t3.x, t12.y)).rgb * w3.x * w12.y + texture2D(tDiffuse, vec2(t12.x, t3.y)).rgb * w12.x * w3.y;
          s /= w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
          vec3 a = texture2D(tDiffuse, c * px).rgb, b = texture2D(tDiffuse, (c + vec2(1.0, 0.0)) * px).rgb, d = texture2D(tDiffuse, (c + vec2(0.0, 1.0)) * px).rgb, e = texture2D(tDiffuse, (c + 1.0) * px).rgb;
          vec3 lo = min(min(a, b), min(d, e)), hi = max(max(a, b), max(d, e));
          return clamp(s, lo, hi);
        }
        void main() {
          vec2 uv = vUv, cc = uv - 0.5;
          // a whisper of lens chromatic fringe toward the frame edges
          vec2 ca = cc * dot(cc, cc) * 0.0022;
          vec3 mid_ = texture2D(tDiffuse, uv).rgb;
          vec3 c = vec3(texture2D(tDiffuse, uv - ca).r, mid_.g, texture2D(tDiffuse, uv + ca).b);
          if (uSrc.z > 0.5) c = max(c + upscale(uv) - mid_, 0.0);
          if (uSharp > 0.0) {
            // bring back the edge the temporal pass rounds off: less where contrast is already strong, never past the neighbours
            vec2 px = 1.0 / uSrc.xy;
            vec3 n = texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb, s = texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb, e = texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb, w = texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb;
            vec3 lo = min(mid_, min(min(n, s), min(e, w))), hi = max(mid_, max(max(n, s), max(e, w)));
            float lh = dot(hi, vec3(0.3333)), ll = dot(lo, vec3(0.3333)), k = uSharp * sqrt(clamp(ll / max(lh, 1e-4), 0.0, 1.0));
            c += clamp(mid_ + (mid_ - (n + s + e + w) * 0.25) * k, lo, hi) - mid_;
          }
          c = mix(c, texture2D(tBloom, uv).rgb, uBloom);
          c += texture2D(tRays, uv).r * uRays * uRayColor * 1.3;
          c += texture2D(tShafts, uv).r * uShafts * uRayColor;
          c *= uExposure * uWB;
          // white balance: warm highlights toward golden hour, cool shadows
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(c, c * vec3(1.04, 1.0, 0.93), smoothstep(0.05, 0.8, lum) * uWarm);
          // night: dim areas lose colour and drift blue; firelight stays warm
          c = mix(c, vec3(lum) * vec3(0.72, 0.88, 1.22), uNight * 0.55 * (1.0 - smoothstep(0.02, 0.35, lum)));
          // film and the eye both lose colour in deep shade: neutral, not blue asphalt and emerald moss
          c = mix(vec3(lum), c, 1.0 - 0.2 * (1.0 - smoothstep(0.0, 0.3, lum)) * (1.0 - uNight));
          vec3 m = agx(c);
          float l = dot(m, vec3(0.299, 0.587, 0.114));
          m = clamp(m, 0.0, 1.0);
          float vig = 1.0 - smoothstep(0.35, 1.05, length(cc * vec2(1.05, 1.25)));
          m *= mix(0.82, 1.0, vig);
          if (uScope > 0.5) {
            // binocular mask: two overlapping circles
            vec2 p = vec2(cc.x * uAspect, cc.y);
            float d = min(length(p - vec2(-0.2, 0.0)), length(p - vec2(0.2, 0.0)));
            m *= 1.0 - smoothstep(0.4, 0.43, d);
          }
          // print contrast: daylight photographs of the park keep true blacks under the trees
          float day_ = 1.0 - uNight, bp_ = 0.0058 * day_;
          m = clamp((m - bp_) / (1.0 - bp_), 0.0, 1.0);
          m = toSRGB(m);
          m = mix(m, m * m * (3.0 - 2.0 * m), 0.32 * day_);
          m = max(mix(vec3(dot(m, vec3(0.2126, 0.7152, 0.0722))), m, 1.0 + 0.1 * day_), 0.0);
          // film grain (stronger in the shadows) and dither
          float gr = hash(gl_FragCoord.xy + fract(uTime * 0.618) * 311.0) - 0.5;
          m += gr * uGrain * (1.0 - l * 0.6) + (hash(gl_FragCoord.yx * 1.3 + uTime) - 0.5) / 255.0;
          gl_FragColor = vec4(m, 1.0);
        }`);
    this.quad = new THREE.Mesh(tri, this.grade);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
  }

  /** The canvas in pixels, the share of it (per axis) the scene is drawn at, and the share the picture is rebuilt at. */
  setSize(w, h, scale = this.scale, full = scale) {
    this.scale = scale; this.full = Math.max(scale, full);
    this.outW = w; this.outH = h;
    const dim = (k) => [Math.max(4, Math.round(w * k)), Math.max(4, Math.round(h * k))];
    const [W, H] = dim(scale), [FW, FH] = dim(this.taa ? this.full : scale);
    const size = (rt, a, b, k) => rt.setSize(Math.max(1, Math.ceil(a / k)), Math.max(1, Math.ceil(b / k)));
    if (this.history[0].width !== FW || this.history[0].height !== FH) this.stale = true;
    size(this.rt, W, H, 1); size(this.hdr, W, H, 1); size(this.velRT, W, H, 1); size(this.pastRT, W, H, 1);
    for (const rt of [this.zRT, this.aoRT, this.aoBlurRT, this.shaftRT, this.shaftBlurRT]) size(rt, W, H, 2);
    for (const rt of [this.tileRT, this.nearRT]) size(rt, W, H, 24);
    for (const rt of [...this.history, this.outRT]) size(rt, FW, FH, 1);
    if (this.overRT) size(this.overRT, FW, FH, 1);
    if (this.lensRT) this.lensRT.forEach((rt, i) => size(rt, FW, FH, i ? 2 : 1));
    this.bloomRT.forEach((rt, i) => size(rt, FW, FH, 2 ** (i + 1)));
    size(this.raysRT, FW, FH, 4);
    this.grade.uniforms.uSrc.value.set(FW, FH, FW < w * 0.985 ? 1 : 0);
  }

  /** Let materials mirror the last finished frame (see shaders/mirror.glsl.js). */
  attach(uniforms) {
    this.shared = uniforms;
    uniforms.uPast.value = this.pastRT.texture;
  }

  /** A skinned character whose limbs move by themselves: root of its SkinnedMeshes. */
  addDynamic(root) {
    const meshes = [];
    root.traverse((m) => { if (m.isSkinnedMesh) meshes.push(m); });
    if (!meshes.length) return;
    const bones = meshes[0].skeleton.bones.length, data = new Float32Array(bones * 16);
    const t = new THREE.DataTexture(data, bones * 4, 1, THREE.RGBAFormat, THREE.FloatType);
    this.dynamic.push({ root, meshes, prev: t, seen: false });
  }

  _pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.quadCam);
  }

  /** What a lens of f-number `N` does to things off its focus; nothing at all while everything is far away. */
  _lens(picture, camera, dt, N, exposure) {
    this.lensAmount = Math.max(0, Math.min(1, this.lensAmount + (N ? dt : -dt) * 5)); if (N) this.lensN = N;
    const F = this.focusMat.uniforms, now = this.focusRT[this.frame & 1];
    F.tPast.value = this.focusRT[(this.frame + 1) & 1].texture; F.uKeep.value = this.stale ? 0 : Math.exp(-dt * 7); F.uAspect.value = picture.width / picture.height;
    this._pass(this.focusMat, now);
    if (!this.lensAmount) return picture;
    this.mark('lens');
    const w = picture.width, h = picture.height, half = [Math.ceil(w / 2), Math.ceil(h / 2)];
    this.lensRT ||= [0, 1, 2].map(() => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
    this.lensRT.forEach((rt, i) => { const [a, b] = i ? half : [w, h]; if (rt.width !== a || rt.height !== b) rt.setSize(a, b); });
    // a 24 mm high frame: its focal length follows from the angle of view
    const f = 0.012 / Math.tan(camera.fov * Math.PI / 360), most = half[1] * 0.022, S = this.spreadMat.uniforms, G = this.gatherMat.uniforms, L = this.lensMat.uniforms;
    S.tDiffuse.value = picture.texture; S.tFocus.value = now.texture; S.uTexel.value.set(1 / w, 1 / h); S.uK.value = f * f / this.lensN / 0.024 * half[1] / 2 * this.lensAmount; S.uMost.value = most; S.uCap.value = 14 / exposure;
    this._pass(this.spreadMat, this.lensRT[1]);
    G.tDiffuse.value = this.lensRT[1].texture; G.uTexel.value.set(1 / half[0], 1 / half[1]); G.uMost.value = most;
    this._pass(this.gatherMat, this.lensRT[2]);
    L.tDiffuse.value = picture.texture; L.tSoft.value = this.lensRT[2].texture; L.uTexel.value.set(1 / half[0], 1 / half[1]);
    this._pass(this.lensMat, this.lensRT[0]);
    return this.lensRT[0];
  }

  /** Blend a pass over what a target already holds. */
  _blend(mat, target) {
    const r = this.renderer, ac = r.autoClear;
    r.autoClear = false;
    this._pass(mat, target);
    r.autoClear = ac;
  }

  /**
   * opts.overlay: { scene, camera } drawn on top with its own depth buffer
   * (first-person hands); opts.sun: { uv: Vector2, strength } for god rays;
   * opts.scope: binocular mask; opts.shafts: { light, strength, ground } for
   * volumetric light shafts through the light's shadow map; opts.sunDir: toward
   * the sun or moon in the world, for contact shadows.
   */
  render(scene, camera, time, opts = {}) {
    const r = this.renderer, G = this.grade.uniforms, mark = this.mark, P = camera.projectionMatrix.elements;
    const W = this.rt.width, H = this.rt.height, exposure = opts.grade?.exposure || G.uExposure.value;
    this.frame++;
    this._judge(camera);
    // a different sixteenth (or more, when scaling up) of a pixel each frame
    const j = this.jitter.set(0, 0), n = Math.round(8 * Math.max(1, (this.full / this.scale) ** 2));
    if (this.taa) j.set((halton(this.frame % n + 1, 2) - 0.5) / W, (halton(this.frame % n + 1, 3) - 0.5) / H);
    if (this.shared) this.shared.uSeed.value = this.taa ? (this.frame * 0.61803399) % 1 : 0;
    const p8 = P[8], p9 = P[9];
    P[8] -= j.x * 2; P[9] -= j.y * 2;
    mark('scene');
    r.setRenderTarget(this.rt);
    r.render(scene, camera);
    P[8] = p8; P[9] = p9;

    mark('occlusion');
    this._depthUniforms(camera, [this.zMat, this.velMat, this.skinVel], this.rt);
    this._pass(this.zMat, this.zRT);
    const lit = this.contact && opts.sunDir && opts.sunDir.y > 0.01;
    if (this.ao || lit) this._occlusion(camera, lit ? opts.sunDir : null, opts.grade?.night || 0);
    this.base.uniforms.uStrength.value = this.ao || lit ? 1 : 0;
    this._pass(this.base, this.hdr);
    // volumetric clouds over the scene (they read its depth)
    if (this.clouds) {
      mark('clouds');
      this.clouds.render(this.hdr, this.rt.depthTexture, camera, { log: !this._reversed() });
    }
    const sh = opts.shafts;
    const shaftOn = !this.noShafts && sh && sh.strength > 0.01 && sh.light.castShadow && sh.light.shadow.map;
    if (shaftOn) { mark('shafts'); this._shafts(camera, sh); }
    G.uShafts.value = shaftOn ? sh.strength : 0;

    mark('temporal');
    const dt = Math.min(0.1, Math.max(0.002, time - this.lastTime)), open = Math.min(1, 1 / 180 / dt);   // a fast shutter, whatever the frame rate
    this.lastTime = time;
    let picture = this.hdr;
    const moved = this._motion(camera);
    if (this.taa) {
      const past = this.history[this.frame & 1], now = this.history[(this.frame + 1) & 1], T = this.taaMat.uniforms;
      T.tPast.value = past.texture;
      T.uIn.value.set(W, H); T.uOut.value.set(now.width, now.height);
      T.uJit.value.copy(j); T.uExp.value = exposure; T.uKeep.value = this.stale ? 0 : 1;
      this._pass(this.taaMat, now);
      picture = now;
    }
    if (this.shared) {
      const on = this.mirror !== false;
      if (on) { this.pastMat.uniforms.tNow.value = picture.texture; this._pass(this.pastMat, this.pastRT); }
      this.shared.uPastVP.value.copy(this.prevVP);
      this.shared.uMirror.value = on ? 1 : 0;
    }
    if (this.motionBlur && !this.stale && moved * open * this.outH > 1.2) {
      mark('motion blur');
      this.tileMat.uniforms.uCell.value.set(24 / W, 24 / H);
      this._pass(this.tileMat, this.tileRT);
      this.nearMat.uniforms.uCell.value.set(1 / this.tileRT.width, 1 / this.tileRT.height);
      this._pass(this.nearMat, this.nearRT);
      const B = this.blurMat.uniforms;
      B.tDiffuse.value = picture.texture;
      B.uOut.value.set(picture.width, picture.height); B.uOpen.value = open; B.uSeed.value = (this.frame * 0.61803399) % 1;
      this._pass(this.blurMat, this.outRT);
      picture = this.outRT;
    }
    picture = this._lens(picture, camera, dt, opts.lens, exposure);
    this.stale = false;

    if (opts.overlay) {
      mark('gear');
      this.overRT ||= new THREE.WebGLRenderTarget(picture.width, picture.height, { type: THREE.HalfFloatType, samples: 4 });
      if (this.overRT.width !== picture.width || this.overRT.height !== picture.height) this.overRT.setSize(picture.width, picture.height);
      const a = r.getClearAlpha();
      r.setClearAlpha(0);
      r.setRenderTarget(this.overRT);
      r.render(opts.overlay.scene, opts.overlay.camera);
      r.setClearAlpha(a);
      // laid over a copy: it has no business in the frames to come
      if (picture !== this.outRT && picture !== this.lensRT?.[0]) { this.copy.uniforms.tDiffuse.value = picture.texture; this._pass(this.copy, this.outRT); picture = this.outRT; }
      this.over.uniforms.tDiffuse.value = this.overRT.texture;
      this._blend(this.over, picture);
    }

    mark('grade');
    this._bloom(picture, exposure);
    const aspect = W / H;
    const rays = opts.sun ? opts.sun.strength : 0;
    if (rays > 0.01) {
      this.rays.uniforms.tDiffuse.value = picture.texture;
      this.rays.uniforms.uSun.value.copy(opts.sun.uv);
      this.rays.uniforms.uAspect.value = aspect;
      this._pass(this.rays, this.raysRT);
      if (opts.sun.color) G.uRayColor.value.copy(opts.sun.color);
    }
    G.tDiffuse.value = picture.texture;
    G.uSharp.value = this.taa ? 0.55 : 0;
    G.uTime.value = time;
    G.uRays.value = rays;
    G.uScope.value = opts.scope ? 1 : 0;
    if (opts.grade) {
      G.uWarm.value = opts.grade.warm;
      G.uNight.value = opts.grade.night;
      G.uExposure.value = exposure;
      if (opts.grade.wb) G.uWB.value.copy(opts.grade.wb);
    }
    G.uAspect.value = aspect;
    this._pass(this.grade, null);
    mark(null);
  }

  /** After a jump, a cut or a change of lens the frames before are of something else. */
  _judge(camera) {
    const c = this.prevCam;
    camera.getWorldDirection(_d);
    if (camera.position.distanceToSquared(c.p) > 16 || _d.dot(c.d) < 0.85 || Math.abs(camera.fov - c.fov) > 6) this.stale = true;
    c.p.copy(camera.position); c.d.copy(_d); c.fov = camera.fov;
  }

  /** Fill the motion buffer; returns the farthest the picture has moved, as a share of its height. */
  _motion(camera) {
    const V = this.velMat.uniforms, S = this.skinVel.uniforms, r = this.renderer;
    const vp = _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.stale) this.prevVP.copy(vp);
    V.uReproj.value.multiplyMatrices(this.prevVP, camera.matrixWorld);
    V.uJit.value.copy(this.jitter);
    this._pass(this.velMat, this.velRT);
    let far = 0;
    const P = camera.projectionMatrix.elements;
    for (const [x, y, z] of [[0, 0, 4], [-0.8, -0.8, 2.5], [0.8, -0.8, 2.5], [-0.9, 0.9, 1e4], [0.9, 0.9, 1e4], [0, 0, 1e4]]) {
      _v.set(x * z / P[0], y * z / P[5], -z, 1).applyMatrix4(V.uReproj.value);
      if (_v.w > 0) far = Math.max(far, Math.hypot((_v.x / _v.w - x) * camera.aspect, _v.y / _v.w - y) * 0.5);
    }
    const ac = r.autoClear;
    r.autoClear = false;
    for (const d of this.dynamic) {
      if (!d.root.visible || !d.meshes[0].skeleton.boneMatrices) { d.seen = false; continue; }
      const now = d.meshes[0].skeleton.boneMatrices;
      if (d.seen && !this.stale) {
        S.uPrevBones.value = d.prev;
        S.uNowVP.value.copy(vp); S.uSize.value.set(this.velRT.width, this.velRT.height);
        r.setRenderTarget(this.velRT);
        for (const m of d.meshes) {
          const own = m.material;
          m.material = this.skinVel;
          r.render(m, camera);
          m.material = own;
        }
        far = Math.max(far, 0.004);
      }
      d.prev.image.data.set(now.subarray(0, d.prev.image.data.length));
      d.prev.needsUpdate = true;
      d.seen = true;
    }
    r.autoClear = ac;
    this.prevVP.copy(vp);
    return far;
  }

  _bloom(picture, exposure) {
    const D = this.downMat.uniforms, U = this.upMat.uniforms, B = this.bloomRT;
    D.uExp.value = exposure;
    let from = picture;
    for (let i = 0; i < B.length; i++) {
      D.tDiffuse.value = from.texture;
      D.uTexel.value.set(1 / from.width, 1 / from.height);
      D.uFirst.value = i ? 0 : 1;
      this._pass(this.downMat, B[i]);
      from = B[i];
    }
    for (let i = B.length - 2; i >= 0; i--) {
      U.tDiffuse.value = B[i + 1].texture;
      U.uTexel.value.set(1 / B[i + 1].width, 1 / B[i + 1].height);
      this._blend(this.upMat, B[i]);
    }
  }

  _reversed() { const r = this.renderer; return r.isWebGPURenderer ? true : r.state?.buffers?.depth?.getReversed?.() || false; }

  _depthUniforms(camera, mats, rt) {
    const log = this._reversed() ? 0 : 1, P = camera.projectionMatrix.elements;
    for (const { uniforms: u } of mats) {
      if (u.uNear) { u.uNear.value = camera.near; u.uFar.value = camera.far; u.uLog.value = log; }
      u.uProj.value.set(P[0], P[5]);
      if (u.uTexel) u.uTexel.value.set(1 / rt.width, 1 / rt.height);
    }
  }

  _shafts(camera, sh) {
    this._depthUniforms(camera, [this.shaftMat, this.shaftBlur], this.shaftRT);
    const u = this.shaftMat.uniforms;
    u.tShadow.value = sh.light.shadow.map.depthTexture;
    u.uShadowM.value.copy(sh.light.shadow.matrix);
    const far = sh.far?.castShadow && sh.far.shadow.map;
    u.uFarOn.value = far ? 1 : 0;
    u.tHills.value = sh.hills.uTerrainShadow.value;
    u.uWorld.value.copy(sh.hills.uWorld.value);
    u.tShadow2.value = far ? far.depthTexture : u.tShadow.value;
    if (far) u.uShadowM2.value.copy(sh.far.shadow.matrix);
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uSunDir.value.subVectors(sh.light.position, sh.light.target.position).normalize();
    u.uGround.value = sh.ground ?? camera.position.y - 2;
    this._pass(this.shaftMat, this.shaftRT);
    this.shaftBlur.uniforms.tAO.value = this.shaftRT.texture;
    this._pass(this.shaftBlur, this.shaftBlurRT);
    // and again with the taps spread out: beams through leaves are too fine for the steps, and leave smudges
    const texel = this.shaftBlur.uniforms.uTexel.value;
    texel.multiplyScalar(3.5);
    this.shaftBlur.uniforms.tAO.value = this.shaftBlurRT.texture;
    this._pass(this.shaftBlur, this.shaftRT);
  }

  _occlusion(camera, sunDir, night) {
    this._depthUniforms(camera, [this.aoMat, this.aoBlur], this.aoRT);
    const u = this.aoMat.uniforms;
    u.uPxScale.value = camera.projectionMatrix.elements[5] * this.aoRT.height * 0.5;
    u.uSeed.value = this.taa ? (this.frame * 0.61803399) % 1 : 0;
    u.uSky.value = this.ao ? 1 : 0;
    u.uContact.value = sunDir ? 0.92 * (1 - 0.4 * night) : 0;
    if (sunDir) u.uReach.value = Math.min(0.75, 0.3 + 0.06 / Math.max(sunDir.y, 0.05));
    if (sunDir) u.uSunV.value.copy(sunDir).transformDirection(camera.matrixWorldInverse);
    this._pass(this.aoMat, this.aoRT);
    this.aoBlur.uniforms.tAO.value = this.aoRT.texture;
    this._pass(this.aoBlur, this.aoBlurRT);
  }
}
