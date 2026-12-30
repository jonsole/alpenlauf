// The skier's physics: free movement over the snow, edges, air, tricks, falls and collisions.
// Runs at a fixed step and knows nothing about drawing. `emit(event, data)` reports what happened.
import { clamp, mix, ease, turnTo, smooth, hypot, sin, cos, abs, max, min, sqrt, atan2, PI, TAU } from './math.js'

export const GRAVITY = 9.81
export const FIXED = 1 / 120

export function spawn(world, x, z, yaw) {
  return {
    x, z, y: world.height(x, z),
    vx: 0, vy: 0, vz: 0,
    yaw, // where the skis point: 0 is north, clockwise, so forward is (sin yaw, -cos yaw)
    back: 0, // 1 while riding backwards after a backward landing: the skis travel tail first
    backSide: 1, // which shoulder the head looks over while riding backwards: 1 left, -1 right
    edge: 0, // -1..1, how far the skis are tipped into a turn
    slip: 0, // angle between the skis and the direction of travel
    speed: 0,
    air: false, airTime: 0, apex: 0, spin: 0, flip: 0, spinRate: 0, flipRate: 0, grab: 0, spun: 0,
    crouch: 0, tuck: 0, brake: 0, skate: 0,
    landing: 0, load: 1, // compression after a landing, and the g-force through the legs
    crash: 0, tumble: 0,
    sink: 0, // how deep in the powder (m)
    snow: world.surface(x, z),
    normal: world.normal(x, z),
    rail: null, grind: 0,
    carve: 0, chain: 0, chainTime: 0, lastTree: null,
    time: 0, top: 0, distance: 0, descent: 0,
    safe: { x, z, yaw },
  }
}

const forward = (yaw) => [sin(yaw), -cos(yaw)]

export function step(p, input, world, dt, emit) {
  p.time += dt
  p.chainTime = max(0, p.chainTime - dt)
  if (p.chain && !p.chainTime && !p.air) {
    emit('bank', p.chain)
    p.chain = 0
  }
  p.landing = max(0, p.landing - dt * 2.2)
  p.tuck = ease(p.tuck, !p.crash && !p.air ? input.tuck * (1 - input.brake) : 0, 7, dt)
  p.brake = ease(p.brake, !p.crash && !p.air ? input.brake : 0, 9, dt)
  if (p.rail) slide(p, input, world, dt, emit)
  else if (p.air) fly(p, input, world, dt, emit)
  else glide(p, input, world, dt, emit)
  const x = p.x, z = p.z
  collide(p, world, emit)
  // Pushed aside by something solid: stay on the snow.
  if (!p.air && (p.x !== x || p.z !== z)) p.y = world.height(p.x, p.z, p.y)
  p.speed = hypot(p.vx, p.vy, p.vz)
  p.top = max(p.top, p.speed)
  p.distance += p.speed * dt
  p.descent += max(0, -p.vy * dt)
}

function glide(p, input, world, dt, emit) {
  const snow = (p.snow = world.surface(p.x, p.z, p.y)),
    n = (p.normal = world.normal(p.x, p.z, 0.6, p.y))
  const flat = hypot(p.vx, p.vz),
    speed = hypot(p.vx, p.vy, p.vz)
  // In powder you stand up to your waist. With speed the skis float up, and every turn dives back in.
  const deep = snow.type === 'powder' ? (0.45 + 0.65 * snow.deep) * mix(0.66, 1.16, snow.light ?? 0.75) * (1 - 0.7 * (snow.packed || 0)) : 0
  p.sink = ease(p.sink, deep * (1 - 0.42 * smooth(3, 18, speed) + 0.18 * abs(p.edge) + 0.3 * p.landing), 5, dt)
  if (p.crash > 0) {
    // Sliding and rolling after a fall.
    p.crash -= dt
    p.tumble += dt * min(9, 1.5 + speed * 0.8)
    const drag = Math.exp(-dt * (snow.type === 'ice' ? 0.7 : 1.7))
    p.vx *= drag
    p.vz *= drag
    if (p.crash <= 0) {
      p.crash = p.tumble = 0
      const down = atan2(n[0], -n[2])
      if (n[1] < 0.995) p.yaw = down
      p.back = 0
      p.vx *= 0.3
      p.vz *= 0.3
      emit('up')
    }
  } else {
    // Steering. The skis turn first, and the skier follows as the edges bite.
    const steer = clamp(input.steer, -1, 1)
    p.edge = ease(p.edge, steer * (input.sharp ? 1.3 : 1), abs(steer) > abs(p.edge) ? 6.5 : 8, dt)
    const quick = mix(2.5, 1.02, smooth(3, 27, speed)) * mix(1, 0.62, p.tuck) * mix(1, 1.3, p.brake) * (snow.type === 'powder' ? 0.86 : 1)
    p.yaw += p.edge * quick * dt
    // Riding backwards ends once the skis have been turned to face the way we are travelling.
    if (p.back) {
      const _course = flat > 0.4 ? atan2(p.vx, -p.vz) : p.yaw + PI
      if (abs(turnTo(p.yaw, _course)) < PI / 4) p.back = 0
    }
    // Riding backwards, the skis lead tail first: `dir` is the way they point for travel.
    const b0 = p.back ? PI : 0
    const course = flat > 0.4 ? atan2(p.vx, -p.vz) : p.yaw + b0
    let off = turnTo(p.yaw + b0, course)
    if (abs(steer) < 0.05 && speed > 1.5) p.yaw += clamp(off, -1, 1) * 2.6 * dt
    // Let go, and the skis drift gently towards the fall line.
    if (abs(steer) < 0.05 && !input.brake && n[1] < 0.9985) p.yaw += sin(turnTo(p.yaw + b0, atan2(n[0], -n[2]))) * 0.42 * smooth(0, 6, speed) * dt
    off = turnTo(course, p.yaw + b0)
    p.slip = off
    const slope = sqrt(max(0, 1 - n[1] * n[1]))

    // Gravity along the snow.
    p.vx += GRAVITY * n[1] * n[0] * dt
    p.vz += GRAVITY * n[1] * n[2] * dt
    if (speed > 0.05) {
      // Turning around while riding backwards: let the skis pivot without dragging travel along, so they can face forward.
      const pivot = p.back && abs(steer) > 0.3
      // The edges swing the direction of travel round to the skis, as fast as they can hold.
      const bite = snow.grip * (input.sharp ? 1.25 : 1) * (1 - 0.45 * p.brake) * p.load
      const turn = pivot ? 0 : clamp(off, -1, 1) * min(1, (bite / max(speed, 2.5)) * dt * 1.25 / max(0.12, min(1, abs(off))))
      const c = cos(turn), s = sin(turn)
      ;[p.vx, p.vz] = [p.vx * c - p.vz * s, p.vx * s + p.vz * c]
      // Whatever the edges can't hold skids, and that costs speed.
      const sideways = abs(sin(off))
      const deep = snow.deep
      let slow = snow.friction * (1 - 0.3 * (snow.packed || 0)) * GRAVITY * n[1]
      slow += (snow.drag + deep * 0.0028) * (snow.type === 'powder' ? mix(0.62, 1.12, snow.light ?? 0.75) : 1) * (1 - 0.5 * p.tuck) * speed * speed
      slow += sideways * (snow.type === 'ice' ? 1.9 : 4.1) * smooth(0, 6, speed) + abs(p.edge) * 0.28 * smooth(2, 12, speed)
      slow += p.brake * mix(9.5, 4.2, snow.type === 'ice' ? 1 : 0)
      const keep = max(0, 1 - (slow * dt) / speed)
      p.vx *= keep
      p.vz *= keep
    }
    // Poling and skating on the flat.
    const [fx, fz] = forward(p.yaw + b0), rise = -(fx * n[0] + fz * n[2]) / n[1]
    // Uphill, step by step: slow, but no hollow is a trap.
    const climbs = input.tuck && !input.brake && speed < 1.7 && rise > 0.03 && rise < 0.8
    if (climbs) {
      p.vx = ease(p.vx, fx * 1.4, 9, dt)
      p.vz = ease(p.vz, fz * 1.4, 9, dt)
    }
    p.skate = ease(p.skate, climbs || (input.tuck && speed < 5.2 && slope < 0.16) ? 1 : 0, 6, dt)
    if (p.skate > 0.1 && !climbs) {
      p.vx += fx * 3.4 * p.skate * dt
      p.vz += fz * 3.4 * p.skate * dt
    }
    // Skis across a slope don't slide when standing still. Stopped, the skier can step round to face forwards again.
    if (speed < 0.7 && !input.tuck && (p.brake > 0.5 || slope < 0.045)) p.vx = p.vz = p.back = 0

    // Hold to crouch, let go to pop.
    if (input.jump) p.crouch = min(1, p.crouch + dt * 2.4)
    else if (p.crouch > 0) {
      const pop = 2.3 + 3.1 * p.crouch
      p.crouch = 0
      p.vy = -(p.vx * n[0] + p.vz * n[2]) / n[1] + pop * n[1]
      p.vx += n[0] * pop * 0.5
      p.vz += n[2] * pop * 0.5
      return takeOff(p, input, emit, true, world)
    }
    const v = hypot(p.vx, p.vz)
    p.carve = abs(p.edge) * smooth(4, 12, v)
    if (snow.type === 'powder') world.press(p.x, p.z, dt * 9)
    if (snow.type === 'powder' && v > 7 && p.carve > 0.5) emit('slash', dt * snow.deep)
    if (v > 6 && abs(p.slip) < 0.6 && n[1] > 0.8) p.safe = { x: p.x, z: p.z, yaw: p.yaw }
  }

  // Move, then see whether the ground has dropped away.
  const x = p.x + p.vx * dt, z = p.z + p.vz * dt
  // How fast the snow is rising under the skis, measured over the last step: at a lip the slope ahead must not count.
  const steepest = 4 * hypot(p.vx, p.vz), climb = clamp(p.vy, -steepest, steepest)
  const look = 0.11
  const ahead = world.height(x + p.vx * look, z + p.vz * look, p.y),
    free = p.y + climb * (dt + look) - 0.5 * GRAVITY * look * look
  p.x = x
  p.z = z
  const y = world.height(x, z, p.y)
  // Straight into the face of a jump, from the wrong side.
  if ((y - p.y) / dt > 5 * hypot(p.vx, p.vz) + 2 && y - p.y > 0.12) {
    p.x -= p.vx * dt * 1.5
    p.z -= p.vz * dt * 1.5
    p.y = world.height(p.x, p.z, p.y)
    p.vx *= -0.25
    p.vz *= -0.25
    p.vy = 0
    if (speed > 6) fall(p, emit, speed * 0.7)
    return
  }
  if (hypot(p.vx, p.vz) > 4 && p.y + climb * dt - 0.5 * GRAVITY * dt * dt > y + 1e-4 && free - ahead > (p.snow.type === 'mogul' ? 0.42 : 0.07)) {
    p.y = max(y, p.y + climb * dt)
    p.vy = climb
    return takeOff(p, input, emit, false, world)
  }
  const rise = (y - p.y) / dt
  // Compression: how sharply the slope bends upwards.
  p.load = ease(p.load, clamp(1 + clamp(rise - p.vy, -6, 6) / (GRAVITY * 0.12) * 0.16, 0.5, 1.5), 7, dt)
  p.y = y
  // A slope that bends turns the speed upwards or downwards. It doesn't add any.
  const up = clamp(rise, -steepest, steepest), k = clamp(hypot(p.vx, climb, p.vz) / (hypot(p.vx, up, p.vz) || 1), 0.8, 1.2)
  p.vx *= k
  p.vz *= k
  p.vy = up * k
}

function takeOff(p, input, emit, jumped, world) {
  p.sink = 0
  // Straight up out of the pipe, to come down on the same wall.
  const out = world.wall?.(p.x, p.z)
  p.pipe = !!out
  if (out) {
    const o = p.vx * out[0] + p.vz * out[1]
    if (o > 0) {
      const back = clamp(4.4 / max(1, p.vy), 0.35, 1.6)
      p.vx -= out[0] * (o + back)
      p.vz -= out[1] * (o + back)
    } else p.pipe = false
  }
  p.air = true
  p.airTime = 0
  p.spin = p.flip = p.spun = p.grab = 0
  p.spinRate = p.edge * 1.6
  p.flipRate = 0
  p.apex = p.y
  p.from = p.y
  p.held = { tuck: input.tuck, brake: input.brake }
  p.crouch = 0
  emit('air', { jumped })
}

function fly(p, input, world, dt, emit) {
  p.airTime += dt
  p.vy -= GRAVITY * dt
  const drag = 1 - 0.0022 * hypot(p.vx, p.vy, p.vz) * dt
  p.vx *= drag
  p.vz *= drag
  p.x += p.vx * dt
  p.y += p.vy * dt
  p.z += p.vz * dt
  p.apex = max(p.apex, p.y)
  const ground = world.height(p.x, p.z, p.y),
    height = p.y - ground
  p.height = height
  // Keys held since before take-off don't start a flip.
  if (!input.tuck) p.held.tuck = 0
  if (!input.brake) p.held.brake = 0
  const flip = (p.held.tuck ? 0 : input.tuck) - (p.held.brake ? 0 : input.brake)
  p.spinRate = ease(p.spinRate, clamp(input.steer, -1, 1) * (input.sharp ? 5.9 : 5.1), abs(input.steer) > 0.05 ? 7 : 2.5, dt)
  p.flipRate = ease(p.flipRate, flip * 5.6, flip ? 7 : 3, dt)
  p.spin += p.spinRate * dt
  p.yaw += p.spinRate * dt
  p.flip += p.flipRate * dt
  p.edge = ease(p.edge, 0, 5, dt)
  p.grab += input.sharp && p.airTime > 0.15 ? dt : 0
  p.grabbing = input.sharp && p.airTime > 0.15
  if (!flip && abs(p.flip) > 0.02) {
    // Let go, and the skier spots the landing: the nearest whole turn.
    const goal = Math.round(p.flip / TAU) * TAU
    p.flip = ease(p.flip, goal, 3.2, dt)
    p.flipRate *= 1 - 4 * dt
  }
  if (catchRail(p, world, emit)) return
  if (p.y <= ground) land(p, world, emit, ground)
}

function land(p, world, emit, ground) {
  const n = (p.normal = world.normal(p.x, p.z, 0.6, p.y + 1)),
    snow = (p.snow = world.surface(p.x, p.z, p.y + 1))
  p.y = ground
  const hit = -(p.vx * n[0] + p.vy * n[1] + p.vz * n[2])
  p.vx += n[0] * hit
  p.vy += n[1] * hit
  p.vz += n[2] * hit
  p.air = false
  p.grabbing = false
  const speed = hypot(p.vx, p.vz),
    drop = p.from - ground
  let off = speed > 2 ? turnTo(atan2(p.vx, -p.vz), p.yaw) : 0
  const upside = abs(turnTo(0, p.flip)),
    soft = snow.type === 'powder' ? 1 : 0
  // On a pipe wall the skis swing round by themselves.
  if (p.pipe || world.wall?.(p.x, p.z)) {
    if (speed > 1.5) p.yaw += off > 0 ? -max(0, off - 0.3) : -min(0, off + 0.3)
    off = clamp(off, -0.3, 0.3)
    p.pipe = false
    p.back = 0
  }
  const sideways = abs(abs(off) - PI / 2) < mix(0.42, 0.24, soft) && speed > 9
  p.landing = clamp(hit / 9)
  p.load = 1
  emit('land', { hit, soft })
  if (hit > mix(12.5, 23, soft) || upside > 1.25 || (sideways && p.airTime > 0.5)) return fall(p, emit, hit)
  // Landing backwards: stay backwards only while the skis still point opposite to travel.
  const stillBack = p.back && speed > 2 && abs(off) > PI / 3
  if (stillBack || (speed > 2 && abs(off) > PI / 2)) {
    if (!p.back) p.backSide = Math.sign(off) || 1
    p.back = 1
    off = speed > 2 ? turnTo(atan2(p.vx, -p.vz), p.yaw + PI) : 0
  } else {
    p.back = 0
  }
  const keep = 1 - 0.035 * max(0, hit - 5) - 0.25 * abs(sin(off))
  p.vx *= max(0.35, keep)
  p.vz *= max(0.35, keep)
  score(p, emit, drop, soft)
  p.flip = p.spin = 0
}

function score(p, emit, drop, soft) {
  const rail = p.grind
  p.grind = 0
  if (p.airTime < 0.55 && rail < 2) return
  const parts = []
  let points = Math.round(p.airTime * 60)
  const flips = Math.round(p.flip / TAU),
    turns = Math.round(abs(p.spin) / PI)
  if (rail >= 2) {
    parts.push(Math.round(rail) + ' m rail')
    points += Math.round(rail * 32)
  }
  if (flips) {
    parts.push((abs(flips) > 1 ? ['', '', 'Double ', 'Triple '][min(3, abs(flips))] : '') + (flips > 0 ? 'front flip' : 'backflip'))
    points += 450 * abs(flips) ** 1.5
  }
  if (turns) {
    parts.push(turns * 180 + '')
    points += 120 * turns ** 1.35
  }
  if (p.grab > 0.35) {
    parts.push('grab')
    points += Math.round(220 * min(2, p.grab))
  }
  if (drop > 7) {
    parts.push(Math.round(drop) + ' m drop')
    points += Math.round(drop * 26)
  }
  if (!parts.length) {
    if (p.airTime < 0.9) return
    parts.push('Air ' + p.airTime.toFixed(1) + ' s')
  }
  if (soft && drop > 7) points *= 1.2
  add(p, Math.round(points / 10) * 10, parts.join(' + '), emit)
}
function add(p, points, name, emit) {
  p.links = p.chainTime > 0 ? (p.links || 1) + 1 : 1
  p.chain += points
  p.chainTime = 4.5
  emit('trick', { name: name[0].toUpperCase() + name.slice(1), points, links: p.links })
}

// ---- Rails and boxes ----
export const railY = (r, s) => mix(r.y0, r.y1, s / r.len) + r.arch * 4 * (s / r.len) * (1 - s / r.len)
const railSlope = (r, s) => (r.y1 - r.y0 + 4 * r.arch * (1 - 2 * s / r.len)) / r.len
function catchRail(p, world, emit) {
  const here = world.square?.(p.x, p.z)
  if (!here || p.vy > 1.5 || p.offRail > p.time) return false
  for (const r of here.rails) {
    const x = p.x - r.x0, z = p.z - r.z0, s = x * r.dx + z * r.dz, side = x * r.dz - z * r.dx, v = p.vx * r.dx + p.vz * r.dz
    if (s < -0.3 || s > r.len - 0.5 || abs(side) > 0.95 || abs(v) < 2) continue
    const y = railY(r, clamp(s, 0, r.len))
    if (p.y > y + 0.06 || p.y < y - 0.75) continue
    p.rail = { r, s: clamp(s, 0, r.len), v }
    p.air = false
    p.flip = Math.round(p.flip / TAU) * TAU
    p.crouch = 0
    emit('rail', {})
    return true
  }
  return false
}
function slide(p, input, world, dt, emit) {
  const g = p.rail, r = g.r, slope = railSlope(r, g.s)
  g.v += (-GRAVITY * slope - Math.sign(g.v) * 0.45) * dt
  g.s += g.v * dt
  p.grind += abs(g.v) * dt
  p.edge = ease(p.edge, clamp(input.steer, -1, 1), 7, dt)
  p.yaw += p.edge * 4 * dt
  p.spin += p.edge * 4 * dt
  p.x = r.x0 + r.dx * g.s
  p.z = r.z0 + r.dz * g.s
  const along = clamp(g.s, 0, r.len)
  p.y = railY(r, along)
  p.vx = r.dx * g.v
  p.vz = r.dz * g.v
  p.vy = railSlope(r, along) * g.v
  let pop = 0
  if (input.jump) p.crouch = min(1, p.crouch + dt * 2.4)
  else if (p.crouch > 0) pop = 2.6 + 2.6 * p.crouch
  if (pop || g.s < 0 || g.s > r.len || abs(g.v) < 0.6) {
    const { spin, grind } = p
    p.rail = null
    p.offRail = p.time + 0.5
    p.vy += pop
    takeOff(p, input, emit, !!pop, world)
    p.spin = spin
    p.grind = grind
  }
}

export function fall(p, emit, hit = 8) {
  if (p.crash) return
  p.crash = clamp(0.9 + hit * 0.07, 1.2, 2.3)
  p.chain = p.chainTime = p.edge = p.crouch = p.flip = p.spin = 0
  p.air = false
  p.rail = null
  p.grind = 0
  emit('fall', { hit })
}

// Who lands on a rock or a roof slides off it, at most this far (m) in a step.
const OUT = 0.3
function collide(p, world, emit) {
  if (p.rail) return
  // The bridge has a railing on both sides.
  const d = world.deck?.(p.x, p.z, p.y)
  if (d && abs(d.v) > d.b.half - 0.5 && p.y < d.top + 1.3) {
    const s = Math.sign(d.v), nx = d.b.dz * s, nz = -d.b.dx * s, out = p.vx * nx + p.vz * nz, back = abs(d.v) - (d.b.half - 0.5)
    p.x -= nx * back
    p.z -= nz * back
    if (out > 0) {
      p.vx -= nx * out * 1.2
      p.vz -= nz * out * 1.2
    }
  }
  const flat = hypot(p.vx, p.vz)
  for (const t of world.near(p.x, p.z, 4.5)) {
    const dx = p.x - t.x, dz = p.z - t.z, d = hypot(dx, dz)
    if (p.y > t.y + t.h) continue
    const r = t.r + 0.32
    if (d < r) {
      const nx = d ? dx / d : 1, nz = d ? dz / d : 0, into = -(p.vx * nx + p.vz * nz), push = min(r - d, OUT)
      p.x += nx * push
      p.z += nz * push
      if (into > 0) {
        p.vx += nx * into * 1.25
        p.vz += nz * into * 1.25
        if (into > 4.2) {
          emit('hit', { tree: t })
          fall(p, emit, into)
        }
      }
    } else if (!t.rock && d < 1.75 && flat > 11 && !p.crash && p.lastTree !== t.id) {
      p.lastTree = t.id
      add(p, 60, 'Close shave', emit)
    }
  }
  for (const b of world.solids) {
    const x = p.x - b.x, z = p.z - b.z
    if (x * x + z * z > b.reach * b.reach || p.y > b.top) continue
    const c = cos(b.turn), s = sin(b.turn), u = x * c - z * s, v = x * s + z * c, l = b.l + 0.35, w = b.w + 0.35
    if (abs(u) > l || abs(v) > w) continue
    const du = l - abs(u), dv = w - abs(v)
    let nu = 0, nv = 0
    if (du < dv) nu = Math.sign(u) || 1
    else nv = Math.sign(v) || 1
    const push = min(du, dv, OUT), nx = nu * c + nv * s, nz = -nu * s + nv * c, into = -(p.vx * nx + p.vz * nz)
    p.x += nx * push
    p.z += nz * push
    if (into > 0) {
      p.vx += nx * into * 1.1
      p.vz += nz * into * 1.1
      if (into > 6) {
        emit('hit', {})
        fall(p, emit, into)
      }
    }
  }
  // The sides of the map are high and wild: turn people back before the edge.
  if (p.x < -3950 || p.x > 3950 || p.z < -6250 || p.z > 1650) emit('lost')
}
