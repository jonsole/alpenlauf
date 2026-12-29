// Checks the design of the ski area before the slow work starts, and names the entry that is wrong.
const LIFTS = ['gondola', 'chair_lift', 'button'], COLOURS = ['blue', 'red', 'black'], SNOWS = [undefined, 'mogul', 'ice', 'park']
const REACH = { x: [-2500, 2500], z: [-3500, 480] } // what the piste map shows

export function checkPlan({ peaks, runs, bridges, trails, links, lifts }) {
  const wrong = []
  const check = (ok, what, problem) => ok || wrong.push(`${what}: ${problem}`)
  const twice = (list, key, kind) => {
    const seen = new Set()
    for (const q of list) {
      check(q[key] !== undefined && !seen.has(q[key]), `${kind} ${q.name ?? q[key]}`, `${key} is missing or used twice`)
      seen.add(q[key])
    }
  }
  const point = (p, what) => check(Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] > REACH.x[0] && p[0] < REACH.x[1] && p[1] > REACH.z[0] && p[1] < REACH.z[1], what, `${JSON.stringify(p)} is not a point on the piste map`)
  const isPeak = (id) => peaks.some((p) => p.id === id), isRun = (n) => runs.some((r) => r.n === n)
  const onRun = ([n, at], what) => {
    check(isRun(n), what, `there is no run ${n}`)
    check(at >= 0 && at <= 1, what, `${at} is not a fraction of a run`)
  }
  twice(peaks, 'id', 'peak')
  twice(runs, 'n', 'run')
  twice(lifts, 'id', 'lift')
  for (const [kind, list] of Object.entries({ peak: peaks, lift: lifts, 'run, trail or traverse': [...runs, ...trails, ...links] })) twice(list, 'name', kind)
  for (const p of peaks) point([p.x, p.z], `peak ${p.name}`)
  for (const r of runs) {
    const what = `run ${r.name}`
    check(Number.isInteger(r.n) && r.n > 0, what, 'its number is not a whole number')
    check(isPeak(r.from), what, `there is no peak ${r.from}`)
    check(COLOURS.includes(r.colour), what, `unknown colour ${r.colour}`)
    check(SNOWS.includes(r.snow), what, `unknown snow ${r.snow}`)
    check(r.width > 0 && r.limits?.[0] > 0 && r.limits[0] < r.limits[1], what, 'its width or limits make no sense')
    check(r.via?.length > 0, what, 'it leads nowhere')
    for (const p of r.via || []) point(p, what)
  }
  for (const b of bridges) check(isRun(b.over) && isRun(b.under) && b.over !== b.under, `bridge of run ${b.over} over ${b.under}`, 'it needs two different runs')
  for (const t of [...trails, ...links]) {
    onRun(t.from, t.name)
    onRun(t.to, t.name)
    for (const p of t.via || []) point(p, t.name)
  }
  for (const l of lifts) {
    const what = `lift ${l.name}`
    check(LIFTS.includes(l.kind), what, `unknown kind ${l.kind}`)
    for (const end of [l.from, l.to]) {
      if (Array.isArray(end)) point(end, what)
      else if (typeof end === 'string') check(isPeak(end), what, `there is no peak ${end}`)
      else if (end) {
        onRun([end.run, end.at], what)
        check(Math.abs(end.side) === 1 && Number.isFinite(end.off), what, 'an end needs a side (1 or -1) and a distance')
      } else check(false, what, 'an end is missing')
    }
    check(JSON.stringify(l.from) !== JSON.stringify(l.to), what, 'it ends where it starts')
  }
  if (wrong.length) throw new Error('The plan of the ski area is wrong:\n  ' + wrong.join('\n  '))
}
