# Graph Report - gcore  (2026-12-28)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 757 nodes · 2023 edges · 24 communities (20 shown, 4 thin omitted)
- Extraction: 94% EXTRACTED · 6% INFERRED · 0% AMBIGUOUS · INFERRED: 124 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `0dd17e3c`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 8
- Community 9
- Community 10
- Community 11
- Community 12
- Community 13
- Community 14
- Community 15
- Community 16
- Community 17
- Community 19
- Community 20
- Community 21
- Community 22
- Community 23

## God Nodes (most connected - your core abstractions)
1. `start()` - 76 edges
2. `clamp()` - 72 edges
3. `mix()` - 43 edges
4. `smooth()` - 43 edges
5. `World` - 30 edges
6. `random()` - 21 edges
7. `clamp()` - 20 edges
8. `mix()` - 20 edges
9. `render()` - 20 edges
10. `Solids` - 18 edges

## Surprising Connections (you probably didn't know these)
- `save()` --calls--> `clamp()`  [EXTRACTED]
  tools/build-world.mjs → dist/src/math.js
- `farAt()` --calls--> `mix()`  [EXTRACTED]
  tools/build-world.mjs → dist/src/math.js
- `read()` --calls--> `readSave()`  [EXTRACTED]
  tests/save.mjs → dist/src/save.js
- `macro()` --calls--> `clamp()`  [EXTRACTED]
  tools/build-world.mjs → dist/src/math.js
- `ridged()` --calls--> `clamp()`  [EXTRACTED]
  tools/build-world.mjs → dist/src/math.js

## Import Cycles
- None detected.

## Communities (24 total, 4 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.06
Nodes (68): VIEWS, Deform, Smoke, Snowfall, Spindrift, CELL, FAR_UNIT, GRID (+60 more)

### Community 1 - "Community 1"
Cohesion: 0.06
Nodes (35): bubble(), cabin(), cabinFar(), chair(), chairFar(), drag(), LIVERY, rounded() (+27 more)

### Community 2 - "Community 2"
Cohesion: 0.06
Nodes (49): Eye, Input, mark(), skiing(), tick(), drawMap(), clamp(), ease() (+41 more)

### Community 3 - "Community 3"
Cohesion: 0.05
Nodes (36): Sound, Powder, R(), cablePoint(), carrierAt(), LIFT_KINDS, liftLines(), loopPoint() (+28 more)

### Community 4 - "Community 4"
Cohesion: 0.05
Nodes (46): runs-on, steps, timeout-minutes, if, needs, permissions, runs-on, steps (+38 more)

### Community 5 - "Community 5"
Cohesion: 0.05
Nodes (19): p, crown(), enough(), Fixtures, Ridges, Pace, loadWorld(), { chromium } (+11 more)

### Community 6 - "Community 6"
Cohesion: 0.06
Nodes (37): FAR0, FAR_CELL, FAR_GRID, fbm(), noise(), blur(), sweep(), apronAt() (+29 more)

### Community 7 - "Community 7"
Cohesion: 0.12
Nodes (38): size(), action(), audio(), bell(), cameraView(), clearKeys(), controls(), end() (+30 more)

### Community 8 - "Community 8"
Cohesion: 0.14
Nodes (6): random(), boughs(), buildTree(), grove(), rise(), World

### Community 9 - "Community 9"
Cohesion: 0.10
Nodes (24): point(), draw(), cable(), cull(), orient(), b, body, chest (+16 more)

### Community 10 - "Community 10"
Cohesion: 0.09
Nodes (13): camera, distant, gl, lowDetail, lut, material, scene, view (+5 more)

### Community 11 - "Community 11"
Cohesion: 0.27
Nodes (13): clamp(), ground(), nearY(), pitch(), route(), sample(), width(), yaw() (+5 more)

### Community 12 - "Community 12"
Cohesion: 0.35
Nodes (12): Batch, tint(), build(), chalet(), course(), mountains(), objects(), sign() (+4 more)

### Community 13 - "Community 13"
Cohesion: 0.15
Nodes (14): canvas(), rnd(), atlas, ctx, fc, fine, forest, model (+6 more)

### Community 14 - "Community 14"
Cohesion: 0.19
Nodes (6): Meter, Tally, get(), m, [piste, powder], run()

### Community 15 - "Community 15"
Cohesion: 0.29
Nodes (12): mix(), blend(), softwareRenderer(), clip(), render(), tri(), drawForest(), snowPixels() (+4 more)

### Community 16 - "Community 16"
Cohesion: 0.24
Nodes (10): amount(), FRESH, number(), plain(), readSave(), yes(), choices, fresh (+2 more)

### Community 17 - "Community 17"
Cohesion: 0.26
Nodes (6): boughPicture(), byDistance(), byte(), Forest, photograph(), upload()

### Community 20 - "Community 20"
Cohesion: 0.22
Nodes (9): at(), clouds, ctx, data, light(), noise(), seed, sky (+1 more)

### Community 21 - "Community 21"
Cohesion: 0.20
Nodes (9): name, private, scripts, start, test, test:browser, world, type (+1 more)

## Knowledge Gaps
- **2 isolated node(s):** `{ min, max, abs, cos, sin, PI, pow, sqrt }`, `{ min, max, abs, cos, sin, PI, sqrt, floor, ceil, hypot, exp, atan2 }`
  These have ≤1 connection - possible missing edges. (Counts symbols only; 204 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **4 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `start()` connect `Community 3` to `Community 0`, `Community 1`, `Community 2`, `Community 5`, `Community 14`, `Community 17`, `Community 19`?**
  _High betweenness centrality (0.114) - this node is a cross-community bridge._
- **Are the 23 inferred relationships involving `start()` (e.g. with `.away()` and `.click()`) actually correct?**
  _`start()` has 23 INFERRED edges - model-reasoned connections that need verification._
- **What connects `{ min, max, abs, cos, sin, PI, pow, sqrt }`, `{ min, max, abs, cos, sin, PI, sqrt, floor, ceil, hypot, exp, atan2 }` to the rest of the system?**
  _2 weakly-connected nodes found - possible missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.056420906888196606 - nodes in this community are weakly interconnected._
- **Why does `clamp()` connect `Community 2` to `Community 0`, `Community 1`, `Community 3`, `Community 5`, `Community 6`, `Community 8`, `Community 17`?**
  _High betweenness centrality (0.114) - this node is a cross-community bridge._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.057512797350195724 - nodes in this community are weakly interconnected._
- **Why does `smooth()` connect `Community 2` to `Community 0`, `Community 1`, `Community 3`, `Community 6`, `Community 8`?**
  _High betweenness centrality (0.049) - this node is a cross-community bridge._