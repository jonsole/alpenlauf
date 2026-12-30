// The skier's skeleton: named bones, and the way they move. It knows nothing about bodies or clothes;
// wardrobe.js fits those to the bones. Everything is in metres, and faces -z.
//
// At rest the skier stands upright with the arms hanging down, and no bone is turned. So a bone's
// place at rest is all there is to know about it, and clothes are drawn on that standing figure.
import * as T from 'three'
import { clamp, mix, ease, smooth, sin, cos, abs, min, max, sqrt, hypot, PI } from './math.js'

const sides = (name, parent, x, y, z = 0) => [[name + 'L', parent, -x, y, z], [name + 'R', parent, x, y, z]]
export const BONES = [
  ['hips', null, 0, 0.92, 0],
  ['spine', 'hips', 0, 1.03, 0],
  ['chest', 'spine', 0, 1.19, 0],
  ['neck', 'chest', 0, 1.44, 0],
  ['head', 'neck', 0, 1.54, 0],
  ...sides('upperArm', 'chest*', 0.215, 1.39),
  ...sides('foreArm', 'upperArm', 0.215, 1.12),
  ...sides('hand', 'foreArm', 0.215, 0.88),
  ...sides('pole', 'hand', 0.215, 0.82),
  ...sides('thigh', 'hips*', 0.1, 0.9),
  ...sides('shin', 'thigh', 0.1, 0.49),
  ...sides('foot', 'shin', 0.1, 0.1), // the boot is locked to the ski
].map(([name, parent, x, y, z]) => ({ name, parent: parent && (parent.endsWith('*') ? parent.slice(0, -1) : /[LR]$/.test(name) ? parent + name.at(-1) : parent), x, y, z }))
export const boneIndex = Object.fromEntries(BONES.map((b, i) => [b.name, i]))
// A weight on a spring: it lags, overshoots a little and settles.
function swing(o, goal, stiff, damp, dt) {
  const n = Math.ceil(dt / 0.008), f = dt / n
  for (let k = 0; k < n; k++) {
    o.v += ((goal - o.x) * stiff - o.v * damp) * f
    o.x += o.v * f
  }
  return o.x
}
const THIGH = 0.41, SHIN = 0.39, ANKLE = 0.1

const DOWN = new T.Vector3(0, -1, 0)
export class Skeleton {
  constructor() {
    this.root = new T.Group()
    this.root.matrixAutoUpdate = false
    this.bone = {}
    for (const b of BONES) {
      const o = (this.bone[b.name] = new T.Bone()), up = b.parent && BONES[boneIndex[b.parent]]
      o.name = b.name
      o.position.set(b.x - (up?.x || 0), b.y - (up?.y || 0), b.z - (up?.z || 0))
      o.rotation.order = 'ZYX'
      ;(up ? this.bone[b.parent] : this.root).add(o)
    }
    this.uniform = { value: BONES.map(() => new T.Matrix4()) }
    this.rest = BONES.map((b) => new T.Matrix4().makeTranslation(-b.x, -b.y, -b.z))
    this.p = { lean: 0, twist: 0, tuck: 0, air: 0, sit: 0, grab: 0, spread: 0, wobble: 0, plant: 0, flex: 0.3, crash: 0, sink: 0, hill: 0, back: 0 }
    this.arms = [-1, 1].map(() => ({ raise: 0.4, v: 0, swing: 0.8, w: 0 }))
    this.feet = [-1, 1].map(() => ({ lift: 0, pitch: 0 }))
    this.reset()
  }
  reset() {
    this.up = null
    this.hip = 0.68 // height of the hips over the skis
    this.hipV = 0
    this.lastV = null
    this.p.sit = 0
    this.lean = { x: 0, v: 0 } // the legs lead into a turn
    this.body = { x: 0, v: 0 } // the upper body follows
    this.turn = { x: 0, v: 0 }
    this.nod = { x: 0, v: 0 }
    this.travel = 0
  }

  // `s` is the state of the physics, `world` tells where the snow is under each ski.
  pose(s, input, dt, world) {
    const p = this.p, B = this.bone, v = s.speed, air = s.air ? 1 : 0, sit = s.sit || 0, crash = s.crash > 0 ? 1 : 0, t = s.time
    const to = (k, goal, rate = 9) => (p[k] = ease(p[k], goal, rate, dt))
    const wasLean = p.lean
    to('air', air, 9)
    to('sit', sit, 7)
    to('crash', crash, 9)
    to('tuck', s.tuck * clamp(v / 9), 6)
    to('grab', s.grabbing ? 1 : 0, 9)
    to('sink', s.air ? 0 : s.sink || 0, 8)
    // Riding backwards after a backward landing: turn the head round over one shoulder to see the way ahead.
    to('back', s.back ? 1 : 0, 5)
    p.lean = swing(this.lean, s.air || crash ? 0 : clamp(s.edge * clamp(v / 12) * (input.sharp ? 0.92 : 0.78), -0.92, 0.92), 120, 20, dt)
    p.twist = swing(this.turn, s.air ? 0 : clamp(-s.edge * 0.55 - clamp(s.slip, -0.8, 0.8) * 0.5, -0.85, 0.85), 80, 16, dt)
    const body = swing(this.body, p.lean, 85, 17, dt), behind = p.lean - body // how far the upper body is behind
    to('spread', air * smooth(0.1, 0.5, s.airTime) * (s.grabbing || abs(s.flip) > 0.3 ? 0.3 : 1) + (s.rail ? 0.9 : 0), 7)
    const roll = (p.lean - wasLean) / max(dt, 1e-3)
    // How hard it is to stay upright just now: skidding, landing, big hits.
    to('wobble', crash || sit ? 0 : clamp(abs(sin(s.slip)) * smooth(5, 14, v) * 0.55 + s.landing * 1.1 + abs(s.load - 1) * 0.9 + (s.rail ? 0.5 : 0)), 6)
    if (abs(s.edge) > 0.25 && Math.sign(s.edge) !== this.side) {
      this.side = Math.sign(s.edge)
      p.plant = v > 5 && !air ? 1 : 0
      // Up and forward out of the old turn, then down into the new one.
      if (!air && !sit) this.hipV += 0.7 * smooth(3, 11, v)
    }
    to('plant', 0, 4)

    // ---- Which way is up ----
    const n = s.normal, up = new T.Vector3(n[0], n[1], n[2])
    if (!this.up) this.up = up.clone()
    if (s.air) up.lerp(new T.Vector3(0, 1, 0), 0.55).normalize()
    else up.lerp(new T.Vector3(0, 1, 0), 0.18).normalize()
    if (sit || s.rail) up.set(0, 1, 0)
    this.up.lerp(up, 1 - Math.exp(-dt * (s.air ? 3 : 13))).normalize()
    const ahead = new T.Vector3(sin(s.yaw), 0, -cos(s.yaw)), side = new T.Vector3().crossVectors(ahead, this.up).normalize()
    ahead.crossVectors(this.up, side)

    // On a slope to one side the legs angle into the hill, and the body above them stays upright.
    const hill = to('hill', air || sit || crash || s.rail ? 0 : clamp(Math.asin(clamp(side.y, -1, 1)), -0.6, 0.6), 8)

    // ---- Knees: the hips are heavy and travel smoothly, while the skis follow every bump ----
    const skating = s.skate * (v < 5.2 ? 1 : 0), beat = sin(t * 5.4) * skating, late = smooth(0.2, 0.6, s.airTime) * air
    let stand = 0.72 - 0.05 * smooth(4, 18, v) - 0.2 * abs(p.lean) - 0.18 * p.tuck - 0.24 * s.crouch - 0.09 * s.brake - 0.16 * late - 0.12 * p.grab + 0.05 * smooth(0.2, 0, s.airTime) * air - 0.05 * p.wobble
    if (s.snow?.type === 'mogul' && !air) stand -= 0.04
    stand = mix(mix(stand, 0.62, p.sit), 0.6, p.crash)
    const vy = s.air || sit || crash ? 0 : s.vy, kick = this.lastV === null || air || crash ? 0 : clamp(vy - this.lastV, -6, 6)
    this.lastV = s.air ? s.vy : sit || crash ? null : s.vy
    // The skis meet every roll at once. The body has weight, so it carries on, and the knees take up the difference.
    this.hipV -= kick * 0.85
    // The small stuff underfoot: hard snow rattles, powder doesn't.
    this.travel += v * dt
    if (!air && !sit && !crash) this.hipV += (0.35 + 0.65 * (s.snow?.hard ?? 0.6)) * smooth(4, 20, v) * (sin(this.travel * 1.13) + sin(this.travel * 0.71 + 2) + sin(this.travel * 0.37 + 4)) * 1.2 * dt
    const steps = Math.ceil(dt / 0.008)
    for (let k = 0; k < steps; k++) {
      const f = dt / steps
      this.hipV += ((stand - this.hip) * 85 - this.hipV * 15) * f
      // Legs push back harder and harder as they fold up, and go soft before they lock straight.
      this.hipV += (max(0, 0.5 - this.hip) * 420 - max(0, this.hip - 0.8) * 420) * f
      this.hip += this.hipV * f
    }
    if (this.hip < 0.36 || this.hip > 0.88) {
      this.hip = clamp(this.hip, 0.36, 0.88)
      this.hipV *= 0.2
    }
    const h = this.hip, flex = clamp((0.86 - h) / 0.46) // 0 straight, 1 fully bent
    p.flex = flex

    // ---- Hips and back ----
    const nod = swing(this.nod, clamp(-this.hipV * 0.09, -0.2, 0.2), 90, 17, dt)
    const pitch = (0.16 + flex * 0.72 + p.tuck * 0.42 - p.air * 0.12 - s.brake * 0.12) * (1 - p.sit) * (1 - 0.6 * p.crash), L = p.lean
    const over = clamp(L + hill * 0.55, -1, 1) // how far the hips are to the side of the feet
    B.hips.position.set(sin(over) * h * 0.92 + beat * 0.07, cos(over * 0.9) * h, mix(0.0 + flex * 0.32 + s.brake * 0.07, 0.16, p.sit))
    const look = p.back * (s.slip + (s.backSide < 0 ? -PI : PI))
    B.hips.rotation.set(-pitch * 0.42, p.twist * 0.25, -L * 0.6 - hill * 0.25 + behind * 0.25)
    // The upper body stays quieter than the legs: more upright, and turned down the hill.
    const jolt = -nod * 0.5
    B.spine.rotation.set(-pitch * 0.3 + jolt, p.twist * 0.35 + look * 0.08, body * 0.22 - hill * 0.3 + behind * 0.35)
    B.chest.rotation.set(-pitch * 0.28 + jolt, p.twist * 0.4 + look * 0.17, body * 0.2 - hill * 0.25 + behind * 0.35)
    B.neck.rotation.set(pitch * 0.45 + nod * 0.3, -p.twist * 0.4 + look * 0.35, -hill * 0.05)
    B.head.rotation.set(pitch * 0.45 + nod * 0.35, -p.twist * 0.5 + s.edge * 0.42 + s.spinRate * 0.09 * air + look * 0.4, body * 0.12)

    // ---- Legs ----
    const HQ = B.hips.quaternion, stance = 0.145 + 0.02 * flex + 0.05 * abs(L) + 0.05 * p.air + 0.04 * s.brake + 0.03 * p.wobble, hipAt = new T.Vector3(), ankle = new T.Vector3(), dir = new T.Vector3(), fore = new T.Vector3(), foot = new T.Vector3(), M = new T.Matrix4(), tq = new T.Quaternion(), sq = new T.Quaternion(), fq = new T.Quaternion(), e = new T.Euler()
    for (const [i, o] of [-1, 1].entries()) {
      const k = i ? 'R' : 'L', F = this.feet[i], inner = o * over > 0 ? 1 : 0
      foot.set(o * stance, 0, inner * -abs(over) * 0.24 - beat * o * 0.2 - 0.34 * p.sit)
      let lift = 0, tilt = 0
      if (!s.air && !crash && !sit && !s.rail && world) {
        // Each ski finds its own snow.
        const at = (z) => {
          const x = s.x + side.x * foot.x + ahead.x * z, w = s.z + side.z * foot.x + ahead.z * z
          return clamp((world.height(x, w, s.y) - (s.y + side.y * foot.x + ahead.y * z)) * this.up.y, -0.3, 0.3)
        }
        const a = at(0.55), b = at(-0.5)
        lift = (a + b + at(0)) / 3
        tilt = clamp((a - b) / 1.05, -0.35, 0.35)
      }
      F.lift = ease(F.lift, lift, 26, dt)
      F.pitch = ease(F.pitch, tilt, 20, dt)
      foot.y = F.lift + max(0, beat * o) * 0.14 + inner * abs(L) * 0.06 + p.grab * 0.1 + p.crash * 0.16 * (1 + sin(s.tumble * 3 + o))
      if (p.crash > 0.01) foot.x += o * 0.12 * p.crash
      e.set(F.pitch - p.air * 0.12 * (1 - late) + late * 0.1 + p.grab * 0.2 * o + p.crash * 0.4 * o, -s.brake * o * 0.14 * -1 - skating * o * 0.3 + p.grab * o * 0.26 + p.crash * o * 0.5, -L * 0.95, 'YXZ')
      fq.setFromEuler(e)
      ankle.set(0, ANKLE, 0).applyQuaternion(fq).add(foot)
      hipAt.set(o * 0.1, -0.02, 0).applyQuaternion(HQ).add(B.hips.position)
      dir.copy(ankle).sub(hipAt)
      const d = clamp(dir.length(), 0.16, THIGH + SHIN - 0.004), a = (THIGH * THIGH - SHIN * SHIN + d * d) / (2 * d), out = sqrt(max(0, THIGH * THIGH - a * a))
      dir.normalize()
      // The knees bend towards the ski tips, a little apart, and drive into the turn.
      fore.set(o * (0.12 + 0.16 * flex) + L * 0.6, 0, -1).applyQuaternion(tq.setFromAxisAngle(DOWN, -fq.y * 1.6))
      fore.addScaledVector(dir, -fore.dot(dir)).normalize()
      const knee = hipAt.clone().addScaledVector(dir, a).addScaledVector(fore, out)
      const aim = (q, from, end) => {
        const y = from.clone().sub(end).normalize(), z = fore.clone().negate()
        z.addScaledVector(y, -z.dot(y)).normalize()
        return q.setFromRotationMatrix(M.makeBasis(new T.Vector3().crossVectors(y, z), y, z))
      }
      aim(tq, hipAt, knee)
      aim(sq, knee, hipAt.clone().addScaledVector(dir, d))
      B['thigh' + k].quaternion.copy(HQ).invert().multiply(tq)
      B['shin' + k].quaternion.copy(tq).invert().multiply(sq)
      B['foot' + k].quaternion.copy(sq).invert().multiply(fq)
    }

    // ---- Arms: they have weight, so they lag, swing and catch your balance ----
    const chestPitch = pitch, soft = smooth(0.15, 0.6, p.sink)
    for (const [i, o] of [-1, 1].entries()) {
      const k = i ? 'R' : 'L', A = this.arms[i], outer = o * L < 0 ? 1 : 0, turning = abs(L)
      let raise = 0.34 + outer * turning * 0.55 + p.spread * 0.85 + p.wobble * (0.42 + 0.22 * sin(t * 8 + o * 1.4)) + soft * 0.3 - p.tuck * 0.42 + s.brake * 0.25
      let reach = 0.62 + (1 - outer) * turning * 0.3 + p.wobble * 0.13 * cos(t * 7 + o) - p.spread * 0.35 + skating * sin(t * 5.4 + 1.57) * 0.75 + p.plant * (o === this.side ? 0.5 : -0.1) - p.tuck * 0.3
      // Long in the air: small circles.
      const wheel = smooth(0.7, 1.3, s.airTime) * air * (1 - p.grab)
      raise += wheel * 0.3 * sin(t * 8 + o * 0.8)
      reach += wheel * 0.55 * cos(t * 8 + o * 0.8)
      if (p.grab > 0.01) {
        raise = mix(raise, o > 0 ? 0.12 : 1.5, p.grab)
        reach = mix(reach, o > 0 ? 0.35 : -0.3, p.grab)
      }
      raise = mix(mix(raise, 0.12, p.sit), 1.3 + 0.6 * sin(s.tumble * 4 + o), p.crash)
      reach = mix(mix(reach, 0.75, p.sit), 0.9 * sin(s.tumble * 3.1 + o * 2), p.crash)
      A.v += clamp(kick, -4, 4) * 0.8 - o * clamp(roll, -5, 5) * 0.12 * dt * 30
      A.w += clamp(kick, -4, 4) * 0.35
      for (let q = 0; q < steps; q++) {
        const f = dt / steps
        A.v += ((raise - A.raise) * 90 - A.v * 15) * f
        A.raise = clamp(A.raise + A.v * f, -0.1, 1.95)
        A.w += ((reach - A.swing) * 95 - A.w * 16) * f
        A.swing += A.w * f
      }
      const bend = clamp(0.95 + p.tuck * 0.75 - p.spread * 0.55 - A.raise * 0.18 - p.wobble * 0.2 - p.grab * (o > 0 ? 0.75 : 0.3) - p.plant * (o === this.side ? 0.45 : 0) - skating * 0.3 - p.crash * 0.4, 0.1, 2.1)
      B['upperArm' + k].rotation.set(A.swing + chestPitch * (1 - p.grab * 0.8), -o * 0.12 * p.tuck, o * A.raise)
      B['foreArm' + k].rotation.set(bend, 0, -o * (0.1 + p.tuck * 0.3))
      B['hand' + k].rotation.set(-0.15, 0, 0)
      // Poles trail behind the hands, and swing forward to touch the snow at the start of a turn.
      const pole = B['pole' + k], total = A.swing + bend - 0.15, planted = o === this.side ? p.plant : 0
      pole.rotation.set(-total - mix(mix(0.72, 1.35, p.tuck), 0.05, planted) - p.spread * 0.25, 0, o * (0.1 + 0.2 * p.spread) - o * A.raise * 0.7)
      pole.scale.setScalar(p.sit > 0.5 ? 0.001 : 1)
    }

    // ---- Where it all stands; falls and flips turn about the middle of the body ----
    const base = new T.Quaternion().setFromRotationMatrix(M.makeBasis(side, this.up, ahead.clone().negate())), turn = new T.Quaternion(), at = new T.Vector3(s.x, s.y, s.z), pivot = new T.Vector3(0, 0.8, 0)
    at.addScaledVector(this.up, -p.sink)
    if (crash) {
      const r = s.tumble
      turn.setFromEuler(e.set(-r * 1.3, r * 0.35, sin(r * 0.9) * 0.9, 'XYZ'))
      pivot.y = 0.55 + 0.25 * abs(sin(r * 1.4))
      at.addScaledVector(this.up, p.sink * 0.5)
    } else if (abs(s.flip) > 0.01) turn.setFromAxisAngle(new T.Vector3(1, 0, 0), -s.flip)
    const lowered = new T.Vector3(0, -0.8, 0).applyQuaternion(turn).add(pivot).applyQuaternion(base).add(at)
    this.root.matrix.compose(lowered, base.multiply(turn), new T.Vector3(1, 1, 1))
    this.root.updateMatrixWorld(true)
    for (const [i, b] of BONES.entries()) this.uniform.value[i].multiplyMatrices(B[b.name].matrixWorld, this.rest[i])
  }
}
