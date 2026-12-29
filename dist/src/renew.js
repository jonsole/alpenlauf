// Which side of a panorama to draw afresh next. No graphics here, so that a test can ski past it.
import { max, abs, hypot } from './math.js'

export const WIDE = 1.06 // the pictures cover a little more than a quarter turn, to have some to spare
// Which way each side faces, and which way is up in it.
export const SIDES = [[[1, 0, 0], [0, 1, 0]], [[-1, 0, 0], [0, 1, 0]], [[0, 0, 1], [0, 1, 0]], [[0, 0, -1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1]]]

// For each panorama: how far (m) you may be from where a side was drawn while it is in view, and
// while it isn't. Beyond `jump` it is all drawn at once: that only happens if you are put elsewhere.
export const NEAR = { seen: 32, aside: 100, jump: 240 }, BEYOND = { seen: 150, aside: 260, jump: 900 }

export const drift = (a, b) => a.reduce((m, v, i) => max(m, abs(v - b[i])), 0)
export const apart = (a, b) => hypot(a.x - b.x, a.y - b.y, a.z - b.z)

// Points all over each side.
const SPOTS = SIDES.map(([f, u]) => {
  const r = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]], out = []
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) out.push(f.map((v, k) => v + (r[k] * i + u[k] * j) / 3))
  return out
})
// Is any of this side in the picture, or nearly? `right`, `up`, `ahead`: the camera's directions;
// `w`, `h`: half the size of the picture one metre away.
export function inView(side, { right, up, ahead, w, h }) {
  for (const [x, y, z] of SPOTS[side]) {
    const d = x * ahead.x + y * ahead.y + z * ahead.z
    if (d > 0.05 && abs(x * right.x + y * right.y + z * right.z) < d * w * 1.25 + 0.15 && abs(x * up.x + y * up.y + z * up.z) < d * h * 1.25 + 0.15) return true
  }
  return false
}
// How badly does a side need it? More than 1: now. An unchanged view is left alone however old it is,
// but the clouds in it move, so it isn't left for ever (`age` in seconds). What is out of view may
// wait, but not so long that all of it has to be drawn at once in the end.
export function need(limit, seen, away, changed, age, clouds) {
  return max(seen ? away / limit.seen : (away / limit.aside) ** 2, changed / (seen ? 0.012 : 0.06), clouds && seen ? age / 10 : 0)
}
