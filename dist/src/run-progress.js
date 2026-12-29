import { clamp, mix } from './math.js'

// Project onto the nearest segment of this piste within the requested along-run interval.
export function projectRun(run, x, z, from = 0, to = run.length) {
  const { pts } = run
  let first = 0, last = pts.length - 1
  while (last - first > 1) {
    const middle = (first + last) >> 1
    if (pts[middle].s <= from) first = middle
    else last = middle
  }
  let best = null, distance = Infinity
  for (let i = first; i < pts.length - 1 && pts[i].s <= to; i++) {
    const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dz = b.z - a.z
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1))
    const s = mix(a.s, b.s, t)
    if (s < from || s > to) continue
    const d = Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t))
    if (d <= mix(a.w, b.w, t) + 1.5 && d < distance) {
      best = s
      distance = d
    }
  }
  return best
}

export function advanceAttempt(attempt, skier, dt) {
  if (skier.speed > 0.8) attempt.going = true
  if (attempt.going) attempt.t += dt
  attempt.top = Math.max(attempt.top, skier.speed)

  // Search around the last projection first so a crossing cannot jump to a distant leg.
  const { run, s, furthest } = attempt
  const reach = 4 + skier.speed * dt * 2
  const local = projectRun(run, skier.x, skier.z, s - reach, s + reach)
  const along = local ?? projectRun(run, skier.x, skier.z)
  if (along === null) {
    attempt.onRun = false
    return
  }
  if (local !== null && attempt.onRun && along > furthest) attempt.done += along - furthest
  // A rejoin can move the cursor ahead, but earns no credit for the skipped distance.
  attempt.s = along
  attempt.furthest = Math.max(furthest, along)
  attempt.onRun = true
}

export function formatTime(seconds) {
  const tenths = Math.round(seconds * 10)
  return `${Math.floor(tenths / 600)}:${(Math.floor(tenths / 10) % 60).toString().padStart(2, '0')}.${tenths % 10}`
}
