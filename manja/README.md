# Manja

First-person rooftop running over the old city of Hyderabad on Sankranti evening. Somebody's kite has been cut; you follow its trailing string (the *manja*) from terrace to terrace, down a scaffold and through the evening street: a bike that has met an auto, two men who will not let it go, gully cricket in the middle of the road, a cow with right of way. You catch it under the Charminar.

An original game: its own story, route, art, sound and interface. It belongs to the first-person free-running genre and borrows nothing else from other games in it.

## Play

Serve the repository root and open `/manja/`:

```bash
python3 -m http.server 8000
```

Needs a browser with WebGPU or WebGL2 and a real GPU. Everything is prebuilt; nothing is fetched from elsewhere.

| | Keyboard and mouse | Gamepad |
|---|---|---|
| Run | WASD | left stick |
| Look | mouse | right stick |
| Jump, climb, kick off a wall, let go of the cable | Space | A |
| Slide; tap just before a long drop ends for a faster roll | Shift or C | B |
| Back to the last roof | R | |

The body does the rest by itself. Run at a low wall and it goes over on one hand, or on both with the knees through between them. Run at a high one and it takes two steps up the face, hangs, pulls, gets a knee on the edge and stands. A long drop is rolled off over one shoulder when the way ahead is clear, or taken in the knees when something stands there to be jumped.

Jumps are a runner's, not a superhero's: how far one carries depends on the speed behind it, and the wide gaps need a full run-up. A jump or slide pressed during a roll is kept and happens as soon as the feet are down. *Level head* in the settings keeps the horizon still for anyone who gets motion sick.

Touch: left half moves, right half looks, two buttons for jump and slide. *Watch a run* plays the route with the built-in bot.

## The place

The street is a real one: Pathergatti Road in Hyderabad, from Machli Kaman past the fountain at Gulzar Houz and the Char Kaman arch to the Charminar. The plan is built from open map data by `tools/map.py`. The outline of every building within about 150 m of the road (1,367 of them) comes from OpenStreetMap and Overture Maps, its height from Google's Open Buildings 2.5D (measured from satellite in 2023), and the lanes, crossing and square stand where the map has them. The run goes over the row of houses on the west side of the road.

What is not a copy:

- **Fronts.** No openly licensed street photographs of these exact houses were to be had, so doors, windows, balconies and shops follow the kinds found there, not each house as it is.
- **Straightening.** The road is turned to run due north and evened out by a few metres. The last hundred metres before the monument are about an eighth longer than on the map, and the gateways and the fountain sit a few metres from their surveyed spots.
- **Roofs.** The eleven roofs of the run have heights a runner can manage, and the two houses under the cable stand lower than measured so that it hangs free. Walls, stairs, scaffolds and what stands on the terraces are arranged for the run.
- **Names.** Shop names are invented, and the townspeople are nobody in particular. The monuments follow their published dimensions with simplified ornament.

## How it is made

`src/*.blood` is the game: city, Charminar and street as geometry, the townspeople's motion and hair, traffic, loose objects with weight, lightmap layout, a BVH and the path tracer that bakes the light, the runner's physics, the bot, hands, kites, birds, and every sound including the music. `web/` is the host: renderers, shaders, audio graph, input, menus.

There are two renderers behind the same calls. `gpu.js` with `wgsl.js` runs on WebGPU and is used wherever the browser offers an adapter that takes a 300 MB buffer. `gfx.js` with `shaders.js` runs on WebGL2 everywhere else. *Drawn with* in the settings, or `?gpu=webgl`, picks the second one. They draw the same picture; `node tools/twins.cjs` renders the same moments of the run through both and prints how far apart they are. WebGPU adds three things:

- **Depth counted from the far end**, so windows and trim hundreds of metres off no longer sink into their walls.
- **Hidden houses are left out.** What was in sight a frame ago is drawn first. A compute pass then tests every other block of the city against its depth, and whatever passes is drawn in the same frame, so nothing pops up late.
- **Depth first, then light**, so each pixel of the street is lit once.

| File | What it holds |
|---|---|
| `mesh.blood`, `kit.blood` | mesh builder, lightmap charts, building parts and roof clutter |
| `atlas.blood` | the map: footprints, heights and lanes, written by `tools/map.py` |
| `city.blood`, `front.blood`, `joinery.blood` | houses raised on those footprints, what fills the holes in their walls, the shops underneath |
| `town.blood`, `charminar.blood`, `street.blood` | the route, the monument with its gateways and fountain, and what goes on in the street |
| `folk.blood`, `crowd.blood`, `hair.blood` | rigged people and things, how people move and react, hair that hangs and swings |
| `traffic.blood`, `phys.blood`, `clutter.blood` | vehicles on their suspension, loose things that can be knocked about, where they lie |
| `bake.blood` | BVH, path tracer, chart and vertex baking |
| `play.blood` | movement: vaults, climbs, rolls, wall runs, cables, checkpoints; the bot |
| `runner.blood`, `moves.blood` | the runner's own body: captured running, jumping and rolling blended with posed climbs and vaults, a head on a sprung neck that the camera rides, legs placed on the ground |
| `game.blood`, `hands.blood`, `life.blood` | camera, first-person hands, kites, string, pigeons |
| `synth.blood` | footsteps, wind, wings, city bed, voices, horns, engines, strings and drums |

**Hair.** Each head carries up to 11,000 triangles of strand cards: strips of a picture of real strands, laid along the lie of the hair. Women and girls with loose hair or a ponytail wear card sets made by hair artists, refitted to their skulls. Short hair, plaits and buns are laid by `tools/locks.py`. Every card rides on two of up to twelve guide strands. The guides are simulated in `hair.blood` a hundred times a second for whoever is within about eleven metres, with gravity, wind, the swing of the head, a fixed length, and contact with neck, shoulders and back. The method is the one [TressFX](https://github.com/GPUOpen-Effects/TressFX) made common; the code is our own. The shader lights hair as threads, with a pale streak off the surface, a warmer one from light that has been through, and a glow against the sun.

**Traffic.** Forty-five autos, cars, carriers, scooters, motorcycles and bicycles go up and down Pathergatti Road on the left, round the fountain and back, each with somebody driving and many with somebody behind. They steer for a point on their way ahead, slow for bends, follow whoever is in front, and give way when two would block each other. A test drives them for two minutes and fails if any two touch or one stops for good.

## Build

Node 22, clang and `wasm-ld` with the wasm32 target, and the [Blood](https://blood-lang.org/) compiler (built and tested with 0.0.22; prebuilt archives are on [GitHub Releases](https://github.com/anomalyco/blood/releases)). Python 3 only for the asset tools.

```bash
blood build manja --release --emit cdylib --target wasm32-unknown-unknown -o web/manja.wasm
```

Tests and a full run of the route by the bot (it must finish without falling):

```bash
blood check && blood test
```

```bash
node tools/run_bot.mjs
node tools/clear_path.mjs   # nothing drawn stands where the runner's eyes go
node tools/arms.mjs         # no arm jumps from one step to the next, every hand that takes hold of an edge gets there, and no leg goes through a wall
node tools/twins.cjs        # both renderers draw the same picture (needs Playwright and a browser with WebGPU)
```

After any change to the city's geometry the light has to be baked again (the argument is samples per point):

```bash
node tools/bake.mjs 48
```

### Assets

`assets/` is committed ready to use. The tools that make it:

| Tool | What it makes |
|---|---|
| `map.py` | `atlas.blood`, from map extracts (see its header for the files it reads) |
| `openings.py` | windows, doors, shutters, gates and shop insides, built joint by joint in Blender from scanned wood and paint |
| `signs.html`, `goods.html`, `sheet.cjs`, `goods.py`, `decals.*` | shop boards, packets and labels, all with invented names |
| `assets.py`, `sky.py`, `props.mjs`, `foliage.py` | surface scans, sky light, small props, leaves |
| `rocketbox_dump.py` | reads the avatars the townspeople are cast from (runs in a Python with `bpy`) |
| `drapes.py` | takes the shape of a sari, a salwar suit or a lungi from a model of one, fits it to a body, and marks what hangs from the hips so the game can drape it over both legs as people walk |
| `people.py`, `simplify.mjs` | the twenty townspeople: whose head on whose clothes, complexion, moustache, bindi, bangles, cloth woven and printed afresh, two texture pages each (`NODE_MODULES` must hold `meshoptimizer`, `HAIR` the folder of hair sets) |
| `locks.py`, `hair.py` | strand cards and their guides; plaits, buns, flowers and ribbons. Run on its own, `locks.py` makes the page of strands all heads share |
| `folk.py`, `attire.py`, `drape.py`, `drape_sim.py`, `skirt.py` | the runner's arms and clothes, the skeleton everybody shares, and the cloth and raster helpers the tools above use |
| `mocap.py`, `motion.py`, `motion_dump.py` | fit captured motion to their skeleton and cut it into clips |
| `moves.py` | captured running, leaping, ducking and rolling, reduced to `moves.blood` |
| `runner_body.py` | the runner's trousers, shirt and shoes, rounded out for a camera inside them |
| `garage.py`, `hidden.py` | vehicles: the auto-rickshaw is modelled here, the rest are taken apart into body, bars and wheels, weathered and baked; and which of their triangles can never be seen |
| `things.py`, `loose.py` | carts, animals, trees, heaps; small things that can be kicked about |
| `folk_pack.mjs`, `ptex.py` | levels of detail, packing, texture layers |
| `bake.mjs`, `denoise.py` | the light |

## Credits

| | |
|---|---|
| Street plan and building outlines | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors and [Overture Maps Foundation](https://overturemaps.org/), [ODbL](https://opendatacommons.org/licenses/odbl/). `src/atlas.blood` is a derived database under the same licence |
| Building heights | [Google Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/), CC BY 4.0 |
| Surface scans, props, loose things, wood and paint of doors and windows, leaves, skies (`qwantani_late_afternoon_puresky`, `rocky_ridge_puresky`) | [Poly Haven](https://polyhaven.com/), CC0 |
| Townspeople: bodies, faces, clothes and their photographs | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox), MIT, Copyright (c) 2020 Microsoft ([licence](assets/LICENSE-rocketbox.md)); recombined, recoloured and re-dressed by `tools/people.py` |
| Shape of the saris, salwar suit, lungi | [mint.gg](https://mint.gg/) (*Woman in Traditional Sari*, *Indian Woman in Salwar Kameez*, *Bangladeshi Man in Lungi*), CC0; cloth only, refitted and rewoven by `tools/drapes.py` |
| The runner's body, the shared rig, skin photographs | [MakeHuman / MPFB2](https://static.makehumancommunity.org/), CC0; reshaped and dressed by `tools/folk.py` |
| The runner's trousers | Mindfront, MakeHuman community, CC BY 4.0 (changed) |
| The runner's shoes | punkduck, MakeHuman community, CC BY 3.0 (changed) |
| Motion | The data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217. |
| Rozha One, Rajdhani, Baloo Tamma 2, Noto Sans Telugu, Noto Nastaliq Urdu, Anton, Lobster, Abril Fatface, Oswald, Alfa Slab One, Playfair Display, Yatra One, Ramabhadra | SIL Open Font License |

Street models and hair, all [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), reduced, recoloured or otherwise changed:

| In the game | Model | Author |
|---|---|---|
| bike | [125cc Naked Motorcycle](https://sketchfab.com/3d-models/c8c2a4c00c464c99969b1fc7503b14d2) | drydoctoregg |
| scooter | [Vespa px125](https://sketchfab.com/3d-models/d8d0022e70d048b4a87f7248655f73bf) | alban |
| sports bike | [pulsar 135 ls](https://sketchfab.com/3d-models/36d04d99171e4d59b540c25d8650dbd5) | e-restrepo1114 |
| hatchback | [Maruti suzuki wagon r](https://sketchfab.com/3d-models/e6a63979813c4ee8953a740f05aa3d9e) | Gouravsuthar |
| small car | [Tata Nano](https://sketchfab.com/3d-models/b40695a12723449dbdc5976700c8f1b6) | BumpkinCZ |
| goods carrier | [Tuktuk](https://sketchfab.com/3d-models/16c27d91f19641d4b6a317d08a34c6e9) | a.hiru60 |
| panipuri cart | [Panipuri Cart (indian appetizers)](https://sketchfab.com/3d-models/b037fdaefe0546f6b485c16253e9429a) | Bongblender |
| loose long hair | [Long Black Hair for Character](https://sketchfab.com/3d-models/6c06611cf3454b978c01bb98368198b2) | Marc Sawyer |
| ponytail | [Ponytail Hair for Character](https://sketchfab.com/3d-models/8ddc5c1c6cda49bc80c9f3a675b0a6c4) | Marc Sawyer |
| mid-length hair | [Mid-length Hair for Character](https://sketchfab.com/3d-models/fee6362e5f164241b7c8839182be8da4) | Marc Sawyer |
| picture of strands | [Hair For Ray II Demo](https://sketchfab.com/3d-models/aaa7d92979eb439fa2bd83ddebd290e6) | ChamberSu1996 |
| zebu | [Boi Zebu/ bull Zebu](https://sketchfab.com/3d-models/edcd0d2bd8ba4294b49cb9092c21a30e) | plinioranhel |
| cycle | [Vintage Bicycle](https://sketchfab.com/3d-models/1795f6e907634afda88fdaf45f67b279) | VladNeko |
| fruit | [Fruit Stand](https://sketchfab.com/3d-models/b51a0d71217c400eb147d966249320ba) | vijoyanto |
| foodcart | [Indian street food cart and vendor](https://sketchfab.com/3d-models/c2106d6c043f486c8f17275c315326d8) | Mrinal Kukreti |
| epole | [Electric Pole](https://sketchfab.com/3d-models/eb2344a28bec410b973cca7ed1118ec9) | MostafaRadmard |
| charpai | [Indian_Bed](https://sketchfab.com/3d-models/a0c52db7d189489b9d5260a0cea1b6b0) | Francesco Coldesina |
| postbox | [Indian Post Box](https://sketchfab.com/3d-models/59fba50057104b9c9322e4827813ab05) | Geeky_ |
| sack | [Sack_v2](https://sketchfab.com/3d-models/74f60f70effb486faf645519b3dae1a9) | TheDrone |
| sack2 | [Sack_v1](https://sketchfab.com/3d-models/f783ecf9285e409bb0aca8b4292fe153) | TheDrone |
| trash | [Trash / Garbage 002 3D Scan](https://sketchfab.com/3d-models/bf25a01bf66b4e2bbf2772397a67c588) | Alben Tan |
| tarp | [photogrammetry blue garbage bag](https://sketchfab.com/3d-models/fba21404c4a44db58e905e330586f043) | vicente betoret ferrero |
| tank | [Water Tank](https://sketchfab.com/3d-models/11b6ea9cf9c44875a47a034182d5ff31) | Baidhar Hembram |
| barricade | [Barricade fence (Game ready)](https://sketchfab.com/3d-models/cecaa44a38374162b79b0c8b4e64f987) | PT34 |
| bat | [Cricket Bat(Sports)](https://sketchfab.com/3d-models/d2d8e37424cb433a8f16c7f51ac5765f) | Rohit Pawar |
| palm | [Coconut Palm](https://sketchfab.com/3d-models/26e787f2ff2e4c0fb004c3b0210805a3) | evolveduk |
| banyan | [Chinese Banyan (Ficus Microcarpa)](https://sketchfab.com/3d-models/2a0dbcdf8f5d48f5ad79987c7a8170ce) | Valery.Li |
| rubble | [pile of rubble](https://sketchfab.com/3d-models/15a2c91d9bd843419df32d67cc99b267) | iwan14 |
| sand | [A pile of sand](https://sketchfab.com/3d-models/107f6a1f6aa74449bcd32ef136311d86) | 3dhdscan |
