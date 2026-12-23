import { picture, pictures } from '../tex/squeeze.js';

/**
 * Photo-scanned ground detail (Poly Haven, CC0): colour and normal maps for
 * each ground type (roughness in the normal map's alpha), packed into two
 * texture arrays so the terrain shader needs just two samplers. Layer order matches TERRAIN_LAYERS below.
 */
export const TERRAIN_LAYERS = ['meadow', 'forest', 'cliff', 'talus', 'trail', 'snow', 'river', 'moss'];

/**
 * Load the terrain layers (and the bark map) at `size` px. `sharp`: samples along a glancing view. The ground
 * reads ten or so of these per pixel, so it is the dearest filtering in the game.
 */
export async function loadDetailTextures(assets, size = 1024, sharp = 8) {
  const base = `${assets}/tex`, layers = (k) => TERRAIN_LAYERS.map((n) => `${base}/${n}_${k}.webp`), one = (name, use) => picture(`${base}/${name}.webp`, { use, sharp, max: size });
  const d = {
    color: pictures(layers('c'), size, { use: 'color', sharp }),
    normal: pictures(layers('n'), size, { use: 'normal', sharp: Math.max(1, sharp / 2) }),
    barkColor: one('bark_c', 'color'), barkNormal: one('bark_n', 'normal'),
    trailColor: one('trail_c', 'color'), trailNormal: one('trail_n', 'normal'),
    riverColor: one('river_c', 'color'),
  };
  await Promise.all([d.color.userData.ready, d.normal.userData.ready]);
  return d;
}
