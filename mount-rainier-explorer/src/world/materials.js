import * as THREE from 'three';
import { ATMO_PARS, NOISE_GLSL } from '../shaders/common.glsl.js';
import { SKYLIGHT_GLSL } from './skylight.js';

/**
 * Patch a built-in three.js material (Lambert) so it shares the stylised
 * atmosphere: custom height fog that blends into the sky gradient, and the
 * baked terrain sun-occlusion (so the mountain casts shadows for kilometres).
 *
 * opts:
 *   key            program cache key (must be unique per distinct patch set)
 *   uniforms       extra uniforms
 *   vertexPars     GLSL injected after <common> in the vertex shader
 *   vertexBegin    GLSL injected after <begin_vertex> (may modify `transformed`)
 *   colorVertex    GLSL injected after <color_vertex> (may modify vColor)
 *   vertexEnd      GLSL injected after the world position is known
 *   fragmentPars   GLSL injected after <common> in the fragment shader
 *   colorFragment  GLSL injected after <color_fragment> (may modify diffuseColor)
 *   normalFragment GLSL injected after <normal_fragment_begin> (may modify normal)
 *   pullToCamera   scale view-space position (depth bias that survives log/reversed depth)
 *   rough          how rough the surface is (0.05 mirror .. 1 chalk, default 0.85). A normal map's alpha
 *                  overrides it, and hooks may set gRough, gSheen (strength of the reflection, 1 = as any
 *                  stone, cloth or leaf; 0 when they do their own) and gHide (0..1, sky hidden from it)
 *   sheen          the starting value of gSheen
 *   leaf           a card or tuft of leaves, whose normal is the whole plant's
 *   decal          a thin layer on the ground: keeps the ground's record of how it is lit
 *   surface        'rock' | 'bark': layer photo-scanned detail (see setSurfaceDetail) onto
 *                  the colour and normal; rock needs ROCK_GLSL in fragmentPars
 */
/*
 * Two sun-shadow cascades. The scene has two directional lights with the
 * sun's colour: light 0 carries the crisp near shadow map around the hiker,
 * light 1 a coarse map ~2 km across that distant trees cast into. Every lit
 * material takes the sun from whichever cascade covers the fragment, blending
 * across the near map's edge, so the sunlight is never counted twice.
 */
{
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const loopStart = '\t#pragma unroll_loop_start\n\tfor ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {';
  const shadowLine = 'vDirectionalShadowCoord[ i ] ) : 1.0;\n\t\t#endif';
  const i0 = chunk.indexOf(loopStart), i1 = chunk.indexOf(shadowLine, i0);
  if (i0 > 0 && i1 > i0) {
    // sunSeen: how much of the sun reaches this point past the shadow maps, whichever way the surface faces
    const pre = `
	float sunSeen = 0.0;
	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
	vec3 sunNearC = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
	vec2 sunNearE = min( sunNearC.xy, 1.0 - sunNearC.xy );
	float sunCascadeNear = smoothstep( 0.0, 0.12, min( sunNearE.x, sunNearE.y ) );
	#endif
`;
    const post = `
		#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1
		#if UNROLLED_LOOP_INDEX == 0
		directLight.color *= sunCascadeNear;
		#elif UNROLLED_LOOP_INDEX == 1
		directLight.color *= 1.0 - sunCascadeNear;
		#endif
		#endif
		sunSeen += directLight.color.g / max( directionalLight.color.g, 1e-5 );`;
    const end = i1 + shadowLine.length;
    THREE.ShaderChunk.lights_fragment_begin = chunk.slice(0, i0) + pre + chunk.slice(i0, end) + post + chunk.slice(end);
  } else {
    console.warn('sun cascades: lights_fragment_begin layout changed; far shadows disabled');
  }
}

/*
 * The sun is a disc, not a point: its shadows are sharp where a thing touches the ground and soft where it is far
 * overhead. The shadow map only answers "is something nearer the sun than this?", so four taps ask that of ever
 * greater distances toward it, which tells how far off the thing is; five more then spread as wide as that makes the
 * edge. Only for the map around the hiker (radius NEAR_SUN, see main.js), whose size in metres is known.
 */
export const NEAR_SUN = { radius: 3, width: 140, depth: 899 };
{
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment, at = 'float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;', i = chunk.indexOf(at);
  if (i < 0) console.warn('soft shadows: shadowmap_pars_fragment layout changed; edges stay even');
  else {
    const N = NEAR_SUN, tap = (k, n, r, z) => `texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( ${k}, ${n}, phi ) * ${r}, shadowCoord.z + ${z} ) )`;
    const far = [1.5, 5, 14, 36], uv = (m) => (m / N.width).toFixed(6), dz = (m) => `sunward * ${(m / N.depth).toFixed(6)}`;
    THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, i + at.length) + `
				if ( shadowRadius > ${(N.radius - 0.5).toFixed(1)} ) {
					#ifdef SUN_TURNS
					phi += fract( uTime * 37.08 ) * PI2;   // another turn each frame: the pictures that follow average them
					#endif
					float sunward = shadowBias > 0.0 ? 1.0 : -1.0;
					float gap = ${far.map((d, k) => `${(d - (far[k - 1] || 0)).toFixed(1)} * ( 1.0 - ${tap(k, 4, uv(d * 0.02), dz(d * 0.55))} )`).join(' + ')};
					radius = max( texelSize.x * 1.3, gap * ${(0.012 / N.width).toFixed(8)} );
					shadowCoord.z += sunward * gap * ${(0.15 / N.depth).toFixed(8)};
				}
` + chunk.slice(i + at.length);
  }
}

let surfaceDetail = null;
/** Scanned textures for rock and bark materials; call before creating them. */
export function setSurfaceDetail(detail) { surfaceDetail = detail; }

/*
 * Light on every world material. Diffuse is three's; what it lacks is everything that bounces straight
 * off. The sun's highlight is GGX with height-correlated Smith shadowing. The sky's comes from the
 * captured panorama, filtered for the surface's roughness, with the split-sum BRDF (Karis' fit). All of it
 * is dielectric: nothing out here is bare metal. Where normals change faster than pixels do the surface
 * is made rougher to match (Tokuyoshi and Kaplanyan), or distant rock and needles would glitter.
 */
const SURFACE_PARS = /* glsl */ `
${SKYLIGHT_GLSL}
uniform float uSeed;
float gRough = ROUGH_, gSheen = SHEEN_, gHide = 0.0;
`;
const SURFACE_LIGHT = /* glsl */ `
#if NUM_DIR_LIGHTS > 0
{
  vec3 ndx_ = dFdx(normal), ndy_ = dFdy(normal);
  // far off, what a slope mirrors is mostly its own roughness writ large
  gSheen *= mix(1.0, 0.35, smoothstep(80.0, 1200.0, length(vViewPosition)));
  // a coarse surface is full of hollows that see their own walls (and the colours here were matched to
  // photographs, which already have the rest of that pale gleam in them)
  gSheen *= mix(1.0, 0.36, smoothstep(0.3, 0.75, gRough));
  if (gSheen > 0.0) {
    vec3 V_ = normalize(vViewPosition), L_ = directionalLights[0].direction;
    float r_ = clamp(gRough, 0.045, 1.0), al_ = r_ * r_;
    float a2_ = clamp(al_ * al_ + min(0.5 * (dot(ndx_, ndx_) + dot(ndy_, ndy_)), 0.18), 0.000004, 1.0);
    // one normal stands for a whole plant here, and its leaves lie every way: a few glint, never all at once
    float sunA_ = LEAFY_ > 0.5 ? max(a2_, 0.2) : a2_;
    al_ = sqrt(a2_); r_ = sqrt(al_);
    float nv_ = clamp(abs(dot(normal, V_)), 0.02, 1.0), nl_ = dot(normal, L_);
    if (nl_ > 0.0 && sunSeen > 0.002) {
      vec3 H_ = normalize(V_ + L_);
      float nh_ = max(dot(normal, H_), 0.0), lh_ = max(dot(L_, H_), 0.0), q_ = nh_ * nh_ * (sunA_ - 1.0) + 1.0;
      float D_ = sunA_ / (PI * q_ * q_);
      float G_ = 0.5 / (nl_ * sqrt(nv_ * nv_ * (1.0 - a2_) + a2_) + nv_ * sqrt(nl_ * nl_ * (1.0 - a2_) + a2_));
      reflectedLight.directSpecular += directionalLights[0].color * (min(sunSeen, 1.0) * sunThru_ * nl_ * min(D_ * G_, LEAFY_ > 0.5 ? 0.7 : 60.0) * (0.04 + 0.96 * pow(1.0 - lh_, 5.0)) * (LEAFY_ > 0.5 ? 0.25 : 1.0) * gSheen);
    }
    // the glancing gleam of a flat face is not what grass, needles or gravel show: seen low, they show their sides
    float ne_ = max(nv_, LEAFY_ > 0.5 ? 0.6 : 0.45 * smoothstep(0.55, 0.85, gRough));
    vec4 k_ = r_ * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    float e_ = min(k_.x * k_.x, exp2(-9.28 * ne_)) * k_.x + k_.y, back_ = 0.04 * (-1.04 * e_ + k_.z) + (1.04 * e_ + k_.w);
    vec3 R_ = reflect(-V_, normal);
    // a ray that dips below the true surface meets the surface
    float over_ = clamp(1.0 + 1.6 * dot(R_, normalize(nonPerturbedNormal)), 0.0, 1.0);
    vec3 Rw_ = normalize((vec4(mix(R_, normal, al_ * 0.5), 0.0) * viewMatrix).xyz);
    reflectedLight.indirectSpecular += skyMirror(Rw_, r_) * (back_ * gSheen * over_ * (1.0 - gHide) * (1.0 - wood_ * (0.94 - 0.5 * smoothstep(0.3, 0.95, Rw_.y))));
    float kept_ = 1.0 - back_ * gSheen;
    reflectedLight.indirectDiffuse *= kept_; reflectedLight.directDiffuse *= kept_;
  }
}
#endif
`;
// the sky, from the side the surface faces, in place of three's two-colour hemisphere
const HEMI_ = 'getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal )';
const LIGHTS_BEGIN = () => {
  const c = THREE.ShaderChunk.lights_fragment_begin;
  if (!c.includes(HEMI_)) console.warn('sky light: lights_fragment_begin layout changed');
  return c.replace(HEMI_, 'PI * skyFrom( normalize( ( vec4( geometryNormal, 0.0 ) * viewMatrix ).xyz ) )');
};
const NORMAL_MAPS = () => THREE.ShaderChunk.normal_fragment_maps.replace(
  'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
  'vec4 packN_ = texture2D( normalMap, vNormalMapUv ); if ( packN_.a < 0.998 ) gRough = packN_.a;\n\tvec3 mapN = packN_.xyz * 2.0 - 1.0;');
// cut-out edges: each frame draws a different line between leaf and gap, and the temporal pass averages them
const CUTOUT = /* glsl */ `
#ifdef USE_ALPHATEST
  if (smoothstep(alphaTest, alphaTest + max(fwidth(diffuseColor.a), 1e-4), diffuseColor.a) <= 0.96 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uSeed)) discard;
#endif
`;

// Triplanar scanned detail. Colour is divided by the texture's own mean so
// the hand-picked palette survives; gSurfP is the world-space normal nudge.
const SURFACE_GLSL = /* glsl */ `
vec3 gSurfP = vec3(0.0);
vec3 surfTri(vec3 wp, float scale, float bump, float sides) {
  vec3 fn = normalize(cross(dFdx(wp), dFdy(wp)));
  if (dot(fn, cameraPosition - wp) < 0.0) fn = -fn;
  vec3 bw = pow(abs(fn), vec3(4.0));
  bw.y *= 1.0 - sides;
  bw /= max(bw.x + bw.y + bw.z, 1e-4);
  vec2 ux = wp.zy / scale, uy = wp.xz / scale, uz = wp.xy / scale;
  vec3 a = SURF_C(ux) * bw.x + SURF_C(uy) * bw.y + SURF_C(uz) * bw.z;
  vec3 nx = SURF_N(ux), ny = SURF_N(uy), nz = SURF_N(uz);
  vec2 tx = nx.xy * 2.0 - 1.0, ty = ny.xy * 2.0 - 1.0, tz = nz.xy * 2.0 - 1.0;
  float near = 1.0 - smoothstep(40.0, 140.0, length(wp - cameraPosition));
  gSurfP = (vec3(0.0, tx.y, tx.x) * bw.x + vec3(ty.x, 0.0, ty.y) * bw.y + vec3(tz.x, tz.y, 0.0) * bw.z) * bump * near;
  gRough = mix(gRough, dot(vec3(nx.z, ny.z, nz.z), bw), near);
  return mix(vec3(1.0), a / SURF_MEAN, near);
}
`;

// Plants give way to the hiker: call with the plant's local vertex and its height above the root (m).
const PUSH_GLSL = /* glsl */ `
#ifdef USE_INSTANCING
uniform vec4 uPush[4];
uniform vec3 uBare[2];   // where camp stands: x, z and how far round nothing grows
vec3 plantPush(vec3 p, float reach) {
  vec3 w = (instanceMatrix * vec4(p, 1.0)).xyz, root = instanceMatrix[3].xyz;
  if (distance(root.xz, uBare[0].xy) < uBare[0].z || distance(root.xz, uBare[1].xy) < uBare[1].z) return -p;
  vec3 d = vec3(0.0);
  float h = clamp((w.y - root.y) / reach, 0.0, 1.0);
  if (h > 0.0) for (int i = 0; i < 4; i++) {
    vec4 q = uPush[i];
    vec2 o = mix(root.xz, w.xz, 0.6) - q.xz;
    float r = length(o), f = (1.0 - smoothstep(0.1, 0.85, r)) * q.w * (1.0 - smoothstep(0.8, 2.0, abs(w.y - q.y)));
    d += vec3(o.x / max(r, 0.05), -0.85 * abs(f), o.y / max(r, 0.05)) * f * vec3(0.42, step(0.0, f), 0.42) * h * min(reach, 1.0);
  }
  if (dot(d, d) < 1e-7) return vec3(0.0);
  return inverse(mat3(instanceMatrix)) * d;
}
#endif
`;

// Lit windows spill a warm pool of light onto the ground, plants and walls near them.
const LAMP_GLSL = /* glsl */ `
if (uNight > 0.02) {
  vec3 sum_ = vec3(0.0);
  for (int i = 0; i < 10; i++) {
    vec3 L_ = uLamp[i].xyz - vWorldPos;
    float d2_ = dot(L_, L_);
    if (uLamp[i].w > 0.0 && d2_ < 900.0) {
      float nl_ = dot(normal, normalize((viewMatrix * vec4(L_, 0.0)).xyz));
      sum_ += uLamp[i].w * (0.25 + 0.75 * max(nl_, 0.0)) / (1.5 + d2_ * 0.22) * (1.0 - d2_ / 900.0);
    }
  }
  reflectedLight.indirectDiffuse += diffuseColor.rgb * sum_ * vec3(1.0, 0.58, 0.24) * uNight;
}`;

export function stylize(material, atmo, opts = {}) {
  let extra = opts.uniforms || {};
  material.userData.key = opts.key;
  const surf = opts.surface && surfaceDetail ? opts.surface : null, rough = opts.rough ?? 0.85, sheen = opts.sheen ?? 1;
  if (opts.decal) {
    // over the ground's colour as usual, but alpha is the ground's own (see post.js)
    material.blending = THREE.CustomBlending;
    material.blendSrcAlpha = THREE.ZeroFactor; material.blendDstAlpha = THREE.OneFactor;
  }
  if (surf) {
    const d = surfaceDetail;
    extra = surf === 'rock'
      ? { ...extra, uSurfC: { value: d.color }, uSurfN: { value: d.normal } }
      : { ...extra, uSurfC: { value: d.barkColor }, uSurfN: { value: d.barkNormal } };
    material.defines = { ...(material.defines || {}), USE_SURFACE: '' };
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, atmo.uniforms, extra);
    let vs = shader.vertexShader;
    vs = vs.replace(
      '#include <common>',
      `#include <common>\nvarying vec3 vWorldPos;\nuniform float uTime;\n${NOISE_GLSL}\n${/plantPush/.test(opts.vertexBegin || '') ? PUSH_GLSL : ''}\n${opts.vertexPars || ''}`,
    );
    vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>\n${opts.vertexBegin || ''}`);
    vs = vs.replace('#include <color_vertex>', `#include <color_vertex>\n${opts.colorVertex || ''}`);
    if (opts.pullToCamera) {
      vs = vs.replace(
        '#include <project_vertex>',
        `#include <project_vertex>\nmvPosition.xyz *= ${opts.pullToCamera.toFixed(5)};\ngl_Position = projectionMatrix * mvPosition;`,
      );
    }
    vs = vs.replace(
      '#include <fog_vertex>',
      `#include <fog_vertex>
      {
        vec4 wp_ = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wp_ = instanceMatrix * wp_;
        #endif
        vWorldPos = (modelMatrix * wp_).xyz;
      }
      ${opts.vertexEnd || ''}`,
    );
    shader.vertexShader = vs;

    let fs = shader.fragmentShader;
    let surfPars = '', surfColor = '', surfNormal = '';
    if (surf === 'rock') {
      // layer 2 of the ground array is the cliff scan; keep only a little of its red cast
      surfPars = `uniform highp sampler2DArray uSurfC, uSurfN;
        #define SURF_C(uv) texture(uSurfC, vec3(uv, 2.0)).rgb
        #define SURF_N(uv) texture(uSurfN, vec3(uv, 2.0)).xyw
        #define SURF_MEAN vec3(0.213, 0.092, 0.034)
        ${SURFACE_GLSL}`;
      surfColor = `{ vec3 k = surfTri(vWorldPos, 3.2, 0.9, 0.0); diffuseColor.rgb *= mix(vec3(dot(k, vec3(0.3, 0.5, 0.2))), k, 0.3); }`;
    } else if (surf === 'bark') {
      surfPars = `uniform sampler2D uSurfC, uSurfN;
        #define SURF_C(uv) texture2D(uSurfC, uv).rgb
        #define SURF_N(uv) texture2D(uSurfN, uv).xyw
        #define SURF_MEAN vec3(0.138, 0.089, 0.054)
        ${SURFACE_GLSL}`;
      surfColor = `diffuseColor.rgb *= surfTri(vWorldPos, 1.1, 1.2, 1.0);`;
    }
    if (surf) surfNormal = 'normal = normalize(normal + (viewMatrix * vec4(gSurfP, 0.0)).xyz);';
    // the sun's irradiance (set per frame in main.js) for hooks that light things themselves
    const lightPars = /uLightColor/.test(opts.lightsEnd || '') && !/uLightColor/.test(opts.fragmentPars || '') ? 'uniform vec3 uLightColor;' : '';
    // under the trees most of the sky is hidden: skylight fails with the forest cover overhead, spot by
    // spot, and what is left has come down through needles
    const canopy = opts.canopy === false ? 'float wood_ = 0.0;' : `float wood_ = 0.0;
    {
      float cd_ = distance(vWorldPos, cameraPosition), cf_ = ${opts.canopy || 'smoothstep(0.12, 0.5, texture(uSkyCover, vec3(vWorldPos.xz / (2.0 * uSkyInfo.x) + 0.5, 0.0)).r)'};
      cf_ *= (1.0 - smoothstep(3.0, 26.0, vWorldPos.y - uSkyInfo.y)) * (1.0 - smoothstep(90.0, 240.0, cd_)) * uSkyInfo.z;
      wood_ = cf_;
      reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(0.62, 0.66, 0.54), cf_);
      #ifndef USE_SHADOWMAP
      {
        // no shadow maps (low quality): the crowns still keep the sun off all but a few flecks
        vec2 dq_ = vWorldPos.xz - uSunDir.xz / max(uSunDir.y, 0.2) * (vWorldPos.y - uSkyInfo.y);
        float dp_ = mix(1.0, 0.1 + 0.9 * smoothstep(0.56, 0.7, vnoise(dq_ * 0.16) * 0.6 + vnoise(dq_ * 0.7) * 0.4), cf_);
        reflectedLight.directDiffuse *= dp_; sunSeen *= dp_;
      }
      #endif
    }`;
    fs = fs.replace(
      '#include <common>',
      `#include <common>\nvarying vec3 vWorldPos;\n#define SUN_TURNS\n${NOISE_GLSL}\n${ATMO_PARS}\n${SURFACE_PARS.replace('ROUGH_', rough.toFixed(3)).replace('SHEEN_', sheen.toFixed(3))}\n#define LEAFY_ ${opts.leaf ? '1.0' : '0.0'}\nuniform vec4 uLamp[10];\n${opts.canopy ? 'uniform vec4 uSkyInfo;' : 'uniform highp sampler2DArray uSkyCover; uniform vec4 uSkyInfo;'}\n${surfPars}\n${lightPars}\n${opts.fragmentPars || ''}`,
    );
    fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${opts.colorFragment || ''}\n${surfColor}`);
    fs = fs.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>\n${opts.normalFragment || ''}\n${surfNormal}`);
    fs = fs.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>\nfloat sunThru_ = terrainShadowAt(vWorldPos);\nreflectedLight.directDiffuse *= sunThru_;\n${canopy}\n${SURFACE_LIGHT}\n${opts.noLamp ? '' : LAMP_GLSL}\n${opts.lightsEnd || ''}`,
    );
    fs = fs.replace('#include <lights_fragment_begin>', LIGHTS_BEGIN()).replace('#include <normal_fragment_maps>', NORMAL_MAPS()).replace('#include <alphatest_fragment>', CUTOUT);
    fs = fs.replace('vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse', 'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular');
    // alpha of a solid thing: the share of its light that is not straight from the sun (post.js shades the two apart),
    // below zero for things that sway in the wind, which the temporal pass must not trust to stay put
    fs = fs.replace('#include <fog_fragment>', `gl_FragColor.rgb = applyFog(gl_FragColor.rgb, vWorldPos);
      #ifdef OPAQUE
      { vec3 lw_ = vec3(0.2126, 0.7152, 0.0722); gl_FragColor.a = 1.0 - clamp(dot(reflectedLight.directDiffuse + reflectedLight.directSpecular, lw_) / max(dot(outgoingLight, lw_), 1e-5), 0.0, 1.0) * exp(-distance(vWorldPos, cameraPosition) * 0.0015); if (LEAFY_ > 0.5) gl_FragColor.a = -gl_FragColor.a - 0.001; }
      #endif`);
    shader.fragmentShader = fs;
    material.userData.shader = shader;
  };
  material.customProgramCacheKey = () => (opts.key || 'stylized') + (surf ? `+${surf}` : '') + `/${rough}/${sheen}/${opts.leaf ? 1 : 0}`;
  return material;
}

export function lambert(atmo, params = {}, opts = {}) {
  return stylize(new THREE.MeshLambertMaterial(params), atmo, opts);
}

/** Colour helper: sRGB hex -> linear THREE.Color */
export function col(hex) {
  return new THREE.Color(hex);
}
