# Alpenlauf graphics and mobile performance audit

Date: 2026-12-28. Source: `jonsole/alpenlauf`, commit `07b645a3` (the base of this fork when the audit ran).
Method: 4 parallel audit agents (render cost, valley descent, mobile settings, runtime test in headless Chromium with software WebGL at 390×844, DPR 2). No game source files were changed by this audit.
Full detail: [review/audit-render.md](review/audit-render.md), [review/audit-valley.md](review/audit-valley.md), [review/audit-mobile.md](review/audit-mobile.md), [review/audit-runtime.md](review/audit-runtime.md).

## Verdict

The reported symptoms have three separate causes:

1. **Stutter:** the auto-sharpness system (`Pace`) reacts to slow frames by throwing away and rebuilding every render target while the game runs. This repeats, leaks one target each time, and also runs on every mobile resize event.
2. **Black screens:** the game has no `webglcontextlost` / `webglcontextrestored` handler, while it allocates a large amount of GPU memory (about 91 MB of render targets on Low, 182 MB on Medium, 210 MB+ on High before MSAA). When the phone drops the WebGL context, the canvas stays black and the game keeps running. Forced context loss in the runtime test left the game frozen with no message or recovery.
3. **Falling frame rate in the valley:** the descent adds more work, not less. Measured in software WebGL: triangles rise 57% on Low (398k → 624k) and 53% on High (809k → 1.24M) at 90% of the longest run; draw calls rise 154 → 204–278; GPU geometries rise 247 → 487 on Low during one run; one extra shader program compiles mid-run. The audit traced this to heavy forests (308,740 trees, ~1,500–1,700 tile meshes), shadow maps redrawn every frame, 11–15 full-screen post passes, expensive terrain/sky shaders, particle overdraw, and no warm-up before play.

**Important:** upstream `jonsole/alpenlauf` already has 4 newer commits after this fork's base that directly target the stutter and valley slowdown. They are not in this fork yet.

## What upstream already fixes (not in this fork)

| Commit | Message | Main changes |
| --- | --- | --- |
| `aa2ac29` | Keep the game smooth all the way down | Change sharpness without rebuilding picture buffers; settle for a steady 30 fps where 60 is out of reach; draw everything once while loading (warm-up); distant tree shadows use fixed data; simpler far rocks; fewer detailed trees; lighter ground grid; no speed blur on Low |
| `2df1fd8` | Draw the distance into panoramas on Low | New `dist/src/backdrop.js`; far scenery drawn as panoramas |
| `4346a2a` | Halve the game's own work per frame, and no more dotted trees | One scene walk per frame instead of per pass; tree chunks checked only after movement; lifts only nearby; tree LOD fixes |
| `98b213f` | Draw distant ground from chunks simplified beforehand (Low) | New `dist/src/chunks.js`; distant ground simplified ahead of time |

Checking the latest upstream source (`98b213f`): it still has **no** `webglcontextlost` handler. That gap is not fixed upstream.

## Findings

### P0 — black screens and worst stutters

| ID | Finding | Evidence |
| --- | --- | --- |
| P0-1 | No WebGL context-loss handling. Forced loss froze the canvas; no pause, message or recovery. | No `webglcontext` listener in `dist/src` or `dist/index.html`; `light.js:245` creates the context with `alpha: false`; runtime test `review/audit-runtime.md` §3 |
| P0-2 | Auto-sharpness rebuilds all render targets mid-run and leaks `shaft`. | `main.js:774-778`, `light.js:320-336`, `pace.js:21-43`; `shaft` never disposed; frames over 250 ms are ignored; re-raises resolution after 20 s |
| P0-3 | GPU memory is too high for phones: RGBA16F MSAA main target, 2×2048² HalfFloat dig maps on Medium/High, 2×2048² shadow maps, fixed 2048² terrain textures. Rough totals: Low ~100–120 MB, Medium ~230–300 MB, High ~350–500 MB. | `deform.js:15`, `light.js:176-177, 257-258, 333-337`, `main.js:8-13`, `terrain.js:444-504`; details in `review/audit-render.md` P0-1 |
| P0-4 | Shadow pass re-renders every frame and walks the whole scene twice to hide and restore meshes. Tree shadow instances use all gathered trees; far pass draws up to 16,000 cones. | `light.js:340-381`, `trees.js:446-460` |

### P1 — frame-rate cost in the valley

| ID | Finding | Evidence |
| --- | --- | --- |
| P1-1 | 11–15 full-screen post passes (bloom, 26-tap sun rays, 6-tap speed blur). Low still runs the full chain and gets speed blur as speed rises. | `light.js:287-318, 375-397` |
| P1-2 | Heavy terrain and sky fragment shaders at full internal resolution; 41 clipmap terrain meshes; far ring up to 256 meshes. | `terrain.js:100-363, 479-492, 615-636`, `light.js:201-226` |
| P1-3 | Transparent overdraw from powder point sprites (up to 420 px), snowfall (up to 20k points), spindrift and smoke, worst in powder and snow. | `effects.js:45-96, 194-266, 278-310` |
| P1-4 | No shader/asset warm-up, so first-use shader compiles and buffer uploads stall during the descent. Measured: programs 33 → 34–35 and geometries 247 → 487 (Low) in one run. | `review/audit-runtime.md` §2, `review/audit-valley.md` cause 3 |
| P1-5 | Forest CPU work scales with movement: every tile checked each frame, tree lists sorted when moved 3 m or turned 0.06 rad, gather re-scans 345 m every 6 m (up to 3,021 trees mid-run). | `trees.js:554-621`, runtime numbers in `review/audit-valley.md` |
| P1-6 | Mobile presets only scale resolution and counts; Low still runs two shadow maps, full bloom and HDR pipeline; Medium/High use 2×/4× MSAA on a HalfFloat target; tier change reloads the page. | `main.js:8-13, 552-559`, `light.js:333-335` |

### P2 — smaller causes

- Unthrottled `resize` handler rebuilds render targets; mobile URL-bar show/hide fires it. `main.js:110`
- Per-frame allocations in `ShadowMap.aim`, `Stage.draw`, `camera.js`, `Weather.light`, `Stage.#shadows` (GC pauses).
- Audio does about 10–11 `setTargetAtTime` calls per frame. `audio.js:53-68`
- Per-frame CPU loops in lifts, crowd, fixtures, bells, terrain attributes, deform/slump passes.
- `powerPreference: 'high-performance'` and `highp` post shaders can add heat and throttling on phones.

## Runtime measurements

Headless Chromium 153 + SwiftShader (software WebGL 2), 390×844, DPR 2. Absolute FPS is not meaningful in software rendering; counts and brightness are.

| Measure | Top of run | 90% down | Change |
| --- | --- | --- | --- |
| Low triangles | 397,900 | 624,444 | +57% |
| High triangles | 808,924 | 1,237,204 | +53% |
| Low draw calls | 154 | 253 | +64% |
| High draw calls | 154 | 275 | +79% |
| Low GPU geometries | 247 | 481–487 | +95% |
| Manual tick, Low | — | median 4.4 ms, p95 11.6 ms, max 43.2 ms | — |
| Manual tick, High | — | median 8.3 ms, p95 14.2 ms | — |

Screenshots at 6 points on the longest run stayed bright (mean 184–208 of 255, 0% dark pixels). So the descent alone did not produce black frames in software WebGL; the black screen on a phone matches the missing context-loss recovery plus memory pressure. Real phone GPU frame rate, GPU memory, thermals and true context-loss rate were **not** measured.

## Recommended actions (in order)

1. **Merge or cherry-pick the 4 newer upstream commits** (`aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f`) into the fork. They fix the render-target rebuild, warm-up, shadow gathering, Low-tier speed blur, forest work per frame and far scenery.
2. **Add WebGL context-loss handling** (not fixed upstream): `preventDefault()` on `webglcontextlost`, pause and stop drawing, show a short message, rebuild or reload on `webglcontextrestored`, and lower the tier after a restore.
3. **Cut GPU memory on touch devices:** no MSAA on HalfFloat targets on phones, smaller dig maps on Medium, no unused shadow colour buffers, tier-aware terrain texture size.
4. **Make Low really low:** drop far shadows and bloom or use a single tonemap pass, cap powder/flake counts and sprite size, use `mediump` in post shaders, and do not request `high-performance` on battery/phone if it causes throttling.
5. **Adapt features, not only pixels:** when resolution scaling fails twice, step down a feature; debounce `resize`; reuse targets instead of recreating them.
6. **Trim per-frame CPU:** throttle audio automation, remove per-frame allocations, cull lifts/crowd/forests by distance, batch bells.
7. **Re-profile on a real phone** with the in-game meter plus `renderer.info` at top, mid and valley, and log `webglcontextlost`.

## Not verified

- Real-device frame rate, GPU memory, heat and throttling.
- Whether the black screen on a phone is permanent or recovers after context restore.
- Playwright browser test suite was not run; only the non-browser `npm test` suite passed earlier.
- Exact effect of the 4 upstream commits on this fork (they were inspected, not merged or tested here).
