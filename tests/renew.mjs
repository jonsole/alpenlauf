// The panoramas on a long, fast run: never far out of date, and never all drawn at once.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadWorld } from '../dist/src/world.js'
import { NEAR, BEYOND, SIDES, inView, need, apart } from '../dist/src/renew.js'

const camera = (yaw, pitch, w = 1.3, h = 0.6) => {
  const s = Math.sin(yaw), c = Math.cos(yaw), t = Math.sin(pitch), q = Math.cos(pitch)
  return { right: { x: c, y: 0, z: s }, up: { x: -s * t, y: q, z: c * t }, ahead: { x: s * q, y: t, z: -c * q }, w, h }
}
const shown = (view) => SIDES.map((_, k) => inView(k, view))
// Looking north and a little down: north, a bit of west and east, but neither south nor the sky overhead.
assert.deepEqual(shown(camera(0, -0.2)), [true, true, false, true, false])
assert.deepEqual(shown(camera(0, -0.2, 0.28)), [false, false, false, true, false])
assert.equal(shown(camera(0, 0.7))[4], true)
// Nothing that is in the picture may be missed.
for (let i = 0; i < 3000; i++) {
  const v = camera(i * 0.77, Math.sin(i) * 0.9, 0.28 + (i % 7) * 0.2), seen = shown(v), a = ((i * 0.37) % 2) - 1, b = ((i * 0.61) % 2) - 1
  const d = ['x', 'y', 'z'].map((k) => v.ahead[k] + v.right[k] * a * v.w + v.up[k] * b * v.h), most = Math.max(...d.map(Math.abs)), k = SIDES.findIndex(([f]) => f.reduce((s, q, j) => s + q * d[j], 0) >= most - 1e-9)
  assert.ok(k < 0 || seen[k], `side ${k} is in view`) // -1: the ground below, which has no panorama
}

const world = await loadWorld(async (name) => {
  const b = await readFile(new URL('../dist/world/' + name, import.meta.url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
})
// 30 frames a second, a quarter of a side every other frame, as in the game.
const ski = (run, speed, fps = 30) => {
  const domes = [BEYOND, NEAR].map((limit) => ({ limit, sides: SIDES.map(() => ({ from: null, at: 0 })), worst: 0, seen: 0 }))
  let job = null, wait = 0, drawn = 0, n = 0
  for (let s = 20; s < run.length - 45; s += speed / fps, n++) {
    const q = world.onRun(run, s), to = world.onRun(run, s + 15), eye = { x: q.x, y: world.ground(q.x, q.z) + 3, z: q.z }
    // Now and then a quick look round.
    const view = shown(camera(Math.atan2(to.x - q.x, -(to.z - q.z)) + (n % 200 < 40 ? 2 : 0), -0.25))
    if (!n) for (const d of domes) for (const side of d.sides) side.from = eye
    let most = 1
    for (const d of domes) for (const [k, side] of d.sides.entries()) {
      const away = apart(side.from, eye), much = need(d.limit, view[k], away, 0, (n - side.at) / fps, d.limit === NEAR)
      d.worst = Math.max(d.worst, away)
      if (view[k]) d.seen = Math.max(d.seen, away)
      if (!job && much > most) (most = much), (d.best = [d, side])
    }
    if (!job && most > 1) {
      const best = domes.map((d) => d.best).filter(Boolean).at(-1)
      job = { side: best[1], from: eye, part: 0 }
      wait = 0
    }
    for (const d of domes) d.best = null
    if (!job || wait-- > 0) continue
    wait = 1
    drawn++
    if (++job.part < 4) continue
    Object.assign(job.side, { from: job.from, at: n })
    job = null
  }
  return { share: drawn / n, near: domes[1], beyond: domes[0] }
}
let busy = 0
for (const run of world.runs) for (const [speed, fps] of [[20, 30], [40, 30], [40, 20]]) {
  const { share, near, beyond } = ski(run, speed, fps)
  if (speed === 20) busy = Math.max(busy, share)
  assert.ok(near.worst < NEAR.jump * 0.9 && beyond.worst < BEYOND.jump * 0.7, `${run.name} at ${speed} m/s: ${near.worst.toFixed()} m`)
}
assert.ok(busy < 0.4)
// Standing still, only the clouds need a new picture.
assert.ok(need(NEAR, true, 0, 0, 9, true) < 1 && need(NEAR, false, 0, 0, 1e4, true) === 0 && need(BEYOND, true, 0, 0, 1e4, false) === 0)
console.log(`Panorama: all checks passed (drawn on at most ${Math.round(busy * 100)}% of frames at 72 km/h)`)
