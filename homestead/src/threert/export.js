import * as THREE from 'three';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {decompress} from 'three/addons/utils/WebGLTextureUtils.js';
import {assetsReady} from '../assets.js';
import {createObject, disposeObject} from '../objects.js';
import {packThreeRT} from './package.js';
import runtime, {credits, license} from 'virtual:homestead-threert';

const maxTextureSize = 1024;
const identity = new THREE.Matrix3();
const textureSlots = ['map', 'normalMap', 'metalnessMap', 'roughnessMap', 'aoMap', 'emissiveMap'];

function dataCanvas(texture) {
  const {data, width, height} = texture.image;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  return canvas;
}

async function exportModel(records, grounds) {
  const scene = new THREE.Scene();
  const objects = [];
  const materials = new Map(), textures = new Map(), geometries = new Map();
  let decoder;

  function readable(texture) {
    if (textures.has(texture)) return textures.get(texture);
    let copy;
    if (texture.isCompressedTexture) {
      // Keep the alpha channel of foliage masks when blitting compressed pixels.
      decoder ??= new THREE.WebGLRenderer({antialias: false, alpha: true, premultipliedAlpha: false});
      copy = decompress(texture, maxTextureSize, decoder);
    } else {
      if (texture.image.data) {
        // GLTFExporter merges roughness/metalness via canvas.drawImage().
        copy = new THREE.CanvasTexture(dataCanvas(texture), texture.mapping, texture.wrapS, texture.wrapT);
        copy.flipY = texture.flipY;
        copy.colorSpace = texture.colorSpace;
      } else copy = texture.clone();
    }
    copy.channel = 0;
    copy.offset.set(0, 0); copy.repeat.set(1, 1); copy.rotation = 0;
    textures.set(texture, copy);
    return copy;
  }

  function materialFor(source, fixture) {
    const key = `${source.id}:${fixture ? 'fixture' : ''}`;
    if (materials.has(key)) return materials.get(key);
    const material = source.userData.glazing ? new THREE.MeshPhysicalMaterial({
      name: 'Clear glazing', color: 0xf6fffe, transmission: 1, roughness: 0.045, ior: 1.5, side: THREE.DoubleSide,
    }) : source.clone();
    material.userData = {};
    material.clippingPlanes = null;
    material.envMap = null;
    // Native emitters are in nits, rather than the browser's small display-relative values.
    if (fixture) material.emissiveIntensity *= 450;
    for (const slot of textureSlots) if (source[slot]) material[slot] = readable(source[slot]);
    // Nonmetallic finishes can share their roughness texture in both slots.
    // A zero metalness factor masks its blue channel and avoids repacking per tint.
    if (!material.metalness && !material.metalnessMap && material.roughnessMap) material.metalnessMap = material.roughnessMap;
    materials.set(key, material);
    return material;
  }

  function geometryFor(source, material) {
    const texture = textureSlots.map(slot => material[slot]).find(Boolean);
    if (!texture) return source;
    // ThreeRT's glTF reader uses TEXCOORD_0 and does not apply KHR_texture_transform.
    // Homestead's maps on each surface share their UV scale. Bake it once per template.
    const {offset, repeat, rotation, center, channel} = texture;
    const matrix = new THREE.Matrix3().setUvTransform(offset.x, offset.y, repeat.x, repeat.y, rotation, center.x, center.y);
    if (!channel && matrix.equals(identity)) return source;
    const key = `${source.id}:${channel}:${matrix.elements.join(',')}`;
    if (geometries.has(key)) return geometries.get(key);
    const uv = source.getAttribute(channel ? `uv${channel}` : 'uv');
    if (!uv) return source;
    const geometry = source.clone(), baked = new Float32Array(uv.count * 2), point = new THREE.Vector2();
    for (let i = 0; i < uv.count; i++) {
      point.fromBufferAttribute(uv, i).applyMatrix3(matrix);
      baked.set([point.x, point.y], i * 2);
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(baked, 2));
    geometries.set(key, geometry);
    return geometry;
  }

  function append(source, parent, fixture = false) {
    const mesh = new THREE.Mesh(geometryFor(source.geometry, source.material), materialFor(source.material, fixture));
    source.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
    parent.add(mesh);
  }

  try {
    for (const record of records) objects.push(createObject(record, {detail: 'full'}));
    // Rebuilt objects may be the first users of a finish's texture.
    await assetsReady();
    for (const ground of grounds) {
      ground.updateWorldMatrix(true, false);
      append(ground, scene);
    }
    for (const object of objects) {
      const group = new THREE.Group(); group.name = object.userData.item; scene.add(group);
      const fixture = ['lamp', 'pendant'].includes(object.userData.item);
      object.updateMatrixWorld(true);
      object.traverseVisible(mesh => { if (mesh.isMesh) append(mesh, group, fixture); });
    }
    return await new GLTFExporter().parseAsync(scene, {binary: true, maxTextureSize});
  } finally {
    for (const object of objects) disposeObject(object);
    for (const resource of [...materials.values(), ...textures.values(), ...geometries.values()]) resource.dispose();
    decoder?.forceContextLoss();
    decoder?.dispose();
  }
}

export async function exportThreeRT({records, grounds, snapshot}) {
  const glb = await exportModel(records, grounds);
  return packThreeRT({glb, snapshot, runtime, credits, license});
}
