# Mobile support and quality-settings audit — Alpenlauf

Scope: `dist/src/main.js` (settings, quality tiers, resize, pause, loop), `input.js`, `audio.js`, `save.js`, `meter.js`, `dist/index.html`, `dist/style.css`, plus the `Stage` code in `light.js` that the settings drive. No source files were changed. Findings are from reading the code; no device or browser profile was run.

## Short verdict

Mobile has a decent set of knobs (three tiers, pixel-budget auto-scaling, touch controls, pause on tab hide), but three design choices cause the reported stutter and black screens:

1. Every automatic resolution change **throws away and rebuilds all 10 render targets** while the game is running.
2. A lost WebGL context is **never handled**, so a black screen stays black.
3. Changing graphics quality does a **full page reload**, and the tiers only scale resolution and object counts — shadows, post-processing and particle counts never adapt at runtime.

Details and evidence follow.

## How the presets differ

Defined in `dist/src/main.js:26-30`. Default tier at `main.js:48`: any coarse pointer (`matchMedia('(pointer: coarse)')`) or `<5` logical cores gets `low`; otherwise `medium`. A saved tier or `?graphics=` overrides it.

| Setting | low | medium | high |
| --- | --- | --- | --- |
| `lite` (simpler shaders) | true | false | false |
| far shadow map | 1024 | 2048 | 2048 |
| near shadow map | 768, 31 m | 2048, 42 m | 2048, 42 m |
| pixel ratio cap | 1.5 | 1.5 | 2 |
| pixel budget / first cap / floor | 0.8M / 0.55M / 0.3M | 2.1M / 2.1M / 0.45M | 4.2M / 4.2M / 0.9M |
| MSAA samples on HDR target | 0 | 2 | 4 |
| terrain grid / cell | 96 / 0.22 | 160 / 0.14 | 192 / 0.12 |
| tree distances | 32/90/650/1700 | 52/140/1300/3000 | 66/180/2000/4500 |
| powder / drift / flakes / crowd | 2200 / 34 / 5000 / 60 | 3800 / 60 / 11000 / 110 | 5000 / 90 / 20000 / 160 |
| deformation map | 1024 | 2048 | 2048 |

`quality.lite` only switches shader `defines` (`light.js:274-282`) and the bloom chain start (`light.js:334-335`). It does not remove shadows, MSAA or bloom.

## Findings (prioritized)

### P0-1. Auto quality changes rebuild every render target every ~0.6 s

- `Pace.frame()` runs every frame (`main.js:774-778`) and can change `quality.pixels` on a 600 ms window (`pace.js:22-33`).
- Each change calls `size()` → `stage.size()` (`main.js:105-109`), which calls `setPixelRatio`/`setSize` and then disposes and recreates `main`, seven bloom `chain` targets and `shaft` (`light.js:324-338`). All of them are `HalfFloatType`; `main` also carries MSAA on medium/high.
- Each recreation reallocates the WebGL drawing buffer and ~10 GPU textures/framebuffers, then the old ones become garbage. This is exactly the "periodic hitch then worse hitch" pattern: every down/up step in resolution can drop frames, spike the frame meter, and under memory pressure can push a phone into context loss. The code then may try again after `patience` and the cycle repeats.
- The `sharp` value shown in the meter is computed against the full tier budget (`main.js:107`), so phones that start under the `first` cap already show e.g. ~69% on low (0.55M/0.8M), not 100%.

**Change:** resize targets only when their integer size actually changes, reuse/keep targets and only reallocate on real size change (or scale `setPixelRatio` on the drawing buffer without rebuilding targets), debounce or rate-limit automatic changes (e.g. ≥5 s), and avoid recreating the render-target chain for sub-3% pixel changes (Pace already ignores <2% but `size()` still runs on any return `true`).

### P0-2. No WebGL context-loss handling

- The context is created once at `light.js:245`. There are no `webglcontextlost` / `webglcontextrestored` listeners anywhere in `dist/src` (grep for `webglcontext` finds nothing).
- Without `preventDefault()` on `webglcontextlost` the context cannot be restored; Three.js materials, shadow maps and render targets will be invalid. Result: permanent black canvas (the HUD and overlays can still draw), which matches "gets black screens as you descend".
- Descending to the valley is when the most is on screen: all far shadow casters, all village props/lifts, crowd, many trees, bloom, flakes. That is also the moment GPU memory pressure peaks, especially with P0-1 churn.

**Change:** listen for `webglcontextlost` (`preventDefault()`, pause/skip rendering, stop the meter), and on `webglcontextrestored` rebuild renderer state and resume; optionally lower the tier or pixel budget after a restore and show a short message.

### P0-3. Changing Graphics tier reloads the whole page

- Buttons call `location.replace(url)` (`main.js:552-559`). That tears down the WebGL context and reloads HTML/JS/map data from the network or cache, with the loading cover again. On a phone this is a multi-second interruption; pause state and lift rides are lost. Only an active ski run saves a position through `sessionStorage` (`main.js:557`).
- It cannot be done in place today because terrain, forest distances, crowd/particle buffers, shadow sizes and shader `LITE` defines are all built once at start and never rebuilt (`main.js:75-84`).

**Change:** apply what can change live (pixel budget, MSAA on/off by rebuilding only targets, shadow map gate, particle visibility) without reload, or at minimum pause and store mode/position for all modes (ski, ride, village) before reload and avoid clearing `graphics` query unexpectedly. Longer term: build the scene at the highest configured tier and enable/disable features per tier (`lite` material variants, particle counts via shader defines/uniforms).

### P1-1. Presets are coarse and never adapt features beyond resolution

- `matchMedia('(pointer: coarse)')` marks every touch device as low, including tablets and flagship phones, while a weak touch laptop gets low too; there is no check of GPU/renderer string, memory, or actual frame times at first load. `saved.tier` then keeps the first guess forever unless the user finds the setting.
- `Pace` only changes the number of pixels. On a phone that is slow because of shadows, bloom passes, overdraw from powder/snow/spindrift or CPU particles, lowering resolution gives little and triggers P0-1 churn. `Pace` even concludes "resolution is not the problem" and jumps back up (`pace.js:42-53`), causing repeating up/down cycles.
- Low still runs: two shadow maps (`light.js:254-255`, far 1024 with cone casters), the full bloom/down/up chain (`light.js:333-346`), HDR `HalfFloatType` pipeline, 5,000 snowflake points and 2,200 powder particles (`main.js:27`).
- Medium/high turn on **2×/4× MSAA on a HalfFloat render target** (`main.js:28-29`, `light.js:333`), which is costly in tile memory on mobile GPUs and can cause dropped frames or context loss on its own.

**Change:** make low/medium/high switch features, not just counts: low = no MSAA, single or no far shadows, reduced/disabled bloom chain, cheaper `lite` shaders everywhere (check every ShaderMaterial honours `LITE`, not only registered materials), lower particle caps; detect tier from `navigator.deviceMemory`/GPU renderer where available plus an initial frame-time probe over the first 2–3 seconds; and if resolution scaling fails twice, step down a feature (shadow map size first, then bloom/particles) instead of jumping back to the old resolution.

### P1-2. Resize is unthrottled and also rebuilds the target chain

- `addEventListener('resize', size)` (`main.js:110`) has no debounce. On mobile browsers the URL bar collapsing/expanding, orientation change and keyboard opening each fire multiple `resize` events. Each call runs `stage.size()` (`light.js:324-338`), which disposes/recreates all targets as in P0-1, and resets the `#mini` canvas backing store (`main.js:108`).
- `#sheet`/`#list` use `100vh` (`dist/style.css:136,141`), not `dvh`, so panel heights can jump with the URL bar.

**Change:** coalesce resize with `requestAnimationFrame`/timeout and skip when width/height/DPR are unchanged; use integer target sizes and only rebuild targets when they differ; consider `visualViewport` and `dvh`.

### P1-3. `powerPreference: 'high-performance'` and highp shaders on phones

- `light.js:245` requests `powerPreference: 'high-performance'`. On phones this can keep the GPU at high clocks and trigger thermal throttling during a long descent, which looks like "framerate decreases"; it also drains battery. There is no `webglcontextcreationerror` message path except the generic catch (`main.js:796-800`).
- Post shaders declare `precision highp float` (`light.js:240`); on mobile `mediump` in screen-space passes is usually enough.

**Change:** consider `default` power preference on touch devices or make it tier-dependent; use mediump in post/bloom where safe; add a message for context creation failure.

### P2-1. Audio updates set 11 automation targets every frame

- `Sound.update` runs each frame from `main.js:744` and calls `setTargetAtTime` for wind gain/frequency, whistle gain/frequency, glide frequency/gain, edge frequency/gain and hum gain — about 11 scheduled parameter changes per frame (~660/s at 60 fps), even when values barely change (`audio.js:56-71`). On mobile this adds main-thread and audio-thread work and keeps the audio graph busy while paused/in menus (`update` is called with state `'still'` every frame).
- `wake()` creates a 3×sampleRate noise buffer and 5 looping sources on first gesture (`audio.js:13-41`); acceptable, but `away(true)` suspends without closing and `away(false)` resumes even if the user toggled sound off (`audio.js:44-47`). First gesture `wake` is registered once for `pointerdown` and once for `keydown` (`main.js:566-567`); both can fire (two calls, second only resumes).

**Change:** update audio parameters at ~10–15 Hz or only when the value changes by a threshold; skip when `this.on === false` or in lobby/pause; keep resume gated on the user's sound setting.

### P2-2. Touch and input details

- Canvas has `touch-action: none` (`dist/style.css:14`) and hold buttons have `touch-action: none`, `-webkit-touch-callout: none` (`style.css:92`), and pointer capture is used (`input.js:30-68`). This is sound.
- Any drag starting on the canvas steers (`input.js:30-38`), so touching the right half to look around does not exist on touch; the code comment "left half" is stale. Other fingers are ignored while one drag id is active; fine.
- `pointermove` is on `window` with no passive option and no throttling; cheap, but on high-frequency touch screens it runs even when state did not change. Not a main cost.
- `blur` clears input (`input.js:27`); `visibilitychange` pauses only `mode === 'ski'` (`main.js:568-572`), not a lift ride (`mode === 'ride'`), so a lift ride continues when the tab is hidden if the browser keeps a low-rate rAF; on return time jump is clamped, but `ride.t` advances only by the visible dt.

### P2-3. Saving, restoring and state loss

- `save.js` validates each field and clamps numbers; `localStorage` writes are wrapped in try/catch (`main.js:40-44`, `main.js:37-45`). Good.
- Quality-tier change is the only place state is saved for reload, and only in `ski` mode (`main.js:557`). Pause and map state are not preserved; `saved.tier` is written before reload, so at least the choice sticks.
- `pagehide` saves (`main.js:573`), but `visibilitychange` does not save; if a mobile browser kills the tab without `pagehide` firing, recent progress (bells, trails, score) can be lost. Consider throttled saving on bell/trail/score changes and on `visibilitychange` (hidden).

### P2-4. Frame-time meter

- `meter.js` is a clean 1 s sliding tally plus per-place summaries (tracks ≥2 s), 99th percentile "slowest", fps, JS time and picture fraction. Pausing the game or hiding the tab marks the next frame as skipped (`main.js:568-572, 689-695`), and frames >250 ms are ignored by Pace (`pace.js:22`) but still counted by the meter (no filter in `meter.js`), which is appropriate for reporting but can make a single tab-switch frame dominate `slowest`.
- Limits: it measures `performance.now()` around `tick`, so it is **CPU time plus synchronous GL submission, not GPU time**; a GPU-bound phone can show "game 4 ms" while frames are 40 ms, which is correct but easy to misread. The meter is opt-in (`saved.meter` default false, `save.js:3`, toggled by button/F), and HUD only shows after `saved.meter` is true and a 500 ms window closes (`main.js:694-700`). For support on mobile, add an option to start it automatically on coarse pointers or log a one-line summary to console after 10 s.

## What is good already

- Touch controls, safe-area padding and portrait media queries are present (`dist/style.css:90-108,147-162`), viewport is `user-scalable=no`, canvas is `alpha:false`, MSAA is off in the base context and on low tier.
- `Pace` has sane anti-oscillation logic (hold after failed up-steps, patience doubling, 20 s hold when resolution does not help) and clamps to a floor.
- Tab hide suspends audio, skips the meter and pauses skiing; `ResizeObserver`-free but `resize` handling is simple.
- Presets differ meaningfully in world density (terrain grid, trees, crowd, flakes, powder), not only in resolution.

## Recommended order of work

1. Fix P0-1 (target reuse + rate-limited resolution scaling) and P0-2 (context loss/restore). These most directly explain stutter during play and permanent black screens in the valley.
2. Profile on a mid-range Android phone in the valley with the built-in meter + `renderer.info` (`now` overlay shows triangles/draws): expect the far shadow pass, bloom chain and overdraw to dominate. Then make low tier drop far shadows and bloom/MSAA.
3. Make tier switching not reload the page (P0-3), or extend session restore to all modes.
4. Add adaptive tier downgrade: when `Pace` cannot reach target after two resolution drops, disable the heaviest feature (far shadows → MSAA → bloom → particles) instead of only bouncing pixels.
5. Smaller items: throttled audio automation, debounced resize, `dvh` for panels, save on `visibilitychange`, meter auto-report on touch devices.
