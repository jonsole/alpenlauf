import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadWorld, HOME } from '../dist/src/world.js'
import { spawn, step, FIXED } from '../dist/src/sim.js'
import { advanceAttempt, formatTime } from '../dist/src/run-progress.js'
import { atan2, clamp, hypot, turnTo } from '../dist/src/math.js'

const world = await loadWorld(async (name) => {
  const bytes = await readFile(new URL('../dist/world/' + name, import.meta.url))
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
})
const run = world.runs.find(({ name }) => name === 'Falkensturz')
const start = 26
const from = world.onRun(run, start)
const yaw = atan2(from.dx, -from.dz)
const skier = spawn(world, from.x, from.z, yaw)
skier.vx = Math.sin(yaw) * 4.5
skier.vz = -Math.cos(yaw) * 4.5
const attempt = () => ({ run, s: start, furthest: start, done: 0, top: 0, t: 0, onRun: true, going: false })
const replay = []
let s = start
for (let tick = 0; tick < 900 / FIXED && hypot(skier.x - HOME.x, skier.z - HOME.z) >= 42; tick++) {
  while (s < run.length) {
    const a = world.onRun(run, s), b = world.onRun(run, s + 4)
    if (hypot(b.x - skier.x, b.z - skier.z) >= hypot(a.x - skier.x, a.z - skier.z)) break
    s += 4
  }
  const aim = world.onRun(run, s + 14 + skier.speed * 1.1)
  const off = turnTo(skier.yaw, atan2(aim.x - skier.x, -(aim.z - skier.z)))
  const fast = skier.speed > 17
  step(skier, { steer: skier.air ? 0 : clamp(off * 2.2, -1, 1), tuck: fast ? 0 : 1, brake: fast ? 0.7 : 0, jump: false, sharp: false }, world, FIXED, () => {})
  replay.push({ x: skier.x, z: skier.z, speed: skier.speed })
}
assert.ok(hypot(skier.x - HOME.x, skier.z - HOME.z) < 42, 'the replay reaches the finish')

const expected = attempt()
for (const pose of replay) advanceAttempt(expected, pose, FIXED)
assert.ok(expected.done > run.length * 0.72, `the replay qualifies with ${(expected.done / run.length * 100).toFixed(2)}% credited`)
for (const size of [2, 3, 4]) {
  const grouped = attempt()
  for (let i = 0; i < replay.length; i += size)
    for (const pose of replay.slice(i, i + size)) advanceAttempt(grouped, pose, FIXED)
  assert.deepEqual(grouped, expected, 'frame grouping does not change the result')
}

const rejoin = attempt()
const farDown = world.onRun(run, 300)
advanceAttempt(rejoin, { x: 0, z: 0, speed: 15 }, FIXED)
advanceAttempt(rejoin, { ...farDown, speed: 15 }, FIXED)
assert.equal(rejoin.done, 0, 'rejoining a piste does not credit the skipped section')
assert.ok(Math.abs(rejoin.s - 300) < 0.01)

assert.equal(formatTime(59.97), '1:00.0')
assert.equal(formatTime(59.94), '0:59.9')
assert.equal(formatTime(62.34), '1:02.3')
console.log('Run progress: fixed-step replay, rejoin and clock checks passed')
