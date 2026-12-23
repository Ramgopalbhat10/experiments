import * as THREE from 'three';

/**
 * Photo-scanned ground detail (Poly Haven, CC0): colour and normal maps for
 * each ground type (roughness in the normal map's alpha), packed into two
 * texture arrays so the terrain shader needs just two samplers. Layer order matches TERRAIN_LAYERS below.
 */
export const TERRAIN_LAYERS = ['meadow', 'forest', 'cliff', 'talus', 'trail', 'snow', 'river', 'moss'];

async function decode(url, size) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high', premultiplyAlpha: 'none' });
  const exact = unpack(bmp, size);
  if (exact) { bmp.close?.(); return exact; }
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, size, size);
  bmp.close?.();
  return g.getImageData(0, 0, size, size).data;
}

/*
 * A 2D canvas multiplies colour by alpha and back, which would round the normals off (their alpha is
 * roughness). A scratch GL context hands the pixels back untouched.
 */
let scratch;
function unpack(bmp, size) {
  if (scratch === undefined) scratch = document.createElement('canvas').getContext('webgl2');
  const gl = scratch;
  if (!gl) return null;
  const t = gl.createTexture(), f = gl.createFramebuffer(), px = new Uint8Array(size * size * 4);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  if (ok) gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.deleteFramebuffer(f); gl.deleteTexture(t);
  return ok && !gl.getError() ? px : null;
}

function arrayTexture(layers, size, srgb, sharp = 8) {
  const data = new Uint8Array(size * size * 4 * layers.length);
  layers.forEach((px, i) => data.set(px, i * size * size * 4));
  const t = new THREE.DataArrayTexture(data, size, size, layers.length);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = sharp;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/**
 * Load the terrain layers (and the bark map) at `size` px. `sharp`: samples along a glancing view. The ground
 * reads ten or so of these per pixel, so it is the dearest filtering in the game.
 */
export async function loadDetailTextures(assets, size = 1024, sharp = 8) {
  const base = `${assets}/tex`;
  const [cols, nors] = await Promise.all([
    Promise.all(TERRAIN_LAYERS.map((n) => decode(`${base}/${n}_c.webp`, size))),
    Promise.all(TERRAIN_LAYERS.map((n) => decode(`${base}/${n}_n.webp`, size))),
  ]);
  scratch?.getExtension('WEBGL_lose_context')?.loseContext();
  scratch = undefined;
  const loader = new THREE.TextureLoader();
  const tex2d = (name, srgb) => {
    const t = loader.load(`${base}/${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = sharp;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return {
    color: arrayTexture(cols, size, true, sharp),
    normal: arrayTexture(nors, size, false, Math.max(1, sharp / 2)),
    barkColor: tex2d('bark_c', true),
    barkNormal: tex2d('bark_n', false),
    trailColor: tex2d('trail_c', true),
    trailNormal: tex2d('trail_n', false),
    riverColor: tex2d('river_c', true),
  };
}
