/*
 * Screen-space reflection for water that has no mirrored view of its own (streams, pools, puddles, and
 * the lakes on low quality). A material cannot read the frame it is being drawn into, so it looks into the
 * last finished one: the ray is walked through the world, each step projected into where the camera
 * stood then. rgb: what it meets, a: how far to trust it (0 when it leaves the picture).
 */
export const MIRROR_GLSL = /* glsl */ `
uniform sampler2D uPast;   // rgb: the picture, a: how far away it is (one texture, not two: a stage may only have sixteen)
uniform mat4 uPastVP;
uniform float uMirror;
float pastZ(vec2 uv) { return texelFetch(uPast, clamp(ivec2(uv * vec2(textureSize(uPast, 0))), ivec2(0), textureSize(uPast, 0) - 1), 0).a; }
vec4 screenMirror(vec3 p, vec3 r) {
  if (uMirror < 0.5 || r.y < -0.2) return vec4(0.0);
  float eye = distance(p, cameraPosition), rnd = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + uSeed);
  float t0 = 0.0, t1 = (0.12 + eye * 0.02) * (0.6 + 0.8 * rnd);
  for (int i = 0; i < 18; i++) {
    vec3 q = p + r * t1;
    vec4 c = uPastVP * vec4(q, 1.0);
    if (c.w < 0.1) return vec4(0.0);
    vec2 uv = c.xy / c.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
    float d = c.w - pastZ(uv);
    if (d > 0.0 && d < 0.4 + (t1 - t0) * 1.6) {
      for (int k = 0; k < 4; k++) {     // close in on where it went through
        float tm = 0.5 * (t0 + t1);
        c = uPastVP * vec4(p + r * tm, 1.0);
        if (c.w > pastZ(c.xy / c.w * 0.5 + 0.5)) t1 = tm; else t0 = tm;
      }
      c = uPastVP * vec4(p + r * t1, 1.0);
      uv = c.xy / c.w * 0.5 + 0.5;
      return vec4(textureLod(uPast, uv, 0.0).rgb, smoothstep(0.0, 0.08, min(uv.y, 1.0 - uv.y)));
    }
    t0 = t1; t1 = t1 * 1.38 + 0.05;
    if (t1 > 900.0) break;
  }
  // met nothing on the way: what lies in that direction far off, if it is farther than the ray got
  vec4 c = uPastVP * vec4(r, 0.0);
  if (c.w < 0.05) return vec4(0.0);
  vec2 uv = c.xy / c.w * 0.5 + 0.5, e = max(-uv, uv - 1.0);     // (a little past the side, the edge of the picture will do)
  uv.x = clamp(uv.x, 0.004, 0.996);
  if (e.x > 0.15 || e.y > 0.0 || pastZ(uv) < t1 * 0.5) return vec4(0.0);
  return vec4(textureLod(uPast, uv, 0.0).rgb, (1.0 - smoothstep(0.0, 0.15, e.x)) * smoothstep(0.0, 0.08, -e.y));
}
`;
