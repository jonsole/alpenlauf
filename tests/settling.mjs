// A Low snow patch is 14 m of the 32 m, 1,024-texel near map.
import assert from 'node:assert/strict'
import { Settling, FALL, LOOSE } from '../dist/src/settling.js'

const n = 448, scale = 32, map = { x: 0, z: 0, size: 32 }
function bounds(s, x = -224, z = -224) {
  let box
  const active = s.bounds(x, z, n, scale, {
    set(a, b, w, h) {
      assert.ok(a >= 0 && b >= 0 && w > 0 && h > 0 && a + w <= n && b + h <= n)
      box = [a, b, w, h]
    },
  })
  assert.equal(!!box, active)
  return box
}

// Growth is in simulation steps, including the neighbour that reads the
// last active alpha. Overlapping new tracks cannot reset the old halo.
const trail = new Settling()
assert.equal(bounds(trail), undefined)
for (let i = 1; i <= 200; i++) {
  trail.mark(0.3, 0.4, 0.6, 0.6, 0.2, map)
  const [x, z, w, h] = bounds(trail)
  if (FALL ** (i - 1) >= LOOSE) assert.deepEqual([x, z, w, h], [224 - i, 224 - i, 32 + 2 * i, 32 + 2 * i])
  assert.ok(w < n && h < n)
}
// A patch can move away and come back. Nothing persists beyond a full wipe.
assert.equal(bounds(trail, 140, 140), undefined)
trail.centre(18, 0, map.size)
assert.ok(bounds(trail))
trail.centre(22, 0, map.size)
assert.equal(bounds(trail), undefined)

// Overlapping edges inside the ring, with one mark just outside the patch.
const edges = new Settling()
edges.mark(-7.2, 0, -7.01, 0, 0, map)
assert.deepEqual(bounds(edges), [0, 223, 1, 34])
edges.mark(5.9, 6, 7.1, 6.1, 1, map)
assert.deepEqual(bounds(edges), [0, 222, n, 226])
edges.mark(0, 0, 1e8, 1e8, 1, map)
assert.deepEqual(bounds(edges), [0, 0, n, n])

// Repeated straight runs across both positive and negative texture seams.
for (const fps of [30, 60]) {
  const s = new Settling()
  let area = 0
  for (let frame = 0; frame < fps * 20; frame++) {
    const x = -84 + (frame * 20) / fps, z = -64
    map.x = Math.round(x / 2) * 2
    map.z = z
    s.centre(map.x, map.z, map.size)
    s.mark(x - 20 / fps, z, x, z, 0.9, map)
    for (let i = 0; i < 60 / fps; i++) {
      const [, , w, h] = bounds(s, Math.round((x - 11) * scale), (z - 7) * scale)
      area += w * h
    }
    if (frame === fps - 1) assert.ok(area < 0.4 * n * n * 60, 'sparse trail should use less than 40% of the full patch in the first second')
    assert.ok(s.cells.size < 100, 'old cells must leave the rolling window')
  }
}
console.log('ok   Low snow settling bounds')
