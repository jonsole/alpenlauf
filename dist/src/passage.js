// Which forest trails and traverses you have really skied: in at the top, out at the bottom.
const PART = 0.7, // of the length has to be skied downhill
  END = 0.88, // and you have to get this far
  SKIP = 40 // a longer gap (m) was not skied on this path

export class Passages {
  constructor() {
    this.on = new Map()
  }
  // You are `s` metres along `path`. True once you have skied it.
  at(path, s) {
    let q = this.on.get(path)
    // Back at the top: start again.
    if (!q || (s < path.length * (1 - PART) && s < q.far - SKIP)) this.on.set(path, (q = { far: s, done: 0 }))
    if (s > q.far) {
      if (s - q.far < SKIP) q.done += s - q.far
      q.far = s
    }
    if (q.done < path.length * PART || s < path.length * END) return false
    this.on.delete(path)
    return true
  }
}
