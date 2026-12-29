// All GLSL. Lighting model: baked indirect + baked far sun visibility, sharp sun from three shadow cascades,
// image-based reflections from the captured sky, everything in linear HDR.
export const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray; precision highp sampler2DArrayShadow;
#define PI 3.14159265
layout(std140) uniform Frame {
  mat4 uVP; mat4 uPrevVP; mat4 uSh[3];
  vec4 uEye;      // xyz, time
  vec4 uSun;      // direction to the sun, exposure bias
  vec4 uSunE;     // sun irradiance (normal incidence), haze density
  vec4 uX, uY, uZ;// camera axes scaled by tan(fov/2); uX.w,uY.w = 1/size; uZ.w = near
  vec4 uSplit;    // cascade far distances, texel world size of cascade 0
  vec4 uTexel;    // world size of a texel per cascade, pixel angle
  vec4 uMisc;     // lightmap max, frame index, dynamic ambient scale, debug
  vec4 uSH[9];
};
float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
vec3 toEnv(vec3 d){ vec2 s = normalize(uSun.xz); return vec3(d.x*s.y - d.z*s.x, d.y, dot(d.xz, s)); }
vec3 shE(vec3 w){ vec3 n = toEnv(w);
  return max(vec3(0.), uSH[0].rgb*.282095 + uSH[1].rgb*.488603*n.y + uSH[2].rgb*.488603*n.z + uSH[3].rgb*.488603*n.x + uSH[4].rgb*1.092548*n.x*n.y
   + uSH[5].rgb*1.092548*n.y*n.z + uSH[6].rgb*.315392*(3.*n.z*n.z-1.) + uSH[7].rgb*1.092548*n.x*n.z + uSH[8].rgb*.546274*(n.x*n.x-n.y*n.y)); }
vec2 eqUv(vec3 w){ vec3 d = toEnv(w); return vec2(atan(d.z, d.x)/(2.*PI), acos(clamp(d.y,-1.,1.))/PI); }
float ss(float a, float b, float x){ return smoothstep(a,b,x); }
float ign(vec2 p, float f){ p += 5.588238*mod(f, 64.); return fract(52.9829189*fract(dot(p, vec2(.06711056,.00583715)))); }
`;

const ENV = `
uniform sampler2D uEnv;
vec3 env(vec3 d, float r){ float l = r<.3 ? r/.3 : r<.5 ? 1.+(r-.3)/.2 : r<.75 ? 2.+(r-.5)/.25 : 3.+(r-.75)/.25;
  vec2 u = eqUv(d); u.x = fract(u.x); return textureLod(uEnv, u, l).rgb; }
// distant air takes the colour of the sky just above the horizon in that direction
vec3 haze(vec3 d){ vec3 h = normalize(vec3(d.x, max(d.y,.0)*.6+.10, d.z)); return env(h, .42)*vec3(.98,.99,1.); }
float airmass(float y0, float y1, float dist){ float H = 55.+60.*uSH[0].w; float a = exp(-max(y0,0.)/H), b = exp(-max(y1,0.)/H); return uSunE.w*dist*(a+b)*.5; }
`;

const SHADOW = `
uniform sampler2DArrayShadow uShadow;
float cascade(int c, vec3 p, vec3 n, float ndl){
  vec3 q = p + n*uTexel[c]*(1.4+1.6*(1.-ndl)); vec3 s = (uSh[c]*vec4(q,1.)).xyz*.5+.5; s.z -= .00004*float(c+1);
  float r = 0.; vec2 t = vec2(1./2048.);
  // soft kernel: tight near the eye, one wider ring keeps the edge from looking cut out
  float w = c==0 ? 1.5 : 1.0;
  for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){ float k = float((2-abs(i))*(2-abs(j))); r += k*texture(uShadow, vec4(s.xy+vec2(i,j)*t*w, float(c), s.z)); }
  return r/16.;
}
// people beyond the first cascade: their own layer over the second one's view, redrawn every frame
float crowd(vec3 p, vec3 n){ vec3 q = p + n*uTexel[1]*1.8; vec3 s = (uSh[1]*vec4(q,1.)).xyz*.5+.5; vec2 t = vec2(.7/2048.); float r = 0.; for(int i=0;i<4;i++) r += texture(uShadow, vec4(s.xy+(vec2(i&1,i>>1)*2.-1.)*t, 3., s.z-.0001)); return r*.25; }
float sunVis(vec3 p, vec3 n, float ndl, float d, float baked){
  if(d < uSplit.x){ float a = cascade(0,p,n,ndl); float f = smoothstep(uSplit.x*.82, uSplit.x, d); return f>0. ? mix(a, cascade(1,p,n,ndl)*crowd(p,n), f) : a; }
  if(d < uSplit.y){ float a = cascade(1,p,n,ndl)*crowd(p,n); float f = smoothstep(uSplit.y*.85, uSplit.y, d); return f>0. ? mix(a, cascade(2,p,n,ndl), f) : a; }
  if(d < uSplit.z){ return mix(cascade(2,p,n,ndl), baked, smoothstep(uSplit.z*.8, uSplit.z, d)); }
  return baked;
}
`;

const WIND = `
vec3 sway(vec3 p, vec4 n, uint fl){
  float t = uEye.w, w = n.w; if(w < .004) return p;
  if((fl & 4u) != 0u){ // cloth: slow billow plus a travelling ripple
    float g = .55 + .45*sin(t*.63 + p.x*.11 + p.z*.07) * sin(t*.27 + p.z*.05);
    float a = sin(t*1.9 + p.x*1.3 + p.z*1.1) * .5 + sin(t*4.3 + p.x*3.7 - p.y*2.6 + p.z*2.9)*.16;
    vec3 d = normalize(vec3(n.x, 0., n.z)+vec3(1e-4)); float s = sign(d.x*.8+d.z*.6+.001);
    return p + d*s*w*(.20*g + .13*a*g) + vec3(0., w*w*.05*g, 0.);
  }
  float g = .5 + .5*sin(t*.5 + p.x*.05 + p.z*.04);
  vec3 o = vec3(sin(t*1.1 + p.x*.4 + p.y*.2), .35*sin(t*1.7 + p.z*.9), cos(t*.9 + p.z*.45))*.10*(.5+g)
         + vec3(sin(t*5.1 + p.x*3.1 + p.z*2.3), cos(t*4.3 + p.x*2.7), sin(t*4.7 + p.z*3.3))*.022*(.4+g);
  return p + o*w*1.6;
}
// thin cables keep at least ~a pixel so they never crawl or vanish
vec3 thicken(vec3 p, vec3 n, uint m){ if(((m>>16)&255u) == 1u && ((m&255u) == 21u || (m&255u) == 24u)){ float r = float((m>>8)&255u)*.0005; float px = distance(p,uEye.xyz)*uTexel.w*((m&255u) == 24u && r > .0011 ? .74 : .5); p += n*max(0., px-r); } return p; }
`;

// ---- people, vehicles and loose things: their skins lie still in memory, and a row of numbers for each (Set.wear, Set.thing in src/folk.blood) says how it stands this frame
export const CAST = `
layout(location=0) in vec3 iP; layout(location=1) in vec4 iN; layout(location=2) in vec2 iUv; layout(location=3) in vec2 iLm; layout(location=4) in vec4 iCol; layout(location=5) in uint iMat; layout(location=6) in uint iId; layout(location=7) in vec2 iW;
uniform highp sampler2D uRow; uniform int uAt; uniform int uHair;
vec3 aP; vec4 aN, aCol; vec2 aUv, aLm; uint aMat;
vec4 R(int i){ i += uAt; return texelFetch(uRow, ivec2(i & 1023, i >> 10), 0); }
struct Bone { vec4 x, y, z; };
Bone bone(uint i){ int k = 10+int(i)*3; return Bone(R(k), R(k+1), R(k+2)); }
vec3 at(Bone b, vec3 p){ return vec3(dot(b.x,vec4(p,1.)), dot(b.y,vec4(p,1.)), dot(b.z,vec4(p,1.))); }
vec3 dir(Bone b, vec3 n){ return vec3(dot(b.x.xyz,n), dot(b.y.xyz,n), dot(b.z.xyz,n)); }
// the middle of a leg at rest height y
vec3 mid(vec3 h, vec3 k, vec3 a, float y){ return y > k.y ? mix(h, k, (h.y-y)/(h.y-k.y)) : mix(k, a, (k.y-y)/(k.y-a.y)); }
void pose(){
  aUv = iUv; aLm = iLm; aCol = iCol; aMat = iMat; aP = iP; aN = iN; if(uAt < 0) return;
  aLm = vec2(1.); vec4 a = R(0); uint u = uint(iUv.x), layer = uint(a.x); vec3 p, n, q = iN.xyz;
  if(a.z < .5){ Bone b = bone(iId & 7u); p = at(b, iP); n = dir(b, q); aCol = vec4(R(1).rgb, u >= 8u ? 1. : 0.); aMat = (layer+((u>>3)&1u)+2u*((u>>5)&1u)) | (64u<<24) | (((u>>4)&1u)*(255u<<16)); aP = p; aN = vec4(normalize(n), 0.); return; }
  if(u >= 16u){ // hair: fixed to the head at the root, and carried further down by two guide strands that src/hair.blood swings
    Bone hd = bone(iId & 63u); p = at(hd, iP); n = dir(hd, q); if(a.z > 1.5){ float x = min(iW.y,1.)*7.; int i = min(int(x), 6), g = 181+int((iId>>6)&31u)*7, h = 181+int((iId>>11)&31u)*7; float k = x-float(i);
      p += mix(mix(i == 0 ? vec3(0.) : R(g+i-1).xyz, R(g+i).xyz, k), mix(i == 0 ? vec3(0.) : R(h+i-1).xyz, R(h+i).xyz, k), iW.x); }
    vec3 c = vec3(floor(a.w/65536.), floor(mod(a.w,65536.)/256.), mod(a.w,256.))/255.; aCol = vec4(c*c, float((iId>>16)&255u)/255.); aMat = uint(uHair) | (64u<<24); aP = p; aN = vec4(normalize(n), 0.); return; }
  Bone b0 = bone(iId & 63u); p = at(b0, iP); n = dir(b0, q); float w0 = iW.x, w1 = iW.y;
  if(w0 > 1.5){ // cloth off the hips: its front rides on whichever leg is ahead, its back on the one behind
    Bone b1 = bone((iId>>6) & 63u), pel = bone(1u), lt = bone(2u), lc = bone(3u), rt = bone(6u), rc = bone(7u); float t = w0-2., y = iP.y; p = mix(at(b1,iP), p, w1); n = mix(dir(b1,q), n, w1);
    vec3 lh = R(4).xyz, lk = R(5).xyz, ml = mid(lh, lk, R(6).xyz, y), mr = mid(R(7).xyz, R(8).xyz, R(9).xyz, y); float c = .72*(1.-smoothstep(lk.y-.07, lk.y+.07, y));
    vec3 al = mix(at(lt,ml), at(lc,ml), c), ar = mix(at(rt,mr), at(rc,mr), c); float ahead = clamp(dot(al-ar, vec3(pel.x.z,pel.y.z,pel.z.z))*a.y, -1., 1.);
    float zn = clamp((iP.z-(ml.z+mr.z)*.5)/.13, -1., 1.), kl = smoothstep(-.5, .5, iP.x/.22+1.5*ahead*zn), dn = 1.-smoothstep(lh.y-.22, lh.y+.04, y);
    p = mix(p, mix(at(pel,iP), mix(mix(at(rt,iP),at(rc,iP),c), mix(at(lt,iP),at(lc,iP),c), kl), dn), t); n = mix(n, mix(dir(pel,q), mix(mix(dir(rt,q),dir(rc,q),c), mix(dir(lt,q),dir(lc,q),c), kl), dn), t);
  } else if(w0 < .99){ Bone b1 = bone((iId>>6) & 63u); float w2 = 1.-w0-w1; if(w2 <= .004){ w1 += w2; w2 = 0.; } /* the shares must add up to one: out here a missing thousandth is a hand's breadth */ p = p*w0+at(b1,iP)*w1; n = n*w0+dir(b1,q)*w1; if(w2 > 0.){ Bone b2 = bone((iId>>12) & 63u); p += at(b2,iP)*w2; n += dir(b2,q)*w2; } }
  uint k = min(u & 7u, 4u); aCol = vec4(k == 0u || k == 4u ? vec3(1.) : R(int(k)).rgb, 0.); aMat = (layer+((u>>3)&1u)) | (64u<<24); aP = p; aN = vec4(normalize(n), 0.);
}
`;

export const MAIN_VS = COMMON + WIND + CAST + `
// what is sampled inside the covered part of a pixel cannot overshoot on things thinner than one: baked light would run below zero and sparkle violet
out vec3 vP; centroid out vec3 vN; centroid out vec2 vUv; centroid out vec2 vLm; centroid out vec4 vCol; flat out uint vMat; flat out float vDyn; centroid out vec4 vE; flat out float vPt;
uniform sampler2D uLM, uLV; uniform float uPt;
void main(){ pose(); uint fl = aMat>>24; vec3 p = thicken(sway(aP, aN, fl), aN.xyz, aMat); vP = p; vN = aN.xyz; vUv = aUv; vLm = aLm; vDyn = (aLm.x > .99999 && aLm.y > .99999) ? 1. : 0.;
  vCol = vec4(pow(aCol.rgb, vec3(2.2)), aCol.a); vMat = aMat; gl_Position = uVP*vec4(p,1.);
  // a corner level with the eye divides by nearly nothing and tears its triangle across the picture; it is far behind the near plane, so move it 4 mm on
  if (abs(gl_Position.w) < .002) gl_Position.zw += .004;
  // vertex-lit geometry owns one texel per vertex: fetch it here and interpolate the light, never the coordinate
  vPt = vDyn < .5 && aLm.y > uPt ? 1. : 0.; vE = vec4(0.); if(vPt > .5){ ivec2 q = ivec2(aLm*vec2(textureSize(uLM,0))); vE = vec4(pow(texelFetch(uLM,q,0).rgb, vec3(2.6)), texelFetch(uLV,q,0).r); } }`;

export const MAIN_FS = (alpha) => COMMON + ENV + SHADOW + `
in vec3 vP; centroid in vec3 vN; centroid in vec2 vUv; centroid in vec2 vLm; centroid in vec4 vCol; flat in uint vMat; flat in float vDyn; centroid in vec4 vE; flat in float vPt;
uniform highp sampler2D uDepth; uniform sampler2D uPrevC; const float FAR = 3200.;
float lin(float z){ float n = uZ.w; return n*FAR/(FAR - z*(FAR-n)); }
// what a mirror at p sees in the previous frame: even steps across the screen, each tested with the depth the ray covers in it, so nothing falls between two of them.
// A ray that slips behind something, or out of the picture, takes the soft colour of the place where it was last seen, and what lies close to the border fades into that: a torn hole is what gives such water away.
// The runner's own hands are left out: the picture only has the backs of them, and a mirror on the floor would see the palms.
vec3 soft(vec2 u){ vec3 c = vec3(0.); for(int i=0;i<6;i++){ float a = float(i)*2.4; c += min(textureLod(uPrevC,clamp(u+vec2(cos(a),sin(a)*1.6)*(.004+.0035*float(i)),vec2(.002),vec2(.998)),0.).rgb,vec3(12.)); } return c/6.; }
vec4 ssr(vec3 p, vec3 r, float jit){ vec4 A = uPrevVP*vec4(p+r*.04,1.), B = uPrevVP*vec4(p+r*90.,1.); if(A.w < .1) return vec4(0.); if(B.w < .2) B = mix(A,B,(A.w-.2)/(A.w-B.w));
  vec4 pa = vec4(A.w-A.x,A.w+A.x,A.w-A.y,A.w+A.y), pb = vec4(B.w-B.x,B.w+B.x,B.w-B.y,B.w+B.y), k = mix(vec4(1.), pa/max(pa-pb,vec4(1e-5)), lessThan(pb,vec4(0.))); B = mix(A,B,clamp(min(min(k.x,k.y),min(k.z,k.w)),0.,1.));
  vec3 a = vec3(A.xy/A.w*.5+.5,1./A.w), b = vec3(B.xy/B.w*.5+.5,1./B.w), q; float fp = 0., wp = A.w, lost = .92*smoothstep(.7,2.2,B.w);
  for(int i=0;i<32;i++){ float f = pow((float(i)+jit)/32.,1.25); q = mix(a,b,f); float w = 1./q.z, d = lin(textureLod(uDepth,q.xy,0.).r);
    if(w > d+.02 && min(w,wp) < d+.30+.05*d && d > .8 && d < 900.){ float lo = fp, hi = f; for(int j=0;j<5;j++){ float m = (lo+hi)*.5; vec3 h = mix(a,b,m); if(1./h.z > lin(textureLod(uDepth,h.xy,0.).r)) hi = m; else lo = m; }
      vec3 h = mix(a,b,hi); if(1./h.z-lin(textureLod(uDepth,h.xy,0.).r) < .25+.03*d) { vec2 e = min(h.xy,1.-h.xy); float k = smoothstep(0.,.07,min(e.x,e.y)); vec3 c = min(textureLod(uPrevC,h.xy,0.).rgb,vec3(30.)); if(k > .99) return vec4(c,1.); return vec4(mix(soft(b.xy),c,k), mix(lost,1.,k)); } }
    fp = f; wp = w; }
  return vec4(soft(b.xy), lost); }
uniform sampler2DArray uAlb, uNrm, uPAlb, uPNrm; uniform sampler2D uDecal, uFol, uLM, uLV, uNoise; uniform vec4 uGain[40]; uniform vec4 uRev[40]; uniform int uWho; uniform int uHair;
uniform sampler2D uSpots; uniform vec4 uSpot;
// the ground darkens under what stands on it, and so do the undersides that face it
float under(vec3 p, vec3 n, bool dyn){ vec2 q = (p.xz-uSpot.xy)*uSpot.z, e = abs(q-.5); if(max(e.x,e.y) > .499) return 1.; float r = texture(uSpots,q).r; if(r > .996) return 1.; float gap = texelFetch(uSpots,ivec2(q*vec2(textureSize(uSpots,0))),0).a+uEye.y-p.y;
  float w = dyn ? smoothstep(.25,-.7,n.y)*smoothstep(-.55,-.02,gap)*.8 : smoothstep(.15,.7,n.y)*smoothstep(-.10,-.03,gap)*(1.-smoothstep(.015,.45,gap)); return 1.-(1.-r)*w*smoothstep(.499,.44,max(e.x,e.y)); }

layout(location=0) out vec4 o;
vec3 Nb0(vec3 n){ return normalize(n); }
const vec3 GRIME = vec3(.23,.205,.17);
float slot(int L){ return float(L > 20 ? L-4 : L); }
// Walls are wider than any scan. Where a surface has no courses to keep, wander between shifted copies of it, changing over where the two agree, and nothing repeats.
bool plaster(int L){ return L < 3 || L == 5 || L == 6 || L == 19 || L == 27 || (L > 28 && L < 33) || L == 35; }   // whole coats of paint and plaster, no brick showing
bool loose(int L){ return L < 9 || L == 11 || L == 19 || (L > 26 && L < 33) || L == 34 || L == 35; }
// the shower comes down the road: how wet things are by how far along it they stand
float soaked(float z){ return ss(-70., -290., z)*uSH[5].w; }
// rings from single drops: xy what they do to the surface, z the splash itself
vec3 rings(vec2 q, float t){ vec3 o = vec3(0.); for(int k=0;k<3;k++){ float s = float(k); vec2 g = q*(4.3+s*1.13)+s*17.3; vec2 c = floor(g); vec3 h = fract(sin(vec3(dot(c,vec2(127.1,311.7)), dot(c,vec2(269.5,183.3)), dot(c,vec2(419.2,371.9)))+s*3.1)*43758.5453);
    float ph = t*(1.25+.5*h.z)+h.z*7., a = fract(ph); vec2 m = .32+.36*fract(h.xy+floor(ph)*vec2(.618,.414)); vec2 d = fract(g)-m; float l = length(d)+1e-4, r = .02+a*.28; o += vec3(d/l*sin((l-r)*62.)*exp(-abs(l-r)*24.)*(1.-a)*(1.-a), (1.-ss(.0,.045,l))*ss(.10,.02,a)); } return o; }
void tile(int L, vec2 uv, out vec3 a, out vec3 n){ vec2 q = vec2(uv.x,-uv.y); float l = slot(L);
  if(!loose(L)){ a = texture(uAlb, vec3(q,l)).rgb; n = texture(uNrm, vec3(q,l)).rgb; return; }
  vec2 gx = dFdx(q), gy = dFdy(q); float k = texture(uNoise, uv*.043+.19).r*9., i = floor(k), f = k-i; vec2 o0 = fract(sin(vec2(i,i+31.)*vec2(12.9898,78.233))*437.585), o1 = fract(sin(vec2(i+1.,i+32.)*vec2(12.9898,78.233))*437.585); if(L == 34){ o0.y = 0.; o1.y = 0.; }
  vec3 a0 = textureGrad(uAlb, vec3(q+o0,l), gx, gy).rgb, a1 = textureGrad(uAlb, vec3(q+o1,l), gx, gy).rgb; float w = smoothstep(.25,.75,f-.35*dot(a0-a1,vec3(1.))); a = mix(a0,a1,w); n = mix(textureGrad(uNrm, vec3(q+o0,l), gx, gy).rgb, textureGrad(uNrm, vec3(q+o1,l), gx, gy).rgb, w); }
void main(){
  int L = int(vMat&255u), R = int((vMat>>8)&255u); float wear = float((vMat>>16)&255u)/255.; uint fl = vMat>>24;
  bool prop = (fl&64u)!=0u, foliage = (fl&1u)!=0u, cloth = (fl&4u)!=0u, decal = (fl&2u)!=0u, metal = (fl&8u)!=0u, gloss = (fl&16u)!=0u, glass = (fl&32u)!=0u, floorF = (fl&128u)!=0u;
  vec3 V = uEye.xyz - vP; float dist = length(V); V /= dist;
  vec3 N = normalize(vN); vec3 dx = dFdx(vP), dy = dFdy(vP); vec3 Ng = normalize(cross(dx,dy));
  if((glass || ${alpha === 3 ? "true" : "false"}) && dot(N,V) < 0.) N = -N;   // the inner sheet of a pane is no mirror
  bool thin = foliage || cloth; if(thin && dot(Ng,V)*dot(N,Ng) < 0.) N = foliage ? N : -N;
  vec2 ux = dFdx(vUv), uy = dFdy(vUv);
  vec3 alb = vCol.rgb*.86; float rough = .72, met = 0., a = 1., trans = 0.; vec3 nm = vec3(0,0,1); vec3 emit = vec3(0);
  float flod = 0., sss = 0., fuzz = 0., pane = 0.; bool strand = false; vec4 nz = texture(uNoise, vec2(vP.x+vP.z*.7, vP.y*1.1+vP.z*.31)*.043);
  if(prop){ vec4 c = texture(uPAlb, vec3(vUv,float(L))); alb = c.rgb*vCol.rgb; vec4 t = texture(uPNrm, vec3(vUv,float(L))); nm.xy = (t.xy*2.-1.)*vec2(1.,-1.); rough = t.z; if(wear > .5 && t.z < .03 && lum(c.rgb) < .06){ pane = .12; nm = vec3(0,0,1); } strand = L == uHair && !(fract(vUv.x) > .667 && vUv.y > .8125); bool who = L>=uWho, wheels = wear > .5, room = wear > .75 && wear < .82; if(L>=uWho+3 || wheels) alb = c.rgb*mix(vec3(1.), vCol.rgb, clamp((1.-c.a)*2.5,0.,1.)); if(L == uHair) alb = strand ? mix(c.rgb*2.2, vec3(.5)+c.rgb*1.1, smoothstep(.10,.35,lum(vCol.rgb)))*vCol.rgb : c.rgb; /* on grey hair the same shades between strands would look like blades */ if(who){ sss = clamp(t.a*2.-1.,0.,1.); if(L==uWho+1 || L==uWho+2) alb *= mix(vec3(1.), vec3(.84,.97,1.06), sss); met = clamp(1.-t.a*2.,0.,1.); if(sss < .1 && met < .1 && rough > .6){ fuzz = 1.; rough = max(rough,.8); } } else met = t.a; if(room){ emit = alb*uMisc.z*.55; alb *= .35; } else if(!who && wear > .83 && wear < .92){ emit = alb*alb*1.9+alb*.35; alb *= .5; rough = .35; }
    // vehicle glass: marked by a quarter alpha. See-through on what moves, dark from outside on what is built into the street
    if(wheels && c.a < .38){ ${alpha === 1 ? 'discard;' : ''} alb = ${alpha === 3 ? 'vec3(.30,.27,.22)*smoothstep(.35,.8,nz.g*.6+nz.b*.4)' : 'vec3(.012,.015,.015)'}; rough = .04; met = 0.; nm = vec3(0,0,1); } ${alpha === 3 ? 'else discard;' : ''}
    ${alpha === 1 ? 'vec2 dd = max(abs(ux),abs(uy))*1024.; flod = max(0., log2(max(dd.x,dd.y))); if(who && L != uHair){ c = vec4(textureLod(uPAlb, vec3(vUv,float(L)), 0.).rgb, textureLod(uPAlb, vec3(vUv,float(L)), min(flod,1.5)).a); alb = c.rgb*vCol.rgb; t = textureLod(uPNrm, vec3(vUv,float(L)), 0.); rough = t.z; if(foliage) alb = mix(alb, textureLod(uPAlb, vec3(vUv,float(L)), 3.).rgb*vCol.rgb, .55); } a = c.a*(1.+min(flod,3.)*.22); if(foliage){ trans = .85; rough = .6; nm.xy *= .3; }' : ''} }
  else if(foliage){ vec4 t = texture(uFol, vUv); alb = t.rgb*vCol.rgb*1.15; if(vUv.y < .5 && vCol.r > vCol.g*1.12) alb = vCol.rgb*vCol.rgb*clamp(.42+1.9*lum(t.rgb), .4, 1.1); vec2 dd = max(abs(ux),abs(uy))*vec2(2048.,2048.); float lod = max(0., log2(max(dd.x,dd.y))); a = t.a*(1.+min(lod,3.)*.16); trans = .85; rough = .64; flod = lod; }
  else if(decal){ vec4 t = texture(uDecal, vUv); alb = t.rgb*(cloth?vec3(1.):vCol.rgb); a = t.a; rough = .8; trans = cloth ? .5 : 0.; if(cloth){ vec2 q = vUv*vec2(9.,9.); float n0 = texture(uNoise,q).r, n1 = texture(uNoise,q+vec2(.012,0.)).r, n2 = texture(uNoise,q+vec2(0.,.012)).r; nm.xy = vec2(n1-n0,n2-n0)*.9; alb *= .92+.16*n0; rough = .42; trans = .8; }
    if(!cloth){ vec4 w = texture(uNoise, vP.xz*.21+vP.y*.17); a *= smoothstep(.30,.62,w.g*.6+w.b*.6)*.9; } }
  else if(L==22){ emit = vCol.rgb*14.; alb = vec3(.02); }
  else if(L==24){ emit = vCol.rgb*.9; alb = vCol.rgb*.9; rough = .45; trans = .6; }
  else if(L==23){ vec4 k = texture(uNoise, vUv*.55), k2 = texture(uNoise, vUv*2.3+.4); alb = vCol.rgb*(.80+.30*k.g)*mix(vec3(1.), vec3(1.10,.93,.88), smoothstep(.45,.85,k.r)*.6); rough = .44+.16*k2.b; trans = 0.; }
  else if(L==21 && gloss && floorF){ // sawn granite in slabs of sixty: grains of black, white and rust a few millimetres across, each slab its own shade, a fine joint
    vec2 q = vUv/.6; vec2 c = floor(q); float h = fract(sin(dot(c,vec2(127.1,311.7)))*43758.5453); vec2 d2 = (.5-abs(fract(q)-.5))*.6; float px = max(length(ux),length(uy))+1e-5; vec4 g1 = texture(uNoise, vUv*1.3); float near = 1.-ss(.0012,.0045,px);
    vec4 e = texture(uNoise, vUv*3.7+h); vec2 u1 = floor(vUv*330.+e.rg*5.); vec2 u2 = floor(vUv*150.+e.ba*4.); float s1 = fract(sin(dot(u1,vec2(12.9898,78.233)))*43758.5453); float s2 = fract(sin(dot(u2,vec2(39.346,11.135)))*24634.6345);
    alb = vCol.rgb*(.88+.14*h)*(.95+.08*nz.g+.05*g1.b)*mix(1., (.88+.24*s1)*mix(1.,.50,step(.86,s2)), near); float line = 1.-ss(.0015,.003+px,min(d2.x,d2.y)); alb *= 1.-.36*line*(1.-ss(.02,.06,px)); rough = .30+.10*g1.g+.3*line; }
  else if(L==21 && cloth && metal){ // safety net: a weave too fine to see from afar, seams every so often, dust along its folds
    vec4 w = texture(uNoise, vUv*vec2(.21,.11)+.3), v2 = texture(uNoise, vUv*vec2(.9,.35)); float px = max(fwidth(vUv.x), fwidth(vUv.y)), see = 1.-ss(.0012,.005,px); vec2 th = abs(sin(vUv*3.14159/vec2(.016,.013))); float hole = ss(.35,.62,min(th.x,th.y))*see;
    float seam = (1.-ss(.012,.03+px,abs(fract(vUv.y/1.95+.5)-.5)*1.95)) + (1.-ss(.012,.03+px,abs(fract(vUv.x/3.1+.5)-.5)*3.1)); alb = vCol.rgb*(.62+.62*w.g)*mix(vec3(1.), vec3(1.25,1.12,1.05), ss(.45,.75,v2.r)*.45); alb *= 1.-.28*min(seam,1.);
    a = mix(.60, 1.-hole, see)+.4*min(seam,1.); rough = .8; trans = 1.; }
  else if(L==21){ rough = gloss ? .34 : .66; if(glass) rough = .07; if(gloss && metal){ met = .62; rough = .24+.10*nz.g; }   // brushed steel
    if(wear>.05){ float k = smoothstep(.75-.5*wear,.95-.3*wear, nz.g*.7+nz.b*.4); alb = mix(alb, uRev[R].rgb*.5, k*.8); rough = mix(rough,.85,k); } }
  else {
    vec3 t, n; tile(L, vUv, t, n); bool poured = L==5;
    if(poured){ // concrete out of the shutter: the grain of the scan without its clouds
      vec2 q = vec2(vUv.x,-vUv.y); float sl = slot(5); vec3 av = textureLod(uAlb, vec3(.5,.5,sl), 9.).rgb, hi = texture(uAlb, vec3(q,sl)).rgb, lo = textureLod(uAlb, vec3(q,sl), 5.3).rgb; float lod = log2(max(length(ux),length(uy))*1024.+1e-4); vec4 c0 = texture(uNoise, vUv*.11+.3), c1 = texture(uNoise, vUv*.47+.1);
      t = av*mix(vec3(1.), clamp(hi/max(lo,vec3(.02)),vec3(.55),vec3(1.5)), (1.-ss(3.,4.8,lod))*.9)*(.94+.07*c0.g+.05*c1.g); n = texture(uNrm, vec3(q,sl)).rgb; }
    if((L < 3 || L == 6 || L == 19 || L == 31) && !cloth && abs(vN.y) < .6){ vec3 lo = textureLod(uAlb, vec3(vUv.x,-vUv.y,slot(L)), 5.2).rgb, av = textureLod(uAlb, vec3(.5,.5,slot(L)), 9.).rgb; t *= mix(vec3(1.), clamp(av/max(lo,vec3(.02)),vec3(.6),vec3(1.6)), .82); }   // a coat of paint has no clouds in it, whatever the scan says
    // a house front is not equally worn all over: stretches somebody has painted since, stretches nobody has, and long pale and dark runs where the rain goes
    if(plaster(L) && !poured && !cloth && abs(vN.y) < .6){ float h = vP.x+vP.z*.97; vec4 c0 = texture(uNoise, vec2(h*.019,vP.y*.031)+.37), c1 = texture(uNoise, vec2(h*.13,vP.y*.09)+.11); float m = smoothstep(.40,.62,c0.r*.62+c1.r*.38);
      vec3 av = textureLod(uAlb, vec3(.5,.5,slot(L)), 9.).rgb; t = mix(av*(.94+.14*c1.g), t, mix(.20,1.,m)); n.xy = mix(vec2(.5), n.xy, mix(.35,1.,m));
      float hw = h+(c1.b-.5)*.05, gate = smoothstep(.44,.66,texture(uNoise, vec2(h*.045+.6,vP.y*.055+.1)).g), run = texture(uNoise, vec2(hw*.42,vP.y*.026+.2)).g, fine = texture(uNoise, vec2(hw*1.7,vP.y*.07)).g;
      float blot = smoothstep(.48,.74,texture(uNoise, vec2(h*.21+.4,vP.y*.17)).r*.7+c1.g*.3); t *= (1.-.30*smoothstep(.54,.80,run*.7+fine*.3)*gate)*(1.-.20*blot)+.05*smoothstep(.46,.25,run)*gate; }
    alb *= t*uGain[L].rgb/.86*.9; if(L==9){ float lu = dot(alb, vec3(.3,.6,.1)); alb = mix(vec3(lu)*vec3(1.08,1.,.9), alb, .70)*(.74+.42*nz.g); } nm.xy = n.xy*2.-1.; rough = clamp(n.z*(gloss?.62:1.), .12, 1.);
    // a second, larger sample breaks the visible repeat on big walls and roofs
    if(!cloth && dist>3. && !loose(L)){ vec3 t2 = texture(uAlb, vec3(vec2(vUv.y,vUv.x)*.31, slot(L))).rgb*uGain[L].rgb; float k = smoothstep(8.,40.,dist)*.22; alb *= mix(vec3(1.), clamp(t2,.5,1.5), k); }
    if(cloth){ trans = .55; nm.xy *= .7; }
    else if(wear > .01){
      // paint and plaster lost in patches: few, with a crisp broken lip, and crumbling along the scan's own grain
      vec4 w = texture(uNoise, vUv*.085+.07); float e = w.r*.62 + w.g*.30 + (texture(uNoise,vUv*.9).b-.5)*.16; float th = .97-wear*.42; float k = smoothstep(th,th+.012,e);
      if(e > th-.05){ vec3 t3,n3; tile(R, vUv*1.05+.37, t3, n3); float lip = smoothstep(th-.022,th,e)*(1.-k); float ed = smoothstep(th+.05,th,e)*k; alb = mix(alb*(1.+lip*.16), t3*uRev[R].rgb*(1.-.45*ed), k); rough = mix(rough, n3.z, k); nm.xy = mix(nm.xy, n3.xy*2.-1., k); }
    }
    alb *= .955+.09*nz.r; 
  }
  // new works: cast against steel shutters. Each pour its own shade, a fine line where two sheets met, plugged holes where the ties went through
  bool fresh = L==5 && wear < .08 && !prop && !foliage && !decal;
  if(fresh && dist < 90.){ vec2 q = vUv/vec2(2.4,1.2), c = floor(q); float h = fract(sin(dot(c,vec2(127.1,311.7)))*43758.5453); vec2 d2 = abs(fract(q+.5)-.5)*vec2(2.4,1.2); float px = max(length(ux),length(uy))+1e-5, near = 1.-ss(.004,.02,px);
    float line = 1.-ss(.004,.010+px,min(d2.x,d2.y)), tie = length(abs(fract(vUv/vec2(1.2,.6))-.5)*vec2(1.2,.6)), hole = 1.-ss(.016,.019+px,tie), ring = (1.-ss(.032,.036+px,tie))-hole;
    alb *= (.93+.13*h)*(1.-.30*line*near)*(1.-.45*hole*near+.07*ring*near); nm.xy *= .6; }
  // monsoon staining: every ledge sends dark runs of its own length down the wall; damp climbs from the ground
  if(!prop && !foliage && !glass && !(cloth) && L!=22){
    float g = vCol.a; 
    if(abs(vN.y) < .6){ float h = vP.x+vP.z*.97;
      vec4 s = texture(uNoise, vec2((h+(nz.b-.5)*.03)*.62, vP.y*.020)), s2 = texture(uNoise, vec2(h*.055+.3, .4)), s3 = texture(uNoise, vec2(h,vP.y)*.42);
      float thr = .16+.62*s.g+.34*s.b+(s2.r-.5)*.5; float k = smoothstep(.0,.42, g*1.22-thr)*(.45+.35*s.b)*(.35+.65*smoothstep(.38,.62,texture(uNoise, vec2(h*.06+.8,vP.y*.05+.3)).g)); k = max(k, smoothstep(.80,1.02,g+(s3.g-.5)*.30)*.42);
      float foot = smoothstep(.95,0.,vP.y+(s3.r-.5)*.9)*.6; if(fresh){ vec4 r1 = texture(uNoise, vec2(h*1.9, vP.y*.03+.6)); k = ss(.58,.86,r1.g)*.20*ss(.2,.8,g+.25); } if(wear > .088 && wear < .1) k *= .30; k = max(k, foot);
      alb = mix(alb, alb*GRIME*1.25+GRIME*.018, k); rough = mix(rough,.9,k); }
    else if(vN.y > .5){ vec4 s = texture(uNoise, vP.xz*.043), s2 = texture(uNoise, vP.zx*.23+.2); float k = smoothstep(.36,.80, s.r*.7+s2.g*.36+g*.22-.10); alb *= mix(vec3(1.05), vec3(.62,.59,.55), k*(floorF?.62:.75)); rough = mix(rough, .92, k*.4); }
  }
  ${alpha === 1 ? `float fw = max(fwidth(a), 1e-3); float at = prop && L>=uWho+3 ? mix(.42,.10,smoothstep(2.,8.,dist)) : .5; float sh = clamp((a-at)/(at < .3 ? min(fw,.12) : fw)+.5, 0., 1.); a = foliage ? mix(sh, min(a*1.25,1.), smoothstep(1.2,3.,flod)) : L==21 && cloth && metal ? clamp(a,0.,1.) : sh; if(a < .02) discard;` : ''}
  // after the shower: water stands in the low spots of terraces and roads, and the concrete round it is dark and damp
  float pud = 0.; bool pool = floorF && metal; if(pool){ pud = 1.; met = 0.; rough = .05; alb = vCol.rgb*(.7+.5*nz.g); nm = vec3(0,0,1); }
  float W = soaked(vP.z), film = 0.;
  if(W > .01 && !glass && !foliage && !pool && L != 22 && L != 24){ float kw = W*ss(-.35,.25,vN.y+.25); if(prop){ alb *= 1.-.16*kw; if(L < uWho) rough = mix(rough, max(rough*.55,.12), kw*.7); } else if(cloth) alb *= 1.-.25*kw; else { float runs = .65+.5*nz.b; alb *= 1.-min(.38*kw*runs,.5); rough = mix(rough, max(rough*(L == 16 ? .88 : .42),.13), kw*.85); } }
  if(floorF && !pool && vN.y > .9 && !prop && !decal && (vP.y > -.3 || vP.y < -1.03)){ vec4 w0 = texture(uNoise, vP.xz*.047+.13), w1 = texture(uNoise, vP.xz*.21); float hgt = w0.r*.74+w1.g*.13+w0.b*.18+(lum(alb)-.25)*.10; pud = 1.-ss(.325+.085*W,.375+.085*W,hgt); float damp = max(1.-ss(.35,.58,hgt+(w1.b-.5)*.11), W); film = W*.42*(1.-pud)*ss(.75,.35,rough)*(1.-ss(18.,42.,dist));
    alb *= mix(vec3(1.), vec3(.50,.48,.46), damp*.9); rough = mix(mix(rough,mix(.40,.20,W),damp*.75), .035, pud); alb = mix(alb, alb*.62, pud); nm.xy *= (1.-pud)*(1.-pud); }
  // normal mapping from screen-space derivatives
  if(!foliage && dist < 60. && dot(nm.xy,nm.xy) > 1e-5){
    vec3 r1 = cross(dy, N), r2 = cross(N, dx); vec3 T = r1*ux.x + r2*uy.x, B = r1*ux.y + r2*uy.y; float inv = inversesqrt(max(dot(T,T),dot(B,B))+1e-20);
    float k = (prop?1.:1.15)*(1.-smoothstep(25.,60.,dist)); N = normalize(N*1. + (T*inv*nm.x + B*inv*nm.y)*k*sign(dot(cross(dx,dy),N))*sign(dot(Ng,N)));
  }
  // up close a person is not a photograph on a shape: pores and fine lines on skin, warp and weft on cloth. Sized in metres from how fast the
  // texture runs over the surface, two neighbouring octaves blended so the grain neither swims nor jumps between patches of the atlas.
  if(prop && L != uWho+1 && L != uWho+2 && dist < 5. && (sss > .1 || fuzz > .5) && !thin){
    float pm = sqrt(max(dot(ux,ux)+dot(uy,uy),1e-14)/max(dot(dx,dx)+dot(dy,dy),1e-14)), l = log2(1./(pm*(sss > .1 ? .055 : .10))), l0 = floor(l), lf = smoothstep(.25,.75,l-l0), fade = smoothstep(5.,1.6,dist);
    vec3 up = abs(N.y) < .95 ? vec3(0,1,0) : vec3(1,0,0), T1 = normalize(cross(up,N)), B1 = cross(N,T1); vec2 q0 = vUv*exp2(l0), q1 = q0*2.; float e = .006;
    vec4 h0 = mix(texture(uNoise,q0), texture(uNoise,q1), lf), h1 = mix(texture(uNoise,q0+vec2(e,0.)), texture(uNoise,q1+vec2(e,0.)), lf), h2 = mix(texture(uNoise,q0+vec2(0.,e)), texture(uNoise,q1+vec2(0.,e)), lf);
    if(sss > .1){ vec2 g = vec2(h1.b-h0.b, h2.b-h0.b)*.34 + vec2(h1.g-h0.g, h2.g-h0.g)*.20; N = normalize(N + (T1*g.x+B1*g.y)*fade*sss); alb *= 1.+((h0.b-.5)*.11 + (h0.g-.5)*.10)*fade*sss; rough = clamp(rough + (h0.b-.5)*.16*fade, .3, .9); }
    else { vec2 w = vUv*exp2(l0)*64., fw = fwidth(w), th = sin(w*6.2832)*(1.-smoothstep(.25,.6,max(fw.x,fw.y))); float over = sign(sin(w.x*3.1416)*sin(w.y*3.1416)); N = normalize(N + (T1*th.x*step(0.,over)+B1*th.y*step(over,0.))*.16*fade + (T1*(h1.b-h0.b)+B1*(h2.b-h0.b))*.7*fade); alb *= 1.+((h0.b-.5)*.16+(h0.g-.5)*.12)*fade; }
  }
  vec3 S = uSun.xyz; float ndl = dot(N,S), ngl = dot(normalize(vN),S); if(cloth) ngl = ndl;
  vec3 E; float bv; vec3 Nb = normalize(vN);
  if(vDyn > .5){ E = shE(N)*uMisc.z; bv = 1.; if(vP.y < 2.2 && uEye.y < 40.){ float g = smoothstep(-.1,1.5,vP.y); E *= mix(vec3(.62,.58,.53), vec3(1.10,1.07,1.03), g)*(.86+.14*N.y); } }
  else { if(vPt > .5){ E = vE.rgb*uMisc.x; bv = vE.a; } else { E = pow(texture(uLM, vLm).rgb, vec3(2.6))*uMisc.x; bv = texture(uLV, vLm).r; }
    if(foliage) E = mix(E, shE(N)*.8, .22); else { float q = clamp(lum(shE(N))/max(lum(shE(cloth?N:Nb)),.05), .55, 1.6); E *= mix(1., q, .8); } }
  E += shE(vec3(N.x*.3,1.,N.z*.3))*vec3(.80,.95,1.25)*uSH[7].w*(.35+.65*clamp(bv,0.,1.))*1.5;   // sheet lightning comes from the whole cloud
  E *= 1.+.5*exp(-lum(E)*2.5);   // light that has been round more corners than the bake follows
  if(!thin || cloth) E *= under(vP, normalize(vN), vDyn > .5);
  E = mix(vec3(lum(E)), E, .78)*vec3(1.04,1.,.95); float vis = 0.; if(ngl > 0. || thin) vis = sunVis(vP, foliage ? S*.6 : cloth ? S*2.2+Nb*sign(dot(Nb,S))*1.2 : Nb, clamp(ngl,0.,1.), dist, bv);
  if(!thin) vis *= smoothstep(0., .06, ngl);
  // specular antialiasing: widen the lobe by how fast the normal turns across a pixel
  vec3 dn = fwidth(N); rough = clamp(sqrt(rough*rough + min(.25, dot(dn,dn)*.35)), .045, 1.);
  bool lock = ${alpha === 1 ? 'prop && L>=uWho+3' : 'false'}; if(lock || strand){ sss = 0.; met = 0.; fuzz = 0.; rough = .55; }
  float ndv = max(dot(N,V), lock ? .45 : 1e-3); float nl = max(ndl,0.); vec3 F0 = mix(vec3(.04+pane), alb, met); if(prop && L>=uWho+3 && sss < .1 && rough > .5 && rough < .6) F0 *= .55; vec3 dif = alb*(1.-met);
  vec3 H = normalize(S+V); float nh = max(dot(N,H),0.), vh = max(dot(V,H),0.); float al = rough*rough, al2 = al*al; float D = al2/(PI*pow(nh*nh*(al2-1.)+1.,2.)); float k = al*.5; float G = .25/((nl*(1.-k)+k)*(ndv*(1.-k)+k)); vec3 F = F0+(1.-F0)*pow(1.-vh,5.); if(foliage) F = vec3(.018); if(fuzz > .5) F = vec3(.012)+.05*pow(1.-vh,5.);
  vec3 hairS = vec3(0.);
  // hair: a broad dull sheen; strands seen edge-on must not flash
  if(lock || strand) F = vec3(.012);
  vec3 hairD = vec3(0.), hairA = vec3(0.);
  if(strand){ // light on a bundle of thin glass-like threads: a pale streak off their surface, a warmer, broader one that has been through them, a glow when the sun is behind, and little of it deep inside
    float dk = vCol.a; vec3 Ns = normalize(vN), r1 = cross(dy, Ns), r2 = cross(Ns, dx); vec3 T = normalize(r1*ux.x + r2*uy.x + vec3(1e-9)); float jit = clamp(lum(alb)/max(lum(vCol.rgb),1e-4)-1., -.6, 1.); vec3 T1 = normalize(T+Ns*(.07+.09*jit)), T2 = normalize(T+Ns*(-.11+.12*jit));
    float tl = dot(T,S), tv = dot(T,V), sl = sqrt(max(1.-tl*tl,0.)), t1 = dot(T1,H), t2 = dot(T2,H), s1 = pow(max(1.-t1*t1,0.),70.), s2 = pow(max(1.-t2*t2,0.),14.), face = smoothstep(-.30,.45,ndl), wr = clamp((ndl+.40)/1.40,0.,1.), back = pow(max(dot(-V,S),0.),5.)*sl*pow(1.-abs(dot(Ns,V)),2.);
    hairS = (vec3(.062)*s1*(.55+.6*jit) + sqrt(max(vCol.rgb,0.))*alb*8./(1.+max(lum(vCol.rgb)-.05,0.)*22.)*s2)*face*dk*dk + sqrt(max(vCol.rgb,0.))*.22*back*dk*vec3(1.,.80,.60); hairD = alb*sl*wr*mix(.25,1.,dk); vec3 up = vec3(0,1,0); float tu = dot(T,up), sk = pow(max(1.-tu*tu,0.),3.); hairA = alb*mix(.18,1.05,dk) + (vec3(.040)+sqrt(max(vCol.rgb,0.))*.26)*sk*dk*(.35+1.1*max(jit+.35,0.)); }
  if(strand) vis = mix(vis, 1., .12*vCol.a);
  vec3 col = strand ? (hairD + hairS*2.2)/PI*vis*uSunE.rgb : (dif/PI*(1.-F) + min(D*G,lock?1.6:40.)*F)*nl*vis*uSunE.rgb;
  if(L==23 && !prop) sss = 1.; if(sss > .1){ float wr = clamp((ndl+.32)/1.32,0.,1.)-nl; col += alb*vec3(1.22,.66,.46)/PI*max(wr,0.)*vis*uSunE.rgb*.5*sss; }
  // light creeps round the edge of woven cloth, and its nap catches a little at grazing angles
  if(fuzz > .5){ float wr = clamp((ndl+.22)/1.22,0.,1.); col += dif/PI*(max(wr*wr-nl,0.)*.55+.10*pow(1.-ndv,3.)*nl)*vis*uSunE.rgb; }
  if(trans > 0.){ float bk = foliage ? .35+.65*pow(max(dot(-V,S),0.),3.) : 1.; float tl = max(-ndl,0.)*.8+.2*(foliage?1.:0.); vec3 tc = foliage ? alb*vec3(1.12,1.22,.50) : alb*alb*1.3+alb*.15; col += tc/PI*tl*trans*bk*vis*uSunE.rgb*1.4; }
  col += (strand ? hairA : dif)/PI*E;
  vec3 rf = reflect(-V,N); float occ = clamp(lum(E)/max(lum(shE(Nb))*.75,.05), 0., 1.); vec4 rr = rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04); float a4 = min(rr.x*rr.x, exp2(-9.28*ndv))*rr.x+rr.y; vec2 ab = vec2(-1.04,1.04)*a4+rr.zw;
  vec3 sp = env(rf, rough)*(F0*ab.x+ab.y)*(glass ? mix(1.,occ,.5) : occ)*(fuzz > .5 ? .35 : lock ? .22 : strand ? vCol.a*vCol.a*(.25+.55*lum(alb)/max(lum(vCol.rgb),1e-4)) : 1.);
  float wetm = max(pud, film); if(wetm > .02 && dist < 70.){ vec2 rip = (texture(uNoise,vP.xz*.9+uEye.w*.012).rg-.5)*.008; if(pool) rip = (texture(uNoise,vP.xz*.55+uEye.w*vec2(.021,.013)).rg+texture(uNoise,vP.zx*.83-uEye.w*vec2(.017,.024)).gr-1.)*.085*(1.-smoothstep(10.,50.,dist)*.6); if(W > .02 && dist < 16. && !pool){ vec3 q = rings(vP.xz, uEye.w); float near = 1.-ss(7.,16.,dist); rip += q.xy*.11*W*near; col += shE(vec3(0.,1.,0.))*.14*q.z*W*(1.-ss(3.,8.,dist)); } vec2 fw = normalize(V.xz+1e-4), sd = vec2(-fw.y,fw.x); vec3 rr2 = reflect(-V, normalize(vec3(rip,1.).xzy)); vec4 h2 = vec4(0.); float dk = mix(.08,1.,smoothstep(0.,.7,occ));
    for(int i=0;i<3;i++){ vec2 q = rip+(fw*(float(i)-1.)+sd*(i==1?-.35:.18))*.0032; vec4 h = ssr(vP, reflect(-V, normalize(vec3(q,1.).xzy)), .3+.3*float(i)); h2 += vec4(h.rgb/(1.+lum(h.rgb))*h.a*mix(dk,1.,ss(.92,1.,h.a)), h.a); } h2.rgb /= max(h2.a,1e-3); h2.rgb /= max(1.-lum(h2.rgb),.02); h2.a /= 3.; float fr = .02+.98*pow(1.-max(V.y,0.),5.); vec3 sky2 = env(rr2, .05)*dk; sp = mix(sp, mix(sky2, h2.rgb, h2.a*(1.-.85*smoothstep(16.,34.,dist)))*fr, wetm); }
  if(glass) sp *= 1.25; if(foliage) sp *= .45;
  col += sp + emit; if(fuzz > .5 && dist < 1.2) col = mix(col, alb*shE(vec3(0.,1.,0.))*.09, 1.-smoothstep(-.24,-.04,dot(normalize(vN),V))); /* the inside of one's own clothes is dark */
  ${alpha === 3 ? 'if(!prop) discard; float fr1 = .04+.96*pow(1.-ndv,5.); a = clamp(fr1+.10+lum(alb)*.5,0.,1.); col = (dif/PI*nl*vis*uSunE.rgb+dif/PI*E)*.6 + sp + min(D*G,40.)*F*nl*vis*uSunE.rgb; { float am3 = airmass(uEye.y, vP.y, dist); float T3 = exp(-am3); col = mix(haze(-V)*a, col, T3); } col = max(col,0.); o = vec4(col/(1.+lum(col)), a); return;' : ''}
  float am = airmass(uEye.y, vP.y, dist); float T = exp(-am); col = mix(haze(-V), col, T);
  col = max(col, 0.); o = vec4(col/(1.+lum(col)), ${alpha === 0 ? '(vDyn > .5 && dist < 1.3) ? 0. : 1.' : 'a'});
}`;

// ---- what moving things hide of the sky from the ground they stand on, seen from above; alpha keeps how high each one's underside is
export const SPOT_VS = COMMON + `layout(location=0) in vec3 aO; layout(location=1) in vec3 aA; layout(location=2) in vec3 aK; uniform vec4 uSpot; out vec2 vQ; flat out vec2 vH; flat out vec3 vK; flat out float vY;
void main(){ vec2 a = aA.xy; float l = max(length(a),1e-4), b = aA.z; vec2 x = a/l, y = vec2(-x.y,x.x); float r = aK.x > 0. ? aK.x*3. : b*5.; vec2 c = vec2(gl_VertexID&1, gl_VertexID>>1)*2.-1.; vQ = c*(vec2(l,b)+r); vH = vec2(l,b); vK = aK; vY = aO.y-uEye.y;
  vec2 q = (aO.xz+x*vQ.x+y*vQ.y-uSpot.xy)*uSpot.z; gl_Position = vec4(q*2.-1.,0.,1.); }`;
export const SPOT_FS = COMMON + `in vec2 vQ; flat in vec2 vH; flat in vec3 vK; flat in float vY; out vec4 o;
void main(){ float k; if(vK.x <= 0.){ float q = dot(vQ,vQ)/(vH.y*vH.y); k = pow(1.+q,-1.5); } // a ball on a plane, exactly
  else { vec2 d = abs(vQ)-vH; float s = length(max(d,0.))+min(max(d.x,d.y),0.); k = .5-.5*s/sqrt(s*s+(s > 0. ? vK.x*vK.x : vK.y*vK.y)); k *= smoothstep(vK.x*3.,vK.x*1.2,s); } // a wall of that height; and the slit of light under its belly
  if(k < .004) discard; o = vec4(vec3(1.-k*vK.z), vY); }`;

export const DEPTH_VS = COMMON + WIND + CAST + `
uniform int uC; out vec2 vUv; flat out uint vMat;
void main(){ pose(); vUv = aUv; vMat = aMat; gl_Position = uSh[uC]*vec4(sway(aP, aN, aMat>>24),1.); }`;
export const DEPTH_FS = COMMON + `void main(){}`;
export const DEPTHA_FS = COMMON + `in vec2 vUv; flat in uint vMat; uniform sampler2D uFol, uDecal; uniform sampler2DArray uPAlb; void main(){ uint f = vMat>>24; if((f&64u)!=0u){ if(texture(uPAlb,vec3(vUv,float(vMat&255u))).a<.45) discard; return; } if((f&1u)!=0u && texture(uFol,vUv).a<.45) discard; if((f&2u)!=0u && texture(uDecal,vUv).a<.45) discard; }`;

export const FULL_VS = COMMON + `out vec2 vUv; void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); vUv = p; gl_Position = vec4(p*2.-1., 1., 1.); }`;

export const SKY_FS = COMMON + ENV + `in vec2 vUv; uniform sampler2D uSky; layout(location=0) out vec4 o;
// the bow stands opposite the sun, 42 degrees round from its own shadow; a second, fainter and turned about, outside it
vec3 hue(float t){ vec3 q = (vec3(t)-vec3(.86,.55,.20))/vec3(.23,.21,.22); return exp(-q*q); }
vec3 bow(vec3 d){ float a = degrees(acos(clamp(-dot(d,uSun.xyz),-1.,1.))); return lum(uSunE.rgb)*uSH[6].w*(hue((a-40.4)/2.0)*vec3(.021,.018,.016)+hue((53.4-a)/3.2)*.0055+vec3(.0050)*(1.-ss(37.5,41.5,a))); }
void main(){ vec2 s = vUv*2.-1.; vec3 d = normalize(uX.xyz*s.x + uY.xyz*s.y - uZ.xyz); vec2 u = eqUv(d); vec2 gx = dFdx(u), gy = dFdy(u); gx.x -= round(gx.x); gy.x -= round(gy.x);
  vec3 c = pow(textureGrad(uSky, vec2(u.x, clamp(u.y*2., .001, .9985)), gx*vec2(1.,2.), gy*vec2(1.,2.)).rgb, vec3(2.6))*6.;
  float h = smoothstep(.16, -.005, d.y); c = mix(c, haze(d), h*h*.92);
  float m = dot(d, uSun.xyz); float disc = smoothstep(.99994, .999968, m); c += uSunE.rgb*(disc*900. + 1.6*pow(max(m,0.),6000.) + .34*pow(max(m,0.),900.) + .05*pow(max(m,0.),110.));
  c = mix(c, lum(c)*vec3(.90,1.,1.16), .55*ss(.02,.35,d.y)*(1.-.6*pow(max(dot(d,uSun.xyz),0.),3.)));   // rain cloud is slate, not violet
  c += uSH[7].w*vec3(.62,.72,1.)*lum(shE(vec3(0.,1.,0.)))*(.35+1.6*pow(max(dot(normalize(d.xz),normalize(vec2(.75,-.66))),0.),6.)*ss(.75,.05,d.y))*(.4+1.4*lum(c/(1.+c)));
  c += bow(d)*(.30+.7*ss(.45,.10,d.y)); c = min(c, vec3(1500.)); o = vec4(c/(1.+lum(c)), 1.); }`;

const DEPTHU = `uniform highp sampler2D uDepth; const float FAR = 3200.;
float lin(float z){ float n = uZ.w; return n*FAR/(FAR - z*(FAR-n)); }
vec3 ray(vec2 uv){ vec2 s = uv*2.-1.; return uX.xyz*s.x + uY.xyz*s.y - uZ.xyz; }`;

export const AO_FS = COMMON + DEPTHU + `in vec2 vUv; layout(location=0) out vec4 o;
void main(){ float z = texture(uDepth, vUv).r; float d = lin(z); if(z >= 1. || d > 60.){ o = vec4(1., d, 0., 1.); return; }
  vec3 P = ray(vUv)*d; vec2 px = vec2(uX.w,uY.w)*2.; 
  vec3 r = ray(vUv+vec2(px.x,0.))*lin(texture(uDepth,vUv+vec2(px.x,0.)).r)-P, l = P-ray(vUv-vec2(px.x,0.))*lin(texture(uDepth,vUv-vec2(px.x,0.)).r);
  vec3 t = ray(vUv+vec2(0.,px.y))*lin(texture(uDepth,vUv+vec2(0.,px.y)).r)-P, b = P-ray(vUv-vec2(0.,px.y))*lin(texture(uDepth,vUv-vec2(0.,px.y)).r);
  vec3 n = normalize(cross(dot(r,r)<dot(l,l)?r:l, dot(t,t)<dot(b,b)?t:b));
  float ph = ign(gl_FragCoord.xy, 0.)*6.283; float occ = 0.; float R = clamp(d*.12, .18, .6); float sc = R/(d*length(uX.xyz)*2.);
  for(int i=0;i<10;i++){ float f = (float(i)+.5)/10.; float a = ph+float(i)*2.399; vec2 u = vUv + vec2(cos(a), sin(a)*uY.w/uX.w)*sc*sqrt(f)*vec2(1.);
    vec3 v = ray(u)*lin(texture(uDepth,u).r)-P; float dd = dot(v,v); float c = dot(v,n)/sqrt(dd+1e-6); occ += clamp(c-.12,0.,1.)*max(0.,1.-dd/(R*R)); }
  o = vec4(clamp(1.-occ/10.*2.6, 0., 1.), d, 0., 1.); }`;
export const AOBLUR_FS = COMMON + `in vec2 vUv; uniform sampler2D uA; uniform vec2 uD; layout(location=0) out vec4 o;
void main(){ vec2 c = texture(uA,vUv).rg; float s = c.x, w = 1.; for(int i=1;i<=3;i++) for(int k=-1;k<=1;k+=2){ vec2 q = texture(uA, vUv+uD*float(i*k)).rg; float g = exp(-abs(q.y-c.y)/(c.y*.02+.02))*(1.-float(i)*.2); s += q.x*g; w += g; } o = vec4(s/w, c.y, 0., 1.); }`;

export const VOL_FS = COMMON + DEPTHU + SHADOW + `in vec2 vUv; layout(location=0) out vec4 o;
void main(){ float d = lin(texture(uDepth, vUv).r); vec3 r = ray(vUv); float rl = length(r); vec3 dir = r/rl; float D = min(d*rl, 1400.); float near = min(D, 130.); float m = dot(dir,uSun.xyz);
  float g = .72, ph = (1.-g*g)/(4.*PI*pow(1.+g*g-2.*g*m,1.5))*.8 + .05; float j = ign(gl_FragCoord.xy, 0.); float s = 0.; const int N = 18; float prev = 0.;
  for(int i=0;i<N;i++){ float f = (float(i)+j)/float(N); float t = near*f*f; float next = near*(float(i)+1.)/float(N)*(float(i)+1.)/float(N); vec3 p = uEye.xyz+dir*t; 
    int c = t < uSplit.x*.9 ? 0 : t < uSplit.y*.9 ? 1 : 2; vec3 q = (uSh[c]*vec4(p,1.)).xyz*.5+.5; float v = texture(uShadow, vec4(q.xy,float(c),q.z)); s += v*(next-prev)*exp(-max(p.y,0.)/55.)*exp(-uSunE.w*t); prev = next; }
  if(D > 130.){ float y = uEye.y+dir.y*(130.+min(D,500.))*.5; s += exp(-max(y,0.)/55.)*(exp(-uSunE.w*130.)-exp(-uSunE.w*D))/uSunE.w*.8; }
  o = vec4(uSunE.rgb*ph*s*uSunE.w*.42, d); }`;

export const COMBINE_FS = COMMON + DEPTHU + `in vec2 vUv; uniform sampler2D uC, uAo, uVol; layout(location=0) out vec4 o;
void main(){ vec4 s = texture(uC, vUv); vec3 c = s.rgb/max(1.-lum(s.rgb), 1e-4); float d = lin(texture(uDepth, vUv).r);
  vec2 h = vec2(uX.w,uY.w)*2.; float ao = 0., w = 0.; vec3 vol = vec3(0.);
  for(int i=0;i<4;i++){ vec2 u = vUv+(vec2(i&1,i>>1)-.5)*h; vec2 q = texture(uAo,u).rg; float g = exp(-abs(q.y-d)/(d*.03+.03))+1e-3; ao += q.x*g; vol += texture(uVol,u).rgb*g; w += g; } ao /= w; vol /= w;
  float l = lum(c); c *= mix(1., ao, mix(.9,.35,smoothstep(.25,1.2,l))); vec2 e = h*.5; float n = min(texture(uDepth,vUv).r, min(min(texture(uDepth,vUv+vec2(e.x,0.)).r, texture(uDepth,vUv-vec2(e.x,0.)).r), min(texture(uDepth,vUv+vec2(0.,e.y)).r, texture(uDepth,vUv-vec2(0.,e.y)).r)));   // the rim of a hand is part hand: ask the neighbours too
  o = vec4(min(c+vol, vec3(800.)), lin(n) < 1.4 ? s.a : 1.); }`;

export const MB_FS = COMMON + DEPTHU + `in vec2 vUv; uniform sampler2D uC; uniform float uAmt; layout(location=0) out vec4 o;
// Rain as it is seen by somebody running through it: every drop comes along the difference between its fall and the runner's own speed, so the streaks lean in from ahead.
// Four sleeves of it round that line, near to far, each hidden by whatever stands closer than itself.
float rain(vec3 dir, float dist){ float k = uSH[0].w; if(k < .01) return 0.; vec3 v = vec3(-1.1,-8.6,1.4)-vec3(uSH[1].w,uSH[2].w,uSH[3].w); float sp = length(v); vec3 a = v/sp, e1 = normalize(cross(a, vec3(0.,.12,1.))), e2 = cross(a,e1);
  float al = dot(dir,a); vec3 p = dir-a*al; float pl = max(length(p),1e-4), ph = atan(dot(p,e2), dot(p,e1))/(2.*PI)+.5, o = 0., px = uY.w*2.*length(uY.xyz);
  for(int i=0;i<4;i++){ float I = float(i), R = 1.3*exp2(I*1.05), t = R/pl; if(t > dist || t > R*7.) continue; float open = mix(uSH[4].w, 1., ss(3.,9.,t)), n = floor(2.*PI*R/(.115+.035*I)), x = ph*n+I*.37, c = floor(x);
    vec3 h = fract(sin(vec3(c*12.9898+I*7.1, c*78.233+I*3.7, c*37.719+I*9.2))*43758.5453); float P = 1.5+1.3*h.x, y = (al*t-uEye.w*sp*(.92+.16*h.y))/P+h.z*31., g = fract(y), hr = fract(sin(floor(y)*41.3+c*3.17+h.x*91.)*9871.7); if(hr > .86*k+.05) continue;
    vec3 fr = fract(h*7.31+hr); float w = .0011+.0011*h.y, wp = max(w, px*t*.55), u = abs(fract(x)-.5-(h.x-.5)*.6)*(2.*PI*R/n), len = (.10+.24*fr.x*fr.x+.06*h.y)/P; o += open*(w/wp)*(1.-ss(.35*wp,wp,u))*ss(0.,.25*len,g)*ss(len,.6*len,g)*(1.-.12*I)*(.30+.85*fr.y*fr.y); }
  return min(o,1.5); }
vec3 smear(){ float d = lin(texture(uDepth,vUv).r); vec4 c4 = texture(uC,vUv); vec3 c = c4.rgb; if(c4.a < .02 || uAmt <= 0.){ return c; } vec4 q = uPrevVP*vec4(uEye.xyz+ray(vUv)*d,1.); vec2 v = (vUv-(q.xy/q.w*.5+.5))*uAmt; float l = length(v/vec2(uX.w,uY.w)); v *= min(1., 34./max(l,.001)); if(l < .7){ return c; }
  float j = ign(gl_FragCoord.xy,uMisc.y)-.5; float w = 1.; for(int i=0;i<16;i++){ float t = (float(i)+j+.5)/16.-.5; vec4 k = texture(uC,vUv+v*t); float h = k.a*k.a; c += min(k.rgb, 60.)*h; w += h; } return mix(c4.rgb, c/w, smoothstep(.02,1.,c4.a)); }
// the rain goes on last: a drop is a streak already, and must not be smeared along with what is behind it
void main(){ vec3 c = smear(); if(uSH[0].w > .01){ vec3 r = ray(vUv); float rl = length(r); vec3 dir = r/rl; float k = rain(dir, lin(texture(uDepth,vUv).r)*rl), m = max(dot(dir,uSun.xyz),0.); vec3 light = shE(normalize(dir+vec3(0.,.8,0.)))*.46 + uSunE.rgb*(.05*pow(m,5.)+.010); c = mix(c, light, min(k*.44,.75)); } o = vec4(c,1.); }`;

export const DOWN_FS = COMMON + `in vec2 vUv; uniform sampler2D uC; uniform vec4 uP; layout(location=0) out vec4 o;
vec3 s(vec2 d){ vec3 c = texture(uC, vUv+d*uP.xy).rgb; if(uP.z > 0.){ c = min(c, vec3(90.)); c *= 1./(1.+lum(c)*.06); } return c; }
void main(){ vec3 c = s(vec2(0))*.125 + (s(vec2(-1,-1))+s(vec2(1,-1))+s(vec2(-1,1))+s(vec2(1,1)))*.125 + (s(vec2(-2,0))+s(vec2(2,0))+s(vec2(0,-2))+s(vec2(0,2)))*.0625 + (s(vec2(-2,-2))+s(vec2(2,-2))+s(vec2(-2,2))+s(vec2(2,2)))*.03125; o = vec4(c, 1.); }`;
export const UP_FS = COMMON + `in vec2 vUv; uniform sampler2D uC; uniform vec4 uP; layout(location=0) out vec4 o;
void main(){ vec3 c = vec3(0); for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) c += texture(uC, vUv+vec2(i,j)*uP.xy).rgb*float((2-abs(i))*(2-abs(j))); o = vec4(c/16.*uP.z, 1.); }`;
export const EXPO_FS = COMMON + `in vec2 vUv; uniform sampler2D uC, uPrev; uniform float uK; layout(location=0) out vec4 o;
void main(){ float s = 0., w = 0.; for(int i=0;i<8;i++) for(int j=0;j<6;j++){ vec2 u = (vec2(i,j)+.5)/vec2(8.,6.); float g = (1.-.5*length(u-.5))*(1.3-.6*u.y); s += log2(clamp(lum(texture(uC,u).rgb),.004,.9))*g; /* the sky may blaze: the eye looks at the street */ w += g; } float L = exp2(s/w); float t = clamp(.30/L, .5, 3.); t = mix(1., t, t < 1. ? .92 : .74); float p = texture(uPrev, vec2(.5)).r; o = vec4(uK >= 1. || p <= 0. ? t : mix(p, t, uK), 0., 0., 1.); }`;

export const FINAL_FS = COMMON + `in vec2 vUv; uniform sampler2D uC, uBloom, uExp; uniform vec4 uFx; layout(location=0) out vec4 o;
// filmic curve (RRT+ODT fit by Stephen Hill), then a print-like S: deep shade, white whites
vec3 film(vec3 v){ const mat3 A = mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), B = mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  v = A*v; v = (v*(v+.0245786)-.000090537)/(v*(.983729*v+.4329510)+.238081); v = clamp(B*v, 0., 1.); return v; }
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)))*43758.5453); }
void main(){ vec2 r = vUv-.5; vec3 c = texture(uC, vUv).rgb; 
  // light unsharp keeps texture detail through the resolve
  vec2 px = vec2(uX.w,uY.w); vec3 b4 = (min(texture(uC,vUv+vec2(px.x,0.)).rgb,8.)+min(texture(uC,vUv-vec2(px.x,0.)).rgb,8.)+min(texture(uC,vUv+vec2(0.,px.y)).rgb,8.)+min(texture(uC,vUv-vec2(0.,px.y)).rgb,8.))*.25; if(lum(c)<6.) c = max(c+(c-b4)*uFx.w, c*.6);
  c = mix(c, texture(uBloom, vUv).rgb, .055); c *= texture(uExp, vec2(.5)).r*uSun.w*uFx.z;
  // the eye adapts by region: open the shade a little, hold the sky, from a wide blur so edges stay clean
  { float L = lum(texture(uBloom, vUv).rgb)*texture(uExp, vec2(.5)).r*uSun.w*uFx.z; c *= clamp(pow(.30/max(L,.01), .30), .80, 1.75); }
  float vg = 1.-dot(r,r)*.62; c *= vg*vg; c = film(c);
  c = pow(c, vec3(1./2.2)); float y = lum(c); 
  c = mix(vec3(y), c, 1.16); c += (vec3(-.012,-.004,.030)*(1.-smoothstep(.0,.42,y)) + vec3(.022,.006,-.030)*smoothstep(.45,.95,y)); // cool shade, warm light
  c = clamp(c, 0., 1.); c = mix(c, c*c*(3.-2.*c), .20); c += (h(gl_FragCoord.xy+uFx.x*61.)-.5)*(1./255.+uFx.y*(1.-lum(c)*.6)); o = vec4(c, 1.); }`;
