# Runtime audit — Alpenlauf mobile slowdown and black screens

Date: 2026-12-28. Source: working tree copy of `jonsole/alpenlauf` commit `07b645a3` (`dist/`). No source or graph files were changed.

## Setup and limits

- Headless Chromium (`chrome-headless-shell` 153 via Playwright 1.63) with **SwiftShader** (software WebGL 2, ANGLE). This was the only browser available in the sandbox; system GL libraries were unpacked into `/tmp/pwlibs`.
- Mobile emulation: viewport 390×844, DPR 2, `isMobile`, `hasTouch`, Pixel 7 user agent.
- Real-time loop runs used `?graphics=low` with CPU throttling 1× and `?still&graphics=low` / `?still&graphics=high` with manual `lauftal.tick(1/60, n)` for deterministic frame inspection.
- **Absolute FPS is not meaningful here.** SwiftShader is a software rasteriser; it rendered the full game at about 0.5–2 fps. The useful numbers are renderer statistics (draw calls, triangles, GPU resource counts, shader programs), screen brightness samples, and events (context loss, console errors). Real phone GPU frame rate was not measurable.

Scripts and raw output are in `/tmp/pw/` (`audit.mjs`, `still.mjs`, `loss.mjs`, `out-low1.json`, `still-low2.json`, `still-high2.json`). All servers, browsers and processes were stopped.

## 1. Real-time loop, `?graphics=low`, mobile DPR 2, no CPU throttle

| Phase | rAF avg | Draw calls | Triangles | Geometries | Textures | Programs | JS heap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Lobby → start of run | 563 ms | 196 | 443,392 | 427 | 33 | 33 | 307 MB |
| Skiing slowly | 662–888 ms | 179–180 | 328k–359k | 428–431 | 33 | 34–35 | 307 MB |
| Mid-run teleport (Sonnenweg) | 978 ms | 226 | 375,056 | 610 | 33 | 35 | 307 MB |
| Low run / descent samples | 1,199–1,283 ms | 126–144 | 258k–362k | 620–622 | 33 | 35 | 307 MB |

- Canvas size at low tier, DPR 2: **504×1090** (about 0.55 MP).
- **Geometry count rose 427 → 622 (+46%)** within the session as new parts of the world came into view. Texture count stayed at 33.
- **Shader programs rose 33 → 35** during play: two new shader compilations happened after the first frame. On a phone these cause visible hitches.
- No console errors, no page errors, and no `webglcontextlost` events in this session.
- Screenshots timed out (>30 s) while the real loop was running under SwiftShader, so brightness could not be sampled in real time mode.

## 2. Deterministic descent, longest run (`Sonnenweg`, 3,252 m, 994 m drop), DPR 2

Each point: place skier at 2%, 25%, 50%, 75%, 90%, 98% of the run, run 30 fixed ticks, then capture renderer info and a JPEG screenshot and measure mean brightness (0–255).

### Low tier (canvas 504×1090)

| Run position | Height (m) | Draw calls | Triangles | Geometries | Programs | Mean brightness | Dark pixels | Context lost |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2% | 987 | 154 | 397,900 | 247 | 33 | 184.2 | 0% | 0 |
| 25% | 782 | 208 | 482,194 | 383 | 34 | 204.5 | 0% | 0 |
| 50% | 528 | 246 | 473,760 | 444 | 34 | 202.0 | 0% | 0 |
| 75% | 259 | 204 | 386,584 | 467 | 34 | 191.4 | 0% | 0 |
| 90% | 57 | 253 | **624,444** | 481 | 34 | 207.1 | 0% | 0 |
| 98% (valley) | 4 | 194 | 571,134 | **487** | 34 | 198.4 | 0% | 0 |

Manual tick cost at mid-run: median 4.4 ms, p95 11.6 ms, max 43.2 ms.

### High tier (canvas 780×1688, 1.32 MP)

| Run position | Draw calls | Triangles | Geometries | Programs | Mean brightness | Dark pixels | Context lost |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2% | 154 | 808,924 | 251 | 32 | 183.9 | 0% | 0 |
| 25% | 232 | 1,088,896 | 406 | 34 | 201.6 | 0% | 0 |
| 50% | 278 | 1,027,324 | 479 | 34 | 201.2 | 0% | 0 |
| 75% | 235 | 983,872 | 508 | 34 | 193.8 | 0.1% | 0 |
| 90% | 275 | **1,237,204** | 527 | 34 | 207.7 | 0% | 0 |
| 98% (valley) | 206 | 927,260 | **534** | 34 | 198.2 | 0% | 0 |

Manual tick cost at mid-run: median 8.3 ms, p95 14.2 ms, max 21 ms.

### What the descent data shows

- The **valley is the heaviest part of the run** in raw geometry: about **624k triangles on low** and **1.24M triangles on high** at 90% of the run, up from 398k / 809k at the top (low +57%, high +53%).
- Draw calls rise from 154 at the top to 204–278 lower down (+32% to +80%) and peak at 90%.
- GPU geometry count climbs from **247 to 487 (low)** and **251 to 534 (high)** during one descent. The game uploads more than 230 new geometries on the way to the village. This is the opposite of normal distance culling and points to a streaming or LOD policy that adds detail near the valley.
- One extra shader program compiles after the start (33→34 low, 32→34 high) during the same descent, which can hitch on a phone.
- **No black frames were produced in these paths.** Brightness stayed at 184–208 of 255 with 0% dark pixels at all six points, and no WebGL context loss occurred. The black screens reported on mobile were therefore not reproduced by the world or camera alone in this environment.

## 3. WebGL context-loss test

After forcing `WEBGL_lose_context.loseContext()` mid-run on `?still&graphics=low`:

- `webglcontextlost` fired; `gl.isContextLost()` was `true`.
- The game has **no context-loss handling**: `document.body` stayed `"touch ready"`, the HUD stayed as it was, no message or pause appeared, and the game kept calling `lauftal.tick()` on the lost context.
- While lost, the canvas does not update. Screenshot brightness was 161 (stale/frozen image), then the context stayed lost until `restoreContext()` was called.
- After `restoreContext()`, rendering recovered in this test: `webglcontextrestored` fired, the next tick drew 231 calls / 384,164 triangles and the screenshot returned to 202.7 brightness.
- No console or page errors were logged on loss or restore.

## 4. What could not be verified

- Real phone GPU frame rate, GPU memory, thermals and true context-loss frequency. SwiftShader cannot stand in for a phone GPU, and GPU memory is not visible from WebGL.
- Whether the black screen on the phone is permanent or transient after context restore on a real device.
- Memory pressure from large render targets, MSAA and shadow maps (covered by the render and mobile code audits, not measurable here).
- Playwright screenshots during the real-time loop; only the `?still` path allowed screenshots.

## Bottom line for runtime

The runtime data supports two separate causes of the mobile problem:

1. **Slowdown and stutter on descent:** the game adds more geometries and triangles as the skier nears the valley (roughly 1.5× the triangle count of the summit and 230+ new geometry uploads in one run, worst on medium/high), plus at least one shader compile during play. This matches the reported "framerate decreases as you descend".
2. **Black screens:** the game does not listen for `webglcontextlost`/`webglcontextrestored` and keeps running on a lost context with no message. A mobile GPU that drops the context under memory/GPU load would show a black or frozen canvas. Exactly this failure was not reproduced on the normal descent in software WebGL; it is consistent with the missing handler plus the heavy GPU allocations found in the render audit.
