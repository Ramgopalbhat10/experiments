#!/usr/bin/env python3
"""bloodlite: a small stand-in compiler for a subset of the Blood language (https://blood-lang.org).

    .blood sources  ->  one C file  ->  clang --target=wasm32  ->  game.wasm

It is NOT the official toolchain. It exists so this package can be built where the official
`blood` binary can't be installed. It accepts a subset only and is strict about what it does accept:
no implicit conversions, `mut` repeated at call sites, read parameters are immutable, untyped literals
are refused, integer overflow and out-of-bounds indexing trap.

usage: bloodlite.py OUT.wasm [--test] [--keep-c FILE] SRC_DIR_OR_FILES...
"""
import sys, re, os, subprocess, tempfile

INTS = {'u8': 'uint8_t', 'u16': 'uint16_t', 'u32': 'uint32_t', 'u64': 'uint64_t',
        'i8': 'int8_t', 'i16': 'int16_t', 'i32': 'int32_t', 'i64': 'int64_t'}
FLOATS = {'f32': 'float', 'f64': 'double'}
SCALARS = {**INTS, **FLOATS, 'bool': 'bool'}
KEYWORDS = set('pub priv fn let if else for in while loop return break continue struct enum const namespace match true false mut move extern service is defer test assert view needs fails region recur type trait impl'.split())

class Err(Exception):
    pass

TOK = re.compile(r'''(?P<ws>[ \t\r]+)|(?P<nl>\n)|(?P<com>//[^\n]*)
 |(?P<num>0x[0-9a-fA-F_]+(?:u8|u16|u32|u64|i32|i64)?|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?(?:u8|u16|u32|u64|i8|i16|i32|i64|f32|f64)?)
 |(?P<str>"(?:[^"\\]|\\.)*")|(?P<id>[A-Za-z_][A-Za-z0-9_]*)
 |(?P<op>\.\.=|\.\.|=>|->|<<=|>>=|<<|>>|&&|\|\||==|!=|<=|>=|\+=|-=|\*=|/=|%=|\|=|&=|\^=|[-+*/%<>=!&|^.,:;(){}\[\]@?])''', re.X)

class T:
    __slots__ = ('k', 'v', 'line', 'nl', 'f', 'sp')
    def __repr__(self): return f'{self.v!r}'

def lex(src, fidx, fname):
    out = []; i = 0; line = 1; nl = True; sp = True
    while i < len(src):
        m = TOK.match(src, i)
        if not m: raise Err(f'{fname}:{line}: bad character {src[i]!r}')
        k = m.lastgroup; v = m.group(); i = m.end()
        if k == 'nl': line += 1; nl = True; sp = True; continue
        if k in ('ws', 'com'): sp = True; continue
        t = T(); t.k = k; t.v = v; t.line = line; t.nl = nl; t.f = fidx; t.sp = sp
        out.append(t); nl = False; sp = False
    t = T(); t.k = 'eof'; t.v = '<eof>'; t.line = line; t.nl = True; t.f = fidx; t.sp = True
    out.append(t); return out

FILES = []
class N:  # AST node
    def __init__(s, k, t, **kw): s.k = k; s.t = t; s.__dict__.update(kw)

def fail(t, msg): raise Err(f'{FILES[t.f]}:{t.line}: {msg}')

BIN = [['||'], ['&&'], ['==', '!=', '<', '<=', '>', '>='], ['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '%']]

class Parser:
    def __init__(s, toks): s.t = toks; s.i = 0; s.ns = ''; s.items = []
    @property
    def p(s): return s.t[s.i]
    def nx(s): t = s.t[s.i]; s.i += 1; return t
    def at(s, v): return s.p.v == v and s.p.k != 'str'
    def acc(s, v):
        if s.at(v): return s.nx()
    def exp(s, v):
        if not s.at(v): fail(s.p, f'expected {v!r}, found {s.p.v!r}')
        return s.nx()
    def ident(s):
        if s.p.k != 'id': fail(s.p, f'expected a name, found {s.p.v!r}')
        return s.nx().v
    def path(s):
        a = [s.ident()]
        while s.at('.') and s.t[s.i+1].k == 'id': s.nx(); a.append(s.ident())
        return '.'.join(a)
    def ty(s):
        if s.acc('['):
            e = s.ty()
            if s.acc(';'):
                n = s.expr(); s.exp(']'); return ('arr', e, n)
            s.exp(']'); return ('slice', e)
        if s.acc('('): s.exp(')'); return ('unit',)
        s.acc('view')
        t = s.p; p = s.path()
        if p in ('Vec', 'std.Vec', 'Option'):
            s.exp('<'); e = s.ty(); s.exp('>'); return ('vec' if p != 'Option' else 'opt', e)
        return ('name', p, t, s.ns)
    def attrs(s):
        a = {}
        while s.at('@'):
            s.nx(); n = s.ident(); args = []
            if s.at('(') :
                s.nx()
                while not s.at(')'): args.append(s.nx().v)
                s.nx()
            a[n] = args
        return a
    def file(s):
        while s.p.k != 'eof':
            if s.acc('namespace'): s.ns = s.path(); s.acc(';'); continue
            a = s.attrs(); vis = s.nx().v if s.p.v in ('pub', 'priv') else ''
            t = s.p
            if s.acc('struct'):
                n = s.ident(); s.exp('{'); fs = []
                while not s.acc('}'):
                    if s.p.v in ('pub', 'priv'): s.nx()
                    ft = s.p; fn = s.ident(); s.exp(':'); ty = s.ty(); d = s.expr() if s.acc('=') else None
                    fs.append((fn, ty, d)); s.acc(',')
                s.items.append(N('struct', t, ns=s.ns, name=n, fields=fs, attrs=a))
            elif s.acc('enum'):
                n = s.ident(); s.exp('{'); vs = []
                while not s.acc('}'): vs.append(s.ident()); s.acc(',')
                s.items.append(N('enum', t, ns=s.ns, name=n, vars=vs, attrs=a))
            elif s.acc('const'):
                n = s.path(); s.exp(':'); ty = s.ty(); s.exp('='); e = s.expr(); s.acc(';')
                s.items.append(N('const', t, ns=s.ns, name=n, ty=ty, e=e))
            elif s.acc('fn'):
                n = s.path(); ps = s.params(); r = s.ty() if s.acc('->') else ('unit',)
                b = s.block(); s.items.append(N('fn', t, ns=s.ns, name=n, ps=ps, ret=r, body=b, attrs=a))
            elif s.at('extern'):
                s.nx(); s.exp('service'); sn = s.ident(); s.exp('{')
                while not s.acc('}'):
                    ft = s.exp('fn'); n = s.ident(); ps = s.params(); r = s.ty() if s.acc('->') else ('unit',)
                    s.exp('='); sym = s.nx().v.strip('"'); s.acc(';')
                    s.items.append(N('efn', ft, ns=s.ns, name=sn+'.'+n, ps=ps, ret=r, sym=sym, attrs={}))
            elif s.acc('test'):
                n = s.nx().v.strip('"'); b = s.block(); s.items.append(N('test', t, ns=s.ns, name=n, body=b))
            else: fail(t, f'unexpected {t.v!r} at top level')
        return s.items
    def params(s):
        s.exp('('); ps = []
        while not s.acc(')'):
            m = s.nx().v if s.p.v in ('mut', 'move') else ''
            n = s.ident(); s.exp(':'); ps.append((n, s.ty(), m))
            if not s.at(')'): s.exp(',')
        return ps
    def block(s):
        t = s.exp('{'); st = []
        while not s.at('}'): st.append(s.stmt()); s.acc(';')
        s.nx(); return N('block', t, st=st)
    def stmt(s):
        t = s.p
        if s.acc('let'):
            if s.at('.') :
                s.nx(); v = s.ident()
                if v != 'Some': fail(t, 'only `.Some(x)` is supported in let-else')
                s.exp('('); n = s.ident(); s.exp(')'); s.exp('='); e = s.expr(nos=True); s.exp('else'); b = s.block()
                return N('letelse', t, name=n, e=e, els=b)
            n = s.ident()
            if n == 'mut': fail(t, '`let mut` is old syntax: `let` is already mutable')
            ty = s.ty() if s.acc(':') else None
            s.exp('='); return N('let', t, name=n, ty=ty, e=s.expr())
        if s.acc('return'):
            e = None if (s.p.nl or s.at('}')) else s.expr()
            return N('ret', t, e=e)
        if s.acc('break'): return N('break', t)
        if s.acc('continue'): return N('continue', t)
        if s.acc('defer'): return N('defer', t, b=s.block())
        if s.acc('assert'): return N('assert', t, e=s.expr())
        if s.acc('while'): c = s.expr(nos=True); return N('while', t, c=c, b=s.block())
        if s.acc('for'):
            n = s.ident(); s.exp('in')
            if s.acc('mut'): e = s.expr(nos=True); return N('foreach', t, v=n, e=e, m=True, b=s.block())
            a = s.expr(nos=True)
            if s.at('..') or s.at('..='):
                inc = s.nx().v == '..='; b = s.expr(nos=True); return N('for', t, v=n, a=a, z=b, inc=inc, b=s.block())
            return N('foreach', t, v=n, e=a, m=False, b=s.block())
        e = s.expr()
        if s.p.v in ('=', '+=', '-=', '*=', '/=', '%=', '|=', '&=', '^=', '<<=', '>>=') and s.p.k == 'op':
            o = s.nx().v; mt = s.p; mv = s.p.v == 'move' and s.p.k == 'id' and s.nx(); r = s.expr(); return N('assign', t, l=e, op=o, r=N('move', mt, e=r) if mv else r)
        return N('expr', t, e=e)
    def expr(s, nos=False, lv=0):
        if lv == len(BIN): return s.unary(nos)
        l = s.expr(nos, lv+1)
        while s.p.k == 'op' and s.p.v in BIN[lv] and (not s.p.nl or s.p.v in ('&&', '||', '+', '/', '%')):
            t = s.nx(); r = s.expr(nos, lv+1); l = N('bin', t, op=t.v, l=l, r=r)
        return l
    def unary(s, nos):
        t = s.p
        if s.acc('-'): return N('neg', t, e=s.unary(nos))
        if s.acc('!'): return N('not', t, e=s.unary(nos))
        return s.post(s.prim(nos), nos)
    def args(s):
        s.exp('('); a = []
        while not s.acc(')'):
            m = s.nx().v if s.p.v in ('mut', 'move') else ''
            a.append((m, s.expr()))
            if not s.at(')'): s.exp(',')
        return a
    def post(s, e, nos):
        while True:
            t = s.p
            if s.at('.') and s.t[s.i+1].k == 'id': s.nx(); e = N('field', t, e=e, f=s.ident())
            elif s.at('(') and not t.nl: e = N('call', t, f=e, args=s.args(), targ=None)
            elif s.at('<') and not t.sp and e.k in ('field', 'name') and s._targ(): 
                s.nx(); ty = s.ty(); s.exp('>'); e = N('call', t, f=e, args=s.args(), targ=ty)
            elif s.at('[') and not t.nl:
                s.nx(); a = s.expr()
                if s.acc('..'): b = s.expr(); s.exp(']'); e = N('range', t, e=e, a=a, b=b)
                else: s.exp(']'); e = N('index', t, e=e, i=a)
            elif s.at('{') and not nos and not t.nl and s._ispath(e) and (s._last(e)[0].isupper()):
                s.nx(); fs = []; base = None
                while not s.acc('}'):
                    if s.acc('..'): base = s.expr()
                    else:
                        ft = s.p; n = s.ident(); fs.append((n, s.expr() if s.acc(':') else N('name', ft, n=n), ft))
                    s.acc(',')
                e = N('slit', t, path=s._path(e), fs=fs, base=base)
            else: return e
    def _targ(s):
        d = 0; j = s.i
        while j < len(s.t):
            v = s.t[j].v
            if v == '<': d += 1
            elif v == '>':
                d -= 1
                if d == 0: return s.t[j+1].v == '('
            elif not (s.t[j].k == 'id' or v in ('.', '[', ']')): return False
            j += 1
        return False
    def _ispath(s, e): return e.k == 'name' or (e.k == 'field' and s._ispath(e.e))
    def _path(s, e): return e.n if e.k == 'name' else s._path(e.e)+'.'+e.f
    def _last(s, e): return e.n if e.k == 'name' else e.f
    def prim(s, nos):
        t = s.p
        if t.k == 'num': s.nx(); return N('num', t, v=t.v)
        if t.k == 'str': s.nx(); return N('str', t, v=t.v)
        if s.acc('true'): return N('bool', t, v='true')
        if s.acc('false'): return N('bool', t, v='false')
        if s.acc('('): e = s.expr(); s.exp(')'); return N('paren', t, e=e)
        if s.acc('if'):
            c = s.expr(nos=True); a = s.block(); b = None
            if s.acc('else'):
                if s.at('if'): bt = s.p; b = N('block', bt, st=[N('expr', bt, e=s.prim(False))])
                else: b = s.block()
            return N('if', t, c=c, a=a, b=b)
        if s.acc('match'):
            e = s.expr(nos=True); s.exp('{'); arms = []
            while not s.acc('}'):
                pats = [s.pat()]
                while s.acc('|'): pats.append(s.pat())
                s.exp('=>')
                bt = s.p
                b = s.block() if s.at('{') else N('block', bt, st=[s.stmt()])
                arms.append((pats, b)); s.acc(',')
            return N('match', t, e=e, arms=arms)
        if s.at('{'): return s.block()
        if s.acc('['):
            a = []
            while not s.acc(']'):
                a.append(s.expr())
                if s.acc(';'): n = s.expr(); s.exp(']'); return N('rep', t, e=a[0], n=n)
                if not s.at(']'): s.exp(',')
            return N('alit', t, a=a)
        if s.at('.') and s.t[s.i+1].k == 'id': s.nx(); return N('evar', t, v=s.ident())
        if t.k == 'id': s.nx(); return N('name', t, n=t.v)
        fail(t, f'unexpected {t.v!r}')
    def pat(s):
        t = s.p
        if s.acc('_'): return None
        if s.acc('.'): return N('evar', t, v=s.ident())
        if s.p.k == 'id' and s.p.v == '_': s.nx(); return None
        return s.unary(True)

def cname(q): return re.sub(r'[^A-Za-z0-9_]', '_', q)

class Fn: pass

class Comp:
    def __init__(s): s.structs = {}; s.enums = {}; s.consts = {}; s.fns = {}; s.tests = []; s.out = []; s.types = []; s.tdone = {}; s.order = []; s.copy = {}
    # ---- names and types
    def collect(s, items):
        for it in items:
            q = (it.ns+'.' if it.ns else '')+it.name if it.k != 'test' else ''
            d = {'struct': s.structs, 'enum': s.enums, 'const': s.consts, 'fn': s.fns, 'efn': s.fns}.get(it.k)
            if it.k == 'test': s.tests.append(it); continue
            if q in d: fail(it.t, f'duplicate_definition: {q}')
            it.q = q; d[q] = it
    def look(s, d, ns, p):
        parts = ns.split('.') if ns else []
        for q in (ns+'.'+p if ns else p, p):
            if q in d: return q
    def rt(s, ty):  # resolve a syntactic type to a canonical string
        if isinstance(ty, str): return ty
        k = ty[0]
        if k == 'unit': return '()'
        if k == 'slice': return '['+s.rt(ty[1])+']'
        if k == 'vec': return 'Vec<'+s.rt(ty[1])+'>'
        if k == 'opt': return 'Option<'+s.rt(ty[1])+'>'
        if k == 'arr': return f'[{s.rt(ty[1])};{s.cint(ty[2])}]'
        p, t, ns = ty[1], ty[2], ty[3]
        if p in SCALARS: return p
        q = s.look(s.structs, ns, p) or s.look(s.enums, ns, p)
        if not q: fail(t, f'unknown type {p}')
        return q
    def cint(s, e):
        if e.k == 'num': return int(re.sub(r'(u|i)\d+$', '', e.v).replace('_', ''), 0)
        if e.k == 'paren': return s.cint(e.e)
        if e.k == 'bin': return eval(f'{s.cint(e.l)}{e.op.replace("/","//")}{s.cint(e.r)}')
        if e.k in ('name', 'field'):
            p = Parser._path(Parser([]), e) if e.k == 'field' else e.n
            for q in s.consts:
                if q == p or q.endswith('.'+p): return s.cint(s.consts[q].e)
        fail(e.t, 'expected a constant integer')
    def iscopy(s, ty):
        if ty in SCALARS or ty in s.enums or ty == '()': return True
        if ty.startswith('Vec<'): return False
        if ty.startswith('['): return ';' not in ty or s.iscopy(ty[1:ty.rindex(';')])
        return 'Copy' in s.structs[ty].attrs.get('derive', [])
    def ct(s, ty):
        if ty in SCALARS: return SCALARS[ty]
        if ty == '()': return 'void'
        if ty in s.enums: return 'uint32_t'
        if ty in s.tdone: return s.tdone[ty]
        n = 'T_'+cname(ty.replace('[', 'L').replace(';', 'x').replace(']', '').replace('Vec<', 'V_').replace('>', ''))
        s.tdone[ty] = n
        if ty.startswith('Vec<'):
            e = ty[4:-1]; s.fwd(e); s.types.append((ty, f'typedef struct {{ {s.fwdname(e)} *p; uint64_t len, cap; }} {n};'))
        elif ty.startswith('[') and ';' in ty and not ty.endswith(']]'):
            i = ty.rindex(';'); e = s.ct(ty[1:i]); s.types.append((ty, f'typedef struct {{ {e} a[{ty[i+1:-1]}]; }} {n};'))
        elif ty.startswith('['):
            e = ty[1:-1]; s.fwd(e); s.types.append((ty, f'typedef struct {{ {s.fwdname(e)} *p; uint64_t len; }} {n};'))
        else:
            it = s.structs[ty]; s.tdone[ty] = n
            fs = ''.join(f' {s.ct(s.rt(f[1]))} {f[0]};' for f in it.fields)
            if 'Copy' in it.attrs.get('derive', []):
                for f in it.fields:
                    if not s.iscopy(s.rt(f[1])): fail(it.t, f'{ty} derives Copy but field {f[0]} is not Copy')
            s.types.append((ty, f'struct {n} {{{fs} }};'))
        return n
    def fwd(s, e): s.ct(e)
    def fwdname(s, e): return ('struct T_'+cname(e)) if e in s.structs else s.ct(e)
    def elem(s, ty):
        if ty.startswith('Vec<'): return ty[4:-1]
        if ty.startswith('[') : return ty[1:ty.rindex(';')] if (';' in ty and not ty.endswith(']]') and re.search(r';\d+\]$', ty)) else ty[1:-1]
    # ---- functions
    def sig(s, f):
        if hasattr(f, 'cps'): return
        f.cps = []
        for n, ty, m in f.ps:
            r = s.rt(ty); isslice = r.startswith('[') and not re.search(r';\d+\]$', r)
            byptr = (m == 'mut' and not isslice) or (m == '' and not s.iscopy(r) and not isslice)
            f.cps.append((n, r, m, byptr))
        f.r = s.rt(f.ret)
    def proto(s, f):
        s.sig(f)
        ps = ', '.join(f"{s.ct(r)} {'*' if bp else ''}p_{n}" for n, r, m, bp in f.cps) or 'void'
        return f"{s.ct(f.r)} f_{cname(f.q)}({ps})"
    def tid(s, t): return t.f*100000+t.line
    def genfn(s, f):
        s.wrap = 'overflow' in f.attrs and 'wrap' in f.attrs['overflow']
        s.ns = f.ns; s.f = f; s.scopes = [{}]; s.defers = []; s.tmp = 0; s.isconst = False
        for n, r, m, bp in f.cps:
            isslice = r.startswith('[') and not re.search(r';\d+\]$', r)
            s.scopes[0][n] = (f'(*p_{n})' if bp else f'p_{n}', r, m in ('mut', 'move'), 'p')
        c, ty = s.blockv(f.body, f.r if f.r != '()' else None, tail=True)
        inl = 'static inline ' if 'inline' in f.attrs else 'static '
        d = ''.join(reversed(s.defers))
        if f.r == '()': return f'{inl}{s.proto(f)} {{ {c}; {d}}}\n'
        if ty == '!': return f'{inl}{s.proto(f)} {{ {c}; __builtin_unreachable(); }}\n'
        s.same(f.body.t, f.r, ty, 'function result')
        return f'{inl}{s.proto(f)} {{ {s.ct(f.r)} r_ = {c}; {d}return r_; }}\n'
    def same(s, t, want, got, what='value'):
        if want != got and got != '!': fail(t, f'type_mismatch: {what} is {got}, expected {want}')
    def find(s, n):
        for sc in reversed(s.scopes):
            if n in sc: return sc[n]
    def new(s, p='t'): s.tmp += 1; return f'{p}{s.tmp}_'
    # block as value: returns ( C statement-expression, type )
    def blockv(s, b, want, tail=False):
        s.scopes.append({}); o = []; ty = '()'
        for i, st in enumerate(b.st):
            last = i == len(b.st)-1
            if last and st.k == 'expr' :
                c, ty = s.ex(s.owned(st.e), want); o.append(f'{c};'); continue
            c = s.st(st); o.append(c)
            if last and st.k in ('ret', 'break', 'continue'): ty = '!'
        s.scopes.pop()
        if ty == '()' : o.append('(void)0;')
        return '({ '+'\n'.join(o)+' })', ty
    def lit(s, e):
        if e.k == 'num': return not re.search(r'(u8|u16|u32|u64|i8|i16|i32|i64|f32|f64)$', e.v) or e.v.startswith('0x') and not re.search(r'(u8|u16|u32|u64|i32|i64)$', e.v)
        if e.k in ('neg', 'paren'): return s.lit(e.e)
        if e.k == 'bin': return e.op not in ('==', '!=', '<', '>', '<=', '>=', '&&', '||') and s.lit(e.l) and s.lit(e.r)
        if e.k == 'if' and e.b: 
            f = lambda b: len(b.st) == 1 and b.st[0].k == 'expr' and s.lit(b.st[0].e)
            return f(e.a) and f(e.b)
        return False
    def st(s, n):
        k = n.k
        if k == 'let':
            want = s.rt(n.ty) if n.ty else None
            c, ty = s.ex(n.e, want)
            if want: s.same(n.t, want, ty, f'initializer of {n.name}')
            if ty in ('()', '!'): fail(n.t, 'cannot bind a unit value')
            if n.e.k in ('name', 'field', 'index') and not s.iscopy(ty): fail(n.t, f'moving or aliasing non-Copy {ty} is not supported here')
            v = s.new('v_'+n.name); s.scopes[-1][n.name] = (v, ty, True, 'l')
            drop = '__attribute__((cleanup(drop_vec_))) ' if ty.startswith('Vec<') else ''   # locals are dropped on every way out of their scope
            return f'{drop}{s.ct(ty)} {v} = {c};'
        if k == 'letelse':
            e = n.e
            if e.k != 'call' or s.pathof(e.f) != 'std.hot.try_box_take': fail(n.t, 'let-else supports std.hot.try_box_take only')
            ty = s.rt(e.targ); c, t2 = s.ex(e.args[0][1], 'u64'); s.same(n.t, 'u64', t2)
            b, bt = s.blockv(n.els, None); v = s.new('b_')
            s.scopes[-1][n.name] = (f'(*{v})', ty, True, 'l')
            return f'{s.ct(ty)} *{v} = ({s.ct(ty)}*)(uintptr_t)({c}); if (!{v}) {b};'
        if k == 'ret':
            if n.e is None:
                if s.f.r != '()': fail(n.t, 'missing return value')
                return '{ '+''.join(reversed(s.defers))+'return; }'
            c, ty = s.ex(s.owned(n.e), s.f.r); s.same(n.t, s.f.r, ty, 'returned value')
            return f'{{ {s.ct(ty)} r_ = {c}; {"".join(reversed(s.defers))}return r_; }}'
        if k == 'break': return 'break;'
        if k == 'continue': return 'continue;'
        if k == 'defer': s.defers.append(s.blockv(n.b, None)[0]+'; '); return ''
        if k == 'assert': c, ty = s.ex(n.e, 'bool'); s.same(n.t, 'bool', ty); return f'if (!({c})) trap_({s.tid(n.t)});'
        if k == 'while':
            c, ty = s.ex(n.c, 'bool'); s.same(n.t, 'bool', ty, 'condition'); return f'while ({c}) {s.body(n.b)}'
        if k == 'for':
            if s.lit(n.a) and not s.lit(n.z): z, ty = s.ex(n.z, None); a, _ = s.ex(n.a, ty)
            else:
                a, ty = s.ex(n.a, None if not s.lit(n.a) else 'NEEDTYPE'); z, tz = s.ex(n.z, ty); s.same(n.t, ty, tz, 'range end')
            if ty not in INTS: fail(n.t, f'range over {ty}')
            v = s.new('v_'+n.v); e = s.new('e'); s.scopes.append({n.v: (v, ty, False, 'l')}); b = s.body(n.b); s.scopes.pop(); C = s.ct(ty)
            return f'{{ {C} {e} = {z}; for ({C} {v} = {a}; {v} {"<=" if n.inc else "<"} {e}; {v}++) {b} }}'
        if k == 'foreach':
            c, ty = s.ex(n.e, None); el = s.elem(ty)
            if not el: fail(n.t, f'cannot iterate {ty}')
            i = s.new('i'); p = s.new('p'); arr = bool(re.search(r';\d+\]$', ty))
            s.scopes.append({n.v: (f'({p}[{i}])', el, n.m, 'l')}); b = s.body(n.b); s.scopes.pop()
            pp, ln = (f'({c}).a', re.search(r';(\d+)\]$', ty).group(1)) if arr else (f'({c}).p', f'({c}).len')
            return f'{{ {s.ct(el)} *{p} = ({s.ct(el)}*){pp}; uint64_t n{i} = {ln}; for (uint64_t {i} = 0; {i} < n{i}; {i}++) {b} }}'
        if k == 'assign':
            l, lt = s.lval(n.l); 
            sh = n.op in ('<<=', '>>=')
            r, rt = s.ex(n.r, lt); s.same(n.t, lt, rt, 'assigned value')
            if n.op == '=': 
                if not s.iscopy(lt) and n.r.k in ('name', 'field', 'index'): fail(n.t, f'assigning non-Copy {lt} by alias')
                if lt.startswith('Vec<'): p = s.new('l'); return f'{{ {s.ct(lt)} {p} = {r}; drop_vec_(&{l}); {l} = {p}; }}'
                return f'{l} = {r};'
            p = s.new('l'); return f'{{ {s.ct(lt)} *{p} = &{l}; *{p} = {s.arith(n.t, n.op[:-1], f"*{p}", r, lt)}; }}'
        if k == 'expr':
            c, ty = s.ex(n.e, None, stmt=True); return f'{c};'
        fail(n.t, k)
    def owned(s, e):   # a local vector leaving its scope is moved out, not aliased
        if e.k == 'name':
            v = s.find(e.n)
            if v and v[1].startswith('Vec<') and v[3] == 'l': return N('move', e.t, e=e)
        return e
    def body(s, b): return s.blockv(b, None)[0].replace('({', '{', 1)[:-1] if True else ''
    def lval(s, e):
        r = s.root(e)
        if r.k == 'name':
            v = s.find(r.n)
            if not v: fail(e.t, f'{r.n} is not a mutable place')
            if not v[2]: fail(e.t, f'cannot_mutate_immutable_borrow: {r.n} (declare the parameter `mut`)')
        elif r.k != 'call': fail(e.t, 'not a mutable place')
        return s.ex(e, None)
    def root(s, e):
        while e.k in ('field', 'index', 'paren', 'range'): e = e.e
        return e
    def pathof(s, e):
        if e.k == 'name': return e.n
        if e.k == 'field': p = s.pathof(e.e); return p+'.'+e.f if p else None
    def arith(s, t, op, a, b, ty):
        if ty in FLOATS:
            if op == '%': return f'fmod_{ty}({a}, {b})'
            if op in '+-*/': return f'({a} {op} {b})'
            fail(t, f'{op} on {ty}')
        if ty == 'bool' and op in ('|', '&', '^'): return f'({a} {op} {b})'
        if ty not in INTS: fail(t, f'no arithmetic on {ty}; use methods')
        C = s.ct(ty)
        if op in ('|', '&', '^'): return f'(({C})({a} {op} {b}))'
        if op in ('<<', '>>'): return f'(({C})(({C})({a}) {op} ({b})))'
        if s.isconst or (s.wrap and op in '+-*'): return f'(({C})(({C})({a}) {op} ({C})({b})))'
        if op in '+-*': return f'{ {"+":"add","-":"sub","*":"mul"}[op]}_{ty}({a}, {b}, {s.tid(t)})'
        return f'{"div" if op=="/" else "rem"}_{ty}({a}, {b}, {s.tid(t)})'
    def coerce(s, t, c, ty, want):
        if want and ty != want and want.startswith('[') and not re.search(r';\d+\]$', want):
            el = want[1:-1]
            if ty == f'Vec<{el}>': return f'(({s.ct(want)}){{({c}).p, ({c}).len}})', want
            m = re.match(r'^\[(.*);(\d+)\]$', ty)
            if m and m.group(1) == el: return f'(({s.ct(want)}){{({s.ct(el)}*)({c}).a, {m.group(2)}}})', want
        return c, ty
    def arg(s, t, a, p):
        m, e = a; n, r, pm, bp = p
        if pm != m and not (pm == 'move' and s.iscopy(r)): fail(e.t, f'parameter {n} needs `{pm or "a plain read borrow"}` at the call site')
        if pm == 'mut':
            c, ty = s.lval(e); c, ty = s.coerce(t, c, ty, r); s.same(e.t, r, ty, f'argument {n}')
            return f'&{c}' if bp else c
        c, ty = s.ex(e, r); c, ty = s.coerce(t, c, ty, r); s.same(e.t, r, ty, f'argument {n}')
        if bp: return f'&{c}' if e.k in ('name', 'field', 'index') else f'&(({s.ct(r)}[1]){{{c}}})[0]'
        return c
    def callf(s, t, f, args, recv=None):
        s.sig(f); ps = f.cps
        al = ([recv] if recv else [])+args
        if len(al) != len(ps): fail(t, f'{f.q} takes {len(ps)} arguments, given {len(al)}')
        cs = []
        for i, (a, p) in enumerate(zip(al, ps)):
            if i == 0 and recv: a = (p[2], a[1])
            cs.append(s.arg(t, a, p))
        s.used.add(f.q)
        if f.k == 'efn': return f"{f.sym}({', '.join(cs)})", f.r
        return f"f_{cname(f.q)}({', '.join(cs)})", f.r
    M1 = 'sqrt abs floor ceil round trunc fract sin cos tan asin acos atan exp exp2 ln log2 signum'.split()
    M2 = 'min max atan2 pow rem_euclid hypot'.split()
    def ex(s, e, want, stmt=False):
        k = e.k; t = e.t
        if k == 'num':
            m = re.match(r'^(0x[0-9a-fA-F_]+?|[\d_.]+(?:[eE][+-]?\d+)?)(u8|u16|u32|u64|i8|i16|i32|i64|f32|f64)?$', e.v)
            v, suf = m.group(1).replace('_', ''), m.group(2); ty = suf or want
            if ty is None or ty not in SCALARS or ty == 'bool': fail(t, f'untyped_literal {e.v}' if ty in (None, 'NEEDTYPE') else f'type_mismatch: literal {e.v} where {ty} is expected')
            isf = '.' in v or (('e' in v or 'E' in v) and not v.startswith('0x'))
            if ty in INTS and isf: fail(t, f'type_mismatch: float literal {e.v} for {ty}')
            if ty in FLOATS: return (v if isf else v+'.0')+('f' if ty == 'f32' else ''), ty
            return f'(({s.ct(ty)}){v}{"ull" if ty[0]=="u" else "ll"})', ty
        if k == 'bool': return e.v, 'bool'
        if k == 'paren': c, ty = s.ex(e.e, want); return f'({c})', ty
        if k == 'neg':
            c, ty = s.ex(e.e, want)
            if ty[0] == 'u': fail(t, 'unary - on an unsigned value')
            return f'(-{c})', ty
        if k == 'not':
            c, ty = s.ex(e.e, want); return (f'(!{c})' if ty == 'bool' else f'(({s.ct(ty)})~{c})'), ty
        if k == 'bin':
            op = e.op
            if op in ('&&', '||'):
                a, ta = s.ex(e.l, 'bool'); b, tb = s.ex(e.r, 'bool'); s.same(t, 'bool', ta); s.same(t, 'bool', tb); return f'({a} {op} {b})', 'bool'
            cmp = op in ('==', '!=', '<', '>', '<=', '>=')
            w = None if cmp else want
            lit_l = s.lit(e.l) or e.l.k == 'evar'
            if lit_l and not (s.lit(e.r) or e.r.k == 'evar'): b, tb = s.ex(e.r, w); a, ta = s.ex(e.l, tb)
            else: a, ta = s.ex(e.l, w); b, tb = s.ex(e.r, ta)
            if ta != tb: fail(t, f'type_mismatch: {ta} {op} {tb}')
            if cmp:
                if ta not in SCALARS and ta not in s.enums: fail(t, f'cannot compare {ta}')
                return f'({a} {op} {b})', 'bool'
            return s.arith(t, op, a, b, ta), ta
        if k == 'name' or (k == 'field' and s.pathof(e) and not s.find(s.pathof(e).split('.')[0])):
            p = s.pathof(e)
            v = s.find(p)
            if v: return v[0], v[1]
            q = s.look(s.consts, s.ns, p)
            if q:
                it = s.consts[q]; s.cused(q); return 'c_'+cname(q), s.rt(it.ty)
            m = re.match(r'^std\.(f32|f64|u8|u16|u32|u64|i32|i64)\.(PI|TAU|HALF_PI|MAX|MIN|INFINITY|NEG_INFINITY|E)$', p)
            if m:
                return f'K_{m.group(1)}_{m.group(2)}', m.group(1)
            if '.' in p:
                a, b = p.rsplit('.', 1); q = s.look(s.enums, s.ns, a)
                if q and b in s.enums[q].vars: return f'((uint32_t){s.enums[q].vars.index(b)})', q
            if k == 'name': fail(t, f'unbound_name: {p}')
        if k == 'evar':
            if want not in s.enums or e.v not in s.enums[want].vars: fail(t, f'.{e.v} does not name a variant here')
            return f'((uint32_t){s.enums[want].vars.index(e.v)})', want
        if k == 'field':
            c, ty = s.ex(e.e, None)
            if ty not in s.structs: fail(t, f'{ty} has no field {e.f}')
            for n, ft, d in s.structs[ty].fields:
                if n == e.f: return f'{c}.{n}', s.rt(ft)
            fail(t, f'{ty} has no field {e.f}')
        if k == 'index':
            i, it = s.ex(e.i, 'u64'); s.same(t, 'u64', it, 'index'); c, ty = s.ex(e.e, None); el = s.elem(ty)
            if not el: fail(t, f'cannot index {ty}')
            m = re.search(r';(\d+)\]$', ty)
            if e.e.k == 'name' and s.look(s.consts, s.ns, e.e.n) and not s.find(e.e.n) or m: 
                return f'({c}).a[bc_({i}, {m.group(1)}, {s.tid(t)})]', el
            if s.root(e.e).k == 'call' : fail(t, 'index a named place')
            return f'({c}).p[bc_({i}, ({c}).len, {s.tid(t)})]', el
        if k == 'range':
            c, ty = s.ex(e.e, None); el = s.elem(ty); a, ta = s.ex(e.a, 'u64'); b, tb = s.ex(e.b, 'u64'); sl = f'[{el}]'
            c, _ = s.coerce(t, c, ty, sl); return f'slice_(({s.ct(sl)}), {c}, {a}, {b}, {s.tid(t)})', sl
        if k == 'move':
            c, ty = s.lval(e.e); return f'({{ {s.ct(ty)} *m_ = &{c}; {s.ct(ty)} o_ = *m_; *m_ = ({s.ct(ty)}){{0}}; o_; }})', ty
        if k == 'slit':
            q = s.look(s.structs, s.ns, e.path)
            if not q: fail(t, f'unknown struct {e.path}')
            it = s.structs[q]; have = {n: (x, ft) for n, x, ft in e.fs}; parts = []; pre = ''
            for n in have:
                if n not in [f[0] for f in it.fields]: fail(have[n][1], f'{q} has no field {n}')
            if e.base is not None:
                bc, bt = s.ex(e.base, q); s.same(t, q, bt, 'struct base'); b = s.new('b'); pre = f'{s.ct(q)} {b} = {bc}; '
            for n, ft, d in it.fields:
                r = s.rt(ft)
                if n in have:
                    if not s.iscopy(r) and have[n][0].k in ('name', 'field', 'index'): fail(have[n][1], f'field {n} would alias a non-Copy value; `move` it')
                    c, ty = s.ex(have[n][0], r); s.same(have[n][1], r, ty, f'field {n}')
                elif e.base is not None: c = f'{b}.{n}'
                elif d is not None: ns = s.ns; s.ns = it.ns; c, ty = s.ex(d, r); s.ns = ns; s.same(t, r, ty, f'default of {n}')
                else: fail(t, f'{q} is missing field {n}')
                parts.append(f'.{n} = {c}')
            r = f'(({s.ct(q)}){{{", ".join(parts)}}})'
            return (f'({{ {pre}{r}; }})' if pre else r), q
        if k == 'alit':
            if want and want.startswith('Vec<') and not e.a: return f'(({s.ct(want)}){{0,0,0}})', want
            el = s.elem(want) if want else None; cs = []
            for x in e.a:
                c, ty = s.ex(x, el); el = el or ty; s.same(x.t, el, ty, 'element'); cs.append(c)
            ty = f'[{el};{len(e.a)}]'
            if want and want.startswith('Vec<'): fail(t, 'only an empty [] builds a Vec here')
            return f'(({s.ct(ty)}){{{{{", ".join(cs)}}}}})', ty
        if k == 'rep':
            n = s.cint(e.n); el = s.elem(want) if want else None; c, el = s.ex(e.e, el); ty = f'[{el};{n}]'; r = s.new('r')
            if e.e.k == 'num' and re.sub(r'(?<!x)(f32|f64|[iu](8|16|32|64))$', '', e.e.v) in ('0','0.0'): return f'(({s.ct(ty)}){{0}})', ty
            return f'({{ {s.ct(ty)} {r}; {s.ct(el)} x_ = {c}; for (int i_=0;i_<{n};i_++) {r}.a[i_] = x_; {r}; }})', ty
        if k == 'block': return s.blockv(e, want)
        if k == 'if':
            c, ct = s.ex(e.c, 'bool'); s.same(t, 'bool', ct, 'condition')
            if e.b is None: a, ta = s.blockv(e.a, None); return f'({{ if ({c}) {a}; }})', '()'
            f = lambda b: len(b.st) == 1 and b.st[0].k == 'expr' and s.lit(b.st[0].e)
            if want is None and f(e.a) and not f(e.b): b, tb = s.blockv(e.b, want); a, ta = s.blockv(e.a, tb if tb not in ('!', '()') else None)
            else: a, ta = s.blockv(e.a, want); b, tb = s.blockv(e.b, want or (ta if ta not in ('!', '()') else None))
            if stmt or '()' in (ta, tb): 
                return f'({{ if ({c}) {a}; else {b}; }})', ('!' if ta == tb == '!' else '()')
            if ta == '!' and tb == '!': return f'({{ if ({c}) {a}; else {b}; }})', '!'
            ty = tb if ta == '!' else ta; 
            if '!' not in (ta, tb): s.same(t, ta, tb, 'else branch')
            v = s.new('i'); A = f'{a}' if ta == '!' else f'{v} = {a}'; B = f'{b}' if tb == '!' else f'{v} = {b}'
            if '!' not in (ta, tb) and len(e.a.st) == 1 and len(e.b.st) == 1: return f'({c} ? {a} : {b})', ty
            return f'({{ {s.ct(ty)} {v}; if ({c}) {A}; else {B}; {v}; }})', ty
        if k == 'match':
            c, ty = s.ex(e.e, None); m = s.new('m'); v = s.new('w'); o = ''; rt = None; first = True; wild = False; arms = []
            for pats, b in e.arms:
                cs = []
                for p in pats:
                    if p is None: cs = None; wild = True; break
                    pc, pt = s.ex(p, ty); s.same(t, ty, pt, 'pattern'); cs.append(f'{m} == {pc}')
                bc, bt = s.blockv(b, want or (rt if rt not in (None, '!') else None)); arms.append((cs, bc, bt))
                if bt not in ('!',): rt = bt if rt is None else rt
                if cs is not None and ty in s.enums: pass
            if not wild and ty not in s.enums: fail(t, 'match is not exhaustive: add `_ =>`')
            if not wild and sum(len(x[0]) for x in arms) < len(s.enums[ty].vars): fail(t, 'match is not exhaustive')
            if stmt or rt in ('()', None):
                for cs, bc, bt in arms: o += ('' if first else ' else ')+(f'if ({" || ".join(cs)}) ' if cs is not None else '')+('{ '+bc+'; }'); first = False
                return f'({{ {s.ct(ty)} {m} = {c}; {o} }})', '()' if rt else '!'
            for cs, bc, bt in arms:
                if bt != '!': s.same(t, rt, bt, 'match arm')
                o += ('' if first else ' else ')+(f'if ({" || ".join(cs)}) ' if cs is not None else '')+('{ '+(bc if bt == '!' else f'{v} = {bc}')+'; }'); first = False
            return f'({{ {s.ct(ty)} {m} = {c}; {s.ct(rt)} {v}; {o} {v}; }})', rt
        if k == 'call': return s.call(e, want)
        fail(t, f'unsupported expression {k}')
    def cused(s, q):
        if q not in s.cdone: s.cdone.append(q)
    def call(s, e, want):
        t = e.t; f = e.f; p = s.pathof(f); local = p and s.find(p.split('.')[0])
        if p and not local:
            q = s.look(s.fns, s.ns, p)
            if q: return s.callf(t, s.fns[q], e.args)
            m = re.match(r'^std\.(f32|f64)\.(\w+)$', p)
            if m and e.args: 
                if m.group(2) == 'from_bits': c, ty = s.ex(e.args[0][1], 'u32'); s.same(t, 'u32', ty); return f'from_bits_f32({c})', 'f32'
                return s.scalar(t, m.group(2), e.args[0][1], e.args[1:], m.group(1))
            if p in ('Vec.new', 'std.Vec.new'): 
                ty = 'Vec<'+s.rt(e.targ)+'>' if e.targ else want
                return f'(({s.ct(ty)}){{0,0,0}})', ty
            if p in ('Vec.with_capacity', 'Vec.filled'):
                ty = 'Vec<'+s.rt(e.targ)+'>' if e.targ else want
                if not ty: fail(t, 'write the element type')
                n, nt = s.ex(e.args[0][1], 'u64'); s.same(t, 'u64', nt); el = ty[4:-1]; v = s.new('n')
                r = f'{s.ct(ty)} {v} = {{0,0,0}}; uint64_t c{v} = {n}; {v}.p = ({s.ct(el)}*)alloc_(c{v}*sizeof({s.ct(el)})); {v}.cap = c{v}; '
                if p == 'Vec.filled':
                    x, xt = s.ex(e.args[1][1], el); s.same(t, el, xt, 'fill value'); r += f'{s.ct(el)} x{v} = {x}; for (uint64_t i_=0;i_<c{v};i_++) {v}.p[i_] = x{v}; {v}.len = c{v}; '
                return f'({{ {r}{v}; }})', ty
            if p == 'std.hot.box_new':
                ty = s.rt(e.targ); c, x = s.ex(e.args[0][1], ty); s.same(t, ty, x); v = s.new('h')
                return f'({{ {s.ct(ty)} *{v} = ({s.ct(ty)}*)alloc_(sizeof({s.ct(ty)})); *{v} = {c}; (uint64_t)(uintptr_t){v}; }})', 'u64'
            if p == 'std.hot.box_put': return '((void)0)', '()'
        if f.k != 'field': fail(t, f'unbound_name: {p}')
        rc = f.e; nm = f.f
        if s.lit(rc): fail(t, 'untyped_literal receiver')
        c, ty = s.ex(rc, None)
        if ty in s.structs or ty in s.enums:
            q = ty+'.'+nm
            if q not in s.fns: fail(t, f'dot_call: {ty} has no method {nm}')
            return s.callf(t, s.fns[q], e.args, ('', rc))
        if ty.startswith('Vec<') or ty.startswith('['):
            el = s.elem(ty); C = s.ct(el); arr = re.search(r';(\d+)\]$', ty)
            if nm == 'len': return (f'((uint64_t){arr.group(1)})' if arr else f'({c}).len'), 'u64'
            if nm == 'is_empty': return f'(({c}).len == 0)', 'bool'
            if ty.startswith('Vec<'):
                if nm == 'view_of': return s.coerce(t, c, ty, f'[{el}]')
                s.lval(rc); v = s.new('q')
                if nm == 'push':
                    x, xt = s.ex(e.args[0][1], el); s.same(t, el, xt, 'pushed value')
                    return f'({{ {s.ct(ty)} *{v} = &{c}; {C} x_ = {x}; if ({v}->len == {v}->cap) grow_((vec_*){v}, sizeof({C})); {v}->p[{v}->len++] = x_; (void)0; }})', '()'
                if nm == 'clear': return f'(void)(({c}).len = 0)', '()'
                if nm == 'truncate': n, nt = s.ex(e.args[0][1], 'u64'); return f'({{ uint64_t n_ = {n}; if (n_ < ({c}).len) ({c}).len = n_; (void)0; }})', '()'
                if nm == 'swap':
                    a, _ = s.ex(e.args[0][1], 'u64'); b, _ = s.ex(e.args[1][1], 'u64')
                    return f'({{ {s.ct(ty)} *{v} = &{c}; {C} *a_ = &{v}->p[bc_({a}, {v}->len, {s.tid(t)})], *b_ = &{v}->p[bc_({b}, {v}->len, {s.tid(t)})]; {C} x_ = *a_; *a_ = *b_; *b_ = x_; (void)0; }})', '()'
            fail(t, f'{ty} has no method {nm}')
        return s.scalar(t, nm, rc, e.args, ty)
    def scalar(s, t, nm, rc, args, ty):
        c, ty2 = s.ex(rc, ty); s.same(t, ty, ty2)
        m = re.match(r'^to_(u8|u16|u32|u64|i8|i16|i32|i64|f32|f64)$', nm)
        if m:
            to = m.group(1)
            if ty in FLOATS and to in INTS: return f'{ty}_to_{to}({c})', to
            return f'(({s.ct(to)})({c}))', to
        if nm == 'to_bits' and ty == 'f32': return f'to_bits_f32({c})', 'u32'
        A = []
        for m_, a in args:
            x, xt = s.ex(a, ty); s.same(t, ty, xt, f'argument of {nm}'); A.append(x)
        if ty in FLOATS:
            if nm in s.M1 and not A: return f'm_{nm}_{ty}({c})', ty
            if nm in s.M2 and len(A) == 1: return f'm_{nm}_{ty}({c}, {A[0]})', ty
            if nm in ('clamp', 'lerp', 'smoothstep') and len(A) == 2: return f'm_{nm}_{ty}({c}, {A[0]}, {A[1]})', ty
            if nm == 'is_finite': return f'(__builtin_isfinite({c}))', 'bool'
        elif ty in INTS and nm in ('min', 'max') and len(A) == 1:
            return f'({{ {s.ct(ty)} a_ = {c}, b_ = {A[0]}; a_ {"<" if nm=="min" else ">"} b_ ? a_ : b_; }})', ty
        fail(t, f'dot_call: {ty} has no method {nm}')
    def run(s, tests):
        s.used = set(); s.cdone = []; s.wrap = False; s.isconst = False
        for f in s.fns.values(): s.sig(f)
        bodies = {}; roots = [q for q, f in s.fns.items() if f.k == 'fn' and 'export' in f.attrs]
        allq = [q for q, f in s.fns.items() if f.k == 'fn']; uses = {}
        for q in allq: s.used = set(); bodies[q] = s.genfn(s.fns[q]); uses[q] = s.used
        tb = []
        if tests:
            for i, it in enumerate(s.tests):
                f = N('fn', it.t, ns=it.ns, name=f'test_{i}', ps=[], ret=('unit',), body=it.body, attrs={'export': [f'"test_{i}"']}); f.q = f'test_{i}'
                s.fns[f.q] = f; s.sig(f); s.used = set(); bodies[f.q] = s.genfn(f); uses[f.q] = s.used; roots.append(f.q)
        live = set(); st = list(roots)
        while st:
            q = st.pop()
            if q in live: continue
            live.add(q); st += list(uses.get(q, ()))
        cs = []; done = []
        s.f = None; s.scopes = [{}]; s.defers = []; s.tmp = 0; s.isconst = True
        i = 0
        while i < len(s.cdone):
            q = s.cdone[i]; i += 1; it = s.consts[q]; s.ns = it.ns; ty = s.rt(it.ty); c, x = s.ex(it.e, ty); s.same(it.t, ty, x, f'const {q}')
            if ty.startswith('['): cs.append(f'static const {s.ct(ty)} c_{cname(q)} = {c[c.index("{"):-1]};')
            else: cs.append(f'#define c_{cname(q)} ({c})')
        s.isconst = False
        fw = [f'typedef struct T_{cname(q)} T_{cname(q)};' for q in s.structs]
        ext = []; exps = []
        for q in live:
            f = s.fns[q]
            if f.k == 'efn':
                ps = ', '.join(f"{s.ct(r)} {'*' if bp else ''}p_{n}" for n, r, m, bp in f.cps) or 'void'
                ext.append(f'__attribute__((import_module("env"), import_name("{f.sym}"))) {s.ct(f.r)} {f.sym}({ps});')
        protos = [('static inline ' if 'inline' in s.fns[q].attrs else 'static ')+s.proto(s.fns[q])+';' for q in live if s.fns[q].k == 'fn']
        for q in roots:
            f = s.fns[q]; sym = f.attrs['export'][0].strip('"'); ps = []; cs2 = []
            for n, r, m, bp in f.cps:
                if r.startswith('['): el = s.ct(r[1:-1]); ps += [f'{el} *{n}', f'size_t {n}_n']; cs2.append(f'({s.ct(r)}){{{n}, {n}_n}}')
                else: ps.append(f'{s.ct(r)} {n}'); cs2.append(n)
            exps.append(f'__attribute__((export_name("{sym}"))) {s.ct(f.r)} {sym}({", ".join(ps) or "void"}) {{ {"" if f.r=="()" else "return "}f_{cname(q)}({", ".join(cs2)}); }}')
        defs = [bodies[q] for q in bodies if q in live]
        rt = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rt.h')).read()
        dead = [q for q in allq if q not in live]
        return '\n'.join([rt]+fw+[x[1] for x in s.types]+ext+cs+protos+defs+exps), dead

def main():
    a = sys.argv[1:]; tests = '--test' in a; a = [x for x in a if x != '--test']; keep = None
    if '--keep-c' in a: i = a.index('--keep-c'); keep = a[i+1]; del a[i:i+2]
    out = a[0]; srcs = []
    for x in a[1:]:
        srcs += [os.path.join(x, f) for f in sorted(os.listdir(x)) if f.endswith('.blood') and f != 'package.blood'] if os.path.isdir(x) else [x]
    if not tests: srcs = [f for f in srcs if not f.endswith('_tests.blood')]
    c = Comp()
    try:
        for f in srcs: FILES.append(os.path.relpath(f)); c.collect(Parser(lex(open(f).read(), len(FILES)-1, f)).file())
        src, dead = c.run(tests)
    except Err as e: print('bloodlite:', e, file=sys.stderr); sys.exit(1)
    if dead: print('bloodlite: unused:', ' '.join(dead), file=sys.stderr)
    cf = keep or tempfile.mktemp('.c'); open(cf, 'w').write(src)
    cmd = ['clang', '--target=wasm32', '-O3', '-msimd128', '-mbulk-memory', '-ffp-contract=off', '-fno-strict-aliasing', '-nostdlib', '-ffreestanding', '-std=gnu17', '-w', '-Wl,--no-entry', '-Wl,-z,stack-size=1048576', '-Wl,--export=blood_last_trap_code', '-Wl,--export=blood_alloc', '-Wl,--export=blood_free', '-Wl,--export-memory', '-Wl,--initial-memory=67108864', '-Wl,--max-memory=4294967296', '-o', out, cf]
    r = subprocess.run(cmd)
    if r.returncode: sys.exit(1)
    if tests: print('\n'.join(f'{i}\t{t.name}' for i, t in enumerate(c.tests)))
    else: print(f'{out}: {os.path.getsize(out)} bytes; files: '+' '.join(f'{i}={os.path.basename(f)}' for i, f in enumerate(FILES)))
main()
