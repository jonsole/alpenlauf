// Places to start from, part of the way down a run: where it is steepest, its jumps, its moguls, deep snow beside it.
import { hypot, abs, min, max } from './math.js'

const STEP = 10, APART = 150 // m: how finely a run is looked at, and the least there is between two places

/** [{ name, s, x, z, dx, dz }] from the top down. The first is the top. (dx, dz) is the way to go. */
export function spotsOf(world, run) {
  const on = (s, off = 0) => {
    const q = world.onRun(run, s), l = hypot(q.dx, q.dz) || 1, dx = q.dx / l, dz = q.dz / l
    return { s, x: q.x + dz * off, z: q.z - dx * off, dx, dz, w: q.w }
  }
  const spots = [{ name: 'Top', ...on(26) }], last = run.length - 250
  const add = (name, at) => at && at.s > 120 && at.s < last && spots.every((o) => abs(o.s - at.s) >= APART) && spots.push({ name, ...at })
  const ground = []
  for (let s = 0; s <= run.length; s += STEP) {
    const q = on(s)
    ground.push(world.ground(q.x, q.z))
  }

  // Jumps, each from far enough above to get up speed.
  const along = (f) => world.beside(run, f.x, f.z)
  if (run.snow === 'park') {
    const first = (kind, big = 0) => world.shapes.filter((f) => f.kind === kind && f.h === undefined ? big === 0 : f.kind === kind && f.h > big).map((f) => along(f).s).sort((a, b) => a - b)[0]
    for (const [name, s] of [['Jumps', first('kicker', 1.9)], ['Half-pipe', first('pipe')], ['Big jump', first('kicker', 3.8)]]) if (s) add(name, on(s - 40))
  }
  if (run.snow === 'mogul') {
    for (let s = 200; s < last; s += STEP) {
      if (![0, 20, 40].every((d) => { const q = on(s + d); return world.surface(q.x, q.z).type === 'mogul' })) continue
      add('Moguls', on(s - 15))
      break
    }
  }
  const bridge = world.bridges.find((b) => b.over === run.n)
  if (bridge) add('Bridge', on(along(bridge).s - 130))

  // Deep snow without trees, going down the way the run does.
  let best = 0.45, deep = null
  for (let s = 220; s < run.length - 800; s += STEP) for (const out of [-20, -14, -8, 8, 14, 20]) {
    const from = on(s), off = Math.sign(out) * from.w + out, at = on(s, off)
    let much = 0
    for (let d = 0; d <= 60 && much !== null; d += 10) {
      const x = at.x + at.dx * d, z = at.z + at.dz * d, n = world.normal(x, z, 4), down = n[0] * at.dx + n[2] * at.dz, across = abs(n[0] * at.dz - n[2] * at.dx), snow = world.surface(x, z)
      if (snow.type !== 'powder' || snow.trail || down < 0.12 || across > 0.4 || n[1] < 0.8 || world.shape(x, z) > 0) much = null
      else for (const t of world.near(x, z, 6)) if (hypot(t.x - x, t.z - z) < 3 + t.r) much = null
      if (much !== null) much += (0.6 * snow.deep + 0.4 * snow.light) * min(1, down / 0.3) / 7
    }
    if (much > best && spots.every((o) => abs(o.s - s) >= APART)) [best, deep] = [much, at]
  }
  if (deep) add('Powder', deep)

  let steep = 0, where = 0
  for (let i = 25; i + 10 < ground.length; i++) {
    const g = (ground[i] - ground[i + 10]) / (10 * STEP)
    if (i * STEP < run.length - 900 && g > steep && spots.every((o) => abs(o.s - (i * STEP - 40)) >= APART)) [steep, where] = [g, i * STEP]
  }
  if (where && run.snow !== 'park') add('Steepest part', on(where - 40))

  if (run.length > 1500) add('Last stretch', on(max(run.length - 650, 300)))
  return spots.sort((a, b) => a.s - b.s)
}

/** The piste that passes nearest to a point, if one is at most `reach` metres away: { run, s, away }. */
export function pisteAt(world, x, z, reach) {
  let found = null
  for (const run of world.runs) {
    const { s, edge } = world.beside(run, x, z), away = max(0, edge)
    if (away <= reach && (!found || away < found.away)) found = { run, s, away }
  }
  return found
}
