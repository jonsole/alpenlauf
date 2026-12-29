import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { loadWorld, HOME, SNOW } from '../dist/src/world.js'
import { spawn, step, FIXED } from '../dist/src/sim.js'
import { hypot, atan2, turnTo, clamp, minutes, PI } from '../dist/src/math.js'
import { loopPoint, liftLines, carrierAt, whenAt } from '../dist/src/lift-lines.js'

const world = await loadWorld(async (name) => {
  const b = await readFile(new URL('../dist/world/' + name, import.meta.url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
})
const idle = { steer: 0, tuck: 0, brake: 0, jump: false, sharp: false }

// Ski a run by aiming at a point ahead on it.
function ski(run, tuck) {
  const from = world.onRun(run, 26)
  const p = spawn(world, from.x, from.z, atan2(from.dx, -from.dz))
  const log = { fall: 0, land: 0, air: 0 }
  let s = 26, t = 0
  for (; t < 900 && hypot(p.x - HOME.x, p.z - HOME.z) > 30; t += FIXED) {
    for (;;) {
      const a = world.onRun(run, s), b = world.onRun(run, s + 4)
      if (hypot(b.x - p.x, b.z - p.z) < hypot(a.x - p.x, a.z - p.z) && s < run.length) s += 4
      else break
    }
    const aim = world.onRun(run, s + 14 + p.speed * 1.1)
    const off = turnTo(p.yaw, atan2(aim.x - p.x, -(aim.z - p.z)))
    const fast = p.speed > (run.snow === 'mogul' ? 11 : run.colour === 'black' ? 17 : 24)
    step(p, { ...idle, steer: p.air ? 0 : clamp(off * 2.2, -1, 1), tuck: tuck && !fast ? 1 : p.speed < 3 ? 1 : 0, brake: fast ? 0.7 : 0 }, world, FIXED, (e) => (log[e] = (log[e] || 0) + 1))
    assert.ok(Number.isFinite(p.x + p.y + p.z + p.vx + p.yaw))
  }
  return { t, top: p.top * 3.6, ...log, end: hypot(p.x - HOME.x, p.z - HOME.z) }
}
// The runs are skied in parallel, in worker threads.
if (!isMainThread) {
  for (const i of workerData) parentPort.postMessage([i, ski(world.runs[i], true)])
  process.exit()
}
const threads = 4
const skied = Promise.all(
  Array.from({ length: threads }, (_, k) => {
    const mine = world.runs.map((_, i) => i).filter((i) => i % threads === k)
    return new Promise((done, fail) => {
      const out = [], w = new Worker(new URL(import.meta.url), { workerData: mine })
      w.on('message', (m) => out.push(m)).on('error', fail).on('exit', (code) => (out.length === mine.length ? done(out) : fail(new Error('A run was not finished, exit code ' + code))))
    })
  }),
)

// The world.
assert.equal(world.runs.length, 12)
// Nowhere is a trap: from the bottom of every half bowl you get out under your own steam.
{
  const bowls = world.shapes.filter((s) => s.kind === 'bowl')
  assert.ok(bowls.length)
  for (const b of bowls) {
    let low = null
    for (let u = -14; u <= 14; u++) for (let v = -14; v <= 14; v++) {
      const x = b.x + u, z = b.z + v, y = world.height(x, z), rim = [0, 1, 2, 3, 4, 5, 6, 7].every((k) => world.height(x + 3 * Math.sin((k * PI) / 4), z + 3 * Math.cos((k * PI) / 4)) > y)
      if (rim && (!low || y < low.y)) low = { x, y, z }
    }
    if (!low) continue
    // Not over its steep wall, but every other way.
    const ways = Array.from({ length: 12 }, (_, k) => {
      const p = spawn(world, low.x, low.z, (k * PI) / 6)
      for (let t = 0; t < 30; t += FIXED) step(p, { ...idle, tuck: 1 }, world, FIXED, () => {})
      return hypot(p.x - low.x, p.z - low.z) > 25
    })
    assert.ok(ways.filter(Boolean).length >= 6, `ways out of the half bowl at ${low.x.toFixed()}, ${low.z.toFixed()}`)
  }
}
// Landing on a rock or a roof: off it, but never with a leap. And whatever you do, the numbers hold.
{
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const on = [...world.rocks.slice(0, 40), ...world.solids.filter((s) => s.l > 3).slice(0, 40)]
  for (const o of on) {
    const p = spawn(world, o.x + 0.2, o.z + 0.2, random() * 6), keys = { ...idle }
    p.vx = random() * 30 - 15
    p.vz = random() * 30 - 15
    for (let i = 0; i < 1200; i++) {
      if (i % 60 === 0) Object.assign(keys, { steer: random() * 2 - 1, tuck: +(random() < 0.6), brake: +(random() < 0.1), jump: random() < 0.3, sharp: random() < 0.2 })
      const { x, z } = p
      step(p, keys, world, FIXED, () => {})
      assert.ok(Number.isFinite(p.x + p.y + p.z + p.vx + p.vy + p.vz + p.yaw))
      assert.ok(hypot(p.x - x, p.z - z) < 1.3, `a leap of ${hypot(p.x - x, p.z - z).toFixed(1)} m at ${x.toFixed()}, ${z.toFixed()}`)
    }
  }
}
for (const run of world.runs) {
  const end = run.pts.at(-1)
  assert.ok(hypot(end.x - HOME.x, end.z - HOME.z) < 20, run.name + ' ends in the village')
  let last = Infinity, climb = 0
  for (let s = 0; s < run.length; s += 8) {
    const p = world.onRun(run, s), y = world.ground(p.x, p.z)
    climb = Math.max(climb, y - last)
    last = Math.min(last === Infinity ? y : last, y)
    assert.ok(world.sample(world.edge, p.x, p.z) < 1, run.name + ' is groomed')
    for (const t of world.near(p.x, p.z, 4)) if (!world.deck(p.x, p.z, 1e4)) assert.fail(run.name + ' has something in the way at ' + Math.round(s) + ' ' + JSON.stringify(t))
  }
  assert.ok(climb < (run.n === world.bridges[0].over ? 99 : 6.5), `${run.name} runs downhill (climbs ${climb.toFixed(1)} m)`)
}
// Short, narrow and steep all the way: no flat stretch between the start and the last 300 m.
for (const run of world.runs) {
  assert.ok(run.length < 3400, run.name + ' is not too long')
  if (run.snow !== 'park') assert.ok(run.pts.every((p) => p.w < 15), run.name + ' is narrow')
  const y = (s) => { const p = world.onRun(run, s); return world.ground(p.x, p.z) }
  for (let s = 60; s + 100 < run.length - 300; s += 20) {
    const grade = (y(s) - y(s + 100)) / 100
    assert.ok(grade > 0.15, `${run.name} is flat at ${s} m (${Math.round(grade * 100)}%)`)
  }
}
const seen = new Set()
for (let i = 0; i < 9000; i++) {
  const a = (i / 9000 - 0.5) * 2, r = 4300 * ((i * 0.618) % 1) ** 0.5
  seen.add(world.surface(Math.sin(a) * r, -Math.cos(a) * r).type)
}
assert.deepEqual([...seen].sort(), Object.keys(SNOW).sort())
assert.equal(world.bells.length, 24)
assert.ok(world.crossings.length >= 6, 'runs cross each other')
// Runs keep to hollows and slopes, not to ridges, and few places have a sharp drop beside them.
for (const run of world.runs) {
  let ridge = 0, sharp = 0, n = 0
  for (let s = 40; s < run.length - 300; s += 16, n++) {
    const q = world.onRun(run, s), w = world.onRun(run, s).w ?? run.pts.reduce((a, b) => (hypot(b.x - q.x, b.z - q.z) < hypot(a.x - q.x, a.z - q.z) ? b : a)).w
    const l = hypot(q.dx, q.dz), beside = [1, -1].map((side) => world.ground(q.x - (q.dz / l) * side * (w + 25), q.z + (q.dx / l) * side * (w + 25)) - world.ground(q.x, q.z))
    ridge += Math.max(...beside) < -6
    sharp += Math.min(...beside) < -16
  }
  assert.ok(ridge / n < 0.2 && sharp / n < 0.25, `${run.name}: ${Math.round((100 * ridge) / n)}% along a ridge, ${Math.round((100 * sharp) / n)}% beside a sharp drop`)
}
for (const t of world.trails) {
  let woods = 0
  for (const q of t.pts) {
    for (const o of world.near(q.x, q.z, 2.4)) assert.fail(t.name + ' is blocked ' + JSON.stringify(o))
    let close = 0
    for (const o of world.near(q.x, q.z, 16)) close += !o.rock
    woods += close > 3
  }
  assert.ok(woods / t.pts.length > 0.5, `${t.name} runs through forest (${woods} of ${t.pts.length})`)
}
// Traverses lead from one run to another, downhill.
for (const l of world.links) {
  const a = l.pts[0], b = l.pts.at(-1)
  assert.ok(world.ground(a.x, a.z) > world.ground(b.x, b.z) + 15, l.name + ' goes down')
  for (const p of l.pts) for (const o of world.near(p.x, p.z, 4)) assert.fail(l.name + ' is blocked ' + JSON.stringify(o))
}
// Every lift gets people somewhere, and its towers stand off the pistes.
assert.deepEqual([...new Set(world.lifts.map((l) => l.kind))].sort(), ['button', 'chair_lift', 'gondola'])
for (const line of world.lines) {
  assert.ok(Number.isFinite(line.count) && line.count > 3, line.name + ' has carriers')
  assert.ok(line.towers.at(-1).base > line.towers[0].base + 20, line.name + ' goes up')
  for (const t of line.towers) if (!t.end && hypot(t.x, t.z) > 700) assert.ok(world.sample(world.edge, t.x, t.z) > 0, line.name + ' has a tower on a piste')
}
for (const line of world.lines) for (const t of line.towers) assert.ok(t.top > t.base + (line.drag ? 3 : 4))
// Nothing on a rope goes through the snow, round the wheels either, and the stations stand level.
for (const line of world.lines) {
  const q = { set(x, y, z) { Object.assign(this, { x, y, z }) } }, drop = { gondola: 2.35, chair_lift: 3.4, button: 2.1 }[line.kind]
  for (let d = 0; d < line.loop; d += 2) {
    loopPoint(q, line, d)
    assert.ok(q.y - drop > world.ground(q.x, q.z), `${line.name} is under the snow ${Math.round(d)} m along`)
  }
  for (const end of [0, 1]) for (const [a, b] of [[-6, 0], [6, 0], [0, -4], [0, 4]]) {
    const t = line.towers.at(-end), y = world.ground(t.x + line.dx * a + line.dz * b, t.z + line.dz * a - line.dx * b)
    assert.ok(Math.abs(y - t.base) < 3, `${line.name}: the ground at the ${end ? 'top' : 'bottom'} station is ${(y - t.base).toFixed(1)} m off`)
  }
}
// Getting on and skipping ahead find the right moment, for every carrier and at any time.
for (const line of world.lines) for (let k = 0; k < 40; k++) {
  const i = k % line.count, from = k * 137.3, goal = line.length - (line.drag ? 40 : 110)
  for (const [a, b] of [[9, 13], [goal, line.length - 5]]) {
    const t = whenAt(line, from, i / line.count, a, b), d = carrierAt(line, t, i / line.count)
    assert.ok(t >= from && t <= from + line.timing.period + 0.2 && d >= a && d < b, `${line.name}: carrier ${i} is at ${d.toFixed(1)} m`)
  }
}
for (const [bad, says] of [[{ kind: 'rocket', path: [[0, 0], [0, 900]] }, /unknown kind/], [{ kind: 'gondola', path: [[0, 0]] }, /list of points/], [{ kind: 'gondola', path: [[0, 0], [NaN, 5]] }, /list of points/], [{ kind: 'button', path: [[5, 5], [5, 5]] }, /0 m apart/]]) assert.throws(() => liftLines([{ name: 'Test', ...bad }], () => 0), says)
assert.deepEqual([59.94, 59.96, 119.97, 0, 61.2].map(minutes), ['0:59.9', '1:00.0', '2:00.0', '0:00.0', '1:01.2'])

// Check both straight spans and the station turns that carry chairs around the wheels.
const carrier = { set(x, y, z) { Object.assign(this, { x, y, z }); return this } }
for (const line of world.lines) {
  const clearance = () => carrier.y - world.height(carrier.x, carrier.z, carrier.y)
  const steps = Math.ceil(line.loop / 0.5)
  for (let i = 0; i < steps; i++) {
    const s = line.loop * i / steps
    const heading = loopPoint(carrier, line, s)
    assert.ok(clearance() > 0, `${line.name} rope clears the snow at ${s.toFixed(1)} m`)
    if (line.kind === 'chair_lift') {
      const sin = Math.sin(heading), cos = Math.cos(heading)
      for (const side of [-1, -0.5, 0, 0.5, 1]) {
        const footX = carrier.x + side * cos + 0.56 * sin
        const footZ = carrier.z - side * sin + 0.56 * cos
        assert.ok(carrier.y - 3.79 > world.height(footX, footZ, carrier.y), `${line.name} footrests clear the snow at ${s.toFixed(1)} m`)
      }
    }
  }
  assert.ok(line.towers.every((t) => t.top - t.base < 100), `${line.name} has towers below 100 m`)
}

// Snow types feel different.
const glide = (type) => {
  const snow = SNOW[type], w = { height: (x, z) => 0.3 * -z, normal: () => [0, 0.9578, 0.2873], surface: () => ({ type, ...snow, deep: type === 'powder' ? 0.6 : 0 }), near: () => [], solids: [], press() {} }
  const p = spawn(w, 0, 0, PI)
  for (let t = 0; t < 14; t += FIXED) step(p, idle, w, FIXED, () => {})
  const v = p.speed
  for (let t = 0; t < 0.8; t += FIXED) step(p, { ...idle, steer: 1 }, w, FIXED, () => {})
  return { v, slip: Math.abs(p.slip) }
}
const feel = Object.fromEntries(Object.keys(SNOW).map((k) => [k, glide(k)]))
for (const [k, f] of Object.entries(feel)) console.log(k.padEnd(9), Math.round(f.v * 3.6) + ' km/h', 'slip ' + f.slip.toFixed(2))
assert.ok(feel.ice.v > feel.corduroy.v && feel.corduroy.v > feel.powder.v)
assert.ok(feel.ice.slip > feel.corduroy.slip * 1.5)
{
  // Powder is not the same everywhere: some of it is dense, some of it bottomless.
  const all = []
  for (let i = 0; i < 9000; i++) {
    const a = (i / 9000 - 0.5) * 2, r = 4300 * ((i * 0.618) % 1) ** 0.5, s = world.surface(Math.sin(a) * r, -Math.cos(a) * r)
    if (s.type === 'powder') all.push(s.light)
  }
  const part = (test) => all.filter(test).length / all.length, firm = part((v) => v < 0.3), light = part((v) => v > 0.72)
  console.log('powder', Math.round(firm * 100) + '% firm', Math.round(light * 100) + '% light')
  assert.ok(firm > 0.1 && firm < 0.4 && light > 0.2 && light < 0.6)
  const deep = [0.1, 1].map((light) => {
    const w = { height: (x, z) => 0.3 * -z, normal: () => [0, 0.9578, 0.2873], surface: () => ({ type: 'powder', ...SNOW.powder, deep: 0.6, light }), near: () => [], solids: [], press() {} }
    const p = spawn(w, 0, 0, PI)
    for (let t = 0; t < 8; t += FIXED) step(p, idle, w, FIXED, () => {})
    return p
  })
  // Even dense powder takes a deep track, light powder swallows you.
  assert.ok(deep[0].sink > 0.2 && deep[1].sink > deep[0].sink * 1.4 && deep[0].speed > deep[1].speed)
}

// Jumps, spins and hard landings.
{
  const w = { height: (x, z) => 0.3 * -z, normal: () => [0, 0.9578, 0.2873], surface: () => ({ type: 'corduroy', ...SNOW.corduroy, deep: 0 }), near: () => [], solids: [], press() {} }
  const run = (air, seconds = 3) => {
    const p = spawn(w, 0, 0, PI), log = []
    p.vz = 12
    p.vy = -3.6
    for (let t = 0; t < 0.6; t += FIXED) step(p, { ...idle, jump: true }, w, FIXED, () => {})
    for (let t = 0; t < seconds; t += FIXED) step(p, air(p), w, FIXED, (e, d) => log.push([e, d]))
    return [p, log]
  }
  const [, plain] = run(() => idle)
  assert.ok(plain.some(([e]) => e === 'air') && plain.some(([e]) => e === 'land') && !plain.some(([e]) => e === 'fall'))
  const [, spun] = run((p) => ({ ...idle, steer: p.air && p.spin < 2.4 ? 1 : 0 }))
  console.log('spin:', spun.filter(([e]) => e === 'trick').map(([, d]) => d.name).join(', '))
  assert.ok(spun.some(([e, d]) => e === 'trick' && /180/.test(d.name)))
  // A landing that faces backwards ends facing the way the skier goes, and keeps its speed.
  const landed = (air) => {
    const p = spawn(w, 0, 0, PI)
    p.vz = 12
    p.vy = -3.6
    for (let t = 0; t < 0.6; t += FIXED) step(p, { ...idle, jump: true }, w, FIXED, () => {})
    let flying = false
    for (let t = 0; t < 3 && !(flying && !p.air); t += FIXED) {
      step(p, air(p), w, FIXED, () => {})
      flying ||= p.air
    }
    return { yaw: p.yaw, course: atan2(p.vx, -p.vz), speed: hypot(p.vx, p.vz), flying }
  }
  const fore = landed(() => idle), back = landed((p) => ({ ...idle, steer: p.air && p.spin < 2.4 ? 1 : 0 }))
  console.log('backwards landing: yaw error ' + Math.abs(turnTo(back.course, back.yaw)).toFixed(4), 'm/s ' + back.speed.toFixed(2) + ' (forwards ' + fore.speed.toFixed(2) + ')')
  assert.ok(fore.flying && back.flying, 'both jumps leave the snow')
  assert.ok(Math.abs(turnTo(back.course, back.yaw)) < 1e-6, 'a backwards landing faces forwards')
  assert.ok(Math.abs(back.speed - fore.speed) < 1e-6, 'a backwards landing keeps its momentum')
}
// The park: up and out of the half-pipe, and along a rail.
{
  const f = world.shapes.find((s) => s.kind === 'pipe'), p = spawn(world, f.x + f.dx * 30, f.z + f.dz * 30, atan2(f.dz, f.dx))
  p.vx = f.dz * 12 + f.dx * 5
  p.vz = -f.dx * 12 + f.dz * 5
  const n = world.normal(p.x, p.z) // set off along the snow, not level
  p.vy = -(p.vx * n[0] + p.vz * n[2]) / n[1]
  p.yaw = atan2(p.vx, -p.vz)
  let high = 0, landed = 0, fell = 0
  for (let t = 0; t < 4 && !landed; t += FIXED) {
    step(p, idle, world, FIXED, (e) => ((landed += e === 'land'), (fell += e === 'fall')))
    if (p.air) high = Math.max(high, p.y - world.ground(p.x, p.z) - f.top)
  }
  const v = (p.x - f.x) * f.dz - (p.z - f.z) * f.dx
  console.log(`pipe: ${high.toFixed(1)} m over the lip, landed at ${v.toFixed(1)} of ${f.lip.toFixed(1)}`)
  assert.ok(high > 0.8 && landed && !fell && Math.abs(v) < f.lip + 0.6)
  for (const r of world.rails) {
    const q = spawn(world, r.x0 - r.dx * 14, r.z0 - r.dz * 14, atan2(r.dx, -r.dz)), log = []
    q.vx = r.dx * 9
    q.vz = r.dz * 9
    q.vy = -2.5
    for (let t = 0; t < 3.2 && !log.some((e) => /rail/.test(e) && e !== 'rail'); t += FIXED) step(q, { ...idle, steer: log.length ? 0 : clamp(turnTo(q.yaw, atan2(r.x0 + r.dx * 2 - q.x, -(r.z0 + r.dz * 2 - q.z))) * 3, -1, 1) }, world, FIXED, (e, d) => log.push(e === 'trick' ? d.name : e))
    assert.ok(log.includes('rail') && !log.includes('fall'), r.kind + ' can be ridden: ' + log.join(' '))
  }

  // A slow entry loses speed on the first uphill section of a rainbow rail.
  const r = world.rails.find(({ kind }) => kind === 'rainbow')
  const q = spawn(world, r.x0, r.z0, atan2(r.dx, -r.dz))
  q.y = r.y0
  const entrySpeed = 2.05
  q.rail = { r, s: 0, v: entrySpeed }
  step(q, idle, world, FIXED, () => {})
  assert.ok(q.vy > 0 && q.rail.v < entrySpeed)
  let crest = 0
  for (let t = 0; t < 1 && q.rail; t += FIXED) {
    crest = Math.max(crest, q.y - r.y0)
    step(q, idle, world, FIXED, () => {})
  }
  assert.ok(!q.rail && crest < 0.25, 'slow entry stalls before the crest')
}
// Trees stop you.
{
  const tree = world.blocks.flat().find((t) => !t.rock && t.h > 15 && world.normal(t.x, t.z)[1] > 0.9 && Math.abs(t.x) < 3000 && t.z < -500)
  const p = spawn(world, tree.x, tree.z - 5, PI)
  p.vz = 14
  p.vy = (-14 * world.normal(p.x, p.z)[2]) / world.normal(p.x, p.z)[1]
  let fell = false
  for (let t = 0; t < 0.6; t += FIXED) step(p, idle, world, FIXED, (e) => (fell ||= e === 'fall'))
  assert.ok(fell)
}
for (const [i, r] of (await skied).flat().sort((a, b) => a[0] - b[0])) {
  const run = world.runs[i]
  console.log(`${run.name.padEnd(20)} ${run.colour.padEnd(6)} ${Math.round(run.length)} m  ${Math.round(r.t)} s  top ${Math.round(r.top)} km/h  falls ${r.fall}  jumps ${r.air}`)
  assert.ok(r.end < 31, run.name + ' can be skied to the village')
  assert.ok(r.fall < 6)
  assert.ok(r.top < 160, run.name + ' has a believable top speed')
}
console.log('All checks passed')
