import * as THREE from 'three';

/*
 * Without a GPU, plants and loose rocks are drawn from pictures of themselves (see src/lite/engine).
 * The game still plants them exactly as it always does; only what stands in each pool is different:
 * an empty geometry that names the picture. soft.js reads the pools and sends them to the renderer.
 */
export const lite = { on: false, kinds: null };

const geos = new Map();
export const plain = new THREE.MeshBasicMaterial();
/** An empty geometry standing for one kind of plant or rock. o: { far, soft, shadow, tint } */
export function sprite(name, o = {}) {
  let g = geos.get(name);
  if (!g) { g = new THREE.BufferGeometry(); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1); g.dispose = () => {}; geos.set(name, g); }
  g.userData.sprite = name;
  Object.assign(g.userData, o);
  return g;
}
export const size = (name) => lite.kinds[name].size;
export const names = (start) => Object.keys(lite.kinds).filter((k) => k.startsWith(start)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

/** FarTrees (world/conifers.js) with its instances already as the renderer wants them. */
export class LiteTrees {
  constructor(name, cap) {
    this.cap = cap; this.n = 0; this.data = new Float32Array(1000 * 10);
    this.mesh = new THREE.Object3D();
    this.mesh.userData.trees = this;
    this.name = name; this.version = 0;
  }
  begin() { this.n = 0; }
  put(x, y, z, w, h, rot, r, g, b) {
    if (this.n >= this.cap) return;
    let o = this.n++ * 10;
    if (o >= this.data.length) { const d = new Float32Array(Math.min(this.cap * 10, this.data.length * 2)); d.set(this.data); this.data = d; }
    const D = this.data;
    D[o] = x; D[o + 1] = y; D[o + 2] = z; D[o + 3] = Math.cos(rot); D[o + 4] = Math.sin(rot); D[o + 5] = w; D[o + 6] = h; D[o + 7] = r; D[o + 8] = g; D[o + 9] = b;
  }
  end() { this.version++; }
}
