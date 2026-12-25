# Manja

First-person rooftop running over the old city of Hyderabad on Sankranti evening. Somebody's kite has been cut; you follow its trailing string (the *manja*) from terrace to terrace, down a scaffold and through the evening street: a bike that has met an auto, two men who will not let it go, gully cricket in the middle of the road, a cow with right of way. You catch it under the Charminar.

An original game: its own story, route, art, sound and interface. It belongs to the first-person free-running genre and borrows nothing else from other games in it.

## Play

Serve the repository root and open `/manja/`:

```bash
python3 -m http.server 8000
```

Needs a browser with WebGL2 and a real GPU. Everything is prebuilt; nothing is fetched from elsewhere.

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

## How it is made

`src/*.blood` is the game: city, Charminar and street as geometry, the townspeople's skinning and traffic, lightmap layout, a BVH and the path tracer that bakes the light, the runner's physics, the bot, hands, kites, birds, and every sound including the music. `web/` is the host: WebGL2 renderer, shaders, audio graph, input, menus.

| File | What it holds |
|---|---|
| `mesh.blood`, `kit.blood` | mesh builder, lightmap charts, building parts and roof clutter |
| `city.blood`, `town.blood`, `charminar.blood` | façades, the route and its neighbours, the monument |
| `folk.blood`, `street.blood` | rigged people and things, their motion, and what goes on in the street |
| `bake.blood` | BVH, path tracer, chart and vertex baking |
| `play.blood` | movement: vaults, climbs, rolls, wall runs, cables, checkpoints; the bot |
| `runner.blood`, `moves.blood` | the runner's own body: captured running, jumping and rolling blended with posed climbs and vaults, a head on a sprung neck that the camera rides, legs placed on the ground |
| `game.blood`, `hands.blood`, `life.blood` | camera, first-person hands, kites, string, pigeons |
| `synth.blood` | footsteps, wind, wings, city bed, voices, horns, engines, strings and drums |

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
```

After any change to the city's geometry the light has to be baked again (the argument is samples per point):

```bash
node tools/bake.mjs 48
```

### Assets

`assets/` is committed ready to use. The tools that make it:

| Tool | What it makes |
|---|---|
| `assets.py`, `sky.py`, `props.mjs`, `foliage.py`, `decals.*` | surface scans, sky light, small props, leaves, signs |
| `rocketbox_dump.py` | reads the avatars the townspeople are cast from (runs in a Python with `bpy`) |
| `drapes.py` | takes the shape of a sari, a salwar suit or a lungi from a model of one, fits it to a body, and marks what hangs from the hips so the game can drape it over both legs as people walk |
| `people.py`, `simplify.mjs` | the twenty townspeople: whose head on whose clothes, complexion, hair, moustache, bindi, bangles, cloth woven and printed afresh, two texture pages each (`NODE_MODULES` must hold `meshoptimizer`) |
| `folk.py`, `attire.py`, `drape.py`, `drape_sim.py`, `skirt.py` | the runner's arms and clothes, the skeleton everybody shares, and the cloth and raster helpers the tools above use |
| `mocap.py` | fits captured motion to their skeleton and cuts loops |
| `moves.py` | captured running, leaping, ducking and rolling, reduced to `moves.blood` |
| `runner_body.py` | the runner's trousers, shirt and shoes, rounded out for a camera inside them |
| `things.py` | vehicles, carts, animals, trees, heaps |
| `folk_pack.mjs`, `ptex.py` | levels of detail, packing, texture layers |
| `bake.mjs`, `denoise.py` | the light |

## Credits

| | |
|---|---|
| Surface scans, props, leaves, skies (`qwantani_late_afternoon_puresky`, `rocky_ridge_puresky`) | [Poly Haven](https://polyhaven.com/), CC0 |
| Townspeople: bodies, faces, clothes and their photographs | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox), MIT, Copyright (c) 2020 Microsoft ([licence](assets/LICENSE-rocketbox.md)); recombined, recoloured and re-dressed by `tools/people.py` |
| Shape of the saris, salwar suit, lungi | [mint.gg](https://mint.gg/) (*Woman in Traditional Sari*, *Indian Old Woman in Sari*, *Indian Woman in Salwar Kameez*, *Bangladeshi Man in Lungi*), CC0; cloth only, refitted and rewoven by `tools/drapes.py` |
| The runner's body, the shared rig, skin photographs | [MakeHuman / MPFB2](https://static.makehumancommunity.org/), CC0; reshaped and dressed by `tools/folk.py` |
| The runner's trousers | Mindfront, MakeHuman community, CC BY 4.0 (changed) |
| The runner's shoes | punkduck, MakeHuman community, CC BY 3.0 (changed) |
| Motion | The data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217. |
| Rozha One, Rajdhani, Noto Sans Telugu | SIL Open Font License |

Street models, all [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), reduced, recoloured or otherwise changed:

| In the game | Model | Author |
|---|---|---|
| bike | [125cc Naked Motorcycle](https://sketchfab.com/3d-models/c8c2a4c00c464c99969b1fc7503b14d2) | drydoctoregg |
| scooter | [Vespa px125](https://sketchfab.com/3d-models/d8d0022e70d048b4a87f7248655f73bf) | alban |
| auto | [Autorickshaw1](https://sketchfab.com/3d-models/51e82b5a013e4eb182a5ba69cef13b5a) | IanWhittaker |
| ambassador | [Hindustan Ambassador](https://sketchfab.com/3d-models/a84ef7126b2b43adb7b4b28a4d42e5fb) | rSquare |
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

Shop names and signs are invented, and the townspeople are nobody in particular. The Charminar follows its published dimensions with simplified ornament; the streets around it are imagined.
