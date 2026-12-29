# Implementation plan — LOD, polygons, culling and per-frame CPU

Scope: Alpenlauf fork at `/workspace/chats/062b83be25e430e60ebb1886`, base `07b645a`, compared with upstream `jonsole/alpenlauf` up to `98b213f`.
Inputs: `review/audit-lod.md`, `review/audit-polygons.md`, `review/audit-resources.md`, `review/audit-valley.md`, `review/audit-render.md`, `review/audit-lod-runtime.md`, and source inspection of `dist/src`.
This is a plan only. No game source is changed by it. All triangle/draw figures are estimates from code constants and world data unless marked "measured" (those come from the software-WebGL probe and are relative, not phone FPS).

Priority key: P0 = do first, P1 = next, P2 = polish. Effort: S (<2 h), M (2–6 h), L (>6 h).

## Already covered by the upstream merge

Four upstream commits are not in this fork yet. Several tasks below are already done there; do not redo them, only verify and tune.

| Upstream commit | What it covers | Plan IDs it satisfies or changes |
| --- | --- | --- |
| `aa2ac29` Keep the game smooth all the way down | Sharpness without rebuilding buffers, 30 fps cap, warm-up draw during load, distant tree shadows from fixed data, simpler far rocks (detail 1 = 20 tris, 250 m cells, switch at 60 m), lighter Low tier, no speed blur on Low | LG-01, LG-03, LG-05, LG-06, CU-01, CU-02, CU-08, and the render audit's P0-2/P1-4 |
| `2df1fd8` Draw the distance into panoramas on Low | `backdrop.js`: two HalfFloat panoramas for everything beyond 1,000 m on Low; tree/fixture far layers removed from live scene on Low; shadow-map reach on Low | LG-03, LG-05, LG-13 |
| `4346a2a` Halve the game's own work per frame | One scene walk per frame instead of per pass, tree chunks checked only after movement, lifts only nearby, tree LOD fixes, nearest-first draw, fade-in panoramas | LG-04, LG-05, LG-10, CU-01, CU-03, CU-05 |
| `98b213f` Draw distant ground from chunks simplified beforehand (Low) | `chunks.js`: pre-simplified far ground meshes on Low, with `tests/chunks.mjs` | LG-02, LG-03, LG-04 |

Not covered upstream (verified against `/tmp/up` as of `98b213f`): shared clipmap geometry buffers, far-ring 254-mesh merge, bell instancing, indexed solids/façade simplification, crowd/rope LOD, per-frame allocation cleanup, audio throttling, Powder full-buffer upload every frame.

---

## Phase 0 — Merge upstream and lock a baseline

### U-01 Merge the four upstream commits and re-verify
- **Goal:** start all work from the fixed code so no effort is spent on already-solved items.
- **Files:** merge `aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f` from `jonsole/alpenlauf` into the fork. Expect new `dist/src/backdrop.js`, `dist/src/chunks.js`, `tests/chunks.mjs`; conflicts possible in `main.js`, `light.js`, `trees.js`, `props.js`, `tests/browser.mjs`, `package.json`.
- **Approach:** fetch upstream, merge `main` (or cherry-pick in order), keep the audit/graph files at root and in `review/` (they do not conflict). Do not squash, so future upstream merges stay clean. Run `npm test` and the new `tests/chunks.mjs`.
- **Expected gain:** rock triangles drop by up to ~16× beyond 60 m; far trees and far ground leave the live scene on Low; several per-frame scene walks removed; auto-sharpness no longer rebuilds targets.
- **Risk:** merge conflicts in render/tree code; behavior changes in browser tests. Check `tests/browser.mjs` diff.
- **Depends on:** nothing.
- **Acceptance:** merge is clean; `npm test` passes (all 6 scripts including `chunks.mjs`); game loads at low/medium/high; `git diff` review shows only expected upstream files.

### U-02 Add a repeatable probe and record post-merge baseline
- **Goal:** every later task is judged on the same numbers.
- **Files:** new dev-only script `tools/perf-probe.mjs` (or reuse `/tmp/pw/lod.mjs`; keep it out of the shipped `dist`). Read `renderer.info.render.{calls,triangles,points}`, `renderer.info.memory.{geometries,textures,programs}`, `bufferData` bytes and program count during a forced descent (2%, 25%, 50%, 75%, 90%, 98% of Sonnenweg) at Low and High, mobile 390×844 DPR 2.
- **Approach:** expose a tiny debug hook or use `window` globals the way the earlier probe did. Record: triangles, draw calls, geometries, programs, visible mesh count, terrain parts visible, top triangle contributors.
- **Expected gain:** none directly; enables proof of every change.
- **Risk:** probe code leaking into production; keep it in `tools/` and do not import it from `dist`.
- **Depends on:** U-01.
- **Acceptance:** baseline JSON checked in under `review/` or `tools/perf-baseline.json`; repeatable run documented in `GRAPHICS_AUDIT.md`.

---

## Phase 1 — LOD and polygon fixes

### LG-01 Rocks: verify upstream LOD and finish tuning (P0, S)
- **Goal:** remove the largest polygon waste in the fork (~710k tris at summit, up to ~2.1M with shadows).
- **Files/functions:** `dist/src/props.js` `#rocks` (~502–545), rock materials/cells; `main.js` tier if needed.
- **Approach:** after U-01 confirm near detail-3 shape only under ~60 m, far detail-1 shape beyond, 250 m cells. Add: no far-shadow casting for rocks beyond ~40–60 m (register in near shadow only, or gate by `CastSet` from CU-01); optionally reduce near shape to detail 2 (320 tris) since rocks are 0.8–3.4 m.
- **Expected gain:** on Low/Med/High at summit rock triangles in the main pass drop from ~710k to about 20–50k; shadow passes stop paying rock triangles.
- **Risk:** visible shape change on a few near rocks; shadow gaps behind rocks. Low.
- **Depends on:** U-01; CU-01 for shadow gating.
- **Acceptance:** probe shows rock-attributed triangles ≤ ~60k at all descent points; screenshots at 5% and 50% look unchanged; shadow under nearby rocks still visible.

### LG-02 Share terrain clipmap geometry (P1, M)
- **Goal:** stop storing and uploading 41 copies of the grid.
- **Files/functions:** `dist/src/terrain.js` `gridGeometry` (~367–405), constructor (~440–492), `update` (~676–695).
- **Approach:** build one quarter-grid `BufferGeometry` per grid size (`n`) with the centre hole cut as a triangle index range, and one ring geometry; reuse the same buffers for the 4 lower quarter parts and 4 upper quarter parts (only the per-part `InstancedBufferAttribute` level data and cell size differ). For a single-material group these can be 4 `InstancedMesh` draws sharing one geometry. Avoid rebuilding index arrays per part; skip empty indices as upstream does for Low.
- **Expected gain:** High tier removes about 8 copies × ~37k vertices × 12 B ≈ 3.5 MB of positions plus index data (~18 MB total before); fewer buffer uploads and startup work. No triangle-count drop by itself.
- **Risk:** instanced attribute changes touch the vertex shader (`aLevel`); quarter orientation must stay identical. Medium.
- **Depends on:** U-01.
- **Acceptance:** `renderer.info.memory.geometries` after load drops by ≥ 35; terrain renders identically at all four quarters and both levels; probe triangles unchanged.

### LG-03 Terrain LOD budget per tier and valley growth (P0, M)
- **Goal:** stop terrain from growing to ~550k visible triangles in the valley, and cut High from ~642k.
- **Files/functions:** `dist/src/main.js` `TIERS` (~26–29: `grid`, `cell`, `levels`, `plain` handling); `dist/src/terrain.js` constructor (~479–492) and `update` (~676–695); upstream `chunks.js`.
- **Approach:**
  1. Verify upstream Low (grid 64 / cell 0.24, fewer levels, chunks beyond ~135 m) after merge.
  2. Medium: lower `grid` 160 → 128 and/or drop 1–2 outer levels; High: keep 192 only if probe shows acceptable phone cost, else 160. Target: visible terrain triangles at 75–98% ≤ ~180k Low, ≤ ~300k Medium, ≤ ~400k High.
  3. Investigate why measured visible clipmap parts jump from 7 to 66–67 in the valley (`terrain.update` box culling: quarter boxes are centred on the camera cell elevation ± reach × 1.3 + 6; when looking up a wall the box misses upper geometry or, when low, keeps every part). Replace per-quarter vertical box with a per-part bounding box or a single generous horizontal test, and skip parts whose level is fully replaced by chunks/panorama.
- **Expected gain:** measured Low valley 548–553k triangles → target ≤ 180k; High 642k → ≤ 400k. Up to ~350k triangles removed per frame at the worst point.
- **Risk:** visible holes or popping on ridges; test from top, mid, valley and village views. Medium.
- **Depends on:** U-01, U-02, LG-02 (optional).
- **Acceptance:** probe: terrain triangles per view recorded; no holes in 6 descent screenshots + village view; `tests/run.mjs` and `tests/chunks.mjs` pass.

### LG-04 Far terrain ring: merge meshes (P1, M)
- **Goal:** cut up to 254 draw candidates and CPU scene work on the horizon.
- **Files/functions:** `dist/src/terrain.js` far ring (~588–645, `sweep`, tile mesh creation); possibly `chunks.js` after merge.
- **Approach:** after U-01 decide per tier: Low uses chunks/panorama; Medium/High merge far cells into 16–32 larger buffers (e.g. one buffer per 4×4 tile) or an `InstancedMesh` with 4–5 step levels selected by a per-instance attribute; set `matrixAutoUpdate = false` on all static meshes; give each merged chunk a bounding sphere so the camera frustum can reject it.
- **Expected gain:** far ring draw calls 254 → ≤ 32 visible (or 0 when frustum-culled); ~120k far triangles remain but become cullable. CPU traversal drops by hundreds of objects.
- **Risk:** seams between merged groups, skirt handling, step transitions. Medium.
- **Depends on:** U-01, LG-03.
- **Acceptance:** probe far-ring visible count and draws; horizon screenshot at valley view has no seams.

### LG-05 Tree bands: outer cutoff and narrower fades on medium/high (P1, M)
- **Goal:** stop live tree cards out to the horizon on Medium/High, and shrink the 20% double-drawn overlap bands.
- **Files/functions:** `dist/src/trees.js` layer setup (~509–515), `#tiles` (~470–520), `update` (~554–570); `dist/src/main.js` `trees` tier values (~26–29).
- **Approach:** Low already gets upstream panorama beyond 1,000 m and 3 m fade / 5% spread. For Medium/High: cap the live `many` layer at ~2.5–3 km and let horizon cards (`beyond`) or a compact panorama cover further; reduce overlap by changing `singles * 0.2` / `groves * 0.2` to 0.05–0.08 (or move the fade into the shader over a short world-space distance); check per-tile instance overshoot (cards outside the band still go through the vertex shader).
- **Expected gain:** High at 90% currently ~108k one + ~88k few + ~13.6k many card instances; target ~25–35% fewer live card instances (≈100k+ card tris and much vertex work), plus no far tiles drawn beyond the cap.
- **Risk:** visible pop at the boundary; low-tier panorama already fades in (upstream). Low/Medium.
- **Depends on:** U-01, U-02.
- **Acceptance:** probe instance counts per layer at 2–98%; descent recording has no obvious pop (or fade-in hides it); screenshots at 25%, 50%, 75% checked.

### LG-06 Tree rooms, cone capacity and partial uploads (P1, S–M)
- **Goal:** stop allocating and uploading tree data that is never used.
- **Files/functions:** `dist/src/trees.js` constructor (~434–455: `room` 700/2200 per kind, cone array capacity 16,000), `#sort` (~574–597), `#gather` (~599–621); `upload()` (~17–20); `main.js` tiers.
- **Approach:** size model rooms by tier using observed maxima (High full ~110–120, simple ~765; Low much less) → e.g. Low 100/500, Medium 150/900, High 200/1200 per kind, keeping the +7 m/±14 m margins; cone array capacity per tier (Low 2,500, Medium 4,000, High 6,000) and, if still above use, trim by shadow frustum (CU-02); use `DynamicDrawUsage` and `addUpdateRange` for `#sort` writes instead of uploading whole buffers; keep cone geometry open at the base (remove cap) if it is not visible in the depth pass.
- **Expected gain:** room buffers drop from 17,500 to ~5,000 slots; cone shadow triangles drop from 192k max to ≤ 72k, typically ~24k; uploads per sort shrink to used ranges.
- **Risk:** room cap overflow would drop visible near trees → add clamp and a dev warning/fallback to grow rooms; visual shadow change. Low–Medium.
- **Depends on:** U-01, U-02.
- **Acceptance:** probe: no trees missing near player; cone instance count ≤ capacity; JS upload bytes per descent measured lower.

### LG-07 Tree tiles: build only the active annulus and free grove lists (P2, S–M)
- **Goal:** cut ~15 MB of tile instance buffers, startup pause and ~180k retained JS objects.
- **Files/functions:** `dist/src/trees.js` `#tiles` (~470–520), `#groves` (~522–542), constructor (~406–465).
- **Approach:** for the `one` layer only emit instances for trees that can be drawn in its band (or build tile buffers lazily per 256 m tile as it enters range); after `#tiles()` finishes filling static buffers, release the temporary grove arrays (they are only used for uploads); reuse a single array for `#groves` output instead of holding both 137,931 and 42,838 objects; prune tiles whose band is never visible on Low (handled by panorama in upstream).
- **Expected gain:** ≤ 15 MB buffer memory down to the active set; JS heap drop (~180k objects) and shorter "Planting the forest" pause.
- **Risk:** missing cards if a band is miscomputed at tile edges; test with the existing forest checks. Low.
- **Depends on:** U-01, U-05 (band values).
- **Acceptance:** heap after lobby load lower than baseline; all near/mid/far tree views still filled; startup time measured.

### LG-08 Bells: one InstancedMesh (P1, S)
- **Goal:** replace 24 meshes (24 main + 24 shadow draws + 24 matrix/visibility updates per frame) with one instanced mesh.
- **Files/functions:** `dist/src/props.js` `#bells` (~547–573), `update` (~562–571), `#rocks` pattern as model; `Stage.cast` usage.
- **Approach:** build the bell geometry once (already one shared geometry), create `T.InstancedMesh(g, m, world.bells.length)` with `frustumCulled = true` and a bounding sphere; register once with `stage.cast(mesh, depth, null)`; in `update`: only for `!got && d < 700`, write matrix (position + rotation + bob) with a scratch `Matrix4`; for collected bells write zero-scale matrix (or track a count and rebuild only on pickup); mark `instanceMatrix.needsUpdate` only when at least one visible bell changed (animate every frame, so keep one dynamic buffer, but no per-bell Mesh objects).
- **Expected gain:** 48 draws → 2; 24 matrix computes → 1 upload; ~5.8k triangles unchanged.
- **Risk:** pickup detection uses `world.bells` data, not meshes — verify `main.js`; shadow and material behavior must match. Low.
- **Depends on:** U-01.
- **Acceptance:** probe draws at village lower by ~40; bell pickup test (`tests/run.mjs` or manual) still works; bells visible and bobbing at < 700 m.

### LG-09 Solids: indexed geometry and lighter façades (P2, M–L)
- **Goal:** cut vertex storage, vertex-shader work and startup CPU for buildings, lift stations and tower parts.
- **Files/functions:** `dist/src/solids.js` `add` (~20–33, calls `toNonIndexed()`), `box/bar/cyl/ball` (~45–73), `sort()` (~104–112), `geometry()` (~113–122), `SolidCells` (~124–145), `solidMaterial` (~193–208); façade builders in `props.js` (windows/boards/spindles), `lifts.js` (~323–344).
- **Approach:**
  1. Keep indices where possible: accumulate indexed buffers instead of converting every geometry with `toNonIndexed()`; if mixing indexed/non-indexed pieces is hard, add a small indexed-box builder and have `Solids.box()` use it. Saves ~30–50% of vertex data on box-heavy cells (box 36 verts → 24 indexed? use 8 verts + 36 indices, shared with adjacent boxes only if merged by material).
  2. Replace hidden window faces (pane back face against wall), shutters, boards and spindles with single quads or 2-tri strips where the back side is never seen; gate fine details behind `enough()` smaller size thresholds so distant tower ladders/catwalk rails and board gaps disappear.
  3. Share `solidMaterial` presets through a small cache (paint/shine/glass/snow/depth) instead of constructing ~50 variants.
- **Expected gain:** buildings ~0.2–0.4M and lift fixed parts ~0.4–0.6M total triangles, most already draw-range culled; indexed path cuts vertex bandwidth ~30–50%; smaller uploads at startup and first village view; fewer programs compiled.
- **Risk:** visual regressions in façades and merged sorting; `drawRange` assumes parts sorted big→small — keep `sort()` semantics or ranges break. Medium–High for step 2, do step 1 first.
- **Depends on:** U-01, U-02.
- **Acceptance:** solid vertex counts before/after recorded; village and lift-station screenshots compared; tests pass; no missing faces on close view.

### LG-10 Lifts: ropes and fixed-part LOD (P2, S–M)
- **Goal:** stop drawing full rope bars and fine tower parts at distance; keep upstream line culling.
- **Files/functions:** `dist/src/lifts.js` fixed/ropes build (~323–344), carriers (~345–361), `update` (~388–421), `NEAR = 170` (~9).
- **Approach:** after U-01 line-level rejection is in place; add distance draw ranges for the tiny solid sizes in ropes/fixed cells (rope bars below pixel size at ~400 m → 2-sided ribbon or a single line per span; tower ladder rungs and catwalk rails dropped by `enough` below threshold); optionally raise far carrier switch distance 170 → 100–120 m on Low; update instance matrix only in the used range (`addUpdateRange`).
- **Expected gain:** fewer rope/ladder triangles at valley views; lower carrier full-detail frames; lower CPU upload churn per frame.
- **Risk:** visible rope thickness change, carrier pop. Low.
- **Depends on:** U-01, CU-05.
- **Acceptance:** probe lift triangles at mid/valley; screenshots of a lift line from 200 m and 800 m.

### LG-11 Crowd and player skier LOD (P2, S–M)
- **Goal:** cut crowd triangle cost (39k/72k/104k if all in view) and per-skier matrix work.
- **Files/functions:** `dist/src/people.js` standing geometry (~88–110), `Crowd` constructor (~113–133), `update` (~135–168); player `scarf` (~36–47); `skeleton.js`, `wardrobe.js`.
- **Approach:** build one simplified standing/skiing crowd geometry (~120–180 tris, 2–3 boxes + limbs) used beyond ~120–150 m or when the skier projects to < ~8 px; keep full ~650-tri geometry near; do not call `setMatrixAt` for skiers skipped by distance/frustum (compact visible list each frame, upload prefix range); merge the player scarf into the skier mesh or hide it beyond 40 m.
- **Expected gain:** up to ~100k → ~20–30k triangles at High when the crowd spreads far; fewer per-frame `setMatrixAt`/height calls; 2 fewer draws (scarf main+shadow).
- **Risk:** visible shape pop at distance; crowd uses one shared material and `frustumCulled=false` — simplified mesh may need its own InstancedMesh per tier. Low–Medium.
- **Depends on:** U-01, CU-05.
- **Acceptance:** probe crowd-attributed triangles at village and mid-run; crowd looks correct at 50 m and 300 m.

### LG-12 Near-tree model LOD and card counts (P2, M)
- **Goal:** reduce near-tree model triangles (measured model total ~179k Low / ~435k Med / ~717k High at mid-run) without losing the look.
- **Files/functions:** `dist/src/trees.js` `boughs()` (~86–96), `buildTree(kind, few)` (~98–160), model materials (~430–460), `main.js` `trees` distances (~26–29).
- **Approach:** after upstream Low distances (26/64/500/1400): (a) reduce full-model bough card count from 4 to 3 sprays; (b) simple model 2 cards per bough on Low; (c) add a third ultra-simple model (~80–120 tris) for the outer simple band (e.g. 45–90 m Low; 80–140 m Med; 100–180 m High) or end simple at the new low `middle`; (d) make `side` single-facing where geometry faces outward so back faces are not submitted; measure visual.
- **Expected gain:** 30–45% fewer near-tree triangles (e.g. High ~717k → ~400–500k at mid-run) plus less alpha overdraw.
- **Risk:** sparse trees or visible card edges; needs screenshot comparison. Medium.
- **Depends on:** U-01, U-02.
- **Acceptance:** probe near-tree triangle totals before/after at 25%, 50%, 75%; screenshots of a close tree and forest wall.

### LG-13 Particle limits and update cost (P1, S–M)
- **Goal:** reduce fill-rate/overdraw and per-frame uploads from powder, spindrift, snow and smoke.
- **Files/functions:** `dist/src/effects.js` `Powder` (~36–57 point size clamp 420, `update` ~125–153 full attrs upload), `Spindrift` (~160–215, 3 attrs upload each frame), `Snowfall` (~217–259), `Smoke` (~255–275); `main.js` tier counts (~26–29).
- **Approach:** clamp `gl_PointSize` on Low to ~160–220 px and Medium ~300 px via a uniform/tier; skip Powder attribute uploads if no particle is alive and cap spawns per frame; compact Spindrift active count and upload only used instances; reduce Low powder/flake counts if probe shows overdraw; keep full counts on High. (Partly covered by upstream Low limits; verify.)
- **Expected gain:** fill-rate savings in powder and snow (not measurable in software probe); removes 62–140 KB/frame of idle Powder uploads and constant Spindrift uploads.
- **Risk:** visibly fewer snow particles on Low. Low.
- **Depends on:** U-01, U-02.
- **Acceptance:** upload bytes/frame measured lower when idle; powder/snow screenshots at Low; `tests/run.mjs` snow checks pass.

---

## Phase 2 — Shadows, culling and per-frame CPU

### CU-01 Shadow caster list, layers and cadence (P0, M)
- **Goal:** stop redrawing all static geometry into near shadows every frame and walking the whole scene twice per pass.
- **Files/functions:** `dist/src/light.js` `ShadowMap` (~170–200), `Stage.cast` (~282–286), `Stage.#shadows` (~340–374), `draw` (~375–410), far refresh distance (~341); `trees.js` shadow instance count (~449); `props.js`/`lifts.js` `stage.cast` calls; upstream `distant` scene from `aa2ac29`.
- **Approach:** use upstream `distant` scene for cones; maintain a compact list/set of casters per shadow map when objects are built or shown (no `scene.traverse` every frame); use `camera.layers` or per-pass `renderList` instead of toggling `visible` on every mesh; re-render near shadow every 2nd frame or when camera moved > ~2 m / turned > ~0.03 rad / sun changed; far shadow refresh 30 m → 60 m on Low (upstream) and test 45–60 m on Med; exclude rocks beyond 60 m, far bells and tiny props (CU-02/LG-01).
- **Expected gain:** removes one full static-scene pass per frame (buildings `0.2–0.4M` + lift cells `0.4–0.6M` + trees + rocks) from near shadow; removes the O(scene) traverse and `hidden` array allocations; target shadow-pass triangles down 50%+ and JS frame time lower.
- **Risk:** missing or lagging shadows (moving lifts/crowd/player); test all casters. Medium.
- **Depends on:** U-01, U-02.
- **Acceptance:** probe: draw calls and triangles per frame drop; shadow correctness check at summit, mid-run, valley; tick median time measured lower.

### CU-02 Tree cone shadows: capacity and frustum culling (P1, S)
- **Goal:** stop submitting up to 16,000 cones (192k tris) and trees behind the camera into the far shadow map.
- **Files/functions:** `dist/src/trees.js` cones (~434–463, `#gather` ~599–621 `cones < 16000`); `light.js` far map.
- **Approach:** reduce per-tier cone capacity (see LG-06); in `#gather`, test each tree against the far shadow frustum (or a simpler box around the light direction) instead of the fixed 345 m circle; after upstream, confirm cones are in `distant` and gathered to `middle + 8`; raise cone spacing/decimate far cones if still heavy.
- **Expected gain:** cone triangles from up to 192k to ~20–70k; gather work lower; fewer shadow instances.
- **Risk:** shadow speckle at the map edge. Low.
- **Depends on:** U-01, CU-01, LG-06.
- **Acceptance:** probe cone instance count and far-shadow triangles at mid-run; tree shadows visually intact.

### CU-03 Forest.update incremental tile checks (P1, S)
- **Goal:** stop walking all ~1,500 tile meshes and running 12 ridge marches every frame.
- **Files/functions:** `dist/src/trees.js` `update` (~554–570), `Ridges.hide` (`dist/src/cull.js:20-38`), `#sort` (~574–597).
- **Approach:** upstream `4346a2a` already skips chunks unless moved > 5 m and limits ridge tests ≤ 8/frame. Verify after merge; if any tile loop remains per frame, cache `d`, `visible`, `renderOrder` and only recompute when the camera moved/turned past thesis thresholds; stagger ridge evaluations.
- **Expected gain:** ~1,500 hypot calls and property writes per frame removed; lower JS time on descent.
- **Risk:** late tile show/hide if threshold too coarse. Low.
- **Depends on:** U-01, U-02.
- **Acceptance:** read merged code shows no full-tile loop per frame (or probe tick median lower); no missing tree tiles at speed 30 m/s.

### CU-04 Fixtures.update and ridge caching (P2, S)
- **Goal:** cut ray-march work for fixtures (10% of the list per frame).
- **Files/functions:** `dist/src/cull.js` `Fixtures.update` (~71–83), `Ridges.hide` (~20–38).
- **Approach:** after upstream (fixtures get panorama and far-shadow layers) review remaining sets; reduce per-frame share to 5% or only run when the eye moved > 2 m; cache `tops` results per fixture until eye moves; use a cheap distance check before `ridges.hide`.
- **Expected gain:** fewer `hide` calls per frame; small JS saving; measurable in tick median.
- **Risk:** delayed hide/show near ridge edges. Low.
- **Depends on:** U-01.
- **Acceptance:** tick p95 lower or unchanged; no fixture visibly clipped early.

### CU-05 Lifts, crowd and per-instance upload ranges (P1, S–M)
- **Goal:** stop doing carrier math for all 9 lines and full buffer uploads each frame.
- **Files/functions:** `dist/src/lifts.js` `update` (~388–421), fixed/ropes build; `dist/src/people.js` `update` (~135–168); `dist/src/terrain.js` `update` attribute uploads (~676–695).
- **Approach:** after upstream lift line culling, confirm line reach/bounds test before per-carrier work; write instance matrices only for the used range and mark `addUpdateRange` (r160+ API used upstream) instead of whole-buffer dirty; crowd: cheap distance check before `frustum.intersectsSphere` and `world.height`; terrain: only mark level instanced attributes `needsUpdate` when snapped centres change.
- **Expected gain:** lower CPU ms in lift ride and village; fewer MB of buffer re-uploads per frame (biggest on Low where uploads relative to GPU bandwidth matter).
- **Risk:** stale matrices if update range wrong; test lift rides. Low–Medium.
- **Depends on:** U-01, U-02.
- **Acceptance:** probe upload bytes/frame lower; lifts render correctly on all 9 lines; crowd moves normally.

### CU-06 Remove per-frame allocations (P1, S)
- **Goal:** remove GC pause sources in the frame path.
- **Files/functions:** `dist/src/light.js` `ShadowMap.aim` (~189), `draw` (~385); `dist/src/camera.js` (`#put` ~27–44, `new T.Vector3` ~60, 79, 89, 103, 115); `dist/src/weather.js` `light/to` (~82–96); `dist/src/skeleton.js` and `wardrobe.js` per-frame updates; `main.js` (`Object.assign` ~687, `measure` ~694–700).
- **Approach:** allocate scratch `Vector3`, `Matrix4`, `Quaternion`, and colour arrays once (module or instance fields); use `.copy()`, `.set()`, `.lerpVectors()`; return shared arrays from `Weather.light`; keep `measure` allocations only when the meter is on.
- **Expected gain:** no new objects per frame in these paths → fewer GC pauses (stutter) on mobile; cannot be shown in SwiftShader numbers, check with heap/GC counters.
- **Risk:** shared scratch object accidentally retained by a caller; review each call site. Low.
- **Depends on:** U-01.
- **Acceptance:** static check (no `new T.` in per-frame functions) plus Chrome heap timeline shows no allocation spikes during a 30 s run.

### CU-07 Audio automation throttling (P2, S)
- **Goal:** cut ~10–11 `setTargetAtTime` calls per frame on five layers.
- **Files/functions:** `dist/src/audio.js` `update` (~53–68); `main.js` sound call (~762).
- **Approach:** update wind/whistle/glide/edge/hum only every ~80–100 ms or when the value changed by a threshold (e.g. 2%); skip entirely when sound is off, paused or in menus (`still` only needs occasional updates).
- **Expected gain:** ~600 automation events/s → ~60–100; less main-thread audio work and fewer audio-graph lockups.
- **Risk:** audible stepping if threshold too coarse. Low.
- **Depends on:** U-01.
- **Acceptance:** count `setTargetAtTime` calls/s in probe ≤ ~12; sound test / manual listening unchanged.

### CU-08 Shared materials and warm-up (P2, S)
- **Goal:** remove mid-run shader compiles (2 extra programs measured) and duplicate programs.
- **Files/functions:** `dist/src/solids.js` `solidMaterial` (~193–208), all callers (`props.js`, `lifts.js`, `people.js`, `trees.js`); `light.js` `Stage`; `main.js` after scene build (~75–90); upstream `aa2ac29` warm-up.
- **Approach:** cache `solidMaterial` by option set and reuse instances; after U-01 verify `Stage.warm()` (draw everything once while loading) covers all materials/casters; if probe still shows a program added after start, include that material in warm-up.
- **Expected gain:** programs 32–35 → constant after load; removes startup/descent compile hitch; fewer material state changes.
- **Risk:** warm-up frame cost during loading and memory of all programs resident. Low.
- **Depends on:** U-01, U-02.
- **Acceptance:** probe program count constant from lobby to valley on Low and High; load time acceptable.

---

## Phase 3 — Verify, measure, roll out

### V-01 Measure and gate against targets (P0)
- **Goal:** prove the gains and catch regressions.
- **Approach:** run U-02 probe on Low and High after each phase. Suggested targets on Low (valley view, 90–98%):
  - rendered triangles ≤ ~350–400k (fork baseline measured 624k; after upstream + LG-03/LG-05 should fall well below),
  - draw calls ≤ ~120 (fork baseline 253),
  - GPU geometries stop growing during a run (fork measured 247 → 582; upstream may change baseline — record new baseline first),
  - no extra shader program compiles after play starts (33 → 34–35 in fork),
  - `bufferData` per descent lower;
  - tick median JS on software probe no worse than baseline (Low 4.4 ms, High 8.3 ms) and p95/max lower after CU-01/CU-03/CU-06.
- **Acceptance:** results table in `review/` before/after each task; `npm test` passes; mobile real-device spot check with in-game frame meter at summit, mid, valley.

### V-02 Risk and polish decisions (P2)
- Keep each LOD threshold in `TIERS`/constants so tuning is data-only; no magic numbers spread across files.
- Re-run `graphify update .` after source changes so the graph in `graphify-out/` and `graphify-core/` matches the new code (remember the `dist` skip-list patch and `.graphifyignore`).
- Update `GRAPHICS_AUDIT.md`/`LOD_RESOURCES_AUDIT.md` status once tasks land.

---

## Suggested execution order (single sequence)

1. **U-01** merge upstream → **U-02** probe baseline. (Unblocks and re-scopes everything.)
2. **LG-01** rock verify/tune, **LG-03** terrain tier budget, **LG-08** bells instancing, **LG-05** tree bands/cutoff, **CU-01** shadow caster list/cadence, **CU-03** forest update, **CU-06** allocations, **CU-07** audio. (Biggest measured triangle/CPU wins, low risk.)
3. **LG-02** shared clipmap geometry, **LG-04** far-ring merge, **LG-06** rooms/cones, **LG-13** particles, **CU-02** cone shadows, **CU-05** upload ranges, **CU-08** materials/warm-up.
4. **LG-09** solids indexed/façades, **LG-10** lift ropes/towers, **LG-11** crowd LOD, **LG-12** tree model LOD, **LG-07** tree tile lifetimes, **CU-04** fixtures, **V-01/V-02**.

## Rough expected aggregate effect (estimates, to verify with probe)

| Area | Fork baseline | After merge + plan target |
| --- | --- | --- |
| Summit rock triangles (in reach) | ~710k main, up to ~2.1M with shadows | ~20–50k main, no far rock shadows |
| Valley visible terrain triangles | Low 548–553k; High ~642k | Low ≤ ~180k; High ≤ ~400k |
| Total rendered triangles, valley Low | 624k measured | ≤ ~350–400k target |
| Draw calls, valley | 204–278 measured | ≤ ~120–150 target |
| Near-tree model triangles mid-run | 179k / 435k / 717k (L/M/H) | ~30–45% lower |
| Cone shadow triangles | up to 192k | ~20–70k |
| Bell draws | 48 | 2 |
| Far-ring visible meshes | 254 | ≤ 32 (or culled) |
| Mid-run shader compiles | 2 after start | 0 after warm-up |
| Idle Powder upload | 62–140 KB/frame | 0 when no particle alive |
| Per-frame allocations in camera/light/weather/skeleton | several per frame | 0 |

## Open items and limits

- Upstream `98b213f` was inspected in `/tmp/up`, not merged or tested here; after U-01 some task numbers and line refs will move (line numbers in this plan refer to fork base `07b645a`).
- No real-phone profiling was possible. The probe is software WebGL; it is valid for triangles, draws, geometries, programs and heap, not for FPS, heat or GPU memory.
- Sibling plans cover render-target/context-loss fixes and mobile tier/adaptive-quality changes; this plan does not repeat them. Overlap points are marked in CU-01/CU-08 and LG-13.
