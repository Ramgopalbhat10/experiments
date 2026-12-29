// The shaders of shaders.js in WGSL, for the WebGPU renderer in gpu.js. Same light, same numbers: tools/twins.cjs draws both and compares.
// Off-screen pictures are drawn upside down on purpose, so that every (0,0) is bottom left as in GLSL and all the arithmetic stays the same.
export const COMMON = `diagnostic(off, derivative_uniformity);
const PI = 3.14159265; const FAR = 3200.;
struct Frame {
  vp: mat4x4f, prevVP: mat4x4f, sh: array<mat4x4f,3>,
  eye: vec4f,      // xyz, time
  sun: vec4f,      // direction to the sun, exposure bias
  sunE: vec4f,     // sun irradiance (normal incidence), haze density
  x: vec4f, y: vec4f, z: vec4f, // camera axes scaled by tan(fov/2); x.w,y.w = 1/size; z.w = near
  split: vec4f,    // cascade far distances, texel world size of cascade 0
  texel: vec4f,    // world size of a texel per cascade, pixel angle
  misc: vec4f,     // lightmap max, frame index, dynamic ambient scale, debug
  SH: array<vec4f,9>,
  spot: vec4f,     // where the square of darkness under moving things lies
  fx: vec4f,       // grain phase, grain, fade, sharpening
  post: vec4f,     // motion blur, exposure step, where one-texel light starts, canvas height
  gain: array<vec4f,40>, rev: array<vec4f,40>,
};
@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var sA: sampler;   // sharp at a slant, repeating
@group(0) @binding(2) var sC: sampler;   // the same, held at the edges
@group(0) @binding(3) var sY: sampler;   // the same, round the sky
@group(0) @binding(4) var sE: sampler;   // smooth, round the sky
@group(0) @binding(5) var sN: sampler;   // smooth, repeating
@group(0) @binding(6) var sL: sampler;   // smooth, one size, held at the edges
@group(0) @binding(7) var sP: sampler;   // nearest
@group(0) @binding(8) var sS: sampler_comparison;
fn lum(c: vec3f) -> f32 { return dot(c, vec3f(.2126,.7152,.0722)); }
fn ss(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x-a)/(b-a), 0., 1.); return t*t*(3.-2.*t); }
fn sat(x: f32) -> f32 { return clamp(x, 0., 1.); }
fn toEnv(d: vec3f) -> vec3f { let s = normalize(F.sun.xz); return vec3f(d.x*s.y - d.z*s.x, d.y, dot(d.xz, s)); }
fn shE(w: vec3f) -> vec3f { let n = toEnv(w);
  return max(vec3f(0.), F.SH[0].rgb*.282095 + F.SH[1].rgb*.488603*n.y + F.SH[2].rgb*.488603*n.z + F.SH[3].rgb*.488603*n.x + F.SH[4].rgb*1.092548*n.x*n.y
   + F.SH[5].rgb*1.092548*n.y*n.z + F.SH[6].rgb*.315392*(3.*n.z*n.z-1.) + F.SH[7].rgb*1.092548*n.x*n.z + F.SH[8].rgb*.546274*(n.x*n.x-n.y*n.y)); }
fn eqUv(w: vec3f) -> vec2f { let d = toEnv(w); return vec2f(atan2(d.z, d.x)/(2.*PI), acos(clamp(d.y,-1.,1.))/PI); }
fn ign(q: vec2f, f: f32) -> f32 { let p = q + 5.588238*(f%64.); return fract(52.9829189*fract(dot(p, vec2f(.06711056,.00583715)))); }
`;

const WORLD = `
@group(1) @binding(0) var tAlb: texture_2d_array<f32>;
@group(1) @binding(1) var tNrm: texture_2d_array<f32>;
@group(1) @binding(2) var tPAlb: texture_2d_array<f32>;
@group(1) @binding(3) var tPNrm: texture_2d_array<f32>;
@group(1) @binding(4) var tDecal: texture_2d<f32>;
@group(1) @binding(5) var tFol: texture_2d<f32>;
@group(1) @binding(6) var tLM: texture_2d<f32>;
@group(1) @binding(7) var tLV: texture_2d<f32>;
@group(1) @binding(8) var tNoise: texture_2d<f32>;
@group(1) @binding(9) var tEnv: texture_2d<f32>;
@group(1) @binding(10) var tSky: texture_2d<f32>;
@group(1) @binding(11) var<storage, read> rows: array<vec4f>;
`;
const VIEW = `
@group(2) @binding(0) var tShadow: texture_depth_2d_array;
@group(2) @binding(1) var tDepth: texture_2d<f32>;
@group(2) @binding(2) var tPrev: texture_2d<f32>;
@group(2) @binding(3) var tSpots: texture_2d<f32>;
`;
const POST = `
@group(1) @binding(0) var tShadow: texture_depth_2d_array;
@group(1) @binding(1) var tDepth: texture_2d<f32>;
@group(1) @binding(2) var tC: texture_2d<f32>;
@group(1) @binding(3) var tB: texture_2d<f32>;
@group(1) @binding(4) var tX: texture_2d<f32>;
fn C(u: vec2f) -> vec4f { return textureSampleLevel(tC, sL, u, 0.); }
`;

const ENV = `
fn env(d: vec3f, r: f32) -> vec3f { let l = select(select(select(3.+(r-.75)/.25, 2.+(r-.5)/.25, r<.75), 1.+(r-.3)/.2, r<.5), r/.3, r<.3);
  let u = eqUv(d); return textureSampleLevel(tEnv, sE, vec2f(fract(u.x), u.y), l).rgb; }
// distant air takes the colour of the sky just above the horizon in that direction
fn haze(d: vec3f) -> vec3f { let h = normalize(vec3f(d.x, max(d.y,0.)*.6+.10, d.z)); return env(h, .42)*vec3f(.98,.99,1.); }
fn airmass(y0: f32, y1: f32, dist: f32) -> f32 { let H = 55.+60.*F.SH[0].w; let a = exp(-max(y0,0.)/H); let b = exp(-max(y1,0.)/H); return F.sunE.w*dist*(a+b)*.5; }
`;

const SHADOW = (SM) => `
const TX = 1./${SM}.;
fn lit(uv: vec2f, c: i32, z: f32) -> f32 { return textureSampleCompareLevel(tShadow, sS, uv, c, z); }
fn cascade(c: i32, p: vec3f, n: vec3f, ndl: f32) -> f32 {
  let q = p + n*F.texel[c]*(1.4+1.6*(1.-ndl)); let s = (F.sh[c]*vec4f(q,1.)).xyz*.5+.5; let z = s.z - .00004*f32(c+1);
  var r = 0.;
  // soft kernel: tight near the eye, one wider ring keeps the edge from looking cut out
  let w = select(1., 1.5, c==0);
  for(var i=-1;i<=1;i++){ for(var j=-1;j<=1;j++){ let k = f32((2-abs(i))*(2-abs(j))); r += k*lit(s.xy+vec2f(f32(i),f32(j))*TX*w, c, z); } }
  return r/16.;
}
// people beyond the first cascade: their own layer over the second one's view, redrawn every frame
fn crowd(p: vec3f, n: vec3f) -> f32 { let q = p + n*F.texel[1]*1.8; let s = (F.sh[1]*vec4f(q,1.)).xyz*.5+.5; let t = .7*TX; var r = 0.; for(var i=0;i<4;i++){ r += lit(s.xy+(vec2f(f32(i&1),f32(i>>1))*2.-1.)*t, 3, s.z-.0001); } return r*.25; }
fn sunVis(p: vec3f, n: vec3f, ndl: f32, d: f32, baked: f32) -> f32 {
  if(d < F.split.x){ let a = cascade(0,p,n,ndl); let f = ss(F.split.x*.82, F.split.x, d); if(f>0.){ return mix(a, cascade(1,p,n,ndl)*crowd(p,n), f); } return a; }
  if(d < F.split.y){ let a = cascade(1,p,n,ndl)*crowd(p,n); let f = ss(F.split.y*.85, F.split.y, d); if(f>0.){ return mix(a, cascade(2,p,n,ndl), f); } return a; }
  if(d < F.split.z){ return mix(cascade(2,p,n,ndl), baked, ss(F.split.z*.8, F.split.z, d)); }
  return baked;
}
`;

const WIND = `
fn sway(p: vec3f, n: vec4f, fl: u32) -> vec3f {
  let t = F.eye.w; let w = n.w; if(w < .004){ return p; }
  if((fl & 4u) != 0u){ // cloth: slow billow plus a travelling ripple
    let g = .55 + .45*sin(t*.63 + p.x*.11 + p.z*.07) * sin(t*.27 + p.z*.05);
    let a = sin(t*1.9 + p.x*1.3 + p.z*1.1) * .5 + sin(t*4.3 + p.x*3.7 - p.y*2.6 + p.z*2.9)*.16;
    let d = normalize(vec3f(n.x, 0., n.z)+vec3f(1e-4)); let s = sign(d.x*.8+d.z*.6+.001);
    return p + d*s*w*(.20*g + .13*a*g) + vec3f(0., w*w*.05*g, 0.);
  }
  let g = .5 + .5*sin(t*.5 + p.x*.05 + p.z*.04);
  let o = vec3f(sin(t*1.1 + p.x*.4 + p.y*.2), .35*sin(t*1.7 + p.z*.9), cos(t*.9 + p.z*.45))*.10*(.5+g)
        + vec3f(sin(t*5.1 + p.x*3.1 + p.z*2.3), cos(t*4.3 + p.x*2.7), sin(t*4.7 + p.z*3.3))*.022*(.4+g);
  return p + o*w*1.6;
}
// thin cables keep at least ~a pixel so they never crawl or vanish
fn thicken(p: vec3f, n: vec3f, m: u32) -> vec3f { if(((m>>16)&255u) == 1u && ((m&255u) == 21u || (m&255u) == 24u)){ let r = f32((m>>8)&255u)*.0005; let px = distance(p,F.eye.xyz)*F.texel.w*select(.5, .74, (m&255u) == 24u && r > .0011); return p + n*max(0., px-r); } return p; }
`;

// ---- people, vehicles and loose things: their skins lie still in memory, and a row of numbers for each (Set.wear, Set.thing in src/folk.blood) says how it
// stands this frame. The instance index says where that row starts.
const CAST = (hair) => `
struct In { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(3) lm: vec2f, @location(4) col: vec4f, @location(5) mat: u32 };
struct Skin { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) uv: vec2f, @location(6) id: u32, @location(7) w: vec2f, @builtin(instance_index) row: u32 };
var<private> row: u32;
fn R(i: u32) -> vec4f { return rows[row+i]; }
struct Bone { x: vec4f, y: vec4f, z: vec4f };
fn bone(i: u32) -> Bone { let k = 10u+i*3u; return Bone(R(k), R(k+1u), R(k+2u)); }
fn on(b: Bone, p: vec3f) -> vec3f { let q = vec4f(p,1.); return vec3f(dot(b.x,q), dot(b.y,q), dot(b.z,q)); }
fn dir(b: Bone, n: vec3f) -> vec3f { return vec3f(dot(b.x.xyz,n), dot(b.y.xyz,n), dot(b.z.xyz,n)); }
// the middle of a leg at rest height y
fn mid(h: vec3f, k: vec3f, a: vec3f, y: f32) -> vec3f { if(y > k.y){ return mix(h, k, (h.y-y)/(h.y-k.y)); } return mix(k, a, (k.y-y)/(k.y-a.y)); }
fn strandAt(g: u32, i: i32, k: f32) -> vec3f { var a = vec3f(0.); if(i > 0){ a = R(g+u32(i)-1u).xyz; } return mix(a, R(g+u32(i)).xyz, k); }
fn pose(v: Skin) -> In {
  row = v.row; let a = R(0u); let u = u32(v.uv.x); let layer = u32(a.x); let q = v.n.xyz; var p: vec3f; var n: vec3f; let lm = vec2f(1.);
  if(a.z < .5){ let b = bone(v.id & 7u); p = on(b, v.p); n = dir(b, q); return In(p, vec4f(normalize(n), 0.), v.uv, lm, vec4f(R(1u).rgb, select(0., 1., u >= 8u)), (layer+((u>>3u)&1u)+2u*((u>>5u)&1u)) | (64u<<24u) | (((u>>4u)&1u)*(255u<<16u))); }
  if(u >= 16u){ // hair: fixed to the head at the root, and carried further down by two guide strands that src/hair.blood swings
    let hd = bone(v.id & 63u); p = on(hd, v.p); n = dir(hd, q); if(a.z > 1.5){ let x = min(v.w.y,1.)*7.; let i = min(i32(x), 6); let k = x-f32(i);
      p += mix(strandAt(181u+((v.id>>6u)&31u)*7u, i, k), strandAt(181u+((v.id>>11u)&31u)*7u, i, k), v.w.x); }
    let c = vec3f(floor(a.w/65536.), floor((a.w%65536.)/256.), a.w%256.)/255.; return In(p, vec4f(normalize(n), 0.), v.uv, lm, vec4f(c*c, f32((v.id>>16u)&255u)/255.), ${hair}u | (64u<<24u)); }
  let b0 = bone(v.id & 63u); p = on(b0, v.p); n = dir(b0, q); let w0 = v.w.x; var w1 = v.w.y;
  if(w0 > 1.5){ // cloth off the hips: its front rides on whichever leg is ahead, its back on the one behind
    let b1 = bone((v.id>>6u) & 63u); let pel = bone(1u); let lt = bone(2u); let lc = bone(3u); let rt = bone(6u); let rc = bone(7u); let t = w0-2.; let y = v.p.y; p = mix(on(b1,v.p), p, w1); n = mix(dir(b1,q), n, w1);
    let lh = R(4u).xyz; let lk = R(5u).xyz; let ml = mid(lh, lk, R(6u).xyz, y); let mr = mid(R(7u).xyz, R(8u).xyz, R(9u).xyz, y); let c = .72*(1.-ss(lk.y-.07, lk.y+.07, y));
    let al = mix(on(lt,ml), on(lc,ml), c); let ar = mix(on(rt,mr), on(rc,mr), c); let ahead = clamp(dot(al-ar, vec3f(pel.x.z,pel.y.z,pel.z.z))*a.y, -1., 1.);
    let zn = clamp((v.p.z-(ml.z+mr.z)*.5)/.13, -1., 1.); let kl = ss(-.5, .5, v.p.x/.22+1.5*ahead*zn); let dn = 1.-ss(lh.y-.22, lh.y+.04, y);
    p = mix(p, mix(on(pel,v.p), mix(mix(on(rt,v.p),on(rc,v.p),c), mix(on(lt,v.p),on(lc,v.p),c), kl), dn), t); n = mix(n, mix(dir(pel,q), mix(mix(dir(rt,q),dir(rc,q),c), mix(dir(lt,q),dir(lc,q),c), kl), dn), t);
  } else if(w0 < .99){ let b1 = bone((v.id>>6u) & 63u); var w2 = 1.-w0-w1; if(w2 <= .004){ w1 += w2; w2 = 0.; } /* the shares must add up to one: out here a missing thousandth is a hand's breadth */ p = p*w0+on(b1,v.p)*w1; n = n*w0+dir(b1,q)*w1; if(w2 > 0.){ let b2 = bone((v.id>>12u) & 63u); p += on(b2,v.p)*w2; n += dir(b2,q)*w2; } }
  let k = min(u & 7u, 4u); var tint = vec3f(1.); if(k != 0u && k != 4u){ tint = R(k).rgb; }
  return In(p, vec4f(normalize(n), 0.), v.uv, lm, vec4f(tint, 0.), (layer+((u>>3u)&1u)) | (64u<<24u));
}
`;

const VARY = `
struct V { @invariant @builtin(position) pos: vec4f, @location(0) P: vec3f, @location(1) @interpolate(perspective, centroid) N: vec3f, @location(2) @interpolate(perspective, centroid) uv: vec2f, @location(3) @interpolate(perspective, centroid) lm: vec2f, @location(4) @interpolate(perspective, centroid) col: vec4f,
  @location(5) @interpolate(flat) mat: u32, @location(6) @interpolate(flat) dyn: f32, @location(7) @interpolate(perspective, centroid) E: vec4f, @location(8) @interpolate(flat) pt: f32 };
`;
export const MAIN_VS = (hair) => COMMON + WORLD + WIND + CAST(hair) + VARY + `
fn go(a: In) -> V { var o: V; let p = thicken(sway(a.p, a.n, a.mat>>24u), a.n.xyz, a.mat); o.P = p; o.N = a.n.xyz; o.uv = a.uv; o.lm = a.lm; o.dyn = select(0., 1., a.lm.x > .99999 && a.lm.y > .99999);
  o.col = vec4f(pow(a.col.rgb, vec3f(2.2)), a.col.a); o.mat = a.mat; var c = F.vp*vec4f(p,1.);
  // a corner level with the eye divides by nearly nothing and tears its triangle across the picture; it is far behind the near plane, so move it 4 mm on
  if(abs(c.w) < .002){ c.w += .004; }
  o.pos = vec4f(c.x, -c.y, c.z, c.w);
  // vertex-lit geometry owns one texel per vertex: fetch it here and interpolate the light, never the coordinate
  o.pt = select(0., 1., o.dyn < .5 && a.lm.y > F.post.z); o.E = vec4f(0.); if(o.pt > .5){ let q = vec2i(a.lm*vec2f(textureDimensions(tLM))); o.E = vec4f(pow(textureLoad(tLM,q,0).rgb, vec3f(2.6)), textureLoad(tLV,q,0).r); } return o; }
@vertex fn still(a: In) -> V { return go(a); }
@vertex fn skin(a: Skin) -> V { return go(pose(a)); }
// depth alone, laid down first so that every pixel is lit once
struct B { @invariant @builtin(position) pos: vec4f };
fn bare(a: In) -> B { let p = thicken(sway(a.p, a.n, a.mat>>24u), a.n.xyz, a.mat); var c = F.vp*vec4f(p,1.); if(abs(c.w) < .002){ c.w += .004; } return B(vec4f(c.x, -c.y, c.z, c.w)); }
@vertex fn barestill(a: In) -> B { return bare(a); }
@vertex fn bareskin(a: Skin) -> B { return bare(pose(a)); }
`;

export const MAIN_FS = (alpha, who, hair, SM) => COMMON + WORLD + VIEW + ENV + SHADOW(SM) + VARY + `
const WHO = ${who}; const HAIR = ${hair};
fn lin(z: f32) -> f32 { let n = F.z.w; return n/max(z, n/FAR); }
fn far(u: vec2f) -> f32 { return lin(textureSampleLevel(tDepth, sP, u, 0.).r); }
fn seen(u: vec2f) -> vec3f { return textureSampleLevel(tPrev, sL, u, 0.).rgb; }
fn noise(u: vec2f) -> vec4f { return textureSample(tNoise, sN, u); }
// what a mirror at p sees in the previous frame: even steps across the screen, each tested with the depth the ray covers in it, so nothing falls between two of them.
// A ray that slips behind something, or out of the picture, takes the soft colour of the place where it was last seen, and what lies close to the border fades into that: a torn hole is what gives such water away.
// The runner's own hands are left out: the picture only has the backs of them, and a mirror on the floor would see the palms.
fn soft(u: vec2f) -> vec3f { var c = vec3f(0.); for(var i=0;i<6;i++){ let a = f32(i)*2.4; c += min(seen(clamp(u+vec2f(cos(a),sin(a)*1.6)*(.004+.0035*f32(i)),vec2f(.002),vec2f(.998))),vec3f(12.)); } return c/6.; }
fn ssr(p: vec3f, r: vec3f, jit: f32) -> vec4f { let A = F.prevVP*vec4f(p+r*.04,1.); var B = F.prevVP*vec4f(p+r*90.,1.); if(A.w < .1){ return vec4f(0.); } if(B.w < .2){ B = mix(A,B,(A.w-.2)/(A.w-B.w)); }
  let pa = vec4f(A.w-A.x,A.w+A.x,A.w-A.y,A.w+A.y); let pb = vec4f(B.w-B.x,B.w+B.x,B.w-B.y,B.w+B.y); let k = select(vec4f(1.), pa/max(pa-pb,vec4f(1e-5)), pb < vec4f(0.)); B = mix(A,B,clamp(min(min(k.x,k.y),min(k.z,k.w)),0.,1.));
  let a = vec3f(A.xy/A.w*.5+.5,1./A.w); let b = vec3f(B.xy/B.w*.5+.5,1./B.w); var fp = 0.; var wp = A.w; let lost = .92*ss(.7,2.2,B.w);
  for(var i=0;i<32;i++){ let f = pow((f32(i)+jit)/32.,1.25); let q = mix(a,b,f); let w = 1./q.z; let d = far(q.xy);
    if(w > d+.02 && min(w,wp) < d+.30+.05*d && d > .8 && d < 900.){ var lo = fp; var hi = f; for(var j=0;j<5;j++){ let m = (lo+hi)*.5; let h = mix(a,b,m); if(1./h.z > far(h.xy)){ hi = m; } else { lo = m; } }
      let h = mix(a,b,hi); if(1./h.z-far(h.xy) < .25+.03*d){ let e = min(h.xy,1.-h.xy); let k = ss(0.,.07,min(e.x,e.y)); let c = min(seen(h.xy),vec3f(30.)); if(k > .99){ return vec4f(c,1.); } return vec4f(mix(soft(b.xy),c,k), mix(lost,1.,k)); } }
    fp = f; wp = w; }
  return vec4f(soft(b.xy), lost); }
// the ground darkens under what stands on it, and so do the undersides that face it
fn under(p: vec3f, n: vec3f, moves: bool) -> f32 { let q = (p.xz-F.spot.xy)*F.spot.z; let e = abs(q-.5); let m = max(e.x,e.y); if(m > .499){ return 1.; } let r = textureSampleLevel(tSpots,sL,q,0.).r; if(r > .996){ return 1.; } let gap = textureLoad(tSpots,vec2i(q*vec2f(textureDimensions(tSpots))),0).a+F.eye.y-p.y;
  var w = ss(.15,.7,n.y)*ss(-.10,-.03,gap)*(1.-ss(.015,.45,gap)); if(moves){ w = ss(.25,-.7,n.y)*ss(-.55,-.02,gap)*.8; } return 1.-(1.-r)*w*ss(.499,.44,m); }
const GRIME = vec3f(.23,.205,.17);
fn slot(L: i32) -> i32 { return select(L, L-4, L > 20); }
// Walls are wider than any scan. Where a surface has no courses to keep, wander between shifted copies of it, changing over where the two agree, and nothing repeats.
fn plaster(L: i32) -> bool { return L < 3 || L == 5 || L == 6 || L == 19 || L == 27 || (L > 28 && L < 33) || L == 35; }   // whole coats of paint and plaster, no brick showing
fn loose(L: i32) -> bool { return L < 9 || L == 11 || L == 19 || (L > 26 && L < 33) || L == 34 || L == 35; }
// the shower comes down the road: how wet things are by how far along it they stand
fn soaked(z: f32) -> f32 { return ss(-70., -290., z)*F.SH[5].w; }
// rings from single drops: xy what they do to the surface, z the splash itself
fn rings(q: vec2f, t: f32) -> vec3f { var o = vec3f(0.); for(var k=0;k<3;k++){ let s = f32(k); let g = q*(4.3+s*1.13)+s*17.3; let c = floor(g); let h = fract(sin(vec3f(dot(c,vec2f(127.1,311.7)), dot(c,vec2f(269.5,183.3)), dot(c,vec2f(419.2,371.9)))+s*3.1)*43758.5453);
    let ph = t*(1.25+.5*h.z)+h.z*7.; let a = fract(ph); let m = .32+.36*fract(h.xy+floor(ph)*vec2f(.618,.414)); let d = fract(g)-m; let l = length(d)+1e-4; let r = .02+a*.28; o += vec3f(d/l*sin((l-r)*62.)*exp(-abs(l-r)*24.)*(1.-a)*(1.-a), (1.-ss(.0,.045,l))*ss(.10,.02,a)); } return o; }
struct Tile { a: vec3f, n: vec3f };
fn tile(L: i32, uv: vec2f) -> Tile { let q = vec2f(uv.x,-uv.y); let l = slot(L);
  if(!loose(L)){ return Tile(textureSample(tAlb, sA, q, l).rgb, textureSample(tNrm, sA, q, l).rgb); }
  let gx = dpdx(q); let gy = dpdy(q); let k = noise(uv*.043+.19).r*9.; let i = floor(k); let f = k-i; var o0 = fract(sin(vec2f(i,i+31.)*vec2f(12.9898,78.233))*437.585); var o1 = fract(sin(vec2f(i+1.,i+32.)*vec2f(12.9898,78.233))*437.585); if(L == 34){ o0.y = 0.; o1.y = 0.; }
  let a0 = textureSampleGrad(tAlb, sA, q+o0, l, gx, gy).rgb; let a1 = textureSampleGrad(tAlb, sA, q+o1, l, gx, gy).rgb; let w = ss(.25,.75,f-.35*dot(a0-a1,vec3f(1.))); return Tile(mix(a0,a1,w), mix(textureSampleGrad(tNrm, sA, q+o0, l, gx, gy).rgb, textureSampleGrad(tNrm, sA, q+o1, l, gx, gy).rgb, w)); }
@fragment fn fs(v: V) -> @location(0) vec4f {
  let vP = v.P; let vN = v.N; let vUv = v.uv; let vCol = v.col;
  let L = i32(v.mat&255u); let RR = i32((v.mat>>8u)&255u); let wear = f32((v.mat>>16u)&255u)/255.; let fl = v.mat>>24u;
  let prop = (fl&64u)!=0u; let foliage = (fl&1u)!=0u; let cloth = (fl&4u)!=0u; let decal = (fl&2u)!=0u; let metal = (fl&8u)!=0u; let gloss = (fl&16u)!=0u; let glass = (fl&32u)!=0u; let floorF = (fl&128u)!=0u;
  var VV = F.eye.xyz - vP; let dist = length(VV); VV /= dist;
  var N = normalize(vN); let dx = dpdx(vP); let dy = dpdy(vP); let Ng = normalize(cross(dx,dy));
  if(glass || ${alpha === 3 ? "true" : "false"}){ if(dot(N,VV) < 0.){ N = -N; } }   // the inner sheet of a pane is no mirror
  let thin = foliage || cloth; if(thin && dot(Ng,VV)*dot(N,Ng) < 0.){ N = select(-N, N, foliage); }
  let ux = dpdx(vUv); let uy = dpdy(vUv);
  var alb = vCol.rgb*.86; var rough = .72; var met = 0.; var a = 1.; var trans = 0.; var nm = vec3f(0.,0.,1.); var emit = vec3f(0.); var pane = 0.;
  var flod = 0.; var sss = 0.; var fuzz = 0.; var strand = false; let nz = noise(vec2f(vP.x+vP.z*.7, vP.y*1.1+vP.z*.31)*.043);
  if(prop){ var c = textureSample(tPAlb, sA, vUv, L); alb = c.rgb*vCol.rgb; var t = textureSample(tPNrm, sA, vUv, L); nm = vec3f((t.xy*2.-1.)*vec2f(1.,-1.), nm.z); rough = t.z; if(wear > .5 && t.z < .03 && lum(c.rgb) < .06){ pane = .12; nm = vec3f(0.,0.,1.); } strand = L == HAIR && !(fract(vUv.x) > .667 && vUv.y > .8125); let who = L>=WHO; let wheels = wear > .5; let room = wear > .75 && wear < .82; if(L>=WHO+3 || wheels){ alb = c.rgb*mix(vec3f(1.), vCol.rgb, clamp((1.-c.a)*2.5,0.,1.)); } if(L == HAIR){ if(strand){ alb = mix(c.rgb*2.2, vec3f(.5)+c.rgb*1.1, ss(.10,.35,lum(vCol.rgb)))*vCol.rgb; } else { alb = c.rgb; } } /* on grey hair the same shades between strands would look like blades */ if(who){ sss = clamp(t.a*2.-1.,0.,1.); if(L==WHO+1 || L==WHO+2){ alb *= mix(vec3f(1.), vec3f(.84,.97,1.06), sss); } met = clamp(1.-t.a*2.,0.,1.); if(sss < .1 && met < .1 && rough > .6){ fuzz = 1.; rough = max(rough,.8); } } else { met = t.a; } if(room){ emit = alb*F.misc.z*.55; alb *= .35; } else if(!who && wear > .83 && wear < .92){ emit = alb*alb*1.9+alb*.35; alb *= .5; rough = .35; }
    // vehicle glass: marked by a quarter alpha. See-through on what moves, dark from outside on what is built into the street
    if(wheels && c.a < .38){ ${alpha === 1 ? 'discard;' : ''} alb = ${alpha === 3 ? 'vec3f(.30,.27,.22)*ss(.35,.8,nz.g*.6+nz.b*.4)' : 'vec3f(.012,.015,.015)'}; rough = .04; met = 0.; nm = vec3f(0.,0.,1.); } ${alpha === 3 ? 'else { discard; }' : ''}
    ${alpha === 1 ? 'let dd = max(abs(ux),abs(uy))*1024.; flod = max(0., log2(max(dd.x,dd.y))); if(who && L != HAIR){ c = vec4f(textureSampleLevel(tPAlb, sA, vUv, L, 0.).rgb, textureSampleLevel(tPAlb, sA, vUv, L, min(flod,1.5)).a); alb = c.rgb*vCol.rgb; t = textureSampleLevel(tPNrm, sA, vUv, L, 0.); rough = t.z; if(foliage){ alb = mix(alb, textureSampleLevel(tPAlb, sA, vUv, L, 3.).rgb*vCol.rgb, .55); } } a = c.a*(1.+min(flod,3.)*.22); if(foliage){ trans = .85; rough = .6; nm = vec3f(nm.xy*.3, nm.z); }' : ''} }
  else if(foliage){ let t = textureSample(tFol, sC, vUv); alb = t.rgb*vCol.rgb*1.15; if(vUv.y < .5 && vCol.r > vCol.g*1.12){ alb = vCol.rgb*vCol.rgb*clamp(.42+1.9*lum(t.rgb), .4, 1.1); } let dd = max(abs(ux),abs(uy))*vec2f(2048.,2048.); let lod = max(0., log2(max(dd.x,dd.y))); a = t.a*(1.+min(lod,3.)*.16); trans = .85; rough = .64; flod = lod; }
  else if(decal){ let t = textureSample(tDecal, sC, vUv); alb = t.rgb*select(vCol.rgb, vec3f(1.), cloth); a = t.a; rough = .8; trans = select(0., .5, cloth); if(cloth){ let q = vUv*9.; let n0 = noise(q).r; let n1 = noise(q+vec2f(.012,0.)).r; let n2 = noise(q+vec2f(0.,.012)).r; nm = vec3f(vec2f(n1-n0,n2-n0)*.9, nm.z); alb *= .92+.16*n0; rough = .42; trans = .8; }
    if(!cloth){ let w = noise(vP.xz*.21+vP.y*.17); a *= ss(.30,.62,w.g*.6+w.b*.6)*.9; } }
  else if(L==22){ emit = vCol.rgb*14.; alb = vec3f(.02); }
  else if(L==24){ emit = vCol.rgb*.9; alb = vCol.rgb*.9; rough = .45; trans = .6; }
  else if(L==23){ let k = noise(vUv*.55); let k2 = noise(vUv*2.3+.4); alb = vCol.rgb*(.80+.30*k.g)*mix(vec3f(1.), vec3f(1.10,.93,.88), ss(.45,.85,k.r)*.6); rough = .44+.16*k2.b; trans = 0.; }
  else if(L==21 && gloss && floorF){ // sawn granite in slabs of sixty: grains of black, white and rust a few millimetres across, each slab its own shade, a fine joint
    let q = vUv/.6; let c = floor(q); let h = fract(sin(dot(c,vec2f(127.1,311.7)))*43758.5453); let d2 = (.5-abs(fract(q)-.5))*.6; let px = max(length(ux),length(uy))+1e-5; let g1 = noise(vUv*1.3); let near = 1.-ss(.0012,.0045,px);
    let e = noise(vUv*3.7+h); let u1 = floor(vUv*330.+e.rg*5.); let u2 = floor(vUv*150.+e.ba*4.); let s1 = fract(sin(dot(u1,vec2f(12.9898,78.233)))*43758.5453); let s2 = fract(sin(dot(u2,vec2f(39.346,11.135)))*24634.6345);
    alb = vCol.rgb*(.88+.14*h)*(.95+.08*nz.g+.05*g1.b)*mix(1., (.88+.24*s1)*mix(1.,.50,step(.86,s2)), near); let line = 1.-ss(.0015,.003+px,min(d2.x,d2.y)); alb *= 1.-.36*line*(1.-ss(.02,.06,px)); rough = .30+.10*g1.g+.3*line; }
  else if(L==21 && cloth && metal){ // safety net: a weave too fine to see from afar, seams every so often, dust along its folds
    let w = noise(vUv*vec2f(.21,.11)+.3); let v2 = noise(vUv*vec2f(.9,.35)); let px = max(fwidth(vUv.x), fwidth(vUv.y)); let see = 1.-ss(.0012,.005,px); let th = abs(sin(vUv*3.14159/vec2f(.016,.013))); let hole = ss(.35,.62,min(th.x,th.y))*see;
    let seam = (1.-ss(.012,.03+px,abs(fract(vUv.y/1.95+.5)-.5)*1.95)) + (1.-ss(.012,.03+px,abs(fract(vUv.x/3.1+.5)-.5)*3.1)); alb = vCol.rgb*(.62+.62*w.g)*mix(vec3f(1.), vec3f(1.25,1.12,1.05), ss(.45,.75,v2.r)*.45); alb *= 1.-.28*min(seam,1.);
    a = mix(.60, 1.-hole, see)+.4*min(seam,1.); rough = .8; trans = 1.; }
  else if(L==21){ rough = select(.66, .34, gloss); if(glass){ rough = .07; } if(gloss && metal){ met = .62; rough = .24+.10*nz.g; }   // brushed steel
    if(wear>.05){ let k = ss(.75-.5*wear,.95-.3*wear, nz.g*.7+nz.b*.4); alb = mix(alb, F.rev[RR].rgb*.5, k*.8); rough = mix(rough,.85,k); } }
  else {
    let tl = tile(L, vUv); var t = tl.a; var n = tl.n; let poured = L==5;
    if(poured){ // concrete out of the shutter: the grain of the scan without its clouds
      let q = vec2f(vUv.x,-vUv.y); let av = textureSampleLevel(tAlb, sA, vec2f(.5), 5, 9.).rgb; let hi = textureSample(tAlb, sA, q, 5).rgb; let lo = textureSampleLevel(tAlb, sA, q, 5, 5.3).rgb; let lod = log2(max(length(ux),length(uy))*1024.+1e-4); let c0 = noise(vUv*.11+.3); let c1 = noise(vUv*.47+.1);
      t = av*mix(vec3f(1.), clamp(hi/max(lo,vec3f(.02)),vec3f(.55),vec3f(1.5)), (1.-ss(3.,4.8,lod))*.9)*(.94+.07*c0.g+.05*c1.g); n = textureSample(tNrm, sA, q, 5).rgb; }
    if((L < 3 || L == 6 || L == 19 || L == 31) && !cloth && abs(vN.y) < .6){ let lo = textureSampleLevel(tAlb, sA, vec2f(vUv.x,-vUv.y), slot(L), 5.2).rgb; let av = textureSampleLevel(tAlb, sA, vec2f(.5), slot(L), 9.).rgb; t *= mix(vec3f(1.), clamp(av/max(lo,vec3f(.02)),vec3f(.6),vec3f(1.6)), .82); }   // a coat of paint has no clouds in it, whatever the scan says
    // a house front is not equally worn all over: stretches somebody has painted since, stretches nobody has, and long pale and dark runs where the rain goes
    if(plaster(L) && !poured && !cloth && abs(vN.y) < .6){ let h = vP.x+vP.z*.97; let c0 = noise(vec2f(h*.019,vP.y*.031)+.37); let c1 = noise(vec2f(h*.13,vP.y*.09)+.11); let m = ss(.40,.62,c0.r*.62+c1.r*.38);
      let av = textureSampleLevel(tAlb, sA, vec2f(.5), slot(L), 9.).rgb; t = mix(av*(.94+.14*c1.g), t, mix(.20,1.,m)); n = vec3f(mix(vec2f(.5), n.xy, mix(.35,1.,m)), n.z);
      let hw = h+(c1.b-.5)*.05; let gate = ss(.44,.66,noise(vec2f(h*.045+.6,vP.y*.055+.1)).g); let run = noise(vec2f(hw*.42,vP.y*.026+.2)).g; let fine = noise(vec2f(hw*1.7,vP.y*.07)).g;
      let blot = ss(.48,.74,noise(vec2f(h*.21+.4,vP.y*.17)).r*.7+c1.g*.3); t = t*(1.-.30*ss(.54,.80,run*.7+fine*.3)*gate)*(1.-.20*blot)+.05*ss(.46,.25,run)*gate; }
    alb *= t*F.gain[L].rgb/.86*.9; if(L==9){ let lu = dot(alb, vec3f(.3,.6,.1)); alb = mix(vec3f(lu)*vec3f(1.08,1.,.9), alb, .70)*(.74+.42*nz.g); } nm = vec3f(n.xy*2.-1., nm.z); rough = clamp(n.z*select(1., .62, gloss), .12, 1.);
    // a second, larger sample breaks the visible repeat on big walls and roofs
    if(!cloth && dist>3. && !loose(L)){ let t2 = textureSample(tAlb, sA, vec2f(vUv.y,vUv.x)*.31, slot(L)).rgb*F.gain[L].rgb; let k = ss(8.,40.,dist)*.22; alb *= mix(vec3f(1.), clamp(t2,vec3f(.5),vec3f(1.5)), k); }
    if(cloth){ trans = .55; nm = vec3f(nm.xy*.7, nm.z); }
    else if(wear > .01){
      // paint and plaster lost in patches: few, with a crisp broken lip, and crumbling along the scan's own grain
      let w = noise(vUv*.085+.07); let e = w.r*.62 + w.g*.30 + (noise(vUv*.9).b-.5)*.16; let th = .97-wear*.42; let k = ss(th,th+.012,e);
      if(e > th-.05){ let u3 = tile(RR, vUv*1.05+.37); let lip = ss(th-.022,th,e)*(1.-k); let ed = ss(th+.05,th,e)*k; alb = mix(alb*(1.+lip*.16), u3.a*F.rev[RR].rgb*(1.-.45*ed), k); rough = mix(rough, u3.n.z, k); nm = vec3f(mix(nm.xy, u3.n.xy*2.-1., k), nm.z); }
    }
    alb *= .955+.09*nz.r;
  }
  // new works: cast against steel shutters. Each pour its own shade, a fine line where two sheets met, plugged holes where the ties went through
  let fresh = L==5 && wear < .08 && !prop && !foliage && !decal;
  if(fresh && dist < 90.){ let q = vUv/vec2f(2.4,1.2); let c = floor(q); let h = fract(sin(dot(c,vec2f(127.1,311.7)))*43758.5453); let d2 = abs(fract(q+.5)-.5)*vec2f(2.4,1.2); let px = max(fwidth(vUv.x),fwidth(vUv.y))+1e-5; let near = 1.-ss(.004,.02,px);
    let line = 1.-ss(.004,.010+px,min(d2.x,d2.y)); let tie = length(abs(fract(vUv/vec2f(1.2,.6))-.5)*vec2f(1.2,.6)); let hole = 1.-ss(.016,.019+px,tie); let ring = (1.-ss(.032,.036+px,tie))-hole;
    alb *= (.93+.13*h)*(1.-.30*line*near)*(1.-.45*hole*near+.07*ring*near); nm = vec3f(nm.xy*.6, nm.z); }
  // monsoon staining: every ledge sends dark runs of its own length down the wall; damp climbs from the ground
  if(!prop && !foliage && !glass && !cloth && L!=22){
    let g = vCol.a;
    if(abs(vN.y) < .6){ let h = vP.x+vP.z*.97;
      let s = noise(vec2f((h+(nz.b-.5)*.03)*.62, vP.y*.020)); let s2 = noise(vec2f(h*.055+.3, .4)); let s3 = noise(vec2f(h,vP.y)*.42);
      let thr = .16+.62*s.g+.34*s.b+(s2.r-.5)*.5; var k = ss(0.,.42, g*1.22-thr)*(.45+.35*s.b)*(.35+.65*ss(.38,.62,noise(vec2f(h*.06+.8,vP.y*.05+.3)).g)); k = max(k, ss(.80,1.02,g+(s3.g-.5)*.30)*.42);
      let foot = ss(.95,0.,vP.y+(s3.r-.5)*.9)*.6; if(fresh){ let r1 = noise(vec2f(h*1.9, vP.y*.03+.6)); k = ss(.58,.86,r1.g)*.20*ss(.2,.8,g+.25); } if(wear > .088 && wear < .1){ k *= .30; } k = max(k, foot);
      alb = mix(alb, alb*GRIME*1.25+GRIME*.018, k); rough = mix(rough,.9,k); }
    else if(vN.y > .5){ let s = noise(vP.xz*.043); let s2 = noise(vP.zx*.23+.2); let k = ss(.36,.80, s.r*.7+s2.g*.36+g*.22-.10); alb *= mix(vec3f(1.05), vec3f(.62,.59,.55), k*select(.75,.62,floorF)); rough = mix(rough, .92, k*.4); }
  }
  let netF = L==21 && cloth && metal; ${alpha === 1 ? `let a0n = clamp(a,0.,1.); let afw = max(fwidth(a), 1e-3); let cut = select(.5, mix(.42,.10,ss(2.,8.,dist)), prop && L>=WHO+3); let sh = clamp((a-cut)/select(afw, min(afw,.12), cut < .3)+.5, 0., 1.); a = select(sh, mix(sh, min(a*1.25,1.), ss(1.2,3.,flod)), foliage); if(netF){ a = a0n; } if(a < .02){ discard; }` : ''}
  // after the shower: water stands in the low spots of terraces and roads, and the concrete round it is dark and damp
  var pud = 0.; let pool = floorF && metal; if(pool){ pud = 1.; met = 0.; rough = .05; alb = vCol.rgb*(.7+.5*nz.g); nm = vec3f(0.,0.,1.); }
  let W = soaked(vP.z); var film = 0.;
  if(W > .01 && !glass && !foliage && !pool && L != 22 && L != 24){ let kw = W*ss(-.35,.25,vN.y+.25); if(prop){ alb *= 1.-.16*kw; if(L < WHO){ rough = mix(rough, max(rough*.55,.12), kw*.7); } } else if(cloth){ alb *= 1.-.25*kw; } else { let runs = .65+.5*nz.b; alb *= 1.-min(.38*kw*runs,.5); rough = mix(rough, max(rough*select(.42,.88,L == 16),.13), kw*.85); } }
  if(floorF && !pool && vN.y > .9 && !prop && !decal && (vP.y > -.3 || vP.y < -1.03)){ let w0 = noise(vP.xz*.047+.13); let w1 = noise(vP.xz*.21); let hgt = w0.r*.74+w1.g*.13+w0.b*.18+(lum(alb)-.25)*.10; pud = 1.-ss(.325+.085*W,.375+.085*W,hgt); let damp = max(1.-ss(.35,.58,hgt+(w1.b-.5)*.11), W); film = W*.42*(1.-pud)*ss(.75,.35,rough+.0)*(1.-ss(18.,42.,dist));
    alb *= mix(vec3f(1.), vec3f(.50,.48,.46), damp*.9); rough = mix(mix(rough,mix(.40,.20,W),damp*.75), .035, pud); alb = mix(alb, alb*.62, pud); nm = vec3f(nm.xy*(1.-pud)*(1.-pud), nm.z); }
  // normal mapping from screen-space derivatives
  if(!foliage && dist < 60. && dot(nm.xy,nm.xy) > 1e-5){
    let r1 = cross(dy, N); let r2 = cross(N, dx); let T = r1*ux.x + r2*uy.x; let B = r1*ux.y + r2*uy.y; let inv = inverseSqrt(max(dot(T,T),dot(B,B))+1e-20);
    let k = select(1.15, 1., prop)*(1.-ss(25.,60.,dist)); N = normalize(N + (T*inv*nm.x + B*inv*nm.y)*k*sign(dot(cross(dx,dy),N))*sign(dot(Ng,N)));
  }
  // up close a person is not a photograph on a shape: pores and fine lines on skin, warp and weft on cloth. Sized in metres from how fast the
  // texture runs over the surface, two neighbouring octaves blended so the grain neither swims nor jumps between patches of the atlas.
  if(prop && L != WHO+1 && L != WHO+2 && dist < 5. && (sss > .1 || fuzz > .5) && !thin){
    let pm = sqrt(max(dot(ux,ux)+dot(uy,uy),1e-14)/max(dot(dx,dx)+dot(dy,dy),1e-14)); let l = log2(1./(pm*select(.10, .055, sss > .1))); let l0 = floor(l); let lf = ss(.25,.75,l-l0); let fade = ss(5.,1.6,dist);
    let up = select(vec3f(1.,0.,0.), vec3f(0.,1.,0.), abs(N.y) < .95); let T1 = normalize(cross(up,N)); let B1 = cross(N,T1); let q0 = vUv*exp2(l0); let q1 = q0*2.; let e = .006;
    let h0 = mix(noise(q0), noise(q1), lf); let h1 = mix(noise(q0+vec2f(e,0.)), noise(q1+vec2f(e,0.)), lf); let h2 = mix(noise(q0+vec2f(0.,e)), noise(q1+vec2f(0.,e)), lf);
    if(sss > .1){ let g = vec2f(h1.b-h0.b, h2.b-h0.b)*.34 + vec2f(h1.g-h0.g, h2.g-h0.g)*.20; N = normalize(N + (T1*g.x+B1*g.y)*fade*sss); alb *= 1.+((h0.b-.5)*.11 + (h0.g-.5)*.10)*fade*sss; rough = clamp(rough + (h0.b-.5)*.16*fade, .3, .9); }
    else { let w = vUv*exp2(l0)*64.; let fw = fwidth(w); let th = sin(w*6.2832)*(1.-ss(.25,.6,max(fw.x,fw.y))); let over = sign(sin(w.x*3.1416)*sin(w.y*3.1416)); N = normalize(N + (T1*th.x*step(0.,over)+B1*th.y*step(over,0.))*.16*fade + (T1*(h1.b-h0.b)+B1*(h2.b-h0.b))*.7*fade); alb *= 1.+((h0.b-.5)*.16+(h0.g-.5)*.12)*fade; }
  }
  let S = F.sun.xyz; let ndl = dot(N,S); var ngl = dot(normalize(vN),S); if(cloth){ ngl = ndl; }
  var E: vec3f; var bv: f32; let Nb = normalize(vN);
  if(v.dyn > .5){ E = shE(N)*F.misc.z; bv = 1.; if(vP.y < 2.2 && F.eye.y < 40.){ let g = ss(-.1,1.5,vP.y); E *= mix(vec3f(.62,.58,.53), vec3f(1.10,1.07,1.03), g)*(.86+.14*N.y); } }
  else { if(v.pt > .5){ E = v.E.rgb*F.misc.x; bv = v.E.a; } else { E = pow(textureSampleLevel(tLM, sL, v.lm, 0.).rgb, vec3f(2.6))*F.misc.x; bv = textureSampleLevel(tLV, sL, v.lm, 0.).r; }
    if(foliage){ E = mix(E, shE(N)*.8, .22); } else { let q = clamp(lum(shE(N))/max(lum(shE(select(Nb, N, cloth))),.05), .55, 1.6); E *= mix(1., q, .8); } }
  E += shE(vec3f(N.x*.3,1.,N.z*.3))*vec3f(.80,.95,1.25)*F.SH[7].w*(.35+.65*clamp(bv,0.,1.))*1.5;   // sheet lightning comes from the whole cloud
  E *= 1.+.5*exp(-lum(E)*2.5);   // light that has been round more corners than the bake follows
  if(!thin || cloth){ E *= under(vP, normalize(vN), v.dyn > .5); }
  E = mix(vec3f(lum(E)), E, .78)*vec3f(1.04,1.,.95); var vis = 0.; if(ngl > 0. || thin){ var sn = Nb; if(foliage){ sn = S*.6; } else if(cloth){ sn = S*2.2+Nb*sign(dot(Nb,S))*1.2; } vis = sunVis(vP, sn, clamp(ngl,0.,1.), dist, bv); }
  if(!thin){ vis *= ss(0., .06, ngl); }
  // specular antialiasing: widen the lobe by how fast the normal turns across a pixel
  let dn = fwidth(N); rough = clamp(sqrt(rough*rough + min(.25, dot(dn,dn)*.35)), .045, 1.);
  let lock = ${alpha === 1 ? 'prop && L>=WHO+3' : 'false'}; if(lock || strand){ sss = 0.; met = 0.; fuzz = 0.; rough = .55; }
  let ndv = max(dot(N,VV), select(1e-3, .45, lock)); let nl = max(ndl,0.); var F0 = mix(vec3f(.04+pane), alb, met); if(prop && L>=WHO+3 && sss < .1 && rough > .5 && rough < .6){ F0 *= .55; } let dif = alb*(1.-met);
  let H = normalize(S+VV); let nh = max(dot(N,H),0.); let vh = max(dot(VV,H),0.); let al = rough*rough; let al2 = al*al; let D = al2/(PI*pow(nh*nh*(al2-1.)+1.,2.)); let gk = al*.5; let G = .25/((nl*(1.-gk)+gk)*(ndv*(1.-gk)+gk)); var Fr = F0+(1.-F0)*pow(1.-vh,5.); if(foliage){ Fr = vec3f(.018); } if(fuzz > .5){ Fr = vec3f(.012)+.05*pow(1.-vh,5.); }
  // hair: a broad dull sheen; strands seen edge-on must not flash
  if(lock || strand){ Fr = vec3f(.012); }
  var hairS = vec3f(0.); var hairD = vec3f(0.); var hairA = vec3f(0.);
  if(strand){ // light on a bundle of thin glass-like threads: a pale streak off their surface, a warmer, broader one that has been through them, a glow when the sun is behind, and little of it deep inside
    let dk = vCol.a; let Ns = normalize(vN); let r1 = cross(dy, Ns); let r2 = cross(Ns, dx); let T = normalize(r1*ux.x + r2*uy.x + vec3f(1e-9)); let jit = clamp(lum(alb)/max(lum(vCol.rgb),1e-4)-1., -.6, 1.); let T1 = normalize(T+Ns*(.07+.09*jit)); let T2 = normalize(T+Ns*(-.11+.12*jit));
    let tl = dot(T,S); let sl = sqrt(max(1.-tl*tl,0.)); let t1 = dot(T1,H); let t2 = dot(T2,H); let s1 = pow(max(1.-t1*t1,0.),70.); let s2 = pow(max(1.-t2*t2,0.),14.); let face = ss(-.30,.45,ndl); let wr = clamp((ndl+.40)/1.40,0.,1.); let back = pow(max(dot(-VV,S),0.),5.)*sl*pow(1.-abs(dot(Ns,VV)),2.); let root = sqrt(max(vCol.rgb,vec3f(0.)));
    hairS = (vec3f(.062)*s1*(.55+.6*jit) + root*alb*8./(1.+max(lum(vCol.rgb)-.05,0.)*22.)*s2)*face*dk*dk + root*.22*back*dk*vec3f(1.,.80,.60); hairD = alb*sl*wr*mix(.25,1.,dk); let tu = T.y; let sk = pow(max(1.-tu*tu,0.),3.); hairA = alb*mix(.18,1.05,dk) + (vec3f(.040)+root*.26)*sk*dk*(.35+1.1*max(jit+.35,0.)); }
  if(strand){ vis = mix(vis, 1., .12*vCol.a); }
  let sunC = F.sunE.rgb; var col: vec3f; if(strand){ col = (hairD + hairS*2.2)/PI*vis*sunC; } else { col = (dif/PI*(1.-Fr) + min(D*G,select(40.,1.6,lock))*Fr)*nl*vis*sunC; }
  if(L==23 && !prop){ sss = 1.; } if(sss > .1){ let wr = clamp((ndl+.32)/1.32,0.,1.)-nl; col += alb*vec3f(1.22,.66,.46)/PI*max(wr,0.)*vis*sunC*.5*sss; }
  // light creeps round the edge of woven cloth, and its nap catches a little at grazing angles
  if(fuzz > .5){ let wr = clamp((ndl+.22)/1.22,0.,1.); col += dif/PI*(max(wr*wr-nl,0.)*.55+.10*pow(1.-ndv,3.)*nl)*vis*sunC; }
  if(trans > 0.){ var bk = 1.; var tc = alb*alb*1.3+alb*.15; var tl = max(-ndl,0.)*.8; if(foliage){ bk = .35+.65*pow(max(dot(-VV,S),0.),3.); tc = alb*vec3f(1.12,1.22,.50); tl += .2; } col += tc/PI*tl*trans*bk*vis*sunC*1.4; }
  col += select(dif, hairA, strand)/PI*E;
  let rf = reflect(-VV,N); let occ = clamp(lum(E)/max(lum(shE(Nb))*.75,.05), 0., 1.); let rr = rough*vec4f(-1.,-.0275,-.572,.022)+vec4f(1.,.0425,1.04,-.04); let a4 = min(rr.x*rr.x, exp2(-9.28*ndv))*rr.x+rr.y; let ab = vec2f(-1.04,1.04)*a4+rr.zw;
  var dull = 1.; if(fuzz > .5){ dull = .35; } else if(lock){ dull = .22; } else if(strand){ dull = vCol.a*vCol.a*(.25+.55*lum(alb)/max(lum(vCol.rgb),1e-4)); }
  var sp = env(rf, rough)*(F0*ab.x+ab.y)*select(occ, mix(1.,occ,.5), glass)*dull;
  let wetm = max(pud, film); if(wetm > .02 && dist < 70.){ var rip = (noise(vP.xz*.9+F.eye.w*.012).rg-.5)*.008; if(pool){ rip = (noise(vP.xz*.55+F.eye.w*vec2f(.021,.013)).rg+noise(vP.zx*.83-F.eye.w*vec2f(.017,.024)).gr-1.)*.085*(1.-ss(10.,50.,dist)*.6); } if(W > .02 && dist < 16. && !pool){ let q = rings(vP.xz, F.eye.w); let near = 1.-ss(7.,16.,dist); rip += q.xy*.11*W*near; col += shE(vec3f(0.,1.,0.))*.14*q.z*W*(1.-ss(3.,8.,dist)); } let fw = normalize(VV.xz+1e-4); let sd = vec2f(-fw.y,fw.x); let rr2 = reflect(-VV, normalize(vec3f(rip.x,1.,rip.y))); var h2 = vec4f(0.); let dk = mix(.08,1.,ss(0.,.7,occ));     // under a car there is no sky to mirror, whatever the ray that got lost says
    for(var i=0;i<3;i++){ let q = rip+(fw*(f32(i)-1.)+sd*select(.18,-.35,i==1))*.0032; let h = ssr(vP, reflect(-VV, normalize(vec3f(q.x,1.,q.y))), .3+.3*f32(i)); h2 += vec4f(h.rgb/(1.+lum(h.rgb))*h.a*mix(dk,1.,ss(.92,1.,h.a)), h.a); } var hc = h2.rgb/max(h2.a,1e-3); hc /= max(1.-lum(hc),.02); let ha = h2.a/3.; let fr = .02+.98*pow(1.-max(VV.y,0.),5.); let sky2 = env(rr2, .05)*dk; sp = mix(sp, mix(sky2, hc, ha*(1.-.85*ss(16.,34.,dist)))*fr, wetm); }
  if(glass){ sp *= 1.25; } if(foliage){ sp *= .45; }
  ${alpha === 3 ? `if(!prop){ discard; } let fr1 = .04+.96*pow(1.-ndv,5.); a = clamp(fr1+.10+lum(alb)*.5,0.,1.); col = (dif/PI*nl*vis*sunC+dif/PI*E)*.6 + sp + min(D*G,40.)*Fr*nl*vis*sunC; let T3 = exp(-airmass(F.eye.y, vP.y, dist)); col = max(mix(haze(-VV)*a, col, T3), vec3f(0.)); return vec4f(col/(1.+lum(col)), a);`
    : `col += sp + emit; if(fuzz > .5 && dist < 1.2){ col = mix(col, alb*shE(vec3f(0.,1.,0.))*.09, ss(-.04,-.24,dot(normalize(vN),VV))); } /* the inside of one's own clothes is dark */ let T = exp(-airmass(F.eye.y, vP.y, dist)); col = max(mix(haze(-VV), col, T), vec3f(0.)); return vec4f(col/(1.+lum(col)), ${alpha === 0 ? 'select(1., 0., v.dyn > .5 && dist < 1.3)' : 'a'});`}
}`;

// ---- what moving things hide of the sky from the ground they stand on, seen from above; alpha keeps how high each one's underside is
export const SPOT = COMMON + `struct Q { @builtin(position) pos: vec4f, @location(0) q: vec2f, @location(1) @interpolate(flat) h: vec2f, @location(2) @interpolate(flat) k: vec3f, @location(3) @interpolate(flat) y: f32 };
@vertex fn vs(@location(0) aO: vec3f, @location(1) aA: vec3f, @location(2) aK: vec3f, @builtin(vertex_index) i: u32) -> Q { let a = aA.xy; let l = max(length(a),1e-4); let b = aA.z; let x = a/l; let y = vec2f(-x.y,x.x); let r = select(b*5., aK.x*3., aK.x > 0.); let c = vec2f(f32(i&1u), f32(i>>1u))*2.-1.;
  let v = c*(vec2f(l,b)+r); let q = (aO.xz+x*v.x+y*v.y-F.spot.xy)*F.spot.z; return Q(vec4f(q.x*2.-1.,1.-q.y*2.,0.,1.), v, vec2f(l,b), aK, aO.y-F.eye.y); }
@fragment fn fs(v: Q) -> @location(0) vec4f { var k: f32; if(v.k.x <= 0.){ let q = dot(v.q,v.q)/(v.h.y*v.h.y); k = pow(1.+q,-1.5); } // a ball on a plane, exactly
  else { let d = abs(v.q)-v.h; let s = length(max(d,vec2f(0.)))+min(max(d.x,d.y),0.); k = .5-.5*s/sqrt(s*s+select(v.k.y*v.k.y, v.k.x*v.k.x, s > 0.)); k *= ss(v.k.x*3.,v.k.x*1.2,s); } // a wall of that height; and the slit of light under its belly
  if(k < .004){ discard; } return vec4f(vec3f(1.-k*v.k.z), v.y); }`;

/** Shadow maps: C says through which cascade's eye. */
export const DEPTH = (hair) => COMMON + WORLD + WIND + CAST(hair) + `
override C: u32 = 0u; struct D { @builtin(position) pos: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) mat: u32 };
fn go(a: In) -> D { let c = F.sh[C]*vec4f(sway(a.p, a.n, a.mat>>24u),1.); return D(vec4f(c.x, -c.y, c.z*.5+.5, 1.), a.uv, a.mat); }
@vertex fn still(a: In) -> D { return go(a); }
@vertex fn skin(a: Skin) -> D { return go(pose(a)); }
@fragment fn cut(v: D) { let f = v.mat>>24u; if((f&64u)!=0u){ if(textureSample(tPAlb,sA,v.uv,i32(v.mat&255u)).a<.45){ discard; } return; } if((f&1u)!=0u && textureSample(tFol,sC,v.uv).a<.45){ discard; } if((f&2u)!=0u && textureSample(tDecal,sC,v.uv).a<.45){ discard; } }`;

const FULL = `struct Q { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> Q { let p = vec2f(f32((i<<1u)&2u), f32(i&2u)); return Q(vec4f(p.x*2.-1., 1.-p.y*2., 0., 1.), p); }
@vertex fn vsUp(@builtin(vertex_index) i: u32) -> Q { let p = vec2f(f32((i<<1u)&2u), f32(i&2u)); return Q(vec4f(p*2.-1., 1., 1.), p); }
`;
export const SKY = COMMON + WORLD + ENV + FULL + `
// the bow stands opposite the sun, 42 degrees round from its own shadow; a second, fainter and turned about, outside it
fn hue(t: f32) -> vec3f { let q = (vec3f(t)-vec3f(.86,.55,.20))/vec3f(.23,.21,.22); return exp(-q*q); }
fn bow(d: vec3f) -> vec3f { let a = degrees(acos(clamp(-dot(d,F.sun.xyz),-1.,1.))); return lum(F.sunE.rgb)*F.SH[6].w*(hue((a-40.4)/2.0)*vec3f(.021,.018,.016)+hue((53.4-a)/3.2)*.0055+vec3f(.0050)*(1.-ss(37.5,41.5,a))); }
@fragment fn fs(v: Q) -> @location(0) vec4f { let s = v.uv*2.-1.; let d = normalize(F.x.xyz*s.x + F.y.xyz*s.y - F.z.xyz); let u = eqUv(d); var gx = dpdx(u); var gy = dpdy(u); gx.x -= round(gx.x); gy.x -= round(gy.x);
  var c = pow(textureSampleGrad(tSky, sY, vec2f(u.x, clamp(u.y*2., .001, .9985)), gx*vec2f(1.,2.), gy*vec2f(1.,2.)).rgb, vec3f(2.6))*6.;
  let h = ss(.16, -.005, d.y); c = mix(c, haze(d), h*h*.92);
  let m = dot(d, F.sun.xyz); let disc = ss(.99994, .999968, m); c += F.sunE.rgb*(disc*900. + 1.6*pow(max(m,0.),6000.) + .34*pow(max(m,0.),900.) + .05*pow(max(m,0.),110.));
  c = mix(c, lum(c)*vec3f(.90,1.,1.16), .55*ss(.02,.35,d.y)*(1.-.6*pow(max(dot(d,F.sun.xyz),0.),3.)));   // rain cloud is slate, not violet
  c += F.SH[7].w*vec3f(.62,.72,1.)*lum(shE(vec3f(0.,1.,0.)))*(.35+1.6*pow(max(dot(normalize(vec2f(d.x,d.z)),normalize(vec2f(.75,-.66))),0.),6.)*ss(.75,.05,d.y))*(.4+1.4*lum(c/(1.+c)));
  c += bow(d)*(.30+.7*ss(.45,.10,d.y)); c = min(c, vec3f(1500.)); return vec4f(c/(1.+lum(c)), 1.); }`;

/** WebGPU does not resolve depth, so take each pixel's first sample. */
export const RESOLVE = FULL + `@group(0) @binding(0) var ms: texture_depth_multisampled_2d; @fragment fn fs(v: Q) -> @location(0) vec4f { return vec4f(textureLoad(ms, vec2i(v.pos.xy), 0), 0., 0., 1.); }`;

/** What is hidden, step 1: a pyramid of the picture's depth, each texel the farthest of what it covers. Outside the picture nothing is far. */
export const FARTHEST0 = `@group(0) @binding(0) var ms: texture_depth_multisampled_2d; @group(0) @binding(1) var o: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) i: vec3u) { if(any(i.xy >= textureDimensions(o))){ return; } let d = textureDimensions(ms); let a = i.xy*2u; var z = 1.;
  if(all(a < d)){ for(var y=0u;y<2u;y++){ for(var x=0u;x<2u;x++){ let p = min(a+vec2u(x,y), d-1u); for(var k=0;k<4;k++){ z = min(z, textureLoad(ms, p, k)); } } } } textureStore(o, i.xy, vec4f(z)); }`;
export const FARTHEST = `@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var o: texture_storage_2d<r32float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) i: vec3u) { if(any(i.xy >= textureDimensions(o))){ return; } let d = textureDimensions(t)-1u; let a = i.xy*2u;
  textureStore(o, i.xy, vec4f(min(min(textureLoad(t, min(a,d), 0).r, textureLoad(t, min(a+vec2u(1u,0u),d), 0).r), min(textureLoad(t, min(a+vec2u(0u,1u),d), 0).r, textureLoad(t, min(a+vec2u(1u,1u),d), 0).r)))); }`;
/** Step 2: is any of a block's box nearer than the farthest thing drawn where it would appear? `early` draws what was in sight a frame ago, before the pyramid is made;
 *  `late` draws, in the same frame, whatever else turns out to be in sight. So nothing is ever missing, not even for one frame. */
export const HIDE = COMMON + `struct Box { lo: vec3f, count: u32, hi: vec3f, solid: u32 };
@group(1) @binding(0) var<storage, read> box: array<Box>; @group(1) @binding(1) var<storage, read_write> early: array<u32>; @group(1) @binding(2) var<storage, read_write> late: array<u32>; @group(1) @binding(3) var pyr: texture_2d<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) { let i = g.x; if(i >= arrayLength(&box)){ return; } let b = box[i]; let lo = b.lo-vec3f(.4); let hi = b.hi+vec3f(.4); // the wind moves leaves and cloth by up to 40 cm
  var r0 = vec2f(1e9); var r1 = vec2f(-1e9); var w0 = 1e9; var w1 = -1e9; for(var k=0u;k<8u;k++){ let c = F.vp*vec4f(select(lo, hi, vec3<bool>((k&1u)!=0u, (k&2u)!=0u, (k&4u)!=0u)), 1.); w0 = min(w0,c.w); w1 = max(w1,c.w); if(c.w > F.z.w){ let q = c.xy/c.w*.5+.5; r0 = min(r0,q); r1 = max(r1,q); } }
  var seen = false; if(w1 > 0.){ if(w0 <= F.z.w){ seen = true; } else if(all(r1 > vec2f(-.01)) && all(r0 < vec2f(1.01))){ let wh = 1./vec2f(F.x.w,F.y.w); let a = vec2u(clamp(r0*wh-1.5, vec2f(0.), wh-1.))/2u; let e = vec2u(clamp(r1*wh+1.5, vec2f(0.), wh-1.))/2u;
    let n = max(e.x-a.x, e.y-a.y)+1u; var l = 0u; while((n>>l) > 4u && l+1u < textureNumLevels(pyr)){ l++; } var z = 1.; for(var y=a.y>>l; y<=e.y>>l; y++){ for(var x=a.x>>l; x<=e.x>>l; x++){ z = min(z, textureLoad(pyr, vec2u(x,y), l).r); } } seen = F.z.w/w0*1.0005 >= z; } }
  let was = early[i*5u] > 0u; late[i*5u] = select(0u, b.count, seen && !was); early[i*5u] = select(0u, b.count, seen && b.solid > 0u); }`;

const DEPTHU = `
fn lin(z: f32) -> f32 { let n = F.z.w; return n/max(z, n/FAR); }
fn raw(u: vec2f) -> f32 { return textureSampleLevel(tDepth, sP, u, 0.).r; }
fn ray(uv: vec2f) -> vec3f { let s = uv*2.-1.; return F.x.xyz*s.x + F.y.xyz*s.y - F.z.xyz; }
fn at(u: vec2f) -> vec3f { return ray(u)*lin(raw(u)); }`;

export const AO = COMMON + POST + DEPTHU + FULL + `
@fragment fn fs(v: Q) -> @location(0) vec4f { let vUv = v.uv; let z = raw(vUv); let d = lin(z); if(z <= 0. || d > 60.){ return vec4f(1., d, 0., 1.); }
  let P = ray(vUv)*d; let px = vec2f(F.x.w,F.y.w)*2.;
  let r = at(vUv+vec2f(px.x,0.))-P; let l = P-at(vUv-vec2f(px.x,0.)); let t = at(vUv+vec2f(0.,px.y))-P; let b = P-at(vUv-vec2f(0.,px.y));
  let n = normalize(cross(select(l,r,dot(r,r)<dot(l,l)), select(b,t,dot(t,t)<dot(b,b))));
  let ph = ign(v.pos.xy, 0.)*6.283; var occ = 0.; let R = clamp(d*.12, .18, .6); let sc = R/(d*length(F.x.xyz)*2.);
  for(var i=0;i<10;i++){ let f = (f32(i)+.5)/10.; let a = ph+f32(i)*2.399; let u = vUv + vec2f(cos(a), sin(a)*F.y.w/F.x.w)*sc*sqrt(f);
    let q = at(u)-P; let dd = dot(q,q); let c = dot(q,n)/sqrt(dd+1e-6); occ += clamp(c-.12,0.,1.)*max(0.,1.-dd/(R*R)); }
  return vec4f(clamp(1.-occ/10.*2.6, 0., 1.), d, 0., 1.); }`;
export const AOBLUR = COMMON + POST + FULL + `override UP: bool = false;
@fragment fn fs(v: Q) -> @location(0) vec4f { let sz = 1./vec2f(textureDimensions(tC)); let D = select(vec2f(sz.x,0.), vec2f(0.,sz.y), UP); let c = C(v.uv).rg; var s = c.x; var w = 1.; for(var i=1;i<=3;i++){ for(var k=-1;k<=1;k+=2){ let q = C(v.uv+D*f32(i*k)).rg; let g = exp(-abs(q.y-c.y)/(c.y*.02+.02))*(1.-f32(i)*.2); s += q.x*g; w += g; } } return vec4f(s/w, c.y, 0., 1.); }`;

export const VOL = (SM) => COMMON + POST + DEPTHU + SHADOW(SM) + FULL + `
@fragment fn fs(v: Q) -> @location(0) vec4f { let d = lin(raw(v.uv)); let r = ray(v.uv); let rl = length(r); let dir = r/rl; let D = min(d*rl, 1400.); let near = min(D, 130.); let m = dot(dir,F.sun.xyz);
  let g = .72; let ph = (1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*m,1.5))*.8 + .05; let j = ign(v.pos.xy, 0.); var s = 0.; const N = 18; var prev = 0.;
  for(var i=0;i<N;i++){ let f = (f32(i)+j)/f32(N); let t = near*f*f; let next = near*(f32(i)+1.)/f32(N)*(f32(i)+1.)/f32(N); let p = F.eye.xyz+dir*t;
    var c = 2; if(t < F.split.x*.9){ c = 0; } else if(t < F.split.y*.9){ c = 1; } let q = (F.sh[c]*vec4f(p,1.)).xyz*.5+.5; s += lit(q.xy,c,q.z)*(next-prev)*exp(-max(p.y,0.)/55.)*exp(-F.sunE.w*t); prev = next; }
  if(D > 130.){ let y = F.eye.y+dir.y*(130.+min(D,500.))*.5; s += exp(-max(y,0.)/55.)*(exp(-F.sunE.w*130.)-exp(-F.sunE.w*D))/F.sunE.w*.8; }
  return vec4f(F.sunE.rgb*ph*s*F.sunE.w*.42, d); }`;

const RAIN = `
// Rain as it is seen by somebody running through it: every drop comes along the difference between its fall and the runner's own speed, so the streaks lean in from ahead.
// Four sleeves of it round that line, near to far, each hidden by whatever stands closer than itself.
fn rain(dir: vec3f, dist: f32) -> f32 { let k = F.SH[0].w; if(k < .01){ return 0.; } let v = vec3f(-1.1,-8.6,1.4)-vec3f(F.SH[1].w,F.SH[2].w,F.SH[3].w); let sp = length(v); let a = v/sp; let e1 = normalize(cross(a, vec3f(0.,.12,1.))); let e2 = cross(a,e1);
  let al = dot(dir,a); let p = dir-a*al; let pl = max(length(p),1e-4); let ph = atan2(dot(p,e2), dot(p,e1))/(2.*PI)+.5; var o = 0.; let px = F.y.w*2.*length(F.y.xyz);
  for(var i=0;i<4;i++){ let R = 1.3*exp2(f32(i)*1.05); let t = R/pl; if(t > dist || t > R*7.){ continue; } let open = mix(F.SH[4].w, 1., ss(3.,9.,t)); let n = floor(2.*PI*R/(.115+.035*f32(i))); let x = ph*n+f32(i)*.37; let c = floor(x);
    let h = fract(sin(vec3f(c*12.9898+f32(i)*7.1, c*78.233+f32(i)*3.7, c*37.719+f32(i)*9.2))*43758.5453); let P = 1.5+1.3*h.x; let y = (al*t-F.eye.w*sp*(.92+.16*h.y))/P+h.z*31.; let g = fract(y); let hr = fract(sin(floor(y)*41.3+c*3.17+h.x*91.)*9871.7); if(hr > .86*k+.05){ continue; }
    let w = .0011+.0011*h.y; let wp = max(w, px*t*.55); let u = abs(fract(x)-.5-(h.x-.5)*.6)*(2.*PI*R/n); let fr = fract(h*7.31+hr); let len = (.10+.24*fr.x*fr.x+.06*h.y)/P; o += open*(w/wp)*(1.-ss(.35*wp,wp,u))*ss(0.,.25*len,g)*ss(len,.6*len,g)*(1.-.12*f32(i))*(.30+.85*fr.y*fr.y); }
  return min(o,1.5); }
`;
export const COMBINE = COMMON + POST + DEPTHU + FULL + `
@fragment fn fs(v: Q) -> @location(0) vec4f { let s = C(v.uv); var c = s.rgb/max(1.-lum(s.rgb), 1e-4); let d = lin(raw(v.uv));
  let h = vec2f(F.x.w,F.y.w)*2.; var ao = 0.; var w = 0.; var vol = vec3f(0.);
  for(var i=0;i<4;i++){ let u = v.uv+(vec2f(f32(i&1),f32(i>>1))-.5)*h; let q = textureSampleLevel(tB,sL,u,0.).rg; let g = exp(-abs(q.y-d)/(d*.03+.03))+1e-3; ao += q.x*g; vol += textureSampleLevel(tX,sL,u,0.).rgb*g; w += g; } ao /= w; vol /= w;
  let l = lum(c); c *= mix(1., ao, mix(.9,.35,ss(.25,1.2,l))); let e = h*.5; let n = lin(max(raw(v.uv), max(max(raw(v.uv+vec2f(e.x,0.)), raw(v.uv-vec2f(e.x,0.))), max(raw(v.uv+vec2f(0.,e.y)), raw(v.uv-vec2f(0.,e.y))))));   // the rim of a hand is part hand: ask the neighbours too
  return vec4f(min(c+vol, vec3f(800.)), select(1., s.a, n < 1.4)); }`;

export const BLUR = COMMON + POST + DEPTHU + RAIN + FULL + `
// the rain goes on last: a drop is a streak already, and must not be smeared along with what is behind it
@fragment fn fs(p: Q) -> @location(0) vec4f { var o = smear(p); if(F.SH[0].w > .01){ let r = ray(p.uv); let rl = length(r); let dir = r/rl; let k = rain(dir, lin(raw(p.uv))*rl); let m = max(dot(dir,F.sun.xyz),0.); let light = shE(normalize(dir+vec3f(0.,.8,0.)))*.46 + F.sunE.rgb*(.05*pow(m,5.)+.010); o = vec4f(mix(o.rgb, light, min(k*.44,.75)), 1.); } return o; }
fn smear(p: Q) -> vec4f { let vUv = p.uv; let d = lin(raw(vUv)); let c4 = C(vUv); var c = c4.rgb; if(c4.a < .02 || F.post.x <= 0.){ return vec4f(c,1.); } let q = F.prevVP*vec4f(F.eye.xyz+ray(vUv)*d,1.); var v = (vUv-(q.xy/q.w*.5+.5))*F.post.x; let l = length(v/vec2f(F.x.w,F.y.w)); v *= min(1., 34./max(l,.001)); if(l < .7){ return vec4f(c,1.); }
  let j = ign(p.pos.xy,F.misc.y)-.5; var w = 1.; for(var i=0;i<16;i++){ let t = (f32(i)+j+.5)/16.-.5; let k = C(vUv+v*t); let h = k.a*k.a; c += min(k.rgb, vec3f(60.))*h; w += h; } return vec4f(mix(c4.rgb, c/w, ss(.02,1.,c4.a)),1.); }`;

export const DOWN = COMMON + POST + FULL + `override FIRST: bool = false;
fn s(u: vec2f) -> vec3f { var c = C(u).rgb; if(FIRST){ c = min(c, vec3f(90.)); c *= 1./(1.+lum(c)*.06); } return c; }
@fragment fn fs(v: Q) -> @location(0) vec4f { let p = 1./vec2f(textureDimensions(tC)); let u = v.uv; let c = s(u)*.125 + (s(u-p)+s(u+vec2f(p.x,-p.y))+s(u+vec2f(-p.x,p.y))+s(u+p))*.125 + (s(u-vec2f(2.*p.x,0.))+s(u+vec2f(2.*p.x,0.))+s(u-vec2f(0.,2.*p.y))+s(u+vec2f(0.,2.*p.y)))*.0625 + (s(u-2.*p)+s(u+vec2f(2.*p.x,-2.*p.y))+s(u+vec2f(-2.*p.x,2.*p.y))+s(u+2.*p))*.03125; return vec4f(c, 1.); }`;
export const UP = COMMON + POST + FULL + `
@fragment fn fs(v: Q) -> @location(0) vec4f { let p = 1./vec2f(textureDimensions(tC)); var c = vec3f(0.); for(var i=-1;i<=1;i++){ for(var j=-1;j<=1;j++){ c += C(v.uv+vec2f(f32(i),f32(j))*p).rgb*f32((2-abs(i))*(2-abs(j))); } } return vec4f(c/16.*.9, 1.); }`;
export const EXPO = COMMON + POST + FULL + `
@fragment fn fs(v: Q) -> @location(0) vec4f { var s = 0.; var w = 0.; for(var i=0;i<8;i++){ for(var j=0;j<6;j++){ let u = (vec2f(f32(i),f32(j))+.5)/vec2f(8.,6.); let g = (1.-.5*length(u-.5))*(1.3-.6*u.y); s += log2(clamp(lum(C(u).rgb),.004,.9))*g; /* the sky may blaze: the eye looks at the street */ w += g; } } let L = exp2(s/w); var t = clamp(.30/L, .5, 3.); t = mix(1., t, select(.74, .92, t < 1.)); let p = textureSampleLevel(tB, sL, vec2f(.5), 0.).r; return vec4f(select(mix(p, t, F.post.y), t, F.post.y >= 1. || p <= 0.), 0., 0., 1.); }`;

export const FINAL = COMMON + POST + FULL + `
// filmic curve (RRT+ODT fit by Stephen Hill), then a print-like S: deep shade, white whites
fn film(x: vec3f) -> vec3f { const A = mat3x3f(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777); const B = mat3x3f(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  var v = A*x; v = (v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081); return clamp(B*v, vec3f(0.), vec3f(1.)); }
fn h(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898,78.233)))*43758.5453); }
fn m8(u: vec2f) -> vec3f { return min(C(u).rgb, vec3f(8.)); }
@fragment fn fs(v: Q) -> @location(0) vec4f { let vUv = v.uv; let r = vUv-.5; var c = C(vUv).rgb;
  // light unsharp keeps texture detail through the resolve
  let px = vec2f(F.x.w,F.y.w); let b4 = (m8(vUv+vec2f(px.x,0.))+m8(vUv-vec2f(px.x,0.))+m8(vUv+vec2f(0.,px.y))+m8(vUv-vec2f(0.,px.y)))*.25; if(lum(c)<6.){ c = max(c+(c-b4)*F.fx.w, c*.6); }
  let bl = textureSampleLevel(tB, sL, vUv, 0.).rgb; let ex = textureSampleLevel(tX, sL, vec2f(.5), 0.).r*F.sun.w*F.fx.z; c = mix(c, bl, .055); c *= ex;
  // the eye adapts by region: open the shade a little, hold the sky, from a wide blur so edges stay clean
  { let L = lum(bl)*ex; c *= clamp(pow(.30/max(L,.01), .30), .80, 1.75); }
  let vg = 1.-dot(r,r)*.62; c *= vg*vg; c = film(c);
  c = pow(c, vec3f(1./2.2)); let y = lum(c);
  c = mix(vec3f(y), c, 1.16); c += (vec3f(-.012,-.004,.030)*(1.-ss(0.,.42,y)) + vec3f(.022,.006,-.030)*ss(.45,.95,y)); // cool shade, warm light
  c = clamp(c, vec3f(0.), vec3f(1.)); c = mix(c, c*c*(3.-2.*c), .20); c += (h(vec2f(v.pos.x, F.post.w-v.pos.y)+F.fx.x*61.)-.5)*(1./255.+F.fx.y*(1.-lum(c)*.6)); return vec4f(c, 1.); }`;

/** Half the size, one level down. */
export const MIP = FULL + `@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler; @fragment fn fs(v: Q) -> @location(0) vec4f { return textureSampleLevel(t, s, v.uv, 0.); }`;
