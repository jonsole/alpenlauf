// Snow in the air: powder thrown up by the skis, spindrift over the ground, falling flakes, chimney smoke.
import * as T from 'three'
import { U, COMMON, SHADOW } from './light.js'
import { SNOW_DATA } from './terrain.js'
import { clamp, mix, min, max, hypot, sin, cos, abs, PI } from './math.js'

// Puts a point outside the picture on every side. vec4(2.0) would not do: that is its top right corner,
// where a quarter of a big point still shows.
export const HIDE = 'gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0;'

const R = (a = 1) => (Math.random() - 0.5) * 2 * a

// Clouds of snow are lit like clouds: bright where the sun shines through, blue in the shade.
const CLOUD_LIGHT = /* glsl */ `
vec3 cloudLight(vec3 pos, vec3 n, float dense) {
  vec3 view = normalize(cameraPosition - pos);
  float sun = texture2D(uShade, worldUv(pos.xz)).r * (1.0 - 0.93 * uCloud), ahead = pow(sat(dot(-view, uSunDir)), 5.0);
  return uFill * (0.95 + 0.15 * n.y) + uSunColor * sun * (0.3 + 0.42 * sat(dot(n, uSunDir) * 0.6 + 0.4) + 1.15 * ahead * (1.0 - dense * 0.6)) + lampLight(pos, vec3(0.0, 1.0, 0.0)) * 0.8;
}
`

export class Powder {
  constructor(stage, count) {
    this.n = count
    this.next = 0
    this.turn = 0
    this.p = new Float32Array(count * 3)
    this.v = new Float32Array(count * 3)
    this.look = new Float32Array(count * 4) // size, opacity, kind (0 cloud, 1 grain), seed
    this.age = new Float32Array(count).fill(1)
    this.life = new Float32Array(count).fill(1)
    this.size = new Float32Array(count)
    this.thick = new Float32Array(count)
    this.rate = min(1, 0.45 + count / 6000) // fewer but bigger clouds where there is less room for them
    this.who = { value: new T.Vector3(0, -999, 0) }
    const g = new T.BufferGeometry()
    this.at = new T.BufferAttribute(this.p, 3).setUsage(T.DynamicDrawUsage)
    this.attr = new T.BufferAttribute(this.look, 4).setUsage(T.DynamicDrawUsage)
    g.setAttribute('position', this.at)
    g.setAttribute('aLook', this.attr)
    this.mesh = new T.Points(g, new T.ShaderMaterial({
      uniforms: { ...U, uWho: this.who }, transparent: true, depthWrite: false,
      vertexShader: COMMON + `uniform vec3 uWho; attribute vec4 aLook; varying vec4 vLook; varying vec3 vPos; varying vec3 vRight, vUpper, vThrough, vAir; void main() {
        float least = aLook.z > 0.5 ? 0.004 : 0.022; if (aLook.y <= least) { ${HIDE} return; } // most of them are over
        vec4 q = viewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * q; float d = max(-q.z, 0.05), s = aLook.x / (uPixel * d); vPos = position; vLook = aLook;
        vRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); vUpper = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vLook.y *= (aLook.z > 0.5 ? smoothstep(0.25, 1.6, d) : smoothstep(2.6, 8.0, d)) * min(1.0, s * s); gl_PointSize = clamp(s, 1.2, 420.0);
        // The air may be full of snow, but you can always make out the skier through it.
        vec3 see = uWho - cameraPosition, off = position - cameraPosition; float far = length(see); see /= far; float t = dot(off, see);
        if (aLook.z < 0.5) vLook.y *= mix(0.3, 1.0, max(smoothstep(0.35, 1.7, length(off - see * t)), smoothstep(far - 0.5, far + 0.4, t)));
        if (vLook.y <= least) { ${HIDE} return; }
        hazeAt(position, vThrough, vAir); }`,
      fragmentShader: COMMON + SHADOW + CLOUD_LIGHT + `varying vec4 vLook; varying vec3 vPos, vRight, vUpper, vThrough, vAir; void main() {
        vec2 c = gl_PointCoord * 2.0 - 1.0; c.y = -c.y; float r = dot(c, c); if (r > 1.0) discard; float a, lump = 0.8; vec3 n;
        if (vLook.z > 0.5) { r *= 1.0 + 0.9 * vnoise(c * 1.6 + vLook.w * 90.0); a = 1.0 - smoothstep(0.6, 1.0, r); n = normalize(vRight * c.x + vUpper * c.y + vec3(0.0, 0.3, 0.0)); lump = 0.45 + 0.45 * dot(n, uSunDir); }
        else { vec2 q = c * 1.7 + vLook.w * 60.0; float t = vnoise(q * 1.3 + uTime * 0.2) * 0.55 + vnoise(q * 3.1) * 0.3 + vnoise(q * 7.0) * 0.15; float f = 1.0 - r; a = f * smoothstep(0.3, 0.72, t + f * 0.3); lump = t * 0.9 + 0.32 * dot(vRight * c.x + vUpper * c.y, uSunDir); n = normalize(vRight * c.x + vUpper * c.y + vec3(0.0, 0.4, 0.0)); }
        a *= vLook.y; if (a < 0.004) discard;
        // Billows: bright on the side of the sun and blue in the folds, or white snow would not show against white snow.
        vec3 col = cloudLight(vPos, n, a) * mix(vec3(0.4, 0.55, 0.78), vec3(1.2, 1.17, 1.13), smoothstep(0.24, 0.66, lump)) * (vLook.z > 0.5 ? 1.1 + 1.4 * step(0.8, fract(vLook.w * 37.0 + uTime * 3.0)) : 0.94);
        gl_FragColor = vec4(col * vThrough + vAir, a); }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 8
    stage.scene.add(this.mesh)
  }
  // size: across (m) at the start; it grows as it ages. Grains fly on, clouds are soon stopped by the air.
  puff(x, y, z, vx, vy, vz, size, life, thick, grain = 0) {
    const i = this.next
    this.next = (i + 1) % this.n
    this.p.set([x, y, z], i * 3)
    this.v.set([vx, vy, vz], i * 3)
    this.age[i] = 0
    this.life[i] = life
    this.size[i] = size
    this.thick[i] = thick
    this.look[i * 4 + 2] = grain
    this.look[i * 4 + 3] = Math.random()
  }
  // A burst off the edges in a turn. `amount` 0..1, `side` is where it flies: -1 left, 1 right.
  spray(p, amount, side, powdery, dt) {
    const v = p.speed, fx = sin(p.yaw), fz = -cos(p.yaw), rx = cos(p.yaw), rz = sin(p.yaw)
    const smoke = min(1, powdery * 1.6)
    let n = amount * (70 + 170 * amount) * dt
    n = Math.floor(n + Math.random())
    for (let k = 0; k < n; k++) {
      const along = R(0.85) - 0.15, w = 0.25 + Math.random() * 0.75, out = side * v * (0.13 + 0.2 * amount) * w + R(0.5), up = v * (0.09 + 0.17 * amount) * (0.35 + Math.random()) + 0.5, keep = 0.62 + 0.25 * Math.random()
      const x = p.x + fx * along + rx * side * 0.32, z = p.z + fz * along + rz * side * 0.32, y = p.y + 0.06
      if (Math.random() < smoke) this.puff(x, y, z, p.vx * keep + rx * out, p.vy * keep + up, p.vz * keep + rz * out, (0.2 + 0.36 * Math.random()) * (0.7 + powdery * 0.7), 0.5 + 0.7 * Math.random() * (0.6 + powdery * 0.8), (0.2 + 0.26 * powdery) * (0.5 + 0.5 * amount))
      for (let g = 0; g < 2; g++) this.puff(x, y, z, p.vx * keep + rx * out * 1.35 + R(1.1), p.vy * keep + up * 1.3 + R(0.7), p.vz * keep + rz * out * 1.35 + R(1.1), 0.014 + 0.026 * Math.random(), 0.7 + 0.5 * Math.random(), 0.95, 1)
    }
  }
  // Deep snow flies: a splash off the shins to both sides, handfuls of it over the shoulders,
  // and a plume that hangs in the air behind.
  deep(p, dt) {
    const v = p.speed, fast = min(1, v / 10), sink = min(1, (p.sink || 0) / 0.5), turn = abs(p.edge) * min(1, v / 9), light = p.snow.light ?? 1, dust = mix(0.05, 1.12, clamp((light - 0.3) / 0.65)), much = fast * (0.35 + 0.65 * sink) * dust
    if (fast < 0.05) return
    const fx = sin(p.yaw), fz = -cos(p.yaw), rx = -fz, rz = fx, some = (n) => Math.floor(n * this.rate * dt + Math.random()), big = 1.35 - 0.35 * this.rate, out = p.edge > 0 ? -1 : 1
    for (let k = some(320 * much); k > 0; k--) {
      const s = Math.random() < 0.5 + 0.35 * turn * out ? 1 : -1, a = Math.random(), f = 0.55 - a * 0.7, w = 1.2 + v * (0.12 + 0.3 * Math.random())
      this.puff(p.x + rx * s * 0.28 + fx * f, p.y - 0.05, p.z + rz * s * 0.28 + fz * f, p.vx * 0.74 + rx * s * w, p.vy * 0.74 + 1.6 + v * (0.14 + 0.32 * Math.random()), p.vz * 0.74 + rz * s * w, (0.26 + 0.4 * Math.random()) * big, 0.6 + 0.9 * Math.random(), 0.5 + 0.28 * sink)
    }
    for (let k = some(640 * much); k > 0; k--) {
      const s = R(), f = 0.4 * Math.random()
      this.puff(p.x + rx * s * 0.4 + fx * f, p.y, p.z + rz * s * 0.4 + fz * f, p.vx * 0.75 + rx * s * v * 0.3 + R(0.8), p.vy * 0.75 + 1.6 + v * 0.34 * Math.random(), p.vz * 0.75 + rz * s * v * 0.3 + R(0.8), 0.015 + 0.05 * Math.random() ** 4, 0.7 + 0.7 * Math.random(), 0.95, 1)
    }
    // Dense snow doesn't smoke. It breaks, and flies off the skis in clumps.
    const firm = (1 - light) ** 0.8
    for (let k = some(firm * fast * (90 + 520 * turn + 260 * min(1, abs(p.slip) * 2))); k > 0; k--) {
      const s = Math.random() < 0.5 + 0.48 * min(1, turn * 1.6) * out ? 1 : -1, w = 0.25 + 0.75 * Math.random(), f = 0.5 - Math.random(), throwing = 0.35 + 0.65 * turn
      this.puff(p.x + rx * s * 0.3 + fx * f, p.y + 0.04, p.z + rz * s * 0.3 + fz * f, p.vx * (0.6 + 0.25 * w) + rx * s * v * 0.34 * w * throwing + R(0.5), p.vy * 0.7 + 0.7 + v * 0.24 * Math.random() * throwing, p.vz * (0.6 + 0.25 * w) + rz * s * v * 0.34 * w * throwing + R(0.5), 0.025 + 0.12 * Math.random() ** 3, 0.7 + 0.6 * Math.random(), 1, 1)
    }
    // The wall of snow off a turn.
    for (let k = some(460 * much * turn); k > 0; k--) {
      const a = Math.random(), f = R(0.8), w = 0.3 + 0.7 * Math.random()
      this.puff(p.x + rx * out * 0.3 + fx * f, p.y - 0.05, p.z + rz * out * 0.3 + fz * f, p.vx * 0.66 + rx * out * v * 0.36 * w, p.vy * 0.66 + 1 + v * 0.4 * a, p.vz * 0.66 + rz * out * v * 0.36 * w, (0.3 + 0.45 * Math.random()) * big, 0.8 + 1.1 * Math.random(), 0.55)
      const g = 0.6 + 0.6 * Math.random()
      this.puff(p.x + rx * out * 0.3 + fx * f, p.y, p.z + rz * out * 0.3 + fz * f, p.vx * 0.7 + rx * out * v * 0.42 * g, p.vy * 0.7 + 1 + v * 0.42 * a, p.vz * 0.7 + rz * out * v * 0.42 * g, 0.016 + 0.055 * Math.random() ** 4, 0.8 + 0.7 * Math.random(), 0.95, 1)
    }
    // What stays behind, sinking slowly.
    for (let k = some(85 * much); k > 0; k--) {
      const b = 0.4 + 1.2 * Math.random()
      this.puff(p.x - fx * b + R(0.5), p.y + 0.1 + 0.5 * Math.random(), p.z - fz * b + R(0.5), p.vx * 0.3 + R(0.9), p.vy * 0.3 + 1.1 + 2.4 * Math.random(), p.vz * 0.3 + R(0.9), (0.55 + 0.6 * Math.random()) * big, 1.7 + 1.9 * Math.random(), 0.32 + 0.16 * sink)
    }
  }
  burst(x, y, z, vx, vz, power, count = 60) {
    for (let k = 0; k < count; k++) {
      const a = Math.random() * PI * 2, s = power * (0.25 + Math.random())
      this.puff(x + cos(a) * 0.3, y + 0.1, z + sin(a) * 0.3, vx * 0.5 + cos(a) * s, power * 0.55 * Math.random() + 0.4, vz * 0.5 + sin(a) * s, 0.35 + 0.55 * Math.random(), 0.8 + 1.1 * Math.random(), 0.42)
      this.puff(x, y + 0.1, z, vx * 0.6 + cos(a) * s * 1.6, power * Math.random() + 0.5, vz * 0.6 + sin(a) * s * 1.6, 0.02 + 0.03 * Math.random(), 1, 0.95, 1)
    }
  }
  // Snow shaken out of a tree.
  shake(t) {
    for (let k = 0; k < 110; k++) {
      const h = 0.15 + 0.75 * Math.random(), a = Math.random() * PI * 2, r = t.h * 0.19 * (1 - h) * (0.5 + 0.6 * Math.random())
      this.puff(t.x + cos(a) * r, t.y + t.h * h, t.z + sin(a) * r, cos(a) * 0.6, -0.5 - Math.random(), sin(a) * 0.6, 0.5 + 0.8 * Math.random(), 1.6 + 1.6 * Math.random(), 0.42)
    }
  }
  // `ground(x, z)`: the height of the snow.
  update(dt, ground) {
    const turn = (this.turn = (this.turn + 1) & 7)
    const { p, v, look } = this, wx = U.uWind.value.x, wz = U.uWind.value.z
    let live = 0
    for (let i = 0; i < this.n; i++) {
      const L = this.life[i], o = i * 4
      if (this.age[i] >= L) {
        look[o + 1] = 0
        continue
      }
      live++
      this.age[i] += dt
      const q = i * 3, t = min(1, this.age[i] / L), grain = look[o + 2]
      if (grain) v[q + 1] -= 9.2 * dt
      else {
        // The air stops a cloud quickly, then the wind carries it off.
        const k = 1 - Math.exp(-dt * 2.6)
        v[q] += (wx * 0.55 - v[q]) * k
        v[q + 1] += (-0.35 - v[q + 1]) * k
        v[q + 2] += (wz * 0.55 - v[q + 2]) * k
      }
      p[q] += v[q] * dt
      p[q + 1] += v[q + 1] * dt
      p[q + 2] += v[q + 2] * dt
      look[o] = grain ? this.size[i] : this.size[i] * (1 + 3.4 * Math.sqrt(t))
      look[o + 1] = this.thick[i] * (grain ? 1 - t ** 4 : (1 - t) ** 1.5 * min(1, t * 12 + 0.3))
      if (grain && (i & 7) === turn && p[q + 1] < ground(p[q], p[q + 2])) this.age[i] = L // an eighth of them each frame is enough
    }
    this.mesh.visible = live > 0
    if (live) this.at.needsUpdate = this.attr.needsUpdate = true
  }
}

// Spindrift: low sheets of blown snow that stream over the ground like smoke.
export class Spindrift {
  constructor(world, stage, count) {
    this.world = world
    this.list = Array.from({ length: count }, () => ({ age: 1, life: 0 }))
    const plane = new T.PlaneGeometry(1, 1, 6, 1), g = new T.InstancedBufferGeometry()
    g.index = plane.index
    g.setAttribute('position', plane.attributes.position)
    this.a = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4)
    this.b = new T.InstancedBufferAttribute(new Float32Array(count * 4), 4)
    this.c = new T.InstancedBufferAttribute(new Float32Array(count * 2), 2)
    g.setAttribute('iA', this.a) // where, and how wide
    g.setAttribute('iB', this.b) // how tall, opacity, seed, height of the ground on the left
    g.setAttribute('iC', this.c) // ... on the right, and which way is right
    this.mesh = new T.Mesh(g, new T.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false, side: T.DoubleSide,
      vertexShader: COMMON + `attribute vec4 iA, iB; attribute vec2 iC; varying vec2 vUv; varying vec3 vPos; varying vec2 vLook; void main() {
        vec2 r = vec2(cos(iC.y), sin(iC.y)); float t = position.x + 0.5; vec3 p = vec3(iA.x + r.x * position.x * iA.w, 0.0, iA.z + r.y * position.x * iA.w);
        float bow = mix(mix(iB.w, iA.y, min(1.0, t * 2.0)), iC.x, max(0.0, t * 2.0 - 1.0)); p.y = bow + (position.y + 0.38) * iB.x; vPos = p; vUv = vec2(t, position.y + 0.5); vLook = iB.yz; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: COMMON + SHADOW + CLOUD_LIGHT + `varying vec2 vUv, vLook; varying vec3 vPos; void main() {
        float u = dot(vPos.xz, WIND_DIR) - uBlown * 1.1, s = vLook.y * 40.0, h = vUv.y;
        // First what is cheap: more than half of a sheet is clear whatever its pattern.
        float top = 0.3 + 0.62 * vnoise(vec2(u * 0.13 + s * 2.0, uTime * 0.3)); float a = (1.0 - smoothstep(top * 0.25, top, h)) * smoothstep(0.0, 0.2, h) * smoothstep(0.0, 0.3, vUv.x) * (1.0 - smoothstep(0.7, 1.0, vUv.x));
        a *= vLook.x * smoothstep(1.2, 6.0, distance(cameraPosition, vPos)); float n = 0.0;
        if (a > 0.004) {
          float curl = vnoise(vec2(u * 0.16 + s, h * 1.3 + uTime * 0.6)); n = vnoise(vec2(u * 0.3 + s, h * 3.0 - uTime * 0.9 + curl * 2.4)) * 0.6 + vnoise(vec2(u * 0.95, h * 7.0 + s + curl * 3.0 - uTime * 1.4)) * 0.4;
        }
        a *= smoothstep(0.26, 0.66, n); if (a < 0.004) discard;
        gl_FragColor = vec4(haze(cloudLight(vPos, vec3(0.0, 1.0, 0.0), a) * mix(vec3(0.5, 0.6, 0.74), vec3(1.2), smoothstep(0.3, 0.75, n) * (0.45 + 0.55 * h)), vPos), min(1.0, a * 1.25)); }`,
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 7
    stage.scene.add(this.mesh)
  }
  update(dt, eye, look) {
    const w = this.world, wind = U.uWind.value, blow = SNOW_DATA.uSpin.value
    this.mesh.visible = blow > 0.05
    if (!this.mesh.visible) return
    for (const [i, q] of this.list.entries()) {
      q.age += dt
      if (q.age > q.life) {
        // Born around the camera, mostly in front of it, where the wind has a grip on the snow.
        const d = 5 + 85 * Math.random() ** 1.3, a = Math.atan2(look.x, look.z) + R(1.5)
        q.x = eye.x + sin(a) * d
        q.z = eye.z + cos(a) * d
        q.life = 2.2 + 3 * Math.random()
        q.age = 0
        q.wide = 8 + 10 * Math.random()
        q.tall = 1 + 1.9 * Math.random() * (0.5 + blow)
        const open = clamp(0.5 + w.sample(w.scour, q.x, q.z) + 0.25 * clamp(w.sample(w.edge, q.x, q.z) / 20)) * (1 - 0.8 * w.sample(w.forest, q.x, q.z))
        q.thick = open * (0.5 + 0.5 * Math.random())
        q.seed = Math.random()
      }
      q.x += wind.x * dt * 0.9
      q.z += wind.z * dt * 0.9
      const t = q.age / q.life, angle = Math.atan2(q.z - eye.z, q.x - eye.x) + PI / 2, rx = cos(angle) * q.wide * 0.5, rz = sin(angle) * q.wide * 0.5
      this.a.setXYZW(i, q.x, w.ground(q.x, q.z), q.z, q.wide)
      this.b.setXYZW(i, q.tall, sin(t * PI) * q.thick * min(1, blow * 1.5) * 2.1, q.seed, w.ground(q.x - rx, q.z - rz))
      this.c.setXY(i, w.ground(q.x + rx, q.z + rz), angle)
    }
    this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true
  }
}

// Falling snow, after RC Flight Sim (src/world/snowfall.js): flakes in a box that moves with the camera.
const BOX = 26
export class Snowfall {
  constructor(stage, count) {
    const seed = new Float32Array(count * 4).map(Math.random), g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(count * 3), 3))
    g.setAttribute('seed', new T.BufferAttribute(seed, 4))
    this.drift = new T.Vector3()
    this.mesh = new T.Points(g, new T.ShaderMaterial({
      uniforms: { ...U, uDrift: { value: this.drift } }, transparent: true, depthWrite: false,
      vertexShader: COMMON + SHADOW.replaceAll('gl_FragCoord', 'vec4(0.0)') + `attribute vec4 seed; uniform vec3 uDrift; varying float vAlpha; varying vec3 vLit; void main() {
        if (seed.w > 0.12 + uSnowfall) { ${HIDE} return; }
        vec3 p = seed.xyz * ${BOX}.0 + uDrift * vec3(1.0, 0.8 + 0.4 * seed.w, 1.0); float ph = seed.w * 61.0;
        p.x += 0.35 * sin(uTime * (1.1 + seed.y) + ph); p.z += 0.35 * cos(uTime * (0.9 + seed.x) + ph * 1.3);
        vec3 rel = mod(p - cameraPosition + ${BOX / 2}.0, ${BOX}.0) - ${BOX / 2}.0, w = cameraPosition + rel; vec4 mv = viewMatrix * vec4(w, 1.0); gl_Position = projectionMatrix * mv;
        float d = max(-mv.z, 0.05), size = (0.026 + 0.034 * fract(seed.w * 13.7)) / (uPixel * d); gl_PointSize = clamp(size, 1.6, 44.0);
        vAlpha = (1.0 - smoothstep(${(BOX * 0.3).toFixed(1)}, ${(BOX * 0.5).toFixed(1)}, length(rel))) * smoothstep(0.2, 0.9, d) * min(1.0, size * size / 3.0);
        vLit = uFill * 1.55 + uSunColor * 0.8 * (1.0 - 0.6 * uCloud) + lampLight(w, vec3(0.0, 1.0, 0.0)) * 1.3; }`,
      fragmentShader: 'precision highp float; varying float vAlpha; varying vec3 vLit; void main() { float r = length(gl_PointCoord - 0.5) * 2.0, a = (1.0 - smoothstep(0.35, 1.0, r)) * vAlpha * 0.92; if (a < 0.01) discard; gl_FragColor = vec4(vLit, a); }',
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 10
    stage.scene.add(this.mesh)
  }
  update(dt) {
    this.mesh.visible = U.uSnowfall.value > 0.01
    const w = U.uWind.value
    this.drift.x = (this.drift.x + w.x * dt) % (BOX * 100)
    this.drift.y = (this.drift.y - 1.25 * dt) % (BOX * 100)
    this.drift.z = (this.drift.z + w.z * dt) % (BOX * 100)
  }
}

// Wood smoke from the village chimneys.
export class Smoke {
  constructor(stage, chimneys) {
    const per = 12, at = [], seed = []
    for (const [i, c] of chimneys.entries()) if (i % 4 !== 3) for (let k = 0; k < per; k++) {
      at.push(c.x, c.y, c.z)
      seed.push((k + (i % 7) / 7) / per, i * 0.37 + k)
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(at, 3))
    g.setAttribute('aSeed', new T.Float32BufferAttribute(seed, 2))
    const m = new T.Points(g, new T.ShaderMaterial({
      uniforms: U, transparent: true, depthWrite: false,
      vertexShader: COMMON + `attribute vec2 aSeed; varying float vA, vS; varying vec3 vPos; void main() { float t = fract(aSeed.x + uTime * 0.055); vec3 p = position + vec3(uWind.x, 0.0, uWind.z) * t * t * 2.4 + vec3(sin(aSeed.y * 3.0 + t * 5.0), 0.0, cos(aSeed.y * 5.0 + t * 4.0)) * t * 0.9; p.y += 9.0 * sqrt(t) * (1.0 - 0.03 * length(uWind.xz));
        vPos = p; vec4 q = viewMatrix * vec4(p, 1.0); float d = max(-q.z, 0.1); vA = (1.0 - t) * smoothstep(0.0, 0.06, t) * 0.34 * (1.0 - smoothstep(700.0, 1400.0, d)); if (vA < 0.002) { ${HIDE} return; }
        gl_PointSize = min((0.6 + 4.2 * t) / (uPixel * d), 300.0); vS = aSeed.y; gl_Position = projectionMatrix * q; }`,
      fragmentShader: COMMON + `varying float vA, vS; varying vec3 vPos; void main() { vec2 c = gl_PointCoord * 2.0 - 1.0; float f = 1.0 - dot(c, c); if (f < 0.0) discard; float a = f * f * smoothstep(0.2, 0.8, vnoise(c * 1.8 + vS * 9.0 + uTime * 0.2) + f * 0.3) * vA; gl_FragColor = vec4(haze((uFill + uSunColor * 0.45 * (1.0 - uCloud)) * vec3(0.8, 0.82, 0.86), vPos), a); }`,
    }))
    m.frustumCulled = false
    m.renderOrder = 7
    stage.scene.add(m)
  }
}
