# Kaapi

First-person running over Bengaluru's Outer Ring Road at Marathahalli, on the evening of the year's first rain. The road has not moved since five. Appa has gone to his night shift at the new metro station and left his flask of filter coffee at home. You take it to him while it is hot: over the terraces of Marathahalli, along a cable to the metro viaduct that is still being built, down its scaffold onto a bus, through the jam and the service road, over the junction and up into the station. Pink tabebuia blossom, torn off by the wind ahead of the rain, blows the way you have to go.

There is no score. There is a thermometer: the coffee loses a little with every second, more in the rain, and some of it spills on a hard landing.

An original game: its own story, route, art, sound, music and interface. It belongs to the first-person free-running genre and borrows nothing else from other games in it. Its engine is the one written for [Manja](../manja), next door.

## Play

Serve the repository root and open `/kaapi/`:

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

The stretch is a real one: about 650 metres of the Outer Ring Road at Marathahalli, across the junction with Varthur Road and Old Airport Road, to the site of [Marathahalli metro station](https://en.wikipedia.org/wiki/Marathahalli_metro_station) on the Blue Line. `tools/map.py` builds the plan from open map data, in the road's own coordinates, and the finished city is then bent along the road's true curve, so every corner lies where it lies in the world.

| What | From |
|---|---|
| The course of the ring road, its service roads and underpass, the crossing, the lanes and which way each carriageway runs | OpenStreetMap |
| The 667 houses nearest the road, one by one, and 4,584 farther off | outlines from OpenStreetMap and Overture Maps, heights from Google's Open Buildings 2.5D (measured from satellite in 2023) |
| 187 shops: which kind stands where | Overture Maps places and OpenStreetMap |
| How far the viaduct had got, where its piers, girders and gantry stood, the school with its yellow buses, the unfinished office block, the barrel roof, the round-cornered building at the junction, the Anjaneya temple, the big trees, the red-earth plot | looked up in satellite pictures and placed by hand; no satellite picture is part of the game |

What is not a copy:

- **Fronts.** No openly licensed street photographs of these exact houses were to be had. Windows, balconies, tiles, boards and shops follow the kinds found there, not each house as it is.
- **Names.** Shop names are invented; only the kind of shop stands at its real place. Badges have been taken off the vehicles. The people are nobody in particular.
- **The metro.** The viaduct's piers, girders and station follow the line's published type and what can be seen from above. The girder gap, scaffold and stairs you use are arranged for the run, and the state of the works is a moment some time ago, not today's.
- **Terraces.** The roofs of the run stand on real outlines, but their heights, stairs, tanks and washing are arranged for a runner.
- **Evening.** An April evening with sun under a rain cloud and a rainbow in the east is made up. The sun stands within a few degrees of where it would on 5 April at six.

## How it is made

`src/*.blood` is the game: city, viaduct, station and street as geometry, the townspeople's motion and hair, traffic, loose objects with weight, lightmap layout, a BVH and the path tracer that bakes the light, the runner's physics, the bot, hands, blossom, and every sound including the music. `web/` is the host: renderers, shaders, audio graph, input, menus.

There are two renderers behind the same calls. `gpu.js` with `wgsl.js` runs on WebGPU and is used wherever the browser offers an adapter that takes a 300 MB buffer. `gfx.js` with `shaders.js` runs on WebGL2 everywhere else. *Drawn with* in the settings, or `?gpu=webgl`, picks the second one. Shadows are 2048 texels a cascade by default; `?shadow=4096` doubles them.

**Rain.** It starts as a few drops over the viaduct and is steady by the junction. One number, how wet the world is where you stand, drives all of it: asphalt darkens and starts to mirror headlights and tail lights, water stands in the hollows with rings in it, concrete and plaster soak from the top down, streaks fall past the eye with the speed you run at, boards and lamps blur, and the sound of it closes in under a roof. The rainbow stands where it has to, 42° around the point opposite the sun, with its paler twin outside it.

**Hair.** Each head carries up to 11,000 triangles of strand cards: strips of a picture of real strands, laid along the lie of the hair. Women and girls with loose hair or a ponytail wear card sets made by hair artists, refitted to their skulls. Short hair, plaits and buns are laid by `tools/locks.py`. Every card rides on two of up to twelve guide strands. The guides are simulated in `hair.blood` a hundred times a second for whoever is within about eleven metres, with gravity, wind, the swing of the head, a fixed length, and contact with neck, shoulders and back. The method is the one [TressFX](https://github.com/GPUOpen-Effects/TressFX) made common; the code is our own. The shader lights hair as threads, with a pale streak off the surface, a warmer one from light that has been through, and a glow against the sun.

**Traffic.** The two main carriageways are full and creep: each queue moves when the one in front does, brakes, rocks on its springs and stops again. West of the middle you see tail lights, east of it headlights, because that is how the road runs. Two-wheelers stand in whatever gap is left, some with a delivery box behind the saddle. A test drives them for two minutes and fails if any two touch.

| File | What it holds |
|---|---|
| `mesh.blood`, `kit.blood` | mesh builder, lightmap charts, building parts and roof clutter |
| `atlas.blood` | the map: footprints, heights, lanes, trees, shops and the road's bend, written by `tools/map.py` |
| `bend.blood` | lays everything along the true curve of the road |
| `city.blood`, `modern.blood`, `front.blood`, `joinery.blood` | houses raised on those footprints: tiled and plastered walk-ups, glass offices, what fills the holes in their walls, the shops underneath |
| `road.blood`, `metro.blood` | carriageways, kerbs, underpass, markings, lamps; piers, girders, gantry, scaffold and station |
| `town.blood`, `street.blood`, `parts.blood` | the terraces and the route, what goes on in the street, carts and stalls |
| `folk.blood`, `crowd.blood`, `hair.blood` | rigged people and things, how people move and react, hair that hangs and swings |
| `traffic.blood`, `phys.blood`, `clutter.blood` | vehicles on their suspension, loose things that can be knocked about, where they lie |
| `bake.blood` | BVH, path tracer, chart and vertex baking |
| `play.blood` | movement: vaults, climbs, rolls, wall runs, the cable, checkpoints; the bot |
| `runner.blood`, `moves.blood`, `hands.blood` | the runner's own body, the head the camera rides on, first-person hands |
| `game.blood`, `life.blood` | camera, coffee, weather, blossom, birds |
| `synth.blood` | footsteps, wind, rain, thunder, city bed, voices, two kinds of horn, engines, and the music |

## Build

Node 22, clang and `wasm-ld` with the wasm32 target, and the [Blood](https://blood-lang.org/) compiler (built and tested with 0.0.22; prebuilt archives are on [GitHub Releases](https://github.com/anomalyco/blood/releases)). Python 3 only for the asset tools.

```bash
blood build kaapi --release --emit cdylib --target wasm32-unknown-unknown -o web/kaapi.wasm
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

`assets/` is committed ready to use. The tools that make it are described in [Manja's README](../manja/README.md#assets). New here: `map.py` for this place, `signs.html` with this road's boards in Kannada and English, ten more vehicles in `garage.py`, `axles.py` (puts every wheel on its hub), `debadge.py` (takes the makers' badges off), `turned.py` (gives car panels that face the wrong way a right side), `twins.py` (removes panels a model has twice), `livery.py` (paints the sides of the city bus), `appa.py` (dresses and ages the night watchman), `blossom.py` (the pink tabebuias), `wrist.py` (the runner's watch), `hdr.py` and `sky.py` for the shower cloud.

## Credits

| | |
|---|---|
| Road plan, lanes, building outlines, shops | © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors and [Overture Maps Foundation](https://overturemaps.org/), [ODbL](https://opendatacommons.org/licenses/odbl/); Overture places [CDLA Permissive 2.0](https://cdla.dev/permissive-2-0/). `src/atlas.blood` is a derived database under the ODbL |
| Building heights | [Google Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/), CC BY 4.0 |
| Surface scans, props, loose things, wood and paint of doors and windows, leaves, sky (`belfast_sunset_puresky`) | [Poly Haven](https://polyhaven.com/), CC0 |
| Townspeople: bodies, faces, clothes and their photographs | [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox), MIT, Copyright (c) 2020 Microsoft ([licence](assets/LICENSE-rocketbox.md)); recombined, recoloured and re-dressed by `tools/people.py` |
| Shape of the saris, salwar suit, lungi | [mint.gg](https://mint.gg/) (*Woman in Traditional Sari*, *Indian Woman in Salwar Kameez*, *Bangladeshi Man in Lungi*), CC0; cloth only, refitted and rewoven by `tools/drapes.py` |
| The runner's body, the shared rig, skin photographs | [MakeHuman / MPFB2](https://static.makehumancommunity.org/), CC0; reshaped and dressed by `tools/folk.py` |
| The runner's trousers | Mindfront, MakeHuman community, CC BY 4.0 (changed) |
| The runner's shoes | punkduck, MakeHuman community, CC BY 3.0 (changed) |
| Motion | The data used in this project was obtained from [mocap.cs.cmu.edu](http://mocap.cs.cmu.edu). The database was created with funding from NSF EIA-0196217. |
| Baloo Tamma 2, Anek Latin, Anek Kannada, Noto Sans Kannada, Anton, Lobster, Abril Fatface, Oswald, Alfa Slab One, Playfair Display | SIL Open Font License |

Street models and hair, all [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), reduced, recoloured, stripped of badges or otherwise changed:

| In the game | Model | Author |
|---|---|---|
| saloon | [Volkswagen Polo sedan](https://sketchfab.com/3d-models/004bef020bb34445b2b31e97552cd421) | poormancantaffordto3dmodels |
| hatchback, common | [Suzuki Swift](https://sketchfab.com/3d-models/218c3c0c6afd4d0eb343bd50d8868fd0) | Casacade Models |
| hatchback, tall | [Honda Fit](https://sketchfab.com/3d-models/240e909a9180493ebdc1def6cbdde88f) | Francesco Coldesina |
| old saloon | [Renault Logan 2004](https://sketchfab.com/3d-models/e4f9463f6e004b90bb977d12f6375b9c) | Denis Petrushin |
| SUV | [2015 Hyundai Tucson](https://sketchfab.com/3d-models/7674a3bd168a451daf73fc0a33d39589) | razor24 |
| SUV, and the wheels of the saloon | [2011 Dacia (Renault) Duster](https://sketchfab.com/3d-models/30bc2e09de66426bb67be72c95fa2476) | razor24 |
| van | [Mercedes Benz Sprinter 2006](https://sketchfab.com/3d-models/f69de1315bb049c8946d57f6006acd73) | Max |
| city bus | [Bus](https://sketchfab.com/3d-models/fc497f8e331a4a82895a2d8ee62a8ef8) | Mentalist |
| lorry | [TATA 2515](https://sketchfab.com/3d-models/be4e08a68a0441f8a41619c3abd73a3a) | danieljorge435 |
| digger | [JCB Backhoe Loader 3CX Tractor](https://sketchfab.com/3d-models/5b2d02e1c1c14deba0f9c8d75fff54b6) | Kyle Burton |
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
