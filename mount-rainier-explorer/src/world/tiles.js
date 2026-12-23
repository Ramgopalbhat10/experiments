import * as THREE from 'three';
import { work } from '../core/work.js';

/*
 * Ground cover in square tiles. Each tile's plants are laid out once, in static
 * buffers, and the tile is culled as a whole: only what is in front of the
 * camera is drawn, and walking never refills what is already standing. Fading
 * in and out with distance happens in the vertex shader (see `reachGLSL`).
 */
export class TileSet {
  /**
   * size    tile edge (m)
   * reach   build tiles this close to the hiker (m)
   * kinds   [{ geo, mat, lods?: [{ at, geo }] }]: from `at` metres on, a tile switches to that geometry
   * shadow  these cast one (and may be long: they get a wider cull margin)
   * build   function*(tx, tz): yields between slices, returns per kind { m, c, n } (matrices, colours, count) or null
   */
  constructor(group, { size, reach, kinds, build, height = 1.5, shadow = false }) {
    Object.assign(this, { group, size, reach, kinds, build, height, shadow });
    this.tiles = new Map();
    this.last = new THREE.Vector2(1e9, 1e9);
    this.queue = [];
    this.job = null;
    this.fresh = true;
  }

  /** Forget everything (season or quality changed); the next update fills in at once. */
  clear() {
    for (const t of this.tiles.values()) this._drop(t);
    this.tiles.clear();
    this.queue.length = 0;
    this.job = null;
    this.last.set(1e9, 1e9);
    this.fresh = true;
  }

  _drop(t) { for (const m of t.meshes) if (m) { this.group.remove(m); m.dispose(); } }

  _dist(tx, tz, fx, fz) {
    const s = this.size, dx = Math.max(tx * s - fx, 0, fx - (tx + 1) * s), dz = Math.max(tz * s - fz, 0, fz - (tz + 1) * s);
    return Math.hypot(dx, dz);
  }

  update(focus) {
    const s = this.size, fx = focus.x, fz = focus.z, moved = Math.hypot(fx - this.last.x, fz - this.last.y);
    const sync = this.fresh || moved > this.reach;
    if (moved > Math.min(4, s * 0.2)) {
      this.last.set(fx, fz);
      const cr = Math.ceil((this.reach + s) / s), cx = Math.floor(fx / s), cz = Math.floor(fz / s);
      this.queue.length = 0;
      for (let dz = -cr; dz <= cr; dz++) for (let dx = -cr; dx <= cr; dx++) {
        const tx = cx + dx, tz = cz + dz, d = this._dist(tx, tz, fx, fz);
        if (d < this.reach && !this.tiles.has(`${tx},${tz}`)) this.queue.push([d, tx, tz]);
      }
      this.queue.sort((a, b) => b[0] - a[0]);   // nearest last: popped first
      for (const [k, t] of this.tiles) {
        const d = this._dist(t.tx, t.tz, fx, fz);
        if (d > this.reach + s * 0.75) { this._drop(t); this.tiles.delete(k); continue; }
        this._lod(t, d);
      }
    }
    while (this.job || this.queue.length) {
      if (!sync && !work.more()) return;
      if (!this.job) {
        const [, tx, tz] = this.queue.pop();
        if (this.tiles.has(`${tx},${tz}`)) continue;
        this.job = { tx, tz, it: this.build(tx, tz) };
      }
      const r = this.job.it.next();
      if (r.done) { this._place(this.job.tx, this.job.tz, r.value, this._dist(this.job.tx, this.job.tz, fx, fz)); this.job = null; }
    }
    this.fresh = false;
  }

  _lod(t, d) {
    t.meshes.forEach((m, i) => {
      if (!m) return;
      // nearest first, and before the trees and the ground: what they hide is never shaded
      m.renderOrder = Math.min(-1, Math.floor(d / 6) - 20);
      const k = this.kinds[i];
      let g = k.geo;
      if (k.lods) for (const l of k.lods) if (d >= l.at) g = l.geo;
      if (m.geometry !== g) m.geometry = g;
    });
  }

  _place(tx, tz, parts, d) {
    const s = this.size;
    const t = { tx, tz, meshes: this.kinds.map((k, i) => {
      const p = parts[i];
      if (!p || !p.n) return null;
      const m = new THREE.InstancedMesh(k.geo, k.mat, 0);
      m.instanceMatrix = new THREE.InstancedBufferAttribute(p.m.length > p.n * 16 ? p.m.slice(0, p.n * 16) : p.m, 16);
      if (p.c) m.instanceColor = new THREE.InstancedBufferAttribute(p.c.length > p.n * 3 ? p.c.slice(0, p.n * 3) : p.c, 3);
      m.count = p.n;
      let y0 = Infinity, y1 = -Infinity;
      for (let o = 13; o < p.n * 16; o += 16) { const y = p.m[o]; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      y1 += this.height;
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3((tx + 0.5) * s, (y0 + y1) / 2, (tz + 0.5) * s), Math.hypot(s * 0.7072 + (this.shadow ? 10 : 0.8), (y1 - y0) / 2));
      m.receiveShadow = true;
      m.castShadow = this.shadow;
      m.matrixAutoUpdate = false;
      m.userData.span = this.span;
      this.group.add(m);
      return m;
    }) };
    this.tiles.set(`${tx},${tz}`, t);
    this._lod(t, d);
  }
}

/** GLSL for a plant's vertex hook: stand between two distances from the hiker, growing in and out at the edges. */
export const reachGLSL = /* glsl */ `
  {
    float fd_ = distance(instanceMatrix[3].xz, uFocus.xz);
    transformed *= fd_ > uReach.y || fd_ < uReach.x ? 0.0
      : smoothstep(uReach.y, uReach.y * uReach.z, fd_) * (uReach.x > 0.0 ? 0.4 + 0.6 * smoothstep(uReach.x, uReach.x * 1.2, fd_) : 1.0);
  }`;
