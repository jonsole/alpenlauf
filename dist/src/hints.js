// Short hints while you ski. Each waits until it is of use, and is gone for good once you have done what it says.
import { abs } from './math.js'

const LONG = 7, REST = 6, TIMES = 3 // s on the screen, s until the next one, and how often before it gives up
// The keys, the words on a phone, and the buttons of a gamepad.
const WAYS = {
  keys: { steer: ['A', 'D'], tuck: ['W'], brake: ['S'], sharp: ['Shift'], jump: ['Space'] },
  pad: { steer: ['Left stick'], tuck: ['RT'], brake: ['LT'], sharp: ['RB'], jump: ['A'] },
}
// `when`: is it of use now? `did`: is it being done? `need`: for how long (s). `use`: what to press.
const flying = (c) => c.landed < 2.5 && !c.p.air && !c.p.crash
const HINTS = [
  { id: 'steer', use: ['steer'], say: ['', ' to steer'], touch: 'Drag on the left to steer', when: (c) => c.time > 1.5 && c.p.speed > 2, did: (c) => abs(c.input.steer) > 0.3 && c.p.speed > 2, need: 0.6 },
  { id: 'tuck', use: ['tuck'], say: ['Hold ', ' to push off and go faster'], when: (c) => c.time > 6 && c.p.speed < 11 && !c.p.air, did: (c) => c.input.tuck > 0.5, need: 0.6 },
  { id: 'brake', use: ['brake'], say: ['Hold ', ' to slow down'], when: (c) => c.p.speed > 19 && !c.p.air, did: (c) => c.input.brake > 0.5 && !c.p.air, need: 0.3 },
  { id: 'carve', use: ['sharp'], say: ['Hold ', ' in a turn to turn tighter'], when: (c) => c.p.speed > 9 && abs(c.input.steer) > 0.5 && !c.input.sharp && !c.p.air, did: (c) => c.input.sharp && abs(c.input.steer) > 0.3 && !c.p.air, need: 0.4 },
  { id: 'jump', use: ['jump'], say: ['Hold ', ', and let go to jump'], when: (c) => c.time > 14 && c.p.speed > 6 && !c.p.air, did: (c) => c.jumped, need: 0 },
  { id: 'spin', use: ['steer'], say: ['', ' in the air to spin'], touch: 'Steer in the air to spin', when: (c) => flying(c) && c.flight > 0.7, did: (c) => c.p.air && abs(c.p.spin) > 1.5, need: 0 },
  { id: 'grab', use: ['sharp'], say: ['Hold ', ' in the air to grab your skis'], when: (c) => flying(c) && c.flight > 0.8, did: (c) => c.p.air && c.p.grab > 0.3, need: 0 },
  { id: 'flip', use: ['tuck', 'brake'], say: ['', ' in the air to flip'], when: (c) => flying(c) && c.flight > 1.3, did: (c) => c.p.air && abs(c.p.flip) > 2, need: 0 },
]
export const HINT_IDS = HINTS.map((h) => h.id)

export class Hints {
  /** `known`: the ids of what you can do already; more are added to it. `learnt()` is called then. */
  constructor(known, learnt = () => {}) {
    Object.assign(this, { known, learnt })
    this.start()
    this.did = {}
    this.shown = {}
  }
  /** You have just set off. */
  start() {
    this.time = this.flight = 0
    this.landed = 99
    this.now = null
    this.left = 0
    this.rest = 1
  }
  #know(id) {
    this.known.push(id)
    this.learnt(id)
  }
  /** Each frame while you ski. `jumped`: you have just jumped. `quiet`: there is something more important to read. Returns the hint to show, or null. */
  step(dt, p, input, { jumped = false, quiet = false } = {}) {
    this.time += dt
    this.landed += dt
    if (p.air) (this.flight = p.airTime), (this.landed = 0)
    const c = { p, input, jumped, time: this.time, landed: this.landed, flight: this.flight }
    for (const h of HINTS) {
      if (this.known.includes(h.id) || p.crash || !h.did(c)) continue
      this.did[h.id] = (this.did[h.id] || 0) + dt
      if (this.did[h.id] >= h.need) this.#know(h.id)
    }
    if (this.now) {
      this.left -= dt
      // Done: it stays a moment, so that it doesn't look like a mistake.
      if (this.known.includes(this.now.id)) this.left = Math.min(this.left, 0.5)
      if (this.left <= 0 || p.crash) {
        const { id } = this.now
        if (!this.known.includes(id) && this.shown[id] >= TIMES) this.#know(id)
        this.now = null
        this.rest = REST
      }
    } else if ((this.rest -= dt) <= 0 && !quiet && !p.crash) {
      const h = HINTS.find((h) => !this.known.includes(h.id) && h.when(c))
      if (h) {
        this.now = h
        this.left = LONG
        this.shown[h.id] = (this.shown[h.id] || 0) + 1
      }
    }
    return quiet ? null : this.now
  }
}

/** What a hint says, as pieces: { text } or { key }. `how` is 'keys', 'touch' or 'pad'. */
export function wording({ use, say, touch }, how) {
  if (how === 'touch' && touch) return [{ text: touch }]
  const names = how === 'touch' ? use.map((u) => ({ tuck: 'Tuck', brake: 'Brake', sharp: 'Carve', jump: 'Jump' })[u]) : use.flatMap((u) => WAYS[how][u])
  return [{ text: say[0] }, ...names.flatMap((n, i) => (i ? [{ text: use.length > 1 ? ' or ' : ' ' }, { key: n }] : [{ key: n }])), { text: say[1] }].filter((x) => x.text !== '')
}
