# GPU/CPU render audit — Alpenlauf (mobile)

Scope: static audit of `dist/src` at commit `07b645a3` (the fork's `main` before this report). Files read: `main.js`, `light.js`, `terrain.js`, `deform.js`, `effects.js`, `camera.js`, `weather.js`, `props.js`, `lifts.js`, `trees.js` (for caster/tile cost), `people.js` (Crowd), `pace.js`, `audio.js`, `cull.js`, `grid.js`.
Method: code inspection and arithmetic from the constants in the code. No device or browser profiling was done in this audit. Numbers marked "approx." are estimates from render-target sizes and loop counts, not measurements.

## Executive summary

The mobile stutter and the black screen on the way down to the valley fit one pattern:

1. The frame cost is already high at the lowest tier (many fullscreen passes, a very heavy snow shader, two shadow maps, 41 terrain draws, lots of transparent overdraw).
2. When frames get slow, the only lever (`Pace`) changes the canvas resolution. Each change destroys and recreates every render target, leaks one target (`shaft`), and causes a visible hitch. This repeats up and down.
3. Medium and High tiers allocate far more GPU memory than a phone comfortably allows (multisampled HalfFloat main target, two 2048² HalfFloat dig maps, two 2048² shadow maps, fixed 2048² terrain textures). When the browser drops the WebGL context, the game has no `webglcontextlost` handler, so the canvas stays black.
4. Descending into the valley increases visible trees, tiles, props, lifts and crowd at the same time, so pressure peaks there. First-use shader compiles and texture uploads add extra stalls at the same place.

## P0 — Findings that can cause black screens and the worst stutters

### P0-1. No WebGL context-loss handling, with a large GPU memory footprint (black screen)

- Evidence: no `webglcontextlost` / `webglcontextrestored` / `isContextLost` anywhere in `dist/src` or `dist/index.html` (grep returned nothing). The canvas is created with `alpha: false` (`light.js:245`), so a lost context shows as a black or frozen canvas. `requestAnimationFrame` keeps running (`main.js:766-779`).
- Evidence of memory pressure (approx., low tier / medium / high):
  - Terrain textures are fixed regardless of tier: `uHeight` 2048² Float R = 16 MiB (`terrain.js:444`, `N = GRID*2` in `world.js:8`, `grid.js:2`); `uSlope` 2048² RG HalfFloat + mips + anisotropy 4 ≈ 21 MiB (`terrain.js:501-504`); `uEdge` 1024² Float RG = 8 MiB; `uSurface`, `uShade`, `uLampMap` 4 MiB each (`terrain.js:454-471`). Fixed cost ≈ 55–65 MiB before any render target.
  - Dig maps: `new T.WebGLRenderTarget(pixels, pixels, { type: HalfFloatType })` with no `format`, so RGBA16F = 8 B/px (`deform.js:15`). `quality.dig` is 1024 on low (2 × 8 = 16 MiB) and 2048 on medium/high (2 × 32 = 64 MiB). `Slump` adds a small target (`deform.js:138`).
  - Main target is RGBA16F with MSAA: `new T.WebGLRenderTarget(W, H, { type: HalfFloatType, samples: q.samples })` (`light.js:333`). `samples` is 2 on medium and 4 on high (`main.js:12-13`). At high's 4.2 Mpx cap: 34 MiB resolved texture plus a 4× multisampled colour buffer ≈ 134 MiB extra.
  - Shadow maps: near `quality.close[0]` (768 low, 2048 medium/high), far `quality.shadow` (1024 low, 2048 medium/high) (`main.js:8-13`, `light.js:257-258`). Each target also allocates a default RGBA8 colour buffer that is never read (`light.js:176-177`).
  - Bloom chain + shaft: `light.js:336-337`. Low uses `from = 2` (5 targets) ≈ 2–3 MiB; medium/high use 6 targets ≈ 11–22 MiB plus 1–2 MiB shaft.
  - Tree photo atlases (colour + shape, mipmapped) ≈ 8–9 MiB (`trees.js:269-345`).
  - Rough GPU total: low ≈ 100–120 MiB; medium ≈ 230–300 MiB; high ≈ 350–500 MiB. Phones often lose the context well below this under memory pressure.
- Why the valley: more tree tiles, props, lifts and crowd become visible there, so memory and fragment load peak exactly on the descent. The tier can also be forced to medium/high with `?graphics=` or a saved tier (`main.js:32`), and `Pace` can later raise `quality.pixels` again.
- Risk: loss of context = black screen until reload. There is no restore path.
- Suggested fix: add `webglcontextlost` (preventDefault) and `webglcontextrestored` (rebuild targets/materials, or show a clear "reload" overlay); drop MSAA on HalfFloat for mobile; use RGBA16F or R16F only where needed; make dig maps tier-dependent (512 low, 1024 medium, 2048 high) or RG/RG16F; drop shadow-map colour buffers (`depthBuffer` only, no colour use); allow texture sizes below 2048 on low; warm the renderer and compile shaders before gameplay.

### P0-2. Adaptive resolution recreates every render target, leaks `shaft`, and oscillates

- Evidence: `loop()` calls `size()` whenever `pace.frame(ms)` returns true (`main.js:775-778`). `size()` calls `this.main?.dispose()`, disposes `chain`, then allocates a new `main`, new `chain` and a new `this.shaft` (`light.js:324-337`). `this.shaft` is never disposed, so each change leaks a `W/4 × H/4` HalfFloat target. Each change also resizes the mini-map canvas (`main.js:105`).
- Evidence: `Pace.frame` ignores every frame over 250 ms (`pace.js:21`), so the biggest hitches never trigger a response. It only lowers the pixel budget; the lower bound is 0.3 Mpx (`main.js:8`, `least: 3e5`). If lowering pixels does not help twice (`failed >= 2`), it sets `hold = 20000` and goes back to the old, higher resolution anyway (`pace.js:34-43`). If the bottleneck is fill rate, the loop can raise pixels again after 20 s, stutter, lower again — a sawtooth.
- Evidence: `window.resize` also calls `size()` directly (`main.js:101-103`). Mobile browsers change `innerHeight` whenever the address bar shows or hides, so scrolling/toolbars can reallocate all targets mid-run.
- Result: visible stutter each time, a leak that grows with every change, and resolution that never stays at a useful minimum. On a phone where `Pace` starts at `quality.pixels = min(tier, first...)` (`main.js:74`), low begins at 0.55 Mpx.
- Suggested fix: debounce resize; reuse/upscale targets instead of disposing; dispose `shaft` too; do not count a stalled frame as steady state (feed hitches into a moving average); make the lower bound depend on device (e.g. allow 0.15 Mpx on touch); when the fill-rate lever fails, lower a real quality tier (shadows off, bloom off, trees fewer) instead of bouncing resolution; keep the resolution from automatically rising while on battery/power-save.

### P0-3. Shadow rendering is paid every frame and draws far more than the camera sees

- Evidence: `Stage.draw` calls `this.#shadows(focus)` every frame (`light.js:381`). The near map is re-aimed and re-rendered every frame; the far map every time the focus moved 30 m (`light.js:340-346`) — at 20–30 m/s that is about every 1–1.5 s.
- Evidence: `#shadows` traverses the whole scene and hides every visible mesh by mutating `visible`/`material`, builds `hidden` with an array per object each frame, then restores everything (`light.js:348-363`). That is O(scene objects) JS work plus allocations twice per frame.
- Evidence: tree model meshes cast shadows with `instanceCount = m.all` in any non-main camera (`trees.js:446`): all gathered trees in the list, including trees behind the camera (rooms: 700 full + 2200 simple per kind; `trees.js:438`). The far pass draws up to 16,000 cone instances (`trees.js:454-460`). Fixtures and lifts are also casters (`props.js:281`, `lifts.js:357`).
- Why the valley: the valley is the densest area (village houses, lifts, crowd, trees), so both shadow passes get more triangles right where the main pass is already slowest.
- Suggested fix: render the near shadow map at half rate or only when the sun/shadow camera moved or a caster moved (most casters are static); add an update interval for the near map; skip the scene-wide hide/show by using layers or per-pass render lists; cull tree shadow instances with the shadow frustum instead of `m.all`; reduce the cone budget on low; remove the unused colour attachment.

## P1 — High per-frame GPU cost

### P1-1. Post-processing chain: 13–15 fullscreen passes per frame

- Evidence: `#post` defines bright (4 taps), down (5 taps), up (12 taps), rays (26 taps), final (up to 6 taps for speed blur + 3 reads) (`light.js:287-318`). `draw` runs: scene → bright → 5–6 downs → rays → 5–6 ups → final (`light.js:375-397`). Low (lite) still runs bright + 5 downs + rays + 5 ups + final = 13 passes. Medium/high = 15.
- Evidence: rays loop 26 texture samples at quarter resolution for every pixel (`light.js:299`); speed blur adds 6 scene taps at speed (`light.js:306`); all passes use HalfFloat targets (`light.js:333-337`).
- Impact: on mobile GPUs these are pure bandwidth passes at up to 0.55 Mpx (low) / 2.1 Mpx (medium) / 4.2 Mpx (high). The sky, terrain, snow and post stack all compete for the same fill rate.
- Suggested fix: on low/touch, replace bloom+rays+speed blur with a single tonemap pass (or bloom at 1/8 res with 2 mips); make rays a tier option; drop HalfFloat on the final chain where 8-bit is enough; allow turning the whole post stack off in the low tier.

### P1-2. Sky and terrain fragment shaders are expensive at full internal resolution

- Evidence: sky `fbm` has `OCTAVES` 5 (3 with LITE) and is called for cirrus (including a nested `fbm`) and twice for the cloud deck (`light.js:201-226`), i.e. 4 fbm evaluations per sky pixel (≈12–20 `vnoise` calls). It is drawn last, so early depth test helps where terrain covers it, but the upper screen is sky.
- Evidence: terrain fragment (`terrain.js:145-363`): samples `uSurface`, `uShade`, `uSlope`, `uRelief` up to 3×, `uNearDig`, `uFarDig` (1 + 4 more when the far-dig path is taken), `uShadowNear`/`uShadowFar` with 2 taps in LITE or 5 taps each otherwise (`light.js:66-96`), `uLampMap` in `lampLight` (`light.js:113-125`), plus `crystals()` (two hash-based layers, only under `GRAINS`), multiple `vnoise` calls for snow/piste/forest/rock and `haze()` per fragment. `sunlight` reads the shade map first and early-outs only when fully shadowed (`light.js:81-84`).
- Evidence: terrain geometry is 41 separate clipmap meshes on every tier (1 ring + 4 quarters × levels; `terrain.js:479-492`; `levels: 11` in `main.js:8-13`). Vertex shader `smoothHeight` does a 4×4 `texelFetch` of the 2048² height map per vertex (`terrain.js:34-42`). `terrain.update` updates `needsUpdate` on every part every frame (`terrain.js:676-694`).
- Evidence: the far ring is up to 256 separate meshes (`terrain.js:615-636`) with their own material; all are visible/eligible in the valley view.
- Suggested fix: provide a real LITE terrain shader (single shadow tap or none, no crystals, simplified forest/rock, fewer noise layers); halve terrain internal resolution on low; merge clipmap quarters where possible and skip empty parts; only mark `aLevel` dirty when snapped centres change; reduce the far-ring mesh count.

### P1-3. Transparent overdraw is worst exactly in powder, snow and the valley

- Evidence: `Powder` point sprites are clamped up to 420 px (`effects.js:45-57`) and each fragment runs `CLOUD_LIGHT` (shade texture + `lampLight` with a texture read) plus 3 `vnoise` octaves for clouds, with `depthWrite: false`, `transparent: true`, renderOrder 8 (`effects.js:60-96`). `deep()` can spawn up to hundreds of clouds and grains per frame (`effects.js:127-158`). `Powder.update` iterates all 2,200 / 3,800 / 5,000 particles every frame and re-uploads both full attribute arrays (`effects.js:194-227`).
- Evidence: `Snowfall` draws up to 5,000 / 11,000 / 20,000 points (`main.js:8-13`, `effects.js:229-266`), `Spindrift` 34–90 quads with 6 `w.ground()` calls each per frame (`effects.js:278-310`), `Smoke` static points with `vnoise` per fragment, plus signs, tree tiles with alpha-test, and transparent rails/lift glass. All are `depthWrite: false` and rendered back-to-front only by `renderOrder`.
- Impact: large additive/alpha point sprites close to the camera saturate mobile fill rate during powder runs and snowfall; this is the classic "fine on the piste, drops to single digits in powder/valley" profile.
- Suggested fix: on low/touch reduce max point size (e.g. 160–220 px), lower powder/flake counts and cloud lifetime, use a cheaper cloud fragment (no shadow/lamp lookup, 1–2 noise octaves), skip `Powder.update` and uploads when no particle is alive, and cap particles spawned per frame.

### P1-4. First-use shader compiles and texture uploads happen on the descent

- Evidence: no `renderer.compile` or warm-up pass. Materials are compiled lazily on first draw. Terrain has 2 materials (`terrain.js:477-481`), the far ring 1, trees 2 sets × 5 kinds + 4 tile-layer materials (`trees.js:431-483`), solids/props/lifts create several `solidMaterial` variants (`solids.js:194-208`), sky 1, post 5, shadow depth materials (`lifts.js:354`), plus deform/slump materials (`deform.js:34-120`). `Forest.#tiles` also renders photo atlases through `renderer.render` during construction (`trees.js:270-320`).
- Impact: entering the valley for the first time in a session compiles several programs and uploads new textures on the main thread; each is a multi-frame stall. On mobile drivers, shader compile is much slower than desktop.
- Suggested fix: call `renderer.compile(scene, camera)` after setup and after `lighten()`; show a loading step; pre-render one frame of every material (including shadow depth and post) before hiding the loading cover; reuse shared material instances instead of per-call `solidMaterial`.

## P2 — CPU cost, allocations and smaller issues

### P2-1. Per-frame CPU loops and uploads that grow with the valley

- `lifts.update` iterates every carrier on all 9 lines every frame, computing `carrierAt` + `loopPoint` and a frustum test per carrier, then marks full `instanceMatrix` buffers dirty (`lifts.js:388-421`). No distance skip before the per-carrier math beyond a constant 260 / 2600 m cutoff.
- `crowd.update` runs `onRun` up to 3× and `world.height` up to 2× for each near skier every frame (`people.js:135-168`), and `world.deck`/`height` are nontrivial terrain lookups.
- `forest.update` runs every frame, checks 12 tiles through `ridges.hide` (ray-march over 32 m squares, `cull.js:22-38`), and runs `#sort` whenever the camera moved 3 m or turned 0.06 rad — during a fast descent, that is most frames (`trees.js:554-597`). `#sort` walks up to 700 + 2200 instances per kind. `#gather` re-scans `world.near` in a 345 m radius every 6 m of travel (`trees.js:599-621`), i.e. every ~0.3–0.5 s at speed — a periodic hitch.
- `fixtures.update` (called every frame) ray-marches fixtures and updates draw ranges (`main.js:749`, `cull.js:74-96`).
- `props.update` touches every bell individually with a separate mesh and distance check (`props.js:564-571`); bells are individual meshes, so each visible bell is its own draw call.
- `deform.update` runs `near.draw`, `far.draw` and, while `loose > 0`, `Slump.run` with up to 2 extra render passes (`deform.js:211-233`, `deform.js:185-196`). Grooves call `far.add` and `near.add` per ski per frame plus `centre` wipes.
- Suggested fix: in lifts, compute positions only for lines near the camera and use a cheap distance/line cull before `carrierAt`; in crowd, skip skiers farther than a few hundred metres cheaply; in trees, stagger `#sort`/`#gather` across frames and cache ridge results longer; batch bells into one instanced mesh; only run the slump when tracks exist.

### P2-2. Per-frame allocations (GC pressure)

- `ShadowMap.aim`: `centre.clone().applyMatrix4(cam.matrixWorld.clone().invert())` allocates 2 matrices + 1 vector every frame (`light.js:189`). `Stage.draw`: `U.uSunDir.value.clone().multiplyScalar(1000)...` + `cam.getWorldDirection(new T.Vector3())` every frame (`light.js:385`).
- `camera.js`: `new T.Vector3` for `want`/`look` in `ski`, `ride`, `fly` every frame (`camera.js:66-125`), and a `new T.Vector3` inside the `#outside` loop (`camera.js:34-38`).
- `Weather.light`: `to()` creates new arrays via `b.map(...)` for every colour key every frame (`weather.js:82`), plus `U` vector `.set(...array.map(...))` allocations (`weather.js:84-96`).
- `Stage.#shadows`: `hidden` array of `[mesh, material]` pairs for every visible object every frame (`light.js:348-357`).
- `main.js`: `Object.assign(view, p, {...})` each ski frame (`main.js:687`), `measure` allocates `words()` arrays when the meter is on.
- Suggested fix: keep scratch `Matrix4`/`Vector3` objects; reuse arrays in `Weather.light`; avoid per-frame pair arrays in shadow toggling.

### P2-3. Audio automation every frame

- `Sound.update` runs 10 `setTargetAtTime` calls per frame on 5 layers (`audio.js:53-68`). On mobile Web Audio this can accumulate automation events and add main-thread work. Throttle to ~10–15 Hz or only update when the value changes materially.

### P2-4. Minor encoding and throughput observations

- Shadow targets allocate an unused RGBA8 colour surface on top of the depth texture (`light.js:176-177`).
- `Snowfall` uses `SHADOW.replaceAll('gl_FragCoord', 'vec4(0.0)')` in the vertex shader (`effects.js:236`) — harmless, but it pulls shadow-map declarations into a vertex shader where the lighting is recomputed per vertex; `vLit` therefore loses shadow sampling.
- `Spindrift.update` calls `w.ground` 6 times per instance per frame; the two side heights change only when the particle respawns or moves, so they can be cached and only updated on spawn.
- `terrain.update` and `lifts.update` run before `Stage.draw` updates camera matrices used in tree sorting (previous frame's camera), which can make culling slightly conservative/laggy at high speed — not a crash.

## What to measure next (on a real phone)

1. Enable the in-game meter (pause menu → Frames, or `?` no flag needed: toggle in pause menu, or press F); copy numbers at three points: top of a piste, mid-descent, entering the valley. Compare `fps`, `slowest ms`, `game ms`, `sharpness %`, triangles and draw calls.
2. Log `renderer.info.memory` (geometries, textures, and programs) and `stage.renderer.info.render.calls` each second into the page, then read them via remote debugging (Chrome `chrome://inspect`, Safari Web Inspector).
3. Listen for `webglcontextlost` on `#view` and log it; if it fires during the descent, P0-1 is confirmed.
4. Check Android `chrome://gpu` / Safari feature flags for `EXT_color_buffer_float`, `EXT_color_buffer_half_float` and multisampled renderbuffer support. If HalfFloat MSAA is unsupported, three may log framebuffer-incomplete errors and render black.
5. Try `?graphics=low` on the phone as a baseline; if low still stutters in the valley, P1-2/P1-3 are the main suspects; if only medium/high black-screen, P0-1 is confirmed.
