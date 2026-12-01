import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {strFromU8, unzipSync} from 'three/addons/libs/fflate.module.js';

const base = process.env.GAME_URL || 'http://127.0.0.1:5173';
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH, args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const open = async page => {
  await page.getByRole('button', {name:'Project actions'}).click();
  await page.getByRole('button', {name:'ThreeRT preview', exact:true}).click();
  await page.getByRole('dialog', {name:'ThreeRT preview'}).waitFor();
};
try {
  const page = await browser.newPage({viewport:{width:960,height:540}});
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {if (message.type()==='error') errors.push(message.text());});
  await page.addInitScript(() => localStorage.setItem('homestead-quality', 'low'));
  const lodUrl = /\/models\/[^/]+\/lod(?:-compressed)?\.gltf(?:\?|$)/;
  let releaseLods;
  const lodGate = new Promise(resolve => {releaseLods = resolve;});
  let heldLods = 0;
  await page.route(lodUrl, async route => {
    heldLods++;
    await lodGate;
    heldLods--;
    await route.continue();
  });
  await page.goto(base);
  await page.waitForFunction(() => Number(document.querySelector('#object-count')?.textContent) > 70);
  const count = Number(await page.locator('#object-count').textContent());
  const storageBefore = await page.evaluate(() => JSON.stringify({...localStorage}));
  await page.locator('#light').click();
  await open(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', {name:'Download ThreeRT snapshot'}).press('Enter'),
  ]);
  assert.ok(heldLods > 0, 'The ZIP must finish while optional LOD requests are still held');
  releaseLods();
  assert.equal(download.suggestedFilename(), 'homestead-threert.zip');
  const zip = unzipSync(await readFile(await download.path()));
  const manifest = JSON.parse(strFromU8(zip['threert.json']));
  const asset = Buffer.from(zip['assets/homestead.glb']);
  assert.deepEqual(manifest.assets['assets/homestead.glb'], {size:asset.length, sha256:createHash('sha256').update(asset).digest('hex')});
  assert.equal(asset.toString('ascii', 0, 4), 'glTF');
  const gltf = JSON.parse(asset.toString('utf8', 20, 20 + asset.readUInt32LE(12)));
  assert.equal(gltf.scenes[0].nodes.length, count + 2);
  assert.ok(gltf.images.length > 10 && gltf.images.every(image => Number.isInteger(image.bufferView)));
  assert.ok(gltf.materials.some(m => m.extensions?.KHR_materials_transmission?.transmissionFactor === 1));
  assert.ok(gltf.materials.some(m => m.extensions?.KHR_materials_emissive_strength?.emissiveStrength >= 900));
  assert.ok(gltf.accessors.some(a => a.type === 'VEC2' && a.max?.[0] === 65));
  assert.ok(!gltf.extensionsUsed.includes('KHR_texture_transform') && !gltf.extensionsUsed.includes('EXT_mesh_gpu_instancing'));
  assert.ok(gltf.materials.some(m => /leaves/i.test(m.name) && m.alphaMode === 'MASK' && m.pbrMetallicRoughness.baseColorTexture));
  assert.ok(gltf.materials.some(m => m.name?.endsWith('_linen') && m.pbrMetallicRoughness.baseColorTexture), 'The ZIP must use the detailed bed, not its procedural fallback');
  assert.match(strFromU8(zip[manifest.entry]), /"sunPosition":\[-35,14,26\],"golden":true/);
  await page.getByText('Snapshot downloaded.', {exact:false}).waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.activeElement.id === 'project-toggle');
  assert.equal(await page.evaluate(() => JSON.stringify({...localStorage})), storageBefore);
  assert.deepEqual(errors, []);
  await page.close();

  const mobile = await browser.newPage({viewport:{width:320,height:640}});
  mobile.setDefaultTimeout(120_000);
  await mobile.addInitScript(() => localStorage.setItem('homestead-quality', 'low'));
  await mobile.goto(new URL('/?home=wells-branch&view=ground', base).href);
  await open(mobile);
  assert.ok(await mobile.getByRole('button', {name:'Download ThreeRT snapshot'}).isDisabled());
  await mobile.getByText('Switch to a full view before exporting.', {exact:false}).waitFor();
  const {x, width} = await mobile.getByRole('dialog').boundingBox();
  assert.ok(x >= 0 && x + width <= 320);
  await mobile.keyboard.press('Escape');
  const showExterior = async () => {
    await mobile.getByRole('button', {name:'Project actions'}).click();
    await mobile.getByRole('button', {name:'Exterior view', exact:true}).click();
  };
  await showExterior();
  let blocked = false;
  const exporterUrl = /\/(?:src\/threert\/export\.js|assets\/export-[^/]+\.js)(?:\?|$)/;
  await mobile.route(exporterUrl, route => {
    blocked = true;
    return route.abort();
  });
  await open(mobile);
  const button = mobile.getByRole('button', {name:'Download ThreeRT snapshot'});
  await button.click();
  const reloadHint = mobile.getByText('Reload Homestead before trying again.', {exact:false});
  await reloadHint.waitFor();
  assert.ok(blocked && await button.isDisabled());
  await mobile.keyboard.press('Escape');
  await open(mobile);
  await reloadHint.waitFor();
  assert.ok(await button.isDisabled());

  await mobile.unroute(exporterUrl);
  await mobile.reload();
  await showExterior();
  await open(mobile);
  const [recovered] = await Promise.all([mobile.waitForEvent('download'), button.click()]);
  assert.equal(recovered.suggestedFilename(), 'homestead-threert.zip');
  await mobile.getByText('Snapshot downloaded.', {exact:false}).waitFor();
  console.log(`PASS: exported ${count} pieces and ${gltf.images.length} embedded textures with optional LODs held; verified glass, lights, ZIP, cutaway guard and reload recovery`);
} finally {await browser.close();}
