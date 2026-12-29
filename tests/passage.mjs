// A forest trail or traverse counts once you have skied it from the top, not when you only touch its end.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadWorld } from '../dist/src/world.js'
import { Passages } from '../dist/src/passage.js'

const world = await loadWorld(async (name) => {
  const b = await readFile(new URL('../dist/world/' + name, import.meta.url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
})
// Go along a path in steps of 2 m and ask the snow underfoot where you are, as the game does.
function go(path, from, to, list = new Passages()) {
  let got = 0
  const step = Math.sign(to - from) * 2
  for (let s = from; (to - s) * step > 0; s += step) {
    const p = world.onRun(path, s), y = world.height(p.x, p.z), on = world.surface(p.x, p.z, y)
    if (path.trail ? on.trail === path : on.run === path && on.edge < 1.5) got += list.at(path, path.trail ? on.trailAlong : on.along)
  }
  return got
}
for (const path of [...world.trails, ...world.links]) {
  const l = path.length
  assert.equal(go(path, 0, l), 1, path.name + ' counts from top to bottom')
  assert.equal(go(path, l, 0), 0, path.name + ' does not count uphill')
  assert.equal(go(path, l * 0.6, l), 0, path.name + ' does not count from halfway')
  const list = new Passages()
  assert.equal(go(path, 0, l * 0.3, list) + go(path, l * 0.7, l, list), 0, path.name + ' has no short cut')
  assert.equal(go(path, 0, l, list), 1, path.name + ' counts the next time')
}
// Where two trails run close together, the nearer one counts, whatever their order.
let close = 0
const all = world.trails
for (const t of all) for (const q of t.pts) {
  const near = all.map((o) => [o, world.beside(o, q.x, q.z)]).filter(([, b]) => b.edge < 5)
  if (near.length < 2) continue
  close++
  const answer = world.surface(q.x + 0.5, q.z).trail
  for (const list of world.trailNear.values()) list.reverse()
  assert.equal(world.surface(q.x + 0.5, q.z).trail, answer)
}
// Looking only at the pieces close by gives the same answer as looking at all of them.
for (const t of all) for (const q of t.pts) for (const [dx, dz] of [[0, 0], [5, -3], [-4, 6]]) {
  const x = q.x + dx, z = q.z + dz, on = world.surface(x, z)
  if (!on.trail) continue
  const best = all.map((o) => [o, world.beside(o, x, z)]).sort((a, b) => a[1].edge - b[1].edge)[0]
  assert.equal(on.trail, best[0])
  assert.ok(Math.abs(on.trailAlong - best[1].s) < 1, 'and the same place on it') // either side of a bend can be as near
}
// Under and over the bridge.
for (const b of world.bridges) {
  const [over, under] = [b.over, b.under].map((n) => world.runs.find((r) => r.n === n))
  for (const u of [-3, 0, 3]) {
    const x = b.x + b.dz * u, z = b.z - b.dx * u, top = world.deck(x, z, 1e4).top
    const high = world.surface(x, z, top), low = world.surface(x, z, world.ground(x, z))
    assert.equal(high.run, over)
    assert.equal(low.run, under)
    for (const [on, run] of [[high, over], [low, under]]) {
      const p = world.onRun(run, on.along)
      assert.ok(Math.hypot(p.x - x, p.z - z) < p.w + 1.5, 'and how far along it you are')
    }
  }
}
console.log(`Trails and traverses: all checks passed (${close} places with two trails side by side)`)
