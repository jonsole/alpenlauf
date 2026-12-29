// How smoothly the game runs: what the last second was like, and a summary for each kind of place.
// The picture gets coarser by itself when frames take too long, so its size counts as much as the speed.
// What there was to draw is added up over the same frames: some work only comes now and then.
const MOST = 250 // ms, the last box also holds everything slower

class Tally {
  constructor() {
    this.boxes = new Uint32Array(MOST + 1)
    this.n = this.sum = this.code = this.picture = this.triangles = this.draws = this.mostTriangles = this.mostDraws = this.capped = this.eased = this.gpu = this.mostGpu = this.timed = 0
  }
  add(ms, code, picture, { triangles, draws, capped, eased = false }) {
    this.n++
    this.sum += ms
    this.code += code
    this.picture += picture
    this.triangles += triangles
    this.draws += draws
    this.capped += capped
    this.eased += eased
    this.mostTriangles = Math.max(this.mostTriangles, triangles)
    this.mostDraws = Math.max(this.mostDraws, draws)
    this.boxes[Math.min(MOST, Math.round(ms))]++
  }
  // How long the graphics card took for one of the frames (ms).
  card(ms) {
    this.timed++
    this.gpu += ms
    this.mostGpu = Math.max(this.mostGpu, ms)
  }
  // 99 out of 100 frames were at least this quick (ms).
  slowest() {
    let left = this.n * 0.01
    for (let i = MOST; i > 0; i--) if ((left -= this.boxes[i]) <= 0) return i
    return 0
  }
  read() {
    const n = this.n || 1
    return { frames: this.n, seconds: this.sum / 1000, fps: this.sum ? (this.n * 1000) / this.sum : 0, slowest: this.slowest(), code: this.code / n, picture: this.picture / n, triangles: this.triangles / n, mostTriangles: this.mostTriangles, draws: this.draws / n, mostDraws: this.mostDraws, capped: this.capped / n, eased: this.eased / n, gpu: this.timed ? this.gpu / this.timed : null, mostGpu: this.mostGpu }
  }
}

export class Meter {
  constructor() {
    this.places = new Map()
    this.recent = new Tally()
    this.now = null // the last half second, to be shown
    this.skipped = true
  }
  // The next frame says nothing: the game was paused, or out of sight.
  skip() {
    this.skipped = true
  }
  // One frame: how long since the one before (ms), how much of that our own code took (ms), how much
  // of the full picture is drawn (0..1), the names of the places it counts for, and what there was to
  // draw (capped: held at 30 frames a second, eased: some effects left out to save time). True when `now` is new.
  frame(ms, code, picture, names, work = { triangles: 0, draws: 0, capped: false }) {
    if (this.skipped) {
      this.skipped = false
      return false
    }
    this.recent.add(ms, code, picture, work)
    for (const name of names) {
      if (!this.places.has(name)) this.places.set(name, new Tally())
      this.places.get(name).add(ms, code, picture, work)
    }
    if (this.recent.sum < 500) return false
    this.now = this.recent.read()
    this.recent = new Tally()
    return true
  }
  // The graphics card's time for a frame is known only a few frames later.
  card(ms, names) {
    this.recent.card(ms)
    for (const name of names) this.places.get(name)?.card(ms)
  }
  // Places with less than two seconds say too little.
  summary() {
    return [...this.places].map(([name, t]) => ({ name, ...t.read() })).filter((r) => r.seconds >= 2)
  }
}
