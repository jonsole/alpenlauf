// The start page. Your skier stands on top of a mountain and the camera goes round; the skyline at the bottom has the other tops and the
// village. A run can be looked at before you ski it: the camera flies down there.
import { spawn } from './sim.js'
import { spotsOf } from './spots.js'
import { atan2, sin, max, PI } from './math.js'

const STAND = 13 // how long the camera stays with the skier before it flies off (s)
// Mountains for the skyline, 100 wide and 60 high: the rock, and the snow on it.
const SHAPES = {
  falken: ['M0 60 20 33 31 36 52 4 64 22 72 18 100 60z', 'M52 4 64 22 60 27 55 21 49 29 43 23 39 27z'],
  silber: ['M0 60 27 26 35 31 50 0 68 30 77 24 100 60z', 'M50 0 65 25 58 32 52 23 46 34 38 28z'],
  alm: ['M0 60Q18 34 36 26T62 14Q82 24 100 60z', 'M36 26Q50 22 62 14 73 20 80 31 66 25 56 32 46 24 30 33z'],
  wild: ['M0 60 18 38 30 14 40 25 57 3 74 34 84 30 100 60z', 'M57 3 68 24 61 30 55 20 48 29 43 21zM30 14 36 21 29 28 25 24z'],
  village: ['M0 60V50h9V38l9-8 9 8v7h7V28l8-20 8 20v14h6v-9l10-9 10 9v13h6v-6l8-7 8 7v22z', 'M18 27 5 39l3 3 10-9 10 9 3-3zM66 21 51 35l3 3 12-11 12 11 3-3zM42 6 32 29h20z'],
}
const by = (id) => document.getElementById(id)

export class Lobby {
  /** `home` is the village: { x, z, name, note }. `texts`: how lengths, times and heights are written, and what a time was worth. */
  constructor({ world, eye, skier, saved, home, texts, click, still }) {
    Object.assign(this, { world, eye, skier, saved, home, texts, still })
    this.tops = [...world.peaks.slice().sort((a, b) => a.x - b.x), { id: 'village', name: home.name, y: 0 }]
    this.time = 0
    const most = max(...world.peaks.map((q) => q.y))
    for (const q of this.tops) {
      const b = document.createElement('button'), [rock, snow] = SHAPES[q.id] || SHAPES.silber
      b.dataset.id = q.id
      b.style.setProperty('--tall', (q.y ? 0.3 + (0.7 * q.y) / most : 0.3).toFixed(2))
      b.innerHTML = `<svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true"><path class="rock" d="${rock}"/><path class="snow" d="${snow}"/></svg><span></span>`
      b.lastChild.textContent = q.name
      b.onclick = () => (click(), this.pick(q.id))
      by('peaks').append(b)
    }
    by('ways').onclick = (e) => {
      const b = e.target.closest('button')
      if (b) click(), this.look(world.runs.find((r) => r.n === +b.dataset.n))
    }
    by('starts').onclick = (e) => {
      const b = e.target.closest('button')
      if (b) click(), this.from(this.spots[+b.dataset.i])
    }
    // A swipe over the view, or the arrow keys, go to the next mountain.
    let from = null
    const view = by('view'), free = () => document.body.dataset.mode === 'lobby' && !document.querySelector('dialog[open]')
    view.addEventListener('pointerdown', (e) => (from = free() ? [e.clientX, e.clientY] : null))
    addEventListener('pointerup', (e) => {
      if (!from) return
      const x = e.clientX - from[0], y = e.clientY - from[1]
      from = null
      if (free() && Math.abs(x) > 45 && Math.abs(x) > 1.5 * Math.abs(y)) click(), this.next(x < 0 ? 1 : -1)
    })
    addEventListener('keydown', (e) => {
      const way = { ArrowLeft: -1, ArrowRight: 1 }[e.code]
      if (way && free() && !e.ctrlKey && !e.metaKey && !e.altKey) click(), this.next(way)
    })
    this.pick('silber')
  }
  get runs() {
    return this.world.runs.filter((r) => r.from === this.top.id)
  }
  /** Where you can start on the chosen run, from the top down. */
  get spots() {
    return this.run ? (this.run.spots ||= spotsOf(this.world, this.run)) : []
  }
  /** Look at one of them. */
  from(spot) {
    this.look(this.run, spot)
  }
  next(way) {
    const { tops } = this
    this.pick(tops[(tops.indexOf(this.top) + way + tops.length) % tops.length].id)
  }
  pick(id) {
    this.top = this.tops.find((q) => q.id === id) || this.top || this.tops[0]
    this.run = this.runs[0] || null
    this.spot = this.spots[0]
    // A little way down, where nothing of the station is in the picture.
    const q = this.run ? this.world.onRun(this.run, 60) : null
    this.model = q ? spawn(this.world, q.x, q.z, atan2(q.dx, -q.dz)) : spawn(this.world, this.home.x, this.home.z, PI)
    this.stand()
    this.show(true)
  }
  /** Back to the skier. */
  stand() {
    this.time = 0
    this.flight = null
    this.model.snow = this.world.surface(this.model.x, this.model.z)
    this.skier.reset()
    this.#cut()
  }
  look(run, spot) {
    this.run = run
    this.spot = spot || this.spots[0]
    this.flight = max(60, this.spot.s - 30)
    this.#cut()
    this.show()
  }
  // The picture jumps, and a breath of snow hides that.
  #cut() {
    this.eye.cut()
    const veil = by('veil')
    veil.classList.remove('on')
    void veil.offsetWidth
    veil.classList.add('on')
  }
  /** Writes down what is chosen. */
  show(fresh = false) {
    const { top, run, texts, saved } = this, name = by('topname')
    if (fresh || name.textContent !== top.name) {
      name.textContent = top.name
      name.classList.remove('in')
      void name.offsetWidth
      name.classList.add('in')
      by('ways').innerHTML = this.runs.map((r) => `<button data-n="${r.n}"><i class="disc ${r.colour}">${r.n}</i></button>`).join('')
      this.runs.forEach((r, i) => by('ways').children[i].setAttribute('aria-label', r.name))
    }
    by('topnote').textContent = run ? texts.height(top.y) : this.home.note
    for (const b of by('peaks').children) b.setAttribute('aria-pressed', b.dataset.id === top.id)
    for (const b of by('ways').children) b.setAttribute('aria-pressed', run?.n === +b.dataset.n)
    by('way').hidden = !run
    by('starts').innerHTML = this.spots.map((q, i) => `<button data-i="${i}" aria-pressed="${q === this.spot}">${q.name}</button>`).join('')
    if (run) {
      const best = saved.best[run.n], worth = best && texts.medal(run, best)
      by('wayname').textContent = run.name
      by('waynote').textContent = `${texts.metres(run.length)} long, ${texts.metres(run.drop)} down`
      by('waybest').innerHTML = best ? `Best ${texts.minutes(best)}${worth ? `<em class="medal ${worth}">${worth}</em>` : ''}` : 'Not skied yet'
    }
    by('go').textContent = run ? 'Drop in' : 'Start here'
  }
  /** Moves the camera on, and returns who or what it looks at. */
  tick(dt, wind) {
    const { eye, skier, model, world } = this
    this.time += dt
    if (this.flight === null) {
      if (this.time < STAND || !this.run || this.still()) {
        skier.show(true)
        // Shifting a little from one leg to the other.
        skier.pose(model, { steer: 0.25 * sin(this.time * 0.9), tuck: 0, brake: 0, jump: false, sharp: false }, dt, wind)
        eye.meet(model, this.still() ? 6 : this.time, dt)
        return model
      }
      this.flight = 60
      this.#cut()
    }
    this.flight += dt * 21
    if (this.flight > this.run.length - 180) {
      if (this.spot?.s > 100) return this.from(this.spot), this.tick(0, wind)
      this.stand()
      return this.tick(0, wind)
    }
    skier.show(false)
    eye.fly(this.run, this.flight, dt)
    return world.onRun(this.run, this.flight)
  }
}
