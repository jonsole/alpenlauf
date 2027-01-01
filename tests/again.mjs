// Starting partway down, hints, taking back a fall, and the recording to watch again.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadWorld } from '../dist/src/world.js'
import { spawn, step, fall, FIXED } from '../dist/src/sim.js'
import { spotsOf, pisteAt } from '../dist/src/spots.js'
import { Rewind } from '../dist/src/rewind.js'
import { Reel, RATE } from '../dist/src/reel.js'
import { Hints, HINT_IDS, wording } from '../dist/src/hints.js'
import { atan2, hypot } from '../dist/src/math.js'

const world = await loadWorld(async (name) => {
  const b = await readFile(new URL('../dist/world/' + name, import.meta.url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
})
const idle = { steer: 0, tuck: 0, brake: 0, jump: false, sharp: false }

// ---- Places to start from ----
const names = new Set()
for (const run of world.runs) {
  const spots = spotsOf(world, run)
  console.log(`  ${run.n} ${run.name}: ${spots.map((q) => `${q.name} ${Math.round(q.s)}`).join(', ')}`)
  assert.equal(spots[0].name, 'Top')
  assert.ok(spots.length >= 2 && spots.length <= 6, run.name)
  assert.equal(new Set(spots.map((q) => q.name)).size, spots.length, run.name)
  for (const [i, q] of spots.entries()) {
    names.add(q.name)
    if (i) assert.ok(q.s - spots[i - 1].s >= 149, `${run.name}: ${q.name} is too close to the one before`)
    // You can really ski from there: no fall, and on the way down, for five seconds without doing anything.
    const p = spawn(world, q.x, q.z, atan2(q.dx, -q.dz)), fell = []
    Object.assign(p, { vx: q.dx * 4.5, vz: q.dz * 4.5 })
    for (let t = 0; t < 4; t += FIXED) step(p, idle, world, FIXED, (what) => what === 'fall' && fell.push(t))
    assert.ok(!fell.length || fell[0] > 2, `${run.name}: you fall ${fell[0]} s after ${q.name}`)
    assert.ok(hypot(p.x - q.x, p.z - q.z) > 8, `${run.name}: you don't get away from ${q.name}`)
    if (q.name === 'Powder') assert.equal(world.surface(q.x, q.z).type, 'powder')
  }
}
for (const n of ['Steepest part', 'Powder', 'Jumps', 'Half-pipe', 'Moguls', 'Last stretch']) assert.ok(names.has(n), 'nowhere: ' + n)
const some = world.onRun(world.runs[2], 700), hit = pisteAt(world, some.x + 3, some.z, 40)
assert.ok(Math.abs(hit.s - 700) < 30 && hit.away === 0)
assert.equal(pisteAt(world, 3800, -6000, 60), null)

// ---- Taking back a fall ----
{
  const run = world.runs[0], q = world.onRun(run, 400), p = spawn(world, q.x, q.z, atan2(q.dx, -q.dz)), back = new Rewind()
  const go = (secs, input = idle) => {
    for (let t = 0; t < secs; t += FIXED) {
      step(p, input, world, FIXED, (what) => what === 'fall' && back.fall(p))
      back.watch(p, () => ({ n: Math.round(p.time * 30) }))
    }
  }
  go(6)
  assert.equal(back.moment, null, 'nothing to take back')
  const before = p.time
  fall(p, (what) => what === 'fall' && back.fall(p))
  go(0.5)
  const m = back.take()
  assert.ok(before - m.p.time > 2 && before - m.p.time < 3.5 && !m.p.air && !m.p.crash && m.p.speed > 1, `${before - m.p.time} s back`)
  assert.equal(back.moment, null, 'only once')
  // On from there: the state is a copy, and the same again.
  Object.assign(p, m.p)
  go(3)
  assert.ok(p.time > before && !p.crash)
  // A fall at the end of a jump: back to before the jump.
  p.vy = 9
  p.air = true
  p.airTime = p.spin = p.flip = p.grab = 0
  p.from = p.y
  p.held = { tuck: 0, brake: 0 }
  const off = p.time
  while (p.air && p.time < off + 9) go(FIXED / 2)
  if (!p.crash) fall(p, (what) => what === 'fall' && back.fall(p))
  assert.ok(back.moment.p.time <= off - 1.4, `${off - back.moment.p.time} s before the jump`)
  back.clear()
  fall(spawn(world, q.x, q.z, 0), () => back.fall(p))
  assert.equal(back.moment, null, 'nowhere to go back to')
}

// ---- The recording ----
{
  const reel = new Reel(200), q = world.onRun(world.runs[0], 400), p = spawn(world, q.x, q.z, atan2(q.dx, -q.dz)), seen = []
  for (let i = 0; i < 180; i++) {
    step(p, idle, world, 1 / 60, () => {})
    reel.add(p, idle, i / 60, 1 / 60)
    seen.push({ x: p.x, y: p.y, yaw: p.yaw, speed: p.speed })
  }
  assert.ok(Math.abs(reel.length - 3) < 0.1, `${reel.length} s`)
  for (const t of [0, 0.51, 1.234, 2.5]) {
    const a = reel.at(t), b = seen[Math.round(t * 60)]
    assert.ok(hypot(a.x - b.x, a.y - b.y) < 0.35 && Math.abs(a.speed - b.speed) < 0.3, `at ${t} s`)
  }
  assert.deepEqual([typeof reel.at(1).air, reel.at(1).normal.length, reel.at(99).frame], ['boolean', 3, reel.next - 1])
  // Somewhere else: nobody flies there.
  reel.jump()
  reel.add({ ...p, x: p.x + 500 }, idle, 3, 1 / 60)
  const end = reel.length, near = reel.at(end - 0.5 / RATE)
  assert.ok(Math.abs(near.x - p.x) < 1)
  assert.ok(reel.cuts(reel.next - 2, reel.next - 1) && !reel.cuts(0, reel.next - 2))
  reel.trim(reel.next - 1)
  assert.ok(Math.abs(reel.at(99).x - p.x) < 1)
  // It keeps to its room, and the oldest goes first.
  for (let i = 0; i < 900; i++) reel.add({ ...p, x: i }, idle, i, 1 / 30)
  assert.ok(Math.abs(reel.length - 199 / RATE) < 1e-9 && Math.abs(reel.at(0).x - 700) < 1.01 && Math.abs(reel.at(99).x - 899) < 0.01)
  // Turning past north is a small turn.
  reel.clear()
  reel.add({ ...p, yaw: 3.1 }, idle, 0, 1 / RATE)
  reel.add({ ...p, yaw: -3.1 }, idle, 0, 1 / RATE)
  assert.ok(Math.abs(Math.abs(reel.at(0.5 / RATE).yaw) - Math.PI) < 0.01)
}

// ---- Hints ----
{
  const known = [], learnt = [], h = new Hints(known, (id) => learnt.push(id)), p = { speed: 8, air: false, crash: 0, airTime: 0, spin: 0, flip: 0, grab: 0 }
  const go = (secs, input = {}, more) => {
    let said = new Set()
    for (let t = 0; t < secs; t += 1 / 30) said.add(h.step(1 / 30, p, { ...idle, ...input }, more)?.id)
    said.delete(undefined)
    return [...said].join()
  }
  assert.equal(go(1), '')
  assert.equal(go(2), 'steer')
  assert.equal(go(1.5, { steer: 1 }), 'steer')
  assert.deepEqual(learnt, ['steer'])
  assert.equal(go(3, {}), '', 'a rest between two')
  assert.equal(go(8), 'tuck')
  // Who can do it already is never told.
  assert.equal(go(20, { tuck: 1 }), 'tuck,jump')
  assert.ok(known.includes('tuck'))
  h.step(1 / 30, p, idle, { jumped: true })
  assert.ok(known.includes('jump'))
  go(8)
  Object.assign(p, { air: true, airTime: 1 })
  go(0.1)
  Object.assign(p, { air: false })
  assert.equal(go(1), 'spin')
  // Something else to read: it makes way.
  assert.equal(h.step(1 / 30, p, idle, { quiet: true }), null)
  // Told three times without doing it: enough.
  for (let i = 0; i < 12 && !known.includes('spin'); i++) {
    go(8)
    Object.assign(p, { air: true, airTime: 0.75 })
    go(0.1)
    Object.assign(p, { air: false })
    go(1)
  }
  assert.ok(known.includes('spin') && !known.includes('flip'))
  const all = new Hints([...HINT_IDS])
  for (let i = 0; i < 900; i++) assert.equal(all.step(1 / 30, { ...p, speed: 25 }, idle), null)
  const words = (id, how) => { const k = new Hints(HINT_IDS.filter((x) => x !== id)); let n; for (let i = 0; i < 600 && !n; i++) n = k.step(1 / 30, { ...p, speed: id === 'brake' ? 22 : 10 }, { ...idle, steer: id === 'carve' ? 1 : 0 }); return wording(n, how).map((x) => x.text || `[${x.key}]`).join('') }
  assert.equal(words('steer', 'keys'), '[A] [D] to steer')
  assert.equal(words('steer', 'touch'), 'Drag on the left to steer')
  assert.equal(words('carve', 'touch'), 'Hold [Carve] in a turn to turn tighter')
  assert.equal(words('brake', 'pad'), 'Hold [LT] to slow down')
}
console.log('Again: places to start from, hints, taking back a fall, and the recording')
