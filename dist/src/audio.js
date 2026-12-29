// Sound, made on the spot: wind, skis on different kinds of snow, bells and thumps.
import { clamp, abs, max, min, sin, floor, smooth } from './math.js'

const LOUD = 0.55, OPEN = 17000
// How each snow sounds: pitch and loudness of the glide, drumming, crackle of grains, bite of the edge.
const SNOW = {
  corduroy: [3600, 0.12, 0.5, 0.25, 1],
  powder: [1100, 0.05, 0.12, 0, 0.12],
  ice: [5200, 0.16, 0.85, 0.5, 1.25],
  mogul: [2700, 0.11, 0.8, 0.3, 0.9],
  crust: [2900, 0.13, 0.9, 1, 0.8],
  slush: [1500, 0.14, 0.35, 0.1, 0.5],
}

export class Sound {
  constructor() {
    this.on = true
  }
  // Browsers allow sound only after a click or a key press.
  wake() {
    if (!this.on) return
    if (this.ac) return void (this.ac.state !== 'running' && this.ac.resume().catch(() => {}))
    try {
      this.build(new AudioContext())
    } catch {
      this.on = false
    }
  }
  build(ac) {
    this.ac = ac
    // Two kinds of noise: a soft rush, as wind and snow make, and a crackle of single grains.
    const noise = (seconds, next) => {
      const n = floor(seconds * ac.sampleRate), buffer = ac.createBuffer(1, n, ac.sampleRate), d = buffer.getChannelData(0), blend = floor(0.05 * ac.sampleRate)
      for (let i = 0; i < n; i++) d[i] = next()
      // The end runs into the start, so that the loop can't be heard.
      for (let i = 0; i < blend; i++) d[n - blend + i] = d[n - blend + i] * (1 - i / blend) + d[i] * (i / blend)
      return buffer
    }
    let a = 0, b = 0, c = 0, grain = 0
    this.noise = noise(3.1, () => {
      const w = Math.random() * 2 - 1
      a = 0.997 * a + 0.03 * w
      b = 0.96 * b + 0.08 * w
      c = 0.6 * c + 0.2 * w
      return a * 0.22 + b * 0.5 + c * 0.75 + w * 0.12
    })
    this.grains = noise(2.3, () => {
      if (Math.random() < 0.004) grain = (Math.random() * 2 - 1) * (0.3 + 0.7 * Math.random() ** 3)
      grain *= 0.86
      return grain * (Math.random() * 1.4 - 0.4)
    })
    // Everything passes a filter that closes when your head is in the snow, then a limiter.
    this.ears = ac.createBiquadFilter()
    this.ears.type = 'lowpass'
    this.ears.frequency.value = OPEN
    const limit = ac.createDynamicsCompressor()
    limit.threshold.value = -10
    limit.ratio.value = 6
    limit.attack.value = 0.004
    this.out = ac.createGain()
    this.out.gain.value = LOUD
    this.ears.connect(limit).connect(this.out).connect(ac.destination)
    const layer = (buffer, rate, ...filters) => {
      const s = ac.createBufferSource(), g = ac.createGain()
      s.buffer = buffer
      s.loop = true
      s.playbackRate.value = rate
      const made = filters.map(([type, hz, q]) => {
        const f = ac.createBiquadFilter()
        f.type = type
        f.frequency.value = hz
        f.Q.value = q
        return f
      })
      g.gain.value = 0
      ;[...made, g].reduce((from, to) => from.connect(to), s).connect(this.ears)
      s.start(0, Math.random() * 2)
      return { f: made[0].frequency, g: g.gain, rate: s.playbackRate }
    }
    const { noise: rush, grains } = this
    this.wind = layer(rush, 1, ['lowpass', 380, 0.4])
    this.whistle = layer(rush, 1.1, ['bandpass', 900, 5])
    this.glide = layer(rush, 1, ['bandpass', 3200, 0.5]) // the base over the snow
    this.body = layer(rush, 0.5, ['lowpass', 170, 0.8]) // skis drumming on the ground
    this.carve = layer(rush, 0.42, ['bandpass', 620, 0.9]) // an edge cutting in
    this.skid = layer(rush, 0.9, ['bandpass', 1500, 0.55]) // skis pushed sideways
    this.crumbs = layer(grains, 1, ['highpass', 900, 0.5]) // grains flying off
    this.soft = layer(rush, 0.6, ['lowpass', 480, 0.6]) // ploughing through powder
    this.steel = layer(rush, 1, ['bandpass', 2100, 22])
    this.hum = layer(rush, 1, ['bandpass', 110, 9])
    return this
  }
  // Nobody wants to hear the wind from a game they can't see.
  away(gone) {
    if (gone) this.ac?.suspend?.().catch(() => {})
    else if (this.on) this.ac?.resume?.().catch(() => {})
  }
  toggle() {
    this.on = !this.on
    if (this.on) this.wake()
    if (this.ac) {
      this.out.gain.setTargetAtTime(this.on ? LOUD : 0, this.ac.currentTime, 0.05)
      // Once it has faded out there is nothing left to work on.
      if (!this.on) setTimeout(() => this.on || this.away(true), 300)
    }
    return this.on
  }
  update(p, state, gale) {
    if (!this.ac || !this.on) return
    // The ear can't follow more than about 14 changes a second, and a silent game needs none.
    const quiet = state !== 'ski' && state !== 'ride', t = this.ac.currentTime
    if (state === this.state && t - this.last < (quiet ? 1 : 0.07)) return
    this.state = state
    this.last = t
    const set = (a, v, k = 0.08) => a.setTargetAtTime(v, t, k), ski = state === 'ski', v = ski ? p.speed : 0, down = ski && !p.air && !p.crash
    const q = clamp(v / 32), type = p.snow?.type, [hz, glide, drum, crackle, bite] = SNOW[type] || SNOW.corduroy
    // Gusts, and snow that is never quite the same: without them noise sounds like a machine.
    const gust = 1 + 0.22 * sin(t * 0.9) * sin(t * 0.37 + 2), uneven = 0.8 + 0.4 * Math.random()
    const on = down && !p.rail ? clamp(v / 10) : 0, edge = min(1, abs(p.edge)), side = clamp(abs(sin(p.slip)) * 1.6 + p.brake * 0.7) * smooth(1.5, 9, v), fall = ski && p.air ? smooth(4, 14, -p.vy) : 0
    set(this.wind.g, (0.04 + gale * 0.014 + q * q * 0.5 * (ski && p.air ? 1.35 : 1) + fall * 0.25) * gust, 0.12)
    set(this.wind.f, 240 + q * 950 + gale * 14 + fall * 350, 0.15)
    set(this.whistle.g, (max(0, gale - 7) * 0.004 + max(0, q - 0.5) * 0.12 + fall * 0.05) * gust, 0.15)
    set(this.whistle.f, 680 + gale * 25 + q * 520, 0.3)
    // The harder a ski stands on its edge, the higher the hiss; hard snow adds a rasp from below.
    set(this.glide.g, on * glide * (0.55 + q * 0.7 + edge * 0.9), 0.05)
    set(this.glide.f, hz * (0.75 + q * 0.35 + edge * 0.45), 0.06)
    set(this.body.g, on * drum * q * uneven * 0.9, 0.05)
    set(this.body.f, 90 + q * 150)
    set(this.carve.g, on * bite * smooth(0.25, 0.9, edge) * (0.35 + q) * 0.75, 0.05)
    set(this.carve.f, 480 + q * 420 + edge * 120, 0.06)
    set(this.skid.g, on * side * (0.3 + 0.5 * bite) * uneven, 0.04)
    set(this.skid.f, type === 'ice' ? 2600 : type === 'powder' ? 700 : 1250 + q * 700, 0.06)
    set(this.crumbs.g, on * (crackle * 0.5 * (0.3 + q) + side * (0.25 + bite * 0.35)) * uneven, 0.04)
    set(this.crumbs.rate, 0.7 + q * 0.8)
    const sink = clamp((p.sink || 0) * 2)
    set(this.soft.g, type === 'powder' ? on * (0.2 + 0.3 * sink) * (0.5 + 0.4 * edge + 0.5 * side + q * 0.4) * uneven : 0, 0.06)
    set(this.soft.f, 300 + q * 420 + side * 250)
    const steel = ski && p.rail ? clamp(v / 8) : 0
    set(this.steel.g, steel * 0.9, 0.03)
    set(this.steel.f, 1400 + q * 1500, 0.05)
    if (t > (this.deaf || 0)) set(this.ears.frequency, ski && p.crash ? 2600 : OPEN, 0.25)
    set(this.hum.g, state === 'ride' ? 0.6 : 0, 0.4)
  }
  #tone(hz, length, loud, type = 'sine', when = 0, slide = 1) {
    if (!this.ac || !this.on) return
    const { ac } = this, o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + when
    o.type = type
    o.frequency.setValueAtTime(hz, t)
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(hz * slide, t + length)
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(loud, t + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t + length)
    o.connect(g).connect(this.ears)
    o.start(t)
    o.stop(t + length + 0.02)
    o.onended = () => [o, g].forEach((n) => n.disconnect())
  }
  #puff(hz, length, loud, what = this.noise) {
    if (!this.ac || !this.on) return
    const { ac } = this, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime
    s.buffer = what
    f.type = 'lowpass'
    f.frequency.setValueAtTime(hz, t)
    f.frequency.exponentialRampToValueAtTime(hz * 0.3, t + length)
    g.gain.setValueAtTime(loud, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + length)
    s.connect(f).connect(g).connect(this.ears)
    s.start(t, Math.random() * 2, length + 0.05)
    s.onended = () => [s, f, g].forEach((n) => n.disconnect())
  }
  // A landing: a deep knock, and snow thrown out or squeezed.
  land(hit, soft) {
    const k = min(1, hit / 11)
    this.#tone(soft ? 78 : 104, 0.2 + 0.08 * k, (soft ? 0.12 : 0.2) + 0.5 * k, 'sine', 0, 0.4)
    this.#puff(soft ? 620 : 1300, soft ? 0.35 + 0.4 * k : 0.16 + 0.14 * k, (soft ? 0.9 : 0.8) + 2.2 * k)
    if (!soft) this.#puff(6000, 0.1 + 0.15 * k, 0.5 + 1.2 * k, this.grains)
  }
  jump() {
    this.#puff(2600, 0.14, 0.3)
    this.#puff(7000, 0.12, 0.25, this.grains)
  }
  fall() {
    this.#puff(900, 0.8, 2.6)
    this.#puff(5000, 0.5, 0.5, this.grains)
    this.#tone(78, 0.32, 0.45, 'sine', 0, 0.45)
    if (!this.ac || !this.on) return
    // For a moment your ears are full of snow.
    const t = this.ac.currentTime
    this.deaf = t + 0.5
    this.ears.frequency.setTargetAtTime(520, t + 0.05, 0.04)
  }
  rail() {
    this.#tone(520, 0.25, 0.1, 'triangle')
    this.#tone(1310, 0.18, 0.05, 'triangle')
  }
  trick(n) {
    for (let k = 0; k <= min(3, n); k++) this.#tone([587, 740, 880, 1175][k], 0.24, 0.07, 'triangle', k * 0.06)
  }
  // A cowbell: two hard, slightly sour tones.
  cowbell(times = 2) {
    for (let k = 0; k < times; k++) {
      this.#tone(562, 0.34, 0.09, 'square', k * 0.19)
      this.#tone(845, 0.28, 0.07, 'square', k * 0.19)
    }
  }
  finish() {
    ;[392, 523, 659, 784, 659, 784].forEach((hz, k) => this.#tone(hz, 0.42, 0.1, 'triangle', k * 0.13))
    this.cowbell(4)
  }
  click() {
    this.#tone(660, 0.07, 0.05, 'triangle')
  }
}
