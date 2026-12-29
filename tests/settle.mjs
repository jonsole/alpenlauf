// Where the powder is settled: all of the track, and little else.
import assert from 'node:assert/strict'
import { Unsettled } from '../dist/src/settle.js'

// Both for a map of 64 m, and for a finer one of 32 m with a smaller patch.
for (const [SIZE, PATCH, CALL] of [[64, 26, 32], [32, 14, 8]]) {
  const IN = 0.53 // a point in each square metre of the patch, never on an edge
  const area = (list) => list.reduce((sum, [, , w, h]) => sum + w * h, 0)
  // Skis along a line that starts at (x, z): heading(t) and metres per second. Returns the work done.
  const ski = (u, { x, z, v, heading, hz = 60, secs = 1 }, look) => {
    let squares = 0, pieces = 0, due = 0
    for (let i = 0; i < secs * 60; i++) {
      const a = heading(i / 60), dx = Math.cos(a) * v, dz = Math.sin(a) * v, k = Math.min(PATCH / 2 - 3, v * 0.7) / v
      u.touch(x, z, (x += dx / 60), (z += dz / 60), 1.2, true)
      if ((i + 1) % (60 / hz)) continue
      const [x0, z0] = [x - dx * k, z - dz * k].map((c) => Math.round((c - PATCH / 2) * 16) / 16), before = u.left.slice(), list = u.take(x0, z0, 60 / hz)
      squares += area(list) * (60 / hz)
      pieces += list.length * (60 / hz)
      look?.(list, x0, z0, before)
    }
    return { squares, pieces }
  }
  const straight = { x: 44, z: 32, v: 20, heading: () => 0 }, crossing = { x: 44, z: 40, v: 14, heading: (t) => 0.4 + 2.3 * Math.sin(1.6 * t), secs: 4 }

  // Every square on the move is in exactly one box, and no box leaves the patch: on all sorts of turns,
  // over the borders of the map, on either side of zero.
  for (const trace of [straight, crossing, { ...crossing, x: -3, z: -70 }, { x: 60, z: 60, v: 20, heading: () => 0.8, secs: 3 }, { x: 5, z: 5, v: 3, heading: (t) => t * 2, secs: 8 }]) {
    const u = new Unsettled(SIZE, PATCH, CALL)
    ski(u, trace, (list, x0, z0, before) => {
      const hit = new Uint8Array(PATCH * PATCH)
      for (const [x, z, w, h] of list) {
        assert.ok(x >= 0 && z >= 0 && w > 0 && h > 0 && x + w <= PATCH && z + h <= PATCH)
        for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) hit[j * PATCH + i] += i + IN > x && i + IN < x + w && j + IN > z && j + IN < z + h
      }
      for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) {
        const n = hit[j * PATCH + i]
        assert.ok(n === 1 || (n === 0 && before[(Math.floor(z0 + j + IN) & (SIZE - 1)) * SIZE + (Math.floor(x0 + i + IN) & (SIZE - 1))] < 2), `${i} ${j} is settled ${n} times`)
      }
      assert.ok(area(list) + list.length * CALL <= (PATCH + 1) ** 2 + CALL, 'never dearer than all of it')
    })
  }

  // The work of one second, against 60 times the whole patch.
  const whole = 60 * PATCH * PATCH, one = ski(new Unsettled(SIZE, PATCH, CALL), straight), turns = ski(new Unsettled(SIZE, PATCH, CALL), crossing)
  assert.ok(one.squares < whole * (4 / PATCH) && one.pieces === 60, JSON.stringify(one))
  assert.ok(turns.squares < whole * 4 * (6.5 / PATCH) && turns.pieces < 60 * 4 * 2.5, JSON.stringify(turns))
  // The same at 30 frames a second, and where the map wraps round.
  for (const trace of [straight, crossing]) {
    const [a, b, c] = [trace, { ...trace, hz: 30 }, { ...trace, x: trace.x + 21, z: trace.z - 104 }].map((t) => {
      const u = new Unsettled(SIZE, PATCH, CALL)
      return { ...ski(u, t), left: u.left.reduce((s, v) => s + v) }
    })
    assert.ok(Math.abs(a.squares / b.squares - 1) < 0.05 && Math.abs(a.left / b.left - 1) < 0.02, JSON.stringify([a, b]))
    assert.deepEqual(a, c)
  }

  // Ploughed all over: one piece, all of the patch.
  const u = new Unsettled(SIZE, PATCH, CALL)
  for (let z = 0; z < SIZE; z += 2) u.touch(0, z, SIZE, z, 1, true)
  for (const at of [50, 50.25]) assert.deepEqual(u.take(at, at, 1), [[0, 0, PATCH, PATCH]])
  // Snow comes to rest after four seconds of work, not before; what was left behind waits.
  u.wipe(0, 0, SIZE, SIZE)
  assert.deepEqual(u.take(0, 0, 1), [], 'fresh snow lies still')
  u.touch(10.5, 10.5, 11.5, 10.5, 1, true)
  for (let i = 0; i < 99; i++) assert.deepEqual(u.take(0, 0, 2), [[9, 9, 4, 3]])
  assert.deepEqual(u.take(9.25, 0.5, 2), [[0, 8.5, 3.75, 3]], 'a patch that starts halfway a square')
  for (let i = 0; i < 300; i++) assert.deepEqual(u.take(16, 16, 2), [])
  for (let i = 0; i < 20; i++) assert.equal(u.take(0, 0, 2).length, 1)
  assert.deepEqual(u.take(0, 0, 2), [])
  // A shallow track wakes loose snow, but doesn't loosen any.
  u.touch(12.5, 0, 12.5, 13, 0.4, false)
  assert.deepEqual(u.take(0, 0, 1), [[12, 9, 1, 3]])
  // Only the strip that comes round is forgotten.
  u.wipe(0, 0, SIZE, SIZE)
  u.touch(1, 1, 7, 7, 0.5, true)
  u.wipe(0, 0, 4, SIZE)
  assert.deepEqual(u.take(0, 0, 1), [[4, 0, 4, 8]])
  const share = (w, secs) => Math.round((w.squares / whole / secs) * 100)
  console.log(`Settling: all checks passed (${PATCH} m: ${share(one, 1)}% of the patch on a straight line, ${share(turns, 4)}% on crossing turns)`)
}
