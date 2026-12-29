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

Open [localhost:8000](http://localhost:8000/). The game needs WebGL 2 with the `EXT_color_buffer_float` or `EXT_color_buffer_half_float` extension and is meant for a computer or phone with a real graphics chip. Graphics can be set to low, medium or high on the start screen and in the pause menu, or with `?graphics=low` in the address.

| Move | Keyboard |
| --- | --- |
| Steer, or spin in the air | A / D or left / right |
| Tuck, push off, front flip | W or up |
| Brake, backflip | S or down |
| Crouch, then jump on release | Space |
| Sharper carve, or grab in the air | Shift |
| Ride a lift, or skip the ride | E |
| Piste map | M |
| Change view | V |
| Back on your feet | R |
| Time of day, weather | T, N |
| Pause | P or Esc |

A gamepad works too. Touch devices get on-screen buttons, and you drag to steer.

## How it fits together

`dist/src` holds the game as plain ES modules.

| Files | What they do |
| --- | --- |
| `world.js`, `park.js`, `lift-lines.js`, `sim.js` | The ski area and the physics. No graphics, so the tests use the same code as the game. |
| `save.js`, `passage.js`, `meter.js`, `gputime.js` | Saved progress, which trails you have skied, and the frame times you can switch on in the pause menu (or with F). |
| `pace.js`, `backdrop.js`, `renew.js` | Keeping it smooth: how many pixels to draw, and on Low the distance in panoramas that are renewed bit by bit. |
| `terrain.js`, `deform.js` | Snow surface: ground mesh, snow shader, tracks, drifts, spindrift. |
| `chunks.js` | The mountain in squares of 256 m, simplified beforehand to four levels of detail (used further off, on Low). |
| `light.js`, `weather.js` | Sky, shadows, haze, bloom, weather and time of day. |
| `trees.js`, `solids.js`, `props.js`, `lifts.js` | Forest (models up close, then pictures of 1, 4 and 16 trees out to the horizon), village, signs, lights and lifts. |
| `skeleton.js` | The skier's 19 named bones and how they move: knees that absorb bumps, arms that keep the balance. |
| `wardrobe.js` | Body, clothes and gear fitted to those bones. An outfit is plain data (`OUTFITS`), and a new garment is one function in `PIECES`, ready for an outfit designer. |
| `people.js` | The skier you play, and everyone else on the mountain. |
| `effects.js`, `camera.js`, `audio.js`, `map.js`, `input.js` | Powder, snowfall, views, sound, piste map and controls. |
| `main.js` | Menus, scoring and the game loop. |

Coordinates are in metres: x points east, z points south, and the village square is at the origin.

### Changing the mountains

The runs, lifts and peaks are listed in `tools/resort-plan.mjs`. `npm run world` shapes the terrain around them and writes `dist/world`, in about 20 seconds. Add a file name, as in `node tools/build-world.mjs map.png`, to get a preview picture.

### Tests

`npm test` needs Node 22 or newer. It skis every run from top to village, and checks the snow types, tricks, rails, half-pipe, trees, lifts and saved games.

`npm run test:browser` starts the game in Chromium and tries the menus, pausing, touch, sound, losing the focus and damaged saves. It needs Playwright: `npm install --no-save playwright@1.63.0 && npx playwright install chromium`.

`npm run test:cost` counts what a frame costs on Low, from summit to village: triangles, draw calls, uploads and graphics memory. It fails if one of them grows past its limit. For the other settings: `node tests/perf-probe.mjs medium,high`. It draws in software, so it says nothing about the speed of a real phone.

`node tests/perf-probe.mjs low results.json --effects` measures sprite coverage, snow copies and a full descent on Low. It compares normal detail with the strongest temporary reduction at the same resolution. The descent counts draw submissions with rasterisation disabled. The sprite and snow checks render in WebGL. Set `DIST` to another checkout’s `dist` directory to compare builds on the same machine. The snow map hashes should match for each path and frame rate.

### Publishing

Pull requests and pushes to `main` run both sets of tests. When they pass, a push to `main` publishes `dist` to GitHub Pages (`.github/workflows/pages.yml`). This needs **Settings > Pages > Source** set to **GitHub Actions** once. The short commit hash is shown as the build number at the bottom of the pause menu.

## The first prototype

The earlier 1.2 km Reiteralm piste, with its slalom mode, is kept in `classic`. Serve the repository root and open `/classic/`. Its tests are in `classic/test.mjs`, and its map data has [its own credits](classic/map/credits.html).

## Credits

See [credits](dist/credits.html). Trees, lifts, chalets, other skiers, snowfall and parts of the ski physics are adapted from [RC Flight Sim](https://github.com/jonsole/rc-flight-sim).
