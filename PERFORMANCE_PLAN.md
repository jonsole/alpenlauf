# Alpenlauf performance improvement plan

Date: 2026-12-28. Base: fork `ilyadusole/alpenlauf` `main` (game code at `07b645a`), compared with upstream up to `98b213f`.
This plan comes from all audits: [GRAPHICS_AUDIT.md](GRAPHICS_AUDIT.md), [LOD_RESOURCES_AUDIT.md](LOD_RESOURCES_AUDIT.md), the detailed reports in [review/](review/), and 4 plan agents.
Detailed workstream plans: [review/plan-upstream.md](review/plan-upstream.md), [review/plan-render-resources.md](review/plan-render-resources.md), [review/plan-lod-geometry.md](review/plan-lod-geometry.md), [review/plan-mobile-testing.md](review/plan-mobile-testing.md).

This is a plan only. No game code was changed.

## 1. Goal and success criteria

Make the game smooth on mid-range phones, remove black screens, and stop GPU resource growth, without changing the look on desktop High.

Measured baseline in software WebGL (mobile 390×844, DPR 2; not real phone FPS):

| Metric | Low now | High now | Target Low | Target High |
| --- | --- | --- | --- | --- |
| Triangles, summit | 398k | 809k | ≤ 250k | ≤ 450k |
| Triangles, valley peak | 624k | 1.24M | ≤ 400k | ≤ 900k |
| Draw calls, peak | 253 | 278 | ≤ 150 | ≤ 200 |
| Terrain triangles, valley | ~550k | ~550k | ≤ 180k | ≤ 400k |
| Far-ring meshes / triangles | 254 / 122k | 254 / 122k | ≤ 64 / ≤ 40k | ≤ 64 / ≤ 40k |
| Shader compiles after load | +1 to +2 | +2 | 0 | 0 |
| Geometries during one run | 247 → 582 | 251 → 643 | no growth after first visit of an area; ≤ +100 | same |
| Buffer data uploaded in one descent | 45 → 75 MB | → 82 MB | ≤ 35 MB | ≤ 50 MB |
| Context loss | frozen, no message | frozen, no message | message ≤ 100 ms, recovery ≤ 2 s | same |

Real-phone budgets (to confirm on device): after settling, 99th-percentile frame ≤ 41.7 ms in steady-30 mode or ≤ 20.5 ms in 60 fps mode; no valley frame > 250 ms on a second pass; no black frame or context loss in 10 minutes; frame rate after 10 minutes ≥ 85% of frame rate after 1 minute; no more than 3 quality state changes per minute; menu ready ≤ 8 s on 4G.

## 2. Improvement list (all found)

### A. Already fixed upstream (do not redo)
Merge upstream `aa2ac29`, `2df1fd8`, `4346a2a`, `98b213f` first. They cover:
- Resolution change without rebuilding render targets (`Stage.sharpen()`), steady 30 fps mode, warm-up during load (`Stage.warm()`).
- Low tier: no sun rays, no speed blur, smaller bloom chain, grid 64, shorter tree distance, far trees replaced by panoramas (`backdrop.js`), simplified far ground (`chunks.js`).
- Rock LOD (20-tri far shape beyond 60 m instead of 1,280 tris out to 1,300 m), 250 m rock cells.
- One scene walk per frame (`#sift`), separate `distant` scene for cones, shadow caster lists, tree tile checks only after 5 m movement, staggered ridge checks, lift line culling, fixture checks 1/16 per frame, tree band fade changes.
- Gated Powder upload, idle Deform skip.

### B. Remaining improvements (new work)

| Area | Task IDs | Main gain |
| --- | --- | --- |
| Black screens and target leaks | R-01, R-02, R-03, MB-6 | Recover from lost WebGL context; stop rebuilding targets on resize and leaking `shaft` |
| GPU memory by tier | R-04, R-05, R-06, R-07, R-08, R-21 | Cut about 100 MB on Medium and more on High; about 30 MB terrain textures and about 16 MB sign atlas on Low |
| LOD and polygons | LG-01 to LG-13 | Terrain valley ~550k → ≤ 180k/400k, far ring 254 → ≤ 64 meshes, bells 48 → 2 draws, 30–45% fewer near-tree triangles, fewer tree/lift/crowd tris |
| Shadows and culling | CU-01 to CU-05 | Near shadow decimated and caster list; cone shadows ~192k → 20–70k; no per-frame full-scene walks; upload only changed ranges |
| CPU stutter | CU-06, CU-07, S-1, R-16, R-17 | No per-frame allocations; audio automation ~600/s → ~60–100/s; cap physics substeps on slow frames |
| Post/particles/shaders | R-10, R-11, R-18, S-3 | Fewer full-screen passes and point-sprite fill on Low; mediump post; no `high-performance` on phones; cheaper Low sky |
| Tiers and adaptive quality | MB-1, MB-2, MB-3, R-05..R-07 | Tiers change features not only pixels; device probe picks tier; quality steps down features instead of bouncing |
| Mobile lifecycle and UX | MB-4, MB-5, MB-6, MB-7, MB-8, MB-9, S-2, S-5, S-6 | Debounced resize, pause and save in all modes, tier switch without reload or full state restore, diagnostics (`?diag`), load marks, touch/CSS fixes |
| Verification and CI | U-02, V-01, TS tasks | Repeatable `tests/perf-probe.mjs`, tests for tiers/quality, browser cases, CI job, real-phone protocol |
| Data and correctness | S-4, S-7 | Fix terrain quarter culling box; check page weight only after measuring load |

### C. Improvements missed by the first audits (sceptic findings)
- **S-1 Physics sub-step spiral:** physics runs at 120 Hz; after a slow frame the loop can run up to 12 steps in one frame (`sim.js:6`, `main.js:662-670`). This adds CPU exactly on the slowest frames. Cap steps per frame (for example 4, and 2 after a hitch).
- **S-2 Startup time is not measured:** 2.6 MB world data, 2048² textures, 308,740 trees, 180k grove objects, 1800×1433 piste map with per-pixel loop. Add load marks; build map lazily; free grove arrays after tree buffers.
- **S-3 Low sky shader is still heavy:** 3-octave fbm several times per pixel. Add cheaper Low path.
- **S-4 Terrain quarter culling box uses camera height,** so quarters can be culled wrongly at the valley (sky holes). Use real per-level bounds.
- **S-5 Audio lifecycle:** updates run in lobby and pause; `away(false)` resumes even when sound is off; `wake()` can run twice.
- **S-6 Lifecycle gaps:** `visibilitychange` pauses only skiing, not lift rides or lobby, and does not save.
- **S-7 Page weight:** 3.9 MB raw. Measure first; do not change assets without data.

## 3. Execution waves

Each wave must end with `npm test`, the runtime probe, a diff review, and a push to `ilyadusole/alpenlauf`.

### Wave 0 — Merge upstream and lock a baseline (P0)
| ID | Task | Files | Effort | Depends | Acceptance |
| --- | --- | --- | --- | --- | --- |
| U-01 | Merge `upstream/main` (`aa2ac29`..`98b213f`) with `--no-ff`; keep fork extras and history; never force-push | merge only | S | — | Clean merge; 6 test scripts pass including `tests/chunks.mjs`; fork files present; game loads all tiers |
| U-02 | Add repeatable `tests/perf-probe.mjs` and record post-merge baseline (triangles, draws, geometries, programs, GL deletes, buffer bytes, context loss) | new tool | M | U-01 | Baseline JSON saved; repeatable on Low and High |

Upstream merge commands and risk list: [review/plan-upstream.md](review/plan-upstream.md) §1 and §3. After merge, rebuild Graphify and update counts in `GRAPHIFY.md`.

### Wave 1 — Stop black screens and rebuild stutter (P0)
| ID | Task | Files | Effort | Gain | Depends | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| R-01 / MB-6 | WebGL context-loss handling: `preventDefault()`, pause and stop drawing, overlay message, restore by reload with saved position and tier drop (later optional in-place rebuild) | `light.js`, `main.js`, `index.html`, `style.css` | M | Black screen becomes recoverable pause | U-01 | Forced loss shows overlay ≤ 100 ms; recover ≤ 2 s; no draw while lost |
| R-02 | `Stage.size()` disposes `shaft` and skips rebuild when integer size unchanged | `light.js`, `main.js` | S | Stops 0.28–2.1 MB leak per rebuild and reallocation hitch | U-01 | Delete counts match; textures stable after resize |
| R-03 / MB-4 | Debounce resize (150–250 ms); ignore URL-bar-only height changes; `dvh`/`visualViewport` | `main.js`, `style.css` | S | Removes repeated target rebuilds when phone toolbar moves | R-02 | 10 rapid resize events → ≤ 1 rebuild, no target growth |
| MB-4 | Pause and save on `visibilitychange` for ski, ride and lobby; resume sound only if sound is on; save on hide | `main.js`, `audio.js`, `save.js` | S | No lost progress, no background ride | U-01 | Browser tests for hide in ride/lobby/ski pass |
| S-1 | Cap physics substeps per frame (e.g. 4, and 2 after hitching) | `main.js`, `sim.js` | S | Removes CPU spike on slow frames | U-01 | Unit test: 100 ms frame runs ≤ cap steps; run logic stable |

### Wave 2 — Biggest measured polygon and shadow wins (P0/P1)
| ID | Task | Files | Effort | Gain (estimate) | Depends | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| LG-01 | Verify upstream rock LOD; no far rock shadows; optional detail 2 near | `props.js`, `light.js` | S | Rock tris ~710k → ~20–50k main | U-01 | Probe rock tris ≤ ~60k all spots |
| LG-03 | Terrain budget per tier; fix valley growth and culling box (S-4) | `main.js`, `terrain.js`, `chunks.js` | M | Valley terrain ~550k → ≤ 180k Low / ≤ 400k High | U-01, U-02 | Probe per view; no holes in 6 screenshots + village |
| LG-08 / R-09 | Bells as one `InstancedMesh` | `props.js` | S | Draws 48 → 2 | U-01 | Bell pickup works; village draws drop |
| LG-05 | Cap live tree cards on Medium/High (~2.5–3 km); reduce 20% band overlap | `trees.js`, `main.js` | M | 25–35% fewer live card instances | U-01, U-02 | Instance counts per layer lower; no visible pop |
| CU-01 | Shadow caster list, near-map cadence (every 2nd frame or after movement), far refresh distance, no scene traverse | `light.js`, `trees.js`, `props.js`, `lifts.js` | M | One static-scene shadow pass removed; shadow tris −50%+ | U-01, U-02 | Shadow images correct; draws and tick time lower |
| CU-02 / LG-06 | Cone shadow capacity per tier and frustum culling | `trees.js`, `light.js`, `main.js` | S–M | Cone tris 192k max → 20–70k typical | U-01, CU-01 | Cone count ≤ capacity; shadows intact |
| CU-03 | Forest update incremental tile checks (verify upstream; finish any remaining loop) | `trees.js`, `cull.js` | S | No full tile walk per frame | U-01 | Probe tick median lower; tiles present at 30 m/s |
| CU-06 / R-16 | Remove per-frame allocations in camera, weather, skeleton, shadow aim, draw | listed files | S | Fewer GC pauses | U-01 | No `new T.` in frame paths; heap timeline flat |
| CU-07 / R-17 | Throttle audio automation to 10–15 Hz; skip when paused/lobby; fix `away()` | `audio.js` | S | ~600 events/s → ~60–100/s | U-01 | Count ≤ ~12 per parameter per second; sound works |
| R-18 / LG-13 | Post and particle caps: Low no rays pass, cheaper powder shader, smaller point sprites, lower caps | `light.js`, `effects.js`, `main.js` | M | Large fill-rate relief in powder/snow | U-01 | Low draws fewer passes; screenshots reviewed |

### Wave 3 — GPU memory, uploads and remaining LOD (P1)
| ID | Task | Files | Effort | Gain (estimate) | Depends | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| R-05 | No MSAA on Medium; High MSAA only on desktop; touch High capped | `main.js`, `light.js` | S–M | ~17 MB Medium, ~67 MB High saved | U-01 | Target options reported; visual diff OK |
| R-06 | Dig maps: Medium 1024, touch High 1024 | `main.js`, `deform.js` | S | 48 MB on affected devices | U-01 | Dig sizes reported; tracks align |
| R-07 | Tier-aware terrain textures (Low 1024 half-res sets) | `terrain.js`, `main.js`, `world.js` | M | ~30 MB Low | U-01 | Textures lower; day/night/piste screenshots match |
| R-08 | Sign atlas 1024² + lower anisotropy; share tree photo textures, dispose temp materials (R-19) | `props.js`, `trees.js` | S–M | ~16 MB + ~2.8 MB and one startup render | U-01 | Unique texture count lower; signs readable |
| R-04 | Shadow targets: remove or shrink unused colour buffer | `light.js` | M | ~5–25 MB; less clear bandwidth | U-01 | No framebuffer warnings; shadows identical |
| LG-02 | Shared terrain clipmap geometry | `terrain.js` | M | ~18 MB buffers, fewer geometries | U-01 | Geometries after load ≥ 35 lower; terrain identical |
| LG-04 | Merge far-ring meshes into 16–32 buffers or instanced mesh | `terrain.js` | M | Far meshes 254 → ≤ 32 visible | U-01, LG-03 | Horizon seamless; visible count lower |
| LG-07 | Build tree tile instances only for active bands; free grove lists | `trees.js` | S–M | ~15 MB and ~180k JS objects freed | U-01 | Heap lower; forest looks full |
| R-12 / CU-05 | Terrain attribute uploads only on change; lifts/crowd upload only changed range; dynamic usage | `terrain.js`, `lifts.js`, `people.js` | S–M | Removes 41 uploads/frame plus full lift/crowd buffers | U-01 | Uploads near zero when idle/moving small |
| R-13, R-14, R-15 | Skip off-screen lift/crowd/spindrift updates and uploads | `lifts.js`, `people.js`, `effects.js` | S | CPU and bandwidth savings in valley | U-01 | No upload when culled; visuals unchanged |
| R-10, R-11 | `mediump` post on Low/touch; `powerPreference` default on phones; creation-error message | `light.js`, `main.js` | S | Less GPU work/heat on phone | U-01 | Shader compiles; visual diff; attributes reported |
| CU-05 / LG-10 | Lift rope and tower LOD | `lifts.js` | S–M | Fewer rope/ladder tris at distance | U-01 | Lift views checked at 200 m and 800 m |
| LG-11 | Crowd and player skier LOD (simple model beyond ~120–150 m) | `people.js`, `skeleton.js`, `wardrobe.js` | S–M | Crowd tris up to ~100k → ~20–30k; 2 fewer draws | U-01 | Crowd looks right at 50 m and 300 m |

### Wave 4 — Tiers, adaptive quality and UX (P1/P2)
| ID | Task | Files | Effort | Gain | Depends | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| MB-1 | Feature-based tiers: shadow sizes, MSAA, bloom/rays, dig, terrain texture, particle caps, crowd, ratio | `main.js` and subsystems | M | Low really low, Medium/High predictable | U-01 | `tests/tiers.mjs` asserts fields; feature table printed |
| MB-2 | Device detection: pointer, cores, `deviceMemory`, GPU renderer, short frame probe; separate auto and manual tier | `main.js`, `save.js`, `light.js` | M | Fewer phones start on the wrong tier | MB-1 | `chooseTier` unit tests; manual choice not overwritten |
| MB-3 | Feature ladder controller: step down bloom → far shadows → maps/particles → crowd/trees → steady 30 fps; hysteresis; no bounce | `pace.js` or new `quality.js`, `main.js`, `light.js` | M | No resolution oscillation; slow GPU loses cheapest-biggest feature | MB-1, U-01 | `tests/quality.mjs`: 5 min trace ≤ 8 state changes, no cycles |
| MB-5 | Tier change without full reload for live features; full state restore for reload fallback (ski, ride, lobby) | `main.js`, `save.js` | M | No multi-second reload or lost ride | MB-1, MB-3 | Browser test: position and ride restored |
| MB-7 | Diagnostics: `?diag` meter with triangles, draws, geometries, textures, programs, tier, features, context losses; Copy includes header | `meter.js`, `main.js`, `index.html` | S | Real-phone numbers in one paste | U-01 | `?diag` prints report; normal HUD unchanged |
| MB-6 / S-2 | Loading marks and full warm-up verification | `main.js`, `light.js` | S–M | No mid-run compiles; measured load | U-01 | Program count constant from `ready`; load summary exists |
| S-3 | Cheaper Low sky shader (2 octaves, fewer fbm, early-out when clear) | `light.js` | S | Lower fragment cost on Low | U-01 | Screenshots at morning/golden/night OK |
| S-5 | Audio: one `wake()` path, no scheduling in lobby/pause, resume respects sound setting, one-shot node cleanup (R-20) | `audio.js`, `main.js` | S | Battery/CPU | U-01 | Call count test; silent after tab return when sound off |
| MB-8 | Battery option: steady-30 toggle on touch; DPR caps | `main.js`, `light.js`, `index.html` | S | Less heat | MB-1 | Toggle works; DPR capped |
| MB-9 | Touch/UI polish: `overscroll-behavior`, `dvh`, safe areas, 44 px targets, landscape test | `style.css`, `input.js`, `index.html` | S | Stable layout and input | MB-4 | Browser tests portrait/landscape pass |
| R-21 | Check HalfFloat/colour-buffer extension before use; fall back to RGBA8 with warning | `light.js`, `deform.js`, `terrain.js` | S | Avoids silent black output on old GPUs | U-01 | Extensions checked; fallback renders |
| S-7 | Measure page weight and load first; only then consider lazy `far.bin` or compressed build | `world.js`, workflow | S (measure) | Faster start if data shows it | U-02 | Load timings recorded; no asset change without data |

### Wave 5 — Remaining geometry polish (P2)
| ID | Task | Files | Effort | Gain | Depends | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| LG-12 | Near-tree model LOD: 3 bough cards, 2 cards on Low simple, third ultra-simple band | `trees.js`, `main.js` | M | Near-tree tris 30–45% lower | U-01, U-02 | Triangle totals at 25/50/75% lower; close-up screenshots OK |
| LG-09 | Indexed solids and lighter façades; shared `solidMaterial` cache (CU-08) | `solids.js`, `props.js`, `lifts.js` | M–L | 30–50% vertex data on buildings; fewer programmes | U-01 | Vertex counts lower; village/lift views identical |
| CU-04 | Fixtures: smaller share per frame or only after movement | `cull.js` | S | Small CPU saving | U-01 | Tick p95 not worse; no early clipping |
| R-23 | Confirm Deform slump only with loose snow; skip passes when idle | `deform.js` | S | Extra GPU pass saving when idle | U-01 | Zero draw calls when idle |
| R-22 | Optional debug memory summary in console | `meter.js`, `main.js` | S | Faster future debugging | MB-7 | Report exists; no play cost |

### Wave 6 — Verification, CI and rollout
| ID | Task | Acceptance |
| --- | --- | --- |
| V-01 | Run `tests/perf-probe.mjs` after each wave on Low and High; record before/after table in `review/` | Thresholds in §1 met or gaps explained |
| TS-1 | Add `tests/tiers.mjs` and `tests/quality.mjs`; extend `tests/meter.mjs`, `tests/browser.mjs` (resize, tier switch, context loss, diag, hide in ride/lobby) | `npm test` passes; browser suite passes |
| TS-2 | Add CI job for `npm test`, browser tests, perf probe with JSON/screenshot artifacts (hard-fail on console errors, mid-run compiles, context recovery) | Workflow green on fork `main` |
| TS-3 | Real-phone protocol: 1 mid-range Android, 1 recent iPhone, desktop reference; 3 laps, powder, snowfall, ride, 10 min heat run; record meter/diag output | Budgets in §1 recorded as pass/fail |
| V-02 | After each code batch: rebuild Graphify (`dist` skip patch, `.graphifyignore`), update counts in `GRAPHIFY.md`, update audit status docs, commit and push | Graph matches source commit; fork main updated |

## 4. Suggested order (one sequence)

1. **U-01, U-02** — merge upstream, test, baseline probe.
2. **R-01, R-02, R-03, MB-4, S-1** — black screen recovery, resize and target leak, lifecycle, physics step cap.
3. **LG-01, LG-03, LG-05, LG-08, CU-01, CU-02, CU-03, CU-06, CU-07, R-18** — biggest triangle, draw-call and CPU wins.
4. **R-04 to R-08, R-12 to R-17, LG-02, LG-04, LG-06, LG-07, CU-05, LG-10, LG-11, MB-6, S-2, S-3** — memory, uploads, remaining LOD, loading/warm-up, sky.
5. **MB-1, MB-2, MB-3, MB-5, MB-7, MB-8, MB-9, S-5, R-21** — tiers, adaptive quality, diagnostics, UX.
6. **LG-12, LG-09, CU-04, R-22, R-23, S-7** — polish.
7. **V-01, TS-1, TS-2, TS-3, V-02** — full verification, CI, real-phone run, Graphify refresh, push.

## 5. Ownership, dependencies and shared files

- `main.js`, `light.js`, `trees.js`, `terrain.js`, `props.js`, `people.js`, `lifts.js`, `effects.js` are shared by several tasks. Do not run two agents on the same file at once. Order: one owner per file per wave; merge render-target changes before tier feature flags that depend on them.
- Context-loss handling (R-01) is independent of everything except `light.js`/`main.js` lines, so it should land first after the merge.
- Tiers (MB-1) depend on the actual numeric limits from R-05, R-06, R-07, R-18 and LG-03, LG-05. Set the fields early, tune the numbers after the probes.
- Graph files are tracked in the fork. Each code wave must rebuild the graph and push it in a separate commit.

## 6. Risks and rollback

- Upstream merge conflicts: not expected (18 upstream files, none fork-only); if present, keep fork extras and never force-push.
- Visual regressions from lower MSAA, 1024 maps, 1024 textures, cheaper sky/bloom or fewer tree cards: compare screenshots for day/night/powder/village before accepting each visual change. Feature flags make rollback one constant change.
- Context restore by reload loses non-ski state until MB-5; acceptable for first fix, improved in MB-5.
- Warm-up adds load time; keep cover until done and measure.
- Touch High capped by default could surprise power users; keep manual override with warning.
- All software-WebGL numbers are relative. Do not claim real-phone FPS or heat gains until TS-3 runs on real phones.

## 7. What is still unknown

- Real phone GPU frame rate, memory, heat and throttling, and real context-loss rate.
- Exact post-merge baseline: upstream changes Low constants, so probe numbers must be re-recorded before judging later tasks.
- How much of the Medium/High tree horizon and 256 far-ring meshes can be removed without visible seams.
- Whether HalfFloat MSAA is supported on the target phones and whether removing it is visually acceptable.
