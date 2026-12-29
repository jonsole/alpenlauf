// Small maths toolkit shared by the game, the tests and the world builder.
export const { min, max, abs, cos, sin, PI, sqrt, floor, ceil, exp, atan2 } = Math
// Math.hypot guards against overflow, which makes it many times slower.
export const hypot = (x, y, z = 0) => sqrt(x * x + y * y + z * z)
export const TAU = PI * 2
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x)
export const mix = (a, b, t) => a + (b - a) * t
// A time as minutes, seconds and tenths.
export const minutes = (t) => {
  const n = Math.round(t * 10)
  return `${Math.floor(n / 600)}:${((n % 600) / 10).toFixed(1).padStart(4, '0')}`
}
export const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
// Frame-rate independent easing towards a target.
export const ease = (value, target, rate, dt) => mix(value, target, 1 - exp(-rate * dt))
// Shortest signed angle from a to b.
export const turnTo = (a, b) => {
  const d = (b - a) % TAU
  return d > PI ? d - TAU : d < -PI ? d + TAU : d
}
export function random(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
// Random value in 0..1 for an integer cell.
export function hash(i, j, k = 0) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h = Math.imul(h ^ (h >>> 16), 1911520717)
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296
}
const GX = Float64Array.from({ length: 256 }, (_, i) => cos((i / 256) * TAU))
const GY = Float64Array.from({ length: 256 }, (_, i) => sin((i / 256) * TAU))
// Gradient noise in roughly -1..1.
export function noise(x, y, k = 0) {
  const i = floor(x),
    j = floor(y),
    a = x - i,
    b = y - j
  const g = (ii, jj, dx, dy) => {
    const t = floor(hash(ii, jj, k) * 256)
    return GX[t] * dx + GY[t] * dy
  }
  const u = a * a * a * (a * (a * 6 - 15) + 10),
    v = b * b * b * (b * (b * 6 - 15) + 10)
  return (
    1.5 *
    mix(
      mix(g(i, j, a, b), g(i + 1, j, a - 1, b), u),
      mix(g(i, j + 1, a, b - 1), g(i + 1, j + 1, a - 1, b - 1), u),
      v,
    )
  )
}
export function fbm(x, y, octaves, k = 0) {
  let sum = 0,
    amp = 0.5
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x, y, k + o)
    x = x * 2.03 + 17.1
    y = y * 2.03 - 9.7
    amp *= 0.5
  }
  return sum
}
