# LOD and polygon-rendering audit — Alpenlauf (fork base `07b645a`)

Scope: level-of-detail (LOD) decisions and polygon cost in `dist/src` of this fork. Source was not modified. Evidence is file:line plus counts computed with Node from the shipped `dist/world` data (308,740 trees, 1,500 rocks, 70 buildings, 24 bells, 9 lift lines with 589 carriers, 21 pistes). Sample points are on the longest run, `Sonnenweg` (3,252 m), at 5%, 25%, 50%, 75%, 90% and 98% of its length. No browser frame was measured here; triangle numbers are computed from geometry and instance counts, not captured from a GPU.

Latest upstream (`/tmp/up`, commits `aa2ac29`..`98b213f`) was compared. What upstream already changed is listed in the last section.

## LOD map of this fork

| Layer | Switch | Detail levels | Count / notes |
| --- | --- | --- | --- |
| Tree full models | `trees.js:434,608-613` | 5 kinds, full boughs (~1,190 tris, ~2,380 verts per tree) | drawn `0..near` (32/52/66 m on low/med/high), plus ±14 m fade and +7 m gather margin; 700 slots per kind |
| Tree simple models | same | 5 kinds, 1–2 sprays per bough (~400–540 tris) | drawn from `near-14` to `middle` (90/140/180 m); 2200 slots per kind |
| Tree single cards (`one`) | `trees.js:511`, `main.js:26-28` | picture of 1 tree, 2 tris per instance; side/above picked per pixel | from `middle-14` to `singles*1.2` (650/1300/2000 m + 20%); tile 256 m, 1,012 tile meshes; shadow `CAST` |
| Tree grove cards (`few`) | `trees.js:512` | picture of up to 4 trees, 2 tris per instance | from `singles` to `groves*1.2` (1700/3000/4500 m + 20%); tile 512 m, 256 tile meshes |
| Tree grove cards (`many`) | `trees.js:513` | picture of up to 16 trees, 2 tris per instance | from `groves` to `1e6` (no upper limit on low/medium/high); tile 512 m, 256 tile meshes |
| Horizon trees (`beyond`) | `trees.js:514`, `terrain.js:645-664` | same `many` card, tile 2048 m, fade 1 m | generated only outside the map, up to 5,500 m beyond; `world.beyond` |
| Tree shadow cones | `trees.js:455-463` | 6-sided cone, 12 tris, one instanced mesh | 16,000 capacity, filled for every tree within 345 m; far shadow map only |
| Rocks | `props.js:501-546` | **one level only**: `IcosahedronGeometry(1, 3)` = 1,280 tris | instanced per 350 m cell, reach 1,300 m, casts in **both** shadow maps; 1,500 rocks, 169 cells |
| Village / buildings | `props.js:280-286`, `solids.js:96-142` | `SolidCells(110)`, parts sorted big to small, `drawRange` keeps parts ≥ 1 pixel | 70 buildings; one mesh per 110 m cell + one snow-blanket mesh per cell |
| Snow blankets | `props.js:35-61` | fine grid → 4×4 coarse grid when `least > 2.5 m` or `d > 150 m` | reach 5,000 m |
| Poles, signs, lamps | `props.js:288-295` | `SolidCells(240)` with pixel-size range; points for lamps | poles reach 1,500 m; lamps single Points mesh, `gl_PointSize` up to 420 px |
| Bells | `props.js:548-566` | **no LOD**, one separate mesh per bell | 24 meshes × 2 passes, visible < 700 m, casts near shadow only |
| Lifts: fixed parts, ropes | `lifts.js:335-344` | `SolidCells(300)` with pixel-size range; ropes whole | fixed reach 6,000 m, ropes reach 1,500 m |
| Lifts: carriers | `lifts.js:9,345-357,393-416` | `near` full cabin/chair below 170 m, `far` simple above | gondolas/chairs only; drag lifts only near geometry; reach 2,600 m (drag 260 m); 589 carriers |
| Crowd | `people.js:113-168` | **no LOD**; one standing-skier geometry (~650 tris) instanced | 60/110/160, drawn when in frustum or < 45 m, skipped > 700 m |
| Terrain clipmap | `terrain.js:479-492,676-695` | 11 levels, grid 96/160/192, cell 0.22/0.14/0.12 m, finest ring cell×n, falls to plain material at level 6 (about 310/340/353 m reach; threshold constant 165 m low, 255 m med/high) | **41 meshes on every tier** (1 ring + 4 quarters × 10 levels), each part builds its own copy of the full grid geometry |
| Far terrain ring | `terrain.js:612-641` | 32-cell tiles of 96 m far cells (3,072 m each), sampled at step 1 / 2 / 4 beyond 9.5 / 15 km | up to 256 separate meshes, each its own geometry, created at startup |

## Measured counts on the descent (Sonnenweg)

Instance counts near the skier (trees within each tier's bands; groves are counted by their centre in the band):

| Run point | Height | Trees ≤345 m | Low: full / simple / one cards / few groves | Medium: full / simple / one / few | High: full / simple / one / few / many |
| --- | --- | --- | --- | --- | --- |
| 5% | 963 m | 2,279 | 17 / 94 / 12,296 / 26,051 | 36 / 223 / 48,367 / 64,794 | 56 / 432 / 98,232 / 94,572 / 11,511 |
| 25% | 779 m | 2,901 | 33 / 214 / 13,393 / 23,980 | 79 / 449 / 49,671 / 62,589 | 120 / 732 / 98,812 / 95,552 / 12,926 |
| 50% | 526 m | 2,731 | 16 / 200 / 14,228 / 23,943 | 56 / 479 / 45,144 / 62,205 | 98 / 765 / 105,045 / 93,889 / 13,606 |
| 90% | 55 m | 1,555 | 29 / 161 / 7,801 / 25,484 | 71 / 300 / 47,806 / 59,660 | 107 / 483 / 108,530 / 87,843 / 13,591 |

Rocks within 1,300 m of the same points (the rock draw reach):

| Run point | Rocks < 1,300 m | Rock 350 m cells | Rock triangles if all in view (+ 2 shadow passes) |
| --- | --- | --- | --- |
| 5% | 555 | 48 | 710k main → up to ~2.1M with both shadows |
| 25% | 499 | 45 | 639k main → up to ~1.9M |
| 50% | 279 | 31 | 357k main → up to ~1.1M |
| 75% | 180 | 25 | 230k main → up to ~0.7M |
| 90% | 75 | 15 | 96k main |
| 98% | 46 | 15 | 59k main |

Terrain triangle estimate (grid is `n×n` cells per level, ~2 tris per cell, 11 levels; outer levels lose the centre hole but add a quarter ring):

| Tier | Grid `n` | tris per full level | All levels (approx.) |
| --- | --- | --- | --- |
| Low | 96 | 18,432 | ~190–200k |
| Medium | 160 | 51,200 | ~520–560k |
| High | 192 | 73,728 | ~750–810k |

This matches the earlier runtime test in software WebGL, where total triangles at 90% of the run were about 624k on low and 1.24M on high: terrain plus cards plus rocks make up nearly all of it.

## Findings (prioritized)

### P0 — clear polygon waste

1. **Rocks have no LOD at all, and they are the heaviest geometry in the scene.** `props.js:501-546` builds four `IcosahedronGeometry(1, 3)` shapes (1,280 triangles, 642 vertices each — computed as 20 × 4³) and draws every rock at that detail out to 1,300 m. At the summit 555 rocks are inside that reach: about 710k triangles in the main pass and, because `stage.cast(m, depth, depth)` puts them in both shadow maps, up to ~2.1M triangles per frame before frustum culling. The 350 m cell size adds up to 48 separate instanced draw calls in the main pass and again in each shadow pass. Upstream (`props.js` diff) halves this with a second shape at `IcosahedronGeometry(1, 1)` (20 triangles) beyond 60 m and 250 m cells. **Fix: add a far rock shape (detail 1 or 2) swapped at ~50–70 m, smaller cells (200–250 m), and cast far shadows only.**

2. **Tree instance bands are far larger than the trees that can be seen, and low/medium never stop the cards at the horizon.** The `many` layer runs to `1e6` (`trees.js:513`). At 90% of the run low still holds about 37k grove cards in the `many` band (≈74k tris of 2-tri cards, plus vertex-stage rejects for instances outside the fade), and high holds about 105k single cards + 94k few cards + 13.6k many cards (≈420k card triangles) before per-tile overshoot. Cards are cheap per tree, but the per-instance vertex work and tile draw count do not fall as distance grows. Upstream `2df1fd8` draws everything beyond 1,000 m into two HalfFloat panoramas on low (`backdrop.js:16 EDGE = 1000`), and `98b213f` adds pre-simplified terrain chunks (`chunks.js`) so the far world is not re-tessellated every frame. **Fix: merge upstream panorama/chunk work; on medium/high add a hard outer band (e.g. ≤ 4–5 km) that drops into `beyond`-style cards or the panorama.**

3. **The terrain clipmap is 41 draw calls and up to ~800k triangles on high, with duplicated geometry buffers.** `terrain.js:479-492`: `this.level` has 11 levels for every tier; `plain` is only level 6; the fork draws `round(plain, levels)` (4 more levels in 4 quarters) on **all** tiers. `gridGeometry(n, hole, quarter)` builds `(n+1)²` vertices and `n²×2` indices for each part; the 4 quarters and the far group do not share buffers. At high that is 41 × 37,249 vertices × 12 B ≈ 18 MB of duplicated position data plus index buffers, and level 0–10 draw ~11 full grids. Upstream lowers low to `grid: 64, cell: 0.24` and stops the ring at level `plain - 1`, using chunks beyond ~135 m instead. **Fix: take the low-tier grid reduction and chunk LOD; share one quarter grid geometry across parts (only instance data differs); cap the number of far levels on medium.**

4. **Tree shadows draw fixed full-size instance sets every frame.** `trees.js:449` sets `instanceCount = m.all` in any camera that is not the main camera. `m.all` is every gathered full tree (up to 3,500 slots) plus, for cones, up to 16,000 instances (`trees.js:438,455-460`), all of them within 345 m, including trees behind the camera. Cones are 12 tris each → 192k triangles per far shadow draw when full. The far map is re-aimed and redrawn every 30 m (`light.js:341-346`), which at 20–30 m/s is every 1–1.5 s, and the near map every frame. Upstream moves cones into `stage.distant`, gathers only within `middle + 8` and raises the far refresh interval. **Fix: take the upstream `distant` scene and gather radius; cull cone instances by the shadow frustum instead of `m.all`; reduce the cone budget on low (e.g. 2,000–3,000).**

5. **20% cross-fade overlaps between every tree LOD band, on top of the 14 m model overlaps.** `layer('one', …, singles, singles * 0.2, …)` runs to `singles + 0.2·singles`, the same as the few layer's fade-out (`trees.js:511-513`); between `singles` and `1.2·singles` both layers are fully alive and the dither picks between them. The same happens between `groves` and `1.2·groves` (few and many). On high that is 700 m and 900 m wide double-drawn bands around the skier; at 50% high it is roughly 45k one-cards + 62k few-groves + 26k many-groves alive in those overlaps. The overlaps are intentional (dither fade) but very wide. Upstream shrinks the fade on low to 3 m and the band spread to 5% (`trees.js` diff: `soft`, `spread`). **Fix: tighten band spread to 5–10% and fade windows 3–8 m on low/medium, or move the cross-fade to the shader over a short distance around the boundary.**

### P1 — useful LOD and polygon reductions

6. **Grove lists are built twice at startup and kept as 180,769 JS objects.** `#groves(all, 2)` and `#groves(all, 4)` (`trees.js:517-547`) group 308,740 trees into 137,931 and 42,838 grove objects; each list computes mean x/z/tone/height/snow, calls `world.normal(x, z, 8)` and `world.ground(x1, z1)` per grove. That is ~180k objects held for the session (only to fill static buffers) and a long "Planting the forest" pause. The two other tree layers also hold one instance entry per tree (`one` = 308,740 instances × 2 attributes). **Fix: stream grove buffers per tile or build them lazily; free the grove arrays after `#tiles()`.**

7. **Tree geometry is indexed but heavy per instance.** Each full tree has ~2,380 vertices and ~1,190 triangles; simple ~1,080 vertices and ~520 triangles (from `boughs()` counts: 148/112/100 boughs × 4 or 1.8 sprays × 2 tris + trunk). Full trees are only drawn within 26–66 m, so the model triangle count is not the main cost; the vertex shader (`standing()`, wind sway, `hazeAt` under LITE) runs per vertex for every instance. **Fix: the upstream tier values already shrink the near band on low (`trees: [26, 64, 500, 1400]`); consider a third tree model with 1 spray per bough for the 30–90 m band.**

8. **Far terrain ring is 256 unmerged meshes with no view-level LOD beyond the grid step.** `terrain.js:612-641` creates one mesh per 32-cell square, each with its own `BufferGeometry`, and keeps all of them in the scene; only a step of 1/2/4 cells beyond 9.5/15 km changes. **Fix: merge distant cells into a few large meshes, set `matrixAutoUpdate = false`, or merge into the upstream chunks.**

9. **Lifts have good near/far carrier LOD but no LOD for ropes or fixed cells and do full carrier math on all lines.** `lifts.js:9 NEAR = 170` is the only carrier switch; drag lifts have no far mesh; `lifts.js:388-392` loops every carrier of all 9 lines every frame before any line-level cull. Upstream adds line-level direction/reach rejection, `reach = 1000` on lite and partial `instanceMatrix` update ranges. **Fix: take the upstream lift cull; add a cheaper rope (line or 2-sided ribbon) beyond ~400 m.**

10. **Bells are 24 individual meshes with per-frame matrix/visibility work; no LOD.** `props.js:548-566` builds one geometry and creates 24 meshes, each cast in the near shadow map, and rotates every bell each frame even when hidden. **Fix: one `InstancedMesh` for all bells, toggle by distance; include in near-shadow caster list only when visible.**

11. **Bells/crowd/no-LOD items are small but add draw calls.** Crowd standing geometry (`people.js:90-110`) is ~650 tris and fine, but its shadow material and per-frame `setMatrixAt` for up to 160 instances share no LOD; skier shadows cast only near particles. No polygon problem.

12. **House/snow-blanket LOD is sensible, but blanket fine/coarse switch ignores the pixel threshold for some cases.** `Blankets.mesh()` range returns `[0,0]` when `least > 2.5` else fine `< 150 m` → coarse beyond. The fine index stays in the buffer and the same geometry is used for both ranges (good). Houses rely on `enough(sizes, least)` and part size; windows/balcony slats are individual boxes merged into one big non-indexed buffer: `Solids.add` converts every `BoxGeometry` to non-indexed and pushes 36 vertices per box, so one house cell can have many thousands of vertices that never get drawn beyond a few hundred metres. **Fix: not urgent; the `drawRange` already avoids the GPU cost, only memory and startup CPU stay high.**

13. **`SolidCells` pixel LOD thresholds are tied to the screen pixel size only, not to a maximum distance, so tiny parts stay in the buffer forever.** Same for poles (`place(poles, 1500, false)`): they are in the scene but their `drawRange` shrinks with `least`. CPU still checks 10% per frame (`cull.js:71`). **Fix: drop the mesh entirely when `range` reaches 0 (already hidden when count is 0), free range arrays.**

### P2 — smaller points

- Tree model slot rooms are 700 full + 2,200 simple per kind (`trees.js:438`), i.e. 3,500 + 11,000 slots, while observed maxima on the longest run are 120 full and 765 simple per tier. Buffer memory is small (~1 MB), but `#sort` writes and uploads full attribute ranges per kind; trimming rooms on low (`200 / 900`) reduces uploads and memory.
- Cone capacity is 16,000 but at most ~3,000 trees sit within 345 m on the run (e.g. 2,901 at 25%). 16,000 slopes is ~5× more than used.
- `forest.update` walks all tiles every frame (`trees.js:564-570`) and re-evaluates 12 ridge tests per frame; upstream only re-evaluates tiles when the eye moved > 5 m and checks ≤ 8 ridge tests per frame. This is CPU, but it is per-frame scene work.
- `lifts.update` marks whole `instanceMatrix` buffers dirty each frame (`lifts.js:415`), not just the used range; upstream uses `addUpdateRange`.
- Tree shadow cone geometry includes a base cap (`ConeGeometry(..., 6, 1)`), unused because the depth pass only needs the silhouette; could save ~6 of 12 tris.
- Tree `one` layer has `CAST: 1` (card samples the far shadow map), while real cone casters exist only within 345 m; the 16,000 cones do not cover to the 660 m far-map extent, so distant cards get shadows that are not reproduced by the cones farther out. Visual mismatch, not a speed issue.

## Upstream comparison (already fixed there, not in this fork)

Taken from `/tmp/up` (`git log 07b645a..HEAD`):

| Area | Fork (`07b645a`) | Latest upstream (`98b213f`) |
| --- | --- | --- |
| Low tier | grid 96/0.22, trees `[32, 90, 650, 1700]`, speed blur on | grid 64/0.24, trees `[26, 64, 500, 1400]`, no speed blur (`main.js:28`, `:775`) |
| Far world on Low | live tree tiles + full terrain clipmap to the horizon | `backdrop.js` two HalfFloat panoramas beyond 1,000 m (`EDGE = 1000`); tree tiles beyond 1,000 m only in panoramas (`trees.js` layers); pre-simplified terrain `chunks.js` (`98b213f`) |
| Tree fade | 14 m soft, band 20%, tiles checked every frame | low: 3 m soft, 5% band; tiles distance-checked only when moving > 5 m; ridge checks ≤ 8/frame; one-sided card row per tree |
| Tree shadows | cones gathered within fixed 345 m, 16,000 budget, far map every 30 m | gather within `middle + 8`; cones in separate `distant` scene; no cone shadow in main scene; far refresh every 60 m on low (`trees.js` diff, `light.js` `distant`) |
| Rocks | detail 3 only, 350 m cells, both shadows | detail 3 under 60 m, detail 1 (20 tris) beyond, 250 m cells (`props.js` diff) |
| Lifts | all carriers every frame, reach 2,600 m | line-level reach/direction cull, `reach = 1000` on lite, update ranges (`lifts.js` diff) |
| Fixtures | reach per item only | panorama layer at `EDGE` and far-shadow layer at 400 m (`cull.js` diff) |
| Frame pacing | max resolution every frame | steady 30 fps mode when 60 not reachable, pre-render warm-up, sharpness without buffer rebuild (`pace.js`, `main.js`) |

Still missing upstream (as of `98b213f`): rock LOD fix exists there; what is **not** addressed in the upstream commits is the terrain far ring's 256 separate meshes, the 41 duplicated clipmap geometries (though low uses fewer levels), medium/high tree tiles still drawn live to the horizon (no panorama beyond low), crowd/bells have no LOD, and tree model geometry/rooms are unchanged.

## Suggested order

1. Bring in the upstream LOD commits (`aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f`) — they fix the biggest items: rock LOD, low-tier far world, tree shadow gathering, fade bands, lift culling.
2. On top of that: trim tree LOD bands further (outer hard cutoff for medium/high), shrink fade overlaps from 20% to 5–8%, and cut cone/tree room capacities to observed maxima.
3. Share terrain clipmap geometry between the four quarters and both materials; merge or drop the far-ring meshes.
4. Replace 24 bell meshes with one instanced mesh; reuse a cheaper rope beyond ~400 m.
5. Re-run this count script on the merged tree to confirm the rock/card/terrain triangle budget drops (target: no more than ~400k triangles at the valley on low, and ≤ 1M on high).

## Limits

- Counts are from world data and geometry formulas. Cards are 2 triangles per instance regardless of tree count; a tile still submits all its instances, but the vertex shader rejects those outside the band. Exact GPU triangle counts depend on the camera frustum and ridge culling.
- No real browser or phone frame time was measured in this audit.
