// The camera: behind you, close behind, through your own eyes, wider out, round a lift, or drifting over the resort.
import * as T from 'three'
import { clamp, mix, ease, smooth, turnTo, sin, cos, atan2, hypot, max, min, abs, PI } from './math.js'
import { heading } from './sim.js'

export const VIEWS = ['chase', 'close', 'helmet', 'wide'], VIEW_NAMES = { chase: 'Behind', close: 'Close', helmet: 'First person', wide: 'Wide' }
export class Eye {
  constructor(camera, world) {
    this.camera = camera
    this.world = world
    this.view = 'chase'
    this.pos = new T.Vector3()
    this.aim = new T.Vector3()
    this.yaw = this.face = 0
    this.fov = 62
    this.shake = 0
    this.calm = false // asked for less motion: no shaking, tilting or zooming
    this.roll = this.tip = 0 // `tip`: how far over in a flip, seen through your own eyes
    this.head = new T.Vector3() // from the skis to the eyes
    this.turn = { x: 0, y: 0 } // looking round by hand
    this.clock = 0
  }
  cut() {
    this.fresh = true
  }
  // `y`: who is followed. A bridge counts only for who is on it, not for who skis below.
  #clear(p, room, y = p.y) {
    const g = this.world.height(p.x, p.z, y) + room
    if (p.y < g) p.y = g
  }
  #put(dt, fov) {
    const c = this.camera
    if (this.calm) this.shake = this.roll = 0
    this.shake = ease(this.shake, 0, 5, dt)
    this.clock += dt
    c.position.copy(this.pos)
    c.up.set(0, 1, 0)
    c.lookAt(this.aim)
    if (this.tip) c.rotateX(-this.tip)
    c.rotateZ(this.roll)
    this.tip = 0
    if (this.shake > 0.002) {
      c.rotateX(sin(this.clock * 61) * this.shake * 0.016)
      c.rotateY(sin(this.clock * 47 + 1) * this.shake * 0.012)
    }
    this.fov = this.fresh ? fov : ease(this.fov, fov, 3, dt)
    // On a tall phone screen, keep a fair width in view.
    const wide = c.aspect < 1 ? mix(1.32, 1, c.aspect) : 1
    const f = min(96, this.fov * wide)
    if (abs(c.fov - f) > 0.01) {
      c.fov = f
      c.updateProjectionMatrix()
    }
    this.fresh = false
  }

  // Never inside a building: come closer to the skier instead.
  #outside(p) {
    for (let k = 0; k < 14; k++) {
      const { x, y, z } = this.pos
      if (!this.world.solids.some((b) => {
        const dx = x - b.x, dz = z - b.z
        if (y > b.top + 0.4 || dx * dx + dz * dz > (b.reach + 1) ** 2) return false
        const c = cos(b.turn), s = sin(b.turn)
        return abs(dx * c - dz * s) < b.l + 0.6 && abs(dx * s + dz * c) < b.w + 0.6
      })) return
      this.pos.lerp(new T.Vector3(p.x, p.y + 1.9, p.z), 0.16)
    }
  }

  // `eyes`: where the skier's own are.
  ski(state, dt, eyes) {
    const p = { ...state, y: state.y - (state.sink || 0) * 0.4 }
    const v = p.speed, flat = hypot(p.vx, p.vz), ahead = heading(p), course = flat > 1.5 ? atan2(p.vx, -p.vz) : ahead
    const goal = p.air && abs(p.spin) > 0.6 ? this.yaw : p.crash ? this.yaw : course
    this.yaw = this.fresh ? ahead : this.yaw + turnTo(this.yaw, goal) * (1 - Math.exp(-dt * mix(2.2, 4.6, clamp(v / 18))))
    const yaw = this.yaw + this.turn.x, fx = sin(yaw), fz = -cos(yaw), climb = clamp(p.vy / max(6, v), -0.75, 0.4)
    if (this.view === 'helmet' && !p.crash) {
      const lean = p.edge * clamp(v / 15) * 0.3
      // Along with the head, but without its smallest jolts. Who asked for less motion stays upright in a flip.
      const over = p.air && abs(p.flip) > 0.01, want = this.calm && over ? new T.Vector3(0, 1.6, 0) : eyes.clone().sub(state)
      if (this.fresh) this.head.copy(want)
      else this.head.lerp(want, 1 - Math.exp(-dt * (over && !this.calm ? 60 : 22)))
      this.pos.copy(state).add(this.head)
      if (over && !this.calm) this.tip = p.flip
      // The eyes can turn away from the skis, but never in one jump.
      const way = p.back ? course : p.yaw + turnTo(p.yaw, course) * 0.6
      this.face = this.fresh ? way : this.face + clamp(turnTo(this.face, way), -7 * dt, 7 * dt)
      const h = this.face + this.turn.x
      this.aim.set(this.pos.x + sin(h) * 10, this.pos.y + climb * 9 - 2.1 + this.turn.y * 10, this.pos.z - cos(h) * 10)
      this.roll = ease(this.roll, -lean * 0.55, 8, dt)
      return this.#put(dt, 76 + (this.calm ? 4 : clamp(v / 35) * 14))
    }
    // Close behind, the camera looks over a shoulder, or the skier would hide the way.
    const wide = this.view === 'wide', close = this.view === 'close', back = close ? 1.65 + v * 0.008 : (wide ? 9.5 : 5.1) + v * 0.045, high = (wide ? 4 : close ? 1.62 : 2.15) - climb * back * 0.72 + (p.air ? (close ? 0.2 : 0.5) : 0) + this.turn.y * (close ? 2 : 4)
    // Looking over a shoulder. An upright screen is too narrow for much of that.
    const side = close ? 0.5 * clamp(this.camera.aspect * 0.8, 0.3, 1) : 0, stiff = close ? 22 : 11, room = close ? 0.6 : 1, want = new T.Vector3(p.x - fx * back - fz * side, p.y + high, p.z - fz * back + fx * side)
    // Stiff across, softer up and down: bumps move the skier, not the picture.
    if (this.fresh) this.pos.copy(want)
    else {
      this.pos.x = ease(this.pos.x, want.x, stiff, dt) + p.vx * dt * 0.86
      this.pos.z = ease(this.pos.z, want.z, stiff, dt) + p.vz * dt * 0.86
      this.pos.y = ease(this.pos.y, want.y, 6.5, dt) + p.vy * dt * 0.7
    }
    this.#clear(this.pos, room, state.y)
    this.#outside(p)
    this.#clear(this.pos, room, state.y)
    const far = 3.5 + v * 0.16, look = new T.Vector3(p.x + fx * far - fz * side, p.y + 1.25 + climb * far * 0.85, p.z + fz * far + fx * side)
    if (this.fresh) this.aim.copy(look)
    else {
      this.aim.x = ease(this.aim.x, look.x, 12, dt) + p.vx * dt * 0.9
      this.aim.z = ease(this.aim.z, look.z, 12, dt) + p.vz * dt * 0.9
      this.aim.y = ease(this.aim.y, look.y, 8, dt) + p.vy * dt * 0.75
    }
    this.roll = ease(this.roll, p.air || p.crash ? 0 : -p.edge * clamp(v / 22) * 0.075, 5, dt)
    this.#put(dt, (wide ? 60 : 64) + (this.calm ? 5 : 17 * smooth(6, 34, v)))
  }

  // Round someone in a replay: `turn` from where they are going, `tilt` up, `far` away. In your own hands.
  orbit(p, { turn, tilt, far }, dt) {
    const flat = hypot(p.vx, p.vz), course = flat > 1.5 && !p.crash ? atan2(p.vx, -p.vz) : this.fresh ? heading(p) : this.yaw
    // It comes round slowly, so that quick turns are seen as turns.
    this.yaw = this.fresh ? course : this.yaw + turnTo(this.yaw, course) * (1 - Math.exp(-dt * 1.1))
    const a = this.yaw + turn, r = far * cos(tilt), to = new T.Vector3(p.x, p.y + 0.95 - (p.sink || 0) * 0.4, p.z)
    if (this.fresh) this.aim.copy(to)
    else {
      this.aim.x = ease(this.aim.x, to.x, 14, dt) + p.vx * dt * 0.93
      this.aim.z = ease(this.aim.z, to.z, 14, dt) + p.vz * dt * 0.93
      this.aim.y = ease(this.aim.y, to.y, 9, dt) + p.vy * dt * 0.8
    }
    this.pos.set(this.aim.x + sin(a) * r, this.aim.y + sin(tilt) * far, this.aim.z - cos(a) * r)
    this.#clear(this.pos, 0.45, p.y)
    this.#outside(p)
    this.#clear(this.pos, 0.45, p.y)
    this.roll = 0
    this.#put(dt, 56)
  }
  // Somebody with a camera stands beside the piste, and the next one further down. `soon(t)`: where the skier is t seconds later.
  beside(p, soon, dt) {
    const { post } = this, d = post && hypot(post.x - p.x, post.z - p.z)
    if (this.fresh || !post || (d > 26 && d > this.was + 1e-3) || d > 75) {
      const q = soon(1.9), w = soon(2.1), l = hypot(w.x - q.x, w.z - q.z), yaw = l > 0.05 ? atan2(w.x - q.x, -(w.z - q.z)) : heading(p)
      this.left = !this.left
      let best = null
      for (const out of this.left ? [7, -7, 10, -10, 5] : [-7, 7, -10, 10, -5]) {
        const x = q.x + cos(yaw) * out, z = q.z + sin(yaw) * out
        if (![...this.world.near(x, z, 4)].some((t) => hypot(t.x - x, t.z - z) < 2.6 + t.r)) {
          best = [x, z]
          break
        }
        best ||= [x, z]
      }
      this.post = new T.Vector3(best[0], this.world.height(best[0], best[1], q.y) + 1.7, best[1])
      this.fresh = true
    }
    this.was = hypot(this.post.x - p.x, this.post.z - p.z)
    this.pos.copy(this.post)
    const to = new T.Vector3(p.x, p.y + 0.9, p.z)
    if (this.fresh) this.aim.copy(to)
    else this.aim.lerp(to, 1 - Math.exp(-dt * 16)).add(new T.Vector3(p.vx, p.vy, p.vz).multiplyScalar(dt * 0.9))
    this.#clear(this.pos, 1)
    this.#outside(p)
    this.roll = 0
    this.#put(dt, clamp((2 * Math.atan(2.6 / max(this.was, 2)) * 180) / PI, 15, 62))
  }

  // Beside a cabin, chair or button on its way up.
  ride(at, heading, dt, kind, t, d) {
    const drag = kind === 'button', a = heading + PI + 0.55 + 0.35 * sin(t * 0.13) + this.turn.x, r = drag ? 6 : (kind === 'gondola' ? 13 : 8.5) + 7 * smooth(46, 16, d)
    const want = new T.Vector3(at.x + sin(a) * r, at.y + (drag ? 1.4 : -0.6 + 5.5 * smooth(46, 16, d)) + this.turn.y * 8, at.z + cos(a) * r)
    if (this.fresh) this.pos.copy(want)
    else this.pos.lerp(want, 1 - Math.exp(-dt * 5))
    this.#clear(this.pos, 1.4)
    this.aim.set(at.x + sin(heading) * 5, at.y - (drag ? 0.3 : 2.4), at.z + cos(heading) * 5)
    this.roll = 0
    this.#put(dt, 62)
  }

  // Around someone who stands there, `t` seconds after it came: it swoops in, and then goes slowly round from the front to the back.
  // Beside words on a wide screen, above them on a tall one.
  meet(p, t, dt) {
    const near = 1 - (1 - clamp(t / 2.6)) ** 3, wide = this.camera.aspect > 1, r = mix(17, wide ? 4.7 : 6.2, near), a = p.yaw + mix(1.7, 0.72, near) + t * 0.1
    const x = sin(a), z = -cos(a), side = wide ? r * 0.2 : 0
    this.pos.set(p.x + x * r, p.y + mix(7, 1.35, near), p.z + z * r)
    this.#clear(this.pos, 0.9)
    this.#outside(p)
    this.#clear(this.pos, 0.6)
    this.aim.set(p.x - z * side, p.y + (wide ? 0.95 : 0.95 - r * 0.27), p.z + x * side)
    this.roll = 0
    this.fresh = true
    this.#put(dt, 50)
  }

  // A flight down a piste, low over the snow.
  fly(run, s, dt) {
    const p = this.world.onRun(run, s), q = this.world.onRun(run, s + 75), y = this.world.ground(p.x, p.z), side = 0.4 * sin(s / 190) * p.w, l = hypot(p.dx, p.dz) || 1
    const want = new T.Vector3(p.x - (p.dz / l) * side, y + 11 + 4 * sin(s / 260), p.z + (p.dx / l) * side), look = new T.Vector3(q.x, this.world.ground(q.x, q.z) + 4, q.z)
    if (this.fresh) {
      this.pos.copy(want)
      this.aim.copy(look)
    } else {
      this.pos.lerp(want, 1 - Math.exp(-dt * 1.1))
      this.aim.lerp(look, 1 - Math.exp(-dt * 0.9))
    }
    this.#clear(this.pos, 5)
    this.roll = 0
    this.#put(dt, 58)
  }
  // Standing somewhere, looking somewhere.
  still(from, to, dt, fov = 50) {
    this.pos.copy(from)
    this.aim.copy(to)
    this.roll = 0
    this.fresh = true
    this.#put(dt, fov)
  }
}
