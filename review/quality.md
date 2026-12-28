# Graph quality review — Alpenlauf

Reviewed `graphify-out/graph.json` (built at commit `07b645a317aea682fcca27f79536bdc9d2022c92`) and `graphify-out/graph.html`. I did not edit the graph, planning copies or source files.

## Summary

| Check | Result |
| --- | --- |
| Nodes | 3,159 (2,913 code, 246 external Three.js constants) |
| Edges | 6,454 (0 hyperedges) |
| Communities | 137 (all named `Community N`; built with `--no-label`, so no LLM names) |
| Missing or duplicate node ids | 0 / 0 |
| Dangling edge endpoints | 0 |
| Exact duplicate edges | 0 (`diagnose multigraph`) |
| Self-loops | 17 |
| Orphan nodes | 2 |
| Missing `source_file` paths on disk | 0 (50 distinct files, including 27 files in `dist/src` with 418 nodes) |
| Directed | `false`; `multigraph` `false` |

## Schema

- Every node has `id`, `label`, `community`, `community_name`, `file_type`, `norm_label`, `source_file`. Optional fields: `_origin`, `_callable`, `_callable_class`, `_ts_fields`, `metadata`, `external`, `type`.
- External nodes (246) have `type: "external"` and an empty `source_file`. They are Three.js constants from `dist/vendor/three*.min.js`.
- Every edge has `source`, `target`, `relation`, `_origin`, `confidence`, `confidence_score`, `context`, `source_file`, `weight` (one edge lacks `weight`, one lacks `source_location`).
- Relation types: `calls` 2,356; `method` 1,723; `contains` 1,108; `imports` 636; `re_exports` 242; `inherits` 143; `imports_from` 137; `indirect_call` 108; `dynamic_import` 1.
- Confidence: `EXTRACTED` 6,027 (93.4%), `INFERRED` 427 (6.6%), `AMBIGUOUS` 0. Mean inferred score 0.85 (per report).

## Findings

1. **Self-loops (17):** 16 are in vendored `dist/vendor/three*.min.js` (minified recursion / `.add()`, `.remove()`, `.parseObject()` etc.). One is `classic_game_guide_tab -> tab()` (`classic/game.js`). All are `EXTRACTED`; 15 are `calls`, 2 are `inherits` (`gc`, `vh` in three core). Cosmetic, low impact.
2. **Orphan nodes (2):** module-level destructured-import aggregate nodes with zero edges: `classic_art_min_max_abs_cos_sin_pi_pow_sqrt` (`classic/art.js`) and `dist_src_math_min_max_abs_cos_sin_pi_sqrt_floor_ceil_hypot_exp_atan2` (`dist/src/math.js`). Harmless artifacts of ES import destructuring.
3. **Duplicate labels (306 labels, e.g. `.constructor()` ×207, `.copy()` ×90):** expected for class methods; ids stay unique. Full node ids or `path::symbol` form are needed in queries when a label is ambiguous (e.g. `explain "world.js"` lists two candidates; `explain "dist/src/world.js"` works).
4. **Vendor weight:** `dist/vendor/three.core.min.js` adds 1,969 nodes and `three.module.min.js` 227 nodes — 69% of all nodes are minified Third.js internals. This inflates the god-node list (`Ks`, `Rr`, `$s` are minified Three.js symbols) and adds 16 self-loops. The project's own code (`dist/src` etc.) is 418 nodes in `dist/src` plus classic/tests/tools.
5. **Import resolution is good:** `dist/src/main.js` has degree 84 and resolves all its `imports_from` edges to real `dist/src/*.js` files; `cycles` reports no circular imports.
6. **Freshness:** `built_at_commit` equals the cloned HEAD `07b645a3`. All 50 `source_file` paths exist on disk. Note docs/HTML files are not in this graph — that is covered by the coverage review.

## CLI checks (all exit 0)

- `graphify explain "dist/src/main.js" --all` — 84 connections, mostly `imports_from` to `dist/src` modules; clean.
- `graphify explain "sim.js"` — 35 connections; `main.js`, `props.js`, `tests/run.mjs` import it; imports `math.js` helpers.
- `graphify explain "dist/src/world.js" --all` — 50 connections; imported by `main.js`, `terrain.js`, `props.js`, `cull.js`, tests; contains `World`.
- `graphify explain "skeleton.js"` — 21 connections; imports `math.js`; imported by `people.js`.
- `graphify path "dist_src_main" "dist_src_world"` — 1 hop, `main.js --imports_from--> src/world.js`, `EXTRACTED`.
- `graphify path "start()" "World"` — correctly reports ambiguity (4 `start()` nodes) and lists ids. It still exits 0, not 3 as the help text states.
- `graphify query "how does the snow deform"` — starts at `Deform`/`snow`, returns 25 nodes across `deform.js`, `terrain.js`, `classic/world.js`.
- `graphify god-nodes --top 12` — dominated by minified Three.js symbols (see finding 4).
- `graphify diagnose multigraph --json` — 0 dangling, 0 duplicate edges, 17 self-loops, post-build graph node/edge count matches.
- `graphify cycles` — no circular imports.

## graph.html

- Valid standalone HTML: 2,743,834 chars, 4 script tags balanced, closing `</body>` and `</html>` present.
- Embeds full graph data inline: `RAW_NODES` array with 3,159 nodes and `RAW_EDGES` array with 6,454 edges; every edge endpoint exists in `RAW_NODES`; no dangling references.
- Node payload includes `id`, `label`, `source_file`, `file_type`, `community`, `degree`; edge payload includes `from`, `to`, `label`, `confidence`.
- Needs network access for `vis-network@9.1.6` from unpkg.com and for fonts; offline the page loads without the network drawing.

## Recommendation

The graph is structurally sound and usable for queries. Two optional cleanups before publishing: (a) exclude `dist/vendor/` so project code is not outweighed by Three.js internals, and (b) name communities with an LLM if a key is available (currently 137 `Community N` labels).
