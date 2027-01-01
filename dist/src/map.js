// The piste map: the mountain drawn from its own heights, as on the boards at the lifts. The names of
// the tops are not in the picture, so that they can be read at any size.
import { GRID, CELL, X0, Z0 } from './grid.js'
import { clamp, mix, smooth, hypot, floor, min, max } from './math.js'

export const COLOURS = { blue: '#1c6fc4', red: '#d3222a', black: '#1d2126', trail: '#2f7d4a' }
const VIEW = { x0: -2500, z0: -3500, x1: 2500, z1: 480 }
export const SCALE = 0.36 // pixels per metre
export const MAP_W = Math.round((VIEW.x1 - VIEW.x0) * SCALE), MAP_H = Math.round((VIEW.z1 - VIEW.z0) * SCALE)
export const toMap = (x, z) => [(x - VIEW.x0) * SCALE, (z - VIEW.z0) * SCALE]
export const fromMap = (x, y) => [x / SCALE + VIEW.x0, y / SCALE + VIEW.z0]
const FONT = 'Barlow, "Arial Narrow", Arial, sans-serif'

export function drawMap(world) {
  const canvas = document.createElement('canvas')
  canvas.width = MAP_W
  canvas.height = MAP_H
  const g = canvas.getContext('2d'), img = g.createImageData(MAP_W, MAP_H), H = world.H, N = GRID * 2, step = CELL / 2
  for (let j = 0; j < MAP_H; j++)
    for (let i = 0; i < MAP_W; i++) {
      const x = VIEW.x0 + i / SCALE, z = VIEW.z0 + j / SCALE, k = clamp(Math.round((z - Z0) / step), 2, N - 3) * N + clamp(Math.round((x - X0) / step), 2, N - 3)
      const gx = (H[k + 2] - H[k - 2]) / 16, gz = (H[k + N * 2] - H[k - N * 2]) / 16, y = H[k], l = 1 / hypot(gx, 1, gz)
      // Lit from the north-west, with blue shadows.
      const light = clamp((0.62 * gx + 0.5 * gz + 0.62) * l), q = (floor((z - Z0) / CELL) * GRID + floor((x - X0) / CELL)), wood = world.forest[q] || 0
      const shade = smooth(0.1, 0.95, light), high = smooth(-50, 1500, y) * 0.06
      let r = mix(118, 252, shade) + high * 20, G = mix(160, 253, shade), b = mix(212, 255, shade)
      const dot = smooth(0.25, 0.7, wood) * (0.62 + 0.3 * (((i * 7 + j * 13) % 5) / 5))
      r = mix(r, mix(38, 96, shade), dot)
      G = mix(G, mix(78, 136, shade), dot)
      b = mix(b, mix(92, 128, shade), dot)
      const steep = smooth(0.95, 1.25, hypot(gx, gz)) * smooth(0, 8, world.edge[q])
      const o = (j * MAP_W + i) * 4
      img.data[o] = mix(r, 122, steep * 0.7)
      img.data[o + 1] = mix(G, 118, steep * 0.7)
      img.data[o + 2] = mix(b, 124, steep * 0.7)
      img.data[o + 3] = 255
    }
  g.putImageData(img, 0, 0)
  const line = (pts, width, colour, dash = []) => {
    g.beginPath()
    pts.forEach(([x, z], i) => (i ? g.lineTo(...toMap(x, z)) : g.moveTo(...toMap(x, z))))
    g.lineWidth = width
    g.strokeStyle = colour
    g.setLineDash(dash)
    g.lineJoin = g.lineCap = 'round'
    g.stroke()
    g.setLineDash([])
  }
  const path = (r) => r.pts.filter((_, i) => i % 3 === 0 || i === r.pts.length - 1).map((p) => [p.x, p.z])
  for (const t of world.trails) line(path(t), 2.6, '#1f6b3c', [2, 5])
  for (const l of world.links) {
    line(path(l), 5.5, '#ffffffd0')
    line(path(l), 2.6, COLOURS.blue, [9, 5])
  }
  for (const r of world.runs) line(path(r), 11, '#ffffffe0')
  for (const r of world.runs) line(path(r), 6.6, COLOURS[r.colour])
  for (const l of world.lines) {
    const a = l.towers[0], b = l.towers.at(-1)
    line([[a.x, a.z], [b.x, b.z]], 2.4, '#0f2a43')
    for (const t of l.towers) {
      const [x, y] = toMap(t.x, t.z)
      g.fillStyle = '#0f2a43'
      g.fillRect(x - 2, y - 2, 4, 4)
    }
    for (const t of [a, b]) {
      const [x, y] = toMap(t.x, t.z)
      g.fillStyle = '#fff'
      g.strokeStyle = '#0f2a43'
      g.lineWidth = 2.4
      g.beginPath()
      g.rect(x - 5, y - 5, 10, 10)
      g.fill()
      g.stroke()
    }
  }
  // Numbers, twice along each run.
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  for (const r of world.runs) for (const f of r.length > 3000 ? [0.24, 0.66] : [0.45]) {
    const p = world.onRun(r, f * r.length), [x, y] = toMap(p.x, p.z)
    g.beginPath()
    g.arc(x, y, 17, 0, 7)
    g.fillStyle = COLOURS[r.colour]
    g.fill()
    g.lineWidth = 2.4
    g.strokeStyle = '#fff'
    g.stroke()
    g.fillStyle = '#fff'
    g.font = `600 22px ${FONT}`
    g.fillText(r.n, x, y + 2)
  }
  return canvas
}
