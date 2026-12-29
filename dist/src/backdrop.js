// The distance, for phones. Mountains and forests far off hardly change from one frame to the next,
// so they are drawn into two panoramas, a piece at a time, and the game only draws what lies within
// EDGE metres. One holds the mountains beyond the map, which you never come close to: it is hardly
// ever renewed. The other holds the rest, in front of it. Both remember how far away everything in
// them is, so they can be shifted to fit as you move on.
import * as T from 'three'
import { U, COMMON, SKY, paste, forgetDepth } from './light.js'
import { min, max, floor, PI } from './math.js'
import { SIDES, WIDE, NEAR, BEYOND as OUTSIDE, drift, inView, need } from './renew.js'

export const EDGE = 1000 // m, where the panorama takes over
export const LIVE = 0, FAR_OFF = 1, BEYOND = 2 // layers: drawn every frame, and what goes into which panorama
const FADE = 0.5 // s, for a new picture to take over
const PARTS = 2 // a side is drawn in quarters, over several frames

// What the light is like, as a list of numbers.
const light = () => [...U.uSunColor.value, ...U.uSkyTop.value, ...U.uSkyLow.value, U.uCloud.value, U.uNight.value, Math.log(U.uFog.value) * 0.3, U.uFresh.value * 0.3, ...U.uSunDir.value]

class Dome {
  // `layer`: what it shows. `size`: pixels across one side. `sky`: draw the sky afresh wherever nothing else is. `rows` of three
  // places: one for each side, one for the side that is being renewed, and the rest for pictures
  // that are fading out.
  constructor(stage, layer, size, near, prepare, rows, sky) {
    Object.assign(this, { stage, layer, size, prepare, rows })
    this.target = new T.WebGLRenderTarget(size * 3, size * rows, { type: T.HalfFloatType, generateMipmaps: false, depthBuffer: false })
    stage.renderer.setRenderTarget(this.target)
    stage.renderer.clear()
    this.small = this.#easel(size / PARTS)
    this.camera = new T.PerspectiveCamera((Math.atan(WIDE) * 360) / Math.PI, 1, near, 42000)
    this.camera.layers.set(layer)
    this.frustum = new T.Frustum()
    this.m = new T.Matrix4()
    this.free = Array.from({ length: rows * 3 - 5 }, (_, i) => i + 5)
    this.sides = SIDES.map(([to, up], slot) => ({ to: new T.Vector3(...to), up: new T.Vector3(...up), slot, from: new T.Vector3(1e9, 0, 0), at: -1e9, light: null, old: -1, was: new T.Vector3() }))
    this.uFade = { value: this.sides.map(() => 1) }
    this.uOld = { value: this.sides.map(() => new T.Vector2()) }
    this.uSlot = { value: this.sides.map((s) => this.#place(s.slot)) }
    this.mesh = new T.Mesh(stage.sky.geometry, new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false,
      uniforms: { ...U, uStars: stage.stars, uPano: { value: this.target.texture }, uFrom: { value: this.sides.map((s) => s.from) }, uSlot: this.uSlot, uWas: { value: this.sides.map((s) => s.was) }, uOld: this.uOld, uFade: this.uFade },
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); gl_Position.z = gl_Position.w; }',
      fragmentShader: (sky ? SKY : COMMON) + /* glsl */ `
        ${sky ? '' : 'varying vec3 vDir;'} uniform sampler2D uPano; uniform vec3 uFrom[5], uWas[5]; uniform vec2 uSlot[5], uOld[5]; uniform float uFade[5];
        const float RIM = ${(0.5 / size).toFixed(6)};
        // Where was this seen from there? That depends on how far off it is, so look three times.
        vec4 seen(vec3 d, vec3 f, vec3 r, vec3 u, vec3 from, vec2 slot) {
          vec3 moved = cameraPosition - from, p = d; vec4 c;
          for (int i = 0; i < 3; i++) {
            vec2 uv = 0.5 + vec2(dot(p, r), dot(p, u)) * ${(0.5 / WIDE).toFixed(6)} / max(dot(p, f), 0.001);
            c = textureLod(uPano, slot + clamp(uv, RIM, 1.0 - RIM) * vec2(1.0 / 3.0, ${(1 / rows).toFixed(6)}), 0.0);
            p = moved + d * max(c.a, 0.3) * 1000.0;
          }
          return c;
        }
        void main() {
          vec3 d = normalize(vDir), a = abs(d), f, r, u = vec3(0.0, 1.0, 0.0); int k;
          if (d.y > max(a.x, a.z)) { k = 4; f = u; u = vec3(0.0, 0.0, 1.0); }
          else if (a.x > a.z) { k = d.x > 0.0 ? 0 : 1; f = vec3(sign(d.x), 0.0, 0.0); }
          else { k = d.z > 0.0 ? 2 : 3; f = vec3(0.0, 0.0, sign(d.z)); }
          r = cross(f, u);
          vec4 c = seen(d, f, r, u, uFrom[k], uSlot[k]);
          // A new picture fades in over the old one.
          if (uFade[k] < 1.0) c = mix(seen(d, f, r, u, uWas[k], uOld[k]), c, uFade[k]);
          ${sky ? 'if (c.a > 50.0) c.rgb = sky(d);' : ''}
          gl_FragColor = c;
        }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 30
    stage.scene.add(this.mesh)
  }
  // Each piece is drawn on its own, then copied to its place.
  #easel(n) {
    return new T.WebGLRenderTarget(n, n, { type: T.HalfFloatType, generateMipmaps: false })
  }
  #place(slot) {
    return new T.Vector2((slot % 3) / 3, floor(slot / 3) / this.rows)
  }
  // One quarter of a side, seen from `from`, or all of it: after a jump that takes far fewer draws.
  part(side, slot, from, part = -1) {
    const { camera, frustum, stage, size } = this, r = stage.renderer, target = part < 0 ? (this.large ||= this.#easel(size)) : this.small, parts = part < 0 ? 1 : PARTS, n = size / parts, i = max(part, 0) % parts, j = floor(max(part, 0) / parts)
    camera.position.copy(from)
    camera.up.copy(side.up)
    camera.lookAt(from.x + side.to.x, from.y + side.to.y, from.z + side.to.z)
    camera.setViewOffset(size, size, i * n, (parts - 1 - j) * n, n, n)
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const pixel = U.uPixel.value
    U.uPixel.value = (2 * WIDE) / size
    this.prepare(from, frustum)
    r.setRenderTarget(target)
    r.clear()
    stage.render(stage.lists[this.layer], camera)
    forgetDepth(r)
    paste(r, target, this.target, (slot % 3) * size + i * n, floor(slot / 3) * size + j * n)
    this.prepare(null)
    U.uPixel.value = pixel
  }
  // All of it at once, after a jump.
  fill(eye, clock, now) {
    for (const [k, s] of this.sides.entries()) {
      this.#faded(s, k)
      s.from.copy(eye)
      s.at = clock
      s.light = now
      this.part(s, s.slot, s.from)
    }
    this.large.dispose()
    this.large = null
  }
  // Show the new picture of this side, slowly.
  swap(side, slot, from, clock, now) {
    const k = this.sides.indexOf(side)
    this.#faded(side, k)
    if (this.rows > 2) {
      side.old = side.slot
      side.was.copy(side.from)
      this.uOld.value[k].copy(this.#place(side.old))
      this.uFade.value[k] = 0
    } else this.free.push(side.slot)
    side.slot = slot
    this.uSlot.value[k].copy(this.#place(slot))
    side.from.copy(from)
    side.at = clock
    side.light = now
  }
  // The old picture is gone.
  #faded(side, k) {
    if (side.old >= 0) this.free.push(side.old)
    side.old = -1
    this.uFade.value[k] = 1
  }
  fade(dt) {
    for (const [k, s] of this.sides.entries()) if (s.old >= 0 && (this.uFade.value[k] = min(1, this.uFade.value[k] + dt / FADE)) === 1) this.#faded(s, k)
  }
  // Has it all changed too much to renew it bit by bit?
  jumped(eye, far, now) {
    return this.sides.some((s) => !s.light || s.from.distanceTo(eye) > far || drift(s.light, now) > 0.3)
  }
}

export class Backdrop {
  constructor(stage, terrain, forest) {
    Object.assign(this, { stage, job: null, wait: 0, clock: 0 })
    const trees = (from) => forest.panorama(from), sizes = stage.quality.panorama
    this.beyond = new Dome(stage, BEYOND, sizes[1], 100, trees, 2, true)
    this.beyond.mesh.layers.set(FAR_OFF) // the background of the other
    this.near = new Dome(stage, FAR_OFF, sizes[0], 450, (from, frustum) => {
      trees(from)
      if (from) terrain.distant(from, frustum)
    }, 3)
    stage.sky.layers.set(BEYOND)
  }
  // All of it at once, after a jump. What lies beyond the map only if it must be.
  fill(eye, now = light()) {
    if (this.job) this.job.dome.free.push(this.job.slot)
    this.job = null
    if (this.beyond.jumped(eye, 160, now)) this.beyond.fill(eye, this.clock, now)
    this.near.fill(eye, this.clock, now)
  }
  update(dt, view) {
    const eye = view.position, now = light(), { near, beyond } = this
    this.clock += dt
    near.fade(dt)
    if (near.jumped(eye, NEAR.jump, now) || beyond.jumped(eye, OUTSIDE.jump, now)) return this.fill(eye, now)
    if (!this.job) {
      // The side that is most out of date, above all those in view.
      const look = (this.look ||= { right: new T.Vector3(), up: new T.Vector3(), ahead: new T.Vector3() })
      view.matrixWorld.extractBasis(look.right, look.up, look.ahead)
      look.ahead.negate()
      look.h = Math.tan((view.fov * PI) / 360)
      look.w = look.h * view.aspect
      const seen = SIDES.map((_, k) => inView(k, look))
      // Under load tolerate more parallax, but never postpone a jump or a light change.
      const motion = this.stage.level >= 1 ? 2 / 3 : 1
      let best = null, dome = null, most = 1
      for (const [d, limit] of [[beyond, OUTSIDE], [near, NEAR]])
        for (const [k, s] of d.sides.entries()) {
          const much = need(limit, seen[k], s.from.distanceTo(eye) * motion, drift(s.light, now), this.clock - s.at, d === near)
          if (much > most) [best, dome, most] = [s, d, much]
        }
      if (!best || !dome.free.length) return
      this.job = { slot: dome.free.pop(), dome, side: best, from: eye.clone(), light: now, part: 0 }
      this.wait = 0
    }
    // A piece every other frame, or every frame while the light changes, but never together with the
    // wide shadow map.
    if (this.wait-- > 0 || this.stage.busy) return
    const { job } = this
    this.wait = drift(job.side.light, now) > 0.012 ? 0 : 1
    job.dome.part(job.side, job.slot, job.from, job.part++)
    if (job.part < PARTS * PARTS) return
    job.dome.swap(job.side, job.slot, job.from, this.clock, job.light)
    this.job = null
  }
}
