// Saved games: whatever is stored, the game gets something it can use.
import assert from 'node:assert/strict'
import { readSave, keepKnown, merge } from '../dist/src/save.js'

const choices = { view: ['chase', 'wide'], time: ['morning', 'night'], weather: ['blue', 'storm'], tier: ['low', 'high'], outfit: ['classic', 'glacier'] }
const read = (v) => readSave(typeof v === 'string' || v === null ? v : JSON.stringify(v), choices)
const fresh = read(null)
assert.deepEqual(fresh, { best: {}, bells: [], trails: [], links: [], score: 0, top: 0, down: 0, hints: true, learnt: [], view: 'chase', time: 'morning', weather: '', sound: true, meter: false, spare: false, tier: '', own: {}, outfit: 'classic', look: null })

// A good one comes back as it was.
const good = { best: { 1: 92.4, 7: 130 }, bells: [0, 5], trails: ['Fuchsloch'], links: ['Querweg'], score: 1200, top: 31.5, down: 8400, hints: false, learnt: ['steer'], view: 'wide', time: 'night', weather: 'storm', sound: false, meter: true, spare: true, tier: 'high', own: { sharp: 'low' }, outfit: 'glacier', look: null }
assert.deepEqual(read(good), good)
assert.deepEqual(read({ own: { sharp: 'high', trees: 3 } }).own, { sharp: 'high' })
assert.deepEqual(read({ own: ['high'] }).own, {})
assert.deepEqual(read('{"bells":[1e999,3]}').bells, [3], 'a number that is none is left out')
{
  // Another window changed the graphics; this one, which didn't, leaves that alone.
  const mine = read(good), theirs = { ...read(good), own: { trees: 'high' } }
  assert.deepEqual(merge(mine, structuredClone(mine), theirs).own, { trees: 'high' })
  assert.deepEqual(merge({ ...mine, own: {} }, structuredClone(mine), theirs).own, {})
}
// An older one, with fewer fields, keeps what it has.
assert.deepEqual(read({ score: 40, bells: [3] }), { ...fresh, score: 40, bells: [3] })

// Damage.
for (const text of ['', '{oops', 'null', '[1]', '5', '"x"']) assert.deepEqual(read(text), fresh, text)
for (const key of Object.keys(fresh)) for (const bad of [null, { a: null }, [[]], 'nonsense', -1]) {
  const out = read({ ...good, [key]: bad })
  assert.equal(typeof out[key], typeof fresh[key], key)
  assert.equal(Array.isArray(out[key]), Array.isArray(fresh[key]), key)
  for (const other of Object.keys(fresh)) if (other !== key) assert.deepEqual(out[other], good[other], `${key} spoilt ${other}`)
}
assert.deepEqual(read({ best: { 1: 90, 2: null, 3: '80', 4: -5, 5: 0 } }).best, { 1: 90 })
assert.deepEqual(read({ bells: [1, 1, 'x', null, 2] }).bells, [1, 2])
assert.equal(read('{"score":1e999}').score, 0)
assert.equal(read({ outfit: 'constructor' }).outfit, 'classic')
// Only what exists on the mountain counts.
const old = read({ best: { 1: 90, 99: 5 }, bells: [0, 5, 1.5, 1e9], trails: ['Fuchsloch', 'Gone'], links: ['Querweg', '1'] })
keepKnown(old, { runs: [1, 2], bells: [0, 5], trails: ['Fuchsloch', 'Wichtelweg'], links: ['Querweg'] })
assert.deepEqual([old.best, old.bells, old.trails, old.links], [{ 1: 90 }, [0, 5], ['Fuchsloch'], ['Querweg']])
// Someone from the designer: a bad part goes back to the usual, and what isn't a design at all is left out.
{
  const { look } = read({ look: { body: { age: 3, fat: 20 }, face: { skin: 'x' }, kit: { cut: 'puffer', jacket: '#00ff00' } } })
  assert.deepEqual([look.body, look.face.skin, look.kit.cut, look.kit.jacket, look.kit.under], [{ age: 18, fat: 20 }, '#d3a087', 'puffer', '#00ff00', 'thermals'])
  for (const look of ['x', 5, [], {}, null]) assert.equal(read({ look }).look, null)
}
// Two visits never share the same lists.
read(null).bells.push(1)
assert.deepEqual(read(null).bells, [])
// The game open twice: nothing either of them did gets lost.
{
  const base = read(good), a = structuredClone(base), b = structuredClone(base)
  a.bells.push(3)
  a.score += 500
  a.down += 100
  a.best[1] = 90
  a.best[2] = 100
  b.meter = false
  b.score += 20
  b.top = 33
  b.best[2] = 95
  const all = merge(b, base, merge(a, base, base))
  assert.deepEqual(all, { ...good, bells: [0, 5, 3], score: 1720, down: 8500, top: 33, best: { 1: 90, 2: 95, 7: 130 }, meter: false })
  assert.deepEqual(merge(a, base, merge(b, base, base)), { ...all })
  assert.deepEqual(merge(base, base, all), all, 'nothing changed, nothing overwritten')
  assert.deepEqual(merge(base, base, fresh), fresh, 'a save deleted elsewhere stays deleted')
}
console.log('Saved games: all checks passed')
