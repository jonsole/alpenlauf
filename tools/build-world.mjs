// Builds the Lauftal ski area: node tools/build-world.mjs [preview.png]
// Output goes to dist/world. The result is deterministic, so a rebuild gives the same mountain.
import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import {
  min, max, abs, cos, sin, PI, sqrt, floor, atan2,
  clamp, mix, smooth, random, noise, fbm,
} from '../dist/src/math.js'
import { GRID, CELL, X0, Z0, UNIT, FAR_GRID, FAR_CELL, FAR0, FAR_UNIT } from '../dist/src/grid.js'
import { SCALE, peaks, runs as runPlans, bridges, trails as trailPlans, links as linkPlans, lifts } from './resort-plan.mjs'
import { checkPlan } from './check-plan.mjs'

checkPlan({ peaks, runs: runPlans, bridges, trails: trailPlans, links: linkPlans, lifts })

// The exact one: the game's faster version rounds differently, which would shift the mountain a little.
const { hypot } = Math
const N = GRID,
  h = new Float32Array(N * N),
  heights = h
const at = (x, z, h = heights) => {
  const u = clamp((x - X0) / CELL, 0, N - 1.001),
    v = clamp((z - Z0) / CELL, 0, N - 1.001),
    i = floor(u),
    j = floor(v),
    k = j * N + i
  return mix(mix(h[k], h[k + 1], u - i), mix(h[k + N], h[k + N + 1], u - i), v - j)
}

function ridged(x, z, octaves, k) {
  let sum = 0,
    amp = 0.5,
    weight = 1
  for (let o = 0; o < octaves; o++) {
    let r = 1 - abs(noise(x, z, k + o))
    r *= r * weight
    weight = clamp(r * 1.8)
    sum += r * amp
    x = x * 2.07 + 5.3
    z = z * 2.07 - 3.1
    amp *= 0.48
  }
  return sum
}

// Everything north of the village is one huge amphitheatre. The rim carries the summits, and
// spurs between them divide the bowls, so any fall line leads back towards the village.
function macro(x, z) {
  const wx = x + 260 * fbm(x / 1500, z / 1500, 3, 40),
    wz = z + 260 * fbm(x / 1500, z / 1500, 3, 50)
  const r = hypot(wx, min(wz, 0)) / SCALE,
    angle = atan2(wx, -min(wz, -1)) // 0 is north, positive is east
  const t = max(0, r - 260) / 4150
  // One steady, steep slope from the village to the rim, with no shelf in between.
  let y = 850 * (t < 1 ? 1 - (1 - t) ** 1.35 : 1)
  // Beyond the rim the ground falls into the next valley.
  y -= 420 * smooth(4700, 6600, r)
  // Spurs running down between the bowls.
  const spur = 0.5 + 0.5 * cos(angle * 9.3 + 0.55 * sin(r / 900))
  y += 105 * (spur ** 1.7 - 0.36) * smooth(700, 2300, r) * (1 - smooth(4300, 5200, r))
  // Summits.
  for (const p of peaks) {
    const d = hypot(wx - p.x, (wz - p.z) * 1.05) / SCALE
    y += p.lift * (0.62 * Math.exp(-((d / 430) ** 2)) + 0.38 * Math.exp(-((d / 950) ** 2)))
  }
  // A gentler valley in the middle holds the Sonnalm, the village run and the park.
  y -= 175 * Math.exp(-(((wx - 60) / 560) ** 2)) * smooth(250, 950, -wz) * (1 - smooth(1350, 2050, -wz))
  // An open valley runs east to west past the village, with another range to the south.
  const back = -z + 60 + 170 * noise(x / 900, 3.1, 60), corridor = smooth(-60, 420, back)
  // Its sides are steep, but no wall.
  const side = 0.6 * max(0, back) + 60 * noise(x / 500, z / 500, 63), lower = clamp(0.5 + (y - side) / 260)
  y = mix(y, side, lower) - 65 * lower * (1 - lower)
  y = mix(18 * noise(x / 420, z / 420, 61), y, corridor * smooth(150, 460, r))
  const south = max(0, z - 620 - 180 * noise(x / 800, 9.3, 62))
  y += 1250 * (1 - Math.exp(-south / 2300))
  const wild = smooth(500, 2600, r) * corridor + smooth(100, 1800, south)
  // Broken ridges, stronger with altitude.
  y += (ridged(wx / 1900, wz / 1900, 4, 70) - 0.42) * mix(150, 300, smooth(4200, 5600, r)) * wild
  y += fbm(x / 380, z / 380, 3, 80) * 40 * (0.2 + wild)
  // Outside the ski area the ranges simply go on.
  const beyond = smooth(4100, 8800, hypot(x, z + 1700))
  if (beyond > 0) {
    const range = 250 + 1750 * ridged(x / 5200 + 3.7, z / 5200 - 1.2, 7, 90) ** 1.35
    y = mix(y, range - 420 + 160 * noise(x / 9000, z / 9000, 99), beyond)
  }
  return y
}

console.time('macro')
const far = new Float32Array(FAR_GRID * FAR_GRID)
for (let j = 0; j < FAR_GRID; j++)
  for (let i = 0; i < FAR_GRID; i++) far[j * FAR_GRID + i] = macro(FAR0 + i * FAR_CELL, FAR0 + j * FAR_CELL)
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) h[j * N + i] = macro(X0 + i * CELL, Z0 + j * CELL)
console.timeEnd('macro')

// Steep, high ground steps into cliff bands. These make the drops between open powder fields.
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL,
      z = Z0 + j * CELL,
      k = j * N + i
    const mask = smooth(0.12, 0.42, noise(x / 620, z / 620, 110)) * smooth(260, 520, h[k])
    if (!mask) continue
    const step = 46,
      v = (h[k] + 12 * fbm(x / 160, z / 160, 3, 111)) / step,
      f = v - floor(v)
    h[k] += mask * 0.8 * step * (smooth(0.52, 0.98, f) - f)
  }

// Droplet erosion cuts the gullies and couloirs, and leaves fans at their feet.
console.time('erosion')
{
  const rnd = random(20260),
    R = 3,
    brush = []
  let total = 0
  for (let y = -R; y <= R; y++)
    for (let x = -R; x <= R; x++) {
      const w = max(0, R - hypot(x, y))
      if (w) brush.push([y * N + x, w])
      total += w
    }
  for (const b of brush) b[1] /= total
  for (let n = 0; n < 420000; n++) {
    let x = R + 1 + rnd() * (N - 2 * R - 3),
      y = R + 1 + rnd() * (N - 2 * R - 3),
      dx = 0,
      dy = 0,
      speed = 1,
      water = 1,
      load = 0
    for (let life = 0; life < 64; life++) {
      const i = x | 0,
        j = y | 0,
        k = j * N + i,
        u = x - i,
        v = y - j
      const a = h[k], b = h[k + 1], c = h[k + N], d = h[k + N + 1]
      const gx = (b - a) * (1 - v) + (d - c) * v,
        gy = (c - a) * (1 - u) + (d - b) * u,
        here = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v
      dx = dx * 0.08 - gx * 0.92
      dy = dy * 0.08 - gy * 0.92
      const l = hypot(dx, dy)
      if (l < 1e-6) break
      dx /= l
      dy /= l
      x += dx
      y += dy
      if (x < R + 1 || y < R + 1 || x > N - R - 2 || y > N - R - 2) break
      const ii = x | 0, jj = y | 0, kk = jj * N + ii, uu = x - ii, vv = y - jj
      const next = mix(mix(h[kk], h[kk + 1], uu), mix(h[kk + N], h[kk + N + 1], uu), vv),
        drop = next - here
      const capacity = max(-drop, 0.06) * speed * water * 2
      if (load > capacity || drop > 0) {
        const put = drop > 0 ? min(drop, load) : (load - capacity) * 0.28
        load -= put
        h[k] += put * (1 - u) * (1 - v)
        h[k + 1] += put * u * (1 - v)
        h[k + N] += put * (1 - u) * v
        h[k + N + 1] += put * u * v
      } else {
        const take = min((capacity - load) * 0.2, -drop)
        for (const [o, w] of brush) h[k + o] -= take * w
        load += take
      }
      speed = sqrt(max(0, speed * speed - drop * 0.9))
      water *= 0.985
    }
  }
}
console.timeEnd('erosion')

// Wind and settling fill the hollows with snow. Gentle ground becomes smooth fields while steep
// ridges and faces keep their edges.
for (let pass = 0; pass < 26; pass++) {
  const src = h.slice()
  for (let j = 1; j < N - 1; j++)
    for (let i = 1; i < N - 1; i++) {
      const k = j * N + i
      const slope = hypot(src[k + 1] - src[k - 1], src[k + N] - src[k - N]) / (2 * CELL)
      const mean = (src[k - 1] + src[k + 1] + src[k - N] + src[k + N]) / 4
      const fill = mean > src[k] ? 1 : 0.55
      h[k] = mix(src[k], mean, fill * mix(0.8, 0.06, smooth(0.62, 1.05, slope)))
    }
}
// Room for a lift station on every top.
const tops = peaks.map((p) => {
  let best = [-1e9]
  for (let z = -120; z <= 120; z += 8) for (let x = -120; x <= 120; x += 8) {
    const y = at(p.x + x, p.z + z)
    if (y > best[0]) best = [y, p.x + x, p.z + z]
  }
  if (p.id === 'alm') best = [at(p.x, p.z), p.x, p.z]
  const [y, x, z] = best
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const d = hypot(X0 + i * CELL - x, Z0 + j * CELL - z)
    if (d < 84) h[j * N + i] = mix(y - 5, h[j * N + i], smooth(32, 84, d))
  }
  return { id: p.id, name: p.name, x, z, y: Math.round((y - 5) * 10) / 10 }
})
const topOf = Object.fromEntries(tops.map((p) => [p.id, [p.x, p.z]]))

// The slope all runs share at the end: a short run-out, and then straight up.
const APRON = 0.29
const apronAt = (d) => (d < 45 ? 0 : d < 165 ? (APRON * (d - 45) ** 2) / 240 : APRON * (d - 105))
// Village plateau, with that slope above it, and a frozen lake to the east.
const lake = { x: 1180, z: 470, rx: 430, rz: 170, y: -14 }
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const x = X0 + i * CELL, z = Z0 + j * CELL, k = j * N + i
    const d = hypot(x / 1.5, z - 70)
    // The pistes gather on an even apron above the square.
    const apron = apronAt(hypot(x, z + 95)) * smooth(-40, -210, z)
    h[k] = mix(apron, h[k], mix(smooth(190, 400, hypot(x, z + 95)), smooth(170, 520, d), smooth(-420, 60, z)))
    const l = hypot((x - lake.x) / lake.rx, (z - lake.z) / lake.rz) + 0.12 * noise(x / 130, z / 130, 120)
    h[k] = mix(lake.y, h[k], smooth(0.92, 1.5, l))
  }

// ---- Pistes ---------------------------------------------------------------------------------
// Each run is routed with a least-cost search towards its target gradient, then graded into the hill.
const S = 2, M = N / S, step = CELL * S
const used = new Float32Array(M * M)
const moves = []
for (let y = -3; y <= 3; y++)
  for (let x = -3; x <= 3; x++) if ((x || y) && (abs(x) > 1 || abs(y) > 1 || abs(x) + abs(y) < 3)) {
    let a = abs(x), b = abs(y)
    while (b) [a, b] = [b, a % b]
    if (a === 1) moves.push([x, y, hypot(x, y) * step])
  }
const coarse = (i, j) => h[j * S * N + i * S]
// How far a place stands above the ground around it: positive on a ridge, negative in a hollow.
const relief = new Float32Array(M * M)
for (let j = 0; j < M; j++)
  for (let i = 0; i < M; i++) {
    let around = 0
    for (let a = 0; a < 12; a++) for (const d of [70, 150]) around += at(X0 + i * step + d * cos((a * PI) / 6), Z0 + j * step + d * sin((a * PI) / 6))
    relief[j * M + i] = coarse(i, j) - around / 24
  }
// The deepest hollow close by: where the ground would lead a piste anyway.
function hollow([x, z], reach = 130) {
  let best = [1e9]
  for (let b = -reach; b <= reach; b += step) for (let a = -reach; a <= reach; a += step) {
    const d = hypot(a, b)
    if (d > reach) continue
    const i = Math.round((x + a - X0) / step), j = Math.round((z + b - Z0) / step), y = relief[j * M + i] + d * 0.05
    if (y < best[0]) best = [y, X0 + i * step, Z0 + j * step]
  }
  return best.slice(1)
}
function route(from, to, plan) {
  const start = [Math.round((from[0] - X0) / step), Math.round((from[1] - Z0) / step)],
    goal = [Math.round((to[0] - X0) / step), Math.round((to[1] - Z0) / step)]
  const cost = new Float32Array(M * M).fill(Infinity),
    parent = new Int32Array(M * M).fill(-1),
    heap = []
  const push = (f, k) => {
    let i = heap.push([f, k]) - 1
    while (i) {
      const p = (i - 1) >> 1
      if (heap[p][0] <= heap[i][0]) break
      ;[heap[p], heap[i]] = [heap[i], heap[p]]
      i = p
    }
  }
  const pop = () => {
    const best = heap[0], last = heap.pop()
    if (heap.length) {
      heap[0] = last
      for (let i = 0; ; ) {
        let c = 2 * i + 1
        if (c >= heap.length) break
        if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++
        if (heap[i][0] <= heap[c][0]) break
        ;[heap[c], heap[i]] = [heap[i], heap[c]]
        i = c
      }
    }
    return best
  }
  const S0 = start[1] * M + start[0], G = goal[1] * M + goal[0]
  cost[S0] = 0
  push(0, S0)
  while (heap.length) {
    const [f, k] = pop()
    if (k === G) break
    const i = k % M, j = (k / M) | 0
    if (f > cost[k] + hypot(i - goal[0], j - goal[1]) * step + 1e-3) continue
    const y0 = coarse(i, j)
    for (const [di, dj, l] of moves) {
      const a = i + di, b = j + dj
      if (a < 4 || b < 4 || a > M - 5 || b > M - 5) continue
      const q = b * M + a, grade = (y0 - coarse(a, b)) / l
      const off = (grade - plan.grade) / (0.1 + plan.grade * 0.4)
      let c = 1 + 0.6 * off * off + (grade < 0.02 ? 5 + 60 * (0.02 - grade) : 0)
      // Strong side slopes need more digging.
      const side = abs(coarse(clamp(a + Math.sign(dj) * 2, 0, M - 1), b - Math.sign(di) * 2) -
        coarse(a - Math.sign(dj) * 2, clamp(b + Math.sign(di) * 2, 0, M - 1))) / (4 * step)
      c += side * side * 3
      // Keep off the ridges, and let the hollows lead the way.
      c += plan.land ? clamp(relief[q] / 4, -0.5, 6) : 0
      const home = hypot(X0 + a * step, Z0 + b * step)
      if (Z0 + b * step > -90) c += 25
      c += used[q] * 26 * smooth(230, 480, home)
      const next = cost[k] + l * min(c, 40)
      if (next < cost[q]) {
        cost[q] = next
        parent[q] = k
        push(next + hypot(a - goal[0], b - goal[1]) * step, q)
      }
    }
  }
  const path = []
  for (let k = G; k >= 0; k = parent[k]) path.push([X0 + (k % M) * step, Z0 + ((k / M) | 0) * step])
  return path.reverse()
}
function resample(path, spacing) {
  const out = [path[0]]
  let need = spacing
  for (let i = 1; i < path.length; i++) {
    let [ax, az] = path[i - 1]
    const [bx, bz] = path[i]
    let l = hypot(bx - ax, bz - az)
    while (l >= need) {
      ax += ((bx - ax) * need) / l
      az += ((bz - az) * need) / l
      out.push([ax, az])
      l -= need
      need = spacing
    }
    need -= l
  }
  out.push(path.at(-1))
  return out
}
function gauss(values, sigma) {
  const R = Math.ceil(sigma * 3), last = values.length - 1
  return values.map((_, i) => {
    // Shrink the window near the ends so that they stay where they are.
    const r = min(R, i, last - i)
    let s = 0, w = 0
    for (let k = -r; k <= r; k++) {
      const g = Math.exp(-(k * k) / (2 * sigma * sigma))
      s += values[i + k] * g
      w += g
    }
    return s / w
  })
}

console.time('runs')
const runs = []
for (const plan of runPlans) {
  let path = []
  const stops = [topOf[plan.from], ...plan.via.map((p) => (hypot(...p) < 500 || plan.snow === 'park' ? p : hollow(p)))]
  for (let i = 1; i < stops.length; i++) path.push(...route(stops[i - 1], stops[i], plan).slice(i > 1 ? 1 : 0))
  path = resample(path, 8)
  const px = gauss(path.map((p) => p[0]), 4.5), pz = gauss(path.map((p) => p[1]), 4.5)
  path = resample(px.map((x, i) => [x, pz[i]]), 8)
  // Bend the way real pistes do: wide sweeps, a few tight turns close together, then a straight.
  {
    const seed = 140 + runs.length, [far, long] = plan.bends
    const off = path.map(([x, z], i) => {
      const d = i * 8, home = hypot(x, z + 95), busy = smooth(-0.12, 0.3, noise(d / 700, seed, 143))
      const sweep = 1.25 * noise(d / (long * 1.9), seed, 142), tight = 1.5 * busy * (noise(d / (long * 0.72), seed + 9, 144) + 0.35 * noise(d / (long * 0.36), seed + 5, 145))
      return far * (sweep + tight) * smooth(8, 34, i) * smooth(150, 400, home)
    })
    const moved = path.map(([x, z], i) => {
      const a = path[max(0, i - 4)], b = path[min(path.length - 1, i + 4)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1
      return [x - ((b[1] - a[1]) / l) * off[i], z + ((b[0] - a[0]) / l) * off[i]]
    })
    path = resample(moved, 8)
    // Open out any corner too tight to ski.
    for (let round = 0; round < 60; round++) {
      const tight = new Set()
      for (let i = 3; i < path.length - 3; i++) {
        const [ax, az] = path[i - 3], [bx, bz] = path[i], [cx, cz] = path[i + 3], ux = bx - ax, uz = bz - az, vx = cx - bx, vz = cz - bz
        if (ux * vx + uz * vz < 0.5 * hypot(ux, uz) * hypot(vx, vz)) for (let k = -4; k <= 4; k++) tight.add(clamp(i + k, 1, path.length - 2))
      }
      if (!tight.size) break
      const was = path
      path = path.map((p, i) => (tight.has(i) ? [0, 1].map((c) => p[c] / 2 + (was[i - 1][c] + was[i + 1][c]) / 4) : p))
      path = resample(path, 8)
    }
  }
  const width = path.map((_, i) => {
    const s = i / path.length
    const base = plan.wide ? mix(plan.width, plan.wide[2], smooth(plan.wide[0], plan.wide[0] + 0.05, s) * smooth(plan.wide[1], plan.wide[1] - 0.05, s)) : plan.width
    return base * (0.92 + (plan.colour === 'blue' || plan.wide ? 0.24 : 0.46) * noise(i / 30, 7, 130 + runs.length)) * smooth(-0.03, 0.02, s) + 3 * smooth(0.93, 1, s)
  })
  for (const [x, z] of path)
    for (let j = -6; j <= 6; j++)
      for (let i = -6; i <= 6; i++) {
        const a = Math.round((x - X0) / step) + i, b = Math.round((z - Z0) / step) + j
        if (a >= 0 && b >= 0 && a < M && b < M) used[b * M + a] = max(used[b * M + a], smooth(6, 3, hypot(i, j)))
      }
  runs.push({ ...plan, path, width })
}
// Where runs cross they must agree on a height, or stand a bridge apart.
const crossings = []
for (let a = 0; a < runs.length; a++)
  for (let b = 0; b < a; b++) {
    const A = runs[a].path, B = runs[b].path
    let last = -99
    for (let i = 25; i < A.length - 1; i++)
      for (let j = 25; j < B.length - 1; j++) {
        const [ax, az] = A[i], [bx, bz] = A[i + 1], [cx, cz] = B[j], [dx, dz] = B[j + 1]
        if (abs(ax - cx) > 20 || abs(az - cz) > 20 || hypot(ax, az + 95) < 300 || i - last < 12) continue
        const side = (px, pz, qx, qz, x, z) => (qx - px) * (z - pz) - (qz - pz) * (x - px)
        if (side(ax, az, bx, bz, cx, cz) * side(ax, az, bx, bz, dx, dz) > 0 || side(cx, cz, dx, dz, ax, az) * side(cx, cz, dx, dz, bx, bz) > 0) continue
        last = i
        // Exactly how far between the two points of each run they meet.
        const turn = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx) || 1, fa = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / turn, fb = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / turn
        const plan = bridges.find((q) => (q.over === runs[a].n && q.under === runs[b].n) || (q.over === runs[b].n && q.under === runs[a].n))
        const first = plan && min(i, j) > 80 && !crossings.some((c) => c.bridge)
        const over = first && plan.over === runs[b].n ? { run: b, i: j, f: fb } : { run: a, i, f: fa }, under = over.run === a ? { run: b, i: j, f: fb } : { run: a, i, f: fa }
        crossings.push({ over, under, bridge: !!first })
      }
  }
const CLEAR = 8.4 // height of the bridge over the run below it
const before = h.slice()
const heightAt = (y, { i, f }) => mix(y[i], y[i + 1], f)
const profiles = levels()
// The lie of the land. A run can't be as uneven as the mountain, so on a mountain left as it is it would
// stand on a dam. Instead the whole slope follows the run's own profile, far out to either side. Then
// it opens up around the run as real pistes do, into a bowl, a gully or a forest cut, and what is left
// between the runs stands as ribs.
{
  // The depth of a hollow and how wide it is (m), and the same again for a narrower one inside it.
  const lands = { bowl: [40, 170, 4, 60], gully: [24, 130, 15, 42], forest: [18, 120, 4, 45], face: [10, 150, 0, 50], hill: [16, 130, 4, 50] }
  const cut = new Float32Array(N * N), lift = new Float32Array(N * N), weight = new Float32Array(N * N), reached = new Float32Array(N * N), REACH = 560
  for (const [r, run] of runs.entries()) {
    const { path, land } = run, last = path.length - 1, near = new Float32Array(N * N).fill(1e9), where = new Float32Array(N * N), R = REACH / CELL
    for (let i = 0; i <= last; i++) {
      const [px, pz] = path[i], u0 = Math.round((px - X0) / CELL), v0 = Math.round((pz - Z0) / CELL)
      for (let v = max(0, v0 - R); v <= min(N - 1, v0 + R); v++) for (let u = max(0, u0 - R); u <= min(N - 1, u0 + R); u++) {
        const d = (X0 + u * CELL - px) ** 2 + (Z0 + v * CELL - pz) ** 2, k = v * N + u
        if (d < near[k]) {
          near[k] = d
          where[k] = i
        }
      }
    }
    // What lies where, without a sudden change from one to the next.
    const form = [0, 1, 2, 3].map((q) => gauss(path.map((_, i) => lands[land.findLast(([, from]) => i / last >= from)[0]][q] * (0.85 + 0.5 * noise(i / 26, run.n, 162)) * (q % 2 ? 1 : smooth(4, 40, i))), 9))
    const off = gauss(path.map((p, i) => profiles[r][i] + (form[0][i] + form[2][i]) * smooth(200, 520, hypot(p[0], p[1] + 95)) - at(...p)), 5)
    run.off = off
    for (let k = 0; k < N * N; k++) {
      if (near[k] > REACH * REACH) continue
      const i = where[k], x = X0 + (k % N) * CELL, z = Z0 + floor(k / N) * CELL, far = sqrt(near[k])
      const d = max(0, far - run.width[i]) * (1 + 0.4 * noise(x / 150, z / 150, 163) + 0.25 * noise(x / 52, z / 52, 164)), [deep, wide, more, narrow] = form.map((f) => f[i])
      const y = (deep * Math.exp(-((d / wide) ** 2)) + more * Math.exp(-((d / narrow) ** 2))) * smooth(200, 520, hypot(x, z + 95))
      // Where two overlap, about the deeper of the two.
      cut[k] = (cut[k] ** 4 + y ** 4) ** 0.25
      const w = 1 / (near[k] + 400) ** 1.5
      lift[k] += w * off[i]
      weight[k] += w
      reached[k] = max(reached[k], smooth(REACH, 30, far))
    }
  }
  let change = lift.map((v, k) => (weight[k] ? (v / weight[k]) * reached[k] * smooth(150, 330, hypot(X0 + (k % N) * CELL, Z0 + floor(k / N) * CELL + 95)) : 0))
  // No creases where one run's influence gives way to another's.
  for (let pass = 0; pass < 90; pass++) {
    const was = change
    change = was.slice()
    for (let j = 1; j < N - 1; j++) for (let k = j * N + 1; k < j * N + N - 1; k++) if (reached[k]) change[k] = (was[k] * 2 + was[k - 1] + was[k + 1] + was[k - N] + was[k + N]) / 6
  }
  for (let k = 0; k < N * N; k++) h[k] += change[k] - cut[k]
  // The tops stay as high and as level as they were.
  for (const p of tops) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const d = hypot(X0 + i * CELL - p.x, Z0 + j * CELL - p.z)
    if (d < 130) h[j * N + i] = mix(p.y, h[j * N + i], smooth(44, 130, d))
  }
}
for (let pass = 0; pass < 3; pass++) {
  const level = new Float32Array(N * N), weight = new Float32Array(N * N), hold = new Float32Array(N * N)
  for (const [r, run] of runs.entries()) gradeRun(run, profiles[r], level, weight, hold, pass === 2 ? 150 : 70, crossings.filter((c) => c.bridge && c.over.run === r).map((c) => ({ i: c.over.i, reach: (runs[c.under.run].width[c.under.i] + 19) / 8 })))
  for (let k = 0; k < N * N; k++)
    if (weight[k]) h[k] = mix(h[k], level[k] / weight[k] + clamp((h[k] - level[k] / weight[k]) * 0.12, -2.5, 2.5), hold[k])
}
// All the runs' heights, solved together. Each follows the ground between its summit and the village
// square, and neighbouring points are pushed until every step is within the run's gradients.
// Close to the village they share one even apron, so that they can merge anywhere on it.
function levels() {
  const all = runs.map((run) => {
    const { path } = run, goal = path.at(-1), floorY = at(...goal), last = path.length - 1
    const away = path.map((p) => hypot(p[0] - goal[0], p[1] - goal[1]))
    const natural = gauss(path.map((p, i) => mix(floorY + apronAt(away[i]), at(...p), smooth(165, 380, away[i]))), 5)
    // Benches and steep pitches.
    const [high, long] = run.rolls
    for (let i = 0; i <= last; i++) {
      const f = (i * 8) / long + 0.8 * noise(i / 50, run.n, 150), t = f - floor(f)
      natural[i] += high * 0.5 * sin(t * 2 * PI) * smooth(12, 34, i) * smooth(165, 380, away[i])
    }
    const [lo, hi] = run.limits
    const gaps = path.map((p, i) => {
      const l = i ? hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0
      // (Level at the very top, where the lift station stands.)
      return [l * (away[i] < 130 || i < 5 ? 0 : i < 8 ? 0.1 : lo), l * (i < 5 ? 0.03 : hi)]
    })
    natural[0] = at(...path[0])
    const foot = away.findIndex((d, i) => i > 20 && d < 290)
    natural[last] = floorY
    return { natural, gaps, away, last, foot, fixed: [0, foot] }
  })
  // Share the drop between two fixed points out so that every step is within the limits: what a flat
  // stretch lacks is taken from the steeper ones, however far away they are.
  const share = ({ natural, gaps, fixed }) => {
    fixed.sort((a, b) => a - b)
    for (let n = 1; n < fixed.length; n++) {
      const from = fixed[n - 1], to = fixed[n], drops = []
      for (let i = from + 1; i <= to; i++) drops.push(clamp(natural[i - 1] - natural[i], ...gaps[i]))
      for (let k = 0; k < 60; k++) {
        const spare = natural[from] - natural[to] - drops.reduce((a, b) => a + b, 0), side = spare > 0 ? 1 : 0
        const room = drops.reduce((a, d, i) => a + abs(gaps[from + 1 + i][side] - d), 0)
        if (abs(spare) < 0.01 || room < 0.01) break
        drops.forEach((d, i) => (drops[i] += (gaps[from + 1 + i][side] - d) * min(1, abs(spare) / room)))
      }
      for (let i = from + 1; i < to; i++) natural[i] = natural[i - 1] - drops[i - from - 1]
    }
  }
  all.forEach(share)
  // Then again with the crossings fixed at a height that suits both runs.
  for (const { over, under, bridge } of crossings) {
    const a = all[over.run], b = all[under.run], apart = bridge ? CLEAR : 0, mid = (heightAt(a.natural, over) + heightAt(b.natural, under)) / 2
    for (const [r, i, y] of [[a, over, mid + apart / 2], [b, under, mid - apart / 2]])
      if (i.i < r.foot) {
        r.natural[i.i] += y - heightAt(r.natural, i)
        r.fixed.push(i.i)
      }
  }
  for (const r of all) {
    share(r)
    r.y = r.natural.slice()
  }
  for (let round = 0; round < 3000; round++) {
    const pull = round < 1500 ? 0.05 : 0
    for (const c of crossings) {
      const a = all[c.over.run], b = all[c.under.run], apart = c.bridge ? CLEAR : 0, error = heightAt(a.y, c.over) - heightAt(b.y, c.under) - apart
      // Hold a stretch either side together, not just the point.
      for (let k = -3; k <= 3; k++) {
        const w = (1 - abs(k) / 4) * 0.5
        a.y[c.over.i + k] -= error * w
        b.y[c.under.i + k] += error * w
      }
    }
    for (const { y, natural, gaps, away, last } of all)
      for (let q = 1; q <= last; q++) {
        const i = round % 2 ? q : last + 1 - q
        const drop = y[i - 1] - y[i], error = drop - clamp(drop, ...gaps[i])
        if (error) {
          const up = i === 1 ? 0 : i === last ? 1 : 0.5
          y[i - 1] -= error * up
          y[i] += error * (1 - up)
        }
        if (i < last) y[i] += (natural[i] - y[i]) * max(pull, 0.35 * smooth(235, 165, away[i]))
      }
  }
  // Then the fun: rollers, and lips that throw you into the air if you come fast enough.
  const done = all.map(({ y, away, last }, r) => {
    const run = runs[r], out = gauss(y, 2.4), rnd = random(500 + run.n), bumps = []
    for (let d = 210 + 90 * rnd(); d < last * 8 - 330; d += 190 + 170 * rnd()) if (!crossings.some((c) => [c.over, c.under].some((q) => q.run === r && abs(q.i * 8 - d) < 90))) bumps.push([d, run.lips * (0.75 + 0.5 * rnd())])
    run.bumps = bumps
    return out.map((v, i) => {
      const d = i * 8, free = smooth(12, 30, i) * smooth(165, 300, away[i])
      let up = run.lips * 0.32 * sin(d / 12.5 + 3 * noise(d / 240, run.n, 151))
      for (const [at, high] of bumps) up += high * Math.exp(-(((d - at) / 14) ** 2))
      return v + up * free
    })
  })
  // Smoothing moves the crossings apart a little, so bring them together again over a long stretch.
  for (let round = 0; round < 40; round++)
    for (const { over, under, bridge } of crossings) {
      const a = done[over.run], b = done[under.run], error = heightAt(a, over) - heightAt(b, under) - (bridge ? CLEAR : 0)
      for (let k = -24; k <= 24; k++) {
        const w = 0.5 * Math.exp(-((k / 10) ** 2)) * error
        if (over.i + k > 0 && over.i + k < a.length - 1) a[over.i + k] -= w
        if (under.i + k > 0 && under.i + k < b.length - 1) b[under.i + k] += w
      }
    }
  return done
}
function gradeRun(run, level, sum, weight, hold, reach, gaps) {
  const { path, width } = run
  // Cut and fill.
  // Corners are banked: the outside of a turn is higher.
  const turn = gauss(path.map((_, i) => {
    const a = path[max(0, i - 4)], b = path[i], c = path[min(path.length - 1, i + 4)], ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1], l = hypot(ux, uz) * hypot(vx, vz)
    return l ? Math.asin(clamp((ux * vz - uz * vx) / l, -1, 1)) / 32 : 0
  }), 2.5)
  const meets = crossings.flatMap((c) => [c.over, c.under]).filter((c) => runs[c.run] === run)
  const flat = (i) => meets.reduce((f, c) => min(f, smooth(4, 12, abs(i - c.i))), 1) // flat across where another run crosses
  const goal = path.at(-1), bank = turn.map((k, i) => flat(i) * clamp(k * 15, -0.24, 0.24) * smooth(10, 24, i) * smooth(150, 280, hypot(path[i][0] - goal[0], path[i][1] - goal[1])) * (run.snow === 'park' ? 0 : 1))
  const best = new Float32Array(N * N).fill(1e9), want = new Float32Array(N * N), where = new Float32Array(N * N)
  for (let i = 1; i < path.length; i++) {
    if (gaps.some((g) => abs(i - 0.5 - g.i) < g.reach)) continue // a bridge carries it here
    const [ax, az] = path[i - 1], [bx, bz] = path[i], l2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1
    const i0 = floor((min(ax, bx) - reach - X0) / CELL), i1 = Math.ceil((max(ax, bx) + reach - X0) / CELL),
      j0 = floor((min(az, bz) - reach - Z0) / CELL), j1 = Math.ceil((max(az, bz) + reach - Z0) / CELL)
    for (let j = max(0, j0); j <= min(N - 1, j1); j++)
      for (let k = max(0, i0); k <= min(N - 1, i1); k++) {
        const x = X0 + k * CELL, z = Z0 + j * CELL
        const t = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / l2)
        const d = hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)) - mix(width[i - 1], width[i], t)
        if (d < best[j * N + k]) {
          best[j * N + k] = d
          const cross = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / sqrt(l2), w = mix(width[i - 1], width[i], t) + 5
          want[j * N + k] = mix(level[i - 1], level[i], t) - mix(bank[i - 1], bank[i], t) * clamp(cross, -w, w)
          // How far along, and (as its sign) on which side.
          where[j * N + k] = (i - 1 + t) * ((bx - ax) * (z - az) - (bz - az) * (x - ax) > 0 ? 1 : -1)
        }
      }
  }
  run.best = best
  run.want = want
  run.where = where
  for (let k = 0; k < N * N; k++)
    if (best[k] < 30) {
      const w = smooth(30, 3, best[k])
      sum[k] += want[k] * w ** 8
      weight[k] += w ** 8
      hold[k] = max(hold[k], w)
    }
}
// Beside a run the snow never drops away sharply, except along a few short edges on the red and black ones.
{
  const src = h.slice()
  for (const [r, run] of runs.entries()) {
    const { path } = run, last = path.length - 1, meets = crossings.flatMap((c) => [c.over, c.under]).filter((c) => c.run === r)
    const beside = (i, off) => {
      const [ax, az] = path[max(0, i - 3)], [bx, bz] = path[min(last, i + 3)], l = hypot(bx - ax, bz - az)
      return at(path[i][0] - ((bz - az) / l) * off, path[i][1] + ((bx - ax) / l) * off, src)
    }
    const lean = gauss(path.map((_, i) => beside(i, 60) - beside(i, -60)), 8)
    run.edge = []
    for (let i = 34; i < last - 55 && run.edge.length < run.edges; i++) {
      // 80 to 110 m long, where the hill falls away anyway and nothing else is near.
      const long = 10 + ((run.n * 7 + i) % 5)
      if (abs(lean[i + 5]) < 12 || (run.edge.length && i - run.edge.at(-1)[1] < 60)) continue
      if (meets.some((m) => abs(m.i - i - long / 2) < 26) || runs.some((o) => o !== run && [0, long].some((k) => {
        const [x, z] = path[i + k]
        return o.path.some((q) => hypot(q[0] - x, q[1] - z) < 90)
      }))) continue
      run.edge.push([i, i + long, lean[i + 5] < 0 ? 1 : -1])
    }
  }
  for (let k = 0; k < N * N; k++) {
    let run, near = 1e9
    for (const r of runs) if (r.best[k] < near) near = (run = r).best[k]
    if (near < 2 || near > 130) continue
    const i = abs(run.where[k]), side = run.where[k] > 0 ? 1 : -1
    let edge = 0
    for (const [from, to, s] of run.edge) if (s === side) edge = max(edge, smooth(from - 1, from + 4, i) * smooth(to + 1, to - 4, i))
    const d = near - 2, away = smooth(230, 420, hypot(X0 + (k % N) * CELL, Z0 + floor(k / N) * CELL + 95))
    // A shoulder of snow: no steeper than this close to the run, then on down the mountain.
    const shoulder = run.want[k] - 0.3 * d
    if (src[k] < shoulder) h[k] = mix(src[k], shoulder, 0.9 * (1 - edge) * smooth(75, 12, d) * away)
    if (edge) h[k] = min(h[k], mix(src[k], min(src[k], run.want[k] - run.cliff), edge * smooth(1, 12, d) * smooth(110, 45, d)))
  }
}
console.timeEnd('runs')

// ---- Traverses and forest trails --------------------------------------------------------------
const trails = [], links = []
for (const [n, plan] of [...linkPlans, ...trailPlans].entries()) {
  const link = n < linkPlans.length, half = link ? 5.2 : 4.2, bank = link ? 22 : 18
  const spot = ([run, f]) => {
    const p = runs.find((r) => r.n === run).path
    return p[Math.round(f * (p.length - 1))]
  }
  // It has to go down, so it joins the other run a little further on if need be.
  const start = spot(plan.from), least = link ? 0.16 : 0.2
  let f = plan.to[1]
  for (; f < plan.to[1] + 0.16; f += 0.01) {
    const end = spot([plan.to[0], f])
    if (at(...start) - at(...end) > least * hypot(end[0] - start[0], end[1] - start[1])) break
  }
  const stops = [start, ...(plan.via || []), spot([plan.to[0], f])], style = { grade: link ? 0.18 : 0.28 }
  let path = []
  for (let i = 1; i < stops.length; i++) path.push(...route(stops[i - 1], stops[i], style).slice(i > 1 ? 1 : 0))
  path = resample(path, 6)
  const xs = gauss(path.map((p) => p[0]), 6), zs = gauss(path.map((p) => p[1]), 6)
  path = resample(xs.map((v, i) => [v, zs[i]]), 6)
  // Tight little turns between the trunks.
  path = resample(path.map(([x, z], i) => {
    const a = path[max(0, i - 2)], b = path[min(path.length - 1, i + 2)], l = hypot(b[0] - a[0], b[1] - a[1]) || 1
    const off = (link ? 0.5 : 1) * (22 * noise(i / 17, n, 170) + 13 * noise(i / 8, n, 171)) * smooth(0, 10, i) * smooth(0, 10, path.length - 1 - i)
    return [x - ((b[1] - a[1]) / l) * off, z + ((b[0] - a[0]) / l) * off]
  }), 6)
  const y = gauss(path.map((p) => at(...p)), 5)
  for (let round = 0; round < 400; round++)
    for (let i = 1; i < y.length; i++) {
      const drop = y[i - 1] - y[i], error = drop - clamp(drop, link ? 0.8 : 1.1, link ? 2.6 : 4), up = i === 1 ? 0 : i === y.length - 1 ? 1 : 0.5
      y[i - 1] -= error * up
      y[i] += error * (1 - up)
    }
  const level = new Map()
  for (let i = 1; i < path.length; i++) {
    const [ax, az] = path[i - 1], [bx, bz] = path[i], l2 = (bx - ax) ** 2 + (bz - az) ** 2 || 1
    for (let w = floor((min(az, bz) - bank - Z0) / CELL); w <= (max(az, bz) + bank - Z0) / CELL; w++)
      for (let u = floor((min(ax, bx) - bank - X0) / CELL); u <= (max(ax, bx) + bank - X0) / CELL; u++) {
        const x = X0 + u * CELL, z = Z0 + w * CELL, t = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / l2), d = hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)), k = w * N + u
        if (!level.has(k) || d < level.get(k)[0]) level.set(k, [d, mix(y[i - 1], y[i], t)])
      }
  }
  for (const [k, [d, goal]] of level) {
    let run = 1e9
    for (const r of runs) run = min(run, r.best[k])
    h[k] = mix(h[k], goal, smooth(bank, half + 2.5, d) * smooth(2, 16, run))
  }
  ;(link ? links : trails).push({ name: plan.name, path })
}

// ---- Room for the lifts ------------------------------------------------------------------------
// A station beside a run moves along it, or to its other side, to where the ground is gentlest.
// Then the snow round every station outside the village is levelled.
const pads = []
for (const lift of lifts) {
  const flat = lift.kind === 'button' ? 9 : 17
  for (const end of ['from', 'to']) {
    const p = lift[end]
    if (typeof p === 'string') continue
    let spot
    if (Array.isArray(p)) spot = [0, ...p, at(...p)]
    else {
      const run = runs.find((r) => r.n === p.run), last = run.path.length - 1
      for (let k = -20; k <= 20; k++) for (const side of [1, -1]) {
        const where = p.at + k * 0.005, i = clamp(Math.round(where * last), 3, last - 3), [ax, az] = run.path[i - 3], [bx, bz] = run.path[i + 3], l = hypot(bx - ax, bz - az), off = (run.width[i] + p.off) * side
        const x = run.path[i][0] - ((bz - az) / l) * off, z = run.path[i][1] + ((bx - ax) / l) * off, y = at(...run.path[i]), u = Math.round((x - X0) / CELL) + Math.round((z - Z0) / CELL) * N
        // Not on or beside another run, a trail or another station.
        if (runs.some((r) => r.best[u] < p.off - 5) || [...links, ...trails].some((t) => t.path.some((q) => hypot(q[0] - x, q[1] - z) < flat + 8)) || pads.some((q) => hypot(q.x - x, q.z - z) < 70)) continue
        let rough = 0, n = 0
        for (let a = -flat - 24; a <= flat + 24; a += 8) for (let b = -flat - 24; b <= flat + 24; b += 8) if (hypot(a, b) < flat + 24) {
          rough += abs(at(x + a, z + b) - y)
          n++
        }
        const cost = rough / n + abs(k) * 0.12 + (side === p.side ? 0 : 1)
        if (!spot || cost < spot[0]) spot = [cost, x, z, y, where, side]
      }
      if (!spot) throw new Error(`${lift.name}: no room for a station beside ${run.name}`)
      p.at = Math.round(spot[4] * 1000) / 1000
      p.side = spot[5]
      console.log('station', lift.name, end, 'at', p.at, 'side', p.side, 'uneven', spot[0].toFixed(1) + ' m')
    }
    pads.push({ x: spot[1], z: spot[2], y: spot[3], flat })
  }
}
for (const s of pads) {
  if (hypot(s.x, s.z) < 60) continue // the square is level
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const d = hypot(X0 + i * CELL - s.x, Z0 + j * CELL - s.z), k = j * N + i
    if (d > s.flat + 60) continue
    let run = 1e9
    for (const r of runs) run = min(run, r.best[k])
    h[k] = mix(h[k], s.y, smooth(s.flat + 58, s.flat, d) * smooth(1, 10, run))
  }
}

// One light smoothing pass removes single-cell spikes.
{
  const src = h.slice()
  for (let j = 1; j < N - 1; j++)
    for (let i = 1; i < N - 1; i++) {
      const k = j * N + i
      h[k] = src[k] * 0.6 + 0.1 * (src[k - 1] + src[k + 1] + src[k - N] + src[k + N])
    }
}

// Meet the distant ranges exactly at the edge of the detailed area.
const farAt = (x, z) => {
  const u = (x - FAR0) / FAR_CELL, v = (z - FAR0) / FAR_CELL, i = floor(u), j = floor(v), k = j * FAR_GRID + i
  return mix(mix(far[k], far[k + 1], u - i), mix(far[k + FAR_GRID], far[k + FAR_GRID + 1], u - i), v - j)
}
for (let j = 0; j < N; j++)
  for (let i = 0; i < N; i++) {
    const edge = min(i, j, N - 1 - i, N - 1 - j) * CELL
    if (edge < 420) h[j * N + i] = mix(farAt(X0 + i * CELL, Z0 + j * CELL), h[j * N + i], smooth(20, 420, edge))
  }

const save = (name, data, unit) => writeFileSync(new URL('../dist/world/' + name, import.meta.url),
  Buffer.from(Int16Array.from(data, (v) => clamp(Math.round(v / unit), -32768, 32767)).buffer))
mkdirSync(new URL('../dist/world/', import.meta.url), { recursive: true })
save('heights.bin', h, UNIT)
save('far.bin', far, FAR_UNIT)
const r1 = (v) => Math.round(v * 10) / 10
const summit = tops
writeFileSync(new URL('../dist/world/resort.json', import.meta.url), JSON.stringify({
  lake,
  peaks: summit,
  bridges: crossings.filter((c) => c.bridge).map(({ over, under }) => {
    const a = runs[over.run], b = runs[under.run], [x, z] = a.path[over.i], p = a.path[over.i - 3], q = a.path[over.i + 3], l = hypot(q[0] - p[0], q[1] - p[1])
    return { over: a.n, under: b.n, x: r1(x), z: r1(z), dx: (q[0] - p[0]) / l, dz: (q[1] - p[1]) / l, reach: r1(b.width[under.i] + 24) }
  }),
  crossings: crossings.map(({ over, under }) => ({ runs: [runs[over.run].n, runs[under.run].n], at: runs[over.run].path[over.i].map(r1) })),
  trails: trails.map((t) => ({ name: t.name, path: t.path.map((p) => p.map(r1)) })),
  links: links.map((t) => ({ name: t.name, path: t.path.map((p) => p.map(r1)) })),
  lifts,
  runs: runs.map((r) => ({ n: r.n, name: r.name, colour: r.colour, from: r.from, snow: r.snow, drops: r.edge.map(([a, b, side]) => [a * 8, b * 8, side]), path: r.path.filter((_, i, a) => i % 2 === 0 || i === a.length - 1).map((p) => p.map(r1)),
    width: r.width.filter((_, i, a) => i % 2 === 0 || i === a.length - 1).map(r1) })),
}))

console.log('crossings', crossings.map((c) => runs[c.over.run].n + (c.bridge ? ' over ' : ' x ') + runs[c.under.run].n + ' ' + heightAt(profiles[c.over.run], c.over).toFixed(1) + '/' + heightAt(profiles[c.under.run], c.under).toFixed(1)).join(', '))
for (const p of summit) console.log(p.name, Math.round(p.y) + ' m above the village')
for (const t of [...links, ...trails]) console.log(t.name.padEnd(20), 'link or trail', t.path.length * 6 + ' m', 'drop ' + Math.round(at(...t.path[0]) - at(...t.path.at(-1))))
for (const r of runs) {
  let l = 0, steep = 0, up = 0
  const ys = r.path.map((p) => at(...p))
  for (let i = 1; i < ys.length; i++) {
    const d = hypot(r.path[i][0] - r.path[i - 1][0], r.path[i][1] - r.path[i - 1][1])
    l += d
    if (i > 3) steep = max(steep, (ys[i - 3] - ys[i]) / 24)
    up += max(0, ys[i] - ys[i - 1])
  }
  console.log(r.name.padEnd(20), r.colour.padEnd(6), Math.round(l) + ' m', 'drop ' + Math.round(ys[0] - ys.at(-1)),
    'mean ' + ((ys[0] - ys.at(-1)) / l * 100).toFixed(0) + '%', 'max ' + (steep * 100).toFixed(0) + '%', 'uphill ' + up.toFixed(1), 'edges ' + r.edge.length, 'raised ' + Math.round(min(...r.off)) + ' to ' + Math.round(max(...r.off)) + ' m')
}

// Optional shaded preview.
if (process.argv[2]) {
  const px = Buffer.alloc(N * (N * 3 + 1))
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = min(i + 1, N - 1), b = min(j + 1, N - 1), k = j * N + i
      const gx = (h[j * N + a] - h[k]) / CELL, gz = (h[b * N + i] - h[k]) / CELL
      const s = clamp((0.75 - gx * -0.4 - gz * -0.6 ) / sqrt(1 + gx * gx + gz * gz), 0, 1), steep = hypot(gx, gz)
      const o = j * (N * 3 + 1) + 1 + i * 3, rock = smooth(0.85, 1.2, steep)
      const tint = clamp(h[k] / 1400)
      px[o] = 255 * mix(s * mix(0.75, 1, tint), 0.35, rock)
      px[o + 1] = 255 * mix(s * mix(0.85, 1, tint), 0.33, rock)
      px[o + 2] = 255 * mix(clamp(s * 0.9 + 0.1), 0.38, rock)
    }
  for (const t of trails) for (const [x, z] of t.path) px.set([20, 170, 60], Math.round((z - Z0) / CELL) * (N * 3 + 1) + 1 + Math.round((x - X0) / CELL) * 3)
  for (const t of links) for (const [x, z] of t.path) for (const o of [0, 1]) px.set([240, 140, 20], Math.round((z - Z0) / CELL + o) * (N * 3 + 1) + 1 + Math.round((x - X0) / CELL) * 3)
  const ink = { blue: [30, 110, 240], red: [225, 40, 40], black: [10, 10, 14] }
  for (const r of runs) for (const [i, [x, z]] of r.path.entries()) {
    const w = max(1, Math.round(r.width[i] / CELL))
    for (let a = -w; a <= w; a++) for (let b = -w; b <= w; b++) if (hypot(a, b) <= w) {
      const u = clamp(Math.round((x - X0) / CELL) + a, 0, N - 1), v = clamp(Math.round((z - Z0) / CELL) + b, 0, N - 1)
      px.set(ink[r.colour], v * (N * 3 + 1) + 1 + u * 3)
    }
  }
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    let c = ~0
    for (const v of body) c = table[(c ^ v) & 255] ^ (c >>> 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(~c >>> 0, body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(N)
  head.writeUInt32BE(N, 4)
  head.set([8, 2, 0, 0, 0], 8)
  writeFileSync(process.argv[2], Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0))]))
}
