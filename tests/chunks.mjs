// The simplified ground: as close to the real shape as each level promises, without holes.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadWorld } from '../dist/src/world.js'
import { Chunks, LEVELS, WIDE, COUNT } from '../dist/src/chunks.js'

const world = await loadWorld(async (name) => {
  const b = await readFile(new URL('../dist/world/' + name, import.meta.url))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
})
const t = performance.now(), chunks = new Chunks(world), took = performance.now() - t
assert.equal(chunks.list.length, COUNT * COUNT)
const exact = new Float32Array(33 * 33), sizes = LEVELS.map(() => 0)
let bytes = 0
for (const [n, c] of chunks.list.entries())
  for (const [l, { v, index }] of c.levels.entries()) {
    sizes[l] += index.length / 3
    bytes += v.byteLength + index.byteLength
    if (n % 37) continue
    chunks.heights((n % COUNT) * 32, Math.floor(n / COUNT) * 32, exact)
    const x0 = c.x - WIDE / 2, z0 = c.z - WIDE / 2, seen = new Uint8Array(33 * 33)
    let area = 0
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, d] = [0, 1, 2].map((i) => [0, 1, 2].map((j) => v[index[k + i] * 3 + j]))
      const e = b.map((q, i) => q - a[i]), f = d.map((q, i) => q - a[i]), up = e[2] * f[0] - e[0] * f[2]
      if (Math.abs(up) < 1e-6) {
        // A hanging strip: seen from outside.
        const out = [e[1] * f[2] - e[2] * f[1], e[0] * f[1] - e[1] * f[0]], mid = [(a[0] + b[0] + d[0]) / 3 - c.x, (a[2] + b[2] + d[2]) / 3 - c.z]
        const side = Math.abs(mid[0]) > Math.abs(mid[1]) ? out[0] * mid[0] : out[1] * mid[1]
        assert.ok(side > 0, 'a strip faces inwards')
        continue
      }
      assert.ok(up > 0, 'a triangle faces down')
      area += up / 2
      // How far off is it at the corners of the cells it covers?
      const [xs, zs] = [0, 2].map((i) => [a, b, d].map((p) => (p[i] - (i ? z0 : x0)) / 8))
      for (let j = Math.min(...zs); j <= Math.max(...zs); j++)
        for (let i = Math.min(...xs); i <= Math.max(...xs); i++) {
          const px = x0 + i * 8 - a[0], pz = z0 + j * 8 - a[2], s = (pz * f[0] - px * f[2]) / up, q = (e[2] * px - e[0] * pz) / up
          if (s < -1e-6 || q < -1e-6 || s + q > 1 + 1e-6) continue
          seen[j * 33 + i] = 1
          // Errors of a few steps can add up a little.
          assert.ok(Math.abs(a[1] + s * e[1] + q * f[1] - exact[j * 33 + i]) < LEVELS[l] * 3, `level ${l} is too far off`)
        }
    }
    assert.ok(Math.abs(area - WIDE * WIDE) < 1 && seen.every((s) => s), 'a hole')
  }
// Together in one list, nearest first.
const out = { v: new Float32Array(3e5), index: new Uint32Array(3e5) }
let most = 0
for (const run of world.runs) for (const f of [0.05, 0.3, 0.6, 0.9]) {
  const q = world.onRun(run, f * run.length)
  chunks.gather({ x: q.x, z: q.z }, 142, 1000, [320, 600, 1e9], () => true, out)
  most = Math.max(most, out.count / 3)
  assert.ok(out.count && out.index.subarray(0, out.count).every((k) => k < out.corners))
}
console.log(`Ground: all checks passed (${sizes.map((s) => Math.round(s / COUNT ** 2)).join(', ')} triangles in a chunk instead of 2048, ${(bytes / 1e6).toFixed(1)} MB, ${took.toFixed(0)} ms, at most ${most} all round)`)
