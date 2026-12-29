# Alpenlauf LOD, polygon and resource audit

Date: 2026-12-28. Source: fork base `07b645a`, with comparison to upstream `jonsole/alpenlauf` up to `98b213f`.
Method: 4 parallel agents (LOD, polygon/draw calls, resource lifecycle, runtime probe). Runtime probe used headless Chromium with SwiftShader (software WebGL), mobile emulation 390×844, DPR 2, Low and High tiers, manual ticks over 13 views of the longest run. No game source files were changed.
Full detail: [review/audit-lod.md](review/audit-lod.md), [review/audit-polygons.md](review/audit-polygons.md), [review/audit-resources.md](review/audit-resources.md), [review/audit-lod-runtime.md](review/audit-lod-runtime.md).

## Top findings

### 1. Rocks are the largest polygon waste

- `props.js:501-546` draws all 1,500 rocks at `IcosahedronGeometry(1, 3)` = 1,280 triangles each, out to 1,300 m in 350 m cells, and in both shadow maps.
- At the summit 555 rocks are in reach: about 710k triangles in the main pass and up to about 2.1M with shadow passes.
- Upstream `aa2ac29` already adds a 20-triangle far shape beyond 60 m and 250 m cells. This fork does not have it.
- Fix: take the upstream rock LOD, or add a low-poly far rock (20–80 tris) and stop far rocks casting shadows.

### 2. Terrain LOD cost grows 8× down the mountain and never falls again

- Measured visible clipmap terrain: 7 parts / 71k triangles at the summit, then 66–67 parts / 548k–553k triangles at 75–98% of the run and in the village on Low. High shows the same 548k.
- The scene has 41 terrain clipmap meshes on every tier (plain=6, levels 11), each part builds its own copy of the grid geometry. Estimated 190–200k tris on Low, 520–560k on Medium, 750–810k on High.
- The far terrain ring is 254 separate meshes (121,722 triangles). All 254 were flagged visible in every one of the 13 tested views on both tiers.
- Fix: share one grid geometry between parts, use the upstream `chunks.js` simplified far ground, merge the far ring, and skip empty or off-screen parts.

### 3. Tree LOD is heavy in meshes, instances and overlaps

- Tree tiles: 1,012 `one` + 256 `few` + 256 `many` + `beyond` tile meshes. Runtime scene: 2,396 meshes and 2,208 unique geometries; **1,607 meshes are 4-vertex tree-tile quads**, only 117–328 flagged visible at once.
- Every band cross-fades with a 20% overlap (e.g. 650–780 m and 1,700–2,040 m on Low). Low never fades cards out at the horizon.
- The `one` layer uploads all 308,740 trees as instances even though it draws a limited range. Grove lists create 137,931 + 42,838 JS objects twice at startup. Cone shadow array has 16,000 slots where at most about 3,000 are used.
- Near trees at 90% of the run on High: about 105k single-card tris, 94k `few` tris, 13.6k `many` tris. Full/simple tree models cost about 179k / 435k / 717k triangles at mid-run density on Low / Medium / High.
- Fix: take upstream `4346a2a` (tree chunks checked only after movement, LOD fixes, nearest-first draw, fade-in panoramas), size the cone array to real use, and do not upload all 308k instances for the `one` layer.

### 4. Shadow passes redraw full detail and far casters

- Near shadow map is redrawn every frame; far map every 30 m (about every 1–1.5 s at speed).
- Tree shadows use `m.all` in shadow passes, and the cone mesh adds up to 16,000 × 12 = about 192k triangles to the far shadow pass.
- Fix: use a shadow-specific list, cull by shadow frustum, move cones to a distant-only scene (upstream `2df1fd8`/`aa2ac29` direction), raise the far-map refresh distance on Low.

### 5. Shader and fill-rate cost that does not depend on polygon count

- 11–15 full-screen post passes, expensive terrain fragment shader (up to 16 texture fetches per vertex, 2–5 shadow taps), sky fbm 4× per pixel, particle overdraw.
- Fix: take the low-tier simplifications from upstream, then cut MSAA/HalfFloat targets on phones.

## Resource leaks and unnecessary GPU usage

| Finding | Evidence / numbers |
| --- | --- |
| Almost no GPU cleanup | Only 3 `dispose()` calls in the whole game. Runtime probe observed **0** calls to `deleteBuffer`, `deleteTexture`, `deleteFramebuffer`, `deleteRenderbuffer`, `deleteProgram` in full sessions. |
| Geometries only grow | GPU geometries: 247 → 582 (Low) and 251 → 643 (High) during one session. They stay high after returning to the top or starting a new run. One descent uploads about 330–465 geometries and 45 → 75–82 MB of `bufferData`. |
| Shader compiles during play | 2 extra programs compile mid-run (33 → 34–35). No warm-up pass. |
| Textures, framebuffers never freed | 32/33 textures, 23/25 framebuffers, 9/11 renderbuffers stay allocated for the whole session. |
| Render-target leak on every resize/auto-sharpness change | `Stage.size()` (`light.js:320-338`) never disposes `shaft` (about 0.28–2.1 MB per change) and rebuilds all targets; matches the earlier performance audit. |
| Unused shadow colour buffers | Shadow targets allocate an RGBA8 colour surface on top of the depth texture: about 6.6–33.6 MB wasted. `light.js:176-177` |
| Oversized fixed textures | Terrain textures fixed at 2048² regardless of tier (~60 MB total); 2048² sign canvas texture with anisotropy 8 (~21 MB); tree photo targets ~14 MB with one layer duplicated. |
| Per-frame buffer uploads when nothing changed | `Powder.update` re-uploads both full attribute arrays every frame even when idle (62–140 KB/frame); all 41 terrain parts set `needsUpdate` every frame; lifts and crowd upload full instance buffers every frame. |
| Per-frame allocations | `ShadowMap.aim` clones 2 matrices + vector; `camera.js` new vectors; `Weather.light` maps new arrays; skeleton/wardrobe allocate in the frame path. Adds GC pauses. |
| Audio churn | About 10–11 `setTargetAtTime` calls per frame on 5 layers. |
| Duplicate / unshared items | Far terrain creates up to 256 meshes lazily (explains the geometry growth); solids are non-indexed (box = 36 verts) and use boxes for windows, boards and spindles; bells are 24 separate meshes (48 draws with shadows) instead of one instanced mesh; ropes have no LOD; crowd skiers have ~650 tris each and no LOD. |

## What upstream already fixes

Upstream commits `aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f` (not in this fork) address: rock LOD (20-tri far shape), Low far-scenery panoramas (`backdrop.js`), simplified distant ground (`chunks.js`), tree fade bands and shadow gather, lift culling, lighter Low grid, one scene walk per frame, tree chunks checked only after movement, nearest-first trees. Those map directly to findings 1–4.

Still missing in latest upstream (as of `98b213f`): WebGL context-loss handling, shared clipmap geometry across parts, far-ring mesh merge, bell and crowd LOD, and general geometry disposal beyond the specific render-target fixes. Check these again after merging upstream.

## Recommended order

1. Merge the 4 upstream commits first. That removes rock waste, most tree/shadow cost and the Low-tier far scenery cost without new work.
2. Fix resource leaks: dispose `shaft` and other targets on rebuild; remove unused shadow colour buffers; share terrain grid geometry; stop full-array uploads when values did not change (`Powder`, terrain, lifts, crowd); reduce fixed terrain/sign/tree-atlas texture sizes and anisotropy by tier.
3. Reduce fixed scene size: merge or instance bells, lower solids vertex waste (indexed boxes), cap/merge far-ring meshes, drop the unused 16,000 cone slots, avoid per-frame allocations in camera, weather, shadow aim and skeleton.
4. Then re-profile on a real phone and re-run the runtime probe to confirm geometry count stops growing and triangles in the valley drop.

## Limits

- Runtime numbers come from software WebGL (SwiftShader), not a real phone GPU. Absolute FPS, heat and GPU memory were not measured.
- `visTris` from the scene graph over-counts because `visible` ignores the camera frustum; `renderer.info` triangles include shadow and post passes.
- Triangle totals for rock/tree/terrain parts derived from constants and world data are estimates, labelled as such in the detailed reports.
- The upstream commits were inspected, not merged or tested here.
