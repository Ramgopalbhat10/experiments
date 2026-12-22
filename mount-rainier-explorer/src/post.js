import * as THREE from 'three';

/**
 * Final grade: daylight white balance and an exposure that follows the
 * light, AgX tone mapping with a mild contrast look, bloom around bright sky,
 * vignette and fine grain.
 *
 * The scene is drawn once into a multisampled HDR target at the internal
 * resolution and resolved once. Everything after that (occlusion, clouds, the
 * gear in the hiker's hands) is laid over the resolved picture in ordinary
 * full-screen passes, and the grade scales the result up to the canvas. The
 * internal resolution can therefore follow the frame time (see perf.js) while
 * the canvas and the HUD stay sharp.
 */
export class Post {
  constructor(renderer, { ao = true, samples = 4, shaftSteps = 28 } = {}) {
    this.renderer = renderer;
    this.ao = ao;
    this.scale = 1;
    const HDR = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
    const target = (o) => new THREE.WebGLRenderTarget(4, 4, { ...HDR, ...o });
    this.rt = target({ samples, depthBuffer: true });
    this.rt.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
    this.hdr = target();                                   // the resolved scene with everything laid over it
    this.overRT = null;                                    // the hiker's gear, made when it first comes out
    this.aoRT = target({ type: THREE.UnsignedByteType, format: THREE.RedFormat });
    this.aoBlurRT = target({ type: THREE.UnsignedByteType, format: THREE.RedFormat });
    this.bloomRT = target();
    this.raysRT = target({ type: THREE.UnsignedByteType, format: THREE.RedFormat });
    this.shaftRT = target({ format: THREE.RedFormat });
    this.shaftBlurRT = target({ format: THREE.RedFormat });
    this.mark = () => {};                                  // the benchmark's pass timer hooks in here
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const vs = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

    this.bright = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: vs,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse; uniform vec2 uTexel; varying vec2 vUv;
        void main() {
          vec3 s = vec3(0.0);
          for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
            vec3 c = texture2D(tDiffuse, vUv + vec2(x, y) * uTexel * 2.0).rgb;
            s += max(c - 1.1, 0.0);
          }
          gl_FragColor = vec4(s / 25.0, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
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
    // --- ambient occlusion (depth only, half resolution) ---------------------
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
    const depthUniforms = () => ({
      tDepth: { value: this.rt.depthTexture },
      uNear: { value: 0.3 }, uFar: { value: 1000 }, uLog: { value: 0 }, uProj: { value: new THREE.Vector2(1, 1) },
    });
    this.aoMat = new THREE.ShaderMaterial({
      uniforms: { ...depthUniforms(), uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1.6 }, uIntensity: { value: 1.6 }, uPxScale: { value: 1 } },
      vertexShader: vs,
      fragmentShader: /* glsl */ `
        ${DEPTH}
        uniform vec2 uTexel; uniform float uRadius, uIntensity, uPxScale;
        varying vec2 vUv;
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
          float R = uRadius * (1.0 + z * 0.012);
          float px = clamp(R * uPxScale / z, 3.0, 90.0);
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float ao = 0.0;
          const int S = 12;
          for (int i = 0; i < S; i++) {
            float t = (float(i) + 0.5) / float(S);
            float a = (float(i) * 2.39996 + ign * 6.2832);
            vec2 off = vec2(cos(a), sin(a)) * px * sqrt(t) * uTexel;
            vec3 v = viewPos(vUv + off) - P;
            float vv = dot(v, v);
            float vn = dot(v, N);
            float fall = 1.0 - smoothstep(0.4 * R * R, R * R, vv);
            ao += max(0.0, vn - 0.03 * R) / (vv + 0.02 * R * R) * R * fall;
          }
          ao = clamp(1.0 - uIntensity * ao / float(S), 0.0, 1.0);
          ao = mix(ao, 1.0, smoothstep(140.0, 260.0, z));
          gl_FragColor = vec4(vec3(ao), 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.aoBlur = new THREE.ShaderMaterial({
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
      fragmentShader: this.aoBlur.fragmentShader,
      depthTest: false, depthWrite: false,
    });
    // the resolved scene, dimmed where the sky can't reach
    this.base = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: this.rt.texture }, tAO: { value: this.aoBlurRT.texture }, uStrength: { value: 1 } },
      vertexShader: vs,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse, tAO; uniform float uStrength; varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          // occlusion dims the sky's share of the light, never all of it: crevices stay readable
          if (uStrength > 0.0) c *= mix(vec3(1.0), mix(vec3(0.34, 0.34, 0.36), vec3(1.0), texture2D(tAO, vUv).r), uStrength);
          gl_FragColor = vec4(c, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.over = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: vs,
      fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }',
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });

    this.grade = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.hdr.texture },
        uSrc: { value: new THREE.Vector3(1, 1, 0) },   // internal size; 1 when it has to be scaled up
        tBloom: { value: this.bloomRT.texture },
        tRays: { value: this.raysRT.texture },
        uRays: { value: 0 },
        tShafts: { value: this.shaftRT.texture },
        uShafts: { value: 0 },
        uRayColor: { value: new THREE.Color(1, 0.8, 0.55) },
        uScope: { value: 0 },
        uAspect: { value: 1 },
        uTime: { value: 0 },
        uExposure: { value: 1.85 },
        uWB: { value: new THREE.Vector3(1, 1, 1) },   // white balance (daylight: the noon sun reads white)
        uWarm: { value: 0.5 },      // golden-hour warmth of the highlights (0..1), set per frame
        uNight: { value: 0 },
        uGrain: { value: 0.026 },
      },
      vertexShader: vs,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse, tBloom, tRays, tShafts;
        uniform float uTime, uExposure, uWarm, uNight, uGrain, uRays, uScope, uAspect, uShafts;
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
          c += texture2D(tBloom, uv).rgb * 0.5;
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
        }`,
      depthTest: false, depthWrite: false,
    });
    this.quad = new THREE.Mesh(tri, this.grade);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
  }

  /** Canvas size in pixels, and how much of it (per axis) the scene is drawn at. */
  setSize(w, h, scale = this.scale) {
    this.scale = scale;
    this.outW = w; this.outH = h;
    const W = Math.max(4, Math.round(w * scale)), H = Math.max(4, Math.round(h * scale));
    const size = (rt, k) => rt.setSize(Math.ceil(W / k), Math.ceil(H / k));
    size(this.rt, 1); size(this.hdr, 1);
    if (this.overRT) size(this.overRT, 1);
    for (const rt of [this.aoRT, this.aoBlurRT, this.shaftRT, this.shaftBlurRT]) size(rt, 2);
    for (const rt of [this.bloomRT, this.raysRT]) size(rt, 4);
    this.grade.uniforms.uSrc.value.set(W, H, W < w * 0.985 ? 1 : 0);
  }

  _pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.quadCam);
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
   * volumetric light shafts through the light's shadow map.
   */
  render(scene, camera, time, opts = {}) {
    const r = this.renderer, G = this.grade.uniforms, mark = this.mark;
    mark('scene');
    r.setRenderTarget(this.rt);
    r.render(scene, camera);          // resolves colour and depth
    mark('occlusion');
    if (this.ao) this._ambientOcclusion(camera);
    this.base.uniforms.uStrength.value = this.ao ? 1 : 0;
    this._pass(this.base, this.hdr);
    // volumetric clouds over the scene (they read its resolved depth)
    if (this.clouds) {
      mark('clouds');
      this.clouds.render(this.hdr, this.rt.depthTexture, camera, { log: !this._reversed() });
    }
    const sh = opts.shafts;
    const shaftOn = !this.noShafts && sh && sh.strength > 0.01 && sh.light.castShadow && sh.light.shadow.map;
    if (shaftOn) { mark('shafts'); this._shafts(camera, sh); }
    G.uShafts.value = shaftOn ? sh.strength : 0;
    if (opts.overlay) {
      mark('gear');
      if (!this.overRT) this.overRT = new THREE.WebGLRenderTarget(this.rt.width, this.rt.height, { type: THREE.HalfFloatType, samples: 4 });
      const a = r.getClearAlpha();
      r.setClearAlpha(0);
      r.setRenderTarget(this.overRT);
      r.render(opts.overlay.scene, opts.overlay.camera);
      r.setClearAlpha(a);
      this.over.uniforms.tDiffuse.value = this.overRT.texture;
      this._blend(this.over, this.hdr);
    }
    mark('grade');
    // cheap bloom
    this.bright.uniforms.tDiffuse.value = this.hdr.texture;
    this.bright.uniforms.uTexel.value.set(1 / this.rt.width, 1 / this.rt.height);
    this._pass(this.bright, this.bloomRT);
    const aspect = this.rt.width / this.rt.height;
    const rays = opts.sun ? opts.sun.strength : 0;
    if (rays > 0.01) {
      this.rays.uniforms.tDiffuse.value = this.hdr.texture;
      this.rays.uniforms.uSun.value.copy(opts.sun.uv);
      this.rays.uniforms.uAspect.value = aspect;
      this._pass(this.rays, this.raysRT);
      if (opts.sun.color) G.uRayColor.value.copy(opts.sun.color);
    }
    G.uTime.value = time;
    G.uRays.value = rays;
    G.uScope.value = opts.scope ? 1 : 0;
    if (opts.grade) {
      G.uWarm.value = opts.grade.warm;
      G.uNight.value = opts.grade.night;
      if (opts.grade.exposure) G.uExposure.value = opts.grade.exposure;
      if (opts.grade.wb) G.uWB.value.copy(opts.grade.wb);
    }
    G.uAspect.value = aspect;
    this._pass(this.grade, null);
    mark(null);
  }

  _reversed() { return this.renderer.state?.buffers?.depth?.getReversed?.() || false; }

  _depthUniforms(camera, mats, rt) {
    const log = this._reversed() ? 0 : 1, P = camera.projectionMatrix.elements;
    for (const { uniforms: u } of mats) {
      u.uNear.value = camera.near;
      u.uFar.value = camera.far;
      u.uLog.value = log;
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

  _ambientOcclusion(camera) {
    this._depthUniforms(camera, [this.aoMat, this.aoBlur], this.aoRT);
    this.aoMat.uniforms.uPxScale.value = camera.projectionMatrix.elements[5] * this.aoRT.height * 0.5;
    this._pass(this.aoMat, this.aoRT);
    this.aoBlur.uniforms.tAO.value = this.aoRT.texture;
    this._pass(this.aoBlur, this.aoBlurRT);
  }
}
