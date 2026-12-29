// The numbers of the frame-time display.
import assert from 'node:assert/strict'
import { Meter } from '../dist/src/meter.js'

const m = new Meter()
const run = (n, ms, names, picture = 1) => {
  let shown = 0
  for (let i = 0; i < n; i++) shown += m.frame(ms, 5, picture, names)
  return shown
}
assert.equal(m.frame(9000, 5, 1, ['Pistes']), false) // the first frame has no frame before it
assert.equal(m.summary().length, 0)
assert.equal(run(100, 20, ['Pistes']), 4) // twice a second
assert.equal(Math.round(m.now.fps), 50)

// Speed is frames over time, not the mean of the speeds: half the time at 20 ms, half at 40 ms.
run(100, 20, ['Powder'])
run(50, 40, ['Powder'], 0.5)
const [piste, powder] = m.summary()
assert.deepEqual([piste.name, piste.frames, piste.slowest, piste.code, piste.picture], ['Pistes', 100, 20, 5, 1])
assert.equal(powder.fps, 37.5)
assert.equal(powder.slowest, 40)
assert.ok(Math.abs(powder.picture - 5 / 6) < 1e-9)

// One hiccup in a thousand frames is not "the slowest", two in a hundred are.
run(999, 16, ['Lifts', 'Near the tops'])
run(1, 180, ['Lifts', 'Near the tops'])
const get = (name) => m.summary().find((r) => r.name === name)
assert.equal(get('Lifts').slowest, 16)
run(20, 900, ['Lifts'])
assert.equal(get('Lifts').slowest, 250)
assert.equal(get('Near the tops').slowest, 16)

// Coming back from a pause.
const frames = get('Pistes').frames
m.skip()
run(2, 5000, ['Pistes'])
assert.equal(get('Pistes').frames, frames + 1)

// What there is to draw: the same sums wherever in the half second the odd big frame falls.
const small = { triangles: 200, draws: 10, capped: false }, big = { triangles: 1000, draws: 100, capped: true }
const odd = (at) => {
  const m = new Meter()
  m.skip()
  m.frame(20, 1, 1, ['Pistes'], big)
  for (let i = 0; i < 100; i++) m.frame(20, 1, 1, ['Pistes'], i % 25 === at ? big : small)
  m.card(8, ['Pistes'])
  m.card(12, ['Pistes', 'Never been there'])
  return [m.now, m.summary()[0]].map(({ triangles, mostTriangles, draws, mostDraws, capped }) => [triangles, mostTriangles, draws, mostDraws, capped]).concat(m.summary()[0].gpu, m.summary()[0].mostGpu)
}
assert.deepEqual(odd(0), odd(24))
assert.deepEqual(odd(7), [[232, 1000, 13.6, 100, 0.04], [232, 1000, 13.6, 100, 0.04], 10, 12])
assert.equal(new Meter().summary().length, 0)
{
  // Effects left out for a quarter of the time.
  const m = new Meter()
  m.skip()
  for (let i = 0; i < 401; i++) m.frame(16, 3, 1, ['Powder'], { triangles: 1, draws: 1, capped: false, eased: i > 300 })
  assert.equal(m.summary()[0].eased, 0.25)
}
console.log('Frame times: all checks passed')
