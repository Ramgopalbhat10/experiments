import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { lambert } from './materials.js';
import { MOSS_GLSL, loadForest } from './oldgrowth.js';

/*
 * Photo-scanned props (Poly Haven, CC0): rocks, ferns, stumps, logs, fallen
 * branches and small plants. tools/assets/build_models.mjs turns the scans
 * into two meshopt-compressed glTF packs of geometry only (JSON with the
 * buffer embedded; each node's extras say { asset, part, lod, size }), and
 * build_textures.py writes one colour and one normal map per scan.
 *
 * loadProps() returns { parts, byAsset, material(asset) }: every part has its
 * two levels of detail as plain (dequantised, world-unit) geometries.
 */

const PACKS = ['rocks', 'forest', 'cliffs'];

// how each scan is shaded: rocks lean toward the grey andesite of the park and
// take snow on top in winter; plants sway a little in the wind
const KIND = {
  rock_moss_set_01: 'rock', rock_moss_set_02: 'rock', boulder_01: 'rock', rock_face_01: 'rock',
  rock_face_02: 'rock', namaqualand_boulder_03: 'rock',
  mountainside: 'cliff', namaqualand_cliff_02: 'cliff',
  tree_stump_01: 'wood', dead_tree_trunk: 'wood', dead_tree_trunk_02: 'wood', dry_branches_medium_01: 'wood',
};

/** Undo the pack's quantisation: float attributes with the node transform baked in. */
function plainGeometry(mesh) {
  const src = mesh.geometry;
  const g = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv']) {
    const a = src.getAttribute(name);
    if (!a) continue;
    const n = a.count, k = a.itemSize, out = new Float32Array(n * k);
    for (let i = 0; i < n; i++) {
      out[i * k] = a.getX(i);
      if (k > 1) out[i * k + 1] = a.getY(i);
      if (k > 2) out[i * k + 2] = a.getZ(i);
    }
    g.setAttribute(name, new THREE.BufferAttribute(out, k));
  }
  g.setIndex(src.index ? new THREE.BufferAttribute(Uint32Array.from(src.index.array), 1) : null);
  mesh.updateWorldMatrix(true, false);
  g.applyMatrix4(mesh.matrixWorld);
  g.computeBoundingSphere();
  return g;
}

// in damp forest moss lies on everything that lies still
const MOSSY = (at) => /* glsl */ `{
  vec3 mn_ = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
  float mk_ = dampAt(vWorldPos);
  if (mk_ > 0.01) {
    float mv_ = vnoise(vWorldPos.xz * 1.9 + vWorldPos.y * 1.3) * 0.6 + vnoise(vWorldPos.xz * 7.0 - vWorldPos.y * 5.0) * 0.4;
    float mo_ = smoothstep(${at.toFixed(2)}, ${(at + 0.3).toFixed(2)}, mn_.y * 0.62 + mv_ * 0.6 - 0.12) * mk_;
    diffuseColor.rgb = mix(diffuseColor.rgb * mix(1.0, 0.72, mk_), mossCol(vWorldPos, mn_), mo_ * 0.95);
    normal = normalize(mix(normal, normalize(vNormal), mo_ * 0.5));
  }
}`;

/**
 * The packs are glTF JSON with the buffer embedded as base64. Decode it here
 * and hand GLTFLoader an in-memory GLB, so nothing is fetched from a data: URL
 * (which a strict connect-src would refuse).
 */
async function loadPack(loader, url) {
  const json = await (await fetch(url)).json();
  const buf = json.buffers[0];
  const b64 = buf.uri.slice(buf.uri.indexOf(',') + 1);
  const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  delete buf.uri;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const pad4 = (n) => (n + 3) & ~3;
  const jl = pad4(text.length), bl = pad4(bin.length);
  const glb = new ArrayBuffer(12 + 8 + jl + 8 + bl);
  const dv = new DataView(glb), u8 = new Uint8Array(glb);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, glb.byteLength, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
  u8.fill(0x20, 20, 20 + jl); u8.set(text, 20);
  dv.setUint32(20 + jl, bl, true); dv.setUint32(24 + jl, 0x004e4942, true);
  u8.set(bin, 28 + jl);
  return loader.parseAsync(glb, '');
}

export async function loadProps(assets, atmo, { anisotropy = 8 } = {}) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltfs = await Promise.all(PACKS.map((p) => loadPack(loader, `${assets}/models/${p}.json`)));
  const parts = new Map();
  for (const gltf of gltfs) {
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const x = { ...o.parent?.userData, ...o.userData };
      if (!x.asset) return;
      const key = `${x.asset}/${x.part}`;
      const p = parts.get(key) || { key, asset: x.asset, part: x.part, size: x.size, lods: [] };
      p.lods[x.lod] = plainGeometry(o);
      parts.set(key, p);
    });
  }
  const byAsset = {};
  for (const p of parts.values()) (byAsset[p.asset] ||= []).push(p);
  for (const list of Object.values(byAsset)) list.sort((a, b) => a.part.localeCompare(b.part));

  const texLoader = new THREE.TextureLoader();
  const tex = (url, srgb) => {
    const t = texLoader.load(url);
    // glTF conventions: UV origin at the top of the image, samplers repeat
    t.flipY = false;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const mats = new Map();
  const material = (asset) => {
    if (mats.has(asset)) return mats.get(asset);
    const kind = KIND[asset] || 'rock';
    const params = {
      map: tex(`${assets}/models/tex/${asset}_c.webp`, true),
      normalMap: tex(`${assets}/models/tex/${asset}_n.webp`, false),
      // glTF UVs run down the image, so without tangents the map's green flips (as GLTFLoader does)
      normalScale: new THREE.Vector2(1, -1),
    };
    let opts;
    if (kind === 'cliff') {
      // gorge walls: jointed andesite, moss in the damp, black and shining under the falls.
      // aFall = lip x, z and flow direction; aFallW = headwall width, lip height, drop
      opts = {
        key: `prop-cliff-${asset}`,
        colorVertex: 'vTone = instanceColor.r; vColor.rgb = vec3(1.0);',
        vertexPars: `attribute vec4 aFall; attribute vec3 aFallW; varying float vTone; varying vec3 vWetP; varying float vRun;`,
        vertexEnd: `{ vRun = aFallW.z * 0.2; vec2 r = vWorldPos.xz - aFall.xy; vWetP = vec3(dot(r, vec2(-aFall.w, aFall.z)) / aFallW.x, dot(r, aFall.zw), (aFallW.y - vWorldPos.y) / aFallW.z); }`,
        fragmentPars: `uniform float uSeason; uniform vec3 uLightColor; varying float vTone; varying vec3 vWetP; varying float vRun; float gWet = 0.0;`,
        colorFragment: /* glsl */ `
          float mossUp = 0.0;
          {
            float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
            float big = vnoise(vWorldPos.xz * 0.13 + vWorldPos.y * 0.21), sm = vnoise(vWorldPos.xz * 0.9 - vWorldPos.y * 0.7);
            vec3 tone = mix(vec3(0.13, 0.12, 0.108), vec3(0.2, 0.165, 0.125), smoothstep(0.35, 0.75, big));
            diffuseColor.rgb = tone * vTone * pow(l / 0.075, 0.8);
            float u = abs(vWetP.x) + (sm - 0.5) * 0.16 + (big - 0.5) * 0.16;
            gWet = (1.0 - smoothstep(0.27, 0.42, u)) * smoothstep(-1.5, 0.5, vWetP.y) * (1.0 - smoothstep(6.0, 10.0, vWetP.y - vRun));
            // the damp fringe beside the water is where the moss is
            float fringe = 1.0 - smoothstep(0.05, 0.45, abs(u - 0.42));
            mossUp = smoothstep(0.6, 0.82, sm * 0.55 + big * 0.35 + fringe * 0.28) * (1.0 - gWet * 0.85);
          }`,
        normalFragment: /* glsl */ `
          {
            // far off, the scan's fine grain would only sparkle: let the big facets speak
            normal = normalize(mix(normal, normalize(vNormal), 0.65 * smoothstep(25.0, 130.0, length(cameraPosition - vWorldPos))));
            vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
            float up = smoothstep(0.3, 0.75, wn.y + (vnoise(vWorldPos.xz * 3.1 + vWorldPos.y * 2.3) - 0.5) * 0.5);
            vec3 moss = mix(vec3(0.125, 0.105, 0.024), vec3(0.062, 0.072, 0.02), vnoise(vWorldPos.xz * 1.7)) * (0.7 + 0.6 * vnoise(vWorldPos.xz * 11.0 + vWorldPos.y * 9.0));
            diffuseColor.rgb = mix(diffuseColor.rgb, moss, up * mossUp);
            gWet *= 1.0 - up * mossUp;
            diffuseColor.rgb *= mix(vec3(1.0), vec3(0.2, 0.2, 0.205), gWet);
            if (uSeason > 1.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.94), smoothstep(0.15, 0.5, wn.y + (vnoise(vWorldPos.xz * 2.7 + vWorldPos.y) - 0.5) * 0.5));
          }`,
        lightsEnd: /* glsl */ `
          if (gWet > 0.01) {
            vec3 Vw = normalize(cameraPosition - vWorldPos);
            vec3 Nw = normalize((vec4(mix(normal, normalize(vNormal), smoothstep(4.0, 40.0, length(cameraPosition - vWorldPos)) * 0.8), 0.0) * viewMatrix).xyz), R = reflect(-Vw, Nw);
            float fr = 0.035 + 0.965 * pow(1.0 - max(dot(Nw, Vw), 0.0), 5.0);
            vec3 sky = skyColor(normalize(vec3(R.x, abs(R.y) + 0.05, R.z))) * smoothstep(-0.1, 0.7, R.y);
            sky = mix(sky, vec3(dot(sky, vec3(0.3, 0.55, 0.15))), 0.65);
            reflectedLight.indirectDiffuse += (sky * fr * 0.7 + uLightColor * terrainShadowAt(vWorldPos) * pow(max(dot(R, uSunDir), 0.0), 24.0) * 0.06) * gWet;
          }`,
      };
    } else if (kind === 'rock') {
      opts = {
        key: 'prop-rock',
        fragmentPars: `uniform float uSeason; ${MOSS_GLSL}`,
        colorFragment: /* glsl */ `
          {
            // scans from elsewhere, toned toward Rainier's grey andesite
            float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
            diffuseColor.rgb = mix(vec3(l) * vec3(1.02, 1.0, 0.97), diffuseColor.rgb, 0.45);
          }`,
        normalFragment: /* glsl */ `
          ${MOSSY(0.42)}
          if (uSeason > 1.5 && vWorldPos.y > 480.0) {
            // winter: snow settles on the upward faces
            vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
            float snow = smoothstep(0.3, 0.6, wn.y + (vnoise(vWorldPos.xz * 6.0) - 0.5) * 0.4) * smoothstep(480.0, 860.0, vWorldPos.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.89, 0.94), snow);
          }`,
      };
    } else {
      opts = { key: 'prop-wood', fragmentPars: MOSS_GLSL, normalFragment: MOSSY(0.3) };
    }
    const m = lambert(atmo, params, opts);
    mats.set(asset, m);
    return m;
  };
  // the gorges appear while walking: have their rock ready
  for (const a of Object.keys(KIND)) if (KIND[a] === 'cliff') material(a);
  const [cards, forest] = await Promise.all([loadCards(assets, { anisotropy }), loadForest(assets)]);
  atmo.uniforms.uMossC = { value: forest.moss };
  return { forest, parts: [...parts.values()], byAsset, material, cards };
}

/**
 * Foliage card atlases baked from the scans (tools/assets/bake): fir branch
 * sprays, whorls and young-tree silhouettes from the fir sapling's real
 * needles, leafy clumps from shrub_04 and bunchgrass from grass_medium_02. rects[i] = { card, uv: [u, v, w, h], size: [w, h] metres }.
 */
export async function loadCards(assets, { anisotropy = 8 } = {}) {
  const rects = await (await fetch(`${assets}/tex/cards.json`)).json();
  const texLoader = new THREE.TextureLoader();
  // loaded before use: the distant-tree impostors are rendered from these at start-up
  const atlas = async (name) => {
    const [map, normalMap] = await Promise.all([
      texLoader.loadAsync(`${assets}/tex/${name}_c.webp`), texLoader.loadAsync(`${assets}/tex/${name}_n.webp`)]);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = normalMap.anisotropy = anisotropy;
    const list = Object.entries(rects).filter(([k]) => k.startsWith(`${name}/`)).map(([, v]) => v);
    const by = (prefix) => list.filter((r) => r.card.startsWith(prefix));
    return { map, normalMap, rects: list, by, size: map.image.width };
  };
  const one = async (name, wrap) => {
    const t = await texLoader.loadAsync(`${assets}/tex/${name}_c.webp`);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = anisotropy;
    if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  };
  const [bough, leaf, grass, meadow, maple, frond] = await Promise.all([atlas('bough_cards'), atlas('leaf_cards'), atlas('grass_cards'), atlas('meadow_cards'), one('maple_leaf'), one('frond', true)]);
  return { bough, leaf, grass, meadow, maple, frond };
}
