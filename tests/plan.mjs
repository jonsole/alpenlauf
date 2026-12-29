// Mistakes in the plan of the ski area are found before the mountain is built, and named.
import assert from 'node:assert/strict'
import * as plan from '../tools/resort-plan.mjs'
import { checkPlan } from '../tools/check-plan.mjs'
import { toMap, MAP_W, MAP_H } from '../dist/src/map.js'

checkPlan(plan)
const spoil = (change, message) => {
  const p = structuredClone(Object.fromEntries(Object.entries(plan).filter(([, v]) => Array.isArray(v))))
  change(p)
  assert.throws(() => checkPlan(p), message)
}
spoil((p) => (p.runs[3].n = 2), /run Hexenkessel: n is missing or used twice/)
spoil((p) => (p.runs[0].from = 'nowhere'), /Kaiserabfahrt: there is no peak nowhere/)
spoil((p) => (p.runs[1].via[2][0] = NaN), /Panorama: .* is not a point/)
spoil((p) => (p.bridges[0].under = 40), /bridge of run 2 over 40/)
spoil((p) => (p.trails[0].to = [99, 0.5]), /Wichtelweg: there is no run 99/)
spoil((p) => (p.links[0].from[1] = 1.4), /Adlerquerung: 1.4 is not a fraction/)
spoil((p) => (p.links[1].name = 'Fuchsbau'), /Fuchsbau: name is missing or used twice/)
spoil((p) => (p.lifts[0].kind = 'rope'), /Falkenbahn: unknown kind rope/)
spoil((p) => (p.lifts[1].to = [0, 16]), /Silberbahn: it ends where it starts/)
spoil((p) => (p.lifts[2].to = undefined), /Wildhornbahn: an end is missing/)
spoil((p) => (p.peaks[2].x = 9000), /peak Wildhorn: .* is not a point on the piste map/)
// Every place you can pick on the piste map lies well inside it.
for (const q of [...plan.peaks, { name: 'Lauftal', x: 0, z: 30 }]) {
  const [x, y] = toMap(q.x, q.z)
  assert.ok(x > 40 && x < MAP_W - 40 && y > 40 && y < MAP_H - 40, q.name + ' is on the piste map')
}
console.log('Plan: all checks passed')
