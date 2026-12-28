# Coverage audit — Alpenlauf → Graphify

Scope: repo files from commit `07b645a3` (working tree copy), excluding `.git`, `graphify-out/`, `.planning/`, and `review/`.
Graph: `graphify-out/graph.json` — 3,159 nodes, 6,454 links, 137 communities (graphify 0.9.137, `--code-only`).

## Counts

| Bucket | Count |
| --- | --- |
| Repo files (excluding `.git`) | 72 |
| Files with ≥1 node in `graph.json` | 50 |
| Files with no nodes | 22 |
| Source paths in graph that are not on disk | 0 |

All 50 files that produced nodes are code or config: 27 `dist/src` modules, 11 `classic` files, 6 tests, 2 tools, 1 workflow, `package.json`, and the 2 vendored Three.js bundles. `classic/course.py` is the only Python file and it is present.

## Present (50 files, node count per file)

- `.github/workflows/pages.yml` — 47
- `classic/art.js` — 6
- `classic/course.js` — 10
- `classic/course.py` — 4
- `classic/engine.js` — 25
- `classic/game.js` — 33
- `classic/light.js` — 10
- `classic/mountain.js` — 14
- `classic/ski.js` — 7
- `classic/test.mjs` — 3
- `classic/winter.js` — 20
- `classic/world.js` — 30
- `dist/src/audio.js` — 17
- `dist/src/camera.js` — 12
- `dist/src/cull.js` — 10
- `dist/src/deform.js` — 14
- `dist/src/effects.js` — 18
- `dist/src/grid.js` — 12
- `dist/src/input.js` — 6
- `dist/src/lift-lines.js` — 8
- `dist/src/lifts.js` — 17
- `dist/src/light.js` — 22
- `dist/src/main.js` — 29
- `dist/src/map.js` — 7
- `dist/src/math.js` — 14
- `dist/src/meter.js` — 11
- `dist/src/pace.js` — 5
- `dist/src/park.js` — 9
- `dist/src/people.js` — 15
- `dist/src/props.js` — 25
- `dist/src/save.js` — 8
- `dist/src/sim.js` — 17
- `dist/src/skeleton.js` — 10
- `dist/src/solids.js` — 28
- `dist/src/terrain.js` — 17
- `dist/src/trees.js` — 23
- `dist/src/wardrobe.js` — 12
- `dist/src/weather.js` — 10
- `dist/src/world.js` — 42
- `dist/vendor/three.core.min.js` — 1,969
- `dist/vendor/three.module.min.js` — 227
- `package.json` — 10
- `tests/browser.mjs` — 9
- `tests/cull.mjs` — 8
- `tests/meter.mjs` — 5
- `tests/pace.mjs` — 4
- `tests/run.mjs` — 8
- `tests/save.mjs` — 5
- `tools/build-world.mjs` — 28
- `tools/resort-plan.mjs` — 13

Note: the two minified Three.js bundles hold 2,196 of 3,159 nodes (69.5%). Game code itself is 27 `dist/src` files with 430 nodes.

## Missing (22 files) and why

### 1. Code-classified, scanned, but produced zero nodes (4)

These files are in `graphify-out/manifest.json`, so graphify did scan and cache them, but its AST extractors yielded no symbols for them.

- `classic/alpine.css` (7,276 B) — stylesheet; no extractable call/def graph
- `dist/style.css` (13,443 B) — stylesheet; same
- `classic/map/piste.json` (71,099 B) — pure data (piste map), no functions/imports
- `dist/world/resort.json` (69,235 B) — pure data (resort layout), no functions/imports

### 2. Documents skipped because no LLM API key (7)

`graphify extract --code-only` skips documents; the full run refused without a key (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, etc.). These need semantic extraction:

- `README.md`
- `classic/index.html` (the `/classic/` prototype page; contains inline markup/script wiring)
- `classic/map/credits.html`
- `dist/credits.html`
- `dist/index.html` (the main game's HTML shell; menus and canvas markup)
- `dist/Barlow-LICENSE.txt`
- `dist/vendor/THREE-LICENSE.txt`

### 3. Images skipped by `--code-only` (2)

- `dist/textures/rock.webp`
- `dist/textures/snow-height.webp`

### 4. Binary / unclassified (9)

- `classic/map/edge.bin`, `heights.bin`, `near.bin`, `peaks.bin` (terrain map data, 20 KB–199 KB each)
- `dist/world/far.bin` (524 KB), `dist/world/heights.bin` (2 MB) (height data)
- `dist/body.woff2`, `dist/title.woff2` (fonts)
- `.gitignore` (build/OS ignore rules)

## Verdict against the brief

- `dist/src` (main game): complete — all 27 modules are in the graph.
- `classic`: all 11 JS/Python files in; its HTML, CSS, and data JSON are not.
- `tests`, `tools`, `.github/workflows`: complete.
- Not all files: 22 of 72 have no nodes. All 22 are non-extractable data, binary assets, or docs/HTML/images that need an LLM key. The HTML shells (`dist/index.html`, `classic/index.html`) and README are the meaningful gaps; covering them needs semantic extraction with an API key (or a local Ollama backend).
