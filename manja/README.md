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
| Slide; tap just before a hard landing to roll | Shift or C | B |
| Back to the last roof | R | |

Touch: left half moves, right half looks, two buttons for jump and slide. *Watch a run* plays the route with the built-in bot.

## How it is made

`src/*.blood` is the game: city, Charminar and street as geometry, the townspeople's skinning and traffic, lightmap layout, a BVH and the path tracer that bakes the light, the runner's physics, the bot, hands, kites, birds, and every sound including the music. `web/` is the host: WebGL2 renderer, shaders, audio graph, input, menus.

| File | What it holds |
|---|---|
| `mesh.blood`, `kit.blood` | mesh builder, lightmap charts, building parts and roof clutter |
| `city.blood`, `town.blood`, `charminar.blood` | façades, the route and its neighbours, the monument |
| `folk.blood`, `street.blood` | rigged people and things, their motion, and what goes on in the street |
| `bake.blood` | BVH, path tracer, chart and vertex baking |
| `play.blood` | movement, ledges, wall runs, cables, checkpoints, bot |
| `game.blood`, `hands.blood`, `life.blood` | camera, first-person hands, kites, string, pigeons |
| `synth.blood` | footsteps, wind, wings, city bed, voices, horns, engines, strings and drums |

### About the Blood compiler

The source is written in [Blood](https://blood-lang.org/), but **it has not been compiled or checked by the official Blood compiler**, which could not be downloaded where this was made. `tools/bloodlite` is a small stand-in written for this project: it accepts the subset of Blood used here, type-checks it, and compiles it through C to WebAssembly. Expect the official compiler to object to some things.

## Build

Python 3, Node 22 and clang with the wasm32 target.

```bash
python3 tools/bloodlite/bloodlite.py web/manja.wasm src
```

Tests and a full run of the route by the bot (it must finish without falling):

```bash
python3 tools/bloodlite/bloodlite.py --test /tmp/t.wasm src > /tmp/t.txt && node tools/bloodlite/run_tests.mjs /tmp/t.wasm < /tmp/t.txt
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
| `folk.py`, `attire.py` | the thirteen townspeople and the runner's arms: body and face shape, painted skin, hair and beards of strands, jewellery, garments cut in one piece |
| `drape.py`, `drape_sim.py` | hangs those garments with Blender's cloth solver (`BPY_PYTHON` must point at a Python with `bpy`) and bakes the folds |
| `skirt.py` | marks the cloth that hangs from the hips, so the game can drape it over both legs as people walk |
| `mocap.py` | fits captured motion to their skeleton and cuts loops |
| `things.py` | vehicles, carts, animals, trees |
| `folk_pack.mjs`, `ptex.py` | levels of detail, packing, texture layers |
| `bake.mjs`, `denoise.py` | the light |

## Credits

| | |
|---|---|
| Surface scans, props, leaves, skies (`qwantani_late_afternoon_puresky`, `rocky_ridge_puresky`) | [Poly Haven](https://polyhaven.com/), CC0 |
| Human body, rig, shapes, skin photographs, brows, lashes, eyes | [MakeHuman / MPFB2](https://static.makehumancommunity.org/), CC0; reshaped, repainted and dressed by `tools/folk.py` |
| Trousers, shorts, sandals | Elvaerwyn, MakeHuman community, CC BY 4.0 (changed) |
| Jeans | punkduck, MakeHuman community, CC BY 4.0 (changed) |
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

Shop names and signs are invented, and the townspeople are nobody in particular. The Charminar follows its published dimensions with simplified ornament; the streets around it are imagined.
