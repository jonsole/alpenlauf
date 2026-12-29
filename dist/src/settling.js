// A loose patch can spread one REACH per settling step. Its alpha loses 4% for
// each new neighbour, so even a full-strength stamp falls below 0.02 after
// 96 hops. Leave a few extra hops for half-float rounding and the final read.
export const REACH = 0.03125, FALL = 0.96, LOOSE = 0.02
const SPREAD = Math.ceil(Math.log(LOOSE) / Math.log(FALL)) + 4

// Record the first disturbance of each metre square. A second groove in the
// same square cannot reach any further than this conservative bound.
export class Settling {
  constructor() {
    this.step = 0
    this.cells = new Map()
  }
  mark(ax, az, bx, bz, r, map) {
    // A jump that puts a stamp outside the rolling window could write on the
    // opposite side. In that case keep the full patch until the next wipe.
    const edge = Math.max(Math.abs(ax - map.x), Math.abs(az - map.z), Math.abs(bx - map.x), Math.abs(bz - map.z))
    if (!(edge + r <= map.size / 2)) this.full = true
    if (this.full) return
    for (let z = Math.floor(Math.min(az, bz) - r); z <= Math.max(az, bz) + r; z++)
      for (let x = Math.floor(Math.min(ax, bx) - r); x <= Math.max(ax, bx) + r; x++) {
        const key = x + ',' + z
        if (!this.cells.has(key)) this.cells.set(key, { x, z, born: this.step })
      }
  }
  // Alpha survives when settling pauses. Only forget a square when the
  // scrolling map has wiped even the furthest snow it could have disturbed.
  centre(x, z, size) {
    const edge = size / 2 + SPREAD * REACH + 0.5
    for (const [key, c] of this.cells)
      if (Math.abs(x - c.x - 0.5) > edge || Math.abs(z - c.z - 0.5) > edge) this.cells.delete(key)
  }
  // One bounding box keeps even a crossing of several tracks to one draw.
  // Work in unwrapped texels. Only the destination of the copy wraps around.
  bounds(x, z, n, scale, box) {
    if (this.full) {
      box.set(0, 0, n, n)
      return true
    }
    this.step++
    let x0 = n, z0 = n, x1 = 0, z1 = 0
    for (const c of this.cells.values()) {
      const halo = Math.ceil(Math.min(this.step - c.born, SPREAD) * REACH * scale)
      const a = c.x * scale - x, b = c.z * scale - z
      if (a - halo >= n || b - halo >= n || a + scale + halo <= 0 || b + scale + halo <= 0) continue
      x0 = Math.min(x0, a - halo)
      z0 = Math.min(z0, b - halo)
      x1 = Math.max(x1, a + scale + halo)
      z1 = Math.max(z1, b + scale + halo)
    }
    x0 = Math.max(0, x0)
    z0 = Math.max(0, z0)
    x1 = Math.min(n, x1)
    z1 = Math.min(n, z1)
    if (x1 <= x0 || z1 <= z0) return false
    box.set(x0, z0, x1 - x0, z1 - z0)
    return true
  }
}
