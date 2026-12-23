/*
 * GLSL ES -> WGSL, for whole shader stages.
 *
 * The game's materials are GLSL: ShaderMaterials, and three.js's own Lambert shader with hooks
 * patched in. WebGPU only takes WGSL. Rather than keep a second copy of every shader, this
 * translates the finished GLSL (what WebGL would have compiled) statement by statement, so both
 * renderers draw from one source.
 *
 *   const ast = parse(preprocess(glsl, defines));
 *   const io  = reach(ast);                      // the uniforms, varyings... that main() can touch
 *   const wgsl = emit(ast, io, { stage, uniforms, textures });
 *
 * Names are prefixed (g_ globals, v_ locals, f_ functions, S_ structs, m_ members), so nothing can
 * collide with WGSL's words or three.js's. What WGSL lacks is spelled out: writes to several
 * components at once, out/inout parameters, and ?: whose branches call functions (these become a
 * real if, so the branch not taken costs nothing).
 *
 * Not covered, because nothing here uses them: switch, uniform blocks, integer textures.
 */

// --- preprocessor -------------------------------------------------------------------------------

const TOKEN = /0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?(?:[uU]|[fF]|lf)?|[A-Za-z_]\w*|<<=|>>=|\+\+|--|<=|>=|==|!=|&&|\|\||\^\^|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|[-+*/%<>=!&|^~?:;,.(){}[\]]/g;
const tokenize = (s) => s.match(TOKEN) || [];
const isName = (t) => /^[A-Za-z_]/.test(t);

/** Comments, #if and #define gone: returns the tokens that are left. */
export function preprocess(source, defines = {}) {
  const macros = new Map();
  const define = (text) => {
    const m = /^([A-Za-z_]\w*)(\(([^)]*)\))?\s*([\s\S]*)$/.exec(text.trim());
    macros.set(m[1], { args: m[2] === undefined ? null : m[3].split(',').map((a) => a.trim()).filter(Boolean), body: tokenize(m[4]) });
  };
  for (const [k, v] of Object.entries(defines)) if (v !== false && v !== undefined) define(`${k} ${v}`);

  const expand = (tokens, hide = new Set()) => {
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i], m = macros.get(t);
      if (!m || hide.has(t)) { out.push(t); continue; }
      const inner = new Set(hide).add(t);
      if (!m.args) { out.push(...expand(m.body, inner)); continue; }
      if (tokens[i + 1] !== '(') { out.push(t); continue; }
      const args = [[]];
      let depth = 0, j = i + 1;
      for (; j < tokens.length; j++) {
        const c = tokens[j];
        if (c === '(' || c === '[') { if (depth++ === 0) continue; }
        if (c === ')' || c === ']') { if (--depth === 0) break; }
        if (c === ',' && depth === 1) args.push([]); else args.at(-1).push(c);
      }
      const full = args.map((a) => expand(a, hide));
      out.push(...expand(m.body.flatMap((b) => { const k = m.args.indexOf(b); return k < 0 ? [b] : full[k] || []; }), inner));
      i = j;
    }
    return out;
  };

  const test = (text) => {
    const raw = tokenize(text), t = [];
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] !== 'defined') { t.push(raw[i]); continue; }
      const paren = raw[i + 1] === '(';
      t.push(macros.has(raw[i + (paren ? 2 : 1)]) ? '1' : '0');
      i += paren ? 3 : 1;
    }
    const e = expand(t).map((k) => (isName(k) ? '0' : k)).join(' ');
    return !!new Function(`return (${e || 0});`)();   // only numbers and operators are left in it
  };

  const lines = source.replace(/\\\r?\n/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '').split('\n');
  const out = [], stack = [];
  const live = () => stack.every((s) => s.on);
  let pending = [];
  const flush = () => { if (pending.length) out.push(...expand(pending)); pending = []; };
  for (const line of lines) {
    const d = /^\s*#\s*(\w+)\s*(.*)$/.exec(line);
    if (!d) { if (live()) pending.push(...tokenize(line)); continue; }
    flush();
    const [, op, rest] = d;
    if (op === 'ifdef' || op === 'ifndef' || op === 'if') {
      const on = live() && (op === 'if' ? test(rest) : macros.has(rest.trim()) === (op === 'ifdef'));
      stack.push({ on, done: on });
    } else if (op === 'elif') {
      const s = stack.pop(), on = !s.done && live() && test(rest);
      stack.push({ on, done: s.done || on });
    } else if (op === 'else') {
      const s = stack.pop();
      stack.push({ on: !s.done && live(), done: true });
    } else if (op === 'endif') stack.pop();
    else if (live()) {
      if (op === 'define') define(rest);
      else if (op === 'undef') macros.delete(rest.trim());
      else if (op === 'include') throw new Error(`glsl2wgsl: unresolved #include ${rest}`);
      else if (op === 'error') throw new Error(`glsl2wgsl: #error ${rest}`);
    }
  }
  flush();
  return flatten(out);
}

/** WGSL has no arrays of textures or varyings. three only indexes them with constants, so each element becomes a name of its own. */
function flatten(tokens) {
  const flat = new Set(), out = [];
  for (let i = 0; i < tokens.length; i++) {
    const [q, type, name, open, n] = tokens.slice(i, i + 5);
    if ((q === 'varying' || (q === 'uniform' && (type.startsWith('sampler') || type === 'mat4'))) && open === '[' && /^\d+$/.test(n)) {
      flat.add(name);
      for (let k = 0; k < +n; k++) out.push(q, type, `${name}_${k}`, ';');
      i += 6;
    } else if (flat.has(tokens[i]) && tokens[i + 1] === '[' && /^\d+$/.test(tokens[i + 2])) { out.push(`${tokens[i]}_${tokens[i + 2]}`); i += 3; }
    else out.push(tokens[i]);
  }
  return out;
}

// --- parser -------------------------------------------------------------------------------------

const QUALIFIERS = new Set(['const', 'uniform', 'varying', 'attribute', 'in', 'out', 'inout', 'flat', 'smooth', 'centroid', 'highp', 'mediump', 'lowp', 'invariant']);
const BASIC = new Set(['void', 'float', 'int', 'uint', 'bool', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4', 'uvec2', 'uvec3', 'uvec4', 'bvec2', 'bvec3', 'bvec4', 'mat2', 'mat3', 'mat4',
  'sampler2D', 'sampler3D', 'samplerCube', 'sampler2DArray', 'sampler2DShadow']);
const isSampler = (t) => t.startsWith('sampler');
const LEVELS = [['||'], ['^^'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);

export function parse(tokens) {
  let p = 0;
  const structs = new Map(), globals = new Map(), functions = new Map(), consts = new Map();
  const peek = (o = 0) => tokens[p + o];
  const fail = (why) => { throw new Error(`glsl2wgsl: ${why} near "${tokens.slice(Math.max(0, p - 8), p + 8).join(' ')}"`); };
  const eat = (t) => { if (tokens[p] !== t) fail(`expected ${t}`); p++; };
  const maybe = (t) => tokens[p] === t && (p++, true);
  const isType = (t) => BASIC.has(t) || structs.has(t);

  const constInt = (e) => {
    if (e.k === 'num') return parseInt(e.v, 10);
    if (e.k === 'id' && consts.has(e.name)) return constInt(consts.get(e.name));
    if (e.k === 'bin') { const a = constInt(e.a), b = constInt(e.b); return { '+': a + b, '-': a - b, '*': a * b, '/': Math.trunc(a / b) }[e.op]; }
    return fail('array size is not a constant');
  };
  const arraySuffix = (type) => {
    while (maybe('[')) { type += maybe(']') ? '[]' : `[${(() => { const n = constInt(expr()); eat(']'); return n; })()}]`; }
    return type;
  };

  function primary() {
    const t = tokens[p++];
    if (t === '(') { const e = expr(); eat(')'); return e; }
    if (t === 'true' || t === 'false') return { k: 'bool', v: t };
    if (/^[\d.]/.test(t)) return { k: 'num', v: t };
    if (!isName(t)) { p--; fail('unexpected token'); }
    if (isType(t)) {
      const type = arraySuffix(t);
      return { k: 'ctor', type, args: args() };
    }
    if (peek() === '(') return { k: 'call', name: t, args: args() };
    return { k: 'id', name: t };
  }
  function args() {
    eat('(');
    const a = [];
    if (peek() === 'void') p++;
    if (!maybe(')')) { do a.push(assignment()); while (maybe(',')); eat(')'); }
    return a;
  }
  function postfix() {
    let e = primary();
    for (;;) {
      if (maybe('.')) {
        const m = tokens[p++];
        if (peek() === '(') { eat('('); eat(')'); e = { k: 'length', a: e }; } else e = { k: 'mem', a: e, m };
      } else if (maybe('[')) { const i = expr(); eat(']'); e = { k: 'idx', a: e, i }; }
      else if (peek() === '++' || peek() === '--') e = { k: 'inc', op: tokens[p++], a: e };
      else return e;
    }
  }
  function unary() {
    const t = peek();
    if (t === '-' || t === '!' || t === '~') { p++; return { k: 'un', op: t, a: unary() }; }
    if (t === '+') { p++; return unary(); }
    if (t === '++' || t === '--') { p++; return { k: 'inc', op: t, a: unary(), first: true }; }
    return postfix();
  }
  function binary(l) {
    if (l === LEVELS.length) return unary();
    let a = binary(l + 1);
    while (LEVELS[l].includes(peek())) { const op = tokens[p++]; a = { k: 'bin', op, a, b: binary(l + 1) }; }
    return a;
  }
  function assignment() {
    const c = binary(0);
    if (maybe('?')) { const a = assignment(); eat(':'); return { k: 'cond', c, a, b: assignment() }; }
    if (ASSIGN.has(peek())) { const op = tokens[p++]; return { k: 'set', op, a: c, b: assignment() }; }
    return c;
  }
  function expr() {
    const e = assignment();
    if (peek() !== ',') return e;
    const list = [e];
    while (maybe(',')) list.push(assignment());
    return { k: 'comma', list };
  }

  function qualifiers() {
    const q = new Set();
    for (;;) {
      if (peek() === 'layout') { p++; eat('('); while (peek() !== ')') { if (tokens[p++] === 'location') q.location = +peek(1); } p++; continue; }
      if (!QUALIFIERS.has(peek())) return q;
      q.add(tokens[p++]);
    }
  }
  function declarators(base, isConst) {
    const list = [];
    do {
      const name = tokens[p++], type = arraySuffix(base);
      const init = maybe('=') ? assignment() : null;
      if (isConst && init && base === 'int') consts.set(name, init);
      list.push({ name, type: type.endsWith('[]') ? type.replace('[]', `[${init.args.length}]`) : type, init, isConst });
    } while (maybe(','));
    eat(';');
    return list;
  }
  const startsDeclaration = () => QUALIFIERS.has(peek()) || (isType(peek()) && (isName(peek(1) || '') || (peek(1) === '[' && peek(2) !== undefined && isName(peek(4) || ''))));

  function statement() {
    const t = peek();
    if (t === '{') return block();
    if (maybe(';')) return { k: 'block', b: [] };
    if (maybe('if')) {
      eat('('); const c = expr(); eat(')');
      const a = statement();
      return { k: 'if', c, a, b: maybe('else') ? statement() : null };
    }
    if (maybe('for')) {
      eat('(');
      const init = maybe(';') ? null : statement();
      const c = peek() === ';' ? null : expr(); eat(';');
      const u = peek() === ')' ? null : expr(); eat(')');
      return { k: 'for', init, c, u, body: statement() };
    }
    if (maybe('while')) { eat('('); const c = expr(); eat(')'); return { k: 'for', init: null, c, u: null, body: statement() }; }
    if (maybe('do')) { const body = statement(); eat('while'); eat('('); const c = expr(); eat(')'); eat(';'); return { k: 'do', c, body }; }
    if (maybe('return')) { const e = peek() === ';' ? null : expr(); eat(';'); return { k: 'return', e }; }
    if (t === 'break' || t === 'continue' || t === 'discard') { p++; eat(';'); return { k: t }; }
    if (t === 'switch') fail('switch is not supported');
    if (startsDeclaration()) { const q = qualifiers(); const base = arraySuffix(tokens[p++]); return { k: 'decl', list: declarators(base, q.has('const')) }; }
    const e = expr(); eat(';');
    return { k: 'expr', e };
  }
  function block() {
    eat('{');
    const b = [];
    while (!maybe('}')) b.push(statement());
    return { k: 'block', b };
  }

  while (p < tokens.length) {
    if (maybe(';')) continue;
    if (maybe('precision')) { while (tokens[p++] !== ';'); continue; }
    const q = qualifiers();
    if (maybe('struct')) {
      const name = tokens[p++], members = [];
      eat('{');
      while (!maybe('}')) { qualifiers(); const base = tokens[p++]; for (const d of declarators(base, false)) members.push(d); }
      structs.set(name, members);
      if (!maybe(';')) fail('struct instances are not supported');
      continue;
    }
    const base = arraySuffix(tokens[p++]);
    if (peek(1) === '(') {
      const name = tokens[p++], params = [];
      eat('(');
      if (peek() === 'void' && peek(1) === ')') p++;
      if (!maybe(')')) {
        do {
          const pq = qualifiers(), pt = arraySuffix(tokens[p++]);
          const pn = peek() === ',' || peek() === ')' ? `unused${params.length}` : tokens[p++];
          params.push({ name: pn, type: arraySuffix(pt), out: pq.has('out') || pq.has('inout') });
        } while (maybe(','));
        eat(')');
      }
      if (maybe(';')) continue;   // a prototype
      const f = { name, ret: base, params, body: block() };
      if (!functions.has(name)) functions.set(name, []);
      functions.get(name).push(f);
      continue;
    }
    const kind = q.has('uniform') ? 'uniform' : q.has('out') && q.location !== undefined ? 'output' : q.has('varying') || ((q.has('in') || q.has('out'))) ? 'varying' : q.has('attribute') ? 'attribute' : q.has('const') ? 'const' : 'var';
    for (const d of declarators(base, kind === 'const')) globals.set(d.name, { ...d, kind, location: q.location });
  }
  return { structs, globals, functions };
}

// --- what main() can reach ------------------------------------------------------------------------

export function reach(ast) {
  const functions = new Set(), globals = new Map(), special = new Set();
  const structs = new Set();
  const seeType = (t) => { const b = t.replace(/\[.*/, ''); if (ast.structs.has(b) && !structs.has(b)) { structs.add(b); ast.structs.get(b).forEach((m) => seeType(m.type)); } };
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.k === 'id') {
      if (n.name.startsWith('gl_')) special.add(n.name);
      const g = ast.globals.get(n.name);
      if (g && !globals.has(n.name)) { globals.set(n.name, g); seeType(g.type); walk(g.init); }
    } else if (n.k === 'call') (ast.functions.get(n.name) || []).forEach(visit);
    else if (n.k === 'ctor') seeType(n.type);
    else if (n.k === 'decl') n.list.forEach((d) => seeType(d.type));
    for (const key of ['a', 'b', 'c', 'i', 'e', 'u', 'init', 'body', 'args', 'list']) if (n[key] && typeof n[key] === 'object') walk(n[key]);
  };
  const visit = (f) => {
    if (functions.has(f)) return;
    functions.add(f);
    seeType(f.ret); f.params.forEach((q) => seeType(q.type));
    walk(f.body);
  };
  const main = ast.functions.get('main');
  if (!main) throw new Error('glsl2wgsl: no main()');
  main.forEach(visit);
  const of = (kind) => [...globals.values()].filter((g) => g.kind === kind);
  return { functions, globals, structs, special, uniforms: of('uniform'), varyings: of('varying'), attributes: of('attribute'), outputs: of('output').sort((a, b) => a.location - b.location) };
}

// --- emitter ------------------------------------------------------------------------------------

const SCALAR = { float: 'f32', int: 'i32', uint: 'u32', bool: 'bool' };
const vecInfo = (t) => { const m = /^([iub]?)vec([234])$/.exec(t); return m && { n: +m[2], el: { '': 'float', i: 'int', u: 'uint', b: 'bool' }[m[1]] }; };
const size = (t) => (t in SCALAR ? 1 : vecInfo(t)?.n || 0);
const elem = (t) => (t in SCALAR ? t : vecInfo(t)?.el);
const vecOf = (el, n) => (n === 1 ? el : `${{ float: '', int: 'i', uint: 'u', bool: 'b' }[el]}vec${n}`);
const isMat = (t) => /^mat[234]$/.test(t);

export function wgslType(t) {
  const a = /^(.*)\[(\d+)\]$/.exec(t);
  if (a) return `array<${wgslType(a[1])}, ${a[2]}>`;
  if (t in SCALAR) return SCALAR[t];
  const v = vecInfo(t);
  if (v) return `vec${v.n}<${SCALAR[v.el]}>`;
  if (isMat(t)) return `mat${t[3]}x${t[3]}<f32>`;
  if (isSampler(t)) return t === 'sampler2DShadow' ? 'texture_depth_2d' : 'texture_2d<f32>';
  return `S_${t}`;
}

const HELPERS = {
  mod: (T) => `fn h_mod_T(x: T, y: T) -> T { return x - y * floor(x / y); }`.replaceAll('_T', `_${T.id}`).replace(/\bT\b/g, T.w),
  // unlike WGSL's own, this may fall from the first edge to the second, as the GLSL often does
  smoothstep: (T) => `fn h_smoothstep_T(a: T, b: T, x: T) -> T { let t = clamp((x - a) / (b - a), T(0.0), T(1.0)); return t * t * (3.0 - 2.0 * t); }`.replaceAll('_T', `_${T.id}`).replace(/\bT\b/g, T.w),
  // a texture the device cannot filter, or one asked not to: read texel by texel
  nearest: () => `fn h_nearest(t: texture_2d<f32>, uv: vec2<f32>, wrap: bool) -> vec4<f32> {
  let s = vec2<f32>(textureDimensions(t)); let p = select(uv, fract(uv), wrap) * s;
  return textureLoad(t, vec2<i32>(clamp(floor(p), vec2<f32>(0.0), s - 1.0)), 0);
}`,
  nearestDepth: () => `fn h_nearestDepth(t: texture_depth_2d, uv: vec2<f32>, wrap: bool) -> f32 {
  let s = vec2<f32>(textureDimensions(t)); let p = select(uv, fract(uv), wrap) * s;
  return textureLoad(t, vec2<i32>(clamp(floor(p), vec2<f32>(0.0), s - 1.0)), 0);
}`,
  bilinear: () => `fn h_bilinear(t: texture_2d<f32>, uv: vec2<f32>, wrap: bool) -> vec4<f32> {
  let s = vec2<f32>(textureDimensions(t)); let p = select(uv, fract(uv), wrap) * s - 0.5; let i = floor(p); let f = p - i;
  let a = select(clamp(i, vec2<f32>(0.0), s - 1.0), fract((i + 0.5) / s) * s, wrap); let b = select(clamp(i + 1.0, vec2<f32>(0.0), s - 1.0), fract((i + 1.5) / s) * s, wrap);
  let x = vec2<i32>(a); let y = vec2<i32>(b);
  return mix(mix(textureLoad(t, x, 0), textureLoad(t, vec2<i32>(y.x, x.y), 0), f.x), mix(textureLoad(t, vec2<i32>(x.x, y.y), 0), textureLoad(t, y, 0), f.x), f.y);
}`,
  inverse2: () => 'fn h_inverse2(m: mat2x2<f32>) -> mat2x2<f32> { return mat2x2<f32>(m[1][1], -m[0][1], -m[1][0], m[0][0]) * (1.0 / determinant(m)); }',
  inverse3: () => `fn h_inverse3(m: mat3x3<f32>) -> mat3x3<f32> {
  let a = cross(m[1], m[2]); let b = cross(m[2], m[0]); let c = cross(m[0], m[1]);
  return transpose(mat3x3<f32>(a, b, c)) * (1.0 / dot(m[2], c));
}`,
};
const SAME = new Set(['abs', 'sign', 'floor', 'ceil', 'fract', 'round', 'trunc', 'sqrt', 'exp', 'log', 'exp2', 'log2', 'sin', 'cos', 'tan', 'asin', 'acos', 'sinh', 'cosh', 'tanh', 'radians', 'degrees', 'normalize']);
const WIDE = new Set(['min', 'max', 'clamp', 'pow', 'step']);
const COMPARE = { lessThan: '<', lessThanEqual: '<=', greaterThan: '>', greaterThanEqual: '>=', equal: '==', notEqual: '!=' };
const RENAMED = { inversesqrt: 'inverseSqrt', dFdx: 'dpdx', roundEven: 'round' };

/**
 * uniforms: { name: WGSL expression, or { array: expression, el: suffix per element } }
 * textures: { name: { t: texture, s: sampler or null (then linear and repeat say how to read it), depth: bool } }
 * flipY: this stage draws straight to the canvas, whose rows run the other way from GL's
 */
export function emit(ast, io, { stage, uniforms = {}, textures = {}, flipY = false }) {
  const helpers = new Map();
  const helper = (kind, t) => {
    const T = t && { id: size(t) === 1 ? 'f' : `v${size(t)}`, w: wgslType(t) }, name = `h_${kind}${T ? `_${T.id}` : ''}`;
    if (!helpers.has(name)) helpers.set(name, HELPERS[kind](T));
    return name;
  };
  let scopes = [], sink = { pre: [], post: [] }, tmp = 0, fn = null;
  const err = (why) => { throw new Error(`glsl2wgsl: ${why} in ${fn?.name || 'globals'}()`); };
  const lookup = (n) => { for (let i = scopes.length - 1; i >= 0; i--) { const v = scopes[i].get(n); if (v) return v; } return null; };
  const temp = () => `t_${tmp++}`;
  /** Work out an expression, collecting the statements that must run before and after it. */
  const apart = (f) => { const keep = sink; sink = { pre: [], post: [] }; const r = f(), s = sink; sink = keep; return [r, s]; };

  const conv = (e, el) => {
    if (elem(e.t) === el) return e.s;
    if (e.lit && el === 'float') return /[.eE]/.test(e.s) ? e.s : `${e.s}.0`;
    return `${SCALAR[el]}(${e.s})`;
  };
  const wide = (e, t) => (size(e.t) === 1 && size(t) > 1 ? `${wgslType(t)}(${e.s})` : e.s);

  function ctor(type, a) {
    const W = wgslType(type);
    if (type.endsWith(']') || !(type in SCALAR || vecInfo(type) || isMat(type))) return { s: `${W}(${a.map((x) => x.s).join(', ')})`, t: type };
    if (type in SCALAR) {
      const x = size(a[0].t) > 1 ? { s: `${a[0].s}.x`, t: elem(a[0].t) } : a[0];
      return { s: conv(x, type), t: type };
    }
    if (isMat(type)) {
      const n = +type[3];
      if (a.length === 1 && isMat(a[0].t)) {
        const m = +a[0].t[3];
        if (m === n) return a[0];
        if (m < n) return err('growing a matrix');
        return { s: `${W}(${[...Array(n).keys()].map((i) => `${a[0].s}[${i}].${'xyzw'.slice(0, n)}`).join(', ')})`, t: type };
      }
      if (a.length === 1) return { s: `${W}(${[...Array(n * n).keys()].map((i) => (i % (n + 1) ? '0.0' : conv(a[0], 'float'))).join(', ')})`, t: type };
      return { s: `${W}(${a.map((x) => (size(x.t) === 1 ? conv(x, 'float') : x.s)).join(', ')})`, t: type };
    }
    const { n, el } = vecInfo(type);
    if (a.length === 1) {
      const x = a[0];
      if (size(x.t) === 1) return { s: `${W}(${conv(x, el)})`, t: type };
      const cut = size(x.t) > n ? { s: `${x.s}.${'xyzw'.slice(0, n)}`, t: vecOf(elem(x.t), n) } : x;
      return { s: elem(cut.t) === el ? cut.s : `${W}(${cut.s})`, t: type };
    }
    let left = n;
    const parts = [];
    for (const x of a) {
      let k = size(x.t), s = x.s;
      if (!left) break;
      if (k > left) { s = `${s}.${'xyzw'.slice(0, left)}`; k = left; }
      parts.push(k === 1 ? conv({ s, t: elem(x.t), lit: x.lit }, el) : elem(x.t) === el ? s : `${wgslType(vecOf(el, k))}(${s})`);
      left -= k;
    }
    return { s: `${W}(${parts.join(', ')})`, t: type };
  }

  function bin(op, a, b) {
    if (op === '^^') return { s: `(${a.s} != ${b.s})`, t: 'bool' };
    if (op === '&&' || op === '||') return { s: `(${a.s} ${op} ${b.s})`, t: 'bool' };
    if (op === '==' || op === '!=') return { s: size(a.t) > 1 ? `${op === '==' ? 'all' : 'any'}(${a.s} ${op} ${b.s})` : `(${a.s} ${op} ${b.s})`, t: 'bool' };
    if (['<', '>', '<=', '>='].includes(op)) return { s: `(${a.s} ${op} ${b.s})`, t: 'bool' };
    if (op === '<<' || op === '>>') return { s: `(${a.s} ${op} ${size(b.t) === 1 ? `u32(${b.s})` : `vec${size(b.t)}<u32>(${b.s})`})`, t: a.t };
    if (isMat(a.t) || isMat(b.t)) {
      if (op === '/') return { s: `(${a.s} * (1.0 / ${b.s}))`, t: a.t };
      return { s: `(${a.s} ${op} ${b.s})`, t: isMat(a.t) && isMat(b.t) ? a.t : isMat(a.t) ? (size(b.t) > 1 ? b.t : a.t) : (size(a.t) > 1 ? a.t : b.t) };
    }
    return { s: `(${a.s} ${op} ${b.s})`, t: size(a.t) >= size(b.t) ? a.t : b.t };
  }

  const swizzle = (m) => m.replace(/[rs]/g, 'x').replace(/[gt]/g, 'y').replace(/[bp]/g, 'z').replace(/[aq]/g, 'w');
  function member(a, m) {
    if (size(a.t)) {
      if (size(a.t) === 1) return a;
      const s = swizzle(m);
      return { s: `${a.s}.${s}`, t: vecOf(elem(a.t), s.length), sw: s, base: a };
    }
    const f = ast.structs.get(a.t)?.find((x) => x.name === m) || err(`no member ${m} on ${a.t}`);
    return { s: `${a.s}.m_${m}`, t: f.type };
  }

  function sampler(e) {
    if (e.k !== 'id') err('a sampler must be named');
    const l = lookup(e.name);
    if (l) return { t: l.s, s: `${l.s}_s`, type: l.t };
    return { ...(textures[e.name] || err(`no texture for ${e.name}`)), type: ast.globals.get(e.name).type };
  }
  function sample(name, args) {
    const T = sampler(args[0]), a = args.slice(1).map(ex);
    const out = (s) => (T.depth ? { s: `vec4<f32>(${s}, 0.0, 0.0, 1.0)`, t: 'vec4' } : { s, t: 'vec4' });
    if (name === 'textureSize') return { s: `vec${T.type === 'sampler3D' ? 3 : 2}<i32>(textureDimensions(${T.t}${T.depth ? '' : `, ${a[0]?.s || 0}`}))`, t: T.type === 'sampler3D' ? 'ivec3' : 'ivec2' };
    if (name === 'texelFetch') {
      if (T.type === 'sampler2DArray') { const c = temp(); sink.pre.push(`let ${c} = ${a[0].s};`); return out(`textureLoad(${T.t}, ${c}.xy, ${c}.z, ${a[1].s})`); }
      return out(`textureLoad(${T.t}, ${a[0].s}, ${a[1].s})`);
    }
    let c = a[0].s;
    if (!T.s) {
      if (T.type !== 'sampler2D') err(`${args[0].name} cannot be read without a sampler`);
      return out(`${helper(T.depth ? 'nearestDepth' : T.linear ? 'bilinear' : 'nearest')}(${T.t}, ${c}, ${!!T.repeat})`);
    }
    if (T.type === 'sampler2DArray') { const v = temp(); sink.pre.push(`let ${v} = ${c};`); c = `${v}.xy, i32(${v}.z + 0.5)`; }
    if (T.type === 'sampler2DShadow') {
      const v = temp(); sink.pre.push(`let ${v} = ${c};`);
      return { s: `textureSampleCompareLevel(${T.t}, ${T.s}, ${v}.xy, ${v}.z)`, t: 'float' };
    }
    const lod = (l) => out(`textureSampleLevel(${T.t}, ${T.s}, ${c}, ${T.depth ? `i32(${l})` : l})`);
    if (/Lod/.test(name)) return lod(a[1].s);
    if (/Grad/.test(name)) return out(`textureSampleGrad(${T.t}, ${T.s}, ${c}, ${a[1].s}, ${a[2].s})`);
    if (stage === 'vertex') return lod('0.0');   // no derivatives here: GL reads the base level too
    if (a[1]) return out(`textureSampleBias(${T.t}, ${T.s}, ${c}, ${a[1].s})`);
    return out(`textureSample(${T.t}, ${T.s}, ${c})`);
  }

  function call(e) {
    const { name } = e;
    if (!ast.functions.has(name) && /^(texture|texel)/.test(name)) return sample(name, e.args);
    if (ast.functions.has(name)) {
      const list = ast.functions.get(name);
      const a = e.args.map((x, i) => (list.some((f) => f.params[i] && isSampler(f.params[i].type)) ? (() => { const T = sampler(x); return { tex: T, t: T.type }; })() : ex(x)));
      const f = list.length === 1 ? list[0] : list.find((g) => g.params.length === a.length && g.params.every((q, i) => q.type === a[i].t)) || err(`no ${name}(${a.map((x) => x.t)})`);
      const s = f.params.map((q, i) => {
        if (a[i].tex) return `${a[i].tex.t}, ${a[i].tex.s}`;
        if (!q.out) return a[i].s;
        const l = e.args[i].k === 'id' && lookup(e.args[i].name);
        if (l) return l.ptr ? l.ptr : `&${l.s}`;
        const v = temp();
        sink.pre.push(`var ${v}: ${wgslType(q.type)} = ${a[i].s};`);
        sink.post.push(...store(a[i], v));
        return `&${v}`;
      });
      return { s: `${fname(f)}(${s.join(', ')})`, t: f.ret };
    }
    const a = e.args.map(ex), t = a.reduce((m, x) => (size(x.t) > size(m) ? x.t : m), a[0].t);
    if (SAME.has(name)) return { s: name === 'normalize' && size(t) === 1 ? `sign(${a[0].s})` : `${name}(${a[0].s})`, t };
    if (WIDE.has(name)) return { s: `${name}(${a.map((x) => wide(x, t)).join(', ')})`, t };
    if (name in RENAMED) return { s: `${RENAMED[name]}(${a[0].s})`, t };
    if (name in COMPARE) return { s: `(${a[0].s} ${COMPARE[name]} ${a[1].s})`, t: vecOf('bool', size(a[0].t)) };
    switch (name) {
      case 'mix': if (elem(a[2].t) === 'bool') return { s: `select(${a[0].s}, ${a[1].s}, ${a[2].s})`, t: a[0].t };
        return { s: `mix(${wide(a[0], t)}, ${wide(a[1], t)}, ${a[2].s})`, t };
      case 'smoothstep': return { s: `${helper('smoothstep', t)}(${a.map((x) => wide(x, t)).join(', ')})`, t };
      case 'mod': return { s: `${helper('mod', t)}(${a.map((x) => wide(x, t)).join(', ')})`, t };
      case 'atan': return { s: a.length === 2 ? `atan2(${a[0].s}, ${a[1].s})` : `atan(${a[0].s})`, t };
      case 'dFdy': return { s: `(${flipY ? '-' : ''}dpdy(${a[0].s}))`, t };
      case 'fwidth': return { s: `fwidth(${a[0].s})`, t };
      case 'length': return { s: `length(${a[0].s})`, t: 'float' };
      case 'dot': return { s: size(t) === 1 ? `(${a[0].s} * ${a[1].s})` : `dot(${a[0].s}, ${a[1].s})`, t: elem(t) };
      case 'distance': return { s: `distance(${a[0].s}, ${a[1].s})`, t: 'float' };
      case 'cross': case 'reflect': return { s: `${name}(${a[0].s}, ${a[1].s})`, t };
      case 'refract': return { s: `refract(${a[0].s}, ${a[1].s}, ${a[2].s})`, t };
      case 'faceforward': return { s: `faceForward(${a.map((x) => x.s).join(', ')})`, t };
      case 'any': case 'all': return { s: `${name}(${a[0].s})`, t: 'bool' };
      case 'not': return { s: `(!${a[0].s})`, t };
      case 'transpose': return { s: `transpose(${a[0].s})`, t: a[0].t };
      case 'determinant': return { s: `determinant(${a[0].s})`, t: 'float' };
      case 'inverse': if (a[0].t === 'mat4') err('inverse(mat4)'); return { s: `${helper(`inverse${a[0].t[3]}`)}(${a[0].s})`, t: a[0].t };
      case 'floatBitsToInt': return { s: `bitcast<${wgslType(vecOf('int', size(t)))}>(${a[0].s})`, t: vecOf('int', size(t)) };
      case 'floatBitsToUint': return { s: `bitcast<${wgslType(vecOf('uint', size(t)))}>(${a[0].s})`, t: vecOf('uint', size(t)) };
      case 'uintBitsToFloat': case 'intBitsToFloat': return { s: `bitcast<${wgslType(vecOf('float', size(t)))}>(${a[0].s})`, t: vecOf('float', size(t)) };
      default: return err(`unknown function ${name}`);
    }
  }

  function ident(name) {
    const l = lookup(name);
    if (l) return { s: l.s, t: l.t };
    const g = ast.globals.get(name);
    if (!g) {
      const sp = SPECIAL[name] || err(`unknown name ${name}`);
      return { s: `g_${name}`, t: sp };
    }
    if (g.kind === 'uniform') {
      const u = uniforms[name];
      if (u === undefined) err(`no value for uniform ${name}`);
      return typeof u === 'string' ? { s: u, t: g.type } : { s: u.array, t: g.type, el: u.el };
    }
    return { s: `g_${name}`, t: g.type };
  }

  const costly = (e) => !!e && typeof e === 'object' && ((e.k === 'call' && (ast.functions.has(e.name) || /^tex/.test(e.name))) || Object.values(e).some((v) => (Array.isArray(v) ? v.some(costly) : costly(v))));

  function ex(e) {
    switch (e.k) {
      case 'num': {
        if (/^0[xX]/.test(e.v) || /[uU]$/.test(e.v)) return { s: e.v, t: /[uU]$/.test(e.v) ? 'uint' : 'int', lit: true };
        const v = e.v.replace(/(f|F|lf)$/, ''), fl = /[.eE]/.test(v);
        return { s: v.startsWith('.') ? `0${v}` : v.endsWith('.') ? `${v}0` : v, t: fl ? 'float' : 'int', lit: true };
      }
      case 'bool': return { s: e.v, t: 'bool' };
      case 'id': return ident(e.name);
      case 'ctor': return ctor(e.type, e.args.map(ex));
      case 'call': return call(e);
      case 'mem': return member(ex(e.a), e.m);
      case 'idx': {
        const a = ex(e.a), i = ex(e.i), arr = /^(.*)\[\d+\]$/.exec(a.t);
        return { s: `${a.s}[${i.s}]${a.el || ''}`, t: arr ? arr[1] : isMat(a.t) ? `vec${a.t[3]}` : elem(a.t) };
      }
      case 'length': return { s: /\[(\d+)\]$/.exec(ex(e.a).t)[1], t: 'int', lit: true };
      case 'un': { const a = ex(e.a); return { s: `(${e.op}${a.s})`, t: a.t }; }
      case 'bin': {
        const a = ex(e.a);
        if (e.op === '&&' || e.op === '||') {
          const [b, s] = apart(() => ex(e.b));
          if (s.pre.length || s.post.length) {
            const v = temp();
            sink.pre.push(`var ${v}: bool = ${a.s};`, `if (${e.op === '&&' ? '' : '!'}${v}) {`, ...s.pre, `${v} = ${b.s};`, ...s.post, '}');
            return { s: v, t: 'bool' };
          }
          return bin(e.op, a, b);
        }
        return bin(e.op, a, ex(e.b));
      }
      case 'cond': {
        const c = ex(e.c), [a, sa] = apart(() => ex(e.a)), [b, sb] = apart(() => ex(e.b));
        if (costly(e.a) || costly(e.b) || sa.pre.length || sb.pre.length) {
          const v = temp();
          sink.pre.push(`var ${v}: ${wgslType(a.t)};`, `if (${c.s}) {`, ...sa.pre, `${v} = ${a.s};`, ...sa.post, '} else {', ...sb.pre, `${v} = ${b.s};`, ...sb.post, '}');
          return { s: v, t: a.t };
        }
        if (!size(a.t)) err('?: on a struct or matrix');
        return { s: `select(${b.s}, ${a.s}, ${c.s})`, t: a.t };
      }
      case 'set': { sink.pre.push(...assign(e)); return ex(e.a); }
      case 'inc': {
        const a = ex(e.a), v = temp(), step = `${a.s} = ${a.s} ${e.op[0]} ${elem(a.t) === 'float' ? '1.0' : '1'};`;
        sink.pre.push(...(e.first ? [step, `let ${v} = ${a.s};`] : [`let ${v} = ${a.s};`, step]));
        return { s: v, t: a.t };
      }
      default: return err(`cannot use ${e.k} as a value`);
    }
  }

  /** Statements that put `value` (a plain name) where `target` points. */
  function store(target, value) {
    if (target.sw && target.sw.length > 1) return [...target.sw].map((c, i) => `${target.base.s}.${c} = ${value}.${'xyzw'[i]};`);
    return [`${target.s} = ${value};`];
  }
  function assign(e) {
    const [out, s] = apart(() => {
      const b = ex(e.b), a = ex(e.a), v = e.op === '=' ? b : bin(e.op.slice(0, -1), a, b);
      if (a.sw && a.sw.length > 1) { const t = temp(); return [`let ${t} = ${wide(v, a.t)};`, ...store(a, t)]; }
      return [`${a.s} = ${wide(v, a.t)};`];
    });
    return [...s.pre, ...out, ...s.post];
  }
  function effect(e) {
    if (e.k === 'comma') return e.list.flatMap(effect);
    if (e.k === 'set') return assign(e);
    if (e.k === 'inc') return [`${ex(e.a).s} = ${ex(e.a).s} ${e.op[0]} ${elem(ex(e.a).t) === 'float' ? '1.0' : '1'};`];
    const [r, s] = apart(() => ex(e));
    return [...s.pre, ...(e.k === 'call' ? [`${r.t === 'void' ? '' : '_ = '}${r.s};`] : []), ...s.post];
  }

  const scoped = (f) => { scopes.push(new Map()); const r = f(); scopes.pop(); return r; };
  function declare(d) {
    const [init, s] = apart(() => (d.init ? wide(ex(d.init), d.type) : null));
    const name = `v_${d.name}`;
    scopes.at(-1).set(d.name, { s: name, t: d.type });
    return [...s.pre, `var ${name}: ${wgslType(d.type)}${init === null ? '' : ` = ${init}`};`, ...s.post];
  }
  const inner = (st) => (st.k === 'block' ? scoped(() => st.b.flatMap(stmt)) : scoped(() => stmt(st)));
  function stmt(st) {
    switch (st.k) {
      case 'block': return st.b.length ? ['{', ...inner(st), '}'] : [];
      case 'decl': return st.list.flatMap(declare);
      case 'expr': return effect(st.e);
      case 'if': {
        const [c, s] = apart(() => ex(st.c));
        return [...s.pre, ...s.post, `if (${c.s}) {`, ...inner(st.a), ...(st.b ? ['} else {', ...inner(st.b)] : []), '}'];
      }
      case 'for': return scoped(() => {
        const init = st.init ? stmt(st.init) : [];
        const [c, s] = apart(() => (st.c ? ex(st.c) : { s: 'true' }));
        const update = st.u ? effect(st.u) : [];
        return ['{', ...init, 'loop {', ...s.pre, ...s.post, `if (!(${c.s})) { break; }`, ...inner(st.body), ...(update.length ? ['continuing {', ...update, '}'] : []), '}', '}'];
      });
      case 'do': return scoped(() => {
        const [c, s] = apart(() => ex(st.c));
        return ['loop {', ...inner(st.body), 'continuing {', ...s.pre, `break if (!(${c.s}));`, '}', '}'];
      });
      case 'return': {
        if (!st.e) return ['return;'];
        const [r, s] = apart(() => ex(st.e));
        if (!s.post.length) return [...s.pre, `return ${wide(r, fn.ret)};`];
        const v = temp();
        return [...s.pre, `let ${v} = ${wide(r, fn.ret)};`, ...s.post, `return ${v};`];
      }
      case 'break': return ['break;'];
      case 'continue': return ['continue;'];
      case 'discard': return ['g_killed = true;', 'discard;'];
      default: return err(`unknown statement ${st.k}`);
    }
  }

  const fname = (f) => `f_${f.name}${ast.functions.get(f.name).length > 1 ? `_${f.params.map((q) => q.type).join('_')}` : ''}`;
  const written = (body, name) => {
    const root = (e) => (e.k === 'id' ? e.name : e.a ? root(e.a) : null);
    const see = (n) => !!n && typeof n === 'object' && (Array.isArray(n) ? n.some(see)
      : ((n.k === 'set' || n.k === 'inc') && root(n.a) === name)
        || (n.k === 'call' && ast.functions.has(n.name) && n.args.some((x, i) => root(x) === name && ast.functions.get(n.name).some((f) => f.params[i]?.out)))
        || Object.values(n).some(see));
    return see(body);
  };
  /*
   * GLSL's discard ends the pixel. WGSL's only hides it: the shader runs on, for the sake of its
   * neighbours' derivatives. So main() leaves as soon as the pixel next to it, the one above or
   * below and it itself are all discarded, when nobody is left to need it.
   */
  const discards = (n) => !!n && typeof n === 'object' && (n.k === 'discard' || (n.k === 'call' && (ast.functions.get(n.name) || []).some((f) => discards(f.body))) || Object.values(n).some(discards));
  const LEAVE = ['{', 'let k = select(0.0, 1.0, g_killed);', 'let near = abs(dpdxFine(k)) + abs(dpdyFine(k));', 'if (g_killed && near == 0.0) { return; }', '}'];
  const main = (list) => list.flatMap((st) => (discards(st) ? [...stmt(st), ...LEAVE] : stmt(st)));
  function func(f) {
    fn = f;
    return scoped(() => {
      const head = [];
      const params = f.params.map((q) => {
        const n = `v_${q.name}`, W = wgslType(q.type);
        if (isSampler(q.type)) { scopes.at(-1).set(q.name, { s: n, t: q.type }); return `${n}: ${W}, ${n}_s: sampler${q.type === 'sampler2DShadow' ? '_comparison' : ''}`; }
        if (q.out) { scopes.at(-1).set(q.name, { s: `(*${n})`, t: q.type, ptr: n }); return `${n}: ptr<function, ${W}>`; }
        scopes.at(-1).set(q.name, { s: n, t: q.type });
        if (!written(f.body, q.name)) return `${n}: ${W}`;
        head.push(`var ${n}: ${W} = p_${q.name};`);   // WGSL parameters cannot be changed
        return `p_${q.name}: ${W}`;
      });
      return [`fn ${fname(f)}(${params.join(', ')})${f.ret === 'void' ? '' : ` -> ${wgslType(f.ret)}`} {`, ...head, ...(f.name === 'main' ? main(f.body.b) : f.body.b.flatMap(stmt)), '}'].join('\n');
    });
  }

  const out = [];
  for (const s of io.structs) out.push(`struct S_${s} { ${ast.structs.get(s).map((m) => `m_${m.name}: ${wgslType(m.type)}`).join(', ')} };`);
  for (const s of io.special) if (SPECIAL[s]) out.push(`var<private> g_${s}: ${wgslType(SPECIAL[s])};`);
  scopes = [new Map()];
  for (const g of io.globals.values()) {
    if (g.kind === 'uniform') continue;
    const init = g.init ? ` = ${wide(ex(g.init), g.type)}` : '';
    out.push(`${g.kind === 'const' && g.init && !costly(g.init) ? 'const' : 'var<private>'} g_${g.name}: ${wgslType(g.type)}${init};`);
  }
  if (sink.pre.length) err('a global needs statements to work out its value');
  scopes = [];
  const functions = [...io.functions].map(func);
  if (functions.some((f) => f.includes('g_killed'))) out.push('var<private> g_killed: bool = false;');
  return [...out, ...helpers.values(), ...functions].join('\n');
}

export const SPECIAL = { gl_Position: 'vec4', gl_PointSize: 'float', gl_FragCoord: 'vec4', gl_FragColor: 'vec4', gl_FrontFacing: 'bool', gl_FragDepth: 'float', gl_VertexID: 'int', gl_InstanceID: 'int', gl_PointCoord: 'vec2' };
