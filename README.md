# Alpenlauf

An open world skiing game for the browser. Four mountains rise above the invented village of Lauftal, and every run ends there, at the gondola.

- **Runs:** 12 pistes (blue, red and black), 7 narrow forest trails and 9 traverses that join them. Some cross, and one crossing is a bridge. You can also ski anywhere in between.
- **Lifts:** gondolas, chairlifts and button lifts. Ride one, skip the ride, or jump to any top from the piste map.
- **Snow:** corduroy, powder, ice, moguls, wind crust and slush each ski differently. Skis cut tracks into the snow, which fresh snowfall slowly fills. Drifts build up in the lee of ridges.
- **Snow park:** jumps, a half-pipe, half bowls and rails.
- **Weather and time:** sunshine, cloud, wind with spindrift, snowfall and storms. Morning, midday, golden hour and night, with floodlights and strings of lights between the trees on some runs.

## Play locally

Serve `dist` over HTTP. No bundler, install step or API key is needed.

```sh
npm start        # or: python3 -m http.server 8000 --directory dist
```

Open [localhost:8000](http://localhost:8000/). The game needs WebGL 2 with the `EXT_color_buffer_float` or `EXT_color_buffer_half_float` extension and is meant for a computer or phone with a real graphics chip. Graphics can be set to low, medium or high on the start screen and in the pause menu, or with `?graphics=low` in the address. In the pause menu, sharpness, shadows, trees and so on can also be set one by one.

| Move | Keyboard |
| --- | --- |
| Steer, or spin in the air | A / D or left / right |
| Tuck, push off, front flip | W or up |
| Brake, backflip | S or down |
| Crouch, then jump on release | Space |
| Take back a fall, watch it again | Backspace, B |
| Sharper carve, or grab in the air | Shift |
| Ride a lift, or skip the ride | E |
| Piste map | M |
| Standing still: take off a layer of clothes, or put them on again | L |
| Change view: behind, close, first person, wide | V |
| Back on your feet | R |
| Time of day, weather | T, N |
| Pause | P or Esc |

A gamepad works too. Touch devices get on-screen buttons, and you drag to steer.

## How it fits together

`dist/src` holds the game as plain ES modules.

| Files | What they do |
| --- | --- |
| `graphics.js` | What Low, Medium and High mean, and the settings that can be picked one by one on top of them. |
| `world.js`, `park.js`, `lift-lines.js`, `sim.js` | The ski area and the physics. No graphics, so the tests use the same code as the game. |
| `save.js`, `passage.js`, `meter.js`, `gputime.js` | Saved progress, which trails you have skied, and the frame times you can switch on in the settings (or with F). |
| `pace.js`, `backdrop.js`, `renew.js` | Keeping it smooth: how many pixels to draw, on Low which effects to leave out while frames are slow, and there too the distance in panoramas that are renewed bit by bit. |
| `terrain.js`, `deform.js`, `settle.js` | Snow surface: ground mesh, snow shader, tracks, drifts, spindrift. |
| `tracks.js` | Remembers your tracks, so they are still there when you come back, and adds those of everyone who skied the pistes that day. |
| `chunks.js` | The mountain in squares of 256 m, simplified beforehand to four levels of detail (used further off, on Low). |
| `light.js`, `weather.js` | Sky, shadows, haze, bloom, weather and time of day. |
| `trees.js`, `outline.js`, `solids.js`, `props.js`, `lifts.js` | Forest (models up close, then pictures of 1, 4 and 16 trees out to the horizon, each cut to four corners around what is in it), village, signs, lights and lifts. |
| `skeleton.js` | The skier's 19 named bones and how they move: knees that absorb bumps, arms that keep the balance. |
| `wardrobe.js` | Gear, and the body and clothes of the simple skier and the crowd, fitted to those bones. A new piece of gear is one function in `PIECES`. |
| `look.js` | A design as plain data: sliders, choices, colours, the ready-made outfits, and the check that a stored one is safe. |
| `folds.js` | What makes cut cloth look like cloth: finer surfaces, the creases of legs and tops, the chambers of a down jacket, and leg warmers that slouch. |
| `hang.js` | The skirt and shorts: cloth that really hangs in the changing room. On the mountain it keeps its shape, is a blend of recorded movements, or hangs there too, as the graphics settings say. |
| `net.js` | How all other clothes move: a coarse net of threads for each skier that goes along with the body, sags, swings and creases, and never goes into the skin. The end of a top stays over the bottoms. |
| `taut.js` | Elastic straps: each takes the shortest way over the body in every pose, slips to the side and bridges hollows. |
| `scarf.js` | The two ends of a scarf: they hang, stream and ripple in the wind, and lie on the jacket or the pack. |
| `loose.js` | Puts that net to use: what is seen hangs on it in the shaders. Live, or as a blend of recorded movements. |
| `away.js`, `serve.js`, `net-worker.js`, `hang-worker.js` | Work out live clothes on other cores of the processor, one for cloth that is worn and one for skirts and shorts, so that the game doesn't wait for them. They are shown one picture late. Without another core the game does it by itself. |
| `packed.js` | Gives a worker a module with all that it imports, `three` too, without it having to load a file: some apps don't allow that. |
| `designer.js`, `stance.js`, `sketch.js`, `scroll-bar.js` | The changing room, where you design the skier; the skiing poses in it; the small drawings on its buttons; and a scroll bar for phones. Fetched once the game has loaded and there is nothing else to do. It is closed for now: `<meta name="designer" content="on">` in `index.html` opens it. |
| `tailor.js`, `fabric.js`, `suit.js` | Cuts clothes for any body, lets the cloth settle on it, and paints pattern, weave and folds. `skier()` makes the lighter model for the slope. |
| `closet.js` | Keeps that model in the browser, so that it doesn't have to be made at every visit. |
| `body/` | The bodies, copied unchanged from Body Studio. |
| `people.js` | The skier you play, and everyone else on the mountain. |
| `ski-sound.js`, `audio.js` | How the skis sound on each snow, at each speed and in each turn, and the sounds themselves, made on the spot. |
| `spots.js`, `hints.js`, `rewind.js`, `reel.js` | Places to start from partway down a run, hints while you ski, taking back a fall, and the recording for the replay. No graphics. |
| `replay.js` | The bar, the slow motion and the cameras of the replay. |
| `effects.js`, `camera.js`, `map.js`, `input.js` | Powder, snowfall, views, piste map and controls. |
| `lobby.js` | The start page: your skier on top of each mountain, a look at its runs, and the skyline to choose from. |
| `main.js` | Menus, scoring and the game loop. |

Coordinates are in metres: x points east, z points south, and the village square is at the origin.

### Changing the mountains

The runs, lifts and peaks are listed in `tools/resort-plan.mjs`. `npm run world` shapes the terrain around them and writes `dist/world`, in about 20 seconds. Add a file name, as in `node tools/build-world.mjs map.png`, to get a preview picture.

### Tests

`npm test` needs Node 22 or newer. It skis every run from top to village, and checks the snow types, tricks, rails, half-pipe, trees, lifts and saved games.

`npm run test:browser` (all of it takes minutes: `SHARD=2/5` runs a fifth, `ONLY=designer` only the tests with that in them) starts the game in Chromium and tries the menus, pausing, touch, sound, losing the focus and damaged saves. It needs Playwright: `npm install --no-save playwright@1.63.0 && npx playwright install chromium`.

`npm run test:cost` counts what a frame costs on Low, from summit to village: triangles, draw calls, uploads and graphics memory. It fails if one of them grows past its limit. For the other settings: `node tests/perf-probe.mjs medium,high`. It draws in software, so it says nothing about the speed of a real phone.

### Publishing

Pull requests and pushes to `main` run both sets of tests. When they pass, a push to `main` publishes `dist` to GitHub Pages (`.github/workflows/pages.yml`). This needs **Settings > Pages > Source** set to **GitHub Actions** once. The short commit hash is shown as the build number at the bottom of the pause menu.

## The first prototype

The earlier 1.2 km Reiteralm piste, with its slalom mode, is kept in `classic`. Serve the repository root and open `/classic/`. Its tests are in `classic/test.mjs`, and its map data has [its own credits](classic/map/credits.html).

## Credits

See [credits](dist/credits.html). Trees, lifts, chalets, other skiers, snowfall and parts of the ski physics are adapted from [RC Flight Sim](https://github.com/jonsole/rc-flight-sim).

## Licence

The game's own code is under the [MIT licence](LICENSE). Other people's work in this repository keeps its own:

- Three.js: [MIT](dist/vendor/THREE-LICENSE.txt)
- `dist/src/body/body.bin`: made from MakeHuman's data, CC0
- The Barlow lettering: [SIL Open Font License](dist/Barlow-LICENSE.txt)
- The rock and snow scans by [Poly Haven](https://polyhaven.com): CC0
- The map data of the earlier game: see [its credits](classic/map/credits.html)
