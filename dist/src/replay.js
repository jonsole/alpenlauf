// Watching your run again: plays a reel, with a bar to go back and forth, slow motion and three cameras.
// It knows nothing of the mountain: main.js moves the skier to `now` in every frame.
import { clamp, PI } from './math.js'

const PACES = [[1, '1×'], [0.5, '½×'], [0.25, '¼×']], CAMERAS = { free: 'Free camera', behind: 'Behind', beside: 'From the piste' }
const by = (id) => document.getElementById(id)
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export class Replay {
  /** `surface`: what you drag to look round. `close()` is called when you have seen enough, `click()` at every button. */
  constructor(surface, { close, click }) {
    Object.assign(this, { surface, close, click })
    this.on = false
    this.camera = 'free'
    this.touches = new Map()
    const tap = (id, f) => (by(id).onclick = () => (click(), f()))
    tap('replayplay', () => this.toggle())
    tap('replaypace', () => ((this.pace = (this.pace + 1) % PACES.length), this.show()))
    tap('replaycamera', () => this.look(Object.keys(CAMERAS)[(Object.keys(CAMERAS).indexOf(this.camera) + 1) % 3]))
    tap('replaydone', close)
    const bar = by('replaybar')
    bar.addEventListener('input', () => {
      this.held = true // it waits while you look for a place
      this.seek(+bar.value)
    })
    for (const e of ['change', 'pointerup', 'pointercancel', 'blur']) bar.addEventListener(e, () => (this.held = false))
    surface.addEventListener('pointerdown', (e) => this.on && this.touches.set(e.pointerId, [e.clientX, e.clientY]))
    addEventListener('pointermove', (e) => {
      const was = this.touches.get(e.pointerId)
      if (!this.on || !was) return
      const now = [e.clientX, e.clientY], other = [...this.touches].find(([id]) => id !== e.pointerId)?.[1]
      if (other) this.#closer(Math.hypot(was[0] - other[0], was[1] - other[1]) / Math.max(20, Math.hypot(now[0] - other[0], now[1] - other[1])))
      else {
        // Dragging takes the camera in your hand.
        if (this.camera !== 'free' && Math.hypot(now[0] - was[0], now[1] - was[1]) > 2) this.look('free')
        this.turn -= (now[0] - was[0]) * 0.007
        this.tilt = clamp(this.tilt + (now[1] - was[1]) * 0.005, -0.1, 1.35)
      }
      this.touches.set(e.pointerId, now)
    })
    for (const n of ['pointerup', 'pointercancel']) addEventListener(n, (e) => this.touches.delete(e.pointerId))
    surface.addEventListener('wheel', (e) => this.on && this.#closer(Math.exp(clamp(e.deltaY, -120, 120) * 0.002)), { passive: true })
    addEventListener('keydown', (e) => {
      if (!this.on || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return
      const range = e.target === bar
      if (e.code === 'Space' && e.target.tagName !== 'BUTTON') this.toggle()
      else if (!range && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) this.seek(this.t + (e.code === 'ArrowLeft' ? -2 : 2))
      else return
      e.preventDefault()
    })
  }
  #closer(by) {
    if (this.camera !== 'free') this.look('free')
    this.far = clamp(this.far * by, 2.2, 30)
  }
  open(reel, from = 0) {
    Object.assign(this, { on: true, reel, pace: 0, playing: true, held: false, turn: PI * 0.8, tilt: 0.16, far: 5, length: reel.length })
    this.touches.clear()
    this.camera = 'free'
    by('replaybar').max = this.length
    this.seek(from)
    this.show()
  }
  shut() {
    this.on = false
    this.reel = null
    this.touches.clear()
  }
  toggle() {
    // From the end it starts again.
    if (this.t >= this.length) return this.seek(0), (this.playing = true), this.show()
    this.playing = !this.playing
    this.show()
  }
  look(camera) {
    this.camera = camera
    this.cut = true
    this.show()
  }
  seek(t) {
    this.t = clamp(t, 0, this.length)
    this.jumped = true
    this.#bar()
  }
  /** How fast time goes now. */
  get rate() {
    return this.playing && !this.held && this.t < this.length ? PACES[this.pace][0] : 0
  }
  /** Goes on by `dt` of the time in the recording, and writes how you were into `out`. */
  step(dt, out) {
    const was = this.reel.at(this.t).frame
    this.t = Math.min(this.length, this.t + dt)
    this.reel.at(this.t, out)
    if (this.reel.cuts(was, out.frame)) this.jumped = true
    if (this.t >= this.length && this.playing) {
      this.playing = false
      this.show()
    }
    this.#bar()
    return out
  }
  #bar() {
    const says = `${clock(this.t)} / ${clock(this.length)}`
    if (!this.held) by('replaybar').value = this.t
    by('replaybar').style.setProperty('--much', this.length ? this.t / this.length : 0)
    if (this.says === says) return
    by('replaytime').textContent = this.says = says
    by('replaybar').setAttribute('aria-valuetext', says)
  }
  show() {
    by('replayplay').classList.toggle('playing', this.playing)
    by('replayplay').setAttribute('aria-label', this.playing ? 'Pause' : 'Play')
    by('replaypace').textContent = PACES[this.pace][1]
    by('replaypace').setAttribute('aria-label', `Speed: ${['full', 'half', 'a quarter'][this.pace]}`)
    by('replaycamera').textContent = CAMERAS[this.camera]
  }
}
