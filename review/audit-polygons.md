# Polygon and draw-call audit — Alpenlauf (mobile)

Scope: static audit of `dist/src` at commit `07b645a` in the workspace copy, plus counts from the shipped `dist/world` data (computed in Node with `loadWorld`) and the terrain geometry rules. No source, graph or other review files were modified.
Labels: **computed** = counted from code or data; **estimate** = arithmetic from code constants and density, not measured on a GPU. Runtime numbers quoted at the end come from the sibling audit `review/audit-runtime.md` (headless Chromium, software WebGL, 390×844 DPR 2); they were not re-run here.

## 1. Size of the world (computed from shipped data)

| Thing | Count |
| --- | --- |
| Trees in blocks | 308,740 (plus rocks in the same block list) |
| Rocks | 1,500 (4 shapes, 350 m cells) |
| Buildings | 70 (61 chalet, 6 hut, 2 hotel, 1 church), merged in 110 m cells |
| Bridges / park rails | 1 / 9 |
| Bells | 24, each its own mesh |
| Strings of lights / estimated bulbs | 545 / ~4,491 bulbs in one `Points` draw |
| Masts | 59 |
| Lifts | 9 lines: 109 towers, 589 carriers, 1,112 chair seats + riders |
| Pistes / trails | 12 runs, 7 forest trails, 9 links |
| Crowd skiers | 60 / 110 / 160 by tier, one `InstancedMesh` |

## 2. Triangle and draw-call budget per part

### Terrain (computed exactly from the grid formulas)

Clipmap: 9 instanced meshes, not 41: 1 ring (level 0) + 4 lower quarter parts × levels 1–5 + 4 upper quarter parts × levels 6–10. `plain` starts at level 6 on all tiers.
The far ranges add 254 separate meshes (512 grid, 32-cell chunks, 1/2/4 spacing by distance), 121,722 triangles, ~72,686 vertices.

| Tier | Grid | Terrain tris/frame | Ring | Per quarter part | Far ring tris | Far ring draws |
| --- | --- | --- | --- | --- | --- | --- |
| low | 96 | 164,032 | 18,432 | 3,588 ×5 instances | 121,722 | 254 |
| medium | 160 | 447,680 | 51,200 | 9,828 ×5 | 121,722 | 254 |
| high | 192 | 641,728 | 73,728 | 14,100 ×5 | 121,722 | 254 |

Notes: every clipmap vertex runs `smoothHeight()` with a 4×4 `texelFetch` of the 2048² height map (`terrain.js:34-42`), so the terrain vertex shader issues roughly 1.3M (low), 3.6M (medium) and 5.1M (high) texel fetches per frame before fragment work. Each of the 9 parts also stores its own full `(n+1)²` vertex buffer, including the 3/4 of vertices its quarter never indexes (`gridGeometry`, `terrain.js:355-388`). Park/bridge patches are merged into 160 m cells with one shared material (good). `terrain.update` rewrites all six instanced level attributes and sets `needsUpdate` every frame (`terrain.js:676-695`).

### Forest (computed model sizes; instance counts estimated from the 3,021-trees-within-345 m mid-run density)

Tree model sizes (vertices / triangles, from `buildTree`):

| Kind | Full model | Simple ("few") model |
| --- | --- | --- |
| 0–2 spruce | 2,392 v / 1,202 t | 1,530–1,602 v / 768–804 t |
| 3 larch | 2,712 v / 1,586 t | 2,058 v / 1,256 t |
| 4 dwarf | 1,624 v / 818 t | 1,098 v / 552 t |

Full models are used within 32/52/66 m (low/med/high), simple models from there to 90/140/180 m. At mid-run forest density (≈8.1e-6 trees/m²) that gives roughly:

| Tier | Full instances | Full tris | Simple instances | Simple tris | Model tris total |
| --- | --- | --- | --- | --- | --- |
| low | ~26 | ~31k | ~178 | ~148k | ~179k |
| medium | ~68 | ~82k | ~425 | ~353k | ~435k |
| high | ~109 | ~131k | ~705 | ~586k | ~717k |

- **The near models are the forest's polygon cost, not the cards.** Each bough uses 4 overlapping alpha-tested cards in full models and 1–3 in simple models; `side: T.DoubleSide` and alpha `discard` mean the 2× tris and overlapping leaf layers are paid in fragments even where covered.
- **Picture tiles:** ~1,012 "one" tiles + 256 "few" + 256 "many" + the beyond layer were counted in `review/audit-valley.md`; each tile is 2 triangles per instance, so triangles are negligible, but each tile is a separate mesh/draw and the "one" layer stores and uploads **all 308,740 trees** as instances even though it only draws from 76 m (low) to 650 m. Rough instance buffer total for the tile layers is ~15 MB, and all ~1,500 tile meshes are traversed every frame (`trees.js:562-582`).
- **Shadow cones:** up to 16,000 instances of `ConeGeometry(0.135, 0.95, 6, 1)` (12 tris) = **192k triangles** in the far shadow pass, rebuilt/uploaded every 6 m of travel (`trees.js:454-460, 599-617`).
- Full models cast shadows with `m.all`, which includes trees behind the camera (`trees.js:438-448`); simple models cast no shadow.

### Rocks (computed)

`IcosahedronGeometry(1, 3)` in 4 variants = **1,280 triangles / 3,840 non-indexed vertices each** for rocks of 0.8–3.4 m radius (`props.js:483-521`). 1,500 rocks = **1.92M triangles resident**. Visible subset depends on density; a few hundred rocks in view means ~128k–512k triangles, and each rock cell is double-cast (depth material registered for both near and far maps). This is the biggest triangle-per-object waste in the game.

### Buildings, props, lifts, people (estimates from `Solids` construction)

`Solids` converts every solid to non-indexed triangles before merging (`solids.js:20-33`): a box is 12 tris / 36 verts, a 6-sided capped cylinder is 24 tris, a sphere at detail 8 is 80 tris, detail 16 is 416 tris. All house, lift, bell, sign-post and skier geometry uses this path.

| Part | Estimate | Notes |
| --- | --- | --- |
| 70 buildings (one merged mesh per 110 m cell) | ~0.2–0.4M tris total | Each window is 6–8 boxes (pane, 2 frames, cross bar, 2 shutters, sill = 72–96 tris); boards every 0.45 m around walls; ~15 balcony spindles per side per floor. Small parts are dropped at distance by `enough()` draw ranges. |
| Park rails, poles, signs, arch, skittles | modest, merged per 240 m cell | Sign boards share one 2048² canvas texture; 1 draw |
| Bells | ~240 tris × 24 = ~5.8k tris | But **24 separate meshes** = 24 main draws + 24 shadow draws each frame, plus 24 updates per frame (`props.js:530-546`). One `InstancedMesh` would replace 48 draws. |
| Lift fixed parts (109 towers, 18 stations) | ~0.4–0.6M tris total, merged per 300 m cell | Each tower has 8–24 sheave wheels (two cylinders each, ~72 tris/wheel), ladder rungs every 0.45 m, catwalk rails; skin-based stations add ~0.8k tris each. Ropes are chained thin bars merged per 300 m cell (4-sided, cheap). |
| Lift carriers | gondola cabin ~1–1.5k tris; far cabin ~250–350; chair ~500–800; chairFar ~120; riders ~650 each | Instanced per line; near cabin count small, far cabins instanced. Riders (instanced) only drawn on near carriers. |
| Crowd skiers | ~650 tris × 60/110/160 = ~39k/72k/104k if all visible | One `InstancedMesh`, shares material. |
| Player skier | ~7.6k tris (estimate by summing `wardrobe.js` pieces; helmet ball alone 680, jacket tube 596, each trouser leg 332) | One draw + scarf (14 tris, separate mesh and draw). |
| Scarf, sky, particles | scarf 14 tris; sky sphere 1.5k tris (drawn last, early-z); powder 2.2k–5k points, flakes 5k–20k points, spindrift 34–90×12 tris, smoke ~12 points per chimney | Point sprites cost fill rate, not triangles (filled texture area up to 420 px). |

Sanity check against sibling runtime numbers: high-tier 90% of the longest run measured 1.24M triangles and 275 draws (low: 624k, 253 draws), consistent with terrain 642k + near trees ~400–700k + far ring 122k + solids in view. `renderer.info` resets once per `Stage.draw`, so those draw calls include the shadow pass.

## 3. Waste found, ranked by mobile impact

### P0

1. **Rocks are 1,280-triangle meshes.** 4 shapes × 1,280 tris at detail 3, instanced up to 1,500 and shadow-cast. Detail 2 gives 320 tris (4× cut), detail 1 gives 80 tris (16× cut); 1–2 m rocks do not need 1,280 tris. No distance LOD either.
2. **Near-tree models cost 0.18–0.72M triangles at the forest's densest point, and simple models are drawn all the way to 90/140/180 m.** 4 spray cards per bough (594 cards, ~2.4k verts) and 2–3 cards per bough in the "few" set, all `DoubleSide` with alpha discard, so overlapping leaf layers are also overdraw. Trees from 30 m away can use a lower card count or 2-triangle billboards much earlier.
3. **Terrain clipmap is expensive on mobile:** 164k / 448k / 642k tris per frame, plus 122k tris in 254 far-ring draws, and 16 texture fetches per terrain vertex. The far quarter parts already use the plain shader from level 6, but all 11 levels are drawn on every tier and the grid grows on medium/high where the phone can least afford it.
4. **Shadow pass duplicates static geometry:** near shadow map is re-rendered every frame with every caster (buildings, towers, rocks, full trees with `m.all`, crowd, bells, player), far map every 30 m adds up to 16k cone instances (192k tris) and the same buildings/lifts. Castle distance for the far map (30 m) and the near map every frame multiply polygon load exactly when the camera moves fast downhill.
5. **1,500+ tree-tile meshes and full-range tile buffers.** All 308,740 trees are placed in the "one" tile layer even though it draws only within `singles` (650 low / 1300 medium / 2000 high m); buffer memory and geometry uploads happen at startup, and every tile is visited twice per frame in `Forest.update` + the scene-wide shadow hide/show traversal.

### P1

6. **Solids are always non-indexed and over-detailed in small parts.** Every box (12 tris) stores 36 vertices; cylinders, spheres and tubes repeat vertices 2–3×. Windows are 6–8 full boxes (pane + back face against wall); wall boards are full boxes every 0.45 m; balcony spindles are full boxes. Cutting pane/frames/shutters/boards to single quads or deleting hidden back faces would remove most façade triangles and cut memory/vertex bandwidth for all merged buildings, lift stations and the skier.
7. **Bells are 24 separate meshes** sharing one geometry and material: 24 main draws + 24 shadow draws + 24 JS updates every frame for ~5.8k triangles. Instancing cuts this to 1 draw (or 2 with shadow).
8. **Far terrain ring:** 254 separate meshes, 254 draw candidates, no instancing; skirts add extra boundary vertices. Merging the visible cells into fewer larger chunks or one instanced grid would cut draw calls on the horizon, where the valley view spends much of its frame.
9. **Materials/programs duplicated:** ~50 `solidMaterial` / `depthMaterial` / `ShaderMaterial` creations across src; e.g. `paint`, `shiny`, `plain`, `jackets`, `glass` for lifts, separate `solidMaterial` per prop category, two tree model materials and a depth material per set, four card-layer materials. Each distinct ShaderMaterial is a separate GPU program to compile; sharing presets reduces startup/descent shader compiles and state changes.

### P2

10. **Draw-call counts scale with cells, not with value:** tree tiles (~1.5k possible), `SolidCells` houses (110 m), poles (240 m), lifts (300 m), rock cells (350 m), building snow blankets per 110 m cell (each cast + depth), lift groups (up to ~4 parts × 9 lines). Many are cheap when off-screen, but the scene-wide `scene.traverse` in `Stage.#shadows` touches every mesh twice per frame and `Forest.update` touches every tile every frame.
11. **Tree card fill:** tiles are 2 triangles per instance (good), but `DoubleSide` + alpha discard on every card defeats early-z on some mobile GPUs; all trees behind tiles are still drawn where the tile is visible. Render order already goes nearest first, which helps.
12. **Particle overdraw is not polygon count:** powder clouds up to 420 px and snowfall up to 20k points can dominate fill rate in powder/valley. Vertex counts are tiny; cap sprite size/count on Low.
13. **Player scarf is a separate 14-triangle mesh** (`people.js:36-47`): +2 draws (main + shadow). Merging it into the skier mesh or dropping it at distance is minor.
14. **No hidden-surface removal inside merged solids:** all box faces are kept; interior faces where a box sits on a wall or under a roof are drawn and depth-tested. Cosmetic cost, mostly at close range.

## 4. Concrete changes, in order

1. **Rocks:** build one low-detail rock geometry (icosahedron detail 1–2, 80–320 tris) and reuse it for all 4 variants; add a distance draw range or drop shadow casting beyond ~40 m. Expected saving: 0.1–0.5M tris/frame in the valley and 4× smaller rock geometry.
2. **Trees:** on touch/Low, reduce the simple-model radius (90 → 60–70 m) and use 2 cards per bough in simple models, 3 in full; lower `near`/`middle` per tier; cap shadow-cone instances from 16k to ~3–5k and cull by shadow frustum. Expected saving: 50–70% of tree triangles and far shadow triangles.
3. **Terrain:** on Low use grid 64–72 and levels 8–9 (plain from an earlier level); on Medium 128; consider drawing the ring at half resolution and letting the first quarter level carry the rest. Store one vertex grid and index it per quarter, or at least skip unused vertices. Replace the 254 far-ring meshes with ~32–64 larger chunks or one instanced grid. Expected saving: 100–300k tris/frame on Medium/High and >150 draw candidates.
4. **Shadows:** update the near shadow map every second frame or only when the camera moved/turned enough or a dynamic caster moved; raise the far-map refresh distance on Low; do not include rocks, bells, small props, distant towers, or trees behind the camera in shadow casters. Expected saving: one full scene pass of static triangles per frame.
5. **Bells → one `InstancedMesh`** (rotates/bobs all in one matrix upload); keep pickup hide by scaling to zero. 48 draws → 2.
6. **Façades and solids:** replace window panes with single quads (or one textured/shader-driven window), drop hidden back faces, draw shutters/sills/frames as single quads, replace wall-board boxes with 2-triangle strips or shader lines at >30 m. Also emit indexed geometry from `Solids` (or build boxes/cylinders directly indexed) to cut vertex storage and vertex-shader work by 30–50%.
7. **Tree tiles:** construct and upload tiles only for the annulus each layer actually draws (`middle-14 … singles`, etc.), or split the "one" layer into its active range; skip `Forest.update` work for tiles when the camera moved <3 m/turned <0.06 rad (the `#sort` already uses this test). This reduces startup memory, buffer uploads and per-frame JS.
8. **Share materials:** define a small set of shared `solidMaterial` presets (paint, shine, glass, tinted, snow, depth) and reuse them for all builders and cells.
9. **Carrier/station detail:** use `cabinFar`-style geometry for carriers beyond ~80–120 m and a simplified tower mesh (no ladder rungs/catwalk rails) beyond ~150 m; they are merged in 300 m cells, so add distance draw ranges for the smallest parts in `Solids.sort()` (already supported by `enough()`, just needs smaller size thresholds for towers).
10. **Re-profile** with `renderer.info` (`render.triangles`, `render.calls`) and the in-game frame meter at top, mid-descent and valley on a real phone before and after each change; target ≤300–400k triangles and ≤120 draws on the Low tier.

## 5. Not verified

- No real-phone GPU profile; all per-object triangle counts derived from code are labelled as estimates.
- Visible-instance counts for trees/rocks/buildings are derived from forest density and cell sizes, not from a frame capture.
- Runtime figures are quoted from `review/audit-runtime.md` (software WebGL), not re-measured here.
- Upstream commits `aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f` (not in this fork) change some of this code: new `backdrop.js` and `chunks.js`, tree LOD and per-frame scene walk changes. Re-check polygon counts after merging them.
