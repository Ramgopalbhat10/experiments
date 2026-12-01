import {strToU8, zip} from 'three/addons/libs/fflate.module.js';

const asset = 'assets/homestead.glb';
const readme = `# Homestead in ThreeRT

This is a view of your home, not an editable Homestead save. It contains the placed pieces, their finishes,
the ground, and the camera and sun from the moment you exported. It omits distant scenery and building tools.

1. Install a current ThreeRT client: https://threert.dev/download/
2. Extract this ZIP and serve the extracted folder with a static web server. Keep the files together.
   For example, from that folder run: python3 -m http.server 8000
3. On the same device, open threert://localhost:8000 in ThreeRT. From another device use the server's LAN
   address in place of localhost. If hosted over HTTPS, use threerts://your-host/path instead.

ThreeRT traces the sky, sun, material reflections and light from the lamp and pendant meshes. Browser-only
effects and the building interface are not included. Nothing was uploaded when this ZIP was exported.

Homestead assets: see ASSET-CREDITS.md. The included ThreeRT scene and gameplay libraries are MIT-licensed.
`;

export async function packThreeRT({glb, snapshot, runtime, credits, license}) {
  const digest = async data => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), n => n.toString(16).padStart(2, '0')).join('');
  const sha256 = await digest(glb);
  // Tie the client's code cache key to the model as well as the camera and script.
  const game = strToU8(`// Model SHA-256: ${sha256}\nglobalThis.homesteadSnapshot = ${JSON.stringify(snapshot)};\n${runtime}`);
  const manifest = {
    format: 'threert/1', id: 'homestead-snapshot', name: 'Homestead snapshot', version: '1.0.0',
    minClient: '0.4.0', entry: 'game.js', hash: (await digest(game)).slice(0, 16),
    assets: {[asset]: {size: glb.byteLength, sha256}},
  };
  return new Promise((resolve, reject) => zip({
    'threert.json': strToU8(JSON.stringify(manifest, null, 2)), 'game.js': game,
    [asset]: new Uint8Array(glb), 'README.md': strToU8(readme),
    'ASSET-CREDITS.md': strToU8(credits), 'THREERT-LICENSE.txt': strToU8(license),
  }, {level: 1}, (error, bytes) => error ? reject(error) : resolve(bytes)));
}
