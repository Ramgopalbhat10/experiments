# Rainier Explorer

A hiking game set in **Mount Rainier National Park**, built with three.js. It covers about 41 × 41 km of real terrain around the mountain: glaciers, alpine lakes, waterfalls, trails, fire lookouts and fall colour. You see the park through the hiker's eyes (third person is one key away), carry hiking gear, make camp, cook, listen to the radio and stargaze.


## Run it

There's no build step: it's plain ES modules, with three.js and the compiled WebAssembly in the repository.

```bash
# from the repository root
python3 -m http.server 8000
# then open http://localhost:8000/mount-rainier-explorer/
```

Any static file server works. Options go in the URL:

| Param | Example | Effect |
|---|---|---|
| `at` | `?at=reflection` | Start at a place id (see `src/data/places.js`) |
| `t` | `?t=6.5` | Start time of day (hours) |
| `season` | `?season=summer` | `summer`, `autumn` (default) or `winter` |
| `q` | `?q=high` | Graphics: `low`, `medium`, `high` |
| `lite` | `?lite`, `?lite=0` | Draw with the processor instead of the graphics card (chosen by itself where there is no graphics card), or never do; `?lite=small` also uses less memory |
| `lens` | `?lens=0` | No lens blur when framing a photo, using the binoculars or looking at something close |
| `plain` | `?plain` | Leave textures uncompressed, at half size (what graphics cards without BC formats get) |
| `stats` | `?stats` | Show fps / draw calls |
| `bench` | `?bench` | Run the benchmark (below); `?bench=0.3` runs a shorter one |
| `scale` | `?scale=0.75` | Fix the internal resolution, as a share of the canvas, instead of letting the game choose |
| `governor` | `?governor=0` | Never change resolution or detail to hold 60 fps |
| `ao` | `?ao=0` | Turn ambient occlusion off |
| `view` | `?view=third` | Start behind the hiker instead of first person |
| `detail`, `props`, `sat`, `relief` | `?props=0` | Turn off the scanned ground textures, the scanned models and photo foliage, the satellite colour, or the 10 m lidar relief |
| `shafts` | `?shafts=2` | Light-shaft strength (`0` turns them off) |
| `clouds`, `cover` | `?clouds=0`, `?cover=0.8` | Turn the volumetric clouds off, or set how much of the sky they fill (0–1, default 0.55) |
| `puffs` | `?puffs=1` | Add the old cumulus billboards around the summit |

## Performance

The game aims for a steady 60 fps. It times the GPU (or, in browsers without a GPU timer, watches for late frames) and lowers the internal resolution a little when a scene is too heavy, then raises it again when there is room. Only when the picture is already at its smallest does it drop extras such as ambient occlusion.

To measure your machine, open `?bench` in Chrome or Edge, add `&q=high` or `&q=low` to test another setting, and leave the tab in front for about two minutes. It visits eight places, stands, turns right round and walks at each, then shows frame rate, slowest 1%, CPU and GPU time per frame, draw calls and triangles, with a button to copy the table. Add `&governor=0&scale=1` to test at full resolution throughout.

How the work is kept small (`src/core/work.js`, `src/world/tiles.js`, `src/shadows.js`, `src/perf.js`): new ground is built a few milliseconds per frame, plants are held in tiles that are culled and simplified with distance, shadow maps are redrawn only when the hiker has moved on or the sun has, and nearly every shader is compiled before the first frame is shown.

### Size and memory

Measured in Chromium on a 4-core machine without a graphics card:

| | Without a graphics card | With one (medium, 1280 × 720) |
|---|---|---|
| First visit | 16 MB of files (about 13 MB compressed) | 36 MB of files |
| Later visits | nothing: `sw.js` answers from its own store | nothing |
| Graphics memory | none | about 240 MB, of which textures are about 125 MB |
| Memory, whole browser | about 0.76 GB while hiking at 960 × 540, 0.68 GB after standing still (an empty tab: 0.15 GB); with `?lite=small` 0.74 and 0.65 GB | not measured on a real card |

- **Textures** ship as WebP and are packed into the graphics card's own BC formats while the game loads, in workers. They stay packed in memory.
- **[Blood](https://blood-lang.org/)** does the heavy lifting outside the renderers: one 101 KB module (38 KB compressed), `src/blood/park.wasm`, holds
  - `heights.blood` and `cover.blood`: unpacking the ground, 16 bits a height, and what grows on it;
  - `cells.blood`: the cover kept packed in memory, a third of its size with nothing lost;
  - `squeeze.blood`: the texture packer (as fast as the C++ it replaced on most formats, within 0.4% of its bytes);
  - `gorge.blood`: the ground of a waterfall's gorge, shaped in a worker as you walk. Building the eight largest took 3.6 s of the page's own time in JavaScript and takes 1.4 s now;
  - `lens.blood`: the lens blur of the renderer that needs no graphics card, four pixels at a time;
  - `grain.blood`: small patterns of leaves, grass and grit, made in 5 ms at the start instead of downloaded, that keep near plants and ground crisp.

  Blood is young and promises no compatibility yet, so the built file is kept here and the game never needs the compiler; `src/blood/build.sh` checks, tests and rebuilds it.
- **The land** is a lossless height file with its own coder (`src/land`), written by `tools/pack_land.py`.
- **`sw.js`** keeps the game's files after the first visit and fetches a new release quietly in the background. On localhost it always serves the latest; add `?store` to try it there.

## Without a graphics card

Browsers without a GPU fall back to emulating one, which took about two seconds a frame here. So the game brings its own renderer for that case: about 190 KB of C++ in `src/lite/engine`, compiled to WebAssembly with SIMD and threads, that knows this one landscape and nothing else.

- `soft.js` stands in for three.js's renderer: the game, its world and its physics are the same, and each frame it hands over a list of what is where. `dress.js` tells the C++ side how each material looks.
- The ground is ray-marched a column at a time over a clipmap that is lit in the background. Plants are pictures of the real models from many sides, each with normals, so the sun still lights them. The far view and sky are a panorama, repainted as you walk and as the light changes.
- Drawing runs in a worker. The page keeps its own 60 Hz whatever the picture costs, and the picture's resolution follows the speed of the machine.
- Threads need the page to be cross-origin isolated. Where the host does not send those headers, `sw.js` adds them.

Rebuild with `sh src/lite/engine/build.sh` (clang 18 with wasm-ld). The plant pictures come from `tools/lite`.

It is simpler than the full picture: there are no puddles, and shadows have harder edges.

## Controls

| Key | Action |
|---|---|
| WASD / arrows, Shift, Space | Walk, run, jump |
| Mouse (click to lock) | Look |
| **V** | Third / first person (first person is the default) |
| **1–8** or wheel (first person) | Gear: hands, map, compass, radio, camera, binoculars, flashlight, trekking poles |
| Left click | Use held gear (unfold map, radio on/off, photo, binoculars, flashlight) |
| Right mouse | Look through binoculars; the rangefinder shows distance, elevation and what you're looking at |
| **Q** | Throw a stone: it bounces, clatters off trunks, splashes, or skips across a lake if thrown flat |
| **C** / **E** | Make camp / camp menu: light the fire, cook, sleep, stargaze, pack up |
| **G** | Lie back and stargaze (**X** toggles constellation lines) |
| **Enter** | Radio the ranger in plain words (needs a Jev key, see below) |
| **K** / **N** | Radio music on/off / next track |
| **L** | Flashlight |
| **F** | Fast-travel walking speed |
| **M** / **J** | Paper map (click a place to travel there) / places journal |
| **P** | Photo (click it to download) |
| **[ ]**, **T** | Nudge the clock / time-lapse |
| **U** | Hide HUD |

Gamepads and touch screens (virtual joystick) also work.

## What's in it

**World (real data)**
- Terrain from USGS 3DEP elevation (20 m grid) plus a 10 m layer of fine relief from the lidar-derived 3DEP tiles (gullies, moraines, rock steps, road cuts), drawn as a geometry-clipmap LOD with bicubic heights, CDLOD morphing and skirts. You can see the whole mountain from anywhere in the park.
- Land cover (forest, meadow, rock, snow) classified from Sentinel‑2 imagery. Glaciers, lakes, rivers, trails, roads, buildings and waterfalls come from OpenStreetMap.
- 350+ lakes sit at their surveyed levels with shallow shores that shelve into dark, deeper water. The nearest lake gets a real planar reflection (clouds included), so Reflection Lakes and Tipsoo mirror the mountain.
- 90+ named waterfalls with animated sheets and mist, fire lookouts (Tolmie, Fremont, Gobblers Knob, Shriner, High Rock) whose windows glow at night, and OSM buildings (Paradise Inn, Longmire, Sunrise).
- 45 curated destinations with descriptions, discovery tracking, and a ranger on the radio with a line about each one.

**Matched to the real place**
- Fall colour follows the real ecology. Huckleberry, heather and mountain ash carpet whole slopes of the subalpine band (about 1,350–2,000 m) in bush-sized clumps and drifts, with the odd grassy opening. Lower down the meadows turn vine-maple gold, and higher up they give way to cured grass, pumice and rubble, as at Sunrise. Near and mid-distance shrubs and the far terrain share one colour mosaic, so the hand-off is seamless.
- Distant peaks read as brown and grey andesite, with talus streaked down the fall line, rust staining, and individual stones close up. The satellite finds the rock cleavers on the mountain, and the early-summer snow in its imagery melts out by September.
- Dense subalpine fir and mountain hemlock "tree islands" on a 4 m placement grid, plus lone firs standing in the meadows, as at Paradise and Spray Park. Conifers use three LODs: full branch sprays, a lighter mid-distance mesh, and impostors.
- Named waterfalls are set pieces: a gorge carved into the terrain, a craggy face of broken andesite ledges (wet and dark where the water runs, mossy on the ledges), water simulated down that rock face (gravity, drag, bounces off the ledges, a burst on the pool) and drawn as up to 24,000 drops and clots over a flow-mapped web of foam, a plunge pool, and a footbridge wherever a trail crosses above the lip (Myrtle Falls under the Skyline Trail bridge).
- Paved trails (the Skyline loop) are weathered asphalt with stone edges and post-and-rope lines; dirt trails have packed tread and edge rocks.
- OSM buildings have stone foundations, plank siding, pitched gable roofs (footprints split into wings whose roofs cross like real cross-gables), dormer rows on the lodges, fascia and soffits, stone chimneys, and varied window rows (sky reflected in the glass, warm light at night). The fire lookouts share the same scanned siding, stone, shingles and glass.
- Lakes have shelving shores, boulders and sedges at the waterline. You arrive on a low shore with open water toward the mountain.
- Fair-weather cumulus build over the ranges and on the lee of the summit, as on a September afternoon at Paradise. The high cone is dark reddish andesite against the glaciers.
- By default you start at the Myrtle Falls viewpoint at 3:30 PM in autumn.

**Look (photo-real materials)**
- Photo-scanned models from Poly Haven (CC0): mossy and grey boulders, rock faces, stumps, fallen trunks and branches, simplified to three levels of detail and placed by the same ecology rules (pebbles thicken on thin alpine soils).
- Conifers are built from branch sprays baked from a scanned fir sapling's real needles: Douglas fir with open crowns and dead lower limbs, drooping hemlocks, and narrow subalpine fir spires, with bark-textured trunks, mid-distance meshes and impostors rendered from the same trees.
- Maples carry a scanned leaf at every node of their twigs, each hanging, trembling and turning colour on its own, and near firs hang needle sprays of real size along wooden limbs. Huckleberry uses sprays baked from scanned shrubs; the season's palette colours the real leaves (crimson huckleberry, gold vine maple).
- Ground, trails, roads and buildings use scanned textures (grass, forest floor, cliff, talus, snow, gravel; plank siding, stone, shingles). Beyond the near field the ground takes its colour from Sentinel‑2 imagery with the satellite's own shading divided out.
- A physically based atmosphere (Hillaire 2020: Rayleigh and Mie scattering, ozone, multiple scattering): the sky, the colour of the sunlight and sky light, and the aerial perspective that turns distant ridges blue come from one model, from noon through golden hour and twilight to the moonlit night.
- Volumetric clouds raymarched through 3D Perlin-Worley noise with sunlit tops, flat grey bases and silver linings, temporally accumulated, and casting moving shadows across the terrain.
- Two sun-shadow cascades: a crisp map around the hiker and a far one about 2 km across, so forests and fir clumps shade the slopes (medium and high quality).
- An exposure that follows the light like a photographer's, daylight white balance and AgX tone mapping, valley mist that pools in low ground, and volumetric light shafts marched through the sun's shadow map. A baked terrain shadow lets the mountain cast shadows for kilometres at sunset.
- Glacier crevasse fields where the ice steepens, dirty lower ice and debris-covered snouts; snow and ice catch a sheen toward the sun and glints close up. Snags, and a weathered-rock shader on the waterfall ledges.
- Shade with weight: skylight fades under the trees, the exposure opens up beneath them or behind a ridge and stops down against a low sun; damp ground, dew sheen and trail puddles that mirror the sky (`wet.glsl.js`).
- Conifer needles let light through when the sun is behind them and scatter it inside the crown; broadleaf crowns grow in lobes on real limbs. The lowland old growth (Grove of the Patriarchs, Longmire, Carter, Christine) has its own layer, `src/world/oldgrowth.js`: Douglas firs and redcedars that flare into mossy buttresses, a floor of sword fern, wood sorrel, broad-leaved herbs and moss cut from scans, nurse logs you have to walk around, cobbles on the river bars, and damp air that pales the trunks with distance.
- Screen-space ambient occlusion (depth only, half resolution, medium and high quality) grounds shrubs, trees and rocks. Conifers are self-shadowed inside the crown.
- Real night sky: bright-star catalogue and constellations rotated by local sidereal time for the in-game date, plus a Milky Way along the true galactic plane.

**How it responds**
- Plants bend aside as you push through them and spring back behind you; bushes, grass, sedges and ferns all share one set of touch points.
- Boots leave lugged prints in snow and dirt, and kick up dust, snow, needles or spray depending on the ground. Wading slows you, and landing from a jump gives at the knees.
- Loose stones and fir cones are rigid bodies: they roll when nudged, run on down steep slopes, bounce harder on rock than on duff, and sink or skip in water. Boots and stones send rings across the lakes and their reflections.
- You can't stride off a cliff, straight up one, or down a rock face from ledge to ledge: the hiker follows the edge.
- Winter loads the conifers and roofs with snow, and vine maples stand bare.

**Play**
- First-person hands holding each item, modelled part by part in physically based surfaces (`gear.js`): a scuffed orange handheld radio with an LCD, a brass compass with a live needle under glass, the folded topo map showing where you are, a card-sleeved single-use camera, armoured binoculars with coated lenses, a knurled flashlight and cork-gripped trekking poles. They reflect the current sky, sun and treeline as you turn.
- Walkable footbridges where trails cross rivers: log spans over the smaller ones, suspension bridges over the wide glacial beds (`footbridges.js`).
- Energy drains as you hike and comes back from cooking (coffee, huckleberry oatmeal, chili, s'mores and more) and sleep.
- Camp anywhere flat: a two-pole tent, a fire ring of scanned stones with volumetric flames, coals, sparks and smoke, logs to sit on, and a stove with a steaming pot. Each piece settles on the slope, and nothing grows through it.
- The radio plays procedural fingerpicked guitar in five tracks (Karplus–Strong strings, no audio files). There's also procedural wind, water, birdsong, marmots and footsteps.

## Talk to the ranger (Jev)

The ranger on the radio can be driven by [Jev](https://typesafe.ai/blog/introducing-system-one-models-and-jev), TypeSafe's "System One" decision model, available through OpenRouter. Jev doesn't write text. It reads the game state plus typed questions and returns typed answers with probabilities in one fast call (typically 70–500 ms), so every word the ranger says is still hand-written.

Open **Settings (O)**, paste your OpenRouter key under **Ranger AI · Jev key**, then press **Test**. The key is stored only in your browser (localStorage) and sent only to `openrouter.ai`. Once a key is set:

- **Press Enter to radio the ranger in plain words.** For example: "take me somewhere with a lake at sunset", "where should I go for fall colour?" then "take me there", "skip to night", "switch to winter", "make camp", "hand me the binoculars", "what am I looking at?". One Jev call turns the message into:
  - an intent: travel, recommend, time, season, camp, stargaze, gear, info or small talk
  - a destination (one of the 45 places)
  - a time of day, a season, a piece of gear, and a reply type

  The game then acts on the answer. If Jev isn't confident, the ranger asks you to say again.
- **The chatter reacts to what you're doing.** The game samples the state every 2 s and notes events such as a sunset, making camp, low energy or reaching snow. After an event, or during a long quiet stretch, one Jev call decides whether the ranger should speak at all. It also picks the best of 50 hand-written lines ([`src/data/ranger.js`](src/data/ranger.js)).

A command call is about 3k input tokens (about $0.0001); a chatter call is about 1.2k. Output tokens are free. Without a key, the radio falls back to the stock lines and nothing is sent anywhere. The Decisions endpoint is alpha, so everything that knows its shape lives in [`src/gameplay/jev.js`](src/gameplay/jev.js).

## Launch trailer

Open `?trailer` (or click **Watch the trailer** on the title screen) and press **Play trailer**. The game goes fullscreen, pre-loads every location for a few seconds, and then plays a one-minute launch trailer live:

- 14 scripted camera moves (Paradise, Myrtle Falls, the Skyline Trail, Glacier Vista, Sunrise, Eunice and Louise lakes, Fremont Lookout at sunset, first-person gameplay, camp, stars and a Reflection Lakes finale)
- titles and location labels
- an original score, with every cut on the beat

**To record it:** start your screen recorder (QuickTime: *File › New Screen Recording*; OBS: *Display Capture* at 60 fps), then press Play trailer. `?trailer` runs on high quality by default, and `?trailer&q=medium` suits slower laptops. Press Esc to stop.

On a machine without a GPU, [`tools/trailer`](tools/trailer) renders the same shot list offline, frame by frame, through the game's `?cine` mode:

```sh
cd tools/trailer
python3 score.py                                   # 60 s score -> score.wav
node render.js frames 1600 900 24 all              # frames/<shot>/NNNN.png (slow without a GPU)
python3 compose.py frames rainier_trailer.mp4      # titles, edit, H.264 + AAC at 1080p
```

## Project layout

```
index.html            HUD, panels, import map
src/main.js           boot, renderer, frame loop
src/world/            heightfield, terrain (clipmap), atmosphere (palette + physatmo), sky, skylight, stars,
                      volclouds, foliage + vegetation, paths, water, waterfalls, structures
src/player/           character, controller (3rd/1st person, stargazing)
src/gameplay/         game (gear, energy, radio, camp menu), camp, campsite (tent, fire, stove), viewmodel (hands),
                      ranger + jev (the Jev-powered radio)
src/ui/               HUD, paper map
src/data/             places, radio lines, ranger line library
src/audio.js          ambience + radio music
src/perf.js           GPU timer, resolution governor, benchmark
src/shadows.js        cached sun shadow maps; src/core/work.js: per-frame building budget
src/gpu/              the WebGPU renderer (see below)
src/lite/             the renderer for machines without a graphics card: C++ in engine/, compiled to WebAssembly
src/blood/            what is written in Blood: heights, land cover, texture packing, gorges, lens, close-up patterns
src/tex/              textures: loading, and the worker that packs them
src/land/             the height file's coder
sw.js                 keeps the game after the first visit; adds the headers threads need
src/post.js           occlusion and contact shadows, temporal anti-aliasing, motion blur, bloom, light shafts,
                      HDR grade (AgX), binocular mask
src/trailer/          ?trailer: shot list, live player and title overlay
tools/build_data.py   bakes tools/land/ from the source datasets; tools/pack_land.py packs it into assets/
tools/shapes.mjs      bakes the hiker's clothes and hands; tools/vendor.mjs: vendor/three and the list of modules in index.html
tools/trailer/        offline trailer render, score synthesis, edit/encode
assets/               heights.bin, flags, cover, relief and satellite.webp, features.json, trailer-score.mp3,
                      tex/ (scanned ground maps, baked fir and leaf cards),
                      models/ (scanned rock and forest-floor packs + their textures)
tools/assets/         Poly Haven fetch, model simplification, foliage card baking
```

## Rebuilding the data

```bash
pip install numpy pillow
python3 tools/build_data.py     # downloads tiles into tools/.cache, writes tools/land/ and assets/features.json
python3 tools/pack_land.py      # packs tools/land/ into assets/
```

The photo-real assets are rebuilt from Poly Haven downloads:

```bash
cd tools/assets && npm install
python3 fetch_polyhaven.py        # CC0 scans into tools/.cache/polyhaven
node build_models.mjs             # assets/models/*.json (glTF: split, simplified to LODs, meshopt)
python3 build_textures.py         # assets/models/tex/*.webp
python3 build_forest.py           # assets/tex: fern, herb and moss cut-outs, the moss carpet, old bark
node bake/bake_cards.mjs && python3 bake/pack_cards.py   # fir and leaf card atlases
python3 build_leaves.py           # assets/tex: maple leaves and the close-up conifer mat (ambientCG)
python3 ../build_satellite.py     # assets/satellite.webp from the Sentinel-2 tiles
python3 ../build_detail.py        # assets/detail.webp: 10 m relief from zoom-14 3DEP tiles
```

`terrain.png` stores elevation in decimetres across the R/G channels, with flags (lake, river, road, glacier) in B. `landcover.png` holds forest, meadow and snow in R/G/B. `features.json` holds vectors in local metres (x east, z south), with the origin at 46.845°N, 121.715°W.

## Rendering

Every object goes through one pipeline. World materials share `lambert()` / `stylize()` in `src/world/materials.js`, and the hand-held gear uses three.js's physical material lit by the same sky.

1. **Sky as the HDR image.** A photographed HDRI is right for one hour of one day, and this sun moves. So the game renders its own sky, cirrus and lit ground into an HDR panorama and filters it into six roughness bands (GGX, split sum) and one for diffuse light (`skylight.js`). They refresh as the sun moves.
2. **Materials.** Scanned albedo and normal maps, with roughness in the normal map's alpha. GGX highlights from the sun or moon, and energy taken by the reflection is taken from the diffuse.
3. **Shadows.** Two cached sun cascades, a baked shadow of the mountain, half-resolution ambient occlusion for skylight only, and screen-space contact shadows for sunlight only.
4. **Reflections.** The nearest lake is a true mirror view. Streams, puddles, wet rock and the lakes on low quality march the last finished frame (`shaders/mirror.glsl.js`) and fall back to the sky.
5. **Air.** Physically based scattering, valley mist, light shafts, volumetric clouds.
6. **Temporal anti-aliasing** that also upscales: the scene is drawn at 60–100% size, as the governor sees fit, and resolved at full size.
7. **Motion blur** along each pixel's velocity (camera and the hiker's limbs), a six-level bloom, exposure adaptation, AgX tone mapping, a light sharpen and grain.
8. **A camera's lens**: with the camera raised (`5`) the picture focuses by itself on what is in the middle and blurs by real optics (f/1.8, 40° view); the binoculars and first-person close-ups do so more gently. Without a graphics card the lens works when framing a photo or standing still.

Swaying plants and falling water have no motion vectors of their own, and screen-space reflections only know what was on screen.

A shader stage may only count on 16 textures. The ground uses 15, so think before adding one: Chromium's software renderer allows 32 and will not complain.

For comparing, add to the address: `?ao=0`, `?contact=0`, `?taa=0`, `?mblur=0`, `?ssr=0`, `?shafts=0`, `?governor=0`, `?scale=1`.

## WebGPU

Add `?webgpu` to the address to play the same game on WebGPU. It is the whole game, and the pictures match WebGL's. Browsers without WebGPU run it on WebGL.

There is one set of shaders. three.js's WebGPU renderer cannot run GLSL, so:

- `src/gpu/program.js` puts together the GLSL program WebGL would have compiled for a material and ties its uniforms and textures to three.js nodes.
- `src/gpu/glsl2wgsl.js` translates it to WGSL.
- `src/gpu/buffers.js` lays out vertex and instance data, `shadows.js` draws the shadow maps, `timer.js` times the passes.

The classes in `src/world` do not know which renderer they are on.

`tools/gpu/compare.mjs` runs the game on both, takes the same pictures and compares every pixel. It uses software rendering, so it checks the picture, not the speed.

## Attribution

- Elevation: USGS 3DEP via [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)
- Land cover derived from [Sentinel‑2 cloudless 2016](https://s2maps.eu) by EOX IT Services GmbH (CC BY 4.0), which contains modified Copernicus Sentinel data (2016)
- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- Photo-scanned textures and models from [Poly Haven](https://polyhaven.com) (CC0). Textures: withered_grass, forest_leaves_04, cliff_side, aerial_rocks_02, rocky_trail, snow_02, river_small_rocks, pine_bark, bark_brown_02, japanese_cedar_bark, weathered_plank_siding, rustic_stone_wall_02, grey_roof_01. Models: rock_moss_set_01, rock_moss_set_02, boulder_01, rock_face_01, rock_face_02, namaqualand_boulder_03, tree_stump_01, dead_tree_trunk, dead_tree_trunk_02, dry_branches_medium_01, namaqualand_cliff_02; the forest floor is cut from fern_02, shrub_sorrel_01, weed_plant_02 and moss_01; the foliage cards are baked from fir_tree_01, fir_sapling_medium, fir_sapling, shrub_04, searsia_lucida, wild_rooibos_bush, grass_medium_01, grass_medium_02 and rocks_ground_01.
- Terrain colour from [Sentinel‑2 cloudless 2016](https://s2maps.eu) by EOX IT Services GmbH (CC BY 4.0), contains modified Copernicus Sentinel data (2016).
- Scanned leaves from [ambientCG](https://ambientcg.com) (CC0): LeafSet010, LeafSet019, LeafSet027.
- The first art direction was inspired by *Firewatch* (Campo Santo). This is a fan experiment. Apart from the Poly Haven and ambientCG scans and the satellite imagery, every model, texture and sound is generated procedurally.
