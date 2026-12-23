/*
 * What a mesh hands the vertex stage on the WebGPU renderer, looked up by name so that every mesh of
 * a material shares one shader: its geometry's attributes and, for an instanced mesh, its own
 * matrices (four columns, 'instanceMatrix0'..'3') and colours. WebGPU promises only eight vertex
 * buffers, so when there would be more the geometry's last few share one.
 */
import * as THREE from 'three';

const twins = new WeakMap(), packed = new WeakMap();

/** GPU-side copy of a mesh's instanceMatrix or instanceColor, laid out as WebGPU wants it (the same array). */
function twinOf(from, matrix) {
  let t = twins.get(from);
  if (!t) {
    const buffer = matrix ? new THREE.InstancedInterleavedBuffer(from.array, 16, 1) : new THREE.InstancedBufferAttribute(from.array, 3);
    twins.set(from, t = { buffer, views: matrix ? [0, 4, 8, 12].map((o) => new THREE.InterleavedBufferAttribute(buffer, 4, o)) : [buffer] });
    buffer.version = from.version;
  }
  return t;
}

export function find(object, geometry, name) {
  if (object.isInstancedMesh) {
    const m = /^instanceMatrix(\d)$/.exec(name);
    if (m) return twinOf(object.instanceMatrix, true).views[m[1]];
    if (name === 'instanceColor') return object.instanceColor ? twinOf(object.instanceColor, false).views[0] : undefined;
  }
  return geometry.getAttribute(name);
}

/** The geometry's attributes `names` in one buffer. */
function pack(geometry, names) {
  if (!packed.has(geometry)) packed.set(geometry, {});
  const store = packed.get(geometry), key = names.join();
  if (store[key]) return store[key];
  const from = names.map((n) => geometry.attributes[n]), stride = from.reduce((s, a) => s + a.itemSize, 0), data = new Float32Array(from[0].count * stride);
  for (let i = 0, o = 0; i < from[0].count; i++) for (const a of from) for (let k = 0; k < a.itemSize; k++) data[o++] = a.getComponent(i, k);
  const buffer = new THREE.InterleavedBuffer(data, stride);
  let at = 0;
  return (store[key] = from.map((a) => { const v = new THREE.InterleavedBufferAttribute(buffer, a.itemSize, at); at += a.itemSize; return v; }));
}

export function vertexBuffers(renderer) {
  const { backend, _objects: objects, _attributes: attributes } = renderer, utils = backend.attributeUtils;

  const drawn = new WeakMap();      // object -> its render objects, and which instance arrays they were set up with
  let taught = false;
  const create = objects.createRenderObject.bind(objects);
  objects.createRenderObject = (...a) => {
    const o = create(...a);
    if (!taught) { taught = true; teach(Object.getPrototypeOf(o)); }
    if (o.object.isInstancedMesh) {
      if (!drawn.has(o.object)) {
        drawn.set(o.object, { list: new Set(), matrix: o.object.instanceMatrix, color: o.object.instanceColor });
        o.object.addEventListener('dispose', () => free(o.object));
      }
      const { list } = drawn.get(o.object), done = o.onDispose;
      list.add(o);
      o.onDispose = () => { list.delete(o); done(); };
    }
    return o;
  };
  const free = (mesh) => { for (const from of [mesh.instanceMatrix, mesh.instanceColor]) if (from && twins.has(from)) { twins.get(from).views.forEach((v) => attributes.delete(v)); twins.delete(from); } };

  function teach(proto) {
    const own = proto.getAttributes;
    proto.getAttributes = function () {
      if (this.material.isNodeMaterial) return own.call(this);
      if (this.attributes) return this.attributes;
      const { object, geometry } = this, names = this.getNodeBuilderState().nodeAttributes.map((n) => n.name), list = names.map((n) => find(object, geometry, n));
      const buffers = new Set(list.map((a) => a.data || a)), over = buffers.size - 8;
      if (over > 0) {
        const mine = names.filter((n, i) => list[i] === geometry.attributes[n] && !list[i].data && !list[i].isInstancedBufferAttribute && n !== 'skinIndex').slice(-1 - over);
        pack(geometry, mine).forEach((v, i) => { list[names.indexOf(mine[i])] = v; });
      }
      this.attributesId = {};
      for (const n of names) if (geometry.attributes[n]) this.attributesId[n] = geometry.attributes[n].data?.uuid ?? geometry.attributes[n].id;
      this.vertexBuffers = [...new Set(list.map((a) => a.data || a))];
      return (this.attributes = list);
    };
  }

  // a buffer several attributes look into goes up once, and is forgotten once it is gone
  const update = utils.updateAttribute.bind(utils);
  utils.updateAttribute = (a) => {
    const b = utils._getBufferAttribute(a), d = backend.get(b);
    if (b !== a && d.sent === b.version) return;
    d.sent = b.version;
    update(a);
  };
  utils.destroyAttribute = (a) => {
    const b = utils._getBufferAttribute(a);
    backend.get(b).buffer?.destroy();
    backend.delete(b);
    if (b !== a) backend.delete(a);
  };

  /** Before an instanced mesh is drawn: pass on what changed in its matrices and colours. */
  return (mesh) => {
    const d = drawn.get(mesh);
    if (d && (d.matrix !== mesh.instanceMatrix || d.color !== mesh.instanceColor)) {
      d.matrix = mesh.instanceMatrix; d.color = mesh.instanceColor;
      for (const o of d.list) o.attributes = null;
    }
    for (const from of [mesh.instanceMatrix, mesh.instanceColor]) {
      const to = from && twins.get(from)?.buffer;
      if (!to || to.version === from.version) continue;
      to.clearUpdateRanges();
      to.updateRanges.push(...from.updateRanges);
      from.clearUpdateRanges();
      to.version = from.version;
    }
  };
}
