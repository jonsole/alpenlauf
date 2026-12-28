# Valley descent audit — black screens, stutter and falling frame rate

Scope: `dist/src` of `jonsole/alpenlauf` at commit `07b645a` (the state of the fork in this workspace). Static review plus a Node count of the real world data (`dist/world/*.bin`, `resort.json`). No source files changed; I own only this file.

**Important context:** upstream `jonsole/alpenlauf` has two newer commits that this fork does not have: `aa2ac29` "Keep the game smooth all the way down" and `2df1fd8` "Draw the distance into panoramas on Low". Their commit messages match this bug report almost one for one (rebuilding picture buffers on sharpness change, warm-up while loading, gathering distant tree shadows every 6 m, simpler rocks, no speed blur on Low, a separate scene for far shadows). Treat the findings below as the causes those commits fix, confirmed in the code of this fork.

**What I could not do:** run the game in a browser here. Playwright is not installed and the cached Chromium cannot start because the VM lacks `libglib-2.0` and there is no root to install it. So there is no FPS trace or screenshot; all findings are from code and data. Nothing here is a measured frame time unless it is a count or a byte size.

## World data (computed from the shipped files)

- Trees: **308,740** (plus 1,500 rocks). Buildings: 70. Solids: 183. Lifts: 9 lines.
- Trees within 345 m of the camera (the radius hard-coded in `Forest.#gather`, `trees.js:605`): top of run 1 **815**, mid-run (y≈488 m) **3,021**, village **962**. The forest is densest in the middle of the descent, not at the bottom, and the gather radius is fixed at 345 m.
- Tree tile meshes built by `Forest.#tiles` (`trees.js:471-517`): `one` 1,012 tiles (256 m), `few` 256 tiles (512 m), `many` 256 tiles (512 m), plus the `beyond` layer. About **1,500–1,700 separate meshes** in the scene, all created at startup, before `beyond` is added.
- Render-target video memory on the GPU (computed from `TIERS` in `main.js:25-29`, `Terrain`, `Stage`, `Deform`, `ShadowMap`; excludes geometry, textures and the browser's own use):

| Tier | Render targets, approx. |
| --- | --- |
| low | 91 MB (dig maps 16, height 16, slope 21, layers 20, shadows 6, main 6, post 5) |
| medium | 182 MB (dig maps 64, shadows 32, height 16, slope 21, layers 20, main 16, post 12) |
| high | 210 MB before MSAA multiplier on the 4.2 Mpx main target |

## Ranked causes of the black screens

1. **Sharpness changes rebuild the canvas and every render target mid-run.** `Pace.frame` changes `quality.pixels` whenever the frame average is slow (`pace.js:34-55`), the loop then calls `size()` (`main.js:774-778`), and `size()` → `Stage.size()` calls `renderer.setPixelRatio`, `renderer.setSize`, disposes `this.main` and all post targets, and allocates new `HalfFloat`/MSAA targets (`light.js:320-336`). Each change is a full WebGL buffer reallocation on the main thread. On mobile this shows as a hitch and often a blank/black frame. `Pace` does this repeatedly: downscale after every ≥600 ms of slow frames (`main.js` runs `pace.frame` every frame; pause window 600 ms, `pace.js:36`), then after two failed downscales it jumps back to the sharper start size and holds 20 s (`pace.js:41-47`), so it keeps cycling. The same rebuild also runs on every window `resize` (`main.js:110`), which on phones fires when the address bar shows or hides. Upstream's fix replaces this with `sharpen()`, which only changes the viewport inside the existing target.
2. **No WebGL context-loss handling, with heavy render-target memory.** There is no `webglcontextlost`/`webglcontextrestored` listener anywhere (`grep` over `dist/src` and `dist/index.html` is empty), and the context is created with `alpha:false` and default `preserveDrawingBuffer:false` (`light.js:245`). At 91–210 MB of render targets before scene assets, plus the `1,024²/2,048²` snow maps and MSAA, mobile GPUs drop the context under memory pressure; the canvas then stays black with no recovery path. High tier is the most exposed (`samples: 4`, `ratio: 2`, `dig: 2048`).
3. **Nothing is prepared before the run starts, so first-use shader and buffer creation happens while descending.** There is no warm-up pass in this version (`Stage` has no `warm()`). Materials that only appear lower down — village solids, glass/lamps, lift fixed parts, tree-card layers, rock variants, depth materials — compile their shader programs and upload buffers the first time they enter view. On mobile a program link can block for hundreds of milliseconds; a missed composite looks like a black flash. Upstream `aa2ac29` adds `Stage.warm()` and the comment "Draw everything once while loading, so nothing is prepared mid-run".
4. **Long frames are ignored by the smoother, not treated as trouble.** `Pace.frame` returns early for `ms > 250` (`pace.js:33`), so the heaviest stalls never trigger adaptation; the frame that stalls is exactly the one that can leave the canvas black for a visible moment because nothing was drawn into the default framebuffer.
5. **Lower confidence, terrain culling box.** In `Terrain.update`, the four quarter boxes are centred vertically on the camera's own cell elevation plus `±(reach * 1.3 + 6)` (`terrain.js:687-689`). The terrain inside a quarter can rise far above that (valley floor ≈0 m, summits >1,000 m), so when the frustum only catches the mountain part of a quarter, `frustum.intersectsBox` can skip the whole quarter. That yields missing terrain / sky holes rather than a full black frame, and only when looking steeply up a wall from the valley. I did not reproduce it; treat as a secondary correctness issue.

No position-dependent JavaScript exception path was found in the frame loop or the per-frame update calls. If `tick()` ever throws, the `requestAnimationFrame` at the top of `loop()` (`main.js:769`) would keep firing without reaching `stage.draw()`, and the non-preserved canvas would go black — but I found no concrete throw tied to the valley.

## Ranked causes of the valley slowdown and stutter

1. **Fill-rate: scene + shadow pass + 11 post passes every frame, and extra cost with speed.** `Stage.draw` renders the near shadow map every frame, the scene into a HalfFloat target, then a chain of fullscreen passes (`light.js:373-410`): 4-tap bright, 4 downs, a 26-tap sun-ray pass (`light.js:302`), 4 ups and the final pass. On Low the chain is 5 targets (`light.js:332`), still 11 post passes. The final pass adds a 6-tap speed blur once `blur > 0.0004` (`light.js:306`), and speed also widens the FOV from 64° to 81° (`camera.js` `#put`, 17° × `smooth(6, 34, v)`). Both grow exactly when the player points downhill and accelerates; Low still gets the blur in this version (upstream disables it on Low). The terrain fragment shader (`terrain.js:100-360`) still runs several procedural noises, crystal layers, `rockAt` with up to six `textureGrad` calls, and spindrift noise on every visible terrain pixel on Low; only constants change under `LITE`.
2. **Forest is by far the heaviest CPU item and it scales with movement.**
   - `Forest.update` walks **all** tile meshes every frame to set visibility/renderOrder (`trees.js:564-569`: about 1,500 `hypot` calls and property writes per frame).
   - `Stage.#shadows` traverses every object in the scene twice per frame to hide and restore it (`light.js:351-374`), over those same ~1,500+ meshes.
   - Every 6 m of camera movement `#gather` iterates `world.near(eye, 345)` and writes up to 16,000 cone-shadow instances plus two GPU buffer uploads (`trees.js:599-617`). That is every 0.3 s at 20 m/s; 3,021 trees at mid-descent.
   - `#sort` refines all near-tree lists whenever the camera moved 3 m or turned 0.06 rad (`trees.js:576`), i.e. nearly every frame while skiing, rewriting and `upload()`-ing the instanced attributes (`trees.js:574-597`).
   - Visible tile draw calls are high and vary with heading: three tile layers promote/suppress whole 256 m/512 m cards as they enter the `from/to` ranges (`trees.js:513-515`).
3. **Shadow maps re-render often, and the far one is re-aimed every 30 m.** Near shadow map (`768²` Low, `2048²` Medium/High) is redrawn every frame; the far one (`1024²`/`2048²`, 660 m × 2.6 km box) is re-aimed and redrawn whenever the focus moves 30 m (`light.js:341-348`). Descending at 20–30 m/s that is every 1–1.5 s, and each redraw submits all visible casters including the cone mesh (up to 16,000 instances) from the main scene. Upstream moves cones into a separate `distant` scene and raises the Low threshold to 60 m.
4. **Snow deform maps are redrawn every frame, and crowd tracks multiply near the village.** `Deform.update` always draws both stamp maps (`deform.js:233-234`) sized `quality.dig` (1024 Low, 2048 Medium/High, `RGBA16F`); loose snow adds the `Slump` ping-pong copy. In the valley the pistes converge on `HOME`, so more of the 60 crowd skiers fall within 240 m and each adds two groove stamps (`people.js:160-162`).
5. **Per-frame CPU round-robin work.** `fixtures.update` re-checks 10% of all static fixtures per frame with a ridge ray-march (`cull.js:71-83`); `lifts.update` recomputes `carrierAt` and `loopPoint` for every carrier on every line (`lifts.js:388-392`) and marks whole `instanceMatrix` buffers dirty; `terrain.update` rewrites all six instanced level attributes and sets `needsUpdate` every frame (`terrain.js:676-695`); `Crowd.update` calls `onRun` up to three times and `world.height` twice per skier (`people.js:146-149`).
6. **Garbage churn.** Per-frame `new T.Vector3`/`clone` in `camera.js:79,89,103,115`, `light.js:189` (`ShadowMap.aim` clones three objects per near-map frame), `light.js:385`; these add GC pauses — the "stutter" part of the report, separate from GPU load.
7. **Adaptation behavior itself causes visible steps.** A downscale is up to 45% fewer pixels in one jump (`pace.js:49`), an upscale adds 15% after 4 s of good frames (`pace.js:55`), and each step calls the full buffer rebuild from finding 1. This produces a stair-step smoothness pattern instead of a stable frame rate.

## What to do (in order)

1. Take upstream `aa2ac29` and `2df1fd8` (merge or cherry-pick `jonsole/alpenlauf` main into the fork) — they target every top finding above. Keep the graphify files untracked in that merge or add them on top.
2. If not taking upstream: change sharpness without reallocating (`viewport` inside the existing target), render everything once during loading, move distant shadow casters to a static scene, and disable the speed blur on Low.
3. Add `webglcontextlost` / `webglcontextrestored` handlers with a reload/re-init path; this is the difference between a pause and a permanently black screen on phones.
4. On mobile, remove the per-frame scene-wide traversals (`#shadows` hide/restore and `forest.update` over all tiles) by keeping a compact caster list and only updating tiles whose distance band changed.

## Files referenced

- `dist/src/main.js` (tiers 25-29; size 104-111; pace 697, 774-778; draw call 765; per-frame updates 737-760)
- `dist/src/light.js` (context 245; passes 288-307; size 320-336; shadows 340-374; draw 373-410; aim 189)
- `dist/src/pace.js` (whole file)
- `dist/src/trees.js` (constructor/reach 406-465; tiles 471-517; update/gather/sort 554-618)
- `dist/src/terrain.js` (shader 100-360; parts 483; update 676-695)
- `dist/src/camera.js` (speed FOV in `#put`, allocations 79, 89)
- `dist/src/deform.js` (204-212, 233-234), `dist/src/people.js` (135-163), `dist/src/cull.js` (71-83), `dist/src/lifts.js` (388-420)
- Upstream history: `git log jonsole/alpenlauf` commits `aa2ac29`, `2df1fd8` on top of `07b645a`
