# Mobile tiering, UX and verification plan — Alpenlauf

Scope: fork base `07b645a`. This plan covers quality tiers and device detection, adaptive quality, resize/lifecycle/save, tier switching, loading and warm-up, frame meter, touch and CSS, verification, CI and graph maintenance. It also lists improvements the four audits missed or underweighted.
It does **not** own render-target fixes, leak fixes, rock/tree/terrain LOD or polygon work (other plans cover those). Where a task touches the same code, it says so. **Land the upstream merge first** (`aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f`): upstream already changes `main.js`, `pace.js`, `light.js`, `tests/pace.mjs` and `tests/browser.mjs`, and adds `backdrop.js`, `chunks.js`, `tests/chunks.mjs`.

## 1. Current state (facts this plan builds on)

- Tiers are defined in `dist/src/main.js:25-30`. `low` starts on `touch` (coarse pointer) or `hardwareConcurrency < 5`; `saved.tier` or `?graphics=` overrides. `low` has `lite: true`, `samples: 0`, `grid: 96`, `dig: 1024`; `medium` has `samples: 2`, `grid: 160`, `dig: 2048`; `high` has `samples: 4`, `grid: 192`, `dig: 2048`. Low still runs two shadow maps, the full bloom/ray/up chain and HDR HalfFloat targets (`light.js:287-337`).
- `Pace` (`dist/src/pace.js`) only changes `quality.pixels`. A change calls `size()` → `Stage.size()` which rebuilds every target (`main.js:774-778`, `light.js:320-338`). It ignores frames > 250 ms, and can jump back to the old size after 2 failed downscales. Upstream replaces this with `sharpen()`, viewport-only scaling and a steady 30 fps mode, but upstream still reacts only to resolution, not to features.
- `resize` calls `size()` with no debounce (`main.js:110`). `visibilitychange` pauses only `mode === 'ski'` (`main.js:568-572`); `pagehide` saves, `visibilitychange` does not. Tier change saves only a ski position in `sessionStorage` and calls `location.replace` (`main.js:552-559`).
- Meter (`dist/src/meter.js`) measures `performance.now()` around `tick`, places, 99th percentile slowest, fps, code ms and picture fraction. It is opt-in (`saved.meter` default false), shows fps/game/sharpness only, and has no renderer statistics, device info or auto-log.
- No `webglcontextlost` handling. No shader warm-up. `powerPreference: 'high-performance'` and `precision highp float` in post shaders (`light.js:241, 245`).
- Tests: `npm test` = 5 Node scripts (`save`, `meter`, `pace`, `cull`, `run`). `npm run test:browser` = Playwright suite in `tests/browser.mjs`, needs Playwright not in `package.json`; uses `?still&graphics=low` and manual `lauftal.tick()`.
- Load: `start()` loads `world/{resort.json,heights.bin,far.bin}` (2.6 MB), pictures, fonts, then builds terrain, weather, forest (`Planting the forest`), props/lifts/crowd, particles, skier, map (`drawMap` 1800×1433), then first tick and `ready` (`main.js:54-96`, `main.js:790-805`).

## 2. Mobile tiering plan

### MB-1. Tier model: presets that change features, not just pixels

Goal: each tier is a feature profile; a device class maps to a default profile.
Files: `dist/src/main.js` (TIERS, tier choice), `dist/src/light.js`, `dist/src/terrain.js`, `dist/src/deform.js`, `dist/src/trees.js`, `dist/src/effects.js`, `dist/src/people.js`.
Approach:
- Extend `TIERS` with feature fields (values are starting proposals; tune with the LOD/resource plans): `bloom` (off/quarter/full), `rays` (off/on), `speedBlur` (off/on), `farShadow` (0/512/1024/2048), `nearShadow` (512/768/2048), `shadowRefresh` (m), `samples` (0/0/2), `dig` (512/1024/1536), `terrainTex` (1024/2048), `flakes` (1800/6000/12000), `powder` (900/2200/4000), `drift`, `crowd`, `ratio`, `pixels/first/least`, `trees`, `grid`, `cell`, `levels`, `textureScale`, `maxPointSize`.
- Low: no MSAA, no speed blur (already upstream), bloom off or single quarter-res down/up, rays off, far shadow off or 512 m refreshed at 60 m, dig 512–1024, terrain textures 1024, particle caps halved, `powerPreference: 'default'` on touch.
- Medium: MSAA off (or 2 only on non-touch), bloom quarter, rays on only if measured cheap, dig 1024, far shadow 1024 on touch else 2048.
- High: current visual target on desktop; on touch, cap at Medium by default (user can still pick High after a warning or only with `?graphics=high`).
- Separate `touch` flag from tier so a fast tablet gets Low-tier features without losing crisp textures if measured expensive, and a touch laptop is not treated as a phone by GPU features alone.
Expected gain: removes the biggest fill-rate and memory items on phones; Low still looks like the same game. Risk: visual regressions (missing rays/bloom, softer terrain); requires visual before/after screenshots. Dependency: render-target/memory plan for MSAA/HalfFloat and shadow colour buffers; LOD plan for tree/rock/terrain numbers. Acceptance: a table in `GRAPHIFY.md` or `README` or a `TIERS` test prints the effective feature set per tier; `tests/tiers.mjs` asserts Low has `samples === 0`, no HDR MSAA, `bloom !== 'full'`, `rays === false`, particle caps bounded.

### MB-2. Device detection and first-run tier choice

Goal: choose the first tier from more than `pointer: coarse` and core count, and stop guessing forever.
Files: `dist/src/main.js`, `dist/src/save.js` (save `tierAuto` and `tierChosen`), `dist/src/light.js` (renderer string).
Approach:
- Inputs: `matchMedia('(pointer: coarse)')`, `navigator.deviceMemory` (browser support limited; guard), `navigator.hardwareConcurrency`, WebGL `UNMASKED_RENDERER_WEBGL` (via `WEBGL_debug_renderer_info`, with privacy fallback), and a 1.5–2 s frame-time probe in the lobby before the first run. Do not block first paint; run probe during loading/attract mode.
- Save an explicit user choice separately from the automatic guess so an auto downgrade later does not overwrite a manual pick, and `?graphics=` remains a temporary override.
- If the probe sees median frame > 30 ms in the lobby, start one tier lower; if steady < 14 ms for the probe window, allow the default.
Expected gain: fewer phones start on a tier they cannot hold; avoids a full reload after the first slow run. Risk: renderer strings are spoofed/frozen on iOS; never rely on a blocklist alone; probe must not cause motion for users who paused. Dependency: MB-1 feature fields; MB-3 probe hooks. Acceptance: unit tests for the pure `chooseTier(inputs)` function (`tests/tiers.mjs`); browser test with forced `hardwareConcurrency`/coarse pointer selects low; manual `tier` persists and is not replaced by auto.

### MB-3. Adaptive quality that steps features down and stops bouncing

Goal: one quality controller with a feature ladder, rate limits and hysteresis; resolution is only one lever.
Files: `dist/src/pace.js` (or a new `dist/src/quality.js`), `dist/src/main.js` (`loop`, `size`, `quality`), `dist/src/light.js` (`Stage.setFeatures`), `dist/src/trees.js`/`effects.js`/`people.js` (live caps).
Approach:
- Ladder: (1) pixel budget (sharpness), (2) bloom/rays/speed blur off, (3) far shadows off or smaller + longer refresh, (4) dig map / terrain textures / particle caps down, (5) crowd and tree band reduction, (6) steady 30 fps mode (upstream) instead of lowering below the visual floor. Each step is a named `quality.step` value with hysteresis: only step down after ≥ 1 s of slow frames, only step up after ≥ 8–10 s of good frames and at most one step up per 10 s while the device is not in steady-30 mode.
- Never fight the user: if the user picked a tier, automatic steps may lower features within that tier but must not silently change the saved tier; show a small "Graphics reduced" hint (one toast, dismissible) the first time.
- Replace the "2 failed downscales → jump back to start size" rule with "failed resolution → next feature step"; keep a 20 s hold between up-steps. Ignore frames > 250 ms for the mean but count them in a separate "hitch" counter; after ≥ 2 hitches in 10 s, step down instead of raising resolution.
- Performance work hygiene: keep `Pace`/controller a pure class with injectable clock/frame sequence so it is unit-testable, as `tests/pace.mjs` already does.
- Apply live: resolution via viewport (upstream `sharpen()`), particle caps via `InstancedMesh.count`/uniform, crowd count via `instanceCount`, speed blur via uniform, shadow refresh via interval; avoid rebuilding targets except for MSAA/target size changes (render plan owns target reuse).
Expected gain: phones stop oscillating resolution and stutter spikes disappear; a slow GPU loses the most expensive feature instead of only pixels. Risk: visible tier popping; over-aggressive downgrade; tests that count `quality.pixels` changes need updating. Dependency: upstream merge (`pace.js` API change), render-target reuse plan, MB-1 fields. Acceptance: new `tests/quality.mjs` scenarios: steady 30 Hz screen stays sharp; slow fill-rate phone drops steps in order; 5 min synth trace makes ≤ 8 state changes and never cycles between the same two states; long frame triggers step-down once; good frames after 10 s allow one step up only.

### MB-4. Resize, visibility, audio and saving lifecycle

Goal: no target rebuild on address-bar show/hide; pause and save in all modes; sound respects user choice.
Files: `dist/src/main.js` (`size`, listeners, `loop`, save), `dist/src/light.js`, `dist/src/input.js`, `dist/src/audio.js`, `dist/src/save.js`.
Approach:
- Debounce `resize` with a 150–250 ms timer (or `requestAnimationFrame` + size-compare): call `stage.size(w, h)` only if integer drawing-buffer size or DPR changed, and ignore height changes under ~80 px caused by the URL bar (or use the larger of recent heights). Pause rendering while hidden; `requestAnimationFrame` already early-returns on hidden, but `tick()` must not advance physics on hidden tabs.
- `visibilitychange` hidden: save progress (throttled to ≤ 1/s and on hide), pause ski **and** ride (not just `mode === 'ski'`), suspend audio, `meter.skip()`. On visible: resume sound only if `sound.on` is true (fix `Sound.away(false)` resuming regardless of `on`); `meter.skip()`; resume rAF from a fresh timestamp so `pace` does not see a huge frame.
- Save on `pagehide` stays; add throttled save on meaningful progress (bell, run finish, trail, link) or at least on hide.
- `Sound.update` skip when paused/lobby and throttle to ~10–15 Hz with a value-change threshold (shared with resource plan; do not duplicate the code change — coordinate).
- `dist/style.css`: use `100dvh` for `#sheet`/`#list` with `100vh` fallback; listen to `visualViewport` resize if supported.
Expected gain: removes a class of mobile stutter (target rebuilds from browser chrome), prevents lost progress and ride continuing in background tabs. Risk: resize heuristics can clip UI on split-screen; test portrait/landscape. Dependency: render plan for target reuse; upstream merge for `size()` changes. Acceptance: browser test: dispatch 5 `resize` events within 100 ms → `stage.size` called ≤ 1 (instrument a counter) and no new render targets if integer size unchanged; hiding during ride pauses and saves; sound off stays off after tab switch; progress survives reload after hide.

### MB-5. Tier change without a reload (or full state restore)

Goal: switching Low/Medium/High in the pause menu does not reload the page when avoidable, and never loses mode/position.
Files: `dist/src/main.js` (tier buttons, start state), `dist/src/light.js`, `dist/src/trees.js`, `dist/src/effects.js`, `dist/src/people.js`, `dist/src/save.js`.
Approach:
- Phase 1 (in-place subset): apply live features that do not need new worlds: pixel budget, speed blur/rays/bloom toggles if pass-level, shadow map size/refresh (may rebuild targets via render plan), particle `count` caps, crowd `instanceCount`, tree distance bands if the gathering uses uniforms/arrays already, LITE shader defines if materials can be patched and recompiled once. Show a brief fade (existing `cut()` avoids a visible pop).
- Phase 2 (only if needed): keep `location.replace` for changes that rebuild geometry (terrain grid, world density, new world data), but first save a full snapshot `{mode, x, z, yaw, run, ride: {line, i, t}, time/weather, cam, lobby}` in `sessionStorage` under `lauftal:resume`, restore it for ski, ride and lobby, and keep URL clean of `?graphics`.
- Do not save `tier` until the user confirms? No: save immediately, but do not auto-downgrade the saved tier in MB-3.
Expected gain: no multi-second reload/loading cover when trying graphics settings; ride/position state is kept. Risk: live feature switching can cause one hitch (shader recompile); if any feature cannot switch safely, keep the reload fallback and document it. Dependency: MB-1 feature fields, MB-3 controller, render plan. Acceptance: browser test switches low→medium in the pause menu during a run: returns to skiing at the same position (within tolerance) without full page load when Phase 1 covers it; reload fallback test confirms ride resumes on the same line/carrier, lobby returns to lobby, and saved tier sticks.

### MB-6. Loading, warm-up and a recoverable context

Goal: nothing compiles or uploads lazily mid-descent; a lost context shows a message and recovers.
Files: `dist/src/main.js` (`start`, loading UI, `loop`), `dist/src/light.js` (`Stage.warm`, context loss handlers), `dist/src/trees.js` (photo renders), `dist/src/terrain.js`, `dist/src/props.js`, `dist/src/lifts.js`, `dist/index.html`, `dist/style.css`.
Approach:
- Loading: show tier-specific steps with real work fractions; yield to paint between steps; never block the main thread for the whole load `wait()` sequence. Measure each step (`performance.mark`) and write a short `load` summary to console/diagnostic buffer. Consider building the piste map (`drawMap`) lazily on first map/minimap need (see S-2).
- Warm-up: after setup and `stage.lighten()`, render one frame of every material and caster variant off-screen or behind the loading cover before `body.classList.add('ready')`: main scene with all materials, near and far shadow depth materials, sky, post chain, terrain far ring, tree card layers, crowd/lifts, and a bogus send of the deformation pass. Use `renderer.compileAsync(scene, camera)` when available, fall back to `renderer.compile`. Keep the cover until the first `requestAnimationFrame` after warm-up draws successfully. Upstream `aa2ac29` already adds `Stage.warm()`; verify it covers the extra materials this fork adds and keep it updated.
- Context loss: `webglcontextlost` → `preventDefault()`, stop drawing, freeze clock, show a simple overlay ("The picture was interrupted. Restoring…" then "Reload"), keep HUD hidden while lost; `webglcontextrestored` → either re-init renderer state (if clean) or reload the page once automatically with saved state; count losses in diagnostics and drop one tier after the second loss in a session. This gap is not fixed upstream and must be a separate task from the upstream merge.
Expected gain: removes mid-run shader compile hitches; black screen becomes a recoverable pause. Risk: warm-up adds 0.5–1.5 s to load on phones (acceptable, show progress); context restore must not double-add listeners. Dependency: render plan for target creation, upstream warm-up. Acceptance: runtime probe shows program count constant from `ready` through descent (no increase); forced `loseContext()` shows overlay within 100 ms and returns to play within 2 s of `restoreContext()` with no console errors; second loss auto-downgrades tier; browser test covers loss/restore.

### MB-7. Frame meter and diagnostics

Goal: numbers that can be copied from a phone on first run, without extra per-frame cost.
Files: `dist/src/meter.js`, `dist/src/main.js`, `dist/index.html`, `dist/style.css`.
Approach:
- Keep the lightweight 1 s tally. Add to `meter.now`/summary or a separate diag row: `triangles`, `calls`, `geometries`, `textures`, `programs` (sampled once per second from `stage.renderer.info`), `tier`, active feature flags, `sharpness`, `devicePixelRatio`, `renderer` string, `contextLosses`, `bufferUploadMB`? (only if already tracked; do not add GL hooks to normal play).
- Add a `?diag` (or `?meter`) flag that turns the meter on, records a 15 s summary, and logs one plain-text block to console after the first run; on coarse pointers, auto-enable the lightweight sampler once per session for support (not the HUD overlay unless `saved.meter`), and make the Copy button include the diag header. Include place rows like now.
- Distinguish wall frame time from `performance.now()` CPU time, and say so in the UI line ("Game: our code only, not GPU"). Keep `meter.skip()` on pause/hidden. Cap `places` map growth (it only has a few names; assert it stays ≤ 8 in tests).
Expected gain: real-device problems become diagnosable with one console paste; no change to normal HUD. Risk: measuring `renderer.info` on the wrong frame (it resets per `render` call) — capture immediately after `stage.draw`; do not string-build every frame. Dependency: none beyond current code; MB-6 adds `contextLosses`. Acceptance: `tests/meter.mjs` extended for sampling; browser test `?meter` (or `?diag`) shows a text report with triangles/draws/tier/features; normal play `#now` format remains unchanged for the existing test.

### MB-8. Context creation, power and precision

Goal: avoid needless heat/battery drain and shader cost on phones; fail clearly if WebGL is missing.
Files: `dist/src/light.js`, `dist/src/main.js`.
Approach:
- Create the renderer with `powerPreference: touch ? 'default' : 'high-performance'` (or expose in tier `MB-1`), add `webglcontextcreationerror` listener to give a specific message, and use `mediump` in post-process fragment shaders on Low (guard qualitatively: `precision highp float` is at `light.js:241`).
- Optional on touch: a "Save battery" toggle in the pause menu that enables a 30 fps cap/steady-30 mode (upstream `Pace` already supports steady 30) and lowers pixel budget. Do not default it on without measuring; heat is a real phone complaint.
- Cap `devicePixelRatio` at 1.5 for Low/Medium on touch (already 1.5 in `main.js:26-28`); for High on touch use 1.5–2 unless the device reports a strong GPU.
Expected gain: less thermal throttling during long descents; cheaper fullscreen passes. Risk: `mediump` can cause banding in HDR tonemap; verify with screenshots comparing tiers. Dependency: MB-1, upstream merge. Acceptance: no shader compile/console errors on Chromium SwiftShader and one real Android; visual diff against current Low/High within tolerance; renderer context attributes inspected in test (`powerPreference` reflects tier).

### MB-9. Touch controls and UI polish for mobile

Goal: controls stay responsive and layout does not jump with browser chrome.
Files: `dist/src/input.js`, `dist/index.html`, `dist/style.css`.
Approach:
- Keep `touch-action: none` on canvas/buttons; add `overscroll-behavior: none` on body/sheet, `user-select: none` on controls, and check button sizes ≥ 44 px in portrait/landscape with safe-area insets; test notch/landscape.
- Fix the stale comment in `input.js:31` ("left half" — any drag steers); optionally allow drag anywhere for steering while keeping on-screen look buttons. Do not add new gestures without a user request; add a lightweight pointer-event coalescing check (use `getCoalescedEvents` isn't needed for steering).
- Use `dvh` and `visualViewport` as in MB-4; keep the loading/pause overlays readable on a 390 px viewport and in landscape 844×390.
- Ensure touch buttons still work while the browser address bar is animating (resize debounce must not swallow pointerup).
Expected gain: fewer accidental page scrolls/zooms, stable UI, no lost inputs. Risk: low; mostly CSS and test coverage. Acceptance: browser tests with mobile viewport portrait + landscape pass touch steering, hold buttons, pause/resume, map open/close without errors and without panel overflow (checked via bounding boxes in Playwright).

## 3. Verification plan

### 3.1 Test matrix

| Level | Scope | Tiers / devices | How |
| --- | --- | --- | --- |
| Unit (Node, no browser) | save schema, meter math, pace/quality controller, tier fields, cull, chunks | n/a | `npm test` extends with `tests/quality.mjs`, `tests/tiers.mjs`; run on Node 22+ in CI |
| Browser deterministic (`?still` + `lauftal.tick`) | start/ski/pause/map/touch/save/errors, frame meter, tier switch, resize debounce, context loss, warm-up program count, `?diag` report | low/medium/high × mobile 390×844 DPR 2 and desktop 1280×720 DPR 1 | `tests/browser.mjs` (Playwright Chromium, SwiftShader); extend visits per tier; no absolute fps assertions |
| Runtime probe (headless) | renderer.info and GL create/delete/buffer counters over scripted descent, repeat run, return to top, resize | low + high; mobile context | new `tests/perf-probe.mjs` (see 3.2) |
| Visual smoke | no black frames / big brightness changes at summit, mid, valley, village | low + high | screenshots from the probe; mean brightness > 150/255 and dark-pixel share < 5% (baseline: 184–208 mean, 0% dark) |
| Real phone manual | smoothness, heat, battery, black screens, touch feel | 1 mid-range Android (e.g. 2021–2022 A-series/Pixel a), 1 recent iPhone, desktop reference | scripted run + Copy numbers from meter (see 3.3) |

Existing browser suite names (`tests/browser.mjs`) must keep passing unchanged after the upstream merge; new visits use `?still&graphics=<tier>` and mock time. Keep `npm test` under ~60 s; keep browser suite under ~3 min on SwiftShader (currently runs two pages at a time).

### 3.2 Runtime probe: exact steps and thresholds

Add `tests/perf-probe.mjs` (tool, not part of `npm test`), reusing `tests/browser.mjs` server/Playwright setup. It prints JSON and exits non-zero when a threshold fails. It must tolerate SwiftShader slowness: use `?still`, `lauftal.tick(1/60, n)` and 25 ticks per spot so LOD/visibility settle, like `review/audit-lod-runtime.md` did with `/tmp/pw/lod.mjs`.

Steps:
1. Open `/?still&graphics=<tier>` in mobile context (390×844, DPR 2, `isMobile`, `hasTouch`). Wait for `window.lauftal`.
2. Instrument `WebGL2RenderingContext.prototype` (`create*`, `delete*`, `bufferData`, `texImage2D`, `useProgram`/`linkProgram` counts) before start; count GL deletes and buffer bytes.
3. Snapshot after `ready` (programs, geometries, textures, framebuffers, buffers).
4. `dropIn` on the longest run (`Sonnenweg`, 3,252 m); step to 2%, 25%, 50%, 75%, 90%, 98% and village via `lauftal.place`/`dropIn`, 25 ticks each; record `renderer.info.render.{calls,triangles,points}` and `renderer.info.memory.{geometries,textures}`, program count, scene visible mesh/tile counts.
5. Resize the viewport by 120 px (simulating URL bar) and fire 5 resize events; assert target/geometry counts do not grow and `Stage.size` rebuild is skipped when integer size is unchanged.
6. Return to summit and start a second run (`dropIn`); record whether geometries/programs/buffers keep growing.
7. Force `WEBGL_lose_context.loseContext()` mid-run; assert overlay appears, `isContextLost()` handling active, no ticking draw while lost; call `restoreContext()`; assert play resumes or reload path completes within 5 s and state is restored.
8. Output one JSON line: `{tier, spots: [{name, calls, tris, geometries, textures, programs}], totals: {glDeletes, bufferMB, extraGeometriesAfterRun2, extraProgramsAfterReady}, contextLoss: {overlay, recovered}, errors[]}`.

Proposed pass thresholds for the fork Low tier after all plans (baseline = current fork from `review/audit-lod-runtime.md` / `audit-runtime.md`):

| Metric | Current Low | Target Low | Current High | Target High |
| --- | --- | --- | --- | --- |
| Triangles, summit | 398k | ≤ 250k | 809k | ≤ 450k |
| Triangles, valley/village (peak) | 624–664k | ≤ 400k | 1.12–1.24M | ≤ 900k |
| Draw calls, peak | 253 | ≤ 150 | 275–278 | ≤ 200 |
| Far-ring triangles (constant) | 121.7k / 254 meshes | ≤ 40k / ≤ 64 meshes | same | same |
| Shader programs after `ready` | +1–2 mid-run | 0 | +2 | 0 |
| GPU geometries, one descent | 247 → 487 (+240) | no growth after first visit of an area; ≤ +100 | 251 → 534 | same rule |
| GL deletes in session | 0 | > 0 on resize/tier change; geometries bounded | 0 | same |
| Buffer data uploaded in one descent | 45 → 75 MB | ≤ 35 MB total | 82 MB | ≤ 50 MB |
| Context loss overlay/recovery | none, stays frozen | overlay ≤ 100 ms, recovery ≤ 2 s | none | same |
| Mid-run frames > 250 ms in probe | not measured | 0 in manual tick runs | — | — |

These thresholds are guidance for comparing before/after; only the 0-mid-run-program and context-recovery checks are hard passes. Do not assert absolute fps in SwiftShader. If the render/LOD plans land different numbers, update the table in the PR description, not silently.

### 3.3 Real-phone measurement protocol and budgets

On each phone (Low default, `saved.tier` fixed, cleared save): clear cache, load over cellular or throttled Wi-Fi, start a stopwatch to menu-ready; then run three full laps of the longest piste with a pause at the top, mid and valley to Copy the meter numbers; include one powder run, one snowfall, one ride; leave idle 5 min to check heat/background pause; repeat after 10 min for thermals. Record device, OS, browser, tier, and the copied block (tier, DPR, renderer, features, place rows, triangles/draws, context losses).

Pass budgets for Low on the mid-range Android after this plan:
- Menu ready ≤ 8 s on 4G (measure loading marks; current baseline unknown).
- After warm-up and first 3 s, 99th-percentile frame ≤ 41.7 ms in steady-30 mode or ≤ 20.5 ms in 60 fps mode; no single frame > 60 ms in the valley outside first-visit shader/texture warm-up; no frame > 250 ms in the valley on second pass.
- No resolution/feature state changes more than 3 per minute after settling; no up/down oscillation.
- No black frame, no context loss, no page errors over 10 min.
- GPU geometry count after the second village visit equals that after the first (within ±2%) in diag output (add if the probe can run on device via a `?diag` console hook — or rely on the debug flag in a desktop test only).
- Device is warm but not throttled: fps after 10 min ≥ 85% of fps after 1 min on the same lap.
- Medium/High on desktop reference: ≥ 55 fps median at 1280×720 High, ≥ 58 fps at Medium; no black frames; warm-up adds ≤ 1 s.
Mark these as target budgets until measured; the first phone run sets the baseline.

### 3.4 CI, regression gates and graph maintenance

- Add `.github/workflows/test.yml` (or extend `pages.yml`, do not duplicate): `npm test` on Node 22++; a second job installs Playwright Chromium (pin the version in `package.json` devDependencies or use `npm install --no-save playwright@1.63.0` as README says) and runs `npm run test:browser`; a third job runs `tests/perf-probe.mjs --tier low` and `--tier high` with SwiftShader and uploads the JSON + screenshots as artifacts. Allow the probe job to be non-blocking for visual thresholds at first, but hard-fail on console errors, mid-run program compiles and context-loss recovery.
- Keep `dist` as the deployable source on `main`; GitHub Pages workflow must run the same tests before deploy (README says it already does; verify after merge).
- Tests to add/update: `tests/tiers.mjs`, `tests/quality.mjs`; extend `tests/pace.mjs` only if `Pace` API changes; extend `tests/meter.mjs` for diag sampling; extend `tests/browser.mjs` with visits: `resize is ignored for small chrome changes`, `tier switch keeps place`, `losing the context recovers`, `diagnostics report`, `low tier features`, and run the existing suite at `graphics=medium` and `graphics=high` at least for start/ski/pause (not all tests, to bound time).
- Graph maintenance: after each code change batch, rebuild Graphify with the documented patched command (`graphify extract . --code-only`, `graphify cluster-only . --no-label`; core graph with `--exclude 'dist/vendor'`) and update `graphify-out/`, `graphify-core/`, `.planning/graphs/` and `GRAPH_REPORT.md`; verify source-file count increases only by new modules and `built_at_commit` matches the new commit; push graph files with the code unless the `.graphifyignore` rules should exclude them (they are tracked now). Add a short `tests/README` note? Keep in `GRAPHIFY.md` only.

## 4. Improvements missed or underweighted by the audits

These are real code facts checked in this pass, not already covered by the four audits or the resource/polygon notes. They are ordered by value for the reported phone symptoms.

### S-1. Physics substep spiral on slow frames

- `dist/src/sim.js:6` sets `FIXED = 1/120`. `dist/src/main.js:662-670` accumulates `left = min(left + dt, 0.1)` and runs `while (left >= FIXED)` steps per rendered frame. At 30 fps that is 4 steps; after a 100 ms hitch it can run 12 steps in one frame, including `world.surface`/collision work, on top of the frame that was already late. That adds CPU to the slowest frames and feeds back into the slowdown, which is exactly the "stutters and gets worse" pattern (meter reports "game" ms; runtime probe measured median 4.4 ms Low, max 43 ms).
- Plan: cap steps per frame (e.g. 4 at 30 fps/60 fps, 2 after a hitch) and drop remainder time or let the game slow briefly instead of catching up all at once; keep interpolation for visuals; add a unit test in `tests/run.mjs` or a new `tests/step.mjs` with a 100 ms frame asserting ≤ cap steps and stable simulation.
- Expected gain: removes CPU spikes on slow frames and avoids compounding GPU stalls. Risk: timing-sensitive modes (runs, timer) could drift if catch-up is dropped — clamp `attempt.t` to wall time or allow small catch-up only up to 2 extra steps. Files: `dist/src/main.js` (`skiing`), `dist/src/sim.js`, `README.md` control notes not affected.

### S-2. Startup cost and initial-load time are not measured or budgeted

- The first-load sequence (`main.js:54-96`, `dist/src/world.js:587`, `dist/src/map.js:12-30`) does 2.6 MB of world fetches, builds a 2048² height surface and several 2048² textures, plants 308,740 trees including 180,769 grove objects (`trees.js:517-547`), renders tree photo atlases through the renderer, draws a 1800×1433 piste map with a per-pixel `getImageData` loop (2.58M pixels), then runs a first `tick(0.016)`. On a phone this is likely several seconds before `ready`, with long main-thread tasks and no per-step numbers. No audit measured it, and the frame meter starts only after the lobby.
- Plan: add `performance.mark`/`measure` around each `await wait()` stage and construction step, print a compact load summary under `?diag`; budget menu ready (3.3). Quick wins to test: build the piste map chart lazily on first use (minimap first HUD frame or map open) and draw it in idle slices; release grove arrays after tree buffers are built (LOD plan); move the tree photo atlases after first paint if they are not needed on the first frame; avoid `structuredClone` in `Weather` constructor (`weather.js:81`) for a static object. Files: `dist/src/main.js`, `dist/src/map.js`, `dist/src/weather.js`, `dist/src/trees.js`. Acceptance: load summary exists, menu ready within budget on the phone, no long task > 200 ms after `ready` before first input.

### S-3. Sky shader is still heavy on Low

- `light.js:201-226`: Low uses `OCTAVES 3`; the sky fragment runs `fbm` for cirrus (including a nested `fbm`) and twice for the deck, roughly 12–20 `vnoise` calls per sky pixel before any cloud, drawn full-screen behind terrain where depth does not reject it (sky drawn last helps only where terrain already covered). No audit listed a cheaper sky variant.
- Plan: on Low/touch, add a cheaper sky path: 2 octaves and one fbm for the deck, or evaluate clouds at half resolution/with a small precomputed LUT texture; skip cirrus below a cloud threshold; ensure `uCloud` early-outs when clear. Keep High unchanged. Files: `dist/src/light.js` (sky material, LITE defines). Acceptance: screenshot diff at morning/golden/night on Low is acceptable; GPU fragment cost drops (cannot measure directly in SwiftShader — use a desktop GPU timer or rely on real-phone meter before/after).

### S-4. Terrain quarter culling box is vertically wrong

- `terrain.js:687-689` centres each quarter's culling box on the camera cell height ± (`reach * 1.3 + 6`). Terrain in a quarter can rise hundreds of metres above the valley floor, so a quarter can be culled while a mountainside inside it is on screen (missing terrain or sky holes when looking steeply uphill from the valley). The audit noted it as lower-confidence; it is a correctness and fill-cost issue worth fixing while touching terrain tiers.
- Plan: compute each quarter box from the clipmap level's actual height range over its bounds (sample the height map or cache min/max per level when the level snaps), or use a conservative box from the level's world radius; add a deterministic test in the browser probe: at village looking up the mountain, visible terrain parts must include all levels intersecting the frustum (compare against `frustum.intersectsBox` with an expanded box). Files: `dist/src/terrain.js`. Acceptance: no missing-terrain screenshots at 4 valley viewpoints; no extra always-visible quarters on Low.

### S-5. Audio/game lifecycle details missed by the graphics audits

- `Sound.update` is called every frame even in the lobby and while paused (`main.js:767`, `audio.js:53-71`), scheduling ~11 `setTargetAtTime` per frame; `Sound.away(false)` resumes the AudioContext even if `this.on` is false (`audio.js:44-47`); `wake()` called from both pointerdown and keydown listeners (`main.js:566-567`) can run twice (second only resumes but still). `toggle()` calls `wake()` which returns a value and can re-create the context after it was suspended? Check order. These are small but free wins for phone battery/CPU; fold the code change into the resource plan's audio task. Files: `dist/src/audio.js`, `dist/src/main.js`. Acceptance: `setTargetAtTime` call count in a 1 s test ≤ 15; no scheduling in lobby/pause; sound off stays silent after tab return.

### S-6. `visibilitychange` and state gaps in non-ski modes

- `main.js:568-572` pauses only `ski`; a lift ride keeps advancing if the browser throttles rAF, and `lobby` attract mode keeps rendering if rAF still fires. No save on hide. Covered partly in MB-4; keep it as a separate test case because audits did not flag ride/lobby. Files: `dist/src/main.js`. Acceptance: browser tests for hide during ride and lobby.

### S-7. Page weight and asset loading (lower priority, verify before changing)

- `dist` is 3.9 MB raw. The world binaries are 2.6 MB (`heights.bin` 2 MB, `far.bin` 512 KB, `resort.json` 69 KB) and vendor Three.js is 720 KB. All are required before the menu (`loadWorld` reads all three in parallel, `world.js:588`). GitHub Pages serves gzip for text assets; binary heights do not shrink much. No audit measured transfer or time-to-interactive. Plan: record load timing on a throttled network first; then consider (a) deferring `far.bin` until after `ready`/first run if world construction can tolerate it, or (b) serving a gzip/brotli-compressed build artifact of JS/CSS from the Pages workflow, or (c) reducing height sample precision (bigger change, not now). Do not change assets without a measured bottleneck. Files: `.github/workflows/pages.yml`, `dist/src/world.js`, `dist/index.html`. Acceptance: menu ready budget in 3.3; network panel shows no duplicate downloads.

### S-8. Already-covered items to avoid duplicating

Per-frame allocations in weather/camera/skeleton/light, terrain/lift/crowd/powder full-buffer uploads, `Stage.size()` target rebuild and `shaft` leak, shadow colour buffers, unused `many` photo textures, bells instancing, rock/tree/terrain LOD and far-ring merging belong to the render/resource and LOD plans. This plan only adds the test and acceptance coverage that makes them observable (probe counters, browser metric sampling).

## 5. Suggested order of work

1. Merge upstream (`aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f`) and confirm existing tests pass. Re-read `main.js`, `pace.js`, `light.js` diffs; adjust task line references.
2. S-1 (substep cap), MB-4 (resize/visibility/save), MB-6 context-loss handler and overlay, S-5 audio throttle — small, low-risk, directly reduce stutter and black screens.
3. MB-1 feature tiers + MB-2 detection + MB-8 power/precision; then MB-3 adaptive controller.
4. MB-6 warm-up completion and loading markers (S-2), MB-7 diagnostics and `?diag`.
5. MB-5 tier switching, MB-9 touch/CSS, S-3 sky, S-4 terrain culling.
6. Verification: TS tasks (`tests/tiers.mjs`, `tests/quality.mjs`, extended browser tests, `tests/perf-probe.mjs`), CI job, real-phone runs, then rebuild and push Graphify outputs.

Every task that changes `dist/src` must pass `npm test` (plus `npm run test:browser` when Playwright is available) and the probe run, and the Graphify artifacts must be rebuilt before the push. Record the before/after probe JSON in the PR or commit message.

## 6. Risks and open questions

- Upstream merge replaces parts of `pace.js`, `main.js`, `light.js`; any task written against `07b645a` line numbers must be re-checked after merge. This plan assumes the merge lands first.
- The phone budgets in 3.3 are targets; the first real-phone run sets baselines. SwiftShader cannot verify real fps, heat or context-loss frequency.
- Live tier switching (MB-5) may not be possible for every feature without shader recompiles; the fallback is full save/restore for all modes, which is still an improvement over today's ski-only sessionStorage.
- `mediump` post shaders (MB-8) and cheaper Low sky (S-3) can change image quality; require before/after screenshots on all times of day.
- `powerPreference` change may help heat but could lower peak clock on some phones; keep it a tier field so it can be reverted after measurement.
- Auto-log diagnostics (MB-7) must not add per-frame string work; sample at 1 Hz and build text only on stop/copy.
