// Keyboard, touch and gamepad, all turned into the same few numbers.
import { clamp, max, abs } from './math.js'

const BINDINGS = { left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], tuck: ['KeyW', 'ArrowUp'], brake: ['KeyS', 'ArrowDown'], jump: ['Space'], sharp: ['ShiftLeft', 'ShiftRight'] }
const KEYS = new Set(Object.values(BINDINGS).flat())
const REST = 0.14 // a stick or trigger moved less than this is not in use
// A stick's axis ("x0") or a button ("b7").
const level = (pad, c) => (c[0] === 'x' ? pad.axes[c[1]] : pad.buttons[c[1]]?.value) || 0

export class Input {
  // `press(name)` is called for everything that happens once. `playing()`: is it the skier who
  // gets the keys, or a menu?
  constructor(surface, press, playing) {
    this.held = new Set()
    this.state = { steer: 0, tuck: 0, brake: 0, jump: false, sharp: false }
    this.touch = { steer: 0 }
    this.look = { x: 0, y: 0, on: false }
    this.pad = {}
    this.stale = new Map() // what was held on the gamepad when everything was let go of, and how far
    this.dropped = false // everything was let go of, and not by the player
    this.press = press
    const once = { KeyR: 'reset', KeyE: 'lift', Enter: 'lift', KeyM: 'map', KeyV: 'view', KeyL: 'layer', Backspace: 'undo', KeyB: 'watch', KeyP: 'pause', Escape: 'pause', KeyN: 'weather', KeyT: 'time', KeyF: 'meter' }
    addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.target.isContentEditable || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return
      if (KEYS.has(e.code)) {
        // In a menu the arrows scroll, and Space and Enter work the buttons.
        if (!playing() || (e.target.tagName === 'BUTTON' && e.code === 'Space')) return
        this.held.add(e.code)
        e.preventDefault()
        if (!e.repeat && e.code === 'Space') press('jump')
      } else if (once[e.code] && !e.repeat && !(e.code === 'Enter' && e.target.tagName === 'BUTTON')) {
        // The browser would close the open menu by itself.
        if (e.code === 'Escape' || e.code === 'Backspace') e.preventDefault()
        press(once[e.code])
      }
    })
    addEventListener('keyup', (e) => this.held.delete(e.code))
    addEventListener('blur', () => this.clear())
    // A button clicked while skiing keeps the focus, and would get the next Space instead of the skier.
    document.addEventListener('click', (e) => {
      const b = e.detail > 0 && e.target.closest?.('button')
      if (b && (playing() || b.closest('#hud, #prompt'))) b.blur()
    })
    // Left thumb steers anywhere on the left half. A mouse drag looks round.
    this.drag = { id: null, from: 0, mouse: null }
    const d = this.drag
    surface.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') {
        if (e.button) return
        d.mouse = [e.clientX, e.clientY, e.pointerId]
        surface.setPointerCapture(e.pointerId)
      } else if (d.id === null) {
        d.id = e.pointerId
        d.from = e.clientX
      }
    })
    addEventListener('pointermove', (e) => {
      if (e.pointerId === d.id) this.touch.steer = clamp((e.clientX - d.from) / 58, -1, 1)
      else if (d.mouse?.[2] === e.pointerId) {
        this.look.on = true
        this.look.x += (e.clientX - d.mouse[0]) * 0.005
        this.look.y = clamp(this.look.y + (e.clientY - d.mouse[1]) * 0.003, -0.4, 1.2)
        d.mouse = [e.clientX, e.clientY, e.pointerId]
      }
    })
    const end = (e) => {
      if (e.pointerId === d.id) {
        d.id = null
        this.touch.steer = 0
      }
      if (d.mouse?.[2] !== e.pointerId) return
      d.mouse = null
      this.look.on = false
    }
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
    for (const b of document.querySelectorAll('[data-hold]')) {
      const name = b.dataset.hold
      const hold = (on) => {
        b.classList.toggle('down', on)
        b.setAttribute('aria-pressed', on)
        this.held[on ? 'add' : 'delete']('t-' + name)
        if (on && name === 'jump') press('jump')
      }
      b.setAttribute('aria-pressed', false)
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault()
        b.setPointerCapture(e.pointerId)
        hold(true)
      })
      for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, () => hold(false))
      // A screen reader can only click: once to hold, once more to let go.
      b.addEventListener('click', (e) => e.detail === 0 && hold(!this.held.has('t-' + name)))
      b.addEventListener('contextmenu', (e) => e.preventDefault())
    }
  }
  // Let go of everything: keys, thumb and mouse.
  clear() {
    this.held.clear()
    for (const b of document.querySelectorAll('[data-hold]')) {
      b.classList.remove('down')
      b.setAttribute('aria-pressed', false)
    }
    this.touch.steer = 0
    this.drag.id = this.drag.mouse = null
    this.look.on = false
    this.stale.clear()
    const pad = this.#gamepad()
    if (pad) for (const c of ['x0', 'x2', 'b0', 'b5', 'b6', 'b7']) if (abs(level(pad, c)) > REST) this.stale.set(c, abs(level(pad, c)))
    this.dropped = true
  }
  // A stick or button that was held when the game was paused only counts again once it has been let
  // go of, or is pushed clearly further: a worn stick never quite comes to rest.
  #push(pad, c) {
    const v = level(pad, c), was = this.stale.get(c)
    if (was === undefined) return v
    if (abs(v) > REST && abs(v) < was + 0.25) return 0
    this.stale.delete(c)
    return v
  }
  #gamepad() {
    return navigator.getGamepads?.().find?.((p) => p?.connected && p.mapping === 'standard')
  }
  // The buttons that do something once. Asked for in every frame, so that they also close what they opened.
  buttons() {
    const pad = this.#gamepad()
    if (!pad) return void (this.pad = {})
    for (const [i, name] of [[0, 'jump'], [1, 'lift'], [2, 'view'], [3, 'back'], [8, 'map'], [9, 'pause']]) {
      const on = (pad.buttons[i]?.value || 0) > 0.5
      if (on && !this.pad[i]) this.press(name)
      this.pad[i] = on
    }
  }
  read(dt) {
    const h = (name) => +(this.held.has('t-' + name) || BINDINGS[name].some((code) => this.held.has(code))), s = this.state
    let steer = h('right') - h('left') || this.touch.steer, tuck = h('tuck'), brake = h('brake'), jump = !!h('jump'), sharp = !!h('sharp')
    const pad = this.#gamepad()
    if (pad) {
      const b = (i) => this.#push(pad, 'b' + i), x = this.#push(pad, 'x0'), turn = this.#push(pad, 'x2')
      // A worn stick never quite rests, so keys and thumb come first.
      if (!steer && abs(x) > 0.14) steer = clamp(x * 1.1, -1, 1)
      tuck = max(tuck, b(7))
      brake = max(brake, b(6))
      jump ||= b(0) > 0.5
      sharp ||= b(5) > 0.5
      if (abs(turn) > 0.18) this.look.x += turn * dt * 2
    }
    if (!this.look.on) {
      const k = Math.exp(-dt * 2.2)
      this.look.x *= k
      this.look.y *= k
    }
    return Object.assign(s, { steer, tuck, brake, jump, sharp })
  }
}
