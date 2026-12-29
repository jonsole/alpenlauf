// Snow that keeps the shape of whatever went through it. Skis, falls and landings are stamped into
// two maps: a fine one around the player (2 to 3 cm) that really moves the surface, and a wide one for the
// tracks you see from the lift. Both wrap round, so nothing has to be copied as you move.
import * as T from 'three'
import { SNOW_DATA } from './terrain.js'
import { paste } from './light.js'
import { min, max, floor } from './math.js'
import { Settling, REACH, FALL, LOOSE } from './settling.js'

const LIMIT = 400
export const NEAR = 32 // m across; has to divide 64, see vLocal in terrain.js
class Map2 {
  constructor(renderer, size, pixels) {
    this.renderer = renderer
    this.size = size
    this.pixels = pixels
    this.x = this.z = null
    this.target = new T.WebGLRenderTarget(pixels, pixels, { type: T.HalfFloatType, depthBuffer: false, wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, minFilter: T.LinearFilter, magFilter: T.LinearFilter })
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
          float deep = smoothstep(0.06, 0.14, vShape.y), soft = deep * smoothstep(0.66, 0.92, vLight), firm = deep * (1.0 - soft);
          float ragged = w * (1.0 + firm * 0.3 * (lumps(vAt * 5.0) - 0.5)); // a cut through snow is never quite straight
          float dug = vShape.y * (1.0 - smoothstep(mix(w * 0.62, max(ragged - 0.035, 0.0), firm) * (1.0 - 0.76 * soft), mix(w * 1.15, ragged + 0.015, firm) * (1.0 + 0.5 * soft), d));
          // A ski on its edge cuts a steep wall on the inside of the turn. The floor climbs towards the
          // outside, where the snow is thrown up in crumbs.
          float turn = min(abs(vShape.w), 1.0), out1 = vP.y * sign(vShape.w + 1e-6) / w;
          dug *= 1.0 - mix(0.55, 0.25, firm) * turn * (1.0 - soft) * smoothstep(-0.5, 1.0, out1);
          float crumbs = lumps(vAt * 8.0) * 0.55 + lumps(vAt * 19.0) * 0.45;
          float on = step(0.0, vP.x) * step(vP.x, vLen);
          float heap = abs(vShape.z) * on * smoothstep(w * 0.9, w * 1.35, d) * (1.0 - smoothstep(w * 1.4, w * 2.5 + 0.1, d)) * (abs(vShape.w) > 0.01 ? 0.2 + 0.8 * step(0.0, side) : 1.0) * (0.3 + 1.7 * crumbs * crumbs * (1.0 + turn));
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

  // Forget the strips that have just come round to the other side.
  centre(x, z) {
    const step = this.size / 16, cx = Math.round(x / step) * step, cz = Math.round(z / step) * step
    if (cx === this.x && cz === this.z) return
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
        }
    }
    this.target.scissorTest = true
    const dx = cx - this.x, dz = cz - this.z, h = S / 2
    if (this.x === null || Math.abs(dx) >= S || Math.abs(dz) >= S) {
      wipe(cx - h, cz - h, S, S)
      if (this.settling) {
        this.settling = new Settling()
        // Queued stamps are drawn after the wipe, in the old coordinates.
        for (let i = 0; i < this.count; i++) if (this.shape.getY(i) > 0.06 && this.light.getX(i) > 0.66) this.settling.full = true
      }
    } else {
      if (dx) wipe(dx > 0 ? this.x + h : cx - h, cz - h, Math.abs(dx), S)
      if (dz) wipe(cx - h, dz > 0 ? this.z + h : cz - h, S, Math.abs(dz))
    }
    this.target.scissorTest = false
    this.x = cx
    this.z = cz
    this.settling?.centre(cx, cz, S)
  }

  add(ax, az, bx, bz, width, depth, heap, side, light) {
    const S = this.size, r = width * 2.6 + 0.12, h = S / 2 - r
    if (Math.abs(ax - this.x) > h || Math.abs(az - this.z) > h) return
    // The stamp shader starts writing loose snow at 6 cm in light powder, even before a
    // deeper groove starts the settling clock.
    if (this.settling && depth > 0.06 && light > 0.66) this.settling.mark(ax, az, bx, bz, r, this)
    const ox = floor(min(ax, bx) / S) * S, oz = floor(min(az, bz) / S) * S
    // Near a border of the map, the other side gets a copy.
    const xs = [0], zs = [0]
    if (min(ax, bx) - r < ox) xs.push(S)
    if (max(ax, bx) + r > ox + S) xs.push(-S)
    if (min(az, bz) - r < oz) zs.push(S)
    if (max(az, bz) + r > oz + S) zs.push(-S)
    for (const x of xs)
      for (const z of zs) {
        if (this.count >= LIMIT) return
        this.ends.setXYZW(this.count, ax - ox + x, az - oz + z, bx - ox + x, bz - oz + z)
        this.light.setX(this.count, light)
        this.shape.setXYZW(this.count++, width, depth, heap, side)
      }
  }

  draw(less) {
    const r = this.renderer
    if (less) {
      this.wash.material.uniforms.uLess.value.set(less, less, less * 5)
      r.setRenderTarget(this.target)
      r.render(this.wash, this.camera)
    }
    if (!this.count) return
    this.light.needsUpdate = this.ends.needsUpdate = this.shape.needsUpdate = true
    this.stamps.geometry.instanceCount = this.count
    r.setRenderTarget(this.target)
    r.render(this.stamps, this.camera)
    this.count = 0
  }
}

// Loose powder can't stand up in walls. Behind the skier the sides slide in and the trench closes until
// little more than a dimpled line is left. Only a patch round and behind them is worked on: copied out, settled, and put back.
const PATCH = 14
class Slump {
  constructor(map) {
    this.map = map
    const n = Math.round((PATCH / map.size) * map.pixels)
    this.pixels = n
    this.target = new T.WebGLRenderTarget(n, n, { type: T.HalfFloatType, depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter })
    this.target.scissorTest = !!map.settling
    this.at = { value: new T.Vector2() } // south-west corner of the patch in the map, 0..1
    const flat = { depthTest: false, depthWrite: false, blending: T.NoBlending, side: T.DoubleSide }, plane = new T.PlaneGeometry(2, 2)
    this.settle = new T.Mesh(plane, new T.ShaderMaterial({
      ...flat,
      uniforms: { uMap: { value: map.target.texture }, uAt: this.at, uPart: { value: n / map.pixels }, uStep: { value: REACH / map.size }, uTime: { value: 0.016 }, uMapSize: { value: map.size } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        precision highp float; uniform sampler2D uMap; uniform vec2 uAt; uniform float uPart, uStep, uTime, uMapSize; varying vec2 vUv;
        float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float soft(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
        void main() {
          vec2 q = uAt + vUv * uPart; vec4 c = texture2D(uMap, q);
          vec4 a = texture2D(uMap, q + vec2(uStep, 0.0)), b = texture2D(uMap, q - vec2(uStep, 0.0)), d = texture2D(uMap, q + vec2(0.0, uStep)), e = texture2D(uMap, q - vec2(0.0, uStep));
          float loose = max(c.a, max(max(a.a, b.a), max(d.a, e.a)));
          if (loose < ${LOOSE}) { gl_FragColor = c; return; }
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
          gl_FragColor = vec4(max(r, 0.0), g, mix(c.b, (a.b + b.b + d.b + e.b) * 0.25, 0.1 * loose), max(c.a, loose * ${FALL} * step(0.02, move + r)));
        }`,
    }))
    this.settle.frustumCulled = false
    this.due = 0
  }
  // Put the patch back. Where it hangs over a border of the map, it comes in again on the other side.
  #back(left, bottom) {
    const { map, target } = this, P = map.pixels, box = target.scissor
    const x = (left + box.x) % P, y = (bottom + box.y) % P, w = min(box.z, P - x), h = min(box.w, P - y)
    for (const [x1, wide, x0] of [[x, w, box.x], [0, box.z - w, box.x + w]])
      for (const [y1, high, y0] of [[y, h, box.y], [0, box.w - h, box.y + h]]) if (wide > 0 && high > 0) paste(map.renderer, target, map.target, x1, y1, wide, high, x0, y0)
  }
  run(x, z, dt) {
    const { map } = this, P = map.pixels, r = map.renderer, scale = P / map.size
    const a = Math.round((x - PATCH / 2) * scale), b = Math.round((z - PATCH / 2) * scale)
    const left = ((a % P) + P) % P, bottom = ((b % P) + P) % P
    this.at.value.set(left / P, bottom / P)
    // The same speed at any frame rate.
    this.due = min(this.due + dt * 60, 2.5)
    this.settle.material.uniforms.uTime.value = 1 / 60
    for (; this.due >= 1; this.due--) {
      if (map.settling && !map.settling.bounds(a, b, this.pixels, scale, this.target.scissor)) continue
      r.setRenderTarget(this.target)
      r.render(this.settle, map.camera)
      this.#back(left, bottom)
    }
  }
}

export class Deform {
  constructor(renderer, quality) {
    this.near = new Map2(renderer, NEAR, quality.dig)
    this.far = new Map2(renderer, 512, quality.dig)
    SNOW_DATA.uNearDig.value = this.near.target.texture
    SNOW_DATA.uFarDig.value = this.far.target.texture
    this.fallen = 0
    this.old = this.turn = 0
    if (quality.lite) this.near.settling = new Settling()
    this.slump = new Slump(this.near)
    this.loose = 0 // seconds of settling still to do
  }
  centre(x, z) {
    this.near.centre(x, z)
    this.far.centre(x, z)
    SNOW_DATA.uDigAt.value.set(this.near.x, this.near.z, this.far.x, this.far.z)
  }
  // A groove from a to b: half its width, its depth, the height of the snow thrown up, and to which side.
  // In light snow (1) the hole falls in at once, in dense snow (0) it stays.
  groove(ax, az, bx, bz, width, depth, heap = 0, side = 0, light = 1) {
    this.near.add(ax, az, bx, bz, width, depth, heap, side, light)
    if (depth > 0.12) this.loose = 4
    this.far.add(ax, az, bx, bz, max(width, 0.16), depth > 0.12 ? 0.3 : min(1, 0.25 + depth * 2.2), 0, 0, 1)
  }
  // `snow` metres of new snow have fallen: hollows fill, banks soften.
  // Then loose snow settles round (x, z), going (vx, vz).
  update(snow, dt, x, z, vx, vz) {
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
