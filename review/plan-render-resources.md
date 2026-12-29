# Implementation plan — rendering and resource fixes

Scope: mobile stability, GPU memory, leaks, uploads, per-frame allocations, audio and post-processing for the Alpenlauf fork at `/workspace/chats/062b83be25e430e60ebb1886`.
Inputs: `review/audit-render.md`, `audit-mobile.md`, `audit-resources.md`, `audit-valley.md`, `audit-polygons.md`, `audit-lod.md`, plus a re-check of upstream `jonsole/alpenlauf` at `98b213f`.
Line numbers are for the fork base `07b645a3` unless marked **upstream**. Re-check them after the upstream merge.

LOD, rock/terrain/tree polygon budgets and draw-call merging are covered by the sibling LOD/geometry plan. This plan keeps only the resource side of shared items and marks them "cross-ref" so work is not duplicated.

---

## Wave 0 — already solved upstream (do not redo)

Merge upstream `aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f` first. These findings are fixed there and must not be re-implemented:

| ID | Finding in fork | Upstream fix | Residual gap after merge |
| --- | --- | --- | --- |
| U-1 | `Pace` resolution change rebuilds every target (`main.js:774-778`, `light.js:320-338`) | `Stage.sharpen()` only changes viewport inside the existing target (**upstream** `light.js:403-409`, `main.js:782-785`); target rebuild only in `size()` | Resize still calls `size()` and rebuilds all targets; `shaft` still not disposed |
| U-2 | No warm-up, shaders/buffers compile mid-run | `Stage.warm()` draws all scene and distant objects once during load (**upstream** `light.js:298-320`) | Verify it runs before the loading cover hides; still keep `renderer.compile` check as regression check only |
| U-3 | `Powder.update` uploads both full buffers every frame even idle (`effects.js:153`) | Uploads only when `live` (**upstream** `effects.js:153`) | Spindrift still always uploads (`effects.js:213`) |
| U-4 | `Deform` redraws both stamp maps every frame with zero stamps (`deform.js:233-234`) | `Map2.draw()` returns when `!this.count` (**upstream** `deform.js:121`) | Slump path still active when `loose > 0`; confirm in test |
| U-5 | Low still runs full bloom chain | Low chain is 3 targets instead of 6 (**upstream** `light.js:397`), Low speed blur removed, far shadow map refresh 60 m on Low | Rays, bright/down/up/final still run on Low |
| U-6 | Forest/shadow passes walk all scene objects and trees | Upstream adds filtered caster lists, `distant` scene, tree chunks checked on movement, lift culling | See plan for the remaining shadow/culling work |

The rest of this file is for tasks that are **still open after the merge**.

---

## Wave 1 — P0: black-screen recovery and target leaks

### R-01 Add WebGL context-loss and restore handling (not fixed upstream)

- **Goal:** a lost context no longer leaves a black or frozen canvas with no message.
- **Files:** `dist/src/light.js:244-250` (`Stage` constructor, `getContext`), `dist/src/main.js:766-779` (`loop`, `tick`), `dist/src/main.js:796-800` (startup failure message), `dist/index.html` (add a small overlay or reuse `#toast` / loading cover).
- **Approach:**
  1. In `Stage`, listen on the canvas for `webglcontextlost`: call `event.preventDefault()`, set `this.lost = true`, stop `draw()` and stop meter/Pace updates.
  2. Listen for `webglcontextrestored`: set `lost = false`. Because the game allocates raw render targets, depth textures, DataTextures, canvas textures and many ShaderMaterials, full in-place rebuild is high risk. Recommended first version: save position (`p.safe.x/z/yaw` via `sessionStorage`, already used for tier switch at `main.js:557`), force a tier downgrade (`saved.tier = 'low'` if not already), then `location.reload()`. Optionally show "Graphics restarted, back where you were" after reload.
  3. Second version (optional): extract a `Stage.reset()` that recreates targets and marks all resources dirty, then verify all materials survive.
  4. Pause the run while lost (`act.pause()` or a `lost` flag checked in `tick`) and stop audio.
- **Expected gain:** turns a permanent black screen into a short, recoverable pause. No GPU memory change.
- **Risk:** reload loses unsaved run state; `sessionStorage` restore exists only for `ski` mode. Context loss can repeat if the tier is not lowered.
- **Dependencies:** none; do before or right after Wave 0 merge.
- **Acceptance check:** runtime probe forces `WEBGL_lose_context.loseContext()` mid-run; within one frame the game pauses and shows a message; `restoreContext()` or the reload path returns to the same spot at Low; no console errors; no further `tick` drawing on a lost context. Re-run on `graphics=low` and `high`.

### R-02 Fix `Stage.size()` leak and make target rebuild conditional

- **Goal:** stop leaking `shaft` and stop rebuilding targets when size did not change.
- **Files:** `dist/src/light.js:320-338` (`size`; after merge **upstream** `light.js:386-399`), `dist/src/main.js:104-110` (`size` helper).
- **Approach:**
  1. Dispose the old `this.shaft` and null it before creating a new one (also dispose `main` and `chain` only when integer `W`/`H` changed).
  2. Cache last integer `W/H/samples/from`; return early from `size()` when unchanged (still update `camera.aspect`, mini-map only when needed).
  3. Reset `this.shaft`/`this.chain` references on dispose so nothing is orphaned.
  4. Check `renderer.setSize(w, h, false)` is not called on every resize when the canvas CSS size did not change.
- **Expected gain:** removes the `W*H/2` bytes leak per rebuild (about 0.28 MB Low, 1.05 MB Medium, 2.1 MB High per change) and removes the multi-target reallocation hitch on repeated resize. Under upstream `sharpen()` this matters only for real resizes and orientation changes, but the leak is still present upstream.
- **Risk:** low; watch shadows/post passes after a real resize.
- **Dependencies:** none. Do together with R-03.
- **Acceptance check:** runtime probe counts `deleteTexture` calls (must be > 0 and match target count on resize), resizes viewport twice without rotating, and confirms no growth in render targets; `renderer.info.memory.textures` returns to the same value.

### R-03 Debounce resize handling

- **Goal:** stop mobile URL-bar show/hide and orientation events from rebuilding targets many times per second.
- **Files:** `dist/src/main.js:104-112` (`addEventListener('resize', size)`), `dist/style.css` sheets with `100vh` if touched (`dist/style.css:136,141`).
- **Approach:** coalesce with `requestAnimationFrame` and a 150–200 ms timeout; compare `innerWidth/innerHeight/devicePixelRatio` against last applied values and skip when equal; use `visualViewport` if needed; switch panels to `dvh`/`svh` only as a CSS follow-up.
- **Expected gain:** removes repeated target rebuilds and mini-map resets when the phone toolbar moves; fewer stutters.
- **Risk:** brief 1-frame lag on real orientation change; acceptable.
- **Dependencies:** R-02.
- **Acceptance check:** mobile emulation fires 10 rapid resize events; probe shows at most one `Stage.size()` call and target count unchanged; unit test for the debounce helper.

### R-04 Remove or shrink unused shadow-map colour buffers

- **Goal:** stop paying for an RGBA8 colour plane on both shadow targets; only the depth texture is sampled (`light.js:180-185`).
- **Files:** `dist/src/light.js:176-177` (`ShadowMap` constructor).
- **Approach:** try the smallest supported colour attachment: `format: T.RedFormat, type: T.UnsignedByteType`, `generateMipmaps: false`, `minFilter/magFilter: NearestFilter`; if the Three.js version still allocates a full RGBA8 plane, consider a depth-only path (custom depth material and no colour read) or accept 1-channel format. Verify in browser that shadow sampling still works and no framebuffer-incomplete errors appear.
- **Expected gain:** removes about 75% of the unused colour memory: about 5 MB (Low), 25 MB (Medium/High) of the estimated 6.6–33.6 MB; also less clear/bandwidth work.
- **Risk:** medium; WebGL2 format restrictions and Three.js depth-texture setup differ on phones. Must test on low and medium in software WebGL and one real device.
- **Dependencies:** Wave 0 merge (line numbers).
- **Acceptance check:** probe lists shadow target textures with expected sizes; no console warnings; screenshot diff before/after shows identical shadows; memory drop matches calculation.

---

## Wave 2 — P0/P1: GPU memory by tier

### R-05 Cut MSAA/format memory on the HDR main target by tier

- **Goal:** remove the largest single GPU allocation on Medium/High phones.
- **Files:** `dist/src/main.js:26-30` (`TIERS.samples`), `dist/src/light.js:333` (`new WebGLRenderTarget(..., samples: q.samples)`), **upstream** `light.js:394`.
- **Approach:** set `samples: 0` for Low and Medium, and `samples: 2` for High on desktop; add a `touch` override so coarse-pointer devices never get MSAA above 0 (or at most 2 on High if a real-device test shows it is safe). Add a `samples` choice based on `touch` in `main.js` tier selection. Optionally check `EXT_color_buffer_half_float` support before using HalfFloat MSAA.
- **Expected gain:** Medium main target from RGBA16F 2× MSAA (~34 MB total) to 16.8 MB; High from ~134 MB + 33.6 MB to 67 MB + 33.6 MB (estimated, saves about 17 MB Medium, about 67 MB High). Removes a known mobile tile-memory stressor.
- **Risk:** medium; edge aliasing on Medium/High will increase; compare screenshots. MSAA loss is mostly hidden at capped DPR.
- **Dependencies:** none.
- **Acceptance check:** probe reads target options/samples and prints memory estimates; visual diff on piste/forest/rails; no framebuffer errors; FPS/hitch check on device.

### R-06 Lower snow dig-map resolution on Medium (and on touch High)

- **Goal:** cut 48 MB of snow-track memory on Medium and 48 MB on touch High with little visible loss.
- **Files:** `dist/src/main.js:28-29` (`TIERS.dig`), `dist/src/deform.js:15` (`Map2` target), `deform.js:202-203` (`Deform` constructor), `deform.js:138` (`Slump` target derives from map size).
- **Approach:** create `dig` per tier: Low 1024, Medium 1024, High 2048 on desktop; on `touch`, clamp Medium/High to 1024. `Map2` already takes `pixels`, so this is data-only. Check `Slump` patch size still scales correctly (`n = round(PATCH / map.size * map.pixels)`).
- **Expected gain:** two RGBA16F maps 2048² = 64 MB → 1024² = 16 MB, saves 48 MB per affected device.
- **Risk:** low; tracks look softer in the 512 m map. Verify snow stamps still line up with ski.
- **Dependencies:** none.
- **Acceptance check:** probe reports `uNearDig`/`uFarDig` sizes per tier; a groove test on Low/Medium shows tracks; no shader errors.

### R-07 Make fixed terrain textures tier-aware

- **Goal:** reduce ~60 MB of terrain GPU memory on phones, currently identical on Low/Medium/High.
- **Files:** `dist/src/terrain.js:391-435` (`loadPictures`), `444` (`uHeight` 2048² R32F), `501-504` (`uSlope` target 2048² RG16F + mips), `589-593` (`uFarSun`), `world.js:8` (`N = GRID*2`), `grid.js:2,8`; `dist/src/main.js` `TIERS` add a texture scale option.
- **Approach (staged):**
  1. Keep `uHeight` and `uSlope` precision-critical formats, but add a tier `tex` factor. Low: build slope target at 1024² (instead of 2048²) and sample it with correct scale; build `uEdge` at 512² (from 1024²), `uSurface/uShade/uLampMap` at 512² (from 1024²), `uRelief` at 256²; medium/high unchanged or medium slope at 1024² on touch.
  2. Ensure shaders use texture `textureSize` or explicit N constants updated together (search `N`, `GRID` usage in GLSL constants and `DATA` setup).
  3. Optional later: pack `uSlope` RG16F → RG8 if precision allows (not recommended before visual test).
- **Expected gain:** on Low roughly 21 MB slope→5.2 MB, edge 8.4→2.1 MB, three layers 12.6→3.1 MB, relief small = about 30–32 MB saved; Medium/High unchanged unless touch setting applied.
- **Risk:** medium-high; terrain shading depends on `N` constants baked in shader strings (`${N}`), so a mismatch breaks height/normal alignment. Must test slope, piste edges, lamps at night.
- **Dependencies:** none; coordinate with LOD plan's terrain work to avoid two edits to `Terrain` constructor.
- **Acceptance check:** probe lists terrain texture dimensions per tier; screenshots at day/night/piste match; `world.height` sim tests still pass; measured `renderer.info.memory.textures` drops.

### R-08 Shrink sign atlas and stop duplicate tree-photo targets

- **Goal:** remove about 20 MB of oversized/duplicate textures and their startup render cost.
- **Files:** `dist/src/props.js:216-218,257-263` (sign canvas 2048², anisotropy 8), `dist/src/trees.js:269-345` (`photograph`), `trees.js:513-515` (two `layer('many', ...)` calls, inside and `beyond` forests each call `photograph` for the same `GROUPS.many`).
- **Approach:**
  1. Sign atlas: draw boards at 1024² (adjust packing bounds `2048` constants at `props.js:217,228,241`), anisotropy 4 or 2 on touch. Check board text remains readable on phone.
  2. Tree photos: cache `photograph()` results by group name (`one`, `few`, `many`) and pass the same `uColour`/`uShape` texture uniforms to the `OUTSIDE` material; only material defines differ, so share textures/materials where possible. Dispose the temporary `ShaderMaterial`s and scene wrappers created inside `photograph()` after the render (one-time cleanup).
- **Expected gain:** sign atlas 2048² RGBA with mips + anisotropy 8 ~21 MB → 1024² ~5.3 MB (saves ~16 MB GPU, plus 16 MB CPU canvas); tree duplicate `many` set saves ~2.8 MB and one startup render pass; removes temporary material leak.
- **Risk:** low-medium; sign text fidelity on 1024² and `OUTSIDE` shader difference must be checked (it has its own `SHADE_WOOD`/`IN_MAP` defines, uniforms are shared already by `base`).
- **Dependencies:** none.
- **Acceptance check:** script counts `uColour`/`uShape` textures before/after (fewer unique textures); screenshot of signs in village and far tree line; no black cards.

Cross-ref (owned by LOD/geometry plan): reducing the `one` layer attribute from all 308,740 trees (~10 MB) and the lazy 254 far-ring geometries (upload hitches). Coordinate so `Forest` and `Terrain` edits land together with `warm()`.

### R-09 Instanced cowbells (resource/draw-call side)

- **Goal:** replace 24 separate bell meshes (24 draws, plus 24 near-shadow casters) with one `InstancedMesh`.
- **Files:** `dist/src/props.js:555-562` (`#bells`), `props.js:564-571` (`Props.update` per-bell loop).
- **Approach:** build one `InstancedMesh` with the shared geometry/material; keep per-bell hit logic by id; update instance matrix only when a bell rings; one shadow caster.
- **Expected gain:** about 23 fewer draw calls and shadow draws in the village; less per-frame matrix work.
- **Risk:** low; pickup by id and animation state must map to instance index.
- **Dependencies:** coordinate with polygon plan (same file).
- **Acceptance check:** probe shows bell draw calls drop from 24 to 1; bell pickups and ringing still work in `tests/run.mjs`; screenshot of village.

### R-10 Post shaders use `mediump` on low/touch

- **Goal:** cut fragment ALU cost in the full-screen chain where precision is not needed.
- **Files:** `dist/src/light.js:240-241,247` (`screenMaterial` hard-codes `precision highp float`; also `#post` shader strings).
- **Approach:** add a precision option to `screenMaterial`; use `mediump` for bright/down/up/rays/final on `quality.lite` (and optionally touch). Keep `highp` for terrain/sky height-derived shaders.
- **Expected gain:** small–moderate mobile GPU saving (bandwidth/ALU); no memory change.
- **Risk:** low-medium; banding in bloom/sun rays; compare screenshots.
- **Dependencies:** none.
- **Acceptance check:** shader compiles on WebGL2; visual diff; no precision-related artifacts in dark night scenes.

### R-11 Avoid forcing `high-performance` context on phones

- **Goal:** reduce heat/battery throttling that looks like progressive frame-rate loss.
- **Files:** `dist/src/light.js:245` (`powerPreference: 'high-performance'`).
- **Approach:** pass a preference through `quality` (e.g. `low`/touch gets `default`, desktop keeps `high-performance`); add `webglcontextcreationerror` listener to show a clear message.
- **Expected gain:** lower thermal throttling risk; unmeasurable in software WebGL, verify on device.
- **Risk:** low; some phones may choose a slower GPU profile. Provide a manual high-tier override.
- **Dependencies:** coordinate with R-01 context-loss message.
- **Acceptance check:** probe reads `getContextAttributes().powerPreference`; run a 10-minute device run and compare frame curve (manual).

---

## Wave 3 — P1: per-frame uploads, CPU work and allocations

### R-12 Terrain: upload level attributes only when they change

- **Goal:** stop 41 `aLevel` buffer uploads every frame.
- **Files:** `dist/src/terrain.js:676-695` (`Terrain.update`), `terrain.js:483-492` (parts).
- **Approach:** store per-part last `instanceCount` and last packed `(cell, snappedX, snappedZ)` values; write the buffer and set `at.needsUpdate = true` only for parts where any value changed; batch `at.updateRanges` if three version supports it. Note upstream still marks `a.needsUpdate` each frame (`terrain.js:770`), so check after merge before doing this.
- **Expected gain:** removes up to 41 small GPU uploads per frame and repeated JS writes; reduces CPU tick and bandwidth, not triangle count.
- **Risk:** low; a missed change causes terrain rings not to follow the skier. Test long descent and teleport.
- **Dependencies:** Wave 0 merge; coordinate with LOD plan's terrain edits.
- **Acceptance check:** instrument `BufferAttribute.needsUpdate` counts per second while cruising; must drop to near zero when standing and small when moving; terrain follows skier over a full run.

### R-13 Lifts: stop full instance-buffer uploads and per-carrier work for distant lines

- **Goal:** reduce lift CPU and buffer uploads, especially with many carriers.
- **Files:** `dist/src/lifts.js:388-421` (`Lifts.update`, fork line 417 `instanceMatrix.needsUpdate = true`; upstream around `427`).
- **Approach:**
  1. Call `setUsage(T.DynamicDrawUsage)` on lift instance attributes; mark `needsUpdate` only when at least one matrix changed; use `addUpdateRange`/update ranges for the first `n` changed instances if supported by the bundled three.
  2. Skip a line early when its loop is far outside the view or beyond the 260/2600 m cutoff, before computing `carrierAt`/`loopPoint` for every carrier.
  3. Skip animation/upload when paused or in lobby if the lift is off-screen (optional).
- **Expected gain:** CPU savings proportional to carriers off-screen; removes full-capacity uploads for near/far/bubble/riders each frame.
- **Risk:** low; culling a line that should be visible causes lift cars to vanish. Test lifts from all views and ski runs under them.
- **Dependencies:** coordinate with LOD plan lift culling (same file).
- **Acceptance check:** probe measures `instanceMatrix` uploads/count per frame and `lifts.update` time; lifts still pass the sim tests; visual check from board and piste.

### R-14 Crowd: dynamic usage and skip updates when not visible

- **Goal:** reduce instance matrix/tint uploads for up to 160 skiers.
- **Files:** `dist/src/people.js:125-168` (`Crowd.update`, fork line 167 `needsUpdate`).
- **Approach:** set `DynamicDrawUsage` on `instanceMatrix` and `tint`; skip the whole update when no crowd member is within the culling distance or camera is in a menu/still mode; do not mark tint dirty unless slots/order changed; skip expensive `world.height`/`onRun` lookups for far skiers before computing `y` (already has rough near check at line 146, tighten it before `#place`).
- **Expected gain:** small GPU upload and CPU savings per frame; removes per-frame workload in valley where crowd is densest.
- **Risk:** low; far skier popping must remain invisible.
- **Dependencies:** coordinate with polygon/LOD plan (crowd LOD).
- **Acceptance check:** probe shows no `instanceMatrix` upload when crowd is culled; crowd visible in village screenshots; tests pass.

### R-15 Spindrift: upload only on change

- **Goal:** avoid three attribute uploads every frame when spindrift is hidden or stable.
- **Files:** `dist/src/effects.js:213` (`Spindrift.update` sets `a`, `b`, `c` needsUpdate), `effects.js:187-215`.
- **Approach:** return early before the loop when `blow <= 0.05` (already hides mesh but uploads on next visible); set `DynamicDrawUsage`; only upload while visible; use update ranges for active instance count; cache `w.ground` side heights per particle and recompute only on respawn (also noted in audit).
- **Expected gain:** small memory bandwidth/CPU; avoids hidden uploads.
- **Risk:** low.
- **Dependencies:** none.
- **Acceptance check:** probe counts uploads with wind off vs on; spindrift still looks right in storm.

### R-16 Remove per-frame allocations in weather, camera, skeleton and light

- **Goal:** cut GC churn that causes frame spikes on phones.
- **Files:** `dist/src/weather.js:82-96` (`Weather.light`: `map()` arrays and spread `set(...a.map(...))`), `dist/src/camera.js:34-38,66-125` (`new T.Vector3` in `#outside`, `ski`, `ride`, `fly`), `dist/src/skeleton.js:149,182,227-236` (about 13 temporary vectors/matrices per frame), `dist/src/light.js:189` (`ShadowMap.aim` clones 2 matrices + vector), `light.js:385` (`Stage.draw` clones sun vector and `getWorldDirection(new Vector3)`).
- **Approach:** allocate module/class scratch objects once (`const _v = new T.Vector3()`, `_m = new T.Matrix4()`), use `.copy/.set/.lerp` in place; in `Weather.light` write scalar loops instead of `Array.map` and call `u.value.set(r,g,b)`; use `camera.getWorldDirection(this._dir)`; keep `ShadowMap.aim` scratch matrices; avoid mutating shared scratch across nested calls.
- **Expected gain:** eliminates dozens of short-lived allocations per frame (weather ~14 arrays, camera several vectors, skeleton ~13 objects, shadow 3 objects). Reduces GC pauses (the "stutter" component); no GPU memory change.
- **Risk:** low; aliasing bugs if scratch is reused before values are copied. Unit tests + full run needed.
- **Dependencies:** none; do after Wave 0 merge to match new lines.
- **Acceptance check:** Node test (`npm test`) and browser run pass; heap allocation profile in probe shows no growth; optional counters for allocations; visual/sim behavior unchanged.

### R-17 Throttle audio automation

- **Goal:** stop scheduling about 11 `setTargetAtTime` calls per frame.
- **Files:** `dist/src/audio.js:53-71` (`Sound.update`), `audio.js:1-124` (wake/away/toggle).
- **Approach:** store a last-update timestamp; update automation at 10–15 Hz (or only when a smoothed value changes by >5%); stop updating when `state === 'still'` or paused and let one final update ramp values to idle; guard `away(false)` so it does not resume when `this.on === false`; disconnect one-shot nodes on `ended` (optional).
- **Expected gain:** from ~600–660 automation events/s to ~60–100/s; less main/audio-thread work. Small but free on phones.
- **Risk:** low; audible stepping if throttle too slow — use `setTargetAtTime` time constants and 12 Hz.
- **Dependencies:** none.
- **Acceptance check:** count `setTargetAtTime` calls per second in a probe (expect ≤ ~12× parameter count); audio smoke test in browser (no console errors); wind/ski sound still responds.

### R-18 Post-processing / particle caps by tier

- **Goal:** lower fill-rate and overdraw cost on Low/touch without removing all effects.
- **Files:** `dist/src/light.js:287-318` (`#post` materials), `light.js:375-397` (`draw` passes), `light.js:332-337` (chain creation), `dist/src/effects.js:40-96` (`Powder` size/CLOUD_LIGHT), `effects.js:107-122` (`deep`/spawn), `effects.js:229-266` (`Snowfall` 44 px cap), `dist/src/main.js:26-30` (`TIERS.powder/drift/flakes`).
- **Approach:**
  1. Add a `quality.post` mode: Low/touch uses no rays pass (skip 26-tap pass and use `tRays` = black or single 4-tap bloom), single-pass simplified final, and no speed blur (already removed upstream Low; verify); keep bright/down/up at reduced chain length (already 3 targets upstream Low).
  2. Under `LITE`, use a cheaper cloud shader in Powder: no shadow/lamp lookup, 1–2 noise octaves; cap powder sprite size to ~180–220 px on Low (currently up to 420 px); lower `powder/drift/flakes` counts on touch; cap particles spawned per frame in `deep()`/`burst()`.
  3. Keep Medium/High as visual reference; expose `?graphics=` for testing.
- **Expected gain:** removes 1–2 fullscreen passes and the largest point-sprite overdraw on Low; large fill-rate relief in powder/snowfall/valley (qualitative; measure frame time on device).
- **Risk:** medium; visual quality drops on Low (no sun rays, smaller clouds); needs screenshot review and acceptance that Low is lower fidelity. Shader edits must compile on mobile GLES.
- **Dependencies:** Wave 0 merge (Low chain and speed blur already changed); coordinate with LOD/polygon plan for particle counts.
- **Acceptance check:** probe renders Low with/without post passes and records draw calls/triangles; screenshots at sunny/snow/powder/valley views compared to baseline; shader compile with no errors; target: remove rays pass and speed blur taps on Low, point-size cap honored.

---

## P2 — small follow-ups (after P0/P1)

| ID | Task | Files | Gain / acceptance |
| --- | --- | --- | --- |
| R-19 | Dispose temporary `photograph()` materials/meshes/geometries after atlas render; one-time cleanup | `trees.js:279-312` | Frees small startup GPU/JS objects; no console errors; texture count unchanged |
| R-20 | One-shot audio nodes disconnect on `ended`; wake() once | `audio.js:74-100`, `main.js:566-567` | Minor; avoids lingering graph connections; no audible change |
| R-21 | Check `WEBGL_color_buffer_float`/`EXT_color_buffer_half_float` before HalfFloat targets; fall back to RGBA8 with warning | `light.js:245,333`, `deform.js:15`, `terrain.js:501` | Prevents silent framebuffer-incomplete black output on old GPUs; probe checks gl extensions |
| R-22 | Add a debug/console summary (optional) for memory: targets, geometries, textures, programs | `main.js` debug exports or `meter.js` | Speeds future device debugging; no gameplay effect |
| R-23 | Confirm `Deform` Slump path only runs when loose snow/tracks exist; skip near/far passes when idle (after upstream U-4) | `deform.js:204-235` | Extra GPU pass saving when standing still; probe shows zero draw calls when idle |

---

## Sequencing and dependencies

1. **Wave 0 (prerequisite):** merge upstream `aa2ac29`..`98b213f`; run `npm test` and the runtime probe to re-baseline numbers; re-check U-1..U-6.
2. **Wave 1 (P0, in order):** R-02 + R-03 (size leak/debounce), R-01 (context loss/restore), R-04 (shadow colour buffers). These stop the black-screen and repeated-rebuild failures.
3. **Wave 2 (memory):** R-05 (MSAA), R-06 (dig maps), R-07 (terrain textures), R-08 (sign/tree textures), R-09 (bells), R-10 (post precision), R-11 (power preference). R-04..R-09 can be parallelized once R-02 is in.
4. **Wave 3 (per-frame cost):** R-12 (terrain uploads), R-13 (lifts), R-14 (crowd), R-15 (spindrift), R-16 (allocations), R-17 (audio), R-18 (post/particles). Parallel after merge; R-12/R-13 coordinate with LOD plan files.
5. **Wave 4 (P2 + verification):** R-19..R-23, then real-phone profile and report.

## Overall success criteria

- Forced context loss pauses, shows a message and recovers (no permanent black canvas).
- Zero target growth across all R-02/R-03 probes; `shaft` disposed; `renderer.info.memory.textures` stable after resizes.
- Estimated GPU render-target memory on Medium drops by at least 60 MB (MSAA + dig maps + shadow colour) and on High by at least 100 MB on desktop and more on touch (MSAA + dig + shadow colour); Low terrain textures drop ~30 MB.
- Per-frame geometry uploads: no full Powder upload when idle, terrain `aLevel` uploads only on change, lifts/crowd skip off-screen work; frame-time meter shows lower tick CPU in valley.
- No per-frame allocation growth in weather/camera/skeleton/light; audio automation ≤ ~15 Hz.
- `npm test` passes, runtime probe reports no new console errors, and Low post chain uses fewer passes; screenshots reviewed before/after for each visual tier change.

## Open questions / coordination

- Shared files with the sibling LOD/geometry plan: `trees.js`, `terrain.js`, `lifts.js`, `props.js` (bells), `people.js`, `main.js` tiers. Owner should merge in one order to avoid conflicting edits.
- Real-phone verification is still required for MSAA/precision changes and context-loss frequency; software WebGL cannot confirm GPU thermal or driver behavior.
- Whether to do in-place context restore (heavier) or reload-on-restore (recommended first) depends on how much run state matters; session restore for `ski` exists, `ride`/village do not.
