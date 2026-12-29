# GPU and CPU resource audit — Alpenlauf (mobile focus)

Scope: `dist/src` of `jonsole/alpenlauf` at the base of this fork (`07b645a3`). Static review of every file listed in the assignment; no browser profiling was done in this audit, so byte and upload figures are arithmetic from the constants in the code, not GPU-driver measurements. No source or other review files were changed.

Verdict: there are very few true per-frame leaks, but there are three real leak/churn paths and a lot of permanently allocated GPU memory that is larger than a phone needs. Only **3 `dispose()` calls exist in the whole game** (`light.js:329-330`, `people.js:27`). Everything created at start-up lives until the page closes (acceptable for a single-page game), but one render target is leaked on every resize/auto-quality change, and the largest allocations are never reduced on Low.

## 1. Leaks and churn

### P0-1. `Stage.size()` leaks `shaft` and rebuilds every render target on each resize / Pace step

- Evidence: `light.js:320-338`. `size()` disposes `this.main` (line 329) and every target in `this.chain` (line 330), then creates a new `main` (333), a new `chain` (336) and a new `shaft` (337). **`this.shaft` is never disposed before being replaced.**
- `size()` is called from `main.js:105-110` on every `resize` event (no debounce; mobile address-bar show/hide fires it) and from the auto-sharpness loop at `main.js:774-778` whenever `Pace` changes `quality.pixels` (`pace.js:34-55`, every ~600 ms of slow frames; it also jumps back up after a failed downscale).
- Leak per change: `shaft` is a HalfFloat RGBA target (8 B/px) at `W/4 × H/4`, i.e. `W*H/2` bytes where `W*H` is the internal canvas pixels.
  - Low start (0.55 Mpx): ~0.28 MB per change.
  - Medium (2.1 Mpx): ~1.05 MB per change.
  - High (4.2 Mpx): ~2.1 MB per change.
  `Pace` can trigger this repeatedly in one run; the un-freed texture stays in the WebGL context until context loss/page close.
- Each call also deallocates and reallocates ~7–8 GPU targets (`main` + 5–6 `chain` + `shaft`) and the drawing buffer, which is the visible hitch and a memory-pressure spike on phones.
- Fix: dispose `this.shaft` too; better, keep targets and only resize when the integer pixel size actually changes, or change the viewport inside existing targets; debounce `resize`; rate-limit auto changes.

### P0-2. No WebGL context-loss path, so lost resources are never rebuilt

- No `webglcontextlost`/`webglcontextrestored` listener anywhere in `dist/src` or `dist/index.html` (grep empty); context created at `light.js:245`. Every target, texture, buffer and program above is lost together when the phone drops the context, and the game has no rebuild/reload path. (Also reported in the earlier graphics audit.)

### P1-1. Start-up-only resources that are never disposed (one-time, fixed cost)

All of these are created once and intentionally or accidentally kept for the page lifetime. They are not growing leaks, but they are part of the fixed footprint and must be rebuilt if a context-restore path is added.

| Resource | Where | Approx. GPU memory |
| --- | --- | --- |
| `shaft` per `size()` | `light.js:337` | leaked, see P0-1 |
| Tree photo targets, 8 in total: `one` 1280×512 ×2, `few` 640×256 ×2, `many` ×2 layers ×2 | `trees.js:269-345`, called 4× from `#tiles` (`trees.js:475`) | ~14 MB with mips |
| Sign atlas CanvasTexture 2048², mipmapped, anisotropy 8 | `props.js:216-218, 257-263` | ~21 MB + 16 MB CPU canvas |
| Bough CanvasTexture 1024×512, mips, anisotropy 4 | `trees.js:416-428` | ~2.7 MB + 2 MB CPU canvas |
| Terrain textures: height 2048² R32F (16.8 MB), slope 2048² RG16F + mips (22.4 MB), edge 1024² RG32F (8.4 MB), surface/shade/lamp 1024² RGBA8 (4.2 MB each), relief 512² + mips, rock texture, farSun 512² R8 | `terrain.js:391-435, 444-471, 499-504, 589, 593` | ~60–63 MB, **identical on Low, Medium and High** |
| Dig maps 2 × `dig²` RGBA16F, plus Slump target | `deform.js:15, 138` | Low 17.4 MB; Medium/High 69.5 MB |
| Shadow maps: 2 targets with depth texture **and an unused RGBA8 colour buffer** | `light.js:176-177, 257-258` | unused colour: 6.6 MB Low, 33.6 MB Medium/High |
| Main HDR target + chain + shaft | `light.js:333-337` | Low ~5 MB; Medium 16.8 MB + 2× MSAA ≈ 34 MB + chain 5.6 MB; High 33.6 MB + 4× MSAA ≈ 134 MB + chain 11.2 MB |
| Tree tile attributes (`one` layer covers all 308,740 trees × 32 B) | `trees.js:495-506` | ~10 MB |
| Far terrain tiles, up to 256 separate geometries | `terrain.js:615-636` | uploaded lazily on first view |
| Piste map canvases: offscreen `chart` + on-screen `#chart`, 1800×1433 each | `map.js:12-16`, `main.js:405-408` | ~20.6 MB CPU RAM |

### P2. Non-leaks worth noting

- `Skier.dress()` correctly disposes the old geometry (`people.js:27`); only the current outfit geometry is kept.
- Tree `photograph()` creates 4 × 10 temporary `ShaderMaterial`s, temporary `BufferGeometry` wrappers and scene meshes that are never disposed (`trees.js:279-312`); one-time at load, small GPU cost because attributes/index are shared with the model geometries.
- Listeners (`main.js:110, 566-573`, `input.js:15-71`) and the single `requestAnimationFrame` loop (`main.js:766-779`) are never removed, but the game has no teardown route and a tier change reloads the page (`main.js:552-559`), so they do not accumulate. If `start()` were ever called twice, input listeners would duplicate.
- Audio: one `AudioContext` is created (`audio.js:13-41`); both first-gesture listeners call `wake()`, and the second call only resumes. One-shot `#tone`/`#puff` nodes stop on schedule but are never `disconnect()`ed; modern browsers free stopped nodes, so this is minor. `wake()` resumes even when sound is switched off if `ac` already exists (`audio.js:11`).
- `Forest.#sort` allocates a `late` array per model per sort (`trees.js:585-596`) and `Stage.#shadows` allocates `hidden`/`shown` arrays every frame (`light.js:348-357`); GC churn, not a leak.

## 2. Unnecessary per-frame uploads and work

| Item | Evidence | Cost |
| --- | --- | --- |
| Powder uploads both full attribute buffers every frame | `effects.js:125-154` (line 153) | 28 B/particle: Low 2200 → **62 KB/frame**, Medium 106 KB/frame, High 140 KB/frame (≈3.7–8.4 MB/s at 60 fps), even when no particle is alive |
| Spindrift uploads all three attributes every visible frame | `effects.js:187-215` (line 213) | 34–90 instances × ~40 B, small but avoidable |
| Terrain marks all 41 clipmap parts dirty every frame | `terrain.js:676-695` (line 695) | 41 buffer uploads/frame; `aLevel` only changes when snapped centres change |
| Lifts mark full `instanceMatrix` dirty for every visible line part | `lifts.js:388-418` (line 417) | uploads whole capacity (64 B/instance for near, far, bubble, riders) every frame even when only some indices moved; also recomputes every carrier on every line each frame |
| Crowd uploads full instance matrix + tint every frame | `people.js:125-168` (line 167) | up to 60–160 × (64+12) B/frame |
| Forest re-sorts and re-uploads model instances when moved 3 m / turned 0.06 rad | `trees.js:576-597` | near every frame while skiing; count × 32 B per model, 10 models |
| Forest re-gathers 345 m radius every 6 m and uploads cones | `trees.js:599-620` | up to 3,021 trees at mid-descent; ~97 KB per gather every ~0.3 s at speed |
| Shadow maps: near redrawn every frame, far every 30 m; every visible scene object hidden and restored twice a frame | `light.js:340-381` | ~2,500 object visits + pair arrays/frame; cone instancing up to 16,000 casters |
| Deform draws both stamp maps every frame | `deform.js:211-233` | GPU passes even with zero stamps (early return only skips upload, not `near.draw`/`far.draw` calls) |
| Weather allocates ~14 arrays per frame | `weather.js:82-96` | GC churn |
| Camera/skeleton/light allocate vectors and matrices per frame | `light.js:189, 385`; `camera.js:79, 89`; `skeleton.js:149, 182, 227-236` (13 `new T.Vector3`/`Matrix4` in skeleton alone) | GC churn |
| Audio schedules ~11 `setTargetAtTime` per frame | `audio.js:53-71` | main/audio-thread work even when values barely change |

## 3. Unnecessary allocations and quality-independent costs

- **Unused shadow colour buffers:** both `ShadowMap` targets allocate the default RGBA8 colour plane (`light.js:176-177`) but only `depthTexture` is sampled (`light.js:180-185`). 6.6 MB (Low) / 33.6 MB (Medium, High) wasted.
- **MSAA on HalfFloat main target:** `samples: 2` on Medium and `4` on High (`main.js:28-29`, `light.js:333`). With RGBA16F at 4.2 Mpx, the 4× multisample storage alone is ~134 MB plus the 33.6 MB resolved texture — by far the largest single GPU cost and a prime suspect for mobile context loss.
- **Dig maps at 2048² on Medium and High:** `main.js:28-29`, `deform.js:15` — 64 MB for snow tracks; a 1024² map on Medium would save 48 MB with little visual loss.
- **Terrain textures ignore the tier:** height/slope/edge stay 2048²/2048²/1024² on Low (`terrain.js:444, 501`, `grid.js` `GRID = 1024`). ~47 MB of the terrain footprint is fixed on phones.
- **Sign texture:** 2048² with full mip chain and anisotropy 8 for a few dozen metre-wide boards (`props.js:217, 261-262`). 1024² with anisotropy 2–4 would cut it to ~5.3 MB and is far cheaper to sample on mobile.
- **Duplicate tree photos:** the `many` layer calls `photograph()` twice with identical `GROUPS.many` (inside and beyond forests) (`trees.js:513-515`), producing two identical sets of 1280×512-ish targets (~2.8 MB duplicated) and duplicate startup rendering. The second material has different defines (`OUTSIDE`) but can share the first material's `uColour`/`uShape` textures.
- **Tree detail is uncapped by tier in shadow pass:** tree shadow instancing uses `m.all` (all gathered trees including those behind the camera) (`trees.js:446`); far cone mesh allows 16,000 instances (`trees.js:459`).
- **Bells are 24 separate meshes** sharing one geometry and material (`props.js:555-562`, 24 from world data), so 24 draw calls plus 24 near-shadow casters, each with its own matrix update every frame (`props.js:565-569`); an `InstancedMesh` would make it one draw call.
- **Far terrain ring:** `FAR_GRID = 512`, `side = 32` gives up to 256 individual `BufferGeometry` meshes (`terrain.js:615-636`), each lazily uploaded the first time it enters view. This matches the runtime measurement of GPU geometries growing 247 → 487 during one descent; it is lazy upload, not a leak, but it causes first-view hitches.
- **Post shaders use `highp` on all tiers** (`light.js:241`); `mediump` is enough for the bloom/tonemap passes on mobile.
- **Audio nodes** are created per effect and left connected to `out` after they stop (`audio.js:74-100`); standard for short-lived Web Audio nodes, but no disconnect on `ended`.

## Priority for phone memory and stutter

1. Fix `Stage.size()` (dispose `shaft`, avoid target rebuilds, debounce resize, rate-limit Pace) — leak + repeated worst hitch.
2. Cut GPU memory on touch tiers: no MSAA/HalfFloat MSAA on Medium/High phones, Medium dig 1024, terrain textures tier-aware, remove unused shadow colour buffers; then add context-loss recovery.
3. Shrink fixed textures: sign atlas to 1024² and anisotropy ≤4; share tree photo textures with the beyond-forest layer.
4. Stop unconditional uploads: Powder/Snowfall only when live and use update ranges; terrain `aLevel` only when snapped position changes; lifts/crowd use `addUpdateRange` or skip unchanged; skip deform passes when idle.
5. Trim CPU per frame: remove per-frame allocations in weather/camera/skeleton/light; throttle audio automation; batch bells; cull shadow instances by shadow frustum.
6. Re-profile on a real phone with the in-game meter and `renderer.info.memory` (geometries, textures, programs) at the summit, mid-run and valley.

## Complements the earlier reports

The earlier graphics audit covered frame time, fill rate and LOD policy (`GRAPHICS_AUDIT.md`, `review/audit-render.md`, `review/audit-valley.md`, `review/audit-mobile.md`, `review/audit-runtime.md`). This report adds the resource-lifetime view: the concrete leak in `Stage.size()`, the full fixed GPU/CPU inventory, the unused buffers, and the exact per-frame upload costs.
