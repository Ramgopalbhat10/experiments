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
 * Not here yet: instancing, shadow maps, and textures set through three's own material slots (map, ...).
 */
import * as THREE from 'three';
import * as GPU from 'three/webgpu';
import { attribute, texture, texture3D, uniform, uniformArray, varyingProperty, vec2, vec3 } from 'three/tsl';
import { SPECIAL, emit, parse, preprocess, reach } from './glsl2wgsl.js';

const EYE = 'uniform mat4 viewMatrix; uniform vec3 cameraPosition; uniform bool isOrthographic;\n';
const VERTEX = `${EYE}uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix; uniform mat3 normalMatrix;
attribute vec3 position; attribute vec3 normal; attribute vec2 uv;\n`;
const FRAGMENT = `${EYE}vec4 linearToOutputTexel(vec4 value) { return value; }\n`;   // the grade does the conversion itself

const includes = (s) => s.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (all, name) => {
  if (THREE.ShaderChunk[name] === undefined) throw new Error(`no shader chunk ${name}`);
  return includes(THREE.ShaderChunk[name]);
});
const unroll = (s) => s.replace(/#pragma unroll_loop_start\s+for\s*\(\s*int\s+i\s*=\s*(\d+)\s*;\s*i\s*<\s*(\d+)\s*;\s*i\s*\+\+\s*\)\s*{([\s\S]+?)}\s+#pragma unroll_loop_end/g,
  (all, a, b, body) => Array.from({ length: Math.max(0, b - a) }, (_, k) => body.replace(/\[\s*i\s*\]/g, `[ ${+a + k} ]`).replace(/UNROLLED_LOOP_INDEX/g, +a + k)).join(''));

const lightsOf = (lights) => ({
  dir: lights.filter((l) => l.isDirectionalLight), hemi: lights.filter((l) => l.isHemisphereLight),
  point: lights.filter((l) => l.isPointLight), spot: lights.filter((l) => l.isSpotLight),
});
const countLights = (s, n) => s
  .replace(/NUM_DIR_LIGHT_SHADOWS|NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS|NUM_SPOT_LIGHT_SHADOWS|NUM_POINT_LIGHT_SHADOWS|NUM_SUN_LIGHT_SHADOWS|NUM_SPOT_LIGHT_MAPS|NUM_SPOT_LIGHT_COORDS|NUM_RECT_AREA_LIGHTS|NUM_SUN_LIGHTS|NUM_CLIPPING_PLANES|UNION_CLIPPING_PLANES/g, 0)
  .replace(/NUM_DIR_LIGHTS/g, n.dir.length).replace(/NUM_HEMI_LIGHTS/g, n.hemi.length)
  .replace(/NUM_POINT_LIGHTS/g, n.point.length).replace(/NUM_SPOT_LIGHTS/g, n.spot.length);

/** The finished GLSL of a material, and the uniform objects it reads. */
function source(material, lights) {
  let shader;
  if (material.isShaderMaterial) shader = { uniforms: material.uniforms, vertexShader: material.vertexShader, fragmentShader: material.fragmentShader };
  else if (material.isMeshLambertMaterial) shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
  else return null;
  material.onBeforeCompile(shader, null);
  const defines = { ...(material.defines || {}) };
  if (!material.isShaderMaterial) {
    if (!material.transparent && material.blending === THREE.NormalBlending) defines.OPAQUE = '';
    if (material.side === THREE.DoubleSide) defines.DOUBLE_SIDED = '';
    if (material.side === THREE.BackSide) defines.FLIP_SIDED = '';
    if (material.flatShading) defines.FLAT_SHADED = '';
    if (material.vertexColors) defines.USE_COLOR = '';
  }
  const make = (head, body) => preprocess(unroll(countLights(includes(head + body), lights)), defines);
  return { uniforms: shader.uniforms, vertex: make(VERTEX, shader.vertexShader), fragment: make(FRAGMENT, shader.fragmentShader) };
}

const m4 = new THREE.Matrix4(), v3 = new THREE.Vector3();
/** What WebGLRenderer sets by itself: name -> how to work it out for the object being drawn. */
const BUILT_IN = {
  viewMatrix: ({ camera }) => camera.matrixWorldInverse,
  projectionMatrix: ({ camera }) => camera.projectionMatrix,
  cameraPosition: ({ camera }, out) => out.setFromMatrixPosition(camera.matrixWorld),
  isOrthographic: ({ camera }) => (camera.isOrthographicCamera ? 1 : 0),
  modelMatrix: ({ object }) => object.matrixWorld,
  modelViewMatrix: ({ object, camera }, out) => out.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld),
  normalMatrix: ({ object, camera }, out) => out.getNormalMatrix(m4.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld)),
};
const LAMBERT = {
  diffuse: (m) => m.color, opacity: (m) => m.opacity,
  emissive: (m, out) => out.setRGB(m.emissive.r, m.emissive.g, m.emissive.b).multiplyScalar(m.emissiveIntensity),
  receiveShadow: () => 0, ambientLightColor: (m, out) => out.setRGB(0, 0, 0),
};
const view = (l, camera, out) => out.setFromMatrixPosition(l.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
const aim = (l, camera, out) => out.setFromMatrixPosition(l.matrixWorld).sub(v3.setFromMatrixPosition(l.target.matrixWorld)).transformDirection(camera.matrixWorldInverse);
const tint = (c, k, out) => out.set(c.r * k, c.g * k, c.b * k);
/** The members of three's light structs, in view space as its shaders expect them. */
const LIGHTS = {
  directionalLights: ['dir', { direction: aim, color: (l, c, o) => tint(l.color, l.intensity, o) }],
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
        // an array of structs: gathered from one plain array per member before main() runs
        const [, type, count] = /^(\w+)\[(\d+)\]$/.exec(g.type), name = `g_${g.name}`;
        extra.push(`var<private> ${name}: array<S_${type}, ${count}>;`);
        for (const [m, a] of Object.entries(n.members)) {
          const b = `${a.build(builder)}`, w = { float: '.x', vec3: '.xyz' }[a.elementType] || '';
          for (let i = 0; i < count; i++) before.push(`${name}[${i}].m_${m} = ${b}[${i}]${w};`);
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
    for (const g of io.attributes) if (builder.hasGeometryAttribute(g.name)) before.push(`g_${g.name} = ${P.nodes[g.name].build(builder, g.type)};`);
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

    const out = stage === 'vertex' ? 'gl_Position' : 'gl_FragColor';
    if (!io.special.has(out)) extra.push(`var<private> g_${out}: vec4<f32>;`);
    for (const s of io.special) if (!SPECIAL[s]) throw new Error(`${s} is not supported`);
    const wgsl = emit(ast, io, { stage, uniforms, textures, flipY: !flip });
    builder.getCodeFromNode(this, 'void').code = `${extra.join('\n')}\n${wgsl}\n`;
    if (stage === 'vertex' && flip) after.push('g_gl_Position.y = -g_gl_Position.y;');
    for (const line of [...before, 'f_main();', ...after]) builder.addLineFlowCode(line, this);
    return `g_${out}`;
  }
}

class Program {
  constructor(material, builder) {
    const lights = lightsOf(builder.lightsNode?.getLights?.() || []);
    const src = source(material, lights);
    if (!src) throw new Error(`${material.type} is not covered yet`);
    this.material = material;
    this.toCanvas = builder.renderer.getRenderTarget() === null;
    for (const stage of ['vertex', 'fragment']) {
      const ast = parse(src[stage]);
      this[stage] = { ast, io: reach(ast) };
    }
    this.nodes = {};
    this.varyings = {};
    for (const g of this.fragment.io.varyings) this.varyings[g.name] = varyingProperty(g.type, g.name);
    for (const stage of ['vertex', 'fragment']) {
      const { io, ast } = this[stage];
      for (const g of io.uniforms) this.nodes[g.name] ||= this._uniform(g, src.uniforms[g.name], lights, ast);
      for (const g of io.attributes) this.nodes[g.name] ||= attribute(g.name, g.type);
    }
    this.nodes.canvasHeight = uniform(1).onObjectUpdate(({ renderer }) => renderer.domElement.height);
  }

  nodesFor(stage) {
    const { io } = this[stage], out = [];
    for (const g of io.uniforms) { const n = this.nodes[g.name]; if (n.members) out.push(...Object.values(n.members)); else out.push(n); }
    for (const g of io.varyings) if (this.varyings[g.name]) out.push(this.varyings[g.name]);
    if (io.special.has('gl_FragCoord')) out.push(this.nodes.canvasHeight);
    return out;
  }

  _uniform(g, own, lights, ast) {
    const { material } = this, { name, type } = g;
    if (type.startsWith('sampler')) {
      if (!own) throw new Error(`no texture for ${name}`);
      const volume = type === 'sampler3D';
      // one of its own if it is still missing: nodes with the same texture share a binding
      const value = own.value || (volume ? new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1) : new THREE.DataTexture(new Uint8Array(4), 1, 1));
      if (!own.value) value.needsUpdate = true;
      const node = volume ? texture3D(value, vec3(0)) : texture(value, vec2(0));
      node.setUpdateMatrix(false);
      node.update = () => { if (own.value && node.value !== own.value) node.value = own.value; };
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
        const values = list.map(() => blank(m.type)), get = members[m.name];
        const a = uniformArray(values, m.type);
        a.onUpdate(({ camera }) => list.forEach((l, i) => { const v = get(l, camera, values[i]); if (m.type === 'float') values[i] = v; }), 'render');
        node.members[m.name] = a;
      }
      return node;
    }
    const out = name in LAMBERT ? new THREE.Color() : blank(type), t = type === 'bool' ? 'uint' : type;
    if (BUILT_IN[name]) return uniform(out, t).onObjectUpdate((frame) => BUILT_IN[name](frame, out));
    if (LAMBERT[name] && material.isMeshLambertMaterial) return uniform(type === 'vec3' ? out : 0, type === 'vec3' ? 'color' : t).onObjectUpdate(() => LAMBERT[name](material, out));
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

  setup(builder) {
    try {
      const p = new Program(this.from, builder);
      this.vertexNode = new StageNode(p, 'vertex');
      this.fragmentNode = new StageNode(p, 'fragment');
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
  library.fromMaterial = (m) => (m.isShaderMaterial || m.isMeshLambertMaterial ? new GLSLMaterial(m) : standard(m));

  // two materials with the same shader still have uniforms of their own, and a material drawn both
  // to the canvas and to a texture needs one of each
  const nodes = renderer._nodes, key = nodes.getForRenderCacheKey.bind(nodes);
  nodes.getForRenderCacheKey = (o) => (o.material.isNodeMaterial ? key(o) : `${key(o)}:${o.material.id}:${o.context.renderTarget ? 't' : 'c'}`);

  // three checks a classic material's known properties for changes; ours are in its uniforms, so always look
  const create = nodes._createNodeBuilder.bind(nodes);
  nodes._createNodeBuilder = (o, material) => { if (!material.isNodeMaterial) material._glsl = MARK; return create(o, material); };

  // targets are drawn upside down (see above), which turns every triangle over
  const pipelines = renderer.backend.pipelineUtils, primitive = pipelines._getPrimitiveState.bind(pipelines);
  pipelines._getPrimitiveState = (object, geometry, material) => {
    const d = primitive(object, geometry, material);
    if (renderer.getRenderTarget() !== null && !material.isNodeMaterial) d.frontFace = d.frontFace === 'ccw' ? 'cw' : 'ccw';
    return d;
  };
  return renderer;
}
const MARK = { isNode: true };
