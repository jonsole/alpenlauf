// Taking back a fall: remembers how you were a moment ago, and picks a good moment to go on from.
const EVERY = 0.2, KEEP = 14 // s: how often it looks, and for how long it remembers
const BEFORE = 2.2, RUNUP = 1.5 // s: how long before the fall, and before the jump that led to it

const copy = (p) => ({ ...p, rail: null, held: p.held && { ...p.held }, normal: [...p.normal], safe: { ...p.safe } })

export class Rewind {
  constructor() {
    this.clear()
  }
  clear() {
    this.list = []
    this.off = null // when you left the snow for the jump you are in, or were in last
    this.fell = null
  }
  /** Every step, also after a fall: what was before it stays for a while. `more` makes whatever else has to be remembered. */
  watch(p, more) {
    if (p.crash) return
    if (p.air || p.rail) return void (this.off ??= p.time)
    if (this.off !== null && p.time - p.landed > 0.6) this.off = null
    if (p.time - (this.list.at(-1)?.p.time ?? -1) < EVERY) return
    this.list.push({ p: copy(p), ...more() })
    while (this.list[0].p.time < p.time - KEEP) this.list.shift()
  }
  fall(p) {
    this.fell = p.time
    this.from = Math.min(p.time - BEFORE, this.off === null ? Infinity : this.off - RUNUP)
  }
  /** From where you can go on: null if there is nothing to take back. */
  get moment() {
    if (this.fell === null) return null
    const good = this.list.filter((m) => m.p.speed > 1)
    return good.findLast((m) => m.p.time <= this.from) || good[0] || null
  }
  /** Goes back there, and forgets what came after. Returns that moment, with a state of its own. */
  take() {
    const m = this.moment
    if (!m) return null
    this.list.length = this.list.indexOf(m)
    this.fell = this.off = null
    return { ...m, p: copy(m.p) }
  }
}
