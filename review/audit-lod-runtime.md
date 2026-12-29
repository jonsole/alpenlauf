# Runtime probe — LOD, polygons and GPU resource use (Alpenlauf)

Date: 2026-12-28. Source: `dist/` of the working copy (`jonsole/alpenlauf` commit `07b645a3`). No source, graph or other review files were changed.
Setup: Playwright 1.63, headless Chromium 153 (`chrome-headless-shell`), SwiftShader software WebGL 2, system GL libs from `/tmp/pwlibs`. Mobile context: viewport 390×844, DPR 2, `isMobile`, `hasTouch`, Pixel 7 user agent. URL `?still&graphics=<tier>`, then Start, then manual `lauftal.tick(1/60)` (25 ticks per spot so LOD and visibility settle). Longest run: `Sonnenweg` (3,252 m, 994 m drop). Script and raw data: `/tmp/pw/lod.mjs`, `/tmp/pw/lod-low.json`, `/tmp/pw/lod-high.json`, `/tmp/pw/tree4.json`. Servers and browser were stopped.

**Limits.** SwiftShader is a software rasteriser, so frame rate is not meaningful and not reported here. `renderer.info.render.triangles` includes shadow-map and full-screen post passes. My scene-side `visTris` counts every object whose `visible` flag is on (including objects outside the main frustum), so it is larger than `renderer.info`; categories are derived from geometry signatures, not names. Triangle counts for tree/terrain instanced meshes use `geometry.instanceCount` after `onBeforeRender`, so they reflect the main-camera pass only. No GL errors, console errors or context losses occurred in either tier.

## Scene inventory at load (both tiers, `?still`)

- Scene children: **2,396**, all `Mesh`/`Points`. **191** are `THREE.InstancedMesh` (1,504 instances total).
- **2,208 unique geometries** for 2,396 meshes; **31 unique materials**.
- **1,607 tree-tile quads** (4 vertices, 6 indices each): 1,012 "one-tree" 256 m tiles, 256 "few" 512 m tiles, 256 "many" 512 m tiles, 83 "beyond" 2048 m tiles. Each tile is its own `Mesh` with its own instanced attributes (`iAt`, `iLook`) and stays in the scene for the whole session. Source: `trees.js` `#tiles` (lines 495–525).
- 254 separate far-terrain ring meshes (`renderOrder` 25.x, 121,722 triangles constant, 254 draws' worth of visible objects) are always flagged visible.
- 169 instanced objects (1,500 instances, 960-vertex geometry) plus other instanced groups; 142 large terrain clipmap meshes plus per-level instanced parts.

## Descent measurements — Low tier (`lite`, canvas 504×1090)

| Spot | Draw calls | Rendered tris | GPU geos | Progs | Visible objs | Scene visTris | Heap MB | Tree tiles visible | Tree tiles tris | Terrain clipmap tris (visible) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2% (987 m) | 154 | 397,900 | 247 | 33 | 451 | 477,525 | 326.2 | 123 | 119k | 71k |
| 25% (782 m) | 208 | 482,194 | 383 | 34 | 469 | 550,395 | 326.2 | 117 | 91k | 133k |
| 50% (528 m) | 246 | 473,760 | 444 | 34 | 563 | 739,859 | 326.2 | 173 | 142k | 231k |
| 75% (259 m) | 204 | 386,584 | 467 | 34 | 632 | 1,093,033 | 326.2 | 163 | 129k | 544k |
| 90% (57 m) | 253 | 624,444 | 481 | 34 | 643 | 1,101,671 | 326.2 | 171 | 136k | 548k |
| 98% (4 m) | 196 | 572,578 | 487 | 34 | 638 | 1,066,249 | 326.2 | 175 | 136k | 553k |
| village (0,0) | 239 | 663,850 | 579 | 34 | 675 | 1,124,459 | 326.2 | 216 | 169k | 548k |

- `points` constant at 5,331; `textures` constant at 32.
- Constant costs in every view: far terrain ring **121,722 tris / 254 meshes**, tree-instance models 128k–159k tris, other meshes (props/lifts/solids) 23k → 113k tris as more objects come into view.

## Descent measurements — High tier (full, canvas 780×1688)

| Spot | Draw calls | Rendered tris | GPU geos | Progs | Visible objs | Scene visTris | Heap MB | Tree tiles visible | Tree tiles tris | Terrain clipmap tris | Tree models tris |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2% | 154 | 808,924 | 251 | 32 | 471 | 913,029 | 307.1 | 138 | 149k | 71k | 534k |
| 25% | 232 | 1,088,896 | 406 | 34 | 499 | 1,046,631 | 307.1 | 140 | 139k | 133k | 600k |
| 50% | 278 | 1,027,324 | 479 | 34 | 653 | 1,239,717 | 307.1 | 257 | 244k | 231k | 534k |
| 75% | 236 | 984,540 | 508 | 34 | 733 | 1,645,301 | 307.1 | 254 | 243k | 544k | 578k |
| 90% | 275 | 1,237,204 | 527 | 34 | 734 | 1,594,067 | 307.1 | 258 | 243k | 548k | 523k |
| 98% | 206 | 930,008 | 534 | 34 | 746 | 1,480,943 | 307.1 | 274 | 254k | 553k | 385k |
| village | 261 | 1,123,766 | 640 | 34 | 791 | 1,635,227 | 307.1 | 328 | 303k | 548k | 500k |

- Points constant at 5,331; textures constant at 33.
- High is not a small step above Low: at the summit it already renders 2.0× the Low triangles (808,924 vs 397,900). The extra is almost all near/full tree models (534k vs 131k).

## Measured LOD and polygon facts

1. **Terrain polygon count is the valley's largest triangle contributor.** Visible clipmap terrain grows from 7 parts / 71k tris at the top to 66–67 parts / **548k–553k tris** at 75–98% and in the village on Low. On High the same 548k. Single terrain level meshes have 37k–94k vertices (12k–31k triangles each) and are drawn as instanced level parts. Draw calls and terrain triangles do not fall again near the bottom; they stay at the maximum.
2. **Tree tiles are cheap per draw but very numerous objects.** 1,607 quad meshes (2 triangles each base) make **119k–303k triangles** through instancing, with 117–328 tiles flagged visible at once. The count grows toward the village (123 at the top → 216 on Low and 328 on High in the village). Each tile is its own scene object, so per-frame tile bookkeeping in `trees.js` scales with all 1,607 tiles, not with what is visible.
3. **High tier adds ~400–500k near-tree triangles everywhere.** Tree models are 131k–159k tris on Low and 523k–600k on High in the same spots. That is the main reason High starts at 809k rendered triangles before the descent even begins.
4. **Far terrain ring is a constant 121,722-triangle, 254-mesh cost in every view.** These 254 meshes are flagged visible in all 13 measured spots on both tiers, regardless of camera direction, and are small parts (121–1,225 verts each). They are never hidden or merged.
5. **Draw calls do not track visible content well.** Scene visible objects rise from 451/471 to 675/791 (a 1.5–1.7× range) while draw calls go 154 → 253/275 and drop to 125/129 after `dropIn` (many tiles hidden at the top). The 2,396 scene children are walked every frame by the renderer and by game code even when hidden.

## Resource growth and leaks (GL calls counted from page init to end)

Hook counted every `create*/delete*` and summed `bufferData` and `texImage2D` sizes (no GL errors). Results are the same pattern on both tiers:

| Metric | After load | Top (2%) | Mid (50%) | Village | After return to top (`repeat 0.02`) | After `dropIn` + 20 ticks |
| --- | --- | --- | --- | --- | --- | --- |
| Live GL buffers (Low / High) | 502 / 502 | 829 / 825 | 1,458 / 1,522 | 1,874 / 1,976 | — | 1,886 / 1,988 |
| `renderer.info.memory.geometries` (Low / High) | 247 / 251 | — | — | 487 / 534 (descent 98% before village) → 579 / 640 | 579 / 640 | 582 / 643 |
| GL deletes (all types) | 0 | 0 | 0 | 0 | 0 | 0 |
| Sum of `bufferData` bytes Low | — | 45.0 MB | 64.7 MB | 75.1 MB | — | 75.2 MB (81.6 MB on High) |
| Sum of `texImage2D` pixels Low | — | — | — | — | — | 11.2 MPix Low / 25.5 MPix High |

- **No GPU resource is ever deleted during a session.** `deleteBuffer`, `deleteTexture`, `deleteFramebuffer`, `deleteRenderbuffer`, `deleteProgram` were called **0 times** in the whole run on both tiers.
- **GPU geometry count only rises and never drops.** Low: 247 after load → 481/487 in descent → 579 after visiting the village → 582 after `dropIn`. High: 251 → 534 → 640 → 643. Returning to the summit does not lower it; buffers stay uploaded for the whole session (lazy upload, then retained; no eviction of far tiles/chunks).
- **One descent uploads ~330 new geometries and ~30 MB of buffer data** (Low buffers 829 → 1,874; 45.0 → 75.1 MB). High uploads ~450+ geometries and 81.6 MB of buffer data in one session.
- **Two extra shader programs compile during play** (Low programs 33 → 34, High 32 → 34), matching the hitch reported mid-run. Textures stay at 32/33; framebuffers at 23/25; renderbuffers at 9/11, all created at boot and never released.
- **JS heap is flat** (326 MB Low, 307 MB High at every spot), so this is GPU-resource retention, not a JS heap leak.
- **A fresh `dropIn` does not free anything**: live buffers 1,886 (Low) / 1,988 (High) and 582/643 geometries after starting a new run.

## Top measured facts (summary)

1. Terrain clipmap jumps from 71k visible triangles at the summit to **548k–553k** in the valley (67 parts) and stays there — it is the largest triangle contributor at the bottom on Low, and the same on High.
2. The scene holds **2,396 meshes with 2,208 unique geometries and 31 materials**; **1,607** of them are tiny 4-vertex tree-tile quads, and up to 328 of those are active in the village.
3. High tier renders **808,924 triangles already at the summit** (2.0× Low's 397,900), mostly near-tree models (534k vs 131k); peak descent is 1,237,204 triangles at 90% of the run.
4. **Zero GPU deletes** in an entire session on both tiers. GPU geometries grow 247 → 582 (Low) and 251 → 643 (High) and never fall back, even after returning to the top or starting a new run. About 75–82 MB of buffer data and 329–465 extra geometry uploads happen in one descent; 2 shader programs compile mid-play.
5. The **254-mesh far terrain ring (121,722 tris) is permanently flagged visible** in all 13 sampled views on both tiers, adding a fixed triangle and draw cost that never adapts to the camera.
