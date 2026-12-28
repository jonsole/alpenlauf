# Red-team review: "put it all into graphify" (Alpenlauf)

Scope checked: `jonsole/alpenlauf` at commit `07b645a3` (clone HEAD used for the build), the generated `graphify-out/` and `.planning/graphs/` artifacts, and the installed graphify CLI (`/tmp/gvenv/bin/graphify`, package `graphifyy 0.9.137`). I did not modify the graph, `.planning/`, or any source file. All claims below come from direct inspection of the workspace.

## Verdict

The result is a valid **code-only** graph of most of Alpenlauf, and it is not a literal "all". Documentation, HTML shells, CSS, terrain/resort data and binary assets are not represented. The graph is also visually dominated by the vendored, minified three.js bundle, which distorts the architecture report. A rebuild in a clean environment would silently drop the main game source (`dist/`), because the current build depended on a local patch and a path that no longer exists.

## What the graph does cover

- `graph.json`: 3159 nodes, 6454 links, 0 hyperedges, 137 communities; no duplicate node IDs, no dangling links; 17 self-loops; 6027 EXTRACTED + 427 INFERRED edges. `built_at_commit` = `07b645a317aea682fcca27f79536bdc9d2022c92` (matches upstream).
- 50 of 54 scanned code-bucket files have nodes: all 27 `dist/src/*.js` game modules, all `classic/*.js` + `classic/course.py` + `classic/test.mjs`, all 6 `tests/*.mjs`, both `tools/*.mjs`, `.github/workflows/pages.yml`, `package.json`.
- Queries work: `graphify explain main` resolves `dist_src_main` (84 edges), `graphify path dist_src_main dist_src_sim` returns the 1-hop import. `graphify-out/` and `.planning/graphs/` copies are byte-identical.

## Gaps and risks

### 1. Docs and HTML are missing (the "all" gap)
- Skipped because semantic (LLM) extraction needs a key and none is set: `README.md`, `dist/index.html` (7.3 KB, includes inline `<script>` at L119 and the menu markup), `classic/index.html` (19 KB UI shell), `dist/credits.html`, `classic/map/credits.html`, `dist/Barlow-LICENSE.txt`, `dist/vendor/THREE-LICENSE.txt`. Also 2 WebP textures.
- This matters: `dist/index.html` is where the game UI lives; none of its markup/GLSL-free UI logic is in the graph.
- Graphify has no offline doc extractor in this CLI version: `extract` without `--code-only` exits with `error: no LLM API key found`. A docs-included graph needs a key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, etc.) or the hosted service.

### 2. Data files and styles are indexed but empty
- `manifest.json` marks `classic/map/piste.json` (route, trees, buildings, lifts), `dist/world/resort.json` (lake, peaks, bridges, crossings, trails, links, lifts, runs), `dist/style.css`, `classic/alpine.css` as `ast_empty: True`. Zero nodes come from them.
- The two JSON files are the course/world definition (about 140 KB) — they are the game's data model, so calling the graph complete is wrong. CSS not being modeled is acceptable, but should be stated.

### 3. Binary and asset files are unclassified (9 files)
- `.gitignore`; terrain/map binaries `classic/map/{edge,heights,near,peaks}.bin`, `dist/world/{far,heights}.bin`; fonts `dist/body.woff2`, `dist/title.woff2`; plus the 2 WebP textures above. Expected for a code graph; list them as out of scope rather than pretend.

### 4. Vendored minified three.js dominates and makes the report misleading
- `dist/vendor/three.core.min.js` + `three.module.min.js` hold 2196 of 3159 nodes = **69.5%**. Of 6454 links, **4427 (68.6%)** start in the vendor bundle. `dist/src/` itself is only 418 nodes = **13.2%**.
- Top "God Nodes" are minified three.js identifiers: `Ks` (77), `Rr` (65), `$s` (56), `Ti` (54), `In` (51), all `dist/vendor/three.core.min.js`. Only `start()` and `clamp()` belong to game code.
- Several communities are 100% three.core.min.js (e.g. Community 1: 156 nodes; Communities 5, 6, 7: 57, 54, 52). "Surprising connections" include noise like `resize() --indirect_call--> H()` from `classic/game.js` to `three.module.min.js`.
- 246 nodes are `external` concept stubs (no `source_file`); three.js also produces most of those in Community 0.
- If the graph is meant to show Alpenlauf's architecture, a vendor-free graph is the useful view; the full graph should be kept only to satisfy "all". Do not present `GRAPH_REPORT.md` as-is to a reader who wants to understand the game.

### 5. Build is not reproducible in a clean environment
- The main game lives in `dist/`, which graphify hard-skips (`_SKIP_DIRS` in `graphify/detect.py`). The current graph exists only because `"dist"` was removed from `_SKIP_DIRS` inside `/tmp/gvenv/lib/python3.12/site-packages/graphify/detect.py`. The first, unpatched build had just 23 files / 374 nodes (no `dist/src`, no vendor, no `dist/style.css`) — i.e. the game itself was absent. `/tmp` does not survive a sandbox restore.
- `graphify-out/.graphify_root` still points to `/workspace/chats/062b83be25e430e60ebb1886/repo`, which was moved away and no longer exists. Current readers fall back, but caches/ids and merge-root logic expect the recorded path.
- The workspace `.git` is the cloud worktree repo (HEAD `0dd17e3`, files untracked), not `jonsole/alpenlauf`. Files came from a depth-1 clone of `07b645a3` and were moved without edits, but any future `graphify update .` here would stamp `0dd17e3` (or `None` if copied) instead of the upstream commit. Verified on a `/tmp` copy: update reported `built_at_commit: null`; on the real workspace it would report the cloud commit. Upstream freshness tracking would be lost.
- `graphify status` does not exist in CLI 0.9.137 (`error: unknown command 'status'`), so the GSD graphify skill's status/snapshot chain is not usable with this CLI as-is.

### 6. Next scan will ingest the graph's own output
- A fresh `detect()` on the current workspace now lists 56 code files and 10 documents, because `.planning/config.json`, `.planning/graphs/graph.json`, `.planning/graphs/graph.html`, `.planning/graphs/GRAPH_REPORT.md` and `review/*.md` were added after the build. The next `extract`/`update` would index the graph JSON and HTML as source/doc input. `graphify-out/` is pruned by default; `.planning/` and `review/` are not.
- There is no `.graphifyignore`.

### 7. Report cosmetics
- `GRAPH_REPORT.md` title is "Graph Report - repo", not "alpenlauf" (the clone directory was named `repo`), and "Corpus Check" says "cluster-only mode — file stats not available". Communities are unnamed `Community N` (built with `--no-label`, no key). Not correctness bugs, but weak for a deliverable.

## Concrete next steps (not performed by me)

Priority order; run from the project root with `/tmp/gvenv/bin/graphify` unless noted.

1. **P0 — Stop the next scan from eating `.planning/` and `review/`.** Create `.graphifyignore` with `.planning/`, `review/`, and `.graphifyignore` (gitignore syntax). Re-run `detect()` to confirm counts fall back to 54 code / 7 docs.
2. **P0 — Make the `dist/` inclusion durable and documented.** Either keep the one-line patch applied in the tool environment and record it in the deliverable notes, or better, rebuild in a staging tree where `dist/` is renamed (e.g. to `site/`) so the stock CLI indexes it; path names then change to `site/src/...`. Verify 54 scanned code files / 3159 nodes after every rebuild. Never run stock `graphify extract . --code-only` and call the 374-node result "the game".
3. **P1 — Separate the vendor noise.** For an architecture graph: `graphify extract . --code-only --exclude 'dist/vendor' --out core` (repeatable `--exclude`; I did not verify the exact anchored pattern or resulting path — confirm the `core/graphify-out/` output and node count drop by ~2196), then `graphify cluster-only <that dir> --no-label`. Keep the full graph only as the "everything" artifact. At minimum, label the current report as vendor-heavy in its README/cover note.
4. **P1 — Include docs.** Set one LLM key (e.g. `GEMINI_API_KEY`) in the environment or project secrets, then run `graphify extract . --backend gemini` (will re-extract docs; code is cached) and `graphify cluster-only .` (drop `--no-label` with the key to name communities). Verify nodes with `source_file` = `README.md`, `dist/index.html`, `classic/index.html`, `dist/credits.html`, `classic/map/credits.html`. If no key can be provided, state plainly that docs/HTML are not in the graph.
5. **P2 — Rebuild at a stable path and from a real upstream checkout.** Clone `jonsole/alpenlauf` into a directory named `alpenlauf` (e.g. `~/alpenlauf` or a proper worktree of that repo), copy/rebuild the graph there, so `.graphify_root` is valid, the report title is `alpenlauf`, and `built_at_commit` tracks upstream. Keep `.planning/graphs` copies only after that rebuild.
6. **P2 — JSON data model.** Graphify will not AST-extract pure data JSON (`ast_empty`). Options: accept and document as out of scope, or add a small derived document (e.g. README table listing runs/lifts/peaks) and include it in the semantic-doc pass; there is no stock CLI switch that turns `resort.json` / `piste.json` into graph nodes.
7. **P3 — Refresh the report.** After steps 1–5, run `cluster-only` once more so the report stats, labels and title match the final artifacts; copy `graph.json`, `graph.html`, `GRAPH_REPORT.md` to `.planning/graphs/` again and confirm byte equality.

## What could not be verified

- Actual rendering of `graph.html` in a browser (not opened here; 2.7 MB self-contained HTML, embedded JSON present).
- Whether a hosted Graphify workspace was intended instead of the local CLI; the open-source CLI has no upload, so "into graphify" here means local `graphify-out/` artifacts.
- Docs coverage after adding an LLM key (no key is available).
