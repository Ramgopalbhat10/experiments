import { MIRROR_GLSL } from './mirror.glsl.js';

/*
 * Damp ground: hollows hold standing water that mirrors the sky, the soil round
 * them is dark, and looking into a low sun the whole wet surface shines. uDamp is
 * how wet the ground is (dewy mornings, autumn), 0 in winter.
 */
export const WET_PARS = /* glsl */ `
  ${MIRROR_GLSL}
  uniform float uDamp;
  float gPuddle = 0.0, gDamp = 0.0;
  // how much standing water lies here; 'hollow' favours places water collects, 'flat_' is how level it is
  void wetGround(vec3 wp, float hollow, float flat_, float dist, inout vec3 albedo) {
    float w = uDamp * smoothstep(0.955, 0.99, flat_);
    if (w < 0.01) return;
    float n = vnoise(wp.xz * 0.37 + 3.0) * 0.5 + vnoise(wp.xz * 1.13) * 0.32 + vnoise(wp.xz * 4.1 + 9.0) * 0.18;
    float t = 0.8 - 0.2 * w - 0.14 * hollow, fine = 1.0 - smoothstep(35.0, 110.0, dist);
    gPuddle = smoothstep(t, t + 0.035, n) * w * fine;
    gDamp = max(gPuddle, smoothstep(t - 0.3, t, n) * uDamp * smoothstep(0.8, 0.97, flat_));
    albedo *= mix(1.0, 0.5, gDamp);
    albedo = mix(albedo, albedo * vec3(0.5, 0.48, 0.44), gPuddle);
    gRough = mix(gRough, 0.42, gDamp);      // a film of water fills the grain: the soil shines toward the sun,
    gHide = max(gHide, 0.6 * gDamp);        // but it lies between stones and stalks that keep most of the sky off it
    gSheen *= 1.0 - gPuddle;
  }`;

/** For lightsEnd: needs `canopy_` (0 open sky .. 1 closed forest) in scope and the world-space detail normal `nW_`. */
export const WET_LIGHT = /* glsl */ `
  if (gPuddle > 0.01) {
    vec3 Vq = normalize(cameraPosition - vWorldPos);
    // how much sun reaches this spot, read back from the shadowed light
    vec3 full_ = BRDF_Lambert(diffuseColor.rgb) * uLightColor * max(dot(nW_, uSunDir), 0.04);
    float sun_ = clamp(dot(reflectedLight.directDiffuse, vec3(1.0)) / max(dot(full_, vec3(1.0)), 1e-5), 0.0, 1.0);
    {
      vec3 Nq = normalize(vec3(vnoise(vWorldPos.xz * 3.0 + uTime * 0.5) - 0.5, 60.0, vnoise(vWorldPos.zx * 3.0 - uTime * 0.4) - 0.5));
      vec3 Rq = reflect(-Vq, Nq);
      float fr = 0.02 + 0.98 * pow(1.0 - max(dot(Nq, Vq), 0.0), 5.0);
      // the trees stand between a low reflection and the sky, with gaps
      float gap = vnoise(vec2(atan(Rq.x, Rq.z) * 26.0, Rq.y * 9.0) + vWorldPos.xz * 0.05), open_ = smoothstep(canopy_ * 0.75 - 0.1, canopy_ * 0.75 + 0.18, Rq.y + (gap - 0.5) * 0.5 * canopy_);
      vec3 sky = skyMirror(normalize(vec3(Rq.x, max(Rq.y, 0.03), Rq.z)), 0.1);
      sky = mix(sky * vec3(0.05, 0.065, 0.045), sky, open_);
      vec4 met_ = screenMirror(vWorldPos, Rq);
      sky = mix(sky, met_.rgb, met_.a);
      reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, reflectedLight.indirectDiffuse * 0.6 + sky * fr, gPuddle);
      reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, reflectedLight.directDiffuse * 0.6 + uLightColor * sun_ * fr * pow(max(dot(Rq, uSunDir), 0.0), 900.0) * 60.0, gPuddle);
    }
  }`;
