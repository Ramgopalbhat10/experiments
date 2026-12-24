# Manja

First-person rooftop running over the old city of Hyderabad on Sankranti evening. Somebody's kite has been cut; you follow its trailing string (the *manja*) from terrace to terrace and catch it in front of the Charminar.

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

`src/*.blood` is the game: city, Charminar, people and trees as geometry, lightmap layout, a BVH and the path tracer that bakes the light, the runner's physics, the bot, hands, kites, birds, and every sound including the music. `web/` is the host: WebGL2 renderer, shaders, audio graph, input, menus.

| File | What it holds |
|---|---|
| `mesh.blood`, `kit.blood` | mesh builder, lightmap charts, building parts and roof clutter |
| `city.blood`, `town.blood`, `charminar.blood`, `people.blood` | façades, the route and its neighbours, the monument, the crowd |
| `bake.blood` | BVH, path tracer, chart and vertex baking |
| `play.blood` | movement, ledges, wall runs, cables, checkpoints, bot |
| `game.blood`, `hands.blood`, `life.blood` | camera, first-person hands, kites, string, pigeons |
| `synth.blood` | footsteps, wind, wings, city bed, strings and drums |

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
node tools/bake.mjs 49
```

`tools/assets.py`, `sky.py`, `props.mjs`, `ptex.py`, `foliage.py`, `people.py`, `hand.mjs` and `decals.*` rebuild `assets/` from the sources below.

## Credits

| | |
|---|---|
| Surface scans, props, leaves, sky (`qwantani_late_afternoon_puresky`) | [Poly Haven](https://polyhaven.com/), CC0 |
| Human body, rig and shapes | [MakeHuman / MPFB2](https://static.makehumancommunity.org/), CC0; dressed and posed by `tools/people.py` |
| Hand model | [WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles) generic hand, MIT |
| Rozha One, Rajdhani, Noto Sans Telugu | SIL Open Font License |

Shop names and signs are invented. The Charminar follows its published dimensions with simplified ornament; the streets around it are imagined.
