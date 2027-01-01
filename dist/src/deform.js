// Snow that keeps the shape of whatever went through it. Skis, falls and landings are stamped into
// two maps: a fine one around the player (2 to 3 cm) that really moves the surface, and a wide one for the
// tracks you see from the lift. Both wrap round, so nothing has to be copied as you move.
import * as T from 'three'
import { SNOW_DATA } from './terrain.js'
import { paste } from './light.js'
import { Unsettled } from './settle.js'
import { Past, Traffic } from './tracks.js'
import { min, max, floor } from './math.js'

const LIMIT = 400
// Snow lighter than this falls back into a hole. Denser snow stands (see `soft` in the stamps).
const LOOSE = 0.66
export const NEAR = 32 // m across; has to divide 64, see vLocal in terrain.js
export class Map2 {
  // `format`: with only the red channel it keeps the depth, and nothing of heaps, edges and loose snow.
  constructor(renderer, size, pixels, format = T.RGBAFormat) {
    this.renderer = renderer
    this.size = size
    this.pixels = pixels
    this.x = this.z = null
    this.target = new T.WebGLRenderTarget(pixels, pixels, { format, type: T.HalfFloatType, depthBuffer: false, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, minFilter: T.LinearFilter, magFilter: T.LinearFilter })
    this.ends = new T.InstancedBufferAttribute(new Float32Array(LIMIT * 4), 4)
    this.shape = new T.InstancedBufferAttribute(new Float32Array(LIMIT * 4), 4)
    this.light = new T.InstancedBufferAttribute(new Float32Array(LIMIT), 1)
    const g = new T.InstancedBufferGeometry()
    g.setAttribute('aLight', this.light)
    g.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.setAttribute('aEnds', this.ends)
    g.setAttribute('aShape', this.shape)
    const common = { depthTest: false, depthWrite: false, transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, side: T.DoubleSide }
    this.stamps = new T.Mesh(g, new T.ShaderMaterial({
      ...common,
      blendEquation: T.MaxEquation,
      uniforms: { uSize: { value: size } },
      vertexShader: /* glsl */ `
        attribute vec4 aEnds, aShape; attribute float aLight; uniform float uSize; varying vec2 vP, vAt; varying vec4 vShape; varying float vLen, vLight;
        void main() {
          vec2 a = aEnds.xy, d = aEnds.zw - a; float l = length(d); vec2 u = l > 1e-4 ? d / l : vec2(1.0, 0.0), n = vec2(-u.y, u.x);
          float r = aShape.x * 2.6 + 0.12;
          vP = vec2(position.x < 0.0 ? -r : l + r, position.y * r); vShape = aShape; vLen = l; vLight = aLight;
          vAt = a + u * vP.x + n * vP.y;
          gl_Position = vec4(vAt / uSize * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp float; varying vec2 vP, vAt; varying vec4 vShape; varying float vLen, vLight;
        float h(vec2 p) { p = fract(mod(p, 512.0) * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.y * 7.13); }
        float lumps(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + 1.0), f.x), f.y); }
        void main() {
          float w = vShape.x, along = clamp(vP.x, 0.0, vLen), d = length(vec2(vP.x - along, vP.y)), side = sign(vP.y) * sign(vShape.w + 1e-6);
          // Most snow keeps an almost upright edge. Only in light powder the hole is a funnel that falls in.
          float deep = smoothstep(0.06, 0.14, vShape.y), soft = deep * smoothstep(${LOOSE}, 0.92, vLight), firm = deep * (1.0 - soft);
          float ragged = w * (1.0 + firm * 0.3 * (lumps(vAt * 5.0) - 0.5)); // a cut through snow is never quite straight
          float dug = vShape.y * (1.0 - smoothstep(mix(w * 0.62, max(ragged - 0.035, 0.0), firm) * (1.0 - 0.76 * soft), mix(w * 1.15, ragged + 0.015, firm) * (1.0 + 0.5 * soft), d));
          // A ski on its edge cuts a steep wall on the inside of the turn. The floor climbs towards the
          // outside, where the snow is thrown up in crumbs.
          float turn = min(abs(vShape.w), 1.0), out1 = vP.y * sign(vShape.w + 1e-6) / w;
          dug *= 1.0 - mix(0.55, 0.25, firm) * turn * (1.0 - soft) * smoothstep(-0.5, 1.0, out1);
          float crumbs = lumps(vAt * 8.0) * 0.55 + lumps(vAt * 19.0) * 0.45;
          float on = step(0.0, vP.x) * step(vP.x, vLen);
          // Pressed snow rises in smooth shoulders, with just a few crumbs on them.
          float pressed = (1.0 - smoothstep(0.03, 0.07, vShape.y)) * 0.75, loose = mix(0.3 + 1.7 * crumbs * crumbs * (1.0 + turn), 0.95, pressed);
          float heap = abs(vShape.z) * on * smoothstep(w * 0.9, w * 1.35, d) * (1.0 - smoothstep(w * 1.4, w * 2.5 + 0.1, d)) * (abs(vShape.w) > 0.01 ? 0.2 + 0.8 * step(0.0, side) : 1.0) * loose;
          // Along both top edges of a deep cut lie the crumbs and broken lumps that were pushed out of it.
          if (firm > 0.0) {
            float from = d - ragged, clod = smoothstep(0.38, 0.7, lumps(vAt * 6.5 + 3.0)) * 0.6 + smoothstep(0.45, 0.72, lumps(vAt * 15.0)) * 0.4;
            float rim = smoothstep(-0.01, 0.025, from) * (1.0 - smoothstep(0.05, 0.16 + 0.22 * clod + 0.2 * turn * step(0.0, side), from));
            heap = max(heap * (1.0 - firm), firm * on * rim * (0.02 + 0.13 * clod) * (0.75 + 0.6 * turn * side));
          }
          gl_FragColor = vec4(dug, heap, (1.0 - smoothstep(w * 0.7, w * 1.3, d)) * min(1.0, 0.35 + abs(vShape.w)), soft * step(d, w * 2.4));
        }`,
    }))
    this.stamps.frustumCulled = false
    this.wash = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
      ...common,
      blendEquation: T.ReverseSubtractEquation,
      uniforms: { uLess: { value: new T.Vector3() } },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'precision highp float; uniform vec3 uLess; void main() { gl_FragColor = vec4(uLess, 0.0); }',
    }))
    this.wash.frustumCulled = false
    this.camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
    this.count = 0
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0, 0)
    renderer.clear(true, false, false)
    renderer.setRenderTarget(null)
  }

  // Clear the strips that have just come round to the other side. `load(x0, z0, x1, z1, put)` then
  // draws what is known to lie there, with put(ax, az, bx, bz, width, depth, heap, side, light).
  centre(x, z, load) {
    const step = this.size / 16, cx = Math.round(x / step) * step, cz = Math.round(z / step) * step
    if (cx === this.x && cz === this.z) return
    this.draw(0) // what is waiting goes by the old place
    const r = this.renderer, S = this.size, P = this.pixels
    r.setClearColor(0, 0)
    const wipe = (x0, z0, w, h) => {
      for (let i = floor(x0 / S); i * S < x0 + w; i++)
        for (let j = floor(z0 / S); j * S < z0 + h; j++) {
          const a = max(x0, i * S) - i * S, b = min(x0 + w, (i + 1) * S) - i * S, c = max(z0, j * S) - j * S, d = min(z0 + h, (j + 1) * S) - j * S
          if (b <= a || d <= c) continue
          this.target.scissor.set((a / S) * P, (c / S) * P, ((b - a) / S) * P, ((d - c) / S) * P)
          r.setRenderTarget(this.target)
          r.clear(true, false, false)
          this.wiped?.(a, c, b, d)
          if (!load) continue
          const ox = i * S, oz = j * S
          load(ox + a, oz + c, ox + b, oz + d, (ax, az, bx, bz, ...shape) => {
            if (this.count === LIMIT) this.draw(0)
            this.#put(ax - ox, az - oz, bx - ox, bz - oz, ...shape)
          })
          this.draw(0)
        }
    }
    this.target.scissorTest = true
    const dx = cx - this.x, dz = cz - this.z, h = S / 2
    if (this.x === null || Math.abs(dx) >= S || Math.abs(dz) >= S) wipe(cx - h, cz - h, S, S)
    else {
      if (dx) wipe(dx > 0 ? this.x + h : cx - h, cz - h, Math.abs(dx), S)
      if (dz) wipe(cx - h, dz > 0 ? this.z + h : cz - h, S, Math.abs(dz))
    }
    this.target.scissorTest = false
    this.x = cx
    this.z = cz
  }

  #put(ax, az, bx, bz, width, depth, heap, side, light) {
    this.ends.setXYZW(this.count, ax, az, bx, bz)
    this.light.setX(this.count, light)
    this.shape.setXYZW(this.count++, width, depth, heap, side)
  }

  // Tells whether it falls on the map.
  add(ax, az, bx, bz, width, depth, heap, side, light) {
    const S = this.size, r = width * 2.6 + 0.12, h = S / 2 - r
    if (Math.abs(ax - this.x) > h || Math.abs(az - this.z) > h) return false
    const ox = floor(min(ax, bx) / S) * S, oz = floor(min(az, bz) / S) * S
    // Near a border of the map, the other side gets a copy.
    const xs = [0], zs = [0]
    if (min(ax, bx) - r < ox) xs.push(S)
    if (max(ax, bx) + r > ox + S) xs.push(-S)
    if (min(az, bz) - r < oz) zs.push(S)
    if (max(az, bz) + r > oz + S) zs.push(-S)
    for (const x of xs)
      for (const z of zs) {
        if (this.count >= LIMIT) return true
        this.#put(ax - ox + x, az - oz + z, bx - ox + x, bz - oz + z, width, depth, heap, side, light)
      }
    return true
  }

  draw(less) {
    const r = this.renderer
    if (less) {
      this.wash.material.uniforms.uLess.value.set(less, less, less * 5)
      r.setRenderTarget(this.target)
      r.render(this.wash, this.camera)
    }
    if (!this.count) return
    for (const a of [this.light, this.ends, this.shape]) {
      a.clearUpdateRanges()
      a.addUpdateRange(0, this.count * a.itemSize)
      a.needsUpdate = true
    }
    this.stamps.geometry.instanceCount = this.count
    r.setRenderTarget(this.target)
    r.render(this.stamps, this.camera)
    this.count = 0
  }
}

// Loose powder can't stand up in walls. Behind the skier the sides slide in and the trench closes until
// little more than a dimpled line is left. Only a patch round and behind them is worked on, and of that
// only where something went through: copied out, settled, and put back.
const PATCH = 14, REACH = 0.03125
// How far the snow beside a hole gives way (m). Copying one more piece costs a phone about as much
// as settling so many pixels.
const RIM = 0.5, CALL = 8192
class Slump {
  constructor(map) {
    this.map = map
    const n = (PATCH / map.size) * map.pixels
    this.target = new T.WebGLRenderTarget(n, n, { type: T.HalfFloatType, depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter })
    this.at = { value: new T.Vector2() } // south-west corner of the patch in the map, 0..1
    const flat = { depthTest: false, depthWrite: false, blending: T.NoBlending, side: T.DoubleSide }, g = new T.InstancedBufferGeometry()
    this.active = new Unsettled(map.size, PATCH, CALL / (map.pixels / map.size) ** 2)
    map.wiped = (...part) => this.active.wipe(...part)
    this.boxes = new T.InstancedBufferAttribute(new Float32Array((PATCH + 1) * 4), 4)
    g.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.setAttribute('aBox', this.boxes)
    this.settle = new T.Mesh(g, new T.ShaderMaterial({
      ...flat,
      uniforms: { uMap: { value: map.target.texture }, uAt: this.at, uPart: { value: n / map.pixels }, uStep: { value: REACH / map.size }, uTime: { value: 0.016 }, uMapSize: { value: map.size } },
      vertexShader: `attribute vec4 aBox; varying vec2 vUv; void main() { vUv = (aBox.xy + position.xy * aBox.zw) / ${PATCH}.0; gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        precision highp float; uniform sampler2D uMap; uniform vec2 uAt; uniform float uPart, uStep, uTime, uMapSize; varying vec2 vUv;
        float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float soft(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
        void main() {
          vec2 q = uAt + vUv * uPart; vec4 c = texture2D(uMap, q);
          vec4 a = texture2D(uMap, q + vec2(uStep, 0.0)), b = texture2D(uMap, q - vec2(uStep, 0.0)), d = texture2D(uMap, q + vec2(0.0, uStep)), e = texture2D(uMap, q - vec2(0.0, uStep));
          float loose = max(c.a, max(max(a.a, b.a), max(d.a, e.a)));
          if (loose < 0.02) { gl_FragColor = c; return; }
          // What stands steeper than snow can hold runs down to its neighbour.
          vec4 over = vec4(a.r, b.r, d.r, e.r) - c.r; const float HOLD = ${(0.55 * REACH).toFixed(5)};
          float move = dot(sign(over) * max(abs(over) - HOLD, 0.0), vec4(1.0));
          float r = c.r + move * 0.21 * loose;
          // And the whole of it fills up again. Snow falls in by the armful, so some places close before others.
          vec2 w = (q - floor(q)) * uMapSize;
          float lump = 0.5 * soft(w * 3.0) + 0.5 * soft(w * 8.0);
          float rest = 0.015 + 0.1 * lump * lump + 0.3 * (1.0 - min(1.0, loose * 1.25));
          r -= max(0.0, r - rest) * (1.0 - exp(-uTime * (2.2 + 8.0 * lump))) * loose;
          float g = mix(c.g, (a.g + b.g + d.g + e.g) * 0.25, 0.14 * loose) * (1.0 - 0.35 * uTime * loose);
          gl_FragColor = vec4(max(r, 0.0), g, mix(c.b, (a.b + b.b + d.b + e.b) * 0.25, 0.1 * loose), max(c.a, loose * 0.96 * step(0.02, move + r)));
        }`,
    }))
    this.settle.frustumCulled = false
    this.due = 0
  }
  // Put the pieces back. Where one hangs over a border of the map, it comes in again on the other side.
  #back(boxes, x0, z0) {
    const { map, target } = this, S = map.size, k = map.pixels / S
    for (const [i, j, w, h] of boxes)
      for (let x = i; x < i + w; ) {
        const x1 = (x0 + x) % S, wide = min(i + w - x, S - x1)
        for (let z = j; z < j + h; ) {
          const z1 = (z0 + z) % S, high = min(j + h - z, S - z1)
          paste(map.renderer, target, map.target, x1 * k, z1 * k, wide * k, high * k, x * k, z * k)
          z += high
        }
        x += wide
      }
  }
  run(x, z, dt) {
    const { map, active } = this, r = map.renderer, k = map.pixels / map.size, whole = (v) => {
      const at = (Math.round((v - PATCH / 2) * k) / k) % map.size
      return at < 0 ? at + map.size : at
    }
    // The same speed at any frame rate.
    this.due = min(this.due + dt * 60, 2.5)
    const steps = floor(this.due), x0 = whole(x), z0 = whole(z)
    this.due -= steps
    const boxes = steps ? active.take(x0, z0, steps) : []
    if (!boxes.length) return
    boxes.forEach((b, i) => this.boxes.setXYZW(i, ...b))
    this.boxes.needsUpdate = true
    this.settle.geometry.instanceCount = boxes.length
    this.at.value.set(x0 / map.size, z0 / map.size)
    this.settle.material.uniforms.uTime.value = 1 / 60
    for (let i = 0; i < steps; i++) {
      r.setRenderTarget(this.target)
      r.clear(true, false, false) // so a phone needn't fetch what was in it
      r.render(this.settle, map.camera)
      this.#back(boxes, x0, z0)
    }
  }
}

// How deep a track shows on the wide map: a shallow one is narrower than its pixels.
const faint = (depth) => (depth > 0.12 ? 0.3 : min(0.3, 0.012 + depth * 3.2))

export class Deform {
  // `world`: where the pistes are, for the tracks of all who ski there.
  constructor(renderer, quality, world) {
    this.near = new Map2(renderer, NEAR, quality.dig)
    // From far away only the depth shows, and that takes a quarter of the memory.
    this.far = new Map2(renderer, 512, quality.dig, T.RedFormat)
    SNOW_DATA.uNearDig.value = this.near.target.texture
    SNOW_DATA.uFarDig.value = this.far.target.texture
    this.fallen = 0
    this.old = this.turn = 0
    this.slump = new Slump(this.near)
    this.loose = 0 // seconds of settling still to do
    // Your own tracks, those of the skiers you see, and those of everyone before.
    this.mine = new Past(24000)
    this.theirs = new Past(8000)
    this.traffic = world && new Traffic(world)
    this.clock = this.snow = 0 // s, and metres of new snow, since the start
    this.wear = this.cover = 0 // see Traffic.within
    this.until = Infinity // in a replay, your tracks are those you had made by then
    this.loadNear = (x0, z0, x1, z1, put) => {
      this.traffic?.within(x0, z0, x1, z1, this.wear, this.cover, false, put)
      for (const past of [this.theirs, this.mine]) past.within(x0, z0, x1, z1, (d, o) => {
        if (past === this.mine && d[o + 9] > this.until) return
        const less = this.snow - d[o + 10], light = d[o + 8]
        let depth = d[o + 5], heap = d[o + 6]
        // Light snow has fallen in by now: what is left of the hole, see Slump.
        if (depth > 0.11 && light > LOOSE && this.clock - d[o + 9] > 3) {
          const loose = min(1, (light - LOOSE) / (0.92 - LOOSE))
          depth = min(depth, 0.055 + 0.3 * (1 - min(1, loose * loose * (3 - 2 * loose) * 1.25)))
          heap *= 0.3
        }
        if (depth > less) put(d[o], d[o + 1], d[o + 2], d[o + 3], d[o + 4], depth - less, max(0, heap - less), d[o + 7], depth > 0.11 ? min(light, LOOSE) : light)
      })
    }
    this.loadFar = (x0, z0, x1, z1, put) => {
      this.traffic?.within(x0, z0, x1, z1, this.wear, this.cover, true, (ax, az, bx, bz, width, depth) => put(ax, az, bx, bz, width, faint(depth), 0, 0, 0))
      for (const past of [this.theirs, this.mine]) past.within(x0, z0, x1, z1, (d, o) => {
        if (past === this.mine && d[o + 9] > this.until) return
        const depth = faint(d[o + 5]) - 3 * (this.snow - d[o + 10])
        if (depth > 0) put(d[o], d[o + 1], d[o + 2], d[o + 3], max(d[o + 4], 0.16), depth, 0, 0, 1)
      })
    }
  }
  centre(x, z) {
    this.near.centre(x, z, this.loadNear)
    this.far.centre(x, z, this.loadFar)
    SNOW_DATA.uDigAt.value.set(this.near.x, this.near.z, this.far.x, this.far.z)
  }
  // Draw all of it again, the next time.
  reload() {
    this.near.x = this.far.x = null
  }
  // Nothing is left of the tracks where `piste(x, z)`.
  groom(piste) {
    for (const past of [this.mine, this.theirs]) past.drop(piste)
    this.reload()
  }
  // How far the day has got (0 to 1), and under how much new snow the pistes lie (m). Little by little
  // this shows only where you haven't been for a while.
  day(wear, cover) {
    if (Math.abs(wear - this.wear) > 0.1) this.reload()
    this.wear = wear
    this.cover = cover
  }
  // A groove from a to b: half its width, its depth, the height of the snow thrown up, and to which side.
  // In light snow (1) the hole falls in at once, in dense snow (0) it stays. `past`: who remembers it.
  groove(ax, az, bx, bz, width, depth, heap = 0, side = 0, light = 1, past = this.mine) {
    // A shallow one loosens nothing, nor does one in dense snow: see `soft` in the stamps.
    if (this.near.add(ax, az, bx, bz, width, depth, heap, side, light)) this.slump.active.touch(ax, az, bx, bz, width * 2.4 + RIM, depth > 0.11 && light > LOOSE)
    if (depth > 0.12) this.loose = 4
    this.far.add(ax, az, bx, bz, max(width, 0.16), faint(depth), 0, 0, 1)
    // What is drawn in a replay is remembered already.
    if (past !== this.mine || this.until === Infinity) past.add(ax, az, bx, bz, width, depth, heap, side, light, this.clock, this.snow)
  }
  // Show the snow as it was at that time by `clock`, before you made the rest of your tracks. Infinity: as it is.
  asOf(clock) {
    this.until = clock
    this.reload()
  }
  // `snow` metres of new snow have fallen: hollows fill, banks soften.
  // Then loose snow settles round (x, z), going (vx, vz).
  update(snow, dt, x, z, vx, vz) {
    this.clock += dt
    this.snow += snow
    this.fallen += snow
    const less = this.fallen > 0.002 ? this.fallen : 0
    if (less) this.fallen = 0
    if (this.loose > 0) {
      this.loose -= dt
      const v = Math.hypot(vx, vz) || 1, k = min(PATCH / 2 - 3, v * 0.7) / v
      this.slump.run(x - vx * k, z - vz * k, dt)
    }
    this.near.draw(less)
    // Nobody looks closely at the wide map, so it can wait until there is something worth drawing.
    this.old += less
    if (++this.turn % 5 && this.far.count < LIMIT / 2) return
    this.far.draw(this.old * 3)
    this.old = 0
  }
}
