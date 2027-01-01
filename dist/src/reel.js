// A recording of how you skied, to watch it again: what the figure, the camera and the snow need to know,
// 30 times a second. It never grows: after five minutes the oldest part is written over.
import { mix, turnTo, clamp, floor, min, max } from './math.js'

export const RATE = 30, ROOM = 5 * 60 * RATE
const SMOOTH = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'speed', 'edge', 'slip', 'tuck', 'brake', 'crouch', 'skate', 'landing', 'load', 'sink', 'spinRate', 'time', 'clock', 'nx', 'ny', 'nz']
const TURNING = ['spin', 'flip', 'airTime', 'tumble'] // start again at nothing with every jump or fall
const STEPS = ['back', 'side', 'air', 'crash', 'grabbing', 'rail', 'sharp', 'cut']
const NAMES = ['yaw', ...SMOOTH, ...TURNING, ...STEPS], PER = NAMES.length, I = Object.fromEntries(NAMES.map((n, i) => [n, i]))

export class Reel {
  constructor(room = ROOM) {
    this.room = room
    this.clear()
  }
  clear() {
    this.next = 0 // counts on; its place in `data` wraps round
    this.wait = 0
    this.fresh = true
  }
  get first() {
    return max(0, this.next - this.room)
  }
  /** How many seconds there are to see. */
  get length() {
    return max(0, this.next - this.first - 1) / RATE
  }
  /** You are somewhere else all at once. */
  jump() {
    this.fresh = true
  }
  /** Each frame. `clock` is that of the tracks in the snow. */
  add(s, input, clock, dt) {
    this.wait -= dt
    if (this.wait > 1e-9 && !this.fresh) return
    this.wait = this.fresh ? 1 / RATE : max(0, this.wait + 1 / RATE)
    this.data ||= new Float32Array(this.room * PER)
    const { data } = this, o = (this.next++ % this.room) * PER
    for (const [n, i] of Object.entries(I)) data[o + i] = +s[n] || 0
    data[o + I.nx] = s.normal[0]
    data[o + I.ny] = s.normal[1]
    data[o + I.nz] = s.normal[2]
    data[o + I.crash] = s.crash > 0 ? 1 : 0
    data[o + I.rail] = s.rail ? 1 : 0
    data[o + I.sharp] = input.sharp ? 1 : 0
    data[o + I.clock] = clock
    data[o + I.cut] = this.fresh ? 1 : 0
    this.fresh = false
  }
  /** Forgets what was recorded after frame `next`. */
  trim(next) {
    if (next < this.next) this.next = max(next, this.first)
  }
  /** Writes into `out` how you were after `t` seconds. */
  at(t, out = {}) {
    const last = this.next - 1, f = clamp(this.first + t * RATE, this.first, last), a = min(floor(f), last), b = min(a + 1, last), { data, room } = this
    const p = (a % room) * PER, q = (b % room) * PER, whole = (n) => data[p + I[n]] === data[q + I[n]]
    const k = data[q + I.cut] && b > a ? 0 : f - a, same = whole('air') && whole('crash') && whole('rail') ? k : 0
    for (const n of SMOOTH) out[n] = mix(data[p + I[n]], data[q + I[n]], k)
    for (const n of TURNING) out[n] = mix(data[p + I[n]], data[q + I[n]], same)
    for (const n of STEPS) out[n] = data[p + I[n]]
    out.yaw = data[p] + turnTo(data[p], data[q]) * k
    out.normal = [out.nx, out.ny, out.nz]
    out.frame = a
    for (const n of ['air', 'grabbing', 'rail', 'sharp']) out[n] = !!out[n]
    return out
  }
  /** Was there a jump to somewhere else after frame `a`, up to frame `b`? */
  cuts(a, b) {
    for (let i = a + 1; i <= b; i++) if (this.data[(i % this.room) * PER + I.cut]) return true
    return false
  }
}
