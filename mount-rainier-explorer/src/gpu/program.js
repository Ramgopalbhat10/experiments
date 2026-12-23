/*
 * The game's GLSL materials on three.js's WebGPU renderer.
 *
 * WebGPURenderer asks its library for a node version of every material it meets. adopt() answers
 * with a GLSLMaterial: it puts together the same GLSL program WebGLRenderer would have compiled
 * (chunks, defines, the hooks a material patches in through onBeforeCompile), translates it to WGSL,
 * and ties its uniforms, textures, attributes and varyings to nodes. The classes that make the
 * materials neither know nor care which renderer they are on.
 *
 * Drawing into a texture is done upside down, by flipping clip space. WebGPU's rows start at the
 * top and GL's at the bottom, so this leaves every target laid out as GL would have left it, and
 * shaders that look things up by gl_FragCoord or by a screen position read the right place.
 *
 * Instanced meshes, three's own material slots (map, normalMap, alphaTest) and shadow maps (gpu/shadows.js) work
 * as WebGLRenderer has them.
 */
import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import { attribute, bufferAttribute, instancedBufferAttribute, outputStruct, texture, texture3D, uniform, uniformArray, varyingProperty, vec2, vec3 } from 'three/tsl';
import { mapOf, shadowMaps } from './shadows.js';
import { SPECIAL, emit, parse, preprocess, reach } from './glsl2wgsl.js';

const EYE = 'uniform mat4 viewMatrix; uniform vec3 cameraPosition; uniform bool isOrthographic;\n';
const VERTEX = `${EYE}uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix; uniform mat3 normalMatrix;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;
#ifdef USE_INSTANCING
attribute mat4 instanceMatrix;
#endif
#ifdef USE_INSTANCING_COLOR
attribute vec3 instanceColor;
#endif
#ifdef USE_COLOR
attribute vec3 color;
#endif
#ifdef USE_SKINNING
attribute vec4 skinIndex; attribute vec4 skinWeight;
#endif
`;
const FRAGMENT = `${EYE}vec4 linearToOutputTexel(vec4 value) { return value; }\n`;   // the grade does the conversion itself

const includes = (s) => s.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (all, name) => {
  if (THREE.ShaderChunk[name] === undefined) throw new Error(`no shader chunk ${name}`);
  return includes(THREE.ShaderChunk[name]);
});
const unroll = (s) => s.replace(/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g,
  (all, a, b, body) => Array.from({ length: Math.max(0, b - a) }, (_, k) => body.replace(/\[\s*i\s*\]/g, `[ ${+a + k} ]`).replace(/UNROLLED_LOOP_INDEX/g, +a + k)).join(''));

const lightsOf = (lights, shadows) => ({
  // (those that cast come first, as WebGLRenderer has them)
  dir: lights.filter((l) => l.isDirectionalLight).sort((a, b) => b.castShadow - a.castShadow),
  dirShadow: shadows ? lights.filter((l) => l.isDirectionalLight && l.castShadow) : [], hemi: lights.filter((l) => l.isHemisphereLight),
  point: lights.filter((l) => l.isPointLight), spot: lights.filter((l) => l.isSpotLight),
});
const countLights = (s, n) => s
  .replace(/NUM_DIR_LIGHT_SHADOWS/g, n.dirShadow.length)
  .replace(/NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS|NUM_SPOT_LIGHT_SHADOWS|NUM_POINT_LIGHT_SHADOWS|NUM_SUN_LIGHT_SHADOWS|NUM_SPOT_LIGHT_MAPS|NUM_SPOT_LIGHT_COORDS|NUM_RECT_AREA_LIGHTS|NUM_SUN_LIGHTS/g, 0).replace(/NUM_CLIPPING_PLANES|UNION_CLIPPING_PLANES/g, n.clip)
  .replace(/NUM_DIR_LIGHTS/g, n.dir.length).replace(/NUM_HEMI_LIGHTS/g, n.hemi.length)
  .replace(/NUM_POINT_LIGHTS/g, n.point.length).replace(/NUM_SPOT_LIGHTS/g, n.spot.length);

/** three's texture slots, and what its shaders call them. */
const MAPS = { map: 'MAP', alphaMap: 'ALPHAMAP', bumpMap: 'BUMPMAP', normalMap: 'NORMALMAP', emissiveMap: 'EMISSIVEMAP', roughnessMap: 'ROUGHNESSMAP', metalnessMap: 'METALNESSMAP',
  clearcoatMap: 'CLEARCOATMAP', clearcoatNormalMap: 'CLEARCOAT_NORMALMAP', clearcoatRoughnessMap: 'CLEARCOAT_ROUGHNESSMAP' };
/** What a metal or a lens reflects: a PMREMGenerator atlas. (userData, because three rebuilds every material when scene.environment changes.) */
const surroundings = (material, scene) => material.envMap || scene.userData.environment || scene.environment || null;

/** The finished GLSL of a material, and the uniform objects it reads. */
function source(material, lights, { object, geometry, renderer, scene }) {
  let shader;
  if (material.isShaderMaterial) shader = { uniforms: material.uniforms, vertexShader: material.vertexShader, fragmentShader: material.fragmentShader };
  else {
    const lib = THREE.ShaderLib[material.isMeshLambertMaterial ? 'lambert' : material.isMeshBasicMaterial ? 'basic' : material.isMeshDepthMaterial ? 'depth' : material.isMeshStandardMaterial ? 'physical' : ''];
    if (!lib) return null;
    shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  }
  material.onBeforeCompile(shader, null);
  const defines = { ...(material.defines || {}) };
  lights.clip = !material.isShaderMaterial || material.clipping ? renderer.clippingPlanes?.length || 0 : 0;
  if (renderer.reversedDepthBuffer) defines.USE_REVERSED_DEPTH_BUFFER = '';
  if (geometry?.attributes.normal) defines.HAS_NORMAL = '';
  if (object?.isInstancedMesh) {
    defines.USE_INSTANCING = '';
    if (object.instanceColor) defines.USE_INSTANCING_COLOR = '';
  }
  if (object?.isSkinnedMesh) defines.USE_SKINNING = '';
  if (!material.isShaderMaterial) {
    if (material.isMeshDepthMaterial) defines.DEPTH_PACKING = 3200;
    for (const [k, name] of Object.entries(MAPS)) if (material[k]) { defines[`USE_${name}`] = ''; defines[`${name}_UV`] = 'uv'; }
    if (material.normalMap) defines.USE_NORMALMAP_TANGENTSPACE = '';
    for (const k of ['clearcoat', 'iridescence', 'sheen']) if (material[k] > 0) defines[`USE_${k.toUpperCase()}`] = '';
    const env = material.isMeshStandardMaterial && surroundings(material, scene);
    if (env) {
      const h = env.image.height, mip = Math.log2(h) - 2;
      Object.assign(defines, { USE_ENVMAP: '', ENVMAP_TYPE_CUBE_UV: '', ENVMAP_MODE_REFLECTION: '', CUBEUV_MAX_MIP: `${mip}.0`, CUBEUV_TEXEL_HEIGHT: `${1 / h}`, CUBEUV_TEXEL_WIDTH: `${1 / (3 * Math.max(2 ** mip, 112))}` });
    }
    if (material.alphaTest > 0) defines.USE_ALPHATEST = '';
    if ((material.isMeshLambertMaterial || material.isMeshStandardMaterial) && lights.dirShadow.length) Object.assign(defines, { USE_SHADOWMAP: '', SHADOWMAP_TYPE_PCF: '' });
    if (!material.transparent && material.blending === THREE.NormalBlending) defines.OPAQUE = '';
    if (material.side === THREE.DoubleSide) defines.DOUBLE_SIDED = '';
    if (material.side === THREE.BackSide) defines.FLIP_SIDED = '';
    if (material.flatShading) defines.FLAT_SHADED = '';
    if (material.vertexColors) defines.USE_COLOR = '';
  }
  const make = (head, body, more) => preprocess(unroll(countLights(includes(head + body), lights)), { ...defines, ...more });
  return { uniforms: shader.uniforms, vertex: make(VERTEX, shader.vertexShader), fragment: make(FRAGMENT, shader.fragmentShader, 'USE_INSTANCING_COLOR' in defines && !material.isShaderMaterial ? { USE_COLOR: '' } : null) };
}

const m4 = new THREE.Matrix4(), v3 = new THREE.Vector3();
/** What WebGLRenderer sets by itself: name -> how to work it out for the object being drawn. */
const BUILT_IN = {
  viewMatrix: ({ camera }) => camera.matrixWorldInverse,
  projectionMatrix: ({ camera }) => camera.projectionMatrix,
  cameraPosition: ({ camera }, out) => out.setFromMatrixPosition(camera.matrixWorld),
  bindMatrix: ({ object }) => object.bindMatrix, bindMatrixInverse: ({ object }) => object.bindMatrixInverse,
  isOrthographic: ({ camera }) => (camera.isOrthographicCamera ? 1 : 0),
  modelMatrix: ({ object }) => object.matrixWorld,
  modelViewMatrix: ({ object, camera }, out) => out.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld),
  receiveShadow: ({ object }) => (object.receiveShadow ? 1 : 0),
  normalMatrix: ({ object, camera }, out) => out.getNormalMatrix(m4.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld)),
};
/** What a material's own properties set. */
const slot = (t) => { if (t.matrixAutoUpdate) t.updateMatrix(); return t.matrix; };
const PROPERTIES = {
  diffuse: (m) => m.color, opacity: (m) => m.opacity,
  emissive: (m, out) => out.setRGB(m.emissive.r, m.emissive.g, m.emissive.b).multiplyScalar(m.emissiveIntensity),
  alphaTest: (m) => m.alphaTest, normalScale: (m, out) => { out.copy(m.normalScale); if (m.side === THREE.BackSide) out.negate(); },
  clearcoatNormalScale: (m, out) => { out.copy(m.clearcoatNormalScale); if (m.side === THREE.BackSide) out.negate(); },
  sheenColor: (m, out) => { out.copy(m.sheenColor).multiplyScalar(m.sheen); },
  iridescenceThicknessMinimum: (m) => m.iridescenceThicknessRange[0], iridescenceThicknessMaximum: (m) => m.iridescenceThicknessRange[1],
  envMapRotation: (m, out, scene) => out.setFromMatrix4(m4.makeRotationFromEuler(m.envMap ? m.envMapRotation : scene.environmentRotation)).transpose(), envMapIntensity: (m, out, scene) => (m.envMap ? m.envMapIntensity : scene.environmentIntensity),
  ambientLightColor: (m, out) => out.setRGB(0, 0, 0),
};
const view = (l, camera, out) => out.setFromMatrixPosition(l.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
const aim = (l, camera, out) => out.setFromMatrixPosition(l.matrixWorld).sub(v3.setFromMatrixPosition(l.target.matrixWorld)).transformDirection(camera.matrixWorldInverse);
const tint = (c, k, out) => out.set(c.r * k, c.g * k, c.b * k);
/** The members of three's light structs, in view space as its shaders expect them. */
const LIGHTS = {
  directionalLights: ['dir', { direction: aim, color: (l, c, o) => tint(l.color, l.intensity, o) }],
  directionalLightShadows: ['dirShadow', { shadowIntensity: (l) => l.shadow.intensity, shadowBias: (l) => l.shadow.bias, shadowNormalBias: (l) => l.shadow.normalBias,
    shadowRadius: (l) => l.shadow.radius, shadowMapSize: (l, c, o) => o.copy(l.shadow.mapSize) }],
  hemisphereLights: ['hemi', { direction: (l, c, o) => o.setFromMatrixPosition(l.matrixWorld).transformDirection(c.matrixWorldInverse),
    skyColor: (l, c, o) => tint(l.color, l.intensity, o), groundColor: (l, c, o) => tint(l.groundColor, l.intensity, o) }],
  pointLights: ['point', { position: view, color: (l, c, o) => tint(l.color, l.intensity, o), distance: (l) => l.distance, decay: (l) => l.decay }],
  spotLights: ['spot', { position: view, direction: aim, color: (l, c, o) => tint(l.color, l.intensity, o), distance: (l) => l.distance, decay: (l) => l.decay,
    coneCos: (l) => Math.cos(l.angle), penumbraCos: (l) => Math.cos(l.angle * (1 - l.penumbra)) }],
};

const blank = (type) => ({ vec2: () => new THREE.Vector2(), vec3: () => new THREE.Vector3(), vec4: () => new THREE.Vector4(), mat3: () => new THREE.Matrix3(), mat4: () => new THREE.Matrix4() }[type] || (() => 0))();

/** One translated stage, as a node: it adds its functions to the module and calls them from three's main(). */
class StageNode extends GPU.Node {
  static get type() { return 'GLSLStageNode'; }
  constructor(program, stage) {
    super('vec4');
    this.program = program;
    this.stage = stage;
    this.deps = program.nodesFor(stage);   // found and built along with this one
  }

  generate(builder) {
    const { program: P, stage } = this, { ast, io } = P[stage], flip = !P.toCanvas;
    const uniforms = {}, textures = {}, before = [], after = [], extra = [];
    for (const g of io.uniforms) {
      const n = P.nodes[g.name];
      if (n.isTextureNode) {
        const t = n.build(builder, 'property');
        const v = n.value;
        textures[g.name] = { t, s: builder.isUnfilterable(v) ? null : `${t}_sampler`, depth: !!v.isDepthTexture, linear: v.magFilter === THREE.LinearFilter, repeat: v.wrapS === THREE.RepeatWrapping };
      } else if (n.members) {
        // an array of structs: gathered from one plain array that holds every light (a stage may only have 12 of them) before main() runs
        const [, type, count] = /^(\w+)\[(\d+)\]$/.exec(g.type), name = `g_${g.name}`, b = P.lightData.build(builder);
        extra.push(`var<private> ${name}: array<S_${type}, ${count}>;`);
        for (const [m, a] of Object.entries(n.members)) {
          const w = { float: '.x', vec2: '.xy', vec3: '.xyz' }[a.type];
          for (let i = 0; i < count; i++) before.push(`${name}[${i}].m_${m} = ${b}[${a.at + i}]${w};`);
        }
        uniforms[g.name] = name;
      } else if (n.isArrayBufferNode) {
        uniforms[g.name] = { array: n.build(builder), el: { float: '.x', vec2: '.xy', vec3: '.xyz', color: '.xyz' }[n.elementType] || '' };
      } else {
        const s = n.build(builder);
        uniforms[g.name] = g.type === 'bool' ? `(${s} != 0u)` : s;
      }
    }
    // an attribute the geometry lacks reads as zero, which is what GL gives
    for (const g of io.attributes) if (P.nodes[g.name].columns) before.push(`g_${g.name} = mat4x4<f32>(${P.nodes[g.name].columns.map((c) => c.build(builder, 'vec4')).join(', ')});`);
    else if (P.nodes[g.name].isInstance || builder.hasGeometryAttribute(g.name)) before.push(`g_${g.name} = ${isWhole(builder.geometry, g.name) ? `vec4<f32>(${P.nodes[g.name].build(builder, 'uvec4')})` : P.nodes[g.name].build(builder, g.type)};`);
    // the fragment stage decides which varyings are worth sending
    const sent = P.fragment.io.varyings.map((v) => v.name);
    for (const g of io.varyings) {
      if (!sent.includes(g.name)) continue;
      const v = P.varyings[g.name].build(builder);
      if (stage === 'vertex') after.push(`${v} = g_${g.name};`); else before.push(`g_${g.name} = ${v};`);
    }
    if (io.special.has('gl_FragCoord')) {
      const c = builder.getFragCoord().replace(/\.xy$/, '');
      before.push(`g_gl_FragCoord = ${c};`);
      if (!flip) before.push(`g_gl_FragCoord.y = ${P.nodes.canvasHeight.build(builder)} - ${c}.y;`);
    }
    if (io.special.has('gl_FrontFacing')) before.push(`g_gl_FrontFacing = ${builder.getFrontFacing()} != ${flip};`);

    const out = stage === 'vertex' ? 'gl_Position' : io.outputs[0]?.name || 'gl_FragColor';
    if (!io.outputs.length && !io.special.has(out)) extra.push(`var<private> g_${out}: vec4<f32>;`);
    for (const s of io.special) if (!SPECIAL[s]) throw new Error(`${s} is not supported`);
    const wgsl = emit(ast, io, { stage, uniforms, textures, flipY: !flip });
    builder.getCodeFromNode(this, 'void').code = `${extra.join('\n')}\n${wgsl}\n`;
    // a point is a pair of triangles as wide as gl_PointSize (WebGPU's own points are one pixel)
    if (P.point) {
      if (stage === 'vertex') after.push(`let corner = array<vec2<f32>, 6>(vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, 1.0))[${builder.getVertexIndex()} % 6u];`,
        `g_gl_Position = vec4<f32>(g_gl_Position.xy + corner * g_gl_PointSize * g_gl_Position.w / ${P.nodes.viewport.build(builder)}, g_gl_Position.zw);`, `${P.point.build(builder)} = vec2<f32>(corner.x, -corner.y) * 0.5 + 0.5;`);
      else if (io.special.has('gl_PointCoord')) before.push(`g_gl_PointCoord = ${P.point.build(builder)};`);
    }
    if (stage === 'vertex' && flip) after.push('g_gl_Position.y = -g_gl_Position.y;');
    for (const line of [...before, 'f_main();', ...after]) builder.addLineFlowCode(line, this);
    return `g_${out}`;
  }
}

/** Bone numbers come as whole numbers, which GL would turn into floats by itself. */
const isWhole = (geometry, name) => name === 'skinIndex' && !(geometry.attributes.skinIndex?.array instanceof Float32Array);
const twins = new WeakMap(), packed = new WeakMap(), plane = new THREE.Plane();

/** A further output of a fragment stage, which has run by the time this is asked for. */
class NamedNode extends GPU.Node {
  constructor(from) { super(from.type); this.from = from.name; }
  generate() { return `g_${this.from}`; }
}

class Program {
  constructor(material, builder) {
    const lights = lightsOf(material.isShaderMaterial ? [] : builder.lightsNode?.getLights?.() || [], builder.renderer.shadowMap.enabled);
    const src = source(material, lights, builder);
    if (!src) throw new Error(`${material.type} is not covered yet`);
    this.material = material;
    this.renderer = builder.renderer;
    this.scene = builder.scene;
    this.skeleton = builder.object.skeleton;
    this.toCanvas = builder.renderer.getRenderTarget() === null;
    for (const stage of ['vertex', 'fragment']) {
      const ast = parse(src[stage]);
      this[stage] = { ast, io: reach(ast) };
    }
    this.nodes = {};
    this.lights = [];     // every member of three's light structs, one vec4 each, and what fills them
    this.fill = [];
    this.lightData = uniformArray(this.lights, 'vec4').onUpdate(({ camera }) => { for (const f of this.fill) f(camera); }, 'render');
    this.varyings = {};
    for (const g of this.fragment.io.varyings) this.varyings[g.name] = varyingProperty(g.type, g.name);
    if (builder.object.isInstancedMesh) this._pack(builder.geometry);
    for (const stage of ['vertex', 'fragment']) {
      const { io, ast } = this[stage];
      for (const g of io.uniforms) this.nodes[g.name] ||= this._uniform(g, src.uniforms[g.name], lights, ast);
      for (const g of io.attributes) this.nodes[g.name] ||= this._instanced(g.name, builder.object) || attribute(g.name, isWhole(builder.geometry, g.name) ? 'uvec4' : g.type);
    }
    if (builder.object.isPoints) {
      this.point = varyingProperty('vec2', 'pointCoord');
      const size = new THREE.Vector2();
      this.nodes.viewport = uniform(size).onObjectUpdate(({ renderer }) => { const t = renderer.getRenderTarget() || renderer.domElement; size.set(t.width, t.height); });
    }
    this.nodes.canvasHeight = uniform(1).onObjectUpdate(({ renderer }) => renderer.domElement.height);
  }

  nodesFor(stage) {
    const { io } = this[stage], out = [];
    for (const g of io.uniforms) { const n = this.nodes[g.name]; out.push(n.members ? this.lightData : n); }
    for (const g of io.varyings) if (this.varyings[g.name]) out.push(this.varyings[g.name]);
    if (io.special.has('gl_FragCoord')) out.push(this.nodes.canvasHeight);
    if (this.point) out.push(this.point, this.nodes.viewport);
    return out;
  }

  /** WebGPU promises eight vertex buffers, and an instanced plant can want more: the last few attributes share one. */
  _pack(geometry) {
    const all = this.vertex.io.attributes.map((g) => g.name), own = all.filter((n) => geometry.attributes[n] && !n.startsWith('instance'));
    const over = all.filter((n) => own.includes(n) || n.startsWith('instance')).length - 8;
    if (over <= 0) return;
    const names = own.slice(-1 - over), key = names.join();
    if (!packed.has(geometry)) packed.set(geometry, {});
    const store = packed.get(geometry), from = names.map((n) => geometry.attributes[n]), stride = from.reduce((s, a) => s + a.itemSize, 0);
    if (!store[key]) {
      const data = new Float32Array(from[0].count * stride);
      for (let i = 0, o = 0; i < from[0].count; i++) for (const a of from) for (let k = 0; k < a.itemSize; k++) data[o++] = a.getComponent(i, k);
      store[key] = new THREE.InterleavedBuffer(data, stride);
    }
    let at = 0;
    names.forEach((n, i) => { this.nodes[n] = bufferAttribute(store[key], from[i].itemSize === 1 ? 'float' : `vec${from[i].itemSize}`, stride, at); this.nodes[n].isInstance = true; at += from[i].itemSize; });
  }

  /** Per-instance matrices and colours, which live on the mesh rather than in its geometry. */
  _instanced(name, mesh) {
    const from = mesh.isInstancedMesh && (name === 'instanceMatrix' || name === 'instanceColor') && mesh[name];
    if (!from) return null;
    if (!twins.has(from)) twins.set(from, name === 'instanceMatrix' ? new THREE.InstancedInterleavedBuffer(from.array, 16, 1) : new THREE.InstancedBufferAttribute(from.array, 3));
    const twin = twins.get(from);
    twin.setUsage(from.usage);
    const node = name === 'instanceMatrix' ? { columns: [0, 4, 8, 12].map((o) => instancedBufferAttribute(twin, 'vec4', 16, o)) } : instancedBufferAttribute(twin, 'vec3', 3, 0);
    const first = node.columns ? node.columns[0] : node;
    node.isInstance = true;
    first.updateBeforeType = GPU.NodeUpdateType.OBJECT;    // before the buffers go up
    first.updateBefore = () => {
      if (twin.version === from.version) return;
      twin.clearUpdateRanges();
      twin.updateRanges.push(...from.updateRanges);
      from.clearUpdateRanges();
      twin.version = from.version;
    };
    return node;
  }

  _uniform(g, own, lights, ast) {
    const { material, renderer, skeleton } = this, { name, type } = g;
    if (name === 'clippingPlanes') {
      const list = Array.from({ length: lights.clip }, () => new THREE.Vector4());
      return uniformArray(list, 'vec4').onUpdate(({ camera }) => list.forEach((v, i) => {
        const c = renderer.clippingPlanes?.[i];
        if (!c) return;
        plane.copy(c).applyMatrix4(camera.matrixWorldInverse);
        v.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
      }), 'render');
    }
    const nth = /^directionalShadow(Map|Matrix)_(\d+)$/.exec(name);
    if (nth) {
      const l = lights.dirShadow[+nth[2]];
      own = nth[1] === 'Map' ? { get value() { return mapOf(l, renderer).depthTexture; } } : { value: l.shadow.matrix };
    }
    if (name === 'boneTexture') own = { get value() { if (!skeleton.boneTexture) skeleton.computeBoneTexture(); return skeleton.boneTexture; }, touch: () => skeleton.update() };
    if (name === 'dfgLUT') own = { value: dfg() };
    if (name === 'envMap' && !own) { const { scene } = this; own = { get value() { return surroundings(material, scene); } }; }
    if (!own && !material.isShaderMaterial && type.startsWith('sampler') && material[name]) own = { get value() { return material[name]; } };
    if (type.startsWith('sampler')) {
      if (!own) throw new Error(`no texture for ${name}`);
      const volume = type === 'sampler3D';
      // one of its own if it is still missing: nodes with the same texture share a binding
      const value = own.value || (volume ? new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1) : new THREE.DataTexture(new Uint8Array(4), 1, 1));
      if (!own.value) value.needsUpdate = true;
      const node = volume ? texture3D(value, vec3(0)) : texture(value, vec2(0));
      node.setUpdateMatrix(false);
      node.update = () => { own.touch?.(); if (own.value && node.value !== own.value) node.value = own.value; };
      // (three turns a texture node's updates off again while building it, thinking them only good for flipping)
      Object.defineProperty(node, 'updateType', { get: () => GPU.NodeUpdateType.OBJECT, set() {} });
      return node;
    }
    if (own && /\]$/.test(type)) return uniformArray(own.value, own.value[0]?.isColor ? 'color' : type.replace(/\[.*/, ''));
    if (own) {
      const isBool = type === 'bool', t = isBool ? 'uint' : own.value?.isColor ? 'color' : type;
      return uniform(isBool ? +!!own.value : own.value, t).onObjectUpdate(() => (isBool ? +!!own.value : own.value));
    }
    if (LIGHTS[name]) {
      const [kind, members] = LIGHTS[name], list = lights[kind], node = { members: {} };
      for (const m of ast.structs.get(type.replace(/\[.*/, ''))) {
        const get = members[m.name], v = blank(m.type), at = this.lights.length;
        list.forEach((l) => {
          const to = new THREE.Vector4();
          this.lights.push(to);
          this.fill.push((camera) => { const x = get(l, camera, v); if (m.type === 'float') to.x = x; else to.set(v.x, v.y, v.z || 0, 0); });
        });
        node.members[m.name] = { at, type: m.type };
      }
      return node;
    }
    // anything else three's shaders ask for is a property of the material, or the transform of one of its textures
    const from = !material.isShaderMaterial && (PROPERTIES[name] || (/Transform$/.test(name) && ((m) => slot(m[name.slice(0, -9)])) || (name in material && ((m) => m[name]))));
    const out = type === 'vec3' && from ? new THREE.Color() : blank(type), t = type === 'bool' ? 'uint' : type;
    if (BUILT_IN[name]) return uniform(out, t).onObjectUpdate((frame) => BUILT_IN[name](frame, out));
    if (from) return uniform(out, out.isColor ? 'color' : t).onObjectUpdate(() => from(material, out, this.scene));
    throw new Error(`no value for uniform ${name}`);
  }
}

class GLSLMaterial extends GPU.NodeMaterial {
  static get type() { return 'GLSLMaterial'; }
  constructor(material) {
    super();
    this.from = material;
    for (const k of ['name', 'side', 'transparent', 'blending', 'blendSrc', 'blendDst', 'blendEquation', 'blendSrcAlpha', 'blendDstAlpha', 'blendEquationAlpha', 'depthTest', 'depthWrite']) this[k] = material[k];
    this.fog = this.lights = false;
  }

  setupVertex() { return this.vertexNode; }   // three's own would add the instance buffers and bones a second time

  setup(builder) {
    try {
      const p = new Program(this.from, builder);
      this.vertexNode = new StageNode(p, 'vertex');
      const f = new StageNode(p, 'fragment'), more = p.fragment.io.outputs.slice(1);
      this.fragmentNode = more.length ? outputStruct(f, ...more.map((g) => new NamedNode(g))) : f;
    } catch (e) {
      e.message = `${this.from.name || this.from.type}: ${e.message}`;
      throw e;
    }
    super.setup(builder);
  }
}

/** Teach a WebGPURenderer (after init) to draw GLSL materials. */
export function adopt(renderer) {
  const library = renderer.library, standard = library.fromMaterial.bind(library);
  library.fromMaterial = (m) => (m.isShaderMaterial || m.isMeshLambertMaterial || m.isMeshBasicMaterial || m.isMeshStandardMaterial || m.isMeshDepthMaterial ? new GLSLMaterial(m) : standard(m));

  // two materials with the same shader still have uniforms of their own, and a material drawn both
  // to the canvas and to a texture needs one of each
  const nodes = renderer._nodes, key = nodes.getForRenderCacheKey.bind(nodes);
  nodes.getForRenderCacheKey = (o) => (o.material.isNodeMaterial ? key(o) : `${key(o)}:${o.material.id}:${o.context.renderTarget ? 't' : 'c'}${renderer.clippingPlanes?.length || 0}${surroundings(o.material, o.scene) ? 'e' : ''}${o.object.isInstancedMesh ? `:${o.object.id}:${o.geometry.id}` : o.object.isSkinnedMesh ? `:${o.object.id}` : ''}`);   // (instances are buffers of the mesh)

  // three checks a classic material's known properties for changes; ours are in its uniforms, so always look
  const create = nodes._createNodeBuilder.bind(nodes);
  nodes._createNodeBuilder = (o, material) => { if (!material.isNodeMaterial) material._glsl = MARK; return create(o, material); };

  // targets are drawn upside down (see above), which turns every triangle over
  const pipelines = renderer.backend.pipelineUtils, primitive = pipelines._getPrimitiveState.bind(pipelines);
  pipelines._getPrimitiveState = (object, geometry, material) => {
    const d = primitive(object, geometry, material);
    if (object.isPoints) { d.topology = 'triangle-list'; d.cullMode = 'none'; }
    if (renderer.getRenderTarget() !== null && !material.isNodeMaterial) d.frontFace = d.frontFace === 'ccw' ? 'cw' : 'ccw';
    return d;
  };
  // points are drawn as instances of a pair of triangles (see StageNode)
  const drawObject = renderer.renderObject.bind(renderer);
  renderer.renderObject = (object, scene, camera, geometry, ...rest) => {
    if (object.isPoints && !geometry.isInstancedBufferGeometry) {
      const g = new THREE.InstancedBufferGeometry();
      for (const [k, a] of Object.entries(geometry.attributes)) g.setAttribute(k, new THREE.InstancedBufferAttribute(a.array, a.itemSize, a.normalized));
      g.instanceCount = geometry.attributes.position.count;
      g.setDrawRange(0, 6);
      g.boundingSphere = geometry.boundingSphere; g.boundingBox = geometry.boundingBox;
      geometry = object.geometry = g;
    }
    drawObject(object, scene, camera, geometry, ...rest);
  };

  // what three.js's own helpers (PMREMGenerator) ask of a WebGLRenderer
  renderer.state ||= { buffers: { depth: { getReversed: () => renderer.reversedDepthBuffer } } };

  // how this renderer knows to draw into a volume's slices
  const aim_ = renderer.setRenderTarget.bind(renderer);
  renderer.setRenderTarget = (t, ...rest) => { if (t?.isWebGL3DRenderTarget) t.isRenderTarget3D = true; aim_(t, ...rest); };

  shadowMaps(renderer);
  return renderer;
}

/** The split-sum table behind three's physical materials (scale and bias of F0, by roughness and N.V), which it keeps to itself. */
let table = null;
function dfg() {
  if (table) return table;
  const N = 16, S = 512, data = new Uint16Array(N * N * 2), half = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const rough = (x + 0.5) / N, nv = (y + 0.5) / N, a = Math.max(rough * rough, 1e-3), a2 = a * a, vx = Math.sqrt(1 - nv * nv);
    let A = 0, B = 0;
    for (let i = 0; i < S; i++) {
      let bits = i, r = 0;
      for (let k = 0.5; bits; bits >>= 1, k /= 2) if (bits & 1) r += k;
      const phi = 2 * Math.PI * (i + 0.5) / S, ct = Math.sqrt((1 - r) / (1 + (a2 - 1) * r)), st = Math.sqrt(1 - ct * ct);
      const vh = vx * st * Math.cos(phi) + nv * ct, nl = 2 * vh * ct - nv;
      if (nl <= 0 || vh <= 0) continue;
      const vis = 0.5 / (nl * Math.sqrt(nv * nv * (1 - a2) + a2) + nv * Math.sqrt(nl * nl * (1 - a2) + a2)), w = vis * 4 * vh * nl / ct, f = (1 - vh) ** 5;
      A += (1 - f) * w; B += f * w;
    }
    data[(y * N + x) * 2] = half(A / S); data[(y * N + x) * 2 + 1] = half(B / S);
  }
  table = new THREE.DataTexture(data, N, N, THREE.RGFormat, THREE.HalfFloatType);
  table.minFilter = table.magFilter = THREE.LinearFilter;
  table.needsUpdate = true;
  return table;
}
const MARK = { isNode: true };
