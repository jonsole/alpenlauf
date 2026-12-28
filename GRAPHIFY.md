# Alpenlauf in Graphify

Source: https://github.com/jonsole/alpenlauf (commit `07b645a3`), cloned and indexed with `graphifyy 0.9.137`.

## Outputs

| Folder | What it is | Size |
| --- | --- | --- |
| `graphify-out/` | Full code graph, including vendored Three.js | 3,159 nodes, 6,454 links, 137 communities |
| `graphify-core/` | Architecture graph, game code only (`dist/vendor/` excluded) | 757 nodes, 2,023 links, 24 communities |
| `.planning/graphs/` | Copy of the full graph for the GSD graphify skill (`.planning/config.json` enabled) | same as `graphify-out/` |
| `review/` | Independent audit, quality, game and red-team reports | 4 files |

Each graph folder holds `graph.json`, `graph.html` (open in a browser) and `GRAPH_REPORT.md`.

## What is covered

- All 27 `dist/src` game modules (main game), all `classic` JS/Python files, all `tests`, both `tools`, `.github/workflows/pages.yml` and `package.json`.
- Three.js bundles are in `graphify-out/` only. `graphify-core/` is the useful view of the game architecture.

## What is not in the graph

- Docs and HTML (`README.md`, `dist/index.html`, `classic/index.html`, credits, license files): read by the LLM step, and no LLM API key is set. Set `GEMINI_API_KEY` (or another supported key) and run `graphify extract . --backend gemini`, then `graphify cluster-only .`.
- Data JSON (`dist/world/resort.json`, `classic/map/piste.json`) and CSS: graphify's AST extractor produces no symbols for pure data.
- Binaries, fonts and textures (`.bin`, `.woff2`, `.webp`): not code.

## Rebuild notes

- Graphify skips `dist/` by default. To include the game, `"dist"` was removed from `_SKIP_DIRS` in `graphify/detect.py` inside the tool environment. Without that patch, a scan finds only 23 files and misses the main game.
- `.graphifyignore` keeps the next scan from reading `.planning/`, `review/` and the graph output folders.
- Commands used:

```sh
graphify extract . --code-only          # full graph
graphify cluster-only . --no-label
graphify extract . --code-only --exclude 'dist/vendor' --out /tmp/gcore   # core graph
graphify cluster-only /tmp/gcore --no-label
```

- Community names are `Community N` placeholders because no LLM key is set.
