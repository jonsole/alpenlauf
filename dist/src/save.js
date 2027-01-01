// What is kept between visits. The stored text may come from an older version, or be damaged, so
// every field is checked by itself: a bad one goes back to its default and the rest is kept.
import { tidy } from './look.js'

const FRESH = { best: {}, bells: [], trails: [], links: [], score: 0, top: 0, down: 0, hints: true, learnt: [], view: 'chase', time: 'morning', weather: '', sound: true, meter: false, spare: false, tier: '', own: {}, outfit: 'classic', look: null }

const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const amount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0
const yes = (v) => (typeof v === 'boolean' ? v : undefined)
const list = (type) => (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === type && (type !== 'number' || Number.isFinite(x))))] : undefined)
const number = (most) => (v) => (amount(v) ? Math.min(v, most) : undefined)

// Only what exists on this mountain counts: `ids` holds the known run numbers, bells, trails and traverses.
export function keepKnown(saved, ids) {
  saved.best = Object.fromEntries(Object.entries(saved.best).filter(([n]) => ids.runs.includes(+n)))
  for (const k of ['bells', 'trails', 'links']) saved[k] = saved[k].filter((id) => ids[k].includes(id))
}

// The game can be open twice. What gets stored is what the other one stored, plus what changed
// here since `base`, the last time this one read or wrote.
export const PROGRESS = ['best', 'bells', 'trails', 'links', 'score', 'top', 'down']
export function merge(mine, base, theirs) {
  const out = structuredClone(theirs)
  for (const [n, t] of Object.entries(mine.best)) if (t !== base.best[n]) out.best[n] = Math.min(t, out.best[n] ?? t)
  for (const k of ['bells', 'trails', 'links']) out[k] = [...new Set([...out[k], ...mine[k].filter((id) => !base[k].includes(id))])]
  for (const k of ['score', 'down']) out[k] += Math.max(0, mine[k] - base[k])
  if (mine.top > base.top) out.top = Math.max(out.top, mine.top)
  // Settings: the last one to change something is right.
  for (const k of Object.keys(mine)) if (!PROGRESS.includes(k) && JSON.stringify(mine[k]) !== JSON.stringify(base[k])) out[k] = mine[k]
  return out
}

// `choices`: the names allowed for view, time, weather, tier and outfit.
export function readSave(text, choices) {
  const out = structuredClone(FRESH)
  let from
  try {
    from = JSON.parse(text || '{}')
  } catch {}
  if (!plain(from)) return out
  const checks = {
    // Best times (s) by the number of the run.
    best: (v) => (plain(v) ? Object.fromEntries(Object.entries(v).filter(([, t]) => amount(t) && t > 0)) : undefined),
    bells: list('number'),
    trails: list('string'),
    links: list('string'),
    score: number(1e12),
    top: number(150),
    down: number(1e9),
    sound: yes,
    hints: yes,
    learnt: list('string'), // hints that are no longer needed
    meter: yes,
    spare: yes,
    // Someone from the designer: see look.js.
    look: (v) => tidy(v) ?? undefined,
    // Graphics settings picked by themselves; graphics.js knows which exist.
    own: (v) => (plain(v) ? Object.fromEntries(Object.entries(v).filter(([, l]) => typeof l === 'string')) : undefined),
  }
  for (const [k, names] of Object.entries(choices)) checks[k] = (v) => (names.includes(v) ? v : undefined)
  for (const [k, check] of Object.entries(checks)) out[k] = check(from[k]) ?? out[k]
  return out
}
