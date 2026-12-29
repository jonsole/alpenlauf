# Plan: merge upstream Alpenlauf into the fork

Scope: bring `jonsole/alpenlauf` commits `aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f` into the fork `ilyadusole/alpenlauf` (currently `main` = `a0c33b0`, based on `07b645a`), keeping all fork-only files and history. Do not rewrite history or force-push.

Verified here: upstream clone in `/tmp/up` at `98b213f`; `npm test` passes there on Node v24.22.1 (exit 0, including new `tests/chunks.mjs`: 13.4 MB, 265 ms, 43,215 triangles all round). Upstream touches 18 files, none of them fork-only paths, so a clean merge is expected.

## 1. Merge command sequence

Run in a fresh clone of the fork, not in the cloud workspace repo (its `.git` is the cloud worktree history, not the fork history). The token secret currently reaches commands as `$Token`; never put it in a URL or print it.

```bash
set -e
[ -n "$Token" ] || { echo "NO_TOKEN"; exit 1; }

# 1. Fresh clone of the fork (has fork extras + audit docs on main)
rm -rf /tmp/alpenlauf-merge
git clone https://github.com/ilyadusole/alpenlauf.git /tmp/alpenlauf-merge
cd /tmp/alpenlauf-merge
git config user.name "Freebuff"
git config user.email "noreply@freebuff.com"

# 2. Add upstream and fetch
git remote add upstream https://github.com/jonsole/alpenlauf.git
git fetch upstream

# 3. Sanity checks before merging
git log --oneline -3                       # expect a0c33b0 (audits), 1f159f0 (audit), 4e9606c (graphs), 880a598 (graphify), 07b645a
git merge-base --is-ancestor 07b645a upstream/main && echo "base ok"
git log --oneline HEAD..upstream/main      # expect the 4 commits
git diff --stat 07b645a..upstream/main     # expect 18 files, 3 new (backdrop.js, chunks.js, tests/chunks.mjs)

# 4. Merge, keeping commit history. Expect a merge commit and no conflicts.
git merge --no-ff upstream/main -m "Merge upstream jonsole/alpenlauf (aa2ac29..98b213f): smooth descent, LOD and chunks"

# If the merge reports conflicts (not expected), resolve only these files, never drop fork-only paths:
#   git status --short
#   edit conflicts -> git add <files> -> git commit --no-edit

# 5. Verify the tree still has fork extras and new upstream files
test -f GRAPHIFY.md && test -f .graphifyignore && test -f graphify-out/graph.json && test -d review
ls dist/src/backdrop.js dist/src/chunks.js tests/chunks.mjs
git diff --name-only 07b645a..HEAD | grep -E "graphify|review/|\.planning|GRAPHIFY|AUDIT" || echo "FORK EXTRAS MISSING"

# 6. Test
npm test

# 7. Push
git -c credential.helper='!f() { echo username=x-access-token; echo "password=$Token"; }; f' push origin main 2>&1 | sed "s/$Token/***/g"
```

Alternative if a merge commit is not wanted (keeps linear history, same tree): replace step 4 with `git cherry-pick aa2ac29 2df1fd8 4346a2a 98b213f`. Merge is preferred so future `git fetch upstream && git merge upstream/main` stays simple.

Optional follow-up branch workflow: do later performance work in `/tmp/alpenlauf-merge` on a branch `perf/...`, or copy the merged tree back into the chat workspace. The workspace currently has the pre-merge files (all untracked in the cloud repo); after the merge, replace the workspace `dist/`, `tests/`, `package.json`, `README.md` from `/tmp/alpenlauf-merge` so both copies match. Do not copy `/tmp/alpenlauf-merge/.git` over the workspace `.git`.

## 2. Finding → upstream commit map

| Audit finding | Fixed by | Before → after |
| --- | --- | --- |
| P0-2 / P0-1(mobile): auto-sharpness rebuilds all render targets and leaks `shaft` | `aa2ac29` (`pace.js`, `light.js` `sharpen()`, `main.js`) | `Pace` change called `size()` → `setPixelRatio`, dispose+recreate `main`, bloom `chain`, `shaft` every ~0.6 s. Now `stage.sharpen(w,h,pixels)` only sets `main.viewport` and `uPart`; no target rebuild on sharpness change. `Pace` also settles for a steady 30 fps (`steady`, `again()`). |
| Mobile P0-1: resize rebuilds targets | Partly `aa2ac29` | Auto-sharpness no longer rebuilds. `addEventListener('resize', size)` still calls `stage.size()` unthrottled (`main.js:113`), so address-bar resize still rebuilds all targets and still leaks `shaft` (not disposed in `Stage.size`, `light.js:391-398`). |
| P1-4 / valley cause 3: no warm-up; shader compiles during descent | `aa2ac29` (`Stage.warm()`, `main.js` load sequence) | No warm-up. Now `stage.warm()` draws every mesh/point once with frustum culling off and `readPixels` sync while loading, before "Ready". Loading gets new steps "Waxing the skis"/"Ready". |
| P1-1: Low runs full bloom/rays chain and speed blur | `aa2ac29` (`light.js:461-466`, `main.js` draw call) | Low ran bloom + 26-tap rays + speed blur. Now Low skips rays pass, skips speed blur (`!quality.lite`), starts bloom from quarter res. |
| P0-3/P0-4: shadow pass hides/restores whole scene; tree shadows draw all gathered trees, far cones in main scene; far shadow every 30 m | `aa2ac29` (`light.js` `distant` scene, `#sift()`, `lists`, `casters`; `trees.js` cones to `stage.distant`, separate `cones` material; `light.js:414`) | Every frame traversed the whole scene, filtered casters, hid/restored every visible object, drew `m.all` trees and 16,000 cones. Now one `#sift()` per frame produces render lists by layer; casters use their own list; far refresh uses 60 m on Low; tree cone instances live in `distant` scene, checked against a bounding-sphere band. |
| LOD P0-1: rocks always 1,280-tri `Icosahedron(1,3)` out to 1,300 m in both shadows | `aa2ac29` (`props.js:501-546`, `cull.js` `change(d)`) | One 1,280-tri shape per rock, 350 m cells. Now two shapes per kind: detail 3 near, detail 1 (20 tris) beyond 60 m, 250 m cells. Still casts in both shadow maps (`stage.cast(m, depth, depth)` unchanged). |
| LOD P0-2: trees drawn to horizon on Low/Medium; no outer band | `2df1fd8` (`backdrop.js`, `main.js`, `trees.js` `panorama()`, `terrain.js` layers) + `4346a2a` | Low drew live tree cards to 1.7 km+ and many to infinity. On Low, live cards stop at `EDGE = 1000` m; beyond that two HalfFloat panorama sides are rendered from fixed viewpoints and shown with fade-in; tree `few` layer is split live/far by layers. Medium/High unchanged (still `many` to `1e6`). |
| LOD P0-3: terrain 41 meshes, high triangle count, duplicated grid buffers; far ring 256 meshes | `98b213f` (`chunks.js`, `terrain.js`) + `aa2ac29` (`main.js` Low tier `grid: 64, cell: 0.24`) | Low: 11 clipmap levels (41 parts) + 256 far-ring meshes. Now Low: clipmap only up to `plain-1`, beyond that one batched `Chunks` mesh (four pre-simplified LOD levels per 256 m chunk) plus a separate panorama chunk mesh; far ring moved to `BEYOND` layer. Upstream test confirms chunks LOD: 13.4 MB, 265 ms, 43,215 triangles overall vs 2,048 per chunk full grid. Still unfixed: grid buffers per part, far-ring 256 meshes (only layer-gated on Low), medium/high still build all ring levels. |
| LOD P0-4: 20% cross-fade overlaps between tree bands; Low never fades at horizon | `aa2ac29` + `4346a2a` (`trees.js` `soft`, `spread`, `uSoft`, layers) | 20% spread and 14 m fade on all tiers; `many` to `1e6`. Now Low: `soft=3 m`, `spread=5%`; Medium/High: 14 m fade, 20% spread unchanged. Low/horizon handled by panorama + layer split. |
| LOD P1-6: `Forest.update` walks all tiles every frame, ridges every tile every frame | `4346a2a` (`trees.js` `update`) | All tiles checked each frame. Now tile banding recomputed only when moved >5 m; ridge checks staggered (8/frame, all after jump); fade-in of panorama parts. |
| LOD P1-7 / CPU: grove lists built twice at startup and kept (180,769 JS objects) | Not fixed | Still builds `#groves(all,2)` and `#groves(all,4)` at startup; objects not freed. |
| LOD P1-8: far terrain ring 256 unmerged meshes | Not fixed (only moved to `BEYOND` layer on Low) | Still 256 separate meshes/geometries; each now `matrixAutoUpdate=false`. |
| LOD P1-9: lifts loop every carrier every frame before culling | `4346a2a` (`lifts.js` line-level reach/direction test, partial uploads; `lift-lines.js` binary search; `lifts.js` lower `reach` on lite) | Every carrier of every line every frame. Now a cheap 2D line test rejects lines too far/behind; `reach` 1000 m on lite; cables use binary search. |
| LOD P1-10: bells 24 separate meshes, no LOD | Not fixed (only `stage.moving.push(mesh)`) | Still 24 meshes; bells are added to `stage.moving` so transforms update. |
| P2-1 CPU: fixtures update 10% per frame with ridge ray-march | `4346a2a` (`cull.js`: 1/16 per frame, `edge` layer split) | 10% per frame → 1/16 per frame; adds layer toggle at `EDGE`. |
| LOD P0-4 / trees: cone gather within 345 m every 6 m, 16,000 capacity | `aa2ac29` (`trees.js` `#gather`, `distant` cones) | Cones gathered in `#gather` for 345 m each 6 m. Now cones are built with the `one` tile instances and live in `stage.distant`; `#gather` radius shrinks to `middle + 8`, nearest-first sorted, extra shadow instance writes removed. |
| P1-2: terrain Low shader still heavy, far ring always drawn | Partly `98b213f` + `2df1fd8` (`chunks.js`, terrain defines, `TRACKS` 160→135 on LITE) | Low clipmap now stops at `plain-1` (135 m threshold vs 165 m); beyond drawn by chunk mesh with simplified LOD; panorama pass renders packed chunks at coarse far steps. Terrain fragment shader itself is mostly unchanged (still noise/rock/crystals path on Low). |
| Mobile P1-1: Low still runs two shadow maps, HDR pipeline, all particles | Partly `aa2ac29` | Low still uses two shadow maps (`shadow: 1024`, `close: [768, 31]`), HalfFloat targets and particle counts are unchanged; rays pass and speed blur are removed on Low, grid/tree distances reduced, and far shadows refresh less often (60 m). |
| Mobile P2-1: audio 11 automation calls/frame | Not fixed (`audio.js` not in upstream diff) | Unchanged. |
| Resource: only 3 `dispose()` calls, no context-loss handler, unused shadow colour buffers, `shaft` leak, full per-frame buffer uploads, MSAA on HalfFloat for Medium/High, fixed 2048² terrain/sign textures | Not fixed (`light.js` still has `new T.WebGLRenderTarget(size, size, { depthBuffer: true })` with default colour buffer; `dispose()` only on `people.js:27`, `light.js:391-392`; no `webglcontext` listener upstream) | Unchanged after merge. |

## 3. Conflicts and risks to check

1. **No expected text conflicts.** Upstream edits only: `README.md`, `package.json`, 13 `dist/src` files, 2 test files, plus new `dist/src/backdrop.js`, `dist/src/chunks.js`, `tests/chunks.mjs`. The fork changed none of these; fork commits add `GRAPHIFY.md`, `.graphifyignore`, `.planning/config.json`, `graphify-out/`, `graphify-core/`, `.planning/graphs/`, `review/`, `GRAPHICS_AUDIT.md`, `LOD_RESOURCES_AUDIT.md`.
2. **Fork docs become stale, not broken.** `GRAPHIFY.md` still reports old graph counts (3,159 / 757 nodes); `GRAPHIFY.md` "Outputs" table mentions old counts. Rebuild the graph after merge (section 5).
3. **`package.json` test script** gains `node tests/chunks.mjs`. Do not overwrite it when copying files around. `npm test` needs Node 22+; verified on v24.22.1.
4. **New runtime dependencies:** `main.js` imports `backdrop.js`; `terrain.js` and `trees.js` import `chunks.js`/`backdrop.js`. `dist/src/backdrop.js` and `dist/src/chunks.js` must exist and be served by `dist` (no bundler). `window.lauftal` now also exposes `terrain` and `backdrop` (old probes still work).
5. **Low tier constants changed** in `main.js`: `grid: 64`, `cell: 0.24`, `trees: [26, 64, 500, 1400]`; `terrain.js` low clipmap threshold 165 → 135 m and Low no longer builds `round(plain, levels)` parts. Runtime baseline numbers from `review/audit-lod-runtime.md` (Low terrain 548k tris, geometries 247→582) will change and must be re-measured, not compared blindly.
6. **`backdrop.js` adds HalfFloat panorama render targets and a `painter` pass**; on Low this is extra GPU memory but replaces live far trees/ground. Verify no new black screen or WebGL error in the runtime probe (upstream `browser.mjs` now fails on `/GL_INVALID/` console messages).
7. **`tests/pace.mjs` expectations changed** (steady 30 fps, `again()`). Any local fork tests or scripts that assume old `Pace` behavior must be updated. `tests/cull.mjs` unchanged; `tests/chunks.mjs` new.
8. **Loading time** adds `Waxing the skis` (0.96 s wait) and warm-up render before `Ready`. Browser tests that wait for `window.lauftal` still pass the same way (the global is set before the final wait), but timeouts should be checked if browser tests are run.
9. **`README.md`** gets one new row for `chunks.js`. Low risk.
10. **Graphify scan ignore:** `.graphifyignore` excludes `.planning/`, `review/`, `graphify-out/`, `graphify-core/`; keep it. New upstream files must be re-indexed; `dist/` skip patch needed again (see section 5).

## 4. Audit findings that remain unfixed after the merge

These still need follow-up work (the other plans cover design):

- **WebGL context loss:** no `webglcontextlost`/`webglcontextrestored` anywhere upstream or fork. Black-screen recovery still missing.
- **Resource leaks:** `Stage.size()` still does not dispose old `shaft`; every window resize still calls `stage.size()` unthrottled; `dispose()` still only exists in 3 places; geometries still only grow while streaming new far terrain/chunks; no `renderer.info` budget or cleanup.
- **GPU memory:** Medium/High MSAA (`samples: 2/4`) on RGBA16F `main`; 2048² `dig` maps; fixed 2048² terrain textures (`terrain.js:457-535`); shadow `WebGLRenderTarget` still allocates an unused colour attachment; 2048² sign canvas texture (props) and 20,000 flakes/5,000 powder on High unchanged.
- **Per-frame buffer churn:** `Powder.update` full attribute uploads, terrain `needsUpdate` per part/frame, lift/crowd full `instanceMatrix` uploads, per-frame allocations in `ShadowMap.aim` (still `centre.clone().applyMatrix4(cam.matrixWorld.clone().invert())` at `light.js:194`), camera/weather/skeleton.
- **Audio:** ~11 Web Audio automation calls per frame.
- **LOD gaps:** Medium/High still draw tree cards to `1e6` with 20% overlaps and 14 m fades; grove arrays are not freed after startup; far terrain ring is still 256 meshes (layer-gated only on Low); bells are 24 separate meshes; ropes have no LOD; crowd has no LOD; solids are non-indexed boxes; the terrain clipmap's parts still each own a copy of the grid geometry; `#shadows` still updates the near map every frame.
- **Terrain culling box** for quarters (`valley audit` item 5) was not addressed by upstream diffs; re-check in merged code.
- **Quality switching** still reloads the page (`location.replace` in `main.js`); Low still uses two shadow maps and the full particle counts.

## 5. Verification after the merge

1. `npm test` in the merged clone: must print `All checks passed` and exit 0 (6 scripts). Confirm new `chunks` line: `Ground: all checks passed (… 13.4 MB, 265 ms …)`.
2. Quick scope diff: `git diff --stat 07b645a..HEAD -- dist/src tests package.json README.md` should equal upstream's diff plus nothing else; `git diff --stat main~1..main` shows only the merge. Check fork-only files:
   `git ls-files | grep -E "^(GRAPHIFY|GRAPHICS_AUDIT|LOD_RESOURCES_AUDIT|review/|graphify-out/|graphify-core/|\.planning/|\.graphifyignore)"` lists them.
3. Serve `dist` and run the existing runtime probe (`/tmp/pw` setup if still present, else install Playwright in `/tmp`): mobile 390×844 DPR 2, Low and High, `?still` + manual ticks at summit/25/50/75/90/98% on Sonnenweg. Compare against pre-merge baseline (`review/audit-lod-runtime.md`): expect fewer polygons on Low and fewer geometries uploaded; record new triangles, draw calls, geometries, programs, textures. Also forced `WEBGL_lose_context` test (still fails, expected until fixed).
4. Open the game with `?graphics=low` and confirm no `GL_INVALID` console messages; upstream `tests/browser.mjs` already treats `GL_INVALID` as failure if Playwright is available.
5. Rebuild Graphify after merge:
   - Recreate the tool env (the `/tmp/gvenv` from the earlier build does not survive a sandbox restore): `python3 -m venv /tmp/gvenv && /tmp/gvenv/bin/pip install -q graphifyy`, then remove `"dist"` from `_SKIP_DIRS` in `/tmp/gvenv/lib/python3.*/site-packages/graphify/detect.py` (graphify 0.9.137; without this patch `dist/src` is skipped and only 23 files are found).
   - In the merged tree: `graphify extract . --code-only`, `graphify cluster-only . --no-label`, and vendor-free `graphify extract . --code-only --exclude 'dist/vendor' --out /tmp/gcore` + `graphify cluster-only /tmp/gcore --no-label`.
   - New files to expect in the graph: `dist/src/backdrop.js`, `dist/src/chunks.js`, `tests/chunks.mjs`; updated `README.md` is still doc-only (needs LLM key, unchanged).
   - Copy outputs to `.planning/graphs/` and update the counts and `built_at_commit` in `GRAPHIFY.md`. Commit the graph rebuild separately from the merge.
6. Push the merge commit first (or both commits) with the credential helper; verify `git log --oneline -3` and `git status` clean.

## Summary of expected state after this plan

- Fork `main` contains upstream `aa2ac29..98b213f` plus the 4 fork commits, one merge commit, no conflicts.
- Stutter from resolution changes, warm-up stalls, Low speed blur/sun rays, far-tree and rock polygon waste, per-frame scene walks and ridge updates are fixed.
- Remaining P0: WebGL context-loss recovery; remaining memory/cleanup leaks, MSAA/dig-map memory, per-frame uploads, audio automation and several LOD items listed in section 4.
