import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import vm from 'node:vm';
import {strFromU8, unzipSync} from 'three/addons/libs/fflate.module.js';
import {bundleNativeEntry} from '../scripts/threert-bundle.mjs';
import {packThreeRT} from '../src/threert/package.js';

const runtime = bundleNativeEntry();
const snapshot = {eye:[2, 1.75, 7], target:[0, 1.5, 0], up:[0, 1, 0], sunPosition:[-35, 38, 26], fov:62, aspect:4/3, golden:false};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pack = (glb, view = snapshot) => packThreeRT({glb, snapshot:view, runtime, credits:'Asset credits', license:'ThreeRT license'});

test('ThreeRT ZIP has the native manifest, byte sizes, asset integrity and cache keys', async () => {
  const glb = Uint8Array.of(0x67, 0x6c, 0x54, 0x46);
  const files = unzipSync(await pack(glb));
  const manifest = JSON.parse(strFromU8(files['threert.json']));
  assert.equal(manifest.format, 'threert/1');
  assert.equal(manifest.entry, 'game.js');
  assert.deepEqual(files['assets/homestead.glb'], glb);
  assert.deepEqual(manifest.assets['assets/homestead.glb'], {size:glb.length, sha256:sha(glb)});
  assert.equal(manifest.hash, sha(files['game.js']).slice(0, 16));
  assert.match(strFromU8(files['README.md']), /threert:\/\/localhost:8000/);
  assert.ok(files['ASSET-CREDITS.md'] && files['THREERT-LICENSE.txt']);
  for (const changed of [await pack(Uint8Array.of(0)), await pack(glb, {...snapshot, golden:true})]) {
    assert.notEqual(JSON.parse(strFromU8(unzipSync(changed)['threert.json'])).hash, manifest.hash);
  }
});

test('bundled ThreeRT SDK builds the model, traced atmosphere and captured camera', async () => {
  for (const golden of [false, true]) {
    const files = unzipSync(await pack(Uint8Array.of(1), {...snapshot, golden, sunPosition:[-35, golden ? 14 : 38, 26]}));
    const objects = new Map(), transforms = new Map(), frames = {};
    const context = vm.createContext({__engine:{
      object:(id, item) => objects.set(item.kind, {...item, id}),
      transform:(id, pose) => transforms.set(id, [...pose]),
      environment:env => {frames.environment = env;},
      settings:value => {frames.settings = value;},
    }});
    vm.runInContext(strFromU8(files['game.js']), context);
    assert.equal(JSON.parse(context.__threert.setup('snapshot', 1)).objects, 3);
    assert.equal(objects.get('model').uri, 'assets/homestead.glb');
    const camera = objects.get('camera');
    assert.equal(camera.camera.fov, snapshot.fov);
    assert.deepEqual(transforms.get(camera.id).slice(0, 3), snapshot.eye);
    assert.equal(frames.settings.camera, camera.id);
    assert.equal(frames.settings.width / frames.settings.height, snapshot.aspect);
    const sun = objects.get('light');
    assert.equal(sun.light.intensity, golden ? 55000 : 95000);
    assert.equal(transforms.get(sun.id)[1], golden ? 14 : 38);
    assert.equal(frames.environment.sky.type, 'atmosphere');
    assert.equal(frames.environment.sky.sun, sun.id);
  }
});
