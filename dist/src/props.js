// Everything built by people: village, huts, bridge, park rails, signs, poles, strings of lights.
// Also the boulders. The chalets follow RC Flight Sim's (src/world/chalet.js).
import * as T from 'three'
import { U, COMMON, SHADOW } from './light.js'
import { Solids, SolidCells, solidMaterial, depthMaterial, snowMaterial } from './solids.js'
import { HIDE } from './effects.js'
import { Nearby } from './cull.js'
import { railY } from './sim.js'
import { HOME } from './world.js'
import { random, clamp, mix, smooth, hash, noise, min, max, abs, hypot, sin, cos, sqrt, atan2, floor, PI } from './math.js'

const TIMBER = ['#6b4a30', '#7d5a3a', '#523824', '#8a6a48']
const RENDER = ['#efe5d0', '#e6d9c0', '#f1ece0']
const SHUTTER = ['#3f6b46', '#7a2f24', '#2f5170']
const PISTE = { blue: '#1c6fc4', red: '#d3222a', black: '#1d2126', trail: '#2f7d4a', link: '#1c6fc4' }
// Before it gets this dark, lamps are only drawn up to so many metres away.
const DUSK = 0.02, BY_DAY = 90

// Blankets of snow, each a grid of points with soft edges. aLift says where new snow adds up.
class Blankets {
  constructor(material) {
    this.material = material
    this.pos = []
    this.lift = []
    this.index = []
    this.coarse = []
  }
  add(point, nu, nv, thick, m) {
    const base = this.pos.length / 3, p = new T.Vector3()
    for (let i = 0; i <= nu; i++)
      for (let j = 0; j <= nv; j++) {
        // Points crowd towards the edges, where the blanket rounds off.
        const soft = (k, n) => 0.5 - 0.5 * cos((k / n) * PI), u = soft(i, nu), v = soft(j, nv)
        const e = min(1, 1 - (abs(u * 2 - 1) ** 9)) ** 0.5 * min(1, 1 - (abs(v * 2 - 1) ** 9)) ** 0.5
        p.set(...point(u, v)).applyMatrix4(m)
        this.pos.push(p.x, p.y + thick * e - (e < 0.02 ? 0.06 : 0), p.z)
        this.lift.push(e)
        if (i && j) {
          const d = base + i * (nv + 1) + j
          this.index.push(d, d - nv - 2, d - 1, d, d - nv - 1, d - nv - 2)
        }
      }
    // The same with a few corners, for further off.
    const few = (n) => [0, 2, n >> 1, n - 2, n], a = few(nu), b = few(nv)
    for (let i = 1; i < 5; i++) for (let j = 1; j < 5; j++) {
      const at = (i, j) => base + a[i] * (nv + 1) + b[j]
      this.coarse.push(at(i, j), at(i - 1, j - 1), at(i, j - 1), at(i, j), at(i - 1, j), at(i - 1, j - 1))
    }
  }
  mesh() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('aLift', new T.Float32BufferAttribute(this.lift, 1))
    g.setIndex(this.index)
    g.computeVertexNormals()
    const fine = this.index.length, coarse = this.coarse.length
    g.setIndex([...this.index, ...this.coarse])
    g.computeBoundingSphere()
    g.boundingSphere.radius += 1.5 // room for new snow
    // Whichever way a patch was wound, snow faces up.
    const n = g.attributes.normal
    for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i))
    const m = new T.Mesh(g, this.material)
    m.matrixAutoUpdate = false
    return { m, range: (least, d) => (least > 2.5 ? [0, 0] : d < 150 ? [0, fine] : [fine, coarse]) }
  }
}

function house(s, snow, b, rnd, chimneys) {
  const pick = (a) => a[floor(rnd() * a.length)], L = b.l, W = b.w, big = b.kind === 'hotel', o = new T.Object3D()
  o.position.set(b.x, b.y, b.z)
  o.rotation.y = b.turn
  o.updateMatrix()
  s.at.copy(o.matrix)
  const ridge = b.h, slope = b.kind === 'church' ? 1.15 : 0.46, eave = ridge - W * slope, ground = min(3.1, eave - 0.6)
  const wood = pick(TIMBER), plaster = pick(RENDER), shutter = pick(SHUTTER), church = b.kind === 'church'
  const wall = (y0, y1, c) => {
    s.quad([-L, y0, W], [L, y0, W], [L, y1, W], [-L, y1, W], c).quad([L, y0, -W], [-L, y0, -W], [-L, y1, -W], [L, y1, -W], c)
    s.quad([L, y0, W], [L, y0, -W], [L, y1, -W], [L, y1, W], c).quad([-L, y0, -W], [-L, y0, W], [-L, y1, W], [-L, y1, -W], c)
  }
  wall(-1.5, church ? eave : ground, plaster)
  if (!church) {
    wall(ground, eave, wood)
    // Boards: thin dark joints.
    for (let y = ground + 0.45; y < eave; y += 0.45) s.box(0, y, 0, L * 2 + 0.03, 0.035, W * 2 + 0.03, '#33231a')
  }
  for (const e of [-1, 1]) s.tri([e * L, eave, -W * e], [e * L, ridge, 0], [e * L, eave, W * e], church ? plaster : wood)
  // Windows with frames, shutters and sills, in rows.
  const window = (u, y, v, nx, nz, w = 0.52, h = 1.2) => {
    const along = nx ? [0, 1] : [1, 0], put = (du, dy, ww, hh, d, c, kind = 0) => {
      s.as = kind
      s.box(u + along[0] * du + nx * d, y + dy, v + along[1] * du + nz * d, nx ? 0.08 : ww, hh, nx ? ww : 0.08, c)
      s.as = 0
    }
    put(0, 0, w * 2, h, 0.02, '#2c3d4a', 1)
    put(0, 0, 0.06, h, 0.05, '#f3ede0')
    put(0, 0, w * 2, 0.05, 0.05, '#f3ede0')
    for (const e of [-1, 1]) {
      put(e * w, 0, 0.09, h + 0.1, 0.05, '#f3ede0')
      if (!church) put(e * (w + 0.33), 0, 0.5, h + 0.06, 0.05, shutter)
    }
    put(0, -h / 2 - 0.05, w * 2 + 0.3, 0.09, 0.1, '#f3ede0')
  }
  const floors = church ? 1 : max(1, floor((eave - 0.9) / 2.8))
  for (let f = 0; f < floors; f++) {
    const y = church ? 3.4 : 1.75 + f * 2.8, n = max(1, floor((L * 2) / (church ? 4.2 : 3)))
    if (y + 0.7 > eave) break
    for (let i = 0; i < n; i++) for (const e of [-1, 1]) window(((i + 0.5) / n - 0.5) * 2 * L * 0.94, y, e * W, 0, e, church ? 0.45 : 0.52, church ? 2.8 : 1.2)
    const m = max(1, floor((W * 2) / 3))
    if (!church) for (let i = 0; i < m; i++) for (const e of [-1, 1]) if (f || (i !== floor(m / 2))) window(e * L, y, ((i + 0.5) / m - 0.5) * 2 * W * 0.92, e, 0)
  }
  // A door.
  if (!church) for (const e of [-1, 1]) s.box(e * (L + 0.03), 1.05, W * (floor(max(1, floor((W * 2) / 3)) / 2) * 2 + 1 - max(1, floor((W * 2) / 3))) / max(1, floor((W * 2) / 3)) * 0.92, 0.1, 2.1, 1.05, '#4a2f1c')
  // Balconies.
  if (!church) for (let f = 1; f < floors; f++)
    for (const e of [-1, 1]) {
      const y = 0.55 + f * 2.8, x = e * (L + 0.65)
      s.box(x, y, 0, 1.3, 0.16, W * 1.86, '#4d311d').box(e * (L + 1.25), y + 0.98, 0, 0.1, 0.1, W * 1.86, '#5d3d24')
      const n = Math.round(W * 1.86 / 0.24)
      for (let i = 0; i <= n; i++) s.box(e * (L + 1.25), y + 0.5, (i / n - 0.5) * W * 1.86, 0.04, 0.92, 0.13, '#77502f')
      if (big) for (let k = -2; k <= 2; k++) s.box(e * (L + 1.36), y + 0.86, k * W * 0.34, 0.16, 0.2, W * 0.2, '#b23a3a')
    }
  // The roof: two slabs reaching out over the walls, with snow on top.
  const out = church ? 0.35 : big ? 1.1 : 1.3, end = church ? 0.3 : 1.5, tile = pick(['#4a3a30', '#3d3936', '#55402f']), low = ridge - (W + out) * slope
  for (const e of [-1, 1]) {
    const v = e * (W + out), t = 0.24
    s.quad([-L - end, low, v], [L + end, low, v], [L + end, ridge, 0], [-L - end, ridge, 0], '#8a6a48')
    s.quad([-L - end, low + t, v], [L + end, low + t, v], [L + end, ridge + t, 0], [-L - end, ridge + t, 0], tile)
    s.quad([-L - end, low, v], [L + end, low, v], [L + end, low + t, v], [-L - end, low + t, v], '#4c301c')
    for (const x of [-L - end, L + end]) s.quad([x, low, v], [x, ridge, 0], [x, ridge + t, 0], [x, low + t, v], '#4c301c')
    // Beam ends under the eaves.
    if (!church) for (let x = -L - end + 0.5; x < L + end; x += 1.6) s.box(x, low + out * 0.5 * slope - 0.06, e * (W + out * 0.5), 0.14, 0.18, out, '#5d3d24', [e * Math.atan(slope), 0, 0])
  }
  // One soft blanket over the ridge.
  snow.add((u, v) => {
    const z = (v * 2 - 1) * (W + out + 0.08), round = 0.5
    return [(u * 2 - 1) * (L + end + 0.06), ridge + 0.22 - (sqrt(z * z + round * round) - round) * slope, z]
  }, 10, 14, 0.42 + rnd() * 0.16, o.matrix)
  if (church) {
    // Tower with an onion dome.
    const x = L + 1.6, r = 2.4
    s.box(x, 8, 0, r * 2, 19, r * 2, plaster)
    for (const [dx, dz] of [[1, 0], [0, 1], [0, -1], [-1, 0]]) {
      window(x + dx * r, 14.6, dz * r, dx, dz, 0.5, 2)
      s.bar([x + dx * (r + 0.02), 11.6, dz * (r + 0.02)], [x + dx * (r + 0.1), 11.6, dz * (r + 0.1)], 1, '#f7f1df', 24)
      s.box(x + dx * (r + 0.13), 11.9, dz * (r + 0.13), 0.08, 0.7, 0.08, '#1b1b1b').box(x + dx * (r + 0.13) + (dz ? 0.22 : 0), 11.6, dz * (r + 0.13) + (dx ? 0.22 : 0), dz ? 0.5 : 0.08, 0.08, dx ? 0.5 : 0.08, '#1b1b1b')
    }
    const ring = (y, q) => ({ points: Array.from({ length: 16 }, (_, j) => [x + cos((-j / 16) * PI * 2) * q, y, sin((-j / 16) * PI * 2) * q]), colour: () => '#3d6a5c' })
    s.skin([ring(17.4, 3), ring(18.1, 2.5), ring(18.9, 2.1), ring(19.6, 2.5), ring(20.6, 2.75), ring(21.7, 2.2), ring(22.6, 1.1), ring(23.6, 0.5), ring(25.4, 0.14)])
    s.as = 2
    s.bar([x, 25.2, 0], [x, 27.6, 0], 0.07, '#d9b13b').box(x, 26.9, 0, 0.9, 0.1, 0.1, '#d9b13b')
    s.as = 0
    return
  }
  const u = L * 0.38, v = W * 0.32, top = ridge + 0.95
  s.box(u, (top + ridge - v * slope) / 2 - 0.3, v, 0.85, top - ridge + v * slope + 0.6, 0.75, '#c9bfae').box(u, top + 0.06, v, 1.1, 0.12, 1, '#5a5550')
  chimneys.push(new T.Vector3(u, top + 0.2, v).applyMatrix4(o.matrix))
  if (b.kind === 'hut') {
    // A terrace with tables, and a flag.
    for (const k of [-1, 0, 1]) {
      s.box(k * 3.6, 0.95, W + 4.2, 1.9, 0.07, 0.8, '#8a6a48')
      for (const q of [-0.65, 0.65]) s.box(k * 3.6, 0.6, W + 4.2 + q * 1.1, 1.9, 0.06, 0.3, '#8a6a48')
      s.box(k * 3.6, 0.5, W + 4.2, 0.12, 0.95, 0.6, '#5d3d24')
    }
    s.bar([-L - 2.5, 0, W + 3], [-L - 2.5, 7.4, W + 3], 0.06, '#d8dadb', 6, 0.04)
    s.box(-L - 1.75, 6.8, W + 3, 1.5, 0.32, 0.03, '#d3222a').box(-L - 1.75, 6.48, W + 3, 1.5, 0.32, 0.03, '#f7f4ec').box(-L - 1.75, 6.16, W + 3, 1.5, 0.32, 0.03, '#d3222a')
  }
}

function bridge(s, b, world) {
  const o = new T.Object3D(), H = b.half + 0.35
  s.at.identity()
  // Written in the bridge's own frame: u along it, v to its right.
  const at = (u, y, v) => [b.x + b.dx * u + b.dz * v, y, b.z + b.dz * u - b.dx * v]
  const n = 26, wood = '#5d4330', dark = '#3c2c20'
  for (let i = 0; i < n; i++) {
    const u0 = mix(-b.reach, b.reach, i / n), u1 = mix(-b.reach, b.reach, (i + 1) / n), a = b.deck(u0), c = b.deck(u1)
    for (const e of [-1, 1]) {
      s.quad(at(u0, a - 1.3, e * H), at(u1, c - 1.3, e * H), at(u1, c + 0.2, e * H), at(u0, a + 0.2, e * H), wood)
      s.quad(at(u0, a + 0.2, e * H), at(u1, c + 0.2, e * H), at(u1, c + 0.2, e * (H - 0.35)), at(u0, a + 0.2, e * (H - 0.35)), wood)
      for (const [h, r] of [[1.25, 0.075], [0.75, 0.05]]) s.bar(at(u0, a + h, e * (H - 0.15)), at(u1, c + h, e * (H - 0.15)), r, wood)
      s.bar(at(u0, a - 0.9, e * (H + 0.05)), at(u0, a + 1.32, e * (H - 0.15)), 0.1, dark)
    }
    s.quad(at(u0, a - 0.35, -H), at(u1, c - 0.35, -H), at(u1, c - 0.35, H), at(u0, a - 0.35, H), dark)
    for (const v of [-3.6, 0, 3.6]) s.bar(at(u0, a - 0.75, v), at(u1, c - 0.75, v), 0.3, wood, 4)
  }
  // Stone piers with struts spreading from them.
  for (const u of [-(b.reach - 15), b.reach - 15]) {
    for (const v of [-4.6, 4.6]) {
      const [x, , z] = at(u, 0, v), y0 = world.ground(x, z) - 1.5, y1 = b.deck(u) - 1.3
      s.bar([x, y0, z], [x, y1, z], 0.95, '#7e7a75', 8, 0.7)
      for (const e of [-9, 9]) s.bar(at(u, mix(y0, y1, 0.5), v), at(u + e, b.deck(u + e) - 1, v), 0.2, wood)
    }
    s.bar(at(u, b.deck(u) - 1.4, -6), at(u, b.deck(u) - 1.4, 6), 0.4, dark, 6)
  }
}

function parkRail(s, r) {
  s.at.identity()
  const p = (q, dy = 0, off = 0) => [r.x0 + r.dx * q + r.dz * off, railY(r, clamp(q, 0, r.len)) + dy, r.z0 + r.dz * q - r.dx * off], n = r.arch ? 12 : 4, w = r.width / 2
  for (let i = 0; i < n; i++) {
    const a = (i / n) * r.len, b = ((i + 1) / n) * r.len
    if (r.kind === 'box') {
      s.quad(p(a, -0.01, -w), p(b, -0.01, -w), p(b, -0.01, w), p(a, -0.01, w), '#e9edf0')
      for (const e of [-1, 1]) {
        s.quad(p(a, -0.4, e * w), p(b, -0.4, e * w), p(b, -0.03, e * w), p(a, -0.03, e * w), r.colour)
        s.bar(p(a, -0.03, e * w), p(b, -0.03, e * w), 0.035, '#9aa3a6')
      }
    } else s.bar(p(a, -0.07), p(b, -0.07), 0.08, r.colour, 8)
  }
  for (const q of [0.12, 0.5, 0.88]) for (const e of [-1, 1]) {
    const [x, y, z] = p(q * r.len, -0.1, e * max(0.05, w - 0.08))
    s.bar([x, y - r.h - 0.9 - r.arch, z], [x, y, z], 0.045, '#3a4147')
  }
}

// ---- Signs: one picture holds the text of them all ----
class Signs {
  // `pixels`: across the picture. Places on it are counted as if there were 2048.
  constructor(pixels) {
    this.canvas = document.createElement('canvas')
    this.canvas.width = this.canvas.height = pixels
    this.g = this.canvas.getContext('2d')
    this.g.scale(pixels / 2048, pixels / 2048)
    this.x = this.y = this.row = 4
    this.row = 0
    this.pos = []
    this.nor = []
    this.uv = []
    this.known = new Map()
  }
  picture(key, w, h, paint) {
    if (this.known.has(key)) return this.known.get(key)
    if (this.x + w + 4 > 2048) {
      this.x = 4
      this.y += this.row + 4
      this.row = 0
    }
    const { g } = this
    g.save()
    g.translate(this.x, this.y)
    g.beginPath()
    g.rect(0, 0, w, h)
    g.clip()
    paint(g, w, h)
    g.restore()
    const r = [this.x / 2048, 1 - (this.y + h) / 2048, (this.x + w) / 2048, 1 - this.y / 2048]
    this.x += w + 4
    this.row = max(this.row, h)
    this.known.set(key, r)
    return r
  }
  // A board, w by h metres, centred at (x, y, z) and facing (nx, nz).
  board([u0, v0, u1, v1], x, y, z, nx, nz, w, h) {
    const rx = nz * w / 2, rz = -nx * w / 2, a = [x - rx, y - h / 2, z - rz], b = [x + rx, y - h / 2, z + rz], c = [x + rx, y + h / 2, z + rz], d = [x - rx, y + h / 2, z - rz]
    for (const [p, u, v] of [[a, u0, v0], [b, u1, v0], [c, u1, v1], [a, u0, v0], [c, u1, v1], [d, u0, v1]]) {
      this.pos.push(...p)
      this.nor.push(nx, 0, nz)
      this.uv.push(u, v)
    }
  }
  mesh() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nor, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    const t = new T.CanvasTexture(this.canvas)
    t.anisotropy = 4
    // The card has it: give the memory back.
    t.onUpdate = () => {
      t.onUpdate = null
      t.source.data = null
      this.canvas.width = this.canvas.height = 0
    }
    return new T.Mesh(g, new T.ShaderMaterial({
      uniforms: { ...U, uSigns: { value: t } }, side: T.DoubleSide,
      vertexShader: COMMON + 'varying vec2 vUv; varying vec3 vPos, vN; void main() { vUv = uv; vPos = position; vN = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: COMMON + SHADOW + 'uniform sampler2D uSigns; varying vec2 vUv; varying vec3 vPos, vN; void main() { vec4 t = texture2D(uSigns, vUv); if (t.a < 0.5) discard; vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0); vec3 c = pow(t.rgb, vec3(2.2)); if (!gl_FrontFacing) c = vec3(0.32, 0.34, 0.36); gl_FragColor = vec4(haze(solidLight(c, n, sunlight(vPos, n), 1.0) + c * (lampLight(vPos, n) + uNight * 0.12), vPos), AWAY(vPos)); }',
    }))
  }
}

const LOT = 50 // m, buildings are drawn in squares of this size
const FONT = 'Barlow, "Arial Narrow", Arial, sans-serif'

export class Props {
  constructor(world, stage, fixtures) {
    this.world = world
    this.stage = stage
    this.fixtures = fixtures
    this.chimneys = []
    const rnd = random(12), paint = solidMaterial({ shine: 0.08, double: true }), depth = depthMaterial(), white = snowMaterial(), snow = new Map()
    const place = (cells, reach, near = true, material = paint) => {
      for (const { m, range, broad } of cells.meshes(material)) stage.scene.add(fixtures.add(stage.cast(m, depth, near ? depth : null, broad), reach, range))
    }
    const houses = new SolidCells(LOT)
    for (const b of world.buildings) {
      const key = floor(b.x / LOT) + ',' + floor(b.z / LOT)
      if (!snow.has(key)) snow.set(key, new Blankets(white))
      house(houses.at(b.x, b.z), snow.get(key), b, rnd, this.chimneys)
    }
    for (const b of world.bridges) bridge(houses.at(b.x, b.z), b, world)
    for (const r of world.rails) parkRail(houses.at(r.x0, r.z0), r)
    this.#square(houses.at(HOME.x, HOME.z))
    place(houses, 5000)
    for (const s of snow.values()) {
      const { m, range } = s.mesh()
      stage.scene.add(fixtures.add(stage.cast(m, depth, depth), 5000, range))
    }
    // Markers along the pistes, poles by the drops, posts of the strings of lights.
    const poles = new SolidCells(240), signs = (this.signs = new Signs(stage.quality.lite ? 1024 : 2048))
    this.#poles(poles, signs)
    this.#lamps(poles, stage)
    place(poles, 1500, false)
    stage.scene.add(signs.mesh())
    this.#rocks(stage, depth)
    this.#bells(stage, depth)
  }

  // The finish arch, banners and a map board between the piste and the gondolas.
  #square(s) {
    const { x, z } = HOME, y = this.world.ground(x, z)
    s.at.identity()
    const R = 9, pts = Array.from({ length: 19 }, (_, i) => [x + R * cos((i / 18) * PI) * 1.12, y - 0.4 + 6.6 * sin((i / 18) * PI) ** 0.75, z])
    for (let i = 1; i < pts.length; i++) s.bar(pts[i - 1], pts[i], 0.85, i % 4 < 2 ? '#d3222a' : '#f4f1ea', 12).ball(...pts[i], 0.85, i % 4 < 2 ? '#d3222a' : '#f4f1ea', [1, 1, 1], 10)
    this.arch = { x, y: y + 5, z }
    for (let k = 0; k < 10; k++) {
      const a = x + (k % 2 ? 1 : -1) * (15 + floor(k / 2) * 5), c = z + 16 + floor(k / 2) * 9, g = this.world.ground(a, c), hue = ['#d3222a', '#f2b61f', '#1c6fc4', '#2a9d62', '#e2571f'][floor(k / 2)]
      s.bar([a, g - 0.5, c], [a, g + 5.6, c], 0.05, '#d8dadb', 6).box(a + 0.45, g + 3.9, c, 0.85, 3.2, 0.03, hue)
    }
    // Skis stuck in the snow, and racks, outside the huts.
    for (const [cx, cz] of [[-30, 49], [118, 40], [24, 34], [-74, 34]])
      for (let k = 0; k < 9; k++) {
        const a = cx + k * 0.55 - 2.4 + hash(k, cx) * 0.2, g = this.world.ground(a, cz)
        for (const e of [-0.06, 0.06]) s.box(a + e, g + 0.75, cz + e, 0.08, 1.75, 0.025, ['#d3222a', '#1c6fc4', '#f2b61f', '#222831', '#2a9d62'][k % 5], [0.1, 0, e])
      }
  }

  #poles(cells, signs) {
    const w = this.world
    const disc = (r) => signs.picture('disc' + (r.n || r.name), 128, 128, (g) => {
      g.fillStyle = '#fff'
      g.beginPath()
      g.arc(64, 64, 63, 0, 7)
      g.fill()
      g.fillStyle = PISTE[r.colour]
      g.beginPath()
      g.arc(64, 64, 55, 0, 7)
      g.fill()
      g.fillStyle = '#fff'
      g.font = '600 74px ' + FONT
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(r.n ?? '↔', 64, 70)
    })
    const plate = (key, text, colour, sub) => signs.picture(key, 400, 92, (g, W, H) => {
      g.fillStyle = colour
      g.beginPath()
      g.moveTo(0, 0)
      g.lineTo(W - 34, 0)
      g.lineTo(W, H / 2)
      g.lineTo(W - 34, H)
      g.lineTo(0, H)
      g.fill()
      g.strokeStyle = '#fff'
      g.lineWidth = 5
      g.strokeRect(-9, 6, W - 40, H - 12)
      g.fillStyle = '#fff'
      g.textBaseline = 'middle'
      g.textAlign = 'left'
      let size = 50
      do g.font = `600 ${size--}px ${FONT}`
      while (g.measureText(text).width > W - 64 && size > 16)
      g.fillText(text, 18, sub ? 36 : 49)
      if (sub) {
        g.font = '600 22px ' + FONT
        g.fillText(sub, 19, 74)
      }
    })
    const clearing = (x, z) => w.sample(w.edge, x, z) > 0.6 && !w.deck(x, z, 1e4)
    // Poles down both sides; the ones on the right have orange tops, so you can tell in a white-out.
    for (const run of w.pistes) {
      const colour = PISTE[run.colour]
      for (let s = 24, k = 0; s < run.length - 20; s += 46, k++) {
        const p = w.onRun(run, s), l = hypot(p.dx, p.dz) || 1, nx = -p.dz / l, nz = p.dx / l
        for (const e of [-1, 1]) {
          const x = p.x + nx * e * (p.w + 1.8), z = p.z + nz * e * (p.w + 1.8)
          if (!clearing(x, z)) continue
          const y = w.ground(x, z), c = cells.at(x, z)
          c.bar([x, y - 0.4, z], [x, y + 1.75, z], 0.035, colour, 5)
          c.bar([x, y + 1.75, z], [x, y + 2.05, z], 0.042, e > 0 ? '#ff6a13' : colour, 5)
          // Every fifth has the run's number.
          if (k % 5 === 2 && e > 0 && !run.link) {
            const d = disc(run), ux = -p.dx / l, uz = -p.dz / l
            c.bar([x, y, z], [x, y + 2.9, z], 0.045, '#5d4330', 6)
            signs.board(d, x + ux * 0.07, y + 2.6, z + uz * 0.07, ux, uz, 0.78, 0.78)
          }
        }
      }
      // Yellow and black poles where the ground falls away.
      for (const [from, to, side] of run.drops || [])
        for (let s = from + 10; s < to - 10; s += 13) {
          const p = w.onRun(run, s), l = hypot(p.dx, p.dz) || 1, x = p.x - (p.dz / l) * side * (p.w + 1), z = p.z + (p.dx / l) * side * (p.w + 1)
          if (w.sample(w.edge, x, z) < 0.2) continue
          const y = w.ground(x, z), c = cells.at(x, z)
          for (let q = 0; q < 6; q++) c.bar([x, y - 0.3 + q * 0.4, z], [x, y + 0.1 + q * 0.4, z], 0.05, q % 2 ? '#1a1a1a' : '#ffc400', 6)
        }
      // The name at the top, on both sides of the start.
      const start = run.link ? 10 : 34, p = w.onRun(run, start), l = hypot(p.dx, p.dz) || 1, ux = -p.dx / l, uz = -p.dz / l
      for (const e of [1, -1]) {
        const x = p.x - (p.dz / l) * e * (p.w + 2.6), z = p.z + (p.dx / l) * e * (p.w + 2.6)
        if (!clearing(x, z)) continue
        const y = w.ground(x, z)
        cells.at(x, z).bar([x, y - 0.5, z], [x, y + 3.1, z], 0.07, '#5d4330', 6)
        signs.board(plate('p' + run.name, (run.n ? run.n + '  ' : '') + run.name, colour, run.link ? 'Traverse' : `${(run.length / 1000).toFixed(1)} km · ${Math.round(run.drop)} m`), x + ux * 0.1, y + 2.6, z + uz * 0.1, ux, uz, 2.3, 0.53)
      }
    }
    // Forest trails: carved wooden boards.
    for (const t of w.trails) {
      const p = t.pts[3], q = t.pts[5], l = hypot(q.x - p.x, q.z - p.z), dx = (q.x - p.x) / l, dz = (q.z - p.z) / l, x = p.x - dz * 5.5, z = p.z + dx * 5.5, y = w.ground(x, z)
      const c = cells.at(x, z)
      for (const e of [-0.9, 0.9]) c.bar([x - dz * e, y - 0.4, z + dx * e], [x - dz * e, y + 2.2, z + dx * e], 0.09, '#4d3826', 6)
      signs.board(signs.picture('t' + t.name, 380, 92, (g, W, H) => {
        g.fillStyle = '#6e4d30'
        g.fillRect(0, 0, W, H)
        g.fillStyle = '#5b3e26'
        for (let k = 0; k < 14; k++) g.fillRect(0, k * 7 + 2, W, 1 + (k % 3))
        g.fillStyle = '#ffe9b8'
        g.font = '600 46px ' + FONT
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(t.name, W / 2, H / 2 + 3)
      }), x - dx * 0.12, y + 1.85, z - dz * 0.12, -dx, -dz, 2.4, 0.58)
    }
    // Lift names on the roof of each station: outside, and at the top also towards the people coming up.
    for (const line of w.lines) for (const [end, f] of line.drag ? [[0, -1], [1, 1]] : [[0, -1], [1, 1], [1, -1]]) {
      const t = line.towers.at(-end), out = f * (line.drag ? 1.29 : 10.2), x = t.x + line.dx * out, z = t.z + line.dz * out
      signs.board(signs.picture('l' + line.name, 420, 92, (g, W, H) => {
        g.fillStyle = line.kind === 'gondola' ? '#b3161f' : '#1d3e5c'
        g.fillRect(0, 0, W, H)
        g.fillStyle = '#fff'
        g.font = '600 56px ' + FONT
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(line.name, W / 2, H / 2 + 4)
      }), x, t.top + (line.drag ? 0.35 : 1.6), z, line.dx * f, line.dz * f, line.drag ? 2 : 6, line.drag ? 0.44 : 1.3)
    }
    // The finish.
    signs.board(signs.picture('ziel', 420, 110, (g, W, H) => {
      g.fillStyle = '#14304d'
      g.fillRect(0, 0, W, H)
      g.fillStyle = '#fff'
      g.font = 'italic 800 80px Peak, ' + FONT
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText('LAUFTAL', W / 2, H / 2 + 5)
    }), HOME.x, this.arch.y - 0.3, HOME.z - 1, 0, -1, 6.6, 1.72)
    signs.board(signs.known.get('ziel'), HOME.x, this.arch.y - 0.3, HOME.z + 1, 0, 1, 6.6, 1.72)
  }

  #lamps(cells, stage) {
    const w = this.world, at = [], look = []
    const lamp = (x, y, z, size, r, g, b) => {
      at.push(x, y, z)
      look.push(r, g, b, size)
    }
    const posts = new Set()
    let n = 0
    for (const [a, b] of w.strings) {
      const d = hypot(b.x - a.x, b.y - a.y, b.z - a.z), sag = 0.05 * d, p = (t) => [mix(a.x, b.x, t), mix(a.y, b.y, t) - 4 * sag * t * (1 - t), mix(a.z, b.z, t)], c = cells.at(a.x, a.z)
      for (let k = 0; k < 5; k++) c.bar(p(k / 5), p((k + 1) / 5), 0.014, '#20262a', 3)
      const m = Math.round(d / 2.3)
      for (let k = 0; k < m; k++) {
        const [x, y, z] = p((k + 0.5) / m), warm = n++ % 9
        lamp(x, y - 0.12, z, 0.21, 1, warm === 4 ? 0.42 : 0.62, warm === 4 ? 0.12 : 0.24)
      }
      for (const q of [a, b]) if (!q.tree && !posts.has(q)) {
        posts.add(q)
        cells.at(q.x, q.z).bar([q.x, q.ground - 0.5, q.z], [q.x, q.y + 0.1, q.z], 0.07, '#5d4330', 6, 0.05)
      }
    }
    for (const m of w.masts) {
      const c = cells.at(m.x, m.z), top = m.y + m.h
      c.bar([m.x, m.y - 0.6, m.z], [m.x, top, m.z], 0.13, '#8b959b', 8, 0.08)
      c.box(m.x + m.nx * 0.5, top, m.z + m.nz * 0.5, 0.9, 0.12, 0.9, '#8b959b')
      c.as = 3
      for (const e of [-0.45, 0.45]) {
        c.box(m.x + m.nx * 0.8 - m.nz * e, top - 0.15, m.z + m.nz * 0.8 + m.nx * e, 0.5, 0.36, 0.5, '#dfe9f2', [0, atan2(m.nx, m.nz), 0])
        lamp(m.x + m.nx * 0.95 - m.nz * e, top - 0.2, m.z + m.nz * 0.95 + m.nx * e, 0.5, 0.85, 0.95, 1.15)
      }
      c.as = 0
    }
    for (const l of w.lines) for (const t of l.towers) if (t.end && !l.drag) for (const e of [-1, 1]) lamp(t.x + l.dz * e * 4, t.top + 0.2, t.z - l.dx * e * 4, 0.4, 1.1, 0.85, 0.55)
    for (const b of w.buildings) lamp(b.x + cos(b.turn) * (b.l + 1.1), b.y + 2.7, b.z - sin(b.turn) * (b.l + 1.1), 0.25, 1, 0.6, 0.26)
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(at, 3))
    g.setAttribute('aLook', new T.Float32BufferAttribute(look, 4))
    this.lit = new Nearby(g.attributes.position.array)
    g.setIndex(new T.BufferAttribute(this.lit.list, 1).setUsage(T.DynamicDrawUsage))
    // A bulb with its halo; far away it is still a spark.
    this.lights = new T.Points(g, new T.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
      vertexShader: COMMON + `attribute vec4 aLook; varying vec4 vC; varying float vCore; void main() { vec4 p = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; float d = max(-p.z, 0.1);
        if (uNight < ${DUSK} && d > ${BY_DAY}.0) { ${HIDE} return; }
        float halo = mix(1.0, 9.0, uNight), want = aLook.w * halo / (uPixel * d), size = max(want, mix(0.0, 2.2, uNight));
        gl_PointSize = clamp(size, 0.0, 420.0); vC = vec4(aLook.rgb, min(1.0, want * want / (size * size) * 6.0) * exp(-d * (uFog * 0.35 + uSnowfall * 0.004)) * (1.0 - smoothstep(1500.0, 5200.0, d) * 0.75));
        vCore = halo; }`,
      fragmentShader: COMMON + `varying vec4 vC; varying float vCore; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float core = (1.0 - smoothstep(1.0 / vCore - 0.04, 1.0 / vCore + 0.06, r));
        float halo = pow(max(0.0, 1.0 - r), 2.6) * 0.62 * (1.0 + 2.0 * uSnowfall); vec3 lit = vC.rgb * (core * 9.0 + halo) * uNight * vC.a; vec3 day = vec3(0.75, 0.68, 0.5) * (uFill + uSunColor * 0.3) * core * (1.0 - uNight);
        gl_FragColor = vec4(lit + day, core * (1.0 - uNight)); }`,
    }))
    this.lights.frustumCulled = false
    this.lights.renderOrder = 6
    stage.scene.add(this.lights)
  }

  #rocks(stage, depth) {
    // Each shape twice: with fewer faces for further off.
    const [shapes, plain] = [3, 1].map((faces) => [0, 1, 2, 3].map((k) => {
      const g = new T.IcosahedronGeometry(1, faces), p = g.attributes.position, v = new T.Vector3()
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i)
        // Broken along a few planes, then roughened.
        let r = 1.25
        for (let q = 0; q < 11; q++) {
          const a = hash(q, k, 5) * 6.28, y = hash(q, k, 6) * 1.7 - 0.7, c = sqrt(max(0, 1 - min(1, y * y))), d = v.x * cos(a) * c + v.y * y + v.z * sin(a) * c
          if (d > 0.05) r = min(r, (0.72 + 0.3 * hash(q, k, 7)) / d)
        }
        r *= 1 + 0.05 * noise(v.x * 5 + k * 9, v.z * 5 + v.y * 6)
        p.setXYZ(i, v.x * r, v.y * r * 0.82, v.z * r)
      }
      g.computeVertexNormals()
      const n = p.count, colour = new Float32Array(n * 4)
      for (let i = 0; i < n; i++) {
        const t = 0.2 + 0.14 * (0.5 + 0.5 * noise(p.getX(i) * 2.2 + 40, p.getY(i) * 5 + p.getZ(i) * 2)) + 0.04 * hash(i, k)
        colour.set([sqrt(t * 1.02), sqrt(t), sqrt(t * 1.03)], i * 4)
      }
      g.setAttribute('aPaint', new T.BufferAttribute(colour, 4))
      return g
    }))
    const cells = new Map(), o = new T.Object3D(), material = solidMaterial({ cap: 1.6, shine: 0.05 })
    for (const r of this.world.rocks) {
      const i = floor(r.x / 250), j = floor(r.z / 250), key = i + ',' + j
      if (!cells.has(key)) cells.set(key, { i, j, list: [] })
      cells.get(key).list.push(r)
    }
    for (const { i, j, list } of cells.values()) {
      const k = ((i * 3 + j * 5) % 4 + 4) % 4, m = new T.InstancedMesh(shapes[k], material, list.length)
      list.forEach((r, k) => {
        o.position.set(r.x, r.y + r.r * 0.12, r.z)
        o.rotation.set(0.3 * (r.seed - 0.5), r.spin, 0.3 * (hash(k, i) - 0.5))
        o.scale.setScalar(r.r)
        o.updateMatrix()
        m.setMatrixAt(k, o.matrix)
      })
      m.computeBoundingSphere()
      m.matrixAutoUpdate = false
      stage.scene.add(this.fixtures.add(stage.cast(m, depth, depth), 1300, null, (d) => (m.geometry = d < 60 ? shapes[k] : plain[k])))
    }
  }

  #bells(stage, depth) {
    const s = new Solids()
    s.as = 2
    s.bar([0, -0.34, 0], [0, 0.12, 0], 0.34, '#f0b429', 14, 0.2).ball(0, 0.12, 0, 0.2, '#f0b429', [1, 0.6, 1], 12).bar([0, -0.36, 0], [0, -0.3, 0], 0.37, '#ffd76a', 14)
    s.ball(0, -0.4, 0, 0.09, '#8a5a12')
    s.as = 0
    s.box(0, 0.34, 0, 0.5, 0.26, 0.07, '#c8202a').box(0, 0.34, 0, 0.18, 0.2, 0.09, '#fff4e0')
    const g = s.geometry(), m = solidMaterial({ shine: 0.6, cap: 0 })
    this.bells = this.world.bells.map((b) => {
      const mesh = new T.Mesh(g, m)
      mesh.position.set(b.x, b.y + 1.35, b.z)
      mesh.scale.setScalar(1.35)
      stage.scene.add(stage.cast(mesh, depth, null))
      stage.moving.push(mesh)
      return { ...b, mesh, got: false }
    })
  }

  update(dt, camera, time) {
    const eye = camera.position, e = camera.projectionMatrix.elements, { lit, lights } = this
    // By day only the lamps close by show. That is a depth, so towards the corners they are further off.
    if (lit.look(eye, U.uNight.value < DUSK ? BY_DAY * hypot(1, 1 / e[0], 1 / e[5]) + 10 : Infinity)) {
      const { index } = lights.geometry
      index.clearUpdateRanges()
      index.addUpdateRange(0, lit.n)
      index.needsUpdate = true
    }
    lights.geometry.setDrawRange(0, lit.n)
    lights.visible = lit.n > 0
    for (const b of this.bells) {
      b.mesh.visible = !b.got && hypot(b.x - eye.x, b.z - eye.z) < 700
      b.mesh.rotation.y = time * 1.6 + b.id
      b.mesh.position.y = b.y + 1.35 + 0.14 * sin(time * 2.2 + b.id)
    }
  }
}
