// The mountain in squares of 256 m, each simplified beforehand to several levels of detail. Flat
// slopes get by with a few big triangles, ridges and gullies keep many small ones. The level says
// how far (m) the simpler shape may be off.
import { X0, Z0, GRID, CELL } from './grid.js'
import { N } from './world.js'
import { min, max, abs, floor, hypot } from './math.js'

export const CELLS = 32, WIDE = CELLS * CELL, COUNT = GRID / CELLS
export const LEVELS = [2, 5, 11, 25]
const M = CELLS + 1, HALF = CELLS * CELLS * 2 - 2, ALL = HALF + CELLS * CELLS * 2

// Every right-angled triangle that comes from halving the square again and again: the ends of its
// long side. The same for all chunks. After Evans, Kirkpatrick and Townsend.
const ends = new Uint8Array(ALL * 4)
for (let k = 0; k < ALL; k++) {
  let id = k + 2, ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0
  if (id & 1) bx = by = cx = CELLS
  else ax = ay = cy = CELLS
  while ((id >>= 1) > 1) {
    const mx = (ax + bx) >> 1, my = (ay + by) >> 1
    if (id & 1) [bx, by, ax, ay] = [ax, ay, cx, cy]
    else [ax, ay, bx, by] = [bx, by, cx, cy]
    cx = mx
    cy = my
  }
  ends.set([ax, ay, bx, by], k * 4)
}

export class Chunks {
  constructor(world) {
    this.H = world.H
    this.list = []
    const y = new Float32Array(M * M), off = new Float32Array(M * M)
    for (let cj = 0; cj < COUNT; cj++)
      for (let ci = 0; ci < COUNT; ci++) {
        this.heights(ci * CELLS, cj * CELLS, y)
        this.#errors(y, off)
        let low = 1e9, high = -1e9
        for (const v of y) (low = min(low, v)), (high = max(high, v))
        const x = X0 + ci * WIDE, z = Z0 + cj * WIDE
        this.list.push({ x: x + WIDE / 2, z: z + WIDE / 2, low, high, tops: [0.1, 0.5, 0.9].flatMap((a) => [0.1, 0.5, 0.9].map((b) => [x + a * WIDE, this.#top(y, a, b), z + b * WIDE])), levels: LEVELS.map((far) => this.#mesh(y, off, far, x, z)) })
      }
  }
  // The smooth surface that is drawn close by, at the corners of the 8 m cells.
  heights(i0, j0, out) {
    const { H } = this, at = (i, j) => H[max(0, min(N - 1, j)) * N + max(0, min(N - 1, i))]
    for (let j = 0; j < M; j++)
      for (let i = 0; i < M; i++) {
        const a = (i0 + i) * 2, b = (j0 + j) * 2 // the heights are 4 m apart
        out[j * M + i] = (16 * at(a, b) + 4 * (at(a - 1, b) + at(a + 1, b) + at(a, b - 1) + at(a, b + 1)) + at(a - 1, b - 1) + at(a + 1, b - 1) + at(a - 1, b + 1) + at(a + 1, b + 1)) / 36
      }
  }
  // The highest point of a ninth of the square.
  #top(y, a, b) {
    const i0 = floor(a * 0.84 * M), j0 = floor(b * 0.84 * M), n = floor(M / 3) + 1
    let top = -1e9
    for (let j = j0; j < min(M, j0 + n + 3); j++) for (let i = max(0, i0 - 3); i < min(M, i0 + n + 3); i++) top = max(top, y[j * M + i])
    return top
  }
  // How far off the surface is at each corner if it is left out, or anything that hangs on it.
  #errors(y, off) {
    off.fill(0)
    for (let k = ALL - 1; k >= 0; k--) {
      const ax = ends[k * 4], ay = ends[k * 4 + 1], bx = ends[k * 4 + 2], by = ends[k * 4 + 3]
      const mx = (ax + bx) >> 1, my = (ay + by) >> 1, cx = mx + my - ay, cy = my + ax - mx, m = my * M + mx
      off[m] = max(off[m], abs((y[ay * M + ax] + y[by * M + bx]) / 2 - y[m]))
      if (k < HALF) off[m] = max(off[m], off[((ay + cy) >> 1) * M + ((ax + cx) >> 1)], off[((by + cy) >> 1) * M + ((bx + cx) >> 1)])
    }
  }
  #mesh(y, off, far, x0, z0) {
    const known = (this.known ||= new Int16Array(M * M)).fill(-1), v = [], index = []
    const corner = (x, z) => {
      const id = z * M + x
      let k = known[id]
      if (k < 0) {
        known[id] = k = v.length / 3
        v.push(x0 + x * CELL, y[id], z0 + z * CELL)
      }
      return k
    }
    // A strip hangs down from the rim, so that no gap shows next to a chunk of another level.
    const drop = far * 2.5 + 1.5, hang = (a, b) => {
      const n = v.length / 3
      v.push(v[a * 3], v[a * 3 + 1] - drop, v[a * 3 + 2], v[b * 3], v[b * 3 + 1] - drop, v[b * 3 + 2])
      index.push(a, n, b, b, n, n + 1)
    }
    const rim = (ax, ay, bx, by) => (ax === bx && (ax === 0 || ax === CELLS)) || (ay === by && (ay === 0 || ay === CELLS))
    const strips = []
    const split = (ax, ay, bx, by, cx, cy) => {
      const mx = (ax + bx) >> 1, my = (ay + by) >> 1
      if (abs(ax - cx) + abs(ay - cy) > 1 && off[my * M + mx] > far) {
        split(cx, cy, ax, ay, mx, my)
        split(bx, by, cx, cy, mx, my)
        return
      }
      const a = corner(ax, ay), b = corner(bx, by), c = corner(cx, cy)
      index.push(a, b, c)
      if (rim(ax, ay, bx, by)) strips.push([a, b])
      if (rim(bx, by, cx, cy)) strips.push([b, c])
      if (rim(cx, cy, ax, ay)) strips.push([c, a])
    }
    split(0, 0, CELLS, CELLS, CELLS, 0)
    split(CELLS, CELLS, 0, 0, 0, CELLS)
    for (const [a, b] of strips) hang(a, b)
    return { v: new Float32Array(v), index: new Uint16Array(index) }
  }

  // Put everything between `from` and `to` metres (as the crow flies, on the map) together in
  // `out` { v, index }, nearest first. `seen(chunk)`: is it in view? `far`: where each level begins.
  gather(eye, from, to, far, seen, out) {
    const all = (this.found ||= [])
    all.length = 0
    for (const c of this.list) {
      const dx = abs(c.x - eye.x), dz = abs(c.z - eye.z), near = hypot(max(0, dx - WIDE / 2), max(0, dz - WIDE / 2))
      if (near > to || max(dx, dz) + WIDE / 2 < from || !seen(c)) continue
      c.away = near
      all.push(c)
    }
    all.sort((a, b) => a.away - b.away)
    let nv = 0, ni = 0
    for (const c of all) {
      let l = 0
      while (l < LEVELS.length - 1 && c.away >= far[l]) l++
      const { v, index } = c.levels[l]
      if (nv + v.length > out.v.length || ni + index.length > out.index.length) break
      out.v.set(v, nv)
      const first = nv / 3
      for (let k = 0; k < index.length; k++) out.index[ni + k] = index[k] + first
      nv += v.length
      ni += index.length
    }
    out.corners = nv / 3
    out.count = ni
    return out
  }
}
