// The mountain as data: heights, snow surfaces, pistes, trees, buildings and lifts.
// Nothing here touches the DOM or WebGL, so the tests and the physics use exactly what is drawn.
import { GRID, CELL, X0, Z0, UNIT, SIZE, FAR_UNIT } from './grid.js'
import { liftLines } from './lift-lines.js'
import { buildPark, sideJumps, buildBridge } from './park.js'
import { clamp, mix, smooth, noise, fbm, hash, random, hypot, floor, min, max, abs, cos, sin, sqrt, PI, atan2 } from './math.js'

export const N = GRID * 2, // the run-time grid has 4 m cells
  STEP = CELL / 2
export const WIND = [0.6, 0.8] // it blows towards the south-east
export const MOGUL_K = (PI * 2) / 8.6,
  MOGUL_H = 0.62
export const HOME = { x: 0, z: -95 }

export const SNOW = {
  corduroy: { name: 'Corduroy', note: 'Fast and grippy', friction: 0.021, drag: 0.0041, grip: 15, sink: 0.02, hard: 0.7 },
  powder: { name: 'Powder', note: 'Deep and floaty', friction: 0.034, drag: 0.0056, grip: 10.5, sink: 1.05, hard: 0 },
  ice: { name: 'Ice', note: 'Quick, little grip', friction: 0.01, drag: 0.0037, grip: 5.6, sink: 0.004, hard: 1 },
  mogul: { name: 'Moguls', note: 'Bumps. Stay loose', friction: 0.027, drag: 0.0048, grip: 13.5, sink: 0.05, hard: 0.55 },
  crust: { name: 'Wind crust', note: 'Hard and rippled', friction: 0.03, drag: 0.0047, grip: 8.6, sink: 0.05, hard: 0.85 },
  slush: { name: 'Spring slush', note: 'Heavy and slow', friction: 0.042, drag: 0.005, grip: 12, sink: 0.09, hard: 0.35 },
}

// Follow a direction across the grid and record how far each cell lies below the highest
// ground upwind of it. Used for wind shelter and for the sun's shadows.
export function sweep(h, n, cell, dx, dz, fall, reach = 1e9) {
  const out = new Float32Array(n * n),
    flip = abs(dx) > abs(dz),
    a = flip ? dz : dx,
    b = flip ? dx : dz
  const lean = a / abs(b),
    dir = b > 0 ? 1 : -1,
    drop = hypot(1, lean) * cell * fall
  const index = flip ? (i, j) => i * n + j : (i, j) => j * n + i
  let prev = new Float32Array(n).fill(-1e9),
    next = new Float32Array(n)
  for (let s = 0; s < n; s++) {
    const j = dir > 0 ? s : n - 1 - s
    for (let i = 0; i < n; i++) {
      const u = i - lean,
        k = floor(u),
        f = u - k
      const from = k < 0 || k >= n - 1 ? -1e9 : prev[k] * (1 - f) + prev[k + 1] * f
      const q = index(i, j),
        y = h[q],
        cast = min(from - drop, y + reach)
      out[q] = max(0, cast - y)
      next[i] = max(y, cast)
    }
    ;[prev, next] = [next, prev]
  }
  return out
}
function blur(src, n, passes = 1) {
  let a = src,
    b = new Float32Array(n * n)
  for (let p = 0; p < passes * 2; p++) {
    const s = p % 2 ? n : 1
    for (let k = 0; k < n * n; k++) b[k] = (a[max(0, k - s)] + 2 * a[k] + a[min(n * n - 1, k + s)]) / 4
    ;[a, b] = [b, a === src ? new Float32Array(n * n) : a]
  }
  return a
}
// Cubic B-spline subdivision: twice the resolution, and no visible facets.
function subdivide(src, n) {
  const m = n * 2,
    half = new Float32Array(n * m),
    out = new Float32Array(m * m)
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const at = (k) => src[j * n + clamp(k, 0, n - 1)]
      half[j * m + i * 2] = (at(i - 1) + 4 * at(i) + at(i + 1)) / 6
      half[j * m + i * 2 + 1] = (at(i - 1) + 23 * at(i) + 23 * at(i + 1) + at(i + 2)) / 48
    }
  for (let j = 0; j < n; j++) {
    const a = max(0, j - 1) * m, b = j * m, c = min(n - 1, j + 1) * m, d = min(n - 1, j + 2) * m
    for (let i = 0; i < m; i++) {
      out[j * 2 * m + i] = (half[a + i] + 4 * half[b + i] + half[c + i]) / 6
      out[(j * 2 + 1) * m + i] = (half[a + i] + 23 * half[b + i] + 23 * half[c + i] + half[d + i]) / 48
    }
  }
  return out
}

export class World {
  constructor(resort, heights, far) {
    this.fresh = 0 // new snow (m), kept up to date by the weather
    this.lake = resort.lake
    this.peaks = resort.peaks
    this.far = Float32Array.from(far, (v) => v * FAR_UNIT)
    const base = Float32Array.from(heights, (v) => v * UNIT)
    this.runs = resort.runs.map((r) => this.#measure(r, base))
    this.crossings = resort.crossings
    // Traverses are pistes too, only narrow ones that end at another run.
    this.links = resort.links.map((l) => ({ ...this.#measure({ name: l.name, colour: 'blue', path: l.path, width: l.path.map(() => 7.5) }, base), link: true }))
    this.pistes = [...this.runs, ...this.links]
    this.trails = resort.trails.map((t) => {
      let gone = 0
      const pts = t.path.map(([x, z], i) => ({ x, z, w: 4.2, s: (gone += i ? hypot(x - t.path[i - 1][0], z - t.path[i - 1][1]) : 0) }))
      return { name: t.name, pts, length: gone, trail: true, colour: 'trail' }
    })
    this.lifts = resort.lifts.map((l) => this.#lift(l))
    this.#pistes()
    this.#village()
    this.#wind(base)
    this.H = subdivide(base, GRID)
    this.#rolls()
    this.bridges = resort.bridges.map((b) => buildBridge(b, this))
    this.lines = liftLines(this.lifts, (x, z) => this.ground(x, z), (x, z) => (this.#onBridge(x, z, 5) ? -99 : min(this.sample(this.edge, x, z), this.sample(this.trailEdge, x, z) + 1)))
    this.#solids()
    this.#forest()
    this.#shapes()
    this.#lamps()
    this.#hideBells()
    this.tracks = new Map() // skied powder, by 1.5 m cell
  }

  // No piste is perfectly smooth: low rolls, a ski length or three apart, keep the knees working.
  #rolls() {
    const n = GRID * 2
    for (let j = 2; j < n - 2; j++)
      for (let i = 2; i < n - 2; i++) {
        const k = (j >> 1) * GRID + (i >> 1)
        if (this.edge[k] > 6) continue
        const x = X0 + i * STEP, z = Z0 + j * STEP, run = this.pistes[this.runAt[k] - 1], much = run.snow === 'park' ? 0.25 : run.snow === 'ice' ? 0.6 : 1
        this.H[j * n + i] += much * smooth(6, 0, this.edge[k]) * smooth(150, 330, hypot(x, z)) * (0.3 * noise(x / 10.5, z / 10.5, 220) + 0.34 * noise(x / 21, z / 21, 221))
      }
  }

  // Lift stations stand beside the village, just below a summit, or next to a run.
  #lift(l) {
    const place = (p) => {
      if (Array.isArray(p)) return p
      if (typeof p === 'string') {
        const top = this.peaks.find((q) => q.id === p), d = hypot(top.x - l.from[0], top.z - l.from[1]), k = 1 - 14 / d
        return [mix(l.from[0], top.x, k), mix(l.from[1], top.z, k)]
      }
      const run = this.runs.find((r) => r.n === p.run), q = this.onRun(run, p.at * run.length), d = hypot(q.dx, q.dz), off = (q.w + p.off) * p.side
      return [q.x - (q.dz / d) * off, q.z + (q.dx / d) * off]
    }
    const path = [place(l.from), place(l.to)]
    // Where people get off, and which run is next to it.
    const home = Array.isArray(l.from)
    return { ...l, path, home, top: typeof l.to === 'string' ? this.peaks.find((q) => q.id === l.to) : null, beside: l.to.run, foot: l.from.run }
  }

  #measure(run, base) {
    let gone = 0
    const pts = run.path.map(([x, z], i) => {
      if (i) gone += hypot(x - run.path[i - 1][0], z - run.path[i - 1][1])
      return { x, z, w: run.width[i], s: gone }
    })
    const y = (p) => base[clamp(Math.round((p.z - Z0) / CELL), 0, GRID - 1) * GRID + clamp(Math.round((p.x - X0) / CELL), 0, GRID - 1)]
    return { ...run, path: undefined, width: undefined, pts, length: gone, drop: y(pts[0]) - y(pts.at(-1)) }
  }

  // Signed distance across each run, distance outside its edge, and which run it is.
  #pistes() {
    const n = GRID * GRID
    this.across = new Float32Array(n).fill(99)
    this.edge = new Float32Array(n).fill(64)
    this.runAt = new Uint8Array(n)
    this.along = new Float32Array(n)
    this.trailEdge = new Float32Array(n).fill(40)
    this.trailNear = new Map() // which pieces of trail pass within 10 m of each square of 16 m
    for (const t of this.trails)
      for (let i = 1; i < t.pts.length; i++) {
        const a = t.pts[i - 1], b = t.pts[i], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1
        for (let u = floor((min(a.x, b.x) - 10) / 16); u <= (max(a.x, b.x) + 10) / 16; u++)
          for (let v = floor((min(a.z, b.z) - 10) / 16); v <= (max(a.z, b.z) + 10) / 16; v++) {
            const k = this.#square(u * 16, v * 16)
            if (!this.trailNear.has(k)) this.trailNear.set(k, [])
            this.trailNear.get(k).push([t, i])
          }
        for (let j = floor((min(a.z, b.z) - 44 - Z0) / CELL); j <= (max(a.z, b.z) + 44 - Z0) / CELL; j++)
          for (let k = floor((min(a.x, b.x) - 44 - X0) / CELL); k <= (max(a.x, b.x) + 44 - X0) / CELL; k++) {
            const px = X0 + k * CELL - a.x, pz = Z0 + j * CELL - a.z, f = clamp((px * dx + pz * dz) / l2), q = j * GRID + k
            this.trailEdge[q] = min(this.trailEdge[q], hypot(px - f * dx, pz - f * dz) - a.w)
          }
      }
    // The streets and the square of the village are trodden too, and the snow in front of its chairlift.
    const chairAt = this.lifts.find((l) => l.id === 'alm').path[0]
    for (let j = floor((-70 - Z0) / CELL); j <= (290 - Z0) / CELL; j++)
      for (let k = floor((-330 - X0) / CELL); k <= (420 - X0) / CELL; k++) {
        const x = X0 + k * CELL, z = Z0 + j * CELL, q = j * GRID + k
        const street = abs(z - (72 + 10 * sin(x / 60))) - 5 + max(0, abs(x) - 250), lane = abs(x) - 5 + max(0, z - 210), square = hypot(x / 1.7, z - 24) - 38, chair = hypot(x - chairAt[0], z - chairAt[1]) - 24
        this.trailEdge[q] = min(this.trailEdge[q], street, lane, square, chair)
      }
    const reach = 64
    for (const [id, run] of this.pistes.entries())
      for (let i = 1; i < run.pts.length; i++) {
        const a = run.pts[i - 1], b = run.pts[i], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1, l = sqrt(l2)
        const i0 = max(0, floor((min(a.x, b.x) - reach - X0) / CELL)), i1 = min(GRID - 1, Math.ceil((max(a.x, b.x) + reach - X0) / CELL))
        const j0 = max(0, floor((min(a.z, b.z) - reach - Z0) / CELL)), j1 = min(GRID - 1, Math.ceil((max(a.z, b.z) + reach - Z0) / CELL))
        for (let j = j0; j <= j1; j++)
          for (let k = i0; k <= i1; k++) {
            const px = X0 + k * CELL - a.x, pz = Z0 + j * CELL - a.z
            const t = clamp((px * dx + pz * dz) / l2),
              d = hypot(px - t * dx, pz - t * dz),
              e = d - mix(a.w, b.w, t),
              q = j * GRID + k
            if (e < this.edge[q]) {
              this.edge[q] = e
              this.across[q] = (px * dz - pz * dx) / l
              this.runAt[q] = id + 1
              this.along[q] = a.s + t * l
            }
          }
      }
  }

  #village() {
    const rnd = random(77), list = []
    const clear = (x, z, r) =>
      list.every((b) => hypot(b.x - x, b.z - z) > r + max(b.l, b.w)) && this.lifts.every((l) => {
        const [a, c] = l.path, d = hypot(c[0] - a[0], c[1] - a[1]), ux = (c[0] - a[0]) / d, uz = (c[1] - a[1]) / d
        const s = (x - a[0]) * ux + (z - a[1]) * uz
        return s < -14 || abs((x - a[0]) * uz - (z - a[1]) * ux) > r + 7
      })
    // l and w are half the length and half the depth; turn is the heading of the ridge.
    list.push({ kind: 'church', x: -78, z: 118, l: 11, w: 5.5, h: 13.5, turn: 0.2 })
    list.push({ kind: 'hotel', x: 62, z: 96, l: 17, w: 8.5, h: 17.5, turn: -0.12 })
    list.push({ kind: 'hotel', x: -118, z: 62, l: 14, w: 7.5, h: 14.5, turn: 1.2 })
    list.push({ kind: 'hut', x: -30, z: 60, l: 9, w: 5.5, h: 7.4, turn: 0.05 })
    list.push({ kind: 'hut', x: 126, z: 28, l: 8, w: 5, h: 7, turn: -0.5 })
    for (let k = 0; k < 4000 && list.length < 66; k++) {
      const a = rnd() * PI * 2, r = 50 + 190 * rnd() ** 0.8, x = cos(a) * r * 1.45, z = 88 + sin(a) * r * 0.72
      const l = 5 + rnd() * 3, w = l * (0.72 + rnd() * 0.14)
      if (z < 34 && abs(x) < 130) continue
      if (abs(z - (72 + 10 * sin(x / 60))) < 8 || (abs(x) < 9 && z > 20)) continue // streets
      if (!clear(x, z, l + 2.5)) continue
      const facing = abs(z - 74) > 60 ? 0 : PI / 2
      list.push({ kind: 'chalet', x, z, l, w, h: 8 + rnd() * 3, turn: facing + (rnd() - 0.5) * 0.7 })
    }
    // Mountain huts beside the tops.
    for (const [i, p] of this.peaks.entries())
      list.push({ kind: 'hut', peak: p.id, x: p.x + (i % 2 ? 27 : -27), z: p.z - 9, l: 8, w: 5, h: 6.8, turn: 0.4 * (i - 1.5) })
    this.buildings = list
  }

  // Snow drifts settle in the lee of ridges; the windward side is scoured.
  #wind(base) {
    const n = GRID, count = n * n
    const lee = blur(sweep(base, n, CELL, WIND[0], WIND[1], 0.12, 60), n, 2)
    const open = sweep(base, n, CELL, WIND[0], WIND[1], 0.42, 60)
    const mean = blur(base, n, 14)
    this.drift = new Float32Array(count)
    this.scour = new Float32Array(count)
    this.ice = new Float32Array(count)
    this.mogul = new Float32Array(count)
    this.slush = new Float32Array(count)
    this.occlusion = new Float32Array(count)
    const add = new Float32Array(count)
    for (let j = 1; j < n - 1; j++)
      for (let i = 1; i < n - 1; i++) {
        const k = j * n + i, x = X0 + i * CELL, z = Z0 + j * CELL, y = base[k]
        const gx = (base[k + 1] - base[k - 1]) / (2 * CELL), gz = (base[k + n] - base[k - n]) / (2 * CELL), slope = hypot(gx, gz)
        const off = smooth(0, 22, this.edge[k]), home = hypot(x / 1.5, z - 60)
        this.occlusion[k] = clamp((mean[k] - y) / 34 + 0.12, 0, 0.8)
        const high = smooth(380, 860, y + 90 * noise(x / 300, z / 300, 201))
        const face = (gx * WIND[0] + gz * WIND[1]) // positive: the slope rises downwind, so it faces the wind
        const crest = clamp((y - mean[k]) / 16)
        this.scour[k] = clamp(high * (smooth(0.02, 0.42, face) * 0.75 + crest * 0.75) + 0.24 * noise(x / 120, z / 120, 202) * high) * off
        const shelter = clamp(lee[k] / 14) * (1 - smooth(0.75, 1.1, slope))
        this.drift[k] = clamp(0.42 + 0.75 * shelter - 0.9 * this.scour[k] + 0.25 * noise(x / 210, z / 210, 203))
        // Long dunes lie across the wind, with a gentle windward side and a steep lee.
        const u = x * WIND[0] + z * WIND[1], v = x * WIND[1] - z * WIND[0]
        const phase = u / 47 + 1.6 * noise(v / 120, u / 260, 204), f = phase - floor(phase)
        const dune = (f < 0.72 ? smooth(0, 0.72, f) : 1 - smooth(0.72, 1, f)) * smooth(-0.25, 0.35, noise(v / 95, u / 80, 205))
        const wild = off * smooth(2, 12, this.trailEdge[k]) * smooth(90, 330, home) * (1 - smooth(0.7, 1.05, slope))
        add[k] = wild * (min(3.4, lee[k] * 0.16) + dune * (0.5 + 1.5 * high) * (0.4 + shelter) + 0.75 * fbm(x / 34, z / 34, 2, 206))
        const run = this.runAt[k] && this.pistes[this.runAt[k] - 1], on = 1 - smooth(-3, 4, this.edge[k]), s = run ? this.along[k] / run.length : 0
        const patch = noise(x / 46, z / 90, 207)
        let ice = high * smooth(0.28, 0.5, patch) * 0.9
        if (run?.snow === 'ice') ice = max(ice, smooth(-0.32, 0.05, patch) * smooth(0.02, 0.06, s) * (1 - smooth(0.88, 0.94, s)))
        else if (run?.colour === 'blue') ice *= 0.35
        this.ice[k] = max(on * ice, high * this.scour[k] * smooth(0.3, 0.52, patch) * 0.9)
        // The lake is frozen, and the wind keeps some of it bare.
        const shore = hypot((x - this.lake.x) / this.lake.rx, (z - this.lake.z) / this.lake.rz)
        if (shore < 1) this.ice[k] = max(this.ice[k], (1 - smooth(0.88, 0.97, shore)) * smooth(-0.35, 0.1, noise(x / 60, z / 60, 209)))
        if (run?.snow === 'mogul') this.mogul[k] = (1 - smooth(-3.5, -0.3, this.edge[k])) * smooth(0.12, 0.16, s) * (1 - smooth(0.62, 0.68, s)) * smooth(0.16, 0.3, slope)
        this.slush[k] = (1 - smooth(14, 52, y + 22 * noise(x / 160, z / 160, 208))) * smooth(-1900, -900, z)
      }
    // Drifts pile up round the village houses.
    for (const b of this.buildings) {
      const r = max(b.l, b.w) + 9
      for (let j = floor((b.z - r - Z0) / CELL); j <= (b.z + r - Z0) / CELL; j++)
        for (let i = floor((b.x - r - X0) / CELL); i <= (b.x + r - X0) / CELL; i++) {
          const x = X0 + i * CELL - b.x, z = Z0 + j * CELL - b.z, d = hypot(x, z)
          const side = (x * WIND[0] + z * WIND[1]) / (d || 1)
          add[j * n + i] += 0.95 * smooth(r, r - 9, d) * (0.45 + 0.55 * side) * smooth(1, 7, this.edge[j * n + i]) * smooth(-2, 6, this.trailEdge[j * n + i])
        }
    }
    // The lift stations are kept clear.
    for (const l of this.lifts)
      for (const [x, z] of l.path) {
        const i0 = Math.round((x - X0) / CELL), j0 = Math.round((z - Z0) / CELL)
        for (let j = max(0, j0 - 5); j <= min(n - 1, j0 + 5); j++)
          for (let i = max(0, i0 - 5); i <= min(n - 1, i0 + 5); i++) add[j * n + i] *= smooth(14, 36, hypot(X0 + i * CELL - x, Z0 + j * CELL - z))
      }
    for (let k = 0; k < count; k++) base[k] += add[k]
  }

  #forest() {
    const n = GRID
    this.forest = new Float32Array(n * n)
    const lines = this.lifts.map((l) => {
      const [a, c] = l.path, d = hypot(c[0] - a[0], c[1] - a[1])
      return [a[0], a[1], (c[0] - a[0]) / d, (c[1] - a[1]) / d, d, l.kind === 'button']
    })
    for (let j = 2; j < n - 2; j++)
      for (let i = 2; i < n - 2; i++) {
        const k = j * n + i, x = X0 + i * CELL, z = Z0 + j * CELL, q = j * 2 * N + i * 2, y = this.H[q]
        const slope = hypot(this.H[q + 2] - this.H[q - 2], this.H[q + N * 2] - this.H[q - N * 2]) / (4 * STEP)
        // High round the runs, lower on the slopes behind them.
        const line = 1010 + 90 * noise(x / 420, z / 420, 210) - 330 * smooth(1900, 2800, hypot(x, z + 900))
        let d = (1 - smooth(line - 170, line + 40, y)) * (1 - smooth(0.78, 1.05, slope))
        // Glades and open meadows.
        d *= smooth(-0.3, 0.16, 0.16 + noise(x / 230, z / 230, 211) + 0.5 * noise(x / 80, z / 80, 212) + 0.1 * smooth(0, 0.6, slope))
        // Thick forest stands on both sides of the trails.
        d = max(d, 0.95 * smooth(34, 12, this.trailEdge[k]) * (1 - smooth(880, 1010, y)))
        // So it does beside the pistes, apart from a few gaps with a view.
        d = max(d, 0.9 * smooth(46, 16, this.edge[k]) * smooth(-0.34, -0.1, noise(x / 150, z / 150, 213)) * (1 - smooth(line - 90, line + 40, y)) * (1 - smooth(1, 1.3, slope)))
        d *= smooth(1, 6, this.edge[k])
        const home = 1 - smooth(215, 330, hypot(x / 1.5, z - 70))
        d = mix(d, 0.17 * smooth(20, 60, z) * smooth(2, 7, this.trailEdge[k]), home) * smooth(1.12, 1.3, hypot((x - this.lake.x) / this.lake.rx, (z - this.lake.z) / this.lake.rz))
        // The valley floor is farmland.
        d *= max(home, smooth(4, 34, abs(y) + 60 * smooth(-500, -900, z)))
        for (const [ax, az, ux, uz, len, drag] of lines) {
          const s = (x - ax) * ux + (z - az) * uz
          if (s > -20 && s < len + 20) d *= smooth(drag ? 4 : 8, drag ? 9 : 14, abs((x - ax) * uz - (z - az) * ux))
        }
        // Nobody skis the far slopes: fewer trees there keep the memory down on phones.
        this.forest[k] = d * (1 - 0.6 * smooth(2100, 3000, hypot(x, z + 900)))
      }
    // Trees on a jittered grid, grouped into square blocks.
    const gap = 9.1, count = floor(SIZE / gap)
    this.blockSize = 128
    this.blocks = Array.from({ length: (SIZE / this.blockSize) ** 2 }, () => [])
    const across = SIZE / this.blockSize
    for (let j = 1; j < count - 1; j++)
      for (let i = 1; i < count - 1; i++) {
        const x = X0 + (i + 0.08 + 0.84 * hash(i, j, 1)) * gap, z = Z0 + (j + 0.08 + 0.84 * hash(i, j, 2)) * gap
        const d = this.sample(this.forest, x, z)
        if (d < 0.05 || hash(i, j, 3) > d * 1.05 || this.sample(this.edge, x, z) < 2.4 || this.sample(this.trailEdge, x, z) < 1.2 || this.#onBridge(x, z, 12)) continue
        if (z > 0 && this.buildings.some((b) => hypot(b.x - x, b.z - z) < max(b.l, b.w) + 3.5)) continue
        const y = this.height(x, z), upper = smooth(640, 1010, y), r = hash(i, j, 4), old = hash(i, j, 5)
        // Kinds: 0 and 1 spruce, 2 slender spruce, 3 larch, 4 snow-covered dwarf at the tree line.
        const kind = upper * r > 0.52 ? 4 : r < 0.09 ? 3 : r < 0.42 ? 0 : r < 0.72 ? 1 : 2
        const h = kind === 4 ? 4 + 5 * old : mix(12 + 15 * old, 7 + 7 * old, upper) * mix(0.7, 1, d)
        this.blocks[floor((z - Z0) / this.blockSize) * across + floor((x - X0) / this.blockSize)].push({ x, y, z, h, kind, r: kind === 4 ? 0.8 : 0.22 + h * 0.012, spin: old * 40, tone: hash(i, j, 6), id: j * 1024 + i })
      }
    // Boulders on the open upper slopes.
    this.rocks = []
    const rnd = random(5)
    for (let k = 0; k < 26000 && this.rocks.length < 1500; k++) {
      const x = X0 + 500 + rnd() * (SIZE - 1000), z = Z0 + 500 + rnd() * 5400, y = this.height(x, z)
      const steep = 1 - this.normal(x, z, 4)[1]
      if (this.sample(this.edge, x, z) < 14 || this.sample(this.trailEdge, x, z) < 5 || rnd() > smooth(0.05, 0.28, steep) * smooth(260, 620, y)) continue
      this.rocks.push({ x, y, z, r: 0.8 + 2.6 * rnd() ** 2.4, spin: rnd() * 6.28, seed: rnd() })
    }
    for (const r of this.rocks) this.blocks[this.#block(r.x, r.z)].push({ ...r, rock: true, r: r.r * 0.85, h: r.r })
  }

  #block(x, z) {
    const n = SIZE / this.blockSize
    return clamp(floor((z - Z0) / this.blockSize), 0, n - 1) * n + clamp(floor((x - X0) / this.blockSize), 0, n - 1)
  }

  // Buildings, stations and towers as upright boxes.
  #solids() {
    this.solids = this.buildings.map((b) => {
      b.y = min(this.ground(b.x, b.z), this.ground(b.x + 4, b.z), this.ground(b.x - 4, b.z)) - 0.2
      return { x: b.x, z: b.z, l: b.l, w: b.w, turn: b.turn, top: b.y + b.h }
    })
    for (const line of this.lines)
      for (const t of line.towers)
        this.solids.push(line.drag ? { x: t.x, z: t.z, l: t.end ? 0.8 : 0.25, w: t.end ? 1 : 0.25, turn: Math.atan2(line.dx, line.dz), top: t.top } : { x: t.x, z: t.z, l: t.end ? line.half + 2.4 : 0.65, w: t.end ? 7.5 : 0.65, turn: Math.atan2(line.dx, line.dz), top: t.end ? t.base + 3 : t.top })
    // The bridge's piers stand either side of the run below.
    for (const b of this.bridges) for (const u of [-(b.reach - 15), b.reach - 15]) for (const v of [-4.6, 4.6]) this.solids.push({ x: b.x + b.dx * u + b.dz * v, z: b.z + b.dz * u - b.dx * v, l: 0.7, w: 0.7, turn: 0, top: b.deck(u) - 2.5, pier: b })
    for (const s of this.solids) s.reach = hypot(s.l, s.w) + 1
  }

  // Everything solid within `reach` of a point.
  *near(x, z, reach) {
    const s = this.blockSize
    for (let j = floor((z - reach - Z0) / s); j <= (z + reach - Z0) / s; j++)
      for (let i = floor((x - reach - X0) / s); i <= (x + reach - X0) / s; i++) {
        const block = this.blocks[j * (SIZE / s) + i]
        if (block && i >= 0 && i < SIZE / s) for (const t of block) if (abs(t.x - x) < reach && abs(t.z - z) < reach) yield t
      }
  }

  // Jumps, pipe, bowls and rails, looked up by 32 m squares.
  #shapes() {
    const park = buildPark(this.runs.find((r) => r.snow === 'park'), this)
    this.shapes = [...park.shapes, ...this.runs.filter((r) => !['park', 'mogul', 'ice'].includes(r.snow)).flatMap((r) => sideJumps(r, this))]
    this.rails = park.rails
    this.squares = new Map()
    const put = (key, x, z, r) => {
      for (let j = floor((z - r) / 32); j <= (z + r) / 32; j++) for (let i = floor((x - r) / 32); i <= (x + r) / 32; i++) {
        const k = i * 4096 + j
        if (!this.squares.has(k)) this.squares.set(k, { shapes: [], rails: [] })
        const [list, item] = key
        this.squares.get(k)[list].push(item)
      }
    }
    for (const f of this.shapes) {
      const [u0, u1, , v0, v1] = f.grid
      put(['shapes', f], f.x + (f.dx * (u0 + u1)) / 2, f.z + (f.dz * (u0 + u1)) / 2, hypot(u1 - u0, v1 - v0) / 2)
    }
    for (const r of this.rails) put(['rails', r], (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2, r.len / 2 + 2)
  }
  square(x, z) {
    return this.squares?.get(floor(x / 32) * 4096 + floor(z / 32))
  }
  // Height of any shaped snow here, above the ground.
  shape(x, z) {
    const here = this.square(x, z)
    let y = 0
    if (here) for (const f of here.shapes) y = max(y, f.up((x - f.x) * f.dx + (z - f.z) * f.dz, (x - f.x) * f.dz - (z - f.z) * f.dx))
    return y
  }
  // At the lip of the pipe or a bowl: the direction that leads out over it.
  wall(x, z) {
    const here = this.square(x, z)
    if (here) for (const f of here.shapes) {
      const w = f.wall?.((x - f.x) * f.dx + (z - f.z) * f.dz, (x - f.x) * f.dz - (z - f.z) * f.dx)
      if (w) return [f.dx * w[0] + f.dz * w[1], f.dz * w[0] - f.dx * w[1]]
    }
    return null
  }
  // The bridge deck here, if y is up at its level.
  deck(x, z, y) {
    for (const b of this.bridges || []) {
      const px = x - b.x, pz = z - b.z, u = px * b.dx + pz * b.dz, v = px * b.dz - pz * b.dx
      if (abs(u) > b.reach || abs(v) > b.half + 0.4) continue
      const top = b.deck(u)
      if (y > top - 2.4) return { b, u, v, top }
    }
    return null
  }
  #onBridge(x, z, room) {
    return (this.bridges || []).some((b) => abs((x - b.x) * b.dx + (z - b.z) * b.dz) < b.reach + 4 && abs((x - b.x) * b.dz - (z - b.z) * b.dx) < b.half + room)
  }

  // Night skiing. `lamps` holds warm bulbs on strings between the trees, and floodlights on masts.
  #lamps() {
    const strung = [[1, 0.36, 0.95], [2, 0.5, 0.95], [5, 0.62, 0.94], [11, 0.03, 0.93]], flood = [[8, 0.05, 0.93], [12, 0.05, 0.93]]
    this.strings = [] // each a list of bulbs, hung from post to post
    this.masts = []
    this.lit = new Set([...strung, ...flood].map(([n]) => n))
    const rnd = random(97)
    for (const [n, from, to] of strung) {
      const run = this.runs.find((r) => r.n === n)
      for (const side of [-1, 1]) {
        let last = null
        for (let s = from * run.length; s < to * run.length; s += 15 + rnd() * 5) {
          const p = this.onRun(run, s), l = hypot(p.dx, p.dz), ox = (-p.dz / l) * side, oz = (p.dx / l) * side
          const x = p.x + ox * (p.w + 6), z = p.z + oz * (p.w + 6)
          // Tie it to a tree if one stands near, or else to a post.
          let tree = null, best = 7
          for (const t of this.near(x, z, 7)) if (!t.rock && t.h > 9 && t.kind < 4 && this.sample(this.edge, t.x, t.z) > 3.2 && hypot(t.x - x, t.z - z) < best) (tree = t), (best = hypot(t.x - x, t.z - z))
          const e = this.sample(this.edge, x, z)
          if (!tree && (e < 3 || this.#onBridge(x, z, 4))) {
            last = null
            continue
          }
          const post = tree ? { x: tree.x - ox * (0.9 + tree.h * 0.17), z: tree.z - oz * (0.9 + tree.h * 0.17), tree: true } : { x, z }
          post.ground = this.ground(post.x, post.z)
          post.y = post.ground + 4.3 + 0.5 * rnd()
          if (last && hypot(post.x - last.x, post.z - last.z) < 34) this.strings.push([last, post])
          last = post
        }
      }
    }
    for (const [n, from, to] of flood) {
      const run = this.runs.find((r) => r.n === n)
      let side = 1
      for (let s = from * run.length; s < to * run.length; s += 52, side = -side) {
        const p = this.onRun(run, s), l = hypot(p.dx, p.dz), x = p.x + (-p.dz / l) * side * (p.w + 5), z = p.z + (p.dx / l) * side * (p.w + 5)
        if (this.sample(this.edge, x, z) < 3) continue
        this.masts.push({ x, z, y: this.ground(x, z), h: 11, nx: (p.dz / l) * side, nz: (-p.dx / l) * side })
      }
    }
    // The light they throw on the snow, as colours on the 8 m grid.
    this.glow = new Float32Array(GRID * GRID * 3)
    const shed = (x, z, h, reach, colour) => {
      for (let j = Math.ceil((z - reach - Z0) / CELL); j <= (z + reach - Z0) / CELL; j++)
        for (let i = Math.ceil((x - reach - X0) / CELL); i <= (x + reach - X0) / CELL; i++) {
          if (i < 0 || j < 0 || i >= GRID || j >= GRID) continue
          const d2 = ((X0 + i * CELL - x) ** 2 + (Z0 + j * CELL - z) ** 2) / (h * h), w = (1 / (1 + d2)) ** 1.5 * smooth(reach, reach * 0.6, sqrt(d2) * h)
          for (let c = 0; c < 3; c++) this.glow[(j * GRID + i) * 3 + c] += colour[c] * w
        }
    }
    for (const [a, b] of this.strings) shed((a.x + b.x) / 2, (a.z + b.z) / 2, 9, 36, [1.15, 0.6, 0.2])
    for (const m of this.masts) shed(m.x + m.nx * 13, m.z + m.nz * 13, 17, 66, [1.1, 1.2, 1.4])
    for (const b of this.buildings) shed(b.x, b.z, 12, 40, [0.7, 0.37, 0.13])
    for (const l of this.lines) for (const t of [l.towers[0], l.towers.at(-1)]) shed(t.x, t.z, 12, 48, [1.0, 0.8, 0.52])
  }

  onRun(run, s) {
    const p = run.pts
    let a = 0, b = p.length - 1
    while (b - a > 1) {
      const m = (a + b) >> 1
      if (p[m].s <= s) a = m
      else b = m
    }
    const t = clamp((s - p[a].s) / (p[b].s - p[a].s || 1))
    return { x: mix(p[a].x, p[b].x, t), z: mix(p[a].z, p[b].z, t), w: mix(p[a].w, p[b].w, t), dx: p[b].x - p[a].x, dz: p[b].z - p[a].z }
  }

  // Cowbells to find, mostly off the pistes.
  #hideBells() {
    const rnd = random(411)
    this.bells = []
    for (let k = 0; k < 20000 && this.bells.length < 24; k++) {
      const a = (rnd() - 0.5) * 1.9, r = 400 + 2500 * sqrt(rnd()), x = sin(a) * r, z = -cos(a) * r
      const y = this.height(x, z), n = this.normal(x, z, 5)[1], e = this.sample(this.edge, x, z)
      if (e < 16 || n < 0.86 || n > 0.985 || this.bells.some((b) => hypot(b.x - x, b.z - z) < 300)) continue
      let hit = false
      for (const t of this.near(x, z, 4)) hit ||= hypot(t.x - x, t.z - z) < 3 + t.r
      if (!hit) this.bells.push({ id: this.bells.length, x, y, z })
    }
  }

  // Bilinear read of an 8 m layer.
  sample(layer, x, z) {
    const u = clamp((x - X0) / CELL, 0, GRID - 1.001), v = clamp((z - Z0) / CELL, 0, GRID - 1.001), i = floor(u), j = floor(v), a = u - i, b = v - j, k = j * GRID + i
    return (layer[k] * (1 - a) + layer[k + 1] * a) * (1 - b) + (layer[k + GRID] * (1 - a) + layer[k + GRID + 1] * a) * b
  }

  // Smooth snow height without jumps built on top. The terrain vertex shader does the same sum.
  ground(x, z) {
    const u = clamp((x - X0) / STEP, 1, N - 3), v = clamp((z - Z0) / STEP, 1, N - 3), i = floor(u), j = floor(v), a = u - i, b = v - j
    const a2 = a * a, a3 = a2 * a, b2 = b * b, b3 = b2 * b
    const w0 = (1 - a) ** 3 / 6, w1 = (3 * a3 - 6 * a2 + 4) / 6, w2 = (-3 * a3 + 3 * a2 + 3 * a + 1) / 6, w3 = a3 / 6
    const H = this.H
    let k = (j - 1) * N + i, y = 0
    for (let r = 0; r < 4; r++, k += N) {
      const w = r === 0 ? (1 - b) ** 3 / 6 : r === 1 ? (3 * b3 - 6 * b2 + 4) / 6 : r === 2 ? (-3 * b3 + 3 * b2 + 3 * b + 1) / 6 : b3 / 6
      y += w * (w0 * H[k - 1] + w1 * H[k] + w2 * H[k + 1] + w3 * H[k + 2])
    }
    const m = this.sample(this.mogul, x, z)
    if (m > 0) y += m * MOGUL_H * (0.5 + 0.5 * cos((x + z) * MOGUL_K)) * (0.5 + 0.5 * cos((x - z) * MOGUL_K))
    // A bank of pushed snow lies along the edge of every piste.
    const e = (this.sample(this.edge, x, z) - 2.2) / 1.7
    if (e > -3 && e < 3) y += 0.42 * Math.exp(-e * e)
    return y
  }
  // `y` is where you are now: it tells the bridge from the run beneath it.
  height(x, z, y) {
    const d = y === undefined ? null : this.deck(x, z, y)
    if (d) return max(d.top, this.ground(x, z))
    return this.squares ? this.ground(x, z) + this.shape(x, z) : this.ground(x, z)
  }
  normal(x, z, span = 0.6, y) {
    const gx = (this.height(x + span, z, y) - this.height(x - span, z, y)) / (2 * span), gz = (this.height(x, z + span, y) - this.height(x, z - span, y)) / (2 * span), l = 1 / hypot(gx, 1, gz)
    return [-gx * l, l, -gz * l]
  }

  // How soft the powder is, from 0 (dense, packed by the wind) to 1 (so light you can hardly feel it).
  // It changes in patches from one slope to the next, is lightest in the shelter of trees and after
  // a snowfall. The terrain shader does the same sum, so you can see it coming.
  softness(x, z) {
    const a = sin(x / 43 + 1.7 * sin(z / 67)) * sin(z / 49 + 1.9 * sin(x / 73)), b = sin(x / 15 + 1.3 * sin(z / 21)) * sin(z / 17 + 1.5 * sin(x / 23))
    return clamp(0.43 + 0.68 * a + 0.16 * b + 0.22 * this.sample(this.forest, x, z) - 0.5 * this.sample(this.scour, x, z) - 0.6 * this.sample(this.slush, x, z) + 1.5 * this.fresh)
  }
  // The nearest point on a run or trail: how far along it is, and how far outside its edge you are.
  beside(path, x, z, from = 1, to = path.pts.length - 1) {
    let s = 0, w = 0, near = Infinity
    for (let i = from; i <= to; i++) {
      const a = path.pts[i - 1], b = path.pts[i], dx = b.x - a.x, dz = b.z - a.z
      const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)), d = hypot(x - a.x - dx * t, z - a.z - dz * t)
      if (d < near) [near, s, w] = [d, mix(a.s, b.s, t), mix(a.w, b.w, t)]
    }
    return { s, edge: near - w }
  }
  // The trail nearest to you, not just any that is close, and how far along it you are.
  #trailAt(x, z) {
    let trail, trailAlong = 0, best = 5
    for (const [t, i] of this.trailNear.get(this.#square(x, z)) || []) {
      const q = this.beside(t, x, z, i, i)
      if (q.edge < best) [trail, trailAlong, best] = [t, q.s, q.edge]
    }
    return { trail, trailAlong }
  }
  #square(x, z) {
    return floor(x / 16) * 4096 + floor(z / 16)
  }
  #bridgeAt(x, z) {
    return (this.bridges || []).find((b) => abs((x - b.x) * b.dx + (z - b.z) * b.dz) <= b.reach && abs((x - b.x) * b.dz - (z - b.z) * b.dx) <= b.half + 0.4)
  }
  // The snow underfoot: its main type, and how deep a ski sinks (0..1).
  surface(x, z, y) {
    const s = (layer) => this.sample(layer, x, z)
    // At a bridge two pistes lie above each other: the height tells which one you are on.
    const bridge = y === undefined ? null : this.#bridgeAt(x, z), high = bridge && this.deck(x, z, y)
    if (high) {
      const run = this.runs.find((r) => r.n === high.b.over)
      return { type: 'corduroy', ...SNOW.corduroy, deep: 0, packed: 1, edge: -4, run, along: this.beside(run, x, z).s }
    }
    const edge = s(this.edge), ice = s(this.ice), mogul = s(this.mogul), scour = s(this.scour), slush = s(this.slush), off = smooth(-0.5, 1.5, edge)
    const trail = smooth(3, -1, s(this.trailEdge)), packed = max(this.tracks.get(this.#cell(x, z)) || 0, trail * 0.75)
    const deep = off * clamp(s(this.drift) + 0.25) * (1 - scour) * (1 - 0.6 * packed)
    let type = 'corduroy'
    if (ice > 0.45) type = 'ice'
    else if (mogul > 0.4) type = 'mogul'
    else if (off > 0.5) type = scour > 0.5 ? 'crust' : slush > 0.75 ? 'slush' : 'powder'
    else if (slush > 0.62) type = 'slush'
    const cell = clamp(Math.round((z - Z0) / CELL), 0, GRID - 1) * GRID + clamp(Math.round((x - X0) / CELL), 0, GRID - 1)
    let run = edge < 6 ? this.pistes[this.runAt[cell] - 1] : undefined, along = this.along[cell]
    if (bridge) {
      const below = this.runs.find((r) => r.n === bridge.under), q = this.beside(below, x, z)
      if (q.edge < 1.5) [run, along] = [below, q.s]
    }
    return { type, ...SNOW[type], deep: type === 'powder' ? max(0.12, deep) : 0, light: type === 'powder' ? this.softness(x, z) : 0, packed, edge, run, along, ...(trail > 0.5 && this.#trailAt(x, z)) }
  }
  #cell(x, z) {
    return floor((x - X0) / 1.5) * 8192 + floor((z - Z0) / 1.5)
  }
  press(x, z, amount) {
    const k = this.#cell(x, z)
    this.tracks.set(k, min(1, (this.tracks.get(k) || 0) + amount))
    if (this.tracks.size > 60000) this.tracks.delete(this.tracks.keys().next().value)
  }
  // New snow fills old tracks. `amount` 1 hides them completely.
  fill(amount) {
    for (const [k, v] of this.tracks) {
      if (v <= amount) this.tracks.delete(k)
      else this.tracks.set(k, v - amount)
    }
  }
}

export async function loadWorld(read) {
  const [resort, heights, far] = await Promise.all([read('resort.json'), read('heights.bin'), read('far.bin')])
  return new World(JSON.parse(new TextDecoder().decode(resort)), new Int16Array(heights), new Int16Array(far))
}
