// Where the powder is still on the move. Settling it costs a phone a good deal, and most of the snow
// round a skier lies untouched, so this keeps a list of the squares that need it: 1 m each, wrapping
// round like the map they belong to.
import { min, max, floor, ceil } from './math.js'

// A square settles for four seconds after something went through it, a sixtieth at a time.
// 0: no loose snow here. 1: loose, but at rest. More: so many steps to go, and one.
const FULL = 241

export class Unsettled {
  // `size`: of the map, a power of two. `patch`: how much of it is looked at in one go (both in m).
  // `call`: copying one more piece costs as much as settling so many squares.
  constructor(size, patch, call) {
    Object.assign(this, { size, patch, call })
    this.left = new Uint8Array(size * size)
    // The first and last busy square of each row. The patch may start halfway a square, hence one more.
    this.rows = [new Int16Array(patch + 1), new Int16Array(patch + 1)]
    this.columns = [new Int16Array(patch + 1), new Int16Array(patch + 1)]
  }
  // Something went from a to b, and the snow gives way up to r metres to its sides. A shallow track
  // only sets off snow that was loose before.
  touch(ax, az, bx, bz, r, deep) {
    const { size, left } = this, wrap = size - 1
    for (let j = floor(min(az, bz) - r), z1 = max(az, bz) + r; j < z1; j++)
      for (let i = floor(min(ax, bx) - r), x1 = max(ax, bx) + r; i < x1; i++) {
        const k = (j & wrap) * size + (i & wrap)
        if (deep || left[k]) left[k] = FULL
      }
  }
  // Fresh snow in this part of the map, in metres from its corner.
  wipe(x0, z0, x1, z1) {
    for (let j = floor(z0); j < z1; j++) this.left.fill(0, j * this.size + floor(x0), j * this.size + ceil(x1))
  }
  // What to settle in the patch with its corner at (x, z), for so many steps: boxes [x, z, width,
  // height] in metres from that corner.
  take(x, z, steps) {
    const { size, patch: n, left, rows, columns } = this, wrap = size - 1, x0 = floor(x), z0 = floor(z), dx = x - x0, dz = z - z0
    for (const [first, last] of [rows, columns]) first.fill(n + 1), last.fill(-1)
    for (let j = 0; j < n + dz; j++) for (let i = 0; i < n + dx; i++) {
      const k = ((z0 + j) & wrap) * size + ((x0 + i) & wrap)
      if (left[k] < 2) continue
      left[k] = max(1, left[k] - steps)
      rows[0][j] = min(rows[0][j], i)
      rows[1][j] = i
      columns[0][i] = min(columns[0][i], j)
      columns[1][i] = j
    }
    // Slices along or across: whichever fits the track better.
    const a = this.#slice(...rows), b = this.#slice(...columns)
    const list = a.cost <= b.cost ? a.list.map(([j0, i0, j1, i1]) => [i0, j0, i1, j1]) : b.list
    return list.map(([i0, j0, i1, j1]) => {
      const x = max(0, i0 - dx), z = max(0, j0 - dz)
      return [x, z, min(n, i1 - dx) - x, min(n, j1 - dz) - z]
    })
  }
  // The cheapest way to cover it with slices of one or more rows. When there is a lot, that is a
  // single slice, at worst all of the patch. As [row, square, last row, last square], both one past.
  #slice(first, last) {
    const { call } = this, n = first.length, best = [0], from = [0], list = []
    for (let j = 0; j < n; j++) {
      best[j + 1] = last[j] < 0 ? best[j] : Infinity
      from[j + 1] = j
      if (last[j] >= 0) for (let i = j, a = n, b = -1; i >= 0; i--) {
        a = min(a, first[i])
        b = max(b, last[i])
        const cost = best[i] + (j + 1 - i) * (b + 1 - a) + call
        if (cost < best[j + 1]) (best[j + 1] = cost), (from[j + 1] = i)
      }
    }
    for (let j = n; j > 0; j = from[j]) {
      if (last[j - 1] < 0) continue
      list.push([from[j], min(...first.subarray(from[j], j)), j, max(...last.subarray(from[j], j)) + 1])
    }
    return { cost: best[n], list }
  }
}
