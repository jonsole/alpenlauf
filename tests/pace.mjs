// The picture gets coarser on a slow phone, but only if that helps, and sharp again when it can.
import assert from 'node:assert/strict'
import { Pace, limits } from '../dist/src/pace.js'

// A phone that needs `fixed` ms for a frame and `each` ms for a million pixels. Its screen shows a new
// picture 60 times a second, so a frame that comes too late waits for the next time.
const TICK = 1000 / 60
const play = (pace, seconds, fixed, each, least = TICK) => {
  let t = 0, changes = 0, debt = 0, uneven = 0, n = 0, last = 0
  while (t < seconds * 1000) {
    const cost = Math.max(least, fixed + (each * pace.pixels) / 1e6), slot = pace.steady ? 2 : 1
    debt += cost
    const ticks = Math.max(slot, Math.floor(debt / TICK + 1e-6)), ms = ticks * TICK
    debt = Math.max(0, debt - ms)
    changes += pace.frame(ms)
    if (t > seconds * 500) uneven += ms !== last, n++
    last = ms
    t += ms
  }
  return { ms: (seconds * 500) / n, changes, uneven: uneven / n }
}
const fresh = () => new Pace(5.5e5, 3e5, 8e5)

// Quick: as sharp as allowed. Slow: smooth again within a few seconds. Much too slow: the least there is.
let p = fresh()
play(p, 40, 2, 10)
assert.equal(p.pixels, 8e5)
p = fresh()
play(p, 4, 4, 28)
assert.ok(play(p, 4, 4, 28).ms < 20)
assert.equal(p.steady, false)
p = fresh()
play(p, 6, 5, 90)
assert.ok(p.pixels < 3.6e5)
// ... and then an even 30 frames a second, not 40 uneven ones.
let r = play(p, 10, 5, 70)
assert.equal(p.steady, true)
assert.ok(r.uneven < 0.03 && Math.abs(r.ms - 1000 / 30) < 1)
// Tries for more come less and less often, and hardly show.
let tries = 0, off = 0
for (let i = 0; i < 600; i++) {
  const was = p.steady
  play(p, 1, 5, 70)
  tries += was && !p.steady
  off += !p.steady
}
assert.ok(tries >= 2 && tries <= 6 && off <= 12, `${tries} tries`)
assert.ok(p.pixels > 3e5 * 0.99)
// The same when it isn't the pixels that take the time, but then the picture stays sharp.
p = fresh()
play(p, 8, 24, 1)
r = play(p, 8, 24, 1)
assert.ok(p.steady && r.uneven < 0.03 && p.pixels >= 5.4e5)

// It settles down: no flickering between two sizes.
p = fresh()
play(p, 60, 4, 24)
assert.ok(play(p, 60, 4, 24).changes <= 4)
assert.ok(p.pixels > 4.5e5)

// Saving power, 30 frames a second whatever happens: the picture stays sharp.
p = fresh()
play(p, 8, 2, 10, 1000 / 30)
assert.equal(p.pixels, 5.5e5)
assert.equal(p.steady, false)

// A slow place, then an easy one.
p = fresh()
play(p, 6, 4, 32)
const coarse = p.pixels
play(p, 40, 4, 14)
assert.ok(coarse < 4.7e5 && p.pixels > 7e5)

// One long wait changes nothing.
p = fresh()
for (let i = 0; i < 200; i++) assert.equal(p.frame(i === 50 ? 3000 : 16.7), false)

// A hard stretch, then an easy one, without starting again: full speed within half a minute or so.
p = fresh()
play(p, 8, 5, 110)
assert.equal(p.steady, true)
play(p, 50, 4, 14)
assert.equal(p.steady, false)
assert.ok(play(p, 20, 4, 14).ms < 17 && p.pixels > 7e5)
// Not while something else is going on, nor if our own code is too slow for it.
for (const [code, calm] of [[4, false], [15, true]]) {
  p = fresh()
  play(p, 8, 5, 110)
  for (let i = 0; i < 3000; i++) p.frame(1000 / 30, code, calm)
  assert.equal(p.steady, true)
}
// The start of a run is a good moment.
p = fresh()
play(p, 8, 5, 110)
for (let i = 0; i < 200; i++) p.frame(1000 / 30, 4, false)
p.again()
for (let i = 0; i < 120 && p.steady; i++) p.frame(1000 / 30, 4)
assert.equal(p.steady, false)

// Held at 30 frames a second, whatever the screen shows: evenly, and never faster.
for (const [hertz, fps] of [[60, 30], [90, 30], [120, 30], [30, 30]]) {
  p = fresh()
  p.steady = true
  let last = 0, times = []
  for (let i = 1; i < hertz * 4; i++) {
    const now = (i * 1000) / hertz + ((i * 7) % 5) * 0.1 // the clock is never quite even
    if (!p.due(now, last)) continue
    times.push(now - last)
    last = now
  }
  assert.ok(times.every((t) => Math.abs(t - 1000 / fps) < 1), `${hertz} Hz`)
}

// The limits are those of the page: fewer pixels than the tier's least, or a screen that has less to offer.
const low = { least: 3e5, most: 8e5, ratio: 1.5 }
assert.deepEqual(limits(480, 270, 1, low), [129600, 129600])
assert.deepEqual(limits(844, 390, 2, low), [3e5, 740610])
assert.deepEqual(limits(390, 844, 2, low), limits(844, 390, 2, low))
p = new Pace(5.5e5, ...limits(480, 270, 1, low))
for (let i = 0; i < 400; i++) {
  const was = p.pixels
  p.frame(41)
  assert.ok(p.pixels <= was && p.pixels === 129600 && !p.tried)
}
assert.equal(p.steady, true) // there was nothing to gain from fewer pixels
// Turned round in the middle of a try: that try says nothing any more.
p = fresh()
for (let i = 0; i < 16; i++) p.frame(41)
assert.ok(p.tried)
p.fit(...limits(390, 700, 1, low))
assert.equal(p.tried, null)
assert.equal(p.pixels, 273000)
p.fit(...limits(844, 390, 2, low))
play(p, 60, 2, 10)
assert.equal(p.pixels, 740610)
{ // Saving the battery: a steady 30, however easy it would be to do more.
  const q = new Pace(5e5, 3e5, 8e5)
  q.spare(true)
  for (let i = 0; i < 3000; i++) q.frame(33.3, 3)
  assert.ok(q.steady && !q.due(16, 0) && q.due(33, 0))
  q.spare(false)
  for (let i = 0; i < 300 && q.steady; i++) q.frame(33.3, 3)
  assert.ok(!q.steady, 'and back to full speed soon after')
}
// Low only. Five minutes of difficult skiing then clear slopes. Keep the
// timing of the 30 fps cap in the trace, including the tries at full speed.
const phone = () => new Pace(5.5e5, 3e5, 740610, true)
const trace = (q, frame) => {
  const changes = []
  for (let t = 0; t < 300000;) {
    const level = q.level, ms = Math.max(q.steady ? 2 * TICK : TICK, frame(t, level))
    q.frame(ms, 8)
    t += ms
    if (level !== q.level) changes.push(q.level)
  }
  assert.ok(changes.length <= 8, changes.join(', '))
  return changes
}
assert.deepEqual(trace(phone(), (t) => t < 90000 ? 45 : TICK), [1, 2, 1, 0])
assert.deepEqual(trace(fresh(), () => 45), []) // tiers without the feature ladder
assert.deepEqual(trace(phone(), () => 2 * TICK), []) // a 30 Hz screen
// When one step alone buys 60 fps, bringing it back must not start a cycle.
const marginal = phone()
assert.deepEqual(trace(marginal, (_, level) => level ? TICK : 25), [1, 0, 1])
marginal.again()
assert.deepEqual(trace(marginal, () => TICK), [0])
// Saving power still allows protecting 30 fps, but never tries full speed.
const battery = new Pace(3e5, 3e5, 3e5, true)
battery.spare(true)
assert.deepEqual(trace(battery, (t) => t < 60000 ? TICK : t < 90000 ? 45 : TICK), [1, 2])
assert.ok(battery.thrifty && battery.steady)
// Menus, cuts and short bursts of late frames must not accumulate.
const interrupted = new Pace(3e5, 3e5, 3e5, true)
for (let i = 0; i < 600; i++) interrupted.frame(45, 8, i % 30 < 20)
assert.equal(interrupted.level, 0)
assert.equal(interrupted.steady, false)
console.log('Sharpness and feature pacing: all checks passed')
