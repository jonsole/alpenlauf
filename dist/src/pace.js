// Keeps the game smooth: draws a coarser picture when frames take too long, and a sharper one again
// when there is time to spare. If even the coarsest is too much for 60 frames a second, it settles
// for a steady 30: that looks smoother than frames that come now sooner, now later. From there it
// tries full speed for half a second now and then, less and less often if that never works.
import { clamp, min, max, abs } from './math.js'

const SLOW = 20.5, GOOD = 17.6 // ms for a frame
const SOON = 20000, SELDOM = 240000 // ms of steady going before a try at full speed

// The fewest and the most pixels to draw on a page of this size, for a tier's own limits.
export function limits(w, h, density, { least, most, ratio }) {
  const all = max(1, w * h * min(density || 1, ratio) ** 2)
  return [min(least, all), min(most, all)]
}

export class Pace {
  // How many pixels to draw: to begin with, at least and at most.
  constructor(pixels, least, most, lite = false) {
    // Only Low can trade effects for time. Leave the selected graphics tier alone.
    this.lite = lite
    this.level = 0
    this.restoreAfter = SOON
    this.watch = 0
    Object.assign(this, { pixels, least, most, steady: false, sum: 0, n: 0, code: 0, rest: 0, good: 0, late: 0, patience: 4000, hold: 0, tried: null, since: 0, wait: SOON, trial: null, fails: 0, thrifty: false })
    this.fit(least, most)
  }
  // The page has another size: other limits, and what was tried before no longer compares.
  fit(least, most) {
    this.least = min(least, most)
    this.most = most
    if (this.trial) this.#settle(this.trial.back)
    this.pixels = clamp(this.pixels, this.least, this.most)
    this.hold = 0
    this.#skip()
  }
  // A new run is another chance: have a go at full speed soon.
  again() {
    if (this.steady && this.since > 5000) this.wait = min(this.wait, this.since + 3000)
    this.restoreAfter = SOON
    this.watch = 0
  }
  // Menus and fades separate two stretches of skiing. Ignore the first few
  // frames after a cut too, when the panoramas and shadows may need rebuilding.
  #skip() {
    this.sum = this.n = this.code = this.good = this.late = this.over = this.spareTime = 0
    this.rest = max(3, this.rest)
    this.tried = null
  }
  // To save the battery: never more than 30 frames a second.
  spare(on) {
    if (on === this.thrifty) return
    this.thrifty = on
    this.#skip()
    if (on) this.#settle()
    else this.again()
  }
  // Is it time for a picture? `last`: when the last one was drawn (ms).
  due(now, last) {
    return !this.steady || now - last >= 29
  }
  #to(pixels) {
    const next = clamp(pixels, this.least, this.most), change = abs(next / this.pixels - 1) > 0.02
    if (change) this.pixels = next
    this.good = 0
    this.rest = change ? 3 : 0 // the first frames after a change say nothing
    return change
  }
  #settle(pixels = this.pixels) {
    Object.assign(this, { steady: true, since: 0, late: 0, tried: null, trial: null })
    const change = this.#to(pixels)
    this.rest = 10
    return change
  }
  // Low: first renew the distance less often, then leave out the glow. The same
  // timing windows as resolution, but only after fewer pixels have had a chance.
  #features(mean, work, time, slow, stalled) {
    // A steady 30 by itself says nothing about how much time is left.
    const late = mean > slow && abs(mean - 1000 / 30) > 1.5
    this.watch = max(0, this.watch - time)
    this.over = late ? this.over + time : 0
    this.spareTime = !this.steady && mean < GOOD && work < 13 ? this.spareTime + time : 0
    if (this.level < 2 && this.over >= 1350 && (stalled || this.hold || this.pixels <= this.least * 1.03)) {
      // A quick reversal means full detail itself was too expensive. Back off
      // for a long descent or until a new run, whichever comes first.
      if (this.watch) this.restoreAfter = 5 * 60 * 1000
      this.watch = 0
      this.level++
    } else if (this.level && this.spareTime >= this.restoreAfter) {
      this.watch = SOON
      this.level--
    } else return false
    this.over = this.spareTime = this.good = this.late = 0
    this.rest = 3
    return true
  }
  // One frame of so many milliseconds, `code` of them spent in our own code.
  // Only measure during play. True if `pixels` has changed.
  frame(ms, code = 0, calm = true) {
    if (!calm) return this.#skip(), false
    if (ms > 250) return false // a hiccup, or back from another tab
    if (this.steady) this.since += ms
    if (this.rest > 0) return this.rest--, false
    this.sum += ms
    this.code += code
    this.n++
    if (this.sum < 450 || this.n < 10) return false
    const mean = this.sum / this.n, work = this.code / this.n, time = this.sum, { tried, trial } = this, twice = this.steady ? 2 : 1, slow = SLOW * twice - (twice - 1) * 3
    this.sum = this.n = this.code = 0
    this.hold = max(0, this.hold - time)
    this.tried = null
    if (trial) {
      this.trial = null
      if (mean > slow) {
        // It can't, so back to 30, and wait longer before the next try.
        this.fails++
        this.wait = min(SELDOM, this.wait * 2)
        return this.#settle(trial.back)
      }
      this.fails = 0
      this.wait = SOON
      return false
    }
    const stalled = tried?.down && mean > slow && mean > tried.mean * 0.95
    if (this.lite && this.#features(mean, work, time, slow, stalled)) return false
    // Fewer pixels were no help twice over: something else sets the speed.
    if (stalled) {
      const failed = tried.failed + 1
      if (failed < 2 && this.#to(this.pixels * 0.72)) {
        this.tried = { ...tried, mean, failed }
        return true
      }
      // Exactly 30 frames a second: the phone saves power, and may as well look good.
      this.hold = 20000
      // Give the next feature step a full window before committing to 30.
      if (this.lite && this.level < 2 && this.over) return false
      if (abs(mean - 1000 / 30) > 1.5) return this.#settle(tried.start)
      return this.#to(tried.start)
    }
    if (mean > slow) {
      // It was fine until it got sharper: wait longer before the next try.
      if (tried?.up) this.patience = min(64000, this.patience * 2)
      const start = this.pixels
      if (!this.hold && this.#to(this.pixels * clamp((17 * twice) / mean, 0.55, 0.88))) {
        this.tried = { down: true, start, mean, failed: 0 }
        return true
      }
      this.good = 0
      this.late += time
      // Trouble even at 30: no time to try for more.
      if (this.steady) this.wait = max(this.wait, this.since + SOON / 2)
      else if (this.late > 1800 && abs(mean - 1000 / 30) > 1.5) this.#settle()
      return false
    }
    this.late = max(0, this.late - time)
    // How long the frames take says nothing at 30 a second, so only a try can tell whether 60 would
    // do. Not if our own code alone is too slow for that, and with a coarser picture to make it easy.
    if (this.steady && !this.thrifty && this.since > this.wait && work < 13) {
      const back = this.pixels
      this.steady = false
      const change = this.#to(this.fails ? this.least : back * 0.55)
      this.rest = 4
      this.trial = { back }
      return change
    }
    this.good = mean < GOOD * twice ? this.good + time : 0
    if (this.good < this.patience || !this.#to(this.pixels * 1.15)) return false
    this.tried = { up: true }
    return true
  }
}
