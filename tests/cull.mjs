// Nothing that can be seen may be left out.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadWorld } from '../dist/src/world.js'
import { Ridges, Fixtures, Nearby, crown, enough, shades } from '../dist/src/cull.js'

// How many corners of parts sorted by size.
const parts = [[9, 36], [4, 72], [4, 90], [0.5, 120]]
assert.deepEqual([10, 9, 4, 1, 0.1].map((least) => enough(parts, least)), [0, 36, 90, 90, 120])

const world = await loadWorld(async (name) => {
  const b = await readFile(new URL('../dist/world/' + name, import.meta.url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
})
const ridges = new Ridges(world)
// A finer look along the line: does the ground itself get in the way?
const seen = (eye, [x, y, z]) => {
  const far = Math.hypot(x - eye.x, z - eye.z)
  for (let d = 4; d < far - 4; d += 4) {
    const t = d / far
    if (world.ground(eye.x + (x - eye.x) * t, eye.z + (z - eye.z) * t) > eye.y + (y - eye.y) * t) return false
  }
  return true
}
let hidden = 0, all = 0
for (const run of world.runs) for (const f of [0.02, 0.3, 0.6, 0.95]) {
  const q = world.onRun(run, f * run.length), eye = { x: q.x, y: world.ground(q.x, q.z) + 3, z: q.z }
  for (const b of [...world.buildings, ...world.lines.flatMap((l) => l.towers)]) {
    const base = world.ground(b.x, b.z), tops = crown({ x: b.x, y: base + 6, z: b.z }, 8)
    all++
    if (!ridges.hide(eye, tops)) continue
    hidden++
    for (const p of [...tops, [b.x, base + 4, b.z]]) assert.ok(!seen(eye, p), `${run.name} at ${f}: something in view is left out`)
  }
}
assert.ok(hidden > all * 0.15, 'a good part is behind a mountain')

// Whatever is close by and in reach is drawn, wherever you jump to.
const mesh = (x, y, z) => ({ visible: false, geometry: { boundingSphere: { center: { x, y, z }, radius: 5 }, setDrawRange() {} } })
const fixtures = new Fixtures(ridges), a = fixtures.add(mesh(0, world.ground(0, 0), 0), 1000), b = fixtures.add(mesh(3000, 400, -3000), 1000)
fixtures.update({ x: 60, y: world.ground(60, 0) + 2, z: 0 }, 0.002)
assert.deepEqual([a.visible, b.visible], [true, false])
fixtures.update({ x: 3000, y: 430, z: -2900 }, 0.002)
assert.deepEqual([a.visible, b.visible], [false, true])
// Lamps: all that are in reach are in the list, wherever you go and however wide the view gets.
{
  const at = new Float32Array(9000).map((_, i) => ((i * 7919) % 2003) - 1000 + (i % 3 === 1 ? 900 : 0)), near = new Nearby(at)
  let sum = 0, looks = 0, changes = 0
  for (let i = 0; i < 1200; i++) {
    // Down a slope, with a jump now and then, and a view that narrows and widens.
    const eye = { x: -900 + ((i * 1.5 + (i / 300 | 0) * 700) % 1800), y: 900 - i * 0.4, z: 500 * Math.sin(i / 90) }, reach = 180 + 60 * Math.sin(i / 7)
    changes += near.look(eye, reach)
    const list = new Set(near.list.subarray(0, near.n))
    assert.equal(list.size, near.n)
    for (let k = 0; k < 3000; k++) if (Math.hypot(at[k * 3] - eye.x, at[k * 3 + 1] - eye.y, at[k * 3 + 2] - eye.z) <= reach) assert.ok(list.has(k), `step ${i}, lamp ${k}`)
    sum += near.n
    looks++
  }
  assert.ok(sum / looks < 300 && changes < 200, `${sum / looks} on average, ${changes} changes`)
  // All of them at night, once, and few again in the morning.
  assert.ok(near.look({ x: 0, y: 900, z: 0 }, Infinity) && near.n === 3000)
  assert.ok(!near.look({ x: 500, y: 0, z: 0 }, Infinity))
  assert.ok(near.look({ x: 500, y: 0, z: 0 }, 100) && near.n < 300)
}
// A tree casts a sharp shadow whenever any of that shadow can reach the skier's surroundings, however
// far off it stands: checked against points all along the ray of light that touches its top.
for (const up of [11, 19, 38]) {
  const e = (up * Math.PI) / 180, sun = { x: Math.sin(2) * Math.cos(e), y: Math.sin(e), z: -Math.cos(2) * Math.cos(e) }, half = 26
  let hit = 0, far = 0
  for (let x = -200; x <= 200; x += 7) for (let z = -200; z <= 200; z += 7) for (const y of [-20, 0, 30]) {
    const h = 20
    let falls = false
    for (let part = 0.1; part <= 1; part += 0.1) for (let l = 0; l < 260; l += 2) falls ||= Math.hypot(x - sun.x * l, y + h * part - sun.y * l, z - sun.z * l) < half
    if (falls) hit++, (far = Math.max(far, Math.hypot(x, z)))
    assert.ok(!falls || shades(sun, half, x, y, z, h), `sun ${up}, tree at ${x} ${y} ${z}`)
  }
  assert.ok(hit > 20 && far > 34, 'some of them stand far off')
  assert.ok(!shades(sun, half, -sun.x * 300, 0, -sun.z * 300, 20), 'its shadow falls the other way')
}
console.log(`Culling: all checks passed (${Math.round((hidden / all) * 100)}% of buildings and pylons are behind a mountain)`)
