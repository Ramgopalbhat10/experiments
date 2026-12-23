/*
 * Shadow maps for the WebGPU renderer, drawn when and how WebGLRenderer draws them: renderer.shadowMap.render()
 * is called ahead of every scene, honours autoUpdate and needsUpdate, and can be wrapped (as src/shadows.js does).
 * three's own for WebGPU belong to its node materials' lights, which the game's GLSL materials do not use.
 */
import * as THREE from 'three';

/** A light's shadow map, made when first asked for. */
export function mapOf(light, renderer) {
  const s = light.shadow, { x: w, y: h } = s.mapSize;
  if (!s.map) {
    s.map = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const d = s.map.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    d.name = `${light.name || 'light'}.shadowMap`;
    d.compareFunction = renderer.reversedDepthBuffer ? THREE.GreaterEqualCompare : THREE.LessEqualCompare;
    d.minFilter = d.magFilter = THREE.LinearFilter;
  }
  return s.map;
}

const CAST = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

export function shadowMaps(r) {
  const map = Object.assign(r.shadowMap, { autoUpdate: true, needsUpdate: false });
  const plain = {}, cut = new WeakMap();
  /** The depth-only material something casts its shadow with. */
  function caster(object, material) {
    const side = material.shadowSide ?? CAST[material.side], holes = material.alphaTest > 0 && (material.map || material.alphaMap);
    let d = object.customDepthMaterial;
    if (!d && !holes) return plain[side] ||= new THREE.MeshDepthMaterial({ side });
    if (!d) { d = cut.get(material); if (!d) cut.set(material, d = new THREE.MeshDepthMaterial()); }
    d.side = side; d.map = material.map || null; d.alphaMap = material.alphaMap || null; d.alphaTest = material.alphaTest;
    return d;
  }

  map.render = (lights, scene, camera) => {
    if (!map.enabled || (!map.autoUpdate && !map.needsUpdate) || !lights.length) return;
    const target = r.getRenderTarget(), auto = r.autoClear, own = r.getRenderObjectFunction();
    r.autoClear = true;
    r.setRenderObjectFunction((object, sc, cam, geometry, material, ...rest) => {
      if (object.castShadow) r.renderObject(object, sc, cam, geometry, caster(object, material), ...rest);
    });
    for (const light of lights) {
      const s = light.shadow, cam = s.camera;
      if (!s.autoUpdate && !s.needsUpdate) continue;
      if (cam.coordinateSystem !== r.coordinateSystem || (r.reversedDepthBuffer && !cam.reversedDepth)) {
        cam.coordinateSystem = r.coordinateSystem;
        cam._reversedDepth = r.reversedDepthBuffer;
        cam.updateProjectionMatrix();
      }
      s.updateMatrices(light);
      cam.layers.mask = camera.layers.mask;
      r.setRenderTarget(mapOf(light, r));
      r.render(scene, cam);
      s.needsUpdate = false;
    }
    r.setRenderObjectFunction(own);
    r.setRenderTarget(target);
    r.autoClear = auto;
    map.needsUpdate = false;
  };

  const render = r.render.bind(r);
  let inside = false;
  r.render = (scene, camera) => {
    if (!inside && map.enabled) {
      const lights = [];
      scene.traverseVisible((o) => { if (o.isLight && o.castShadow && o.layers.test(camera.layers)) lights.push(o); });
      if (lights.length) { inside = true; try { map.render(lights, scene, camera); } finally { inside = false; } }
    }
    return render(scene, camera);
  };
}
