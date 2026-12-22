import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lambert } from './materials.js';
import { hash2, mulberry32, smoothstep } from '../core/noise.js';

/*
 * Footbridges wherever a mapped trail runs across a river: a pair of hewn logs
 * with planks and a rail over the smaller ones, and a suspension bridge on
 * timber towers over the wide glacial beds, like the ones to the Grove of the
 * Patriarchs and across the Carbon. Each is built when the hiker comes near.
 */

const CELL = 64, REACH = 900, WIDE = 1.5;

export class Footbridges {
  constructor(hf, paths, atmo, lakes) {
    this.version = 0;
    this.hf = hf;
    this.lakes = lakes;
    this.group = new THREE.Group();
    this.group.name = 'footbridges';
    this.list = [];
    this.grid = new Map();
    this.mat = lambert(atmo, { vertexColors: true }, {
      key: 'footbridge',
      vertexPars: 'attribute vec3 aGrain; varying vec3 vGrain;', vertexBegin: 'vGrain = aGrain;',
      fragmentPars: 'varying vec3 vGrain; uniform float uSeason;',
      // grain and checks run along each timber; weathered silver on top, damp and dark below
      colorFragment: `{
        float g_ = vnoise(vec2(vGrain.x * 1.7, vGrain.y * 42.0)) * 0.55 + vnoise(vec2(vGrain.x * 5.0 + 9.0, vGrain.y * 110.0)) * 0.45;
        float ck_ = smoothstep(0.8, 0.95, vnoise(vec2(vGrain.x * 0.8 + 3.0, vGrain.y * 26.0)));
        diffuseColor.rgb *= (0.55 + 0.8 * g_) * (1.0 - 0.6 * ck_);
        vec3 wn_ = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.36))) * 1.12, 0.55 * smoothstep(0.3, 0.9, abs(wn_.y)));
        if (uSeason > 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.81, 0.87), smoothstep(0.6, 0.9, wn_.y) * smoothstep(480.0, 860.0, vWorldPos.y) * 0.95);
      }`,
    });
    for (const pts of this._chains(paths.lines.filter((l) => l.type === 'trail'))) this._scan({ pts });
    // (a piece whose joined-up run was turned down may still deserve a bridge of its own)
    for (const ln of paths.lines) if (ln.type === 'trail') this._scan(ln);
  }

  /** The map cuts trails into pieces, often in mid-river: join the ones that carry straight on. */
  _chains(lines) {
    const ends = new Map(), key = (x, z) => `${Math.round(x)},${Math.round(z)}`, used = new Set();
    const add = (k, v) => { if (!ends.has(k)) ends.set(k, []); ends.get(k).push(v); };
    lines.forEach((l, i) => { const p = l.pts, n = p.length; add(key(p[0], p[1]), [i, 0]); add(key(p[n - 2], p[n - 1]), [i, 1]); });
    const dirAt = (p, i, j) => { const dx = p[j] - p[i], dz = p[j + 1] - p[i + 1], L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; };
    const grow = (p) => {
      for (let guard = 0; guard < 40; guard++) {
        const n = p.length, d = dirAt(p, n - 4, n - 2);
        let best = null, bs = 0.75;
        for (const [i, at] of ends.get(key(p[n - 2], p[n - 1])) || []) {
          if (used.has(i)) continue;
          const q = lines[i].pts, m = q.length, e = at ? dirAt(q, m - 2, m - 4) : dirAt(q, 0, 2), s = d[0] * e[0] + d[1] * e[1];
          if (s > bs) { bs = s; best = [i, at]; }
        }
        if (!best) break;
        used.add(best[0]);
        const q = Array.from(lines[best[0]].pts);
        if (best[1]) for (let a = q.length - 4; a >= 0; a -= 2) p.push(q[a], q[a + 1]);
        else p.push(...q.slice(2));
      }
      return p;
    };
    const flip = (p) => { const o = []; for (let a = p.length - 2; a >= 0; a -= 2) o.push(p[a], p[a + 1]); return o; };
    const out = [];
    lines.forEach((l, i) => { if (used.has(i) || l.pts.length < 4) return; used.add(i); out.push(flip(grow(flip(grow(Array.from(l.pts)))))); });
    return out;
  }

  _scan(ln) {
    const p = ln.pts, hf = this.hf;
    let run = null;
    const end = () => { if (run && run.len >= 5) this._add(run); run = null; };
    for (let i = 0; i < p.length - 2; i += 2) {
      const x = p[i], z = p[i + 1], dx = p[i + 2] - x, dz = p[i + 3] - z, L = Math.hypot(dx, dz);
      for (let s = 0; s < L; s += 1.5) {
        const a = x + dx * s / L, b = z + dz * s / L;
        if (hf.waterAt(a, b) > 0.42 && !hf.patches.some((q) => a > q.x0 && a < q.x1 && b > q.z0 && b < q.z1)) {
          run = run || { x0: a, z0: b, len: 0 };
          run.len += 1.5; run.x1 = a; run.z1 = b;
        } else end();
      }
    }
    end();
  }

  _add({ x0, z0, x1, z1, len }) {
    const hf = this.hf, d = Math.hypot(x1 - x0, z1 - z0);
    if (d < 4 || d > 95 || d < len * 0.88) return;
    const tx = (x1 - x0) / d, tz = (z1 - z0) / d, mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    // the river has to go on to both sides: a trail that only follows the bank needs no bridge
    if (d > 14 && Math.min(hf.waterAt(mx - tz * 13, mz + tx * 13), hf.waterAt(mx + tz * 13, mz - tx * 13)) < 0.35) return;
    const pad = 3, L = d + pad * 2, ax = x0 - tx * pad, az = z0 - tz * pad;
    const e0 = hf.heightAt(ax, az), e1 = hf.heightAt(ax + tx * L, az + tz * L);
    if (Math.abs(e1 - e0) > L * 0.22 + 0.8) return;
    // none past the edge of the playable map
    const lim = hf.half - 310;
    for (const s of [-5, L + 5]) if (Math.abs(ax + tx * s) > lim || Math.abs(az + tz * s) > lim) return;
    // nor out into a lake
    for (let s = -4; s <= L + 4; s += 2) if (this.lakes.levelAt(ax + tx * s, az + tz * s) !== null) return;
    const b = { ax, az, tx, tz, L, e0, e1, long: L > 24, mesh: null, mx, mz };
    // never dip into the bed on the way over
    b.rise = b.long ? 1.7 : 1.05;
    for (let s = 5; s < L - 5; s += 2) b.rise = Math.max(b.rise, hf.heightAt(ax + tx * s, az + tz * s) + 0.7 - (e0 + (e1 - e0) * s / L) + (b.long ? 0.5 : 0));
    if (b.rise > 3.2) return;
    // where two trails meet at the water one bridge serves both: overlapping decks would make a step
    for (let s = -3; s <= L + 3; s += 0.5) if (this.deckAt(ax + tx * s, az + tz * s, WIDE + 0.5) !== null) return;
    this.list.push(b);
    const r = L / 2 + 8;
    for (let j = Math.floor((mz - r) / CELL); j <= Math.floor((mz + r) / CELL); j++) for (let i = Math.floor((mx - r) / CELL); i <= Math.floor((mx + r) / CELL); i++) { const k = `${i},${j}`; if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(b); }
  }

  _y(b, s) {
    const t = s / b.L, ramp = Math.min(b.L * 0.4, 2.2 + b.rise * 1.6);
    return b.e0 + (b.e1 - b.e0) * t + 0.06 + b.rise * smoothstep(0, ramp, s) * smoothstep(0, ramp, b.L - s) - (b.long ? 0.45 * 4 * t * (1 - t) : 0);
  }

  /** Deck height at (x, z), or null off any bridge. `side` widens the test (for clearing the trail under it). */
  deckAt(x, z, side = 0) {
    const l = this.grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
    if (!l) return null;
    for (const b of l) {
      const s = (x - b.ax) * b.tx + (z - b.az) * b.tz, d = Math.abs((z - b.az) * b.tx - (x - b.ax) * b.tz);
      if (s >= 0 && s <= b.L && d <= WIDE / 2 + 0.1 + side) return this._y(b, s);
    }
    return null;
  }

  _build(b) {
    const parts = [], rnd = mulberry32(hash2(Math.round(b.ax), Math.round(b.az))), c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
    const paint = (g, base, along) => {
      const g2 = g.index ? g.toNonIndexed() : g, P = g2.attributes.position, n = P.count, C = new Float32Array(n * 3), G = new Float32Array(n * 3), o = rnd() * 50, v = 0.8 + rnd() * 0.4;
      c.setRGB(base[0] * v, base[1] * v, base[2] * v);
      for (let i = 0; i < n; i++) { c.toArray(C, i * 3); G[i * 3] = [P.getX(i), P.getY(i), P.getZ(i)][along] + o; G[i * 3 + 1] = (along === 0 ? P.getY(i) + P.getZ(i) : along === 1 ? P.getX(i) + P.getZ(i) : P.getX(i) + P.getY(i)) + o; }
      g2.setAttribute('color', new THREE.BufferAttribute(C, 3)); g2.setAttribute('aGrain', new THREE.BufferAttribute(G, 3)); g2.deleteAttribute('uv');
      return g2;
    };
    const WOOD = [0.19, 0.145, 0.1], LOG = [0.15, 0.11, 0.075], WIRE = [0.05, 0.05, 0.052];
    const v0 = new THREE.Vector3(), q = new THREE.Quaternion();
    const beam = (p, r, R0, R1, col, seg = 8) => {
      const A = new THREE.Vector3(...p), B = new THREE.Vector3(...r), L = A.distanceTo(B), g = paint(new THREE.CylinderGeometry(R1, R0, L, seg), col, 1);
      parts.push(g.applyQuaternion(q.setFromUnitVectors(up, v0.subVectors(B, A).normalize())).translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2));
    };
    const Y = (s) => this._y(b, s) - b.e0, L = b.L, N = Math.floor(L / 0.19);   // local frame: x along, y up from the first bank, z across
    for (let i = 0; i < N; i++) {
      const s = (i + 0.5) * L / N, slope = (Y(Math.min(L, s + 0.2)) - Y(Math.max(0, s - 0.2))) / 0.4;
      parts.push(paint(new THREE.BoxGeometry(0.172, 0.05, WIDE + (rnd() - 0.5) * 0.08), WOOD, 2).rotateZ(Math.atan(slope) + (rnd() - 0.5) * 0.012).rotateY((rnd() - 0.5) * 0.02).translate(s, Y(s) - 0.025 + (rnd() - 0.5) * 0.008, 0));
    }
    const ground = (s, z) => this.hf.heightAt(b.ax + b.tx * s - b.tz * z, b.az + b.tz * s + b.tx * z) - b.e0;
    const chain = (f, z, r0, col, st = 2) => { const n = Math.max(2, Math.round(L / st)); for (let i = 0; i < n; i++) beam([i * L / n, f(i * L / n), z], [(i + 1) * L / n, f((i + 1) * L / n), z], r0, r0, col, 6); };
    if (b.long) {
      const T = 2.6, H = 3.4, sag = (s) => { const t = (s - T) / (L - 2 * T), m = Math.min(1, Math.max(0, t)); return Y(s) + 1.02 + (H - 1.02) * (1 - 4 * m * (1 - m)) ** 2; };
      for (const z of [-1, 1]) {
        const w = z * (WIDE / 2 + 0.06);
        chain((s) => Y(s) - 0.13, z * 0.55, 0.055, LOG);
        chain((s) => Y(s) + 1.0, w, 0.014, WIRE);
        chain((s) => Y(s) + 0.5, w, 0.009, WIRE);
        const n = Math.round((L - 2 * T) / 1.6), at = (i) => T + (L - 2 * T) * i / n;
        for (let i = 0; i < n; i++) beam([at(i), sag(at(i)), w * 1.03], [at(i + 1), sag(at(i + 1)), w * 1.03], 0.024, 0.024, WIRE, 6);
        for (let i = 1; i < n; i++) beam([at(i), Y(at(i)) - 0.1, w], [at(i), sag(at(i)), w * 1.03], 0.009, 0.009, WIRE, 4);
        for (const [s, o] of [[T, -4.5], [L - T, 4.5]]) {
          // tower leg, and the cable run back to its anchor in the bank
          beam([s, ground(s, w * 1.25) - 0.6, w * 1.35], [s, Y(s) + H + 0.25, w * 1.1], 0.19, 0.15, LOG, 10);
          beam([s, Y(s) + H, w * 1.03], [s + o, ground(s + o, w * 1.5) - 0.1, w * 1.5], 0.024, 0.024, WIRE, 6);
        }
      }
      for (const s of [T, L - T]) {
        beam([s, Y(s) + H - 0.05, -WIDE * 0.75], [s, Y(s) + H - 0.05, WIDE * 0.75], 0.13, 0.12, LOG, 10);
        beam([s, Y(s) - 0.25, -WIDE * 0.8], [s, Y(s) - 0.25, WIDE * 0.8], 0.14, 0.13, LOG, 10);
        beam([s, Y(s) + H - 0.75, -WIDE * 0.62], [s, Y(s) + H - 0.1, -WIDE * 0.2], 0.06, 0.06, LOG); beam([s, Y(s) + H - 0.75, WIDE * 0.62], [s, Y(s) + H - 0.1, WIDE * 0.2], 0.06, 0.06, LOG);
      }
    } else {
      for (const z of [-1, 1]) {
        chain((s) => Y(s) - 0.29, z * 0.5, 0.22, LOG, 2.2);
        const w = z * (WIDE / 2 - 0.02), n = Math.max(2, Math.round(L / 2.3)), top = [];
        for (let i = 0; i <= n; i++) { const s = 0.4 + (L - 0.8) * i / n; beam([s, Y(s) - 0.3, w], [s, Y(s) + 1.02, w * 1.02], 0.07, 0.06, LOG); top.push([s, Y(s) + 1.0, w * 1.02]); }
        for (let i = 0; i < n; i++) { beam(top[i], top[i + 1], 0.065, 0.06, LOG); beam([top[i][0], top[i][1] - 0.48, w], [top[i + 1][0], top[i + 1][1] - 0.48, w], 0.045, 0.042, LOG); }
      }
      // log cribs on the banks
      for (const s of [1.6, L - 1.6]) for (let k = 0; k < 4; k++) { const y = Y(s) - 0.62 - k * 0.3; if (y > ground(s, 0) - 0.4) beam([s + (k % 2) * 0.1, y, -1.05], [s + (k % 2) * 0.1, y, 1.05], 0.16, 0.15, LOG, 9); }
    }
    const g = mergeGeometries(parts);
    parts.forEach((p) => p.dispose());
    const m = new THREE.Mesh(g, this.mat);
    m.position.set(b.ax, b.e0, b.az);
    m.rotation.y = -Math.atan2(b.tz, b.tx);
    m.castShadow = m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  update(focus) {
    for (const b of this.list) {
      const near = Math.hypot(b.mx - focus.x, b.mz - focus.z) < REACH;
      if (near && !b.mesh) { b.mesh = this._build(b); this.version++; }
      if (b.mesh) b.mesh.visible = near;
    }
  }
}
