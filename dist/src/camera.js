// The camera: behind you, wider out, through your goggles, round a lift, or drifting over the resort.
import * as T from 'three'
import { clamp, mix, ease, smooth, turnTo, sin, cos, atan2, hypot, max, min, abs, PI } from './math.js'

export const VIEWS = ['chase', 'wide', 'helmet']
export class Eye {
  constructor(camera, world) {
    this.camera = camera
    this.world = world
    this.view = 'chase'
    this.pos = new T.Vector3()
    this.aim = new T.Vector3()
    this.yaw = 0
    this.fov = 62
    this.shake = 0
    this.calm = false // asked for less motion: no shaking, tilting or zooming
    this.roll = 0
    this.turn = { x: 0, y: 0 } // looking round by hand
    this.clock = 0
  }
  cut() {
    this.fresh = true
  }
  #clear(p, room) {
    const g = this.world.height(p.x, p.z, p.y) + room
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
    c.rotateZ(this.roll)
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

  ski(state, dt) {
    const p = { ...state, y: state.y - (state.sink || 0) * (this.view === 'helmet' ? 0.95 : 0.4) }
    const v = p.speed, flat = hypot(p.vx, p.vz), course = flat > 1.5 ? atan2(p.vx, -p.vz) : p.yaw
    const goal = p.air && abs(p.spin) > 0.6 ? this.yaw : p.crash ? this.yaw : course
    this.yaw = this.fresh ? p.yaw : this.yaw + turnTo(this.yaw, goal) * (1 - Math.exp(-dt * mix(2.2, 4.6, clamp(v / 18))))
    const yaw = this.yaw + this.turn.x, fx = sin(yaw), fz = -cos(yaw), climb = clamp(p.vy / max(6, v), -0.75, 0.4)
    if (this.view === 'helmet' && !p.crash) {
      const lean = p.edge * clamp(v / 15) * 0.3
      this.pos.set(p.x - cos(p.yaw) * -lean * 0.7, p.y + 1.62 - p.crouch * 0.3 - p.tuck * 0.35 - p.landing * 0.4, p.z + sin(p.yaw) * lean * 0.7)
      const h = p.yaw + turnTo(p.yaw, course) * 0.6 + this.turn.x
      this.aim.set(this.pos.x + sin(h) * 10, this.pos.y + climb * 9 - 1.4 + this.turn.y * 10, this.pos.z - cos(h) * 10)
      this.roll = ease(this.roll, -lean * 0.55, 8, dt)
      return this.#put(dt, 74 + (this.calm ? 4 : clamp(v / 35) * 14))
    }
    const wide = this.view === 'wide', back = (wide ? 9.5 : 5.1) + v * 0.045, high = (wide ? 4 : 2.15) - climb * back * 0.72 + (p.air ? 0.5 : 0) + this.turn.y * 4
    const want = new T.Vector3(p.x - fx * back, p.y + high, p.z - fz * back)
    // Stiff across, softer up and down: bumps move the skier, not the picture.
    if (this.fresh) this.pos.copy(want)
    else {
      this.pos.x = ease(this.pos.x, want.x, 11, dt) + p.vx * dt * 0.86
      this.pos.z = ease(this.pos.z, want.z, 11, dt) + p.vz * dt * 0.86
      this.pos.y = ease(this.pos.y, want.y, 6.5, dt) + p.vy * dt * 0.7
    }
    this.#clear(this.pos, 1)
    this.#outside(p)
    const ahead = 3.5 + v * 0.16, look = new T.Vector3(p.x + fx * ahead, p.y + 1.25 + climb * ahead * 0.85, p.z + fz * ahead)
    if (this.fresh) this.aim.copy(look)
    else {
      this.aim.x = ease(this.aim.x, look.x, 12, dt) + p.vx * dt * 0.9
      this.aim.z = ease(this.aim.z, look.z, 12, dt) + p.vz * dt * 0.9
      this.aim.y = ease(this.aim.y, look.y, 8, dt) + p.vy * dt * 0.75
    }
    this.roll = ease(this.roll, p.air || p.crash ? 0 : -p.edge * clamp(v / 22) * 0.075, 5, dt)
    this.#put(dt, (wide ? 60 : 64) + (this.calm ? 5 : 17 * smooth(6, 34, v)))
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
