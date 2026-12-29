// The forest. Spruces and larches are built from whole boughs, as in RC Flight Sim
// (src/world/fluffy.js), whose bough painting and branching this is adapted from.
// Close trees are full models and those further off have fewer sprays. Then come pictures of the same
// models, taken when the game starts and lit afresh every frame: of single trees, of 4 at once, and of
// 16 at once all the way to the horizon.
import { shades } from './cull.js'
import * as T from 'three'
import { U, COMMON, SHADOW, screenMaterial, pass } from './light.js'
import { release } from './solids.js'
import { SIZE, X0, Z0 } from './grid.js'
import { SNOW_DATA, FAR_SUN } from './terrain.js'
import { EDGE, LIVE, FAR_OFF, BEYOND } from './backdrop.js'
import { random, clamp, mix, min, max, floor, hypot, sin, cos, abs, PI } from './math.js'

const LEAF_K = 0.72
// Solid things are drawn nearest first, then the ground, and the sky last: whatever is hidden is
// skipped before its colour is worked out (from RC Flight Sim's layers.js).
const byDistance = (d) => 1 + d / (d + 400)
// Send only the part of a list that is in use to the graphics card.
const upload = (a, count) => {
  a.clearUpdateRanges()
  a.addUpdateRange(0, count * a.itemSize)
  a.needsUpdate = count > 0
}
const byte = (v) => clamp(Math.round(v), 0, 255)

// One bough seen from above, tip up: a stem with side shoots, and shoots of their own, each a brush
// of short needles; dark inside, bright at the tips. A larch's are airier.
function boughPicture(g, S, rnd, airy) {
  const shoots = [], wander = (rnd() - 0.5) * 0.12
  const stem = (t) => [S * (0.5 + wander * sin(t * PI) + 0.03 * sin(t * 7 + wander * 40)), S * (0.99 - 0.95 * t)]
  const grow = (x, y, a, l, bend, t, order) => {
    const pts = [[x, y]], n = order ? 3 : 5
    for (let k = 1; k <= n; k++) {
      const h = a + bend * (k / n)
      x += (sin(h) * l) / n
      y -= (cos(h) * l) / n
      pts.push([x, y])
    }
    shoots.push({ pts, l, t, order })
    return pts
  }
  shoots.push({ pts: Array.from({ length: 9 }, (_, k) => stem(k / 8)), l: S * 0.95, t: 0.5, order: 0 })
  let side = rnd() < 0.5 ? -1 : 1
  for (let t = 0.05; t < 0.94; t += (airy ? 0.07 : 0.044) * (0.6 + rnd() * 0.8)) {
    side = rnd() < 0.8 ? -side : side
    if (rnd() < 0.07) continue
    const wide = min(1, (t + 0.12) / 0.45) ** 0.8 * (1 - t) ** 0.62, l = S * (0.06 + 0.5 * wide * (0.55 + rnd() * 0.6)), [x, y] = stem(t)
    const pts = grow(x, y, side * (1.02 - 0.42 * t + (rnd() - 0.5) * 0.4), l, -side * (0.15 + rnd() * 0.45), t, 0)
    const n = floor(l / (S * (airy ? 0.09 : 0.066)))
    for (let k = 1; k <= n; k++) {
      const u = (k - 0.3 + (rnd() - 0.5) * 0.5) / (n + 0.4), i = min(pts.length - 2, floor(u * (pts.length - 1))), f = u * (pts.length - 1) - i
      const px = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, py = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f
      const along = Math.atan2(pts[i + 1][0] - pts[i][0], pts[i][1] - pts[i + 1][1]), s2 = (k % 2 ? 1 : -1) * (rnd() < 0.85 ? 1 : -1)
      grow(px, py, along + s2 * (0.6 + rnd() * 0.35), l * (0.42 - 0.24 * u) * (0.7 + rnd() * 0.6), -s2 * 0.3, t, 1)
    }
  }
  for (const { pts, l, t, order } of shoots.sort((p, q) => p.order - q.order)) {
    const tint = byte(70 + rnd() * 120), bright = 0.78 + rnd() * 0.36, needle = S * (airy ? 0.018 : 0.03) * (order ? 0.9 : 1), wide = max(0.8, S * 0.0075), n = max(4, Math.round(l / (S * (airy ? 0.02 : 0.0095))))
    for (let layer = 0; layer < 3; layer++) {
      const from = layer / 3
      g.fillStyle = `rgb(${byte((118 + 96 * from + 24 * order + 18 * t + rnd() * 18) * bright * LEAF_K)},${byte(255 * t)},${tint})`
      g.beginPath()
      for (let k = floor(from * n); k < ((layer + 1) / 3) * n; k++) {
        const u = (k / n) * (pts.length - 1), i = min(pts.length - 2, floor(u)), [x0, y0] = pts[i], [x1, y1] = pts[i + 1], d = hypot(x1 - x0, y1 - y0) || 1
        const ux = (x1 - x0) / d, uy = (y1 - y0) / d, x = x0 + (x1 - x0) * (u - i), y = y0 + (y1 - y0) * (u - i), len = needle * (0.75 + rnd() * 0.5) * (1 - 0.35 * (k / n))
        for (const a of [-(0.75 + rnd() * 0.3), 0.75 + rnd() * 0.3, (rnd() - 0.5) * 0.5]) {
          const c = cos(a), s = sin(a), nx = ux * c - uy * s, ny = ux * s + uy * c
          g.moveTo(x - ny * wide, y + nx * wide)
          g.lineTo(x + nx * len, y + ny * len)
          g.lineTo(x + ny * wide, y - nx * wide)
        }
      }
      g.fill()
    }
  }
}

// Shapes. `wide`: crown radius for a tree 1 m tall; `profile`: its outline from bottom to top.
const SPRUCE = { base: 0.04, wide: 0.21, profile: (y) => (1 - y) ** 0.82 * min(1, 0.8 + 2.4 * y), tiers: 25, rise: 0.75, droop: 0.5, ragged: 1 }
const KINDS = [
  SPRUCE,
  { ...SPRUCE, wide: 0.23, profile: (y) => 1.08 * (1 - y) ** 1.02, droop: 0.35, rise: 0.7, ragged: 1.7 },
  { ...SPRUCE, wide: 0.17, profile: (y) => 0.82 * (1 - y) ** 0.68 * min(1, 0.75 + 2 * y), droop: 0.95, rise: 0.45, ragged: 0.8 },
  { base: 0.12, wide: 0.2, profile: (y) => (1 - y) ** 0.9, tiers: 19, rise: 0.5, droop: 0.25, ragged: 1.3, larch: true },
  { ...SPRUCE, base: 0, wide: 0.25, profile: (y) => 0.95 * (1 - y) ** 0.75, tiers: 17, droop: 1.05, rise: 0.1, ragged: 1.2 },
]

function boughs(c, seed) {
  const rnd = random(seed), n = Math.round(c.tiers * 5.9), lean = rnd() * PI * 2, out = []
  for (let i = 0; i < n; i++) {
    const y = clamp(1 - (1 - (i + 0.5) / n) ** 1.4 + ((rnd() - 0.5) * 0.8) / c.tiers, 0.004, 0.985), a = i * 2.39996 + (rnd() - 0.5) * 0.9
    let long = 0.86 + c.ragged * ((rnd() - 0.5) * 0.36 + 0.07 * cos(a - lean) + 0.09 * sin(y * 23 + seed))
    if (rnd() < 0.1 * c.ragged) long *= 0.68
    out.push({ y, a, len: max(0.07, c.profile(y) * long), slope: -c.droop + (c.rise + c.droop) * y ** 1.5 + (rnd() - 0.5) * 0.24 })
  }
  return out
}
const rise = ({ len, slope }, t) => len * ((slope - 0.22) * t + 0.22 * t * t * t)

// `few`: 0 for the full tree, 1 for a simple one, 2 for the outline alone, which is all a soft shadow needs.
function buildTree(kind, few, thrifty) {
  const c = KINDS[kind], rnd = random(11 + kind * 24), tall = (1 - c.base) / c.wide
  const pos = [], nor = [], uv = [], over = [], tone = [], index = []
  const vertex = (x, y, z, n, u, v, o, k) => {
    // Crown radii to metres for a tree 1 m tall.
    pos.push(x * c.wide, c.base + (1 - c.base) * y, z * c.wide)
    nor.push(...n)
    uv.push(u, v)
    over.push(...o)
    tone.push(k)
  }
  const A = new T.Vector3(), B = new T.Vector3(), up = new T.Vector3(0, 1, 0), O = new T.Vector3()
  const card = (px, py, pz, wx, wz, slope, size, roll, n, shade, foot) => {
    const f = 1 / hypot(1, slope), base = pos.length / 3
    A.set(wx * f, slope * f, wz * f)
    B.crossVectors(up, A).add(new T.Vector3(1e-4, 0, 0)).normalize()
    const C = new T.Vector3().crossVectors(A, B)
    B.multiplyScalar(cos(roll)).addScaledVector(C, sin(roll))
    O.crossVectors(A, B)
    if (O.y < 0) O.negate()
    for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const a = j * size * 1.2, b = i * size * 0.85
      // The sides hang a little, so that a bough isn't a flat board.
      vertex(px + A.x * a + B.x * b, py + (A.y * a + B.y * b) / tall, pz + A.z * a + B.z * b, n, i * 0.5 + 0.5, j * 0.5 + 0.5, [O.x, O.y, O.z], shade * (j < 0 ? foot : 1))
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  let nth = 0
  for (const b of boughs(c, 11 + kind * 24)) {
    if (few === 2 && nth++ % 3 === 2) continue
    const bx = cos(b.a), bz = sin(b.a)
    const spray = (t, half, turn, roll, foot) => {
      const t0 = max(0, t - half), t1 = min(1, t + half), slope = (rise(b, t1) - rise(b, t0)) / (b.len * (t1 - t0)), size = (b.len * half * hypot(1, slope)) / 1.2
      const wx = cos(b.a + turn), wz = sin(b.a + turn), at = turn ? t - half * 0.6 : t, out = turn ? half * 0.6 : 0, side = sin(roll) * 0.7
      const l = 1 / hypot(bx - bz * side, 0.45, bz + bx * side)
      card(b.len * (bx * at + wx * out), b.y + (rise(b, t) - abs(roll) * size * 0.35) / tall, b.len * (bz * at + wz * out), wx, wz, slope, size, roll, [(bx - bz * side) * l, 0.45 * l, (bz + bx * side) * l], (0.86 + 0.2 * b.y) * (0.86 + rnd() * 0.26) * (0.8 + 0.25 * t), foot)
    }
    const lean = (rnd() - 0.5) * 0.7, s = rnd() < 0.5 ? -1 : 1
    if (few === 2) spray(0.52, 0.6, 0, lean, 0.55)
    else if (few) {
      spray(0.52, 0.53, 0, lean, 0.55)
      if (rnd() < 0.8) spray(0.62, 0.42, s * 0.42, s * (0.6 + rnd() * 0.4), 0.7)
    } else {
      spray(0.4, 0.42, 0, lean, 0.5)
      spray(0.72, 0.33, (rnd() - 0.5) * 0.2, -lean, 0.85)
      spray(0.56, 0.36, s * (0.45 + rnd() * 0.25), s * (0.55 + rnd() * 0.5), 0.7)
      spray(0.66, 0.34, -s * (0.4 + rnd() * 0.25), -s * (0.55 + rnd() * 0.5), 0.7)
    }
    if (!few && !c.larch && b.len > 0.16 && b.y < 0.93) {
      const from = 0.15 + rnd() * 0.2, to = 0.86 + rnd() * 0.12, cut = from + (to - from) * (0.4 + rnd() * 0.2)
      if (rnd() < (thrifty ? 0.85 : 0.45)) pad(b, bx, bz, from, to)
      else {
        if (rnd() < 0.75) pad(b, bx, bz, from, cut - 0.03)
        pad(b, bx, bz, cut + 0.03, to)
      }
    }
    if (c.larch && few !== 2) bar([0, b.y, 0], [bx * b.len * 0.9, b.y + rise(b, 0.9) / tall, bz * b.len * 0.9], 0.02, 0.004, 3)
  }
  for (const roll of [0, 1.57]) card(0, 1 - 0.085 / tall, 0, 0.001, 0, 900, 0.085, roll, [0, 1, 0], 1, 1)
  // Snow lying on a bough: a long, lumpy cushion that sags with it. Marked by a texture coordinate
  // further out still, which runs across it (9 to 10) and along it; the tone says how thick it is there.
  function pad(b, bx, bz, from, to) {
    const base = pos.length / 3, wide = min(0.1, 0.03 + b.len * 0.085) * (0.75 + rnd() * 0.5), high = wide * (0.75 + rnd() * 0.45), n = !thrifty && to - from > 0.4 && b.len > 0.4 ? 3 : 2, off = (rnd() - 0.5) * 0.1, bend = (rnd() - 0.5) * 0.1, mark = rnd() * 40
    for (let i = 0; i <= n; i++) {
      const k = i / n, t = from + (to - from) * k, full = i % n ? 0.85 + rnd() * 0.4 : 0.4, side = off * b.len + bend * sin(PI * k), w = wide * full, h = high * full
      for (const [j, up] of [[-1, 0], [0, 1], [1, 0]]) {
        const o = side + j * w, x = bx * b.len * t - bz * o, z = bz * b.len * t + bx * o, l = hypot(j, 0.3 + up), normal = [(-bz * j) / l, (0.3 + up) / l, (bx * j) / l]
        vertex(x, b.y + (rise(b, t) + (up ? h : -h * 0.35)) / tall, z, normal, 9.5 + j / 2, mark + b.len * t, normal, up ? (h / tall) * (1 - c.base) : 0)
      }
      if (i) for (const j of [0, 1]) index.push(base + i * 3 + j - 3, base + i * 3 + j, base + i * 3 + j + 1, base + i * 3 + j - 3, base + i * 3 + j + 1, base + i * 3 + j - 2)
    }
  }
  // Wood: marked by a texture coordinate beyond the picture.
  function bar(a, b, r0, r1, sides) {
    const base = pos.length / 3
    for (const [p, r] of [[a, r0], [b, r1]])
      for (let k = 0; k <= sides; k++) {
        const q = (k / sides) * PI * 2
        vertex(p[0] + cos(q) * r, p[1], p[2] + sin(q) * r, [cos(q), 0.1, sin(q)], 5 + k / sides, p[1], [0, 1, 0], 0.8)
      }
    for (let k = 0; k < sides; k++) index.push(base + k, base + k + sides + 1, base + k + 1, base + k + 1, base + k + sides + 1, base + k + sides + 2)
  }
  bar([0, -c.base - 0.05, 0], [0, 0.96, 0], 0.052, 0.005, few ? 4 : 7)
  const g = new T.InstancedBufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setAttribute('aOver', new T.Float32BufferAttribute(over, 3))
  g.setAttribute('aTone', new T.Float32BufferAttribute(tone, 1))
  g.setIndex(index)
  return g
}

const PLACE = /* glsl */ `
attribute vec4 iAt;   // where, and how tall
attribute vec4 iLook; // turn, tone, snow, kind
uniform vec3 uTreeEye;
vec3 standing(vec3 p, out mat2 turn) {
  float a = iLook.x; turn = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec3 q = p * iAt.w; q.xz = turn * q.xz * (0.88 + 0.3 * fract(iLook.y * 7.0));
  // The tops give way to the wind.
  float w = length(uWind.xz), sway = p.y * p.y * iAt.w * 0.0011 * w * (1.0 + 0.7 * sin(uTime * (1.1 + iLook.y) + iAt.x * 0.4 + iAt.z * 0.3));
  q.xz += normalize(uWind.xz + 1e-3) * sway;
  return q + iAt.xyz;
}
`
const TREE_VERTEX = COMMON + PLACE + /* glsl */ `
attribute vec3 aOver; attribute float aTone;
uniform vec2 uFade; uniform float uSoft;
varying vec2 vUv; varying vec3 vPos, vN, vOver, vThrough, vAir; varying float vTone, vSnow, vUp; flat varying vec2 vShow; flat varying float vKind;
void main() {
  // The cushions of snow are as thick as the snow that has fallen.
  vec3 at = position; if (uv.x > 8.0) at.y -= aTone * (1.0 - clamp(iLook.z * 1.1 + uFresh * 2.0, 0.0, 1.25));
  mat2 turn; vec3 p = standing(at, turn);
  vPos = p; vN = normal; vN.xz = turn * vN.xz; vOver = aOver; vOver.xz = turn * vOver.xz;
  vUv = uv; vTone = (uv.x > 8.0 ? 1.0 : aTone) * (0.8 + 0.4 * iLook.y); vSnow = iLook.z; vUp = position.y; vKind = iLook.w;
  float d = distance(iAt.xz, uTreeEye.xz);
  // x: how much shows here (dithered), y: which way round the dither runs.
  vShow = vec2(uFade.x > 0.0 ? smoothstep(uFade.x, uFade.x + uSoft, d) : 1.0, (1.0 - smoothstep(uFade.y - uSoft, uFade.y, d)));
  #ifdef LITE
    hazeAt(p, vThrough, vAir);
  #endif
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`
const DITHER = /* glsl */ `
float dither() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); }
void fadeBetween(vec2 show) { float h = dither(); if (h > show.x || 1.0 - h > show.y) discard; }
`
const BOUGH = /* glsl */ `
uniform sampler2D uBough;
// Snow lies on the upper side, deepest along the middle, with the tips poking out.
float boughSnow(float side, vec2 uv) {
  float e = abs(uv.x - 0.5) * 2.0;
  return max(side * (1.0 - 0.75 * e), 0.62 * smoothstep(0.1, 0.55, e)) * (1.0 - smoothstep(0.8, 1.0, uv.y));
}
// Colour and coverage of a spot on the tree; "snow" is how much of it is hidden under snow.
vec4 treeColour(vec2 uv, float kind, float tone, float up, vec3 over, vec3 view, float load, out float snow) {
  bool larch = kind > 2.5 && kind < 3.5;
  if (uv.x > 8.0) {
    // A cushion of snow, with a crumbly edge.
    snow = 1.0;
    return vec4(vec3(0.9), 1.05 - abs(uv.x - 9.5) * 2.0 - 0.75 * vnoise(vec2(uv.x * 4.0, uv.y * 24.0)) + 0.5 * (load - 0.6));
  }
  if (uv.x > 2.0) {
    snow = load * smoothstep(0.2, 0.8, over.y) * 0.0;
    return vec4(mix(vec3(0.075, 0.058, 0.047), vec3(0.13, 0.105, 0.085), hash21(floor(uv * vec2(9.0, 60.0)))) * tone, 1.0);
  }
  vec4 t = texture2D(uBough, vec2((uv.x + (larch ? 1.0 : 0.0)) * 0.5, uv.y));
  float cover = max(t.a, 0.01), k = pow(t.r / cov(cover) / ${LEAF_K}, 2.2), tint = t.b / cover - 0.5;
  vec3 c = larch ? vec3(0.23, 0.15, 0.075) : vec3(0.052, 0.094, 0.06);
  c *= k * tone * mix(0.8, 1.12, up) * 1.5;
  c *= vec3(1.0 + tint * 0.4, 1.0 + tint * 0.07, 1.0 - tint * 0.45);
  float side = smoothstep(-0.45, 0.22, dot(view, over));
  snow = smoothstep(0.52 - load * 0.62, 0.78 - load * 0.5, boughSnow(side, uv) + (k - 0.6) * 0.22) * min(1.0, load * 2.0);
  return vec4(c, t.a);
}
`.replace('t.r / cov(cover)', 't.r / cover')
const TREE_FRAGMENT = COMMON + SHADOW + DITHER + BOUGH + /* glsl */ `
varying vec2 vUv; varying vec3 vPos, vN, vOver, vThrough, vAir; varying float vTone, vSnow, vUp; flat varying vec2 vShow; flat varying float vKind;
void main() {
  fadeBetween(vShow);
  vec3 toEye = cameraPosition - vPos, view = normalize(toEye);
  float dist = length(toEye);
  // Never a branch right in front of the lens.
  if (dither() > smoothstep(0.7, 3.2, dist)) discard;
  float snow, load = clamp(vSnow + uFresh * 1.5, 0.0, 1.0);
  vec4 c = treeColour(vUv, vKind, vTone, vUp, vOver, view, load, snow);
  float a = (c.a - 0.42) / max(fwidth(c.a), 0.0001) + 0.5;
  if (a < 0.5) discard;
  vec3 n = normalize(vN + vec3(0.0, 0.15, 0.0));
  float sun = sunlight(vPos, n), ao = (0.45 + 0.5 * vUp) * (0.62 + 0.38 * vTone);
  vec3 lamps = lampLight(vPos, n);
  // Needles let some light through from behind.
  float through = pow(sat(dot(-view, uSunDir)), 3.0) * 0.8 * sun;
  vec3 col = solidLight(c.rgb, n, sun, ao) + c.rgb * (uSunColor * vec3(1.3, 1.25, 0.6) * through + lamps);
  vec3 ns = normalize(mix(n, vOver, 0.55) + vec3(0.0, 0.35, 0.0));
  if (vUv.x > 8.0) {
    vec2 q = vec2(vUv.x * 2.5, vUv.y * 13.0);
    ns = normalize(vOver + vec3(vnoise(q) - 0.5, 0.1, vnoise(q + 7.3) - 0.5) * 1.1);
    ao *= mix(0.5, 1.05, smoothstep(-0.25, 0.25, dot(view, vOver))); // darker from below
  }
  vec3 white = vec3(0.9, 0.925, 0.95);
  col = mix(col, snowLight(white, ns, view, sun, ao * 1.12, 0.75, 0.0) + white * lamps, snow);
  #ifdef LITE
    gl_FragColor = vec4(col * vThrough + vAir, 1.0);
  #else
    gl_FragColor = vec4(haze(col, vPos), 1.0);
  #endif
}`

// ---- Pictures of the models, for the distance ----
// Single trees, then whole groves on one card. A grove is a group of trees with a place each, so
// the pictures of 4 or 16 trees look like the trees they stand for. Each picture is taken twice:
// from the side and from above.
const GROUPS = {
  one: { size: 256, across: 1, list: KINDS.map((_, kind) => [{ kind, x: 0, z: 0, h: 1 }]) },
  // Metres on a card 26 m high. Columns: how full it is; the last is the tree line's dwarfs.
  few: { size: 128, across: 1, metres: 26, list: [grove(1, 2, 0, 1), grove(2, 2, 0, 1), grove(3, 2, 0, 1), grove(4, 2, 0, 1), grove(4, 2, 1, 2)] },
  many: { size: 128, across: 2, metres: 26, list: [grove(5, 4, 0, 3), grove(10, 4, 0, 4), grove(15, 4, 0, 5), grove(12, 4, 1, 6)] },
}
function grove(count, side, dwarf, seed) {
  const rnd = random(40 + seed * 7 + count), gap = 9.1, spots = []
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) spots.push([(i + 0.1 + 0.8 * rnd() - side / 2) * gap, (j + 0.1 + 0.8 * rnd() - side / 2) * gap, rnd()])
  if (count === 1) spots[0] = [0, 0, 0]
  const kinds = [0, 1, 2, 1, 0, 2, 1, 3]
  return spots.sort((a, b) => a[2] - b[2]).slice(0, count).map(([x, z], k) => ({ kind: dwarf ? 4 : kinds[(k + seed) % 8], x, z, h: dwarf ? 5 + 4 * rnd() : 13 + 11 * rnd() }))
}
function photograph(renderer, geometries, bough, spent, { size, across, metres = 1, list }) {
  const w = list.length * size * across, h = 2 * size, target = (more) => new T.WebGLRenderTarget(w, h, { type: T.UnsignedByteType, ...more })
  const [colour, shape] = [0, 1].map(() => target({ depthBuffer: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter })), t = target(), scene = new T.Scene(), camera = new T.OrthographicCamera(-0.56 * across, 0.56 * across, 0.56, -0.56, 0.1, 10)
  const material = (what) => new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: { ...U, uBough: { value: bough }, uKind: { value: 0 } },
    vertexShader: COMMON + 'attribute vec3 aOver; attribute float aTone; varying vec2 vUv; varying vec3 vPos, vN, vOver; varying float vTone; void main() { vUv = uv; vPos = position; mat3 t = mat3(modelMatrix); vN = normalize(t * normal); vOver = normalize(t * aOver); vTone = uv.x > 8.0 ? 1.0 : aTone; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }',
    fragmentShader: COMMON + BOUGH + `uniform float uKind; varying vec2 vUv; varying vec3 vPos, vN, vOver; varying float vTone;
      void main() { vec3 view = normalize(cameraPosition - vec3(0.0, 0.5, 0.0)); float snow; vec4 c = treeColour(vUv, uKind, vTone, vPos.y, vOver, view, 0.62, snow); if (c.a < 0.4) discard;
        ${what ? 'vec3 n = normalize(normalize(vN + vec3(0.0, 0.15, 0.0)) + snow * vec3(0.0, 0.5, 0.0)); gl_FragColor = vec4((viewMatrix * vec4(n, 0.0)).xyz * 0.5 + 0.5, 0.02 + 0.98 * snow);' : 'gl_FragColor = vec4(sqrt(c.rgb), 1.0);'} }`,
  })
  const mats = [0, 1].map((what) => KINDS.map((_, k) => {
    const m = material(what)
    m.uniforms.uKind.value = k
    return m
  }))
  // Plain copies: the pictures show one tree at a time.
  const plain = geometries.map((from) => {
    const g = new T.BufferGeometry()
    g.index = from.index
    for (const n of ['position', 'normal', 'uv', 'aOver', 'aTone']) g.setAttribute(n, from.getAttribute(n))
    return g
  })
  const clear = new T.Color()
  renderer.getClearColor(clear)
  const alpha = renderer.getClearAlpha()
  const copy = screenMaterial('uniform sampler2D tIn; void main() { gl_FragColor = texelFetch(tIn, ivec2(gl_FragCoord.xy), 0); }', { tIn: { value: t.texture } }, { blending: T.NoBlending })
  for (const [what, to] of [colour, shape].entries()) {
    renderer.setRenderTarget(t)
    renderer.setClearColor(what ? 0x8080ff : 0x1c2b22, 0)
    renderer.clear()
    for (const [k, trees] of list.entries()) {
      const meshes = trees.map((tree, i) => {
        const m = new T.Mesh(plain[tree.kind], mats[what][tree.kind])
        m.position.set(tree.x / metres, 0, tree.z / metres)
        m.rotation.y = i * 2.4
        m.scale.setScalar(tree.h / metres)
        m.frustumCulled = false
        scene.add(m)
        return m
      })
      for (let v = 0; v < 2; v++) {
        const el = v * 0.7
        camera.position.set(0, 0.5 + 3 * sin(el), 3 * cos(el))
        camera.lookAt(0, 0.5, 0)
        t.viewport.set(k * size * across, v * size, size * across, size)
        renderer.setRenderTarget(t)
        renderer.render(scene, camera)
      }
      for (const m of meshes) scene.remove(m)
    }
    t.viewport.set(0, 0, w, h)
    // Kept without the depth, which was only needed for taking the picture.
    pass(renderer, copy, to)
  }
  renderer.setRenderTarget(null)
  renderer.setClearColor(clear, alpha)
  t.dispose()
  spent.push(copy, ...mats.flat(), ...plain)
  return { uColour: { value: colour.texture }, uShape: { value: shape.texture }, uCells: { value: list.length } }
}
// One card shows a picture, turned to face you. Far off, sun, shade and haze hardly change across a
// tree, so they are worked out at its corners and not for every pixel (after RC Flight Sim's treeSun.js).
const CARD_VERTEX = COMMON + SHADOW.replaceAll('gl_FragCoord', 'vec4(0.0)') + PLACE + /* glsl */ `
uniform vec2 uFade; uniform float uBand; uniform sampler2D uFarSun;
#ifdef GROVE
attribute vec2 iLean; // which way the ground slopes
uniform float uWide;
#endif
varying vec2 vUv; varying vec3 vRight, vUp3, vFront, vLamps, vThrough, vAir, vMean; varying float vSun, vAo, vAway; flat varying vec2 vShow; flat varying float vKind, vSnow, vTone, vTilt, vBehind, vSmall;
void main() {
  float d = distance(iAt.xz, uTreeEye.xz);
  if (d < uFade.x || d > uFade.y + uBand) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vShow = vec2(smoothstep(uFade.x, uFade.x + FADE_IN, d), 1.0 - smoothstep(uFade.y, uFade.y + uBand, d));
  vec3 mid = iAt.xyz + vec3(0.0, iAt.w * 0.5, 0.0), f = normalize(cameraPosition - mid);
  vRight = normalize(vec3(f.z, 0.0, -f.x));
  // Turns up towards you when seen from above.
  float lift = clamp(asin(clamp(f.y, -1.0, 1.0)), 0.0, 1.1);
  vTilt = smoothstep(0.12, 0.62, lift);
  float el = min(lift, 0.7) * 0.8;
  vec3 flatF = normalize(vec3(f.x, 0.0, f.z));
  vFront = flatF * cos(el) + vec3(0.0, sin(el), 0.0);
  vUp3 = cross(vFront, vRight);
  float mirror = fract(iLook.y * 13.0) < 0.5 ? -1.0 : 1.0;
  vH_
  vUv = vec2(position.x * mirror + 0.5, position.y + 0.5); float h = vUv.y; vRight *= mirror;
  vSnow = clamp(iLook.z + uFresh * 1.5, 0.0, 1.0); vTone = 0.8 + 0.4 * iLook.y; vKind = iLook.w;
  // Neighbours shade the lower half of a tree in the forest.
  vec4 shade = texture2D(uShade, worldUv(iAt.xz));
  float wood = SHADE_WOOD; vAo = mix(1.0, 0.35 + 0.65 * h, 0.5 + 0.5 * wood);
  vSun = SHADE_SUN * (1.0 - 0.93 * uCloud) * mix(1.0, smoothstep(0.0, 0.75, h + 0.25), wood);
  #ifdef CAST
  { // What stands between this tree and the sun, looked up just outside its own crown.
    vec3 q = (uFar * vec4(vec3(iAt.x, pos.y, iAt.z) + normalize(vec3(uSunDir.x, 0.0, uSunDir.z)) * iAt.w * 0.2 + uSunDir * 1.5, 1.0)).xyz;
    vec2 e = abs(q.xy - 0.5);
    if (max(e.x, e.y) < 0.495 && q.z < 1.0) vSun *= mix(1.0, texture(uShadowFar, q), 1.0 - smoothstep(0.42, 0.495, max(e.x, e.y)));
  }
  #endif
  vLamps = IN_MAP * lampLight(pos, vec3(0.0, 1.0, 0.0));
  hazeAt(pos, vThrough, vAir); vAway = AWAY(pos);
  // Once a tree is only a few pixels tall its own light and dark would just flicker.
  #ifdef GROVE
    vec3 ground = normalize(vec3(-iLean.x, 1.0, -iLean.y));
  #else
    vec3 ground = vec3(0.0, 1.0, 0.0);
  #endif
  vSmall = 0.72 * (1.0 - smoothstep(3.0, 11.0, 17.0 / (distance(cameraPosition, mid) * uPixel)));
  vMean = forestLight(iAt.y, ground, SHADE_SUN * (1.0 - 0.93 * uCloud), 1.0) * (0.4 + 1.35 * h) * (0.86 + 0.28 * iLook.y);
  vBehind = pow(sat(dot(-f, uSunDir)), 3.0) * 0.6;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}`.replace('vH_', `
  #ifdef GROVE
    float side = position.x * uWide * iAt.w * 1.12;
    vec3 pos = mid + vRight * side + vUp3 * position.y * iAt.w * 1.12 * iLook.x;
    pos.y += dot(iLean, vRight.xz) * side - iAt.w * 0.5 * (1.0 - iLook.x);
  #else
    vec3 pos = mid + (vRight * position.x * (0.88 + 0.3 * fract(iLook.y * 7.0)) + vUp3 * position.y) * iAt.w * 1.12;
  #endif
`)
const CARD_FRAGMENT = COMMON + SHADOW + DITHER + /* glsl */ `
uniform sampler2D uColour, uShape; uniform float uCells;
varying vec2 vUv; varying vec3 vRight, vUp3, vFront, vLamps, vThrough, vAir, vMean; varying float vSun, vAo, vAway; flat varying vec2 vShow; flat varying float vKind, vSnow, vTone, vTilt, vBehind, vSmall;
void main() {
  float h = dither();
  if (h > vShow.x || 1.0 - h > vShow.y) discard;
  // From the side or from above? A mixture is only a cloud of dots, so each tree is all one or all
  // the other, and they don't all change at once.
  float row = vTilt > 0.35 + 0.3 * fract(vTone * 37.0) ? 0.5 : 0.0;
  vec2 uv = vec2((vKind + clamp(vUv.x, 0.02, 0.98)) / uCells, clamp(vUv.y, 0.02, 0.98) * 0.5 + row);
  vec4 c = texture2D(uColour, uv);
  if (c.a < 0.36) discard;
  vec4 s = texture2D(uShape, uv);
  vec3 m = s.xyz * 2.0 - 1.0, n = normalize(vRight * m.x + vUp3 * m.y + vFront * m.z);
  vec3 green = c.rgb / max(c.a, 0.4); green *= green * vTone;
  float snow = clamp((s.a / c.a - 0.02) * (0.35 + vSnow * 1.35), 0.0, 1.0);
  vec3 col = solidLight(green, n, vSun, vAo) + green * (uSunColor * vec3(1.3, 1.25, 0.6) * vBehind * vSun + vLamps);
  vec3 white = vec3(0.88, 0.91, 0.94), up = normalize(n + vec3(0.0, 0.25, 0.0));
  // snowLight() without the parts too small to see from here.
  vec3 wrap = vec3(0.07, 0.15, 0.31), lit = clamp((dot(up, uSunDir) + wrap) / (1.0 + wrap), 0.0, 1.0);
  vec3 bright = white * (uSunColor * (lit + vec3(0.42, 0.78, 1.0) * vBehind) * vSun + mix(uBounce, uFill, 0.5 + 0.5 * up.y) * vAo + vLamps);
  gl_FragColor = vec4(mix(mix(col, bright, snow), vMean + vLamps * 0.3, vSmall) * vThrough + vAir, vAway);
}`

const DEPTH_VERTEX = COMMON + PLACE + 'varying vec2 vUv; flat varying float vKind; void main() { mat2 t; vUv = uv; vKind = iLook.w; gl_Position = projectionMatrix * viewMatrix * vec4(standing(position, t), 1.0); }'

const TALL = 27 // m, no tree is higher

export class Forest {
  constructor(world, stage, ridges) {
    this.world = world
    this.ridges = ridges
    this.quality = stage.quality
    const q = stage.quality
    this.reach = q.trees // [full models, simple models, single pictures, pictures of 4]; pictures of 16 beyond
    const S = 512, canvas = document.createElement('canvas')
    canvas.width = S * 2
    canvas.height = S
    const g = canvas.getContext('2d')
    for (const [i, airy] of [false, true].entries()) {
      g.save()
      g.translate(i * S, 0)
      g.beginPath()
      g.rect(2, 0, S - 4, S)
      g.clip()
      boughPicture(g, S, random(5 + i), airy)
      g.restore()
    }
    const bough = new T.CanvasTexture(canvas)
    bough.premultiplyAlpha = true
    bough.generateMipmaps = true
    bough.minFilter = T.LinearMipmapLinearFilter
    bough.anisotropy = 4
    this.eye = { value: new T.Vector3() }
    // One kind of tree dissolves into the next over so many metres. With few pixels the dots of that
    // show, so there it has to be quick.
    const soft = (this.soft = stage.quality.lite ? 3 : 14)
    this.spread = stage.quality.lite ? 0.05 : 0.2
    const base = { ...U, uSoft: { value: soft }, uBough: { value: bough }, uTreeEye: this.eye }
    const full = KINDS.map((_, k) => buildTree(k, 0, q.lite)), simple = KINDS.map((_, k) => buildTree(k, 1))
    const [near, middle, far] = this.reach
    // Trees for the sharp shadow map alone: all those whose shadow falls into it, however far off they
    // stand and however they are drawn themselves. Simple ones will do, except on High.
    const swap = stage.quality.casts !== 'full'
    this.close = stage.near.half
    this.casters = []
    this.models = [full, simple].flatMap((set, few) => {
      const uniforms = { ...base, uFade: { value: few ? new T.Vector2(near - soft, middle) : new T.Vector2(0, near) } }
      const material = new T.ShaderMaterial({ uniforms, vertexShader: TREE_VERTEX, fragmentShader: TREE_FRAGMENT, side: T.DoubleSide })
      const depth = few !== +swap ? null : new T.ShaderMaterial({ uniforms, vertexShader: DEPTH_VERTEX, fragmentShader: COMMON + 'uniform sampler2D uBough; varying vec2 vUv; flat varying float vKind; void main() { bool l = vKind > 2.5 && vKind < 3.5; if (vUv.x < 2.0 && texture2D(uBough, vec2((vUv.x + (l ? 1.0 : 0.0)) * 0.5, vUv.y)).a < 0.4) discard; gl_FragColor = vec4(1.0); }', side: T.DoubleSide })
      return set.map((geometry, kind) => {
        const room = few ? 2200 : 700, at = new T.InstancedBufferAttribute(new Float32Array(room * 4), 4), look = new T.InstancedBufferAttribute(new Float32Array(room * 4), 4)
        geometry.setAttribute('iAt', at)
        geometry.setAttribute('iLook', look)
        geometry.instanceCount = 0
        const mesh = new T.Mesh(geometry, material)
        mesh.frustumCulled = false
        mesh.renderOrder = few ? 0.9 : 0.8
        stage.scene.add(mesh)
        if (depth) {
          const from = stage.quality.lite ? buildTree(kind, 2) : geometry, g = new T.InstancedBufferGeometry(), at = new T.InstancedBufferAttribute(new Float32Array(300 * 4), 4), look = new T.InstancedBufferAttribute(new Float32Array(300 * 4), 4)
          g.index = from.index
          for (const n of ['position', 'uv']) g.setAttribute(n, from.attributes[n])
          g.setAttribute('iAt', at)
          g.setAttribute('iLook', look)
          g.instanceCount = 0
          const m = new T.Mesh(g, depth) // not in the scene: it is only a shadow
          m.frustumCulled = false
          stage.cast(m, depth, null)
          this.casters.push({ mesh: m, at, look, kind, room: 300 })
        }
        const m = { mesh, at, look, room, few, kind, list: [], seen: 0 }
        mesh.onBeforeRender = () => (geometry.instanceCount = max(stage.warming ? 1 : 0, m.seen))
        return m
      })
    })
    // Plain cones cast the shadows further away.
    this.cone = new T.ConeGeometry(0.135, 0.95, 6, 1, true).translate(0, 0.52, 0)

    this.#tiles(stage, base, full, simple, bough)
    this.last = { x: 1e9, z: 0 }
    this.sorted = new T.Vector3(1e9, 0, 0)
    this.around = []
  }
  // Everything beyond the models: single trees, then groups of 4, then of 16, in tiles, so that only
  // those in view are drawn.
  #tiles(stage, base, full, simple, bough) {
    const { world } = this, [, middle, singles, groves] = this.reach, all = world.blocks.flat().filter((t) => !t.rock)
    const plane = new T.PlaneGeometry(1, 1), cones = new T.ShaderMaterial({ uniforms: base, vertexShader: DEPTH_VERTEX, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }', side: T.DoubleSide })
    this.tiles = []
    const spent = [], pictures = {} // the woods beyond the map look at the same ones
    const layer = (name, models, from, to, band, tile, items, defines) => {
      const material = new T.ShaderMaterial({
        uniforms: { ...base, ...(pictures[name] ||= photograph(stage.renderer, models, bough, spent, GROUPS[name])), uFade: { value: new T.Vector2(from, to) }, uBand: { value: band }, uWide: { value: GROUPS[name].across }, uFarSun: SNOW_DATA.uFarSun },
        vertexShader: CARD_VERTEX, fragmentShader: CARD_FRAGMENT, defines,
      })
      if (name === 'few') this.few = material.uniforms
      const cells = new Map()
      for (const t of items) {
        const key = floor((t.x - X0) / tile) + ',' + floor((t.z - Z0) / tile)
        if (!cells.has(key)) cells.set(key, [])
        cells.get(key).push(t)
      }
      for (const list of cells.values()) {
        const at = new Float32Array(list.length * 4), look = new Float32Array(list.length * 4), lean = new Float32Array(list.length * 2), box = new T.Box3(), p = new T.Vector3(), spots = new Map()
        list.forEach((t, k) => {
          if (t.size) {
            at.set([t.x, t.y, t.z, t.size], k * 4)
            look.set([t.tall, t.tone, t.snow, t.kind], k * 4)
            lean.set(t.lean, k * 2)
          } else this.#write(at, look, k, t)
          const top = t.y + (t.size || t.h)
          box.expandByPoint(p.set(t.x, t.y, t.z)).expandByPoint(p.set(t.x, top, t.z))
          // The highest treetop in each 64 m square, to find out what is hidden behind a ridge.
          const spot = floor(t.x / 64) + ',' + floor(t.z / 64)
          if (!(spots.get(spot)?.[1] > top)) spots.set(spot, [t.x, top, t.z])
        })
        const g = new T.InstancedBufferGeometry()
        g.index = plane.index
        g.setAttribute('position', plane.attributes.position)
        g.setAttribute('iAt', new T.InstancedBufferAttribute(at, 4))
        g.setAttribute('iLook', new T.InstancedBufferAttribute(look, 4))
        if (defines.GROVE) g.setAttribute('iLean', new T.InstancedBufferAttribute(lean, 2))
        g.instanceCount = list.length
        g.boundingSphere = box.expandByScalar(30).getBoundingSphere(new T.Sphere())
        const mesh = new T.Mesh(g, material), { center, radius } = g.boundingSphere
        mesh.matrixAutoUpdate = false
        if (name === 'one') {
          const c = new T.InstancedBufferGeometry()
          c.index = this.cone.index
          c.setAttribute('position', this.cone.attributes.position)
          c.setAttribute('uv', this.cone.attributes.uv)
          for (const n of ['iAt', 'iLook']) c.setAttribute(n, g.attributes[n])
          c.instanceCount = list.length
          c.boundingSphere = g.boundingSphere
          const m = new T.Mesh(c, cones)
          m.matrixAutoUpdate = false
          stage.distant.add(m)
        }
        release(g)
        stage.scene.add(mesh)
        // On phones the furthest are only in the panorama.
        if (stage.quality.lite && name !== 'one') mesh.layers.set(defines.OUTSIDE ? BEYOND : FAR_OFF)
        this.tiles.push({ mesh, both: name === 'few', beyond: stage.quality.lite && !!defines.OUTSIDE, x: center.x, y: center.y, z: center.z, r: radius, from, to: to + band, spots: [...spots.values()], hidden: false })
      }
    }
    const inside = { SHADE_WOOD: 'shade.b', SHADE_SUN: 'shade.r', IN_MAP: '1.0' }
    const { soft, spread } = this
    layer('one', full, middle - soft, singles, singles * spread, 256, all, { ...inside, FADE_IN: soft.toFixed(1), CAST: 1 })
    layer('few', simple, singles, groves, groves * spread, 512, this.#groves(all, 2), { ...inside, FADE_IN: (singles * spread).toFixed(1), GROVE: 1 })
    layer('many', simple, groves, 1e6, 1, 512, this.#groves(all, 4), { ...inside, FADE_IN: (groves * spread).toFixed(1), GROVE: 1 })
    // Forests on the ranges beyond the map.
    layer('many', simple, 1, 1e6, 1, 2048, world.beyond || [], { SHADE_WOOD: '1.0', SHADE_SUN: FAR_SUN('iAt.xz'), IN_MAP: '0.0', FADE_IN: '1.0', GROVE: 1, OUTSIDE: 1 })
    for (const x of spent) x.dispose()
    this.turn = 0
    this.from = new T.Vector3(1e9, 0, 0)
  }
  // Trees gathered on the grid they were planted on, `side` by `side` of them to a picture.
  #groves(all, side) {
    const { world } = this, cells = new Map(), out = []
    for (const t of all) {
      const key = floor(floor(t.id / 1024) / side) * 1024 + floor((t.id % 1024) / side)
      if (!cells.has(key)) cells.set(key, [])
      cells.get(key).push(t)
    }
    for (const list of cells.values()) {
      const n = list.length, mean = (f) => list.reduce((a, t) => a + f(t), 0) / n, x = mean((t) => t.x), z = mean((t) => t.z)
      const dwarf = mean((t) => (t.kind === 4 ? 1 : 0)) > 0.5, [nx, ny, nz] = world.normal(x, z, 8), tone = list[0].tone
      const steep = min(1, 1.1 / (hypot(nx, nz) / ny || 1))
      // Moved about a little, so that the grid they were planted on doesn't show from afar.
      const shift = n > side * side * 0.6 ? side * 5.2 : side * 1.5, x1 = x + (tone - 0.5) * shift, z1 = z + (((tone * 57.3) % 1) - 0.5) * shift
      out.push({
        x: x1, z: z1, y: world.ground(x1, z1) - 0.5, size: 26 * (0.86 + 0.34 * ((tone * 23.7) % 1)), tone, tall: clamp(mean((t) => t.h) / (dwarf ? 7 : 17), 0.6, 1.4), lean: [(-nx / ny) * steep, (-nz / ny) * steep],
        snow: clamp(0.26 + mean((t) => t.y) / 1500 + (dwarf ? 0.4 : 0)),
        kind: side === 2 ? (dwarf ? 4 : n - 1) : dwarf ? 3 : n < 7 ? 0 : n < 12 ? 1 : 2,
      })
    }
    return out
  }
  #write(at, look, k, t) {
    at[k * 4] = t.x
    at[k * 4 + 1] = t.y - 0.12
    at[k * 4 + 2] = t.z
    at[k * 4 + 3] = t.h
    look[k * 4] = t.spin
    look[k * 4 + 1] = t.tone
    // More snow stays on them higher up.
    look[k * 4 + 2] = t.kind === 4 ? 0.95 : clamp(0.26 + t.y / 1500 + (t.tone - 0.5) * 0.3)
    look[k * 4 + 3] = t.kind
  }
  // `at`: where the skier is, in the middle of the sharp shadow map.
  update(camera, at) {
    const eye = camera.position, { lite } = this.quality
    this.eye.value.copy(eye)
    const jump = this.from.distanceTo(eye) > 60
    // Which tiles are at the right distance? That changes slowly.
    if (jump || this.sorted.distanceTo(eye) > 5) {
      this.sorted.copy(eye)
      this.around.length = 0
      for (const t of this.tiles) {
        const d = hypot(t.x - eye.x, t.z - eye.z)
        if (d - t.r < t.to && d + t.r > t.from) {
          // Nearest first, so that what they hide costs nothing.
          t.mesh.renderOrder = byDistance(d)
          t.mesh.visible = !t.hidden
          if (lite && t.both) d - t.r < EDGE ? t.mesh.layers.enable(LIVE) : t.mesh.layers.disable(LIVE)
          if (!t.beyond) this.around.push(t)
        } else t.mesh.visible = false
      }
    }
    // Is it behind a ridge? A few each frame, or all of them after a jump.
    const { around } = this
    for (let k = jump ? around.length : min(8, around.length); k > 0; k--) {
      const t = around[(this.turn = (this.turn + 1) % around.length)]
      t.hidden = this.ridges.hide(eye, t.spots)
      t.mesh.visible = !t.hidden
    }
    this.from.copy(eye)
    if (hypot(eye.x - this.last.x, eye.z - this.last.z) > 6) this.#gather(eye)
    const { spot } = this, sun = U.uSunDir.value
    if (!spot || spot.distanceTo(at) > 6 || this.lit.angleTo(sun) > 0.02) this.#shade(at, sun)
    this.#sort(camera)
  }
  // About to be drawn into the panorama from there, or (null) as you see them.
  panorama(from) {
    if (from) (this.stay ||= new T.Vector3()).copy(this.eye.value), this.eye.value.copy(from)
    else this.eye.value.copy(this.stay)
    const { uFade, uBand } = this.few, end = this.reach[3]
    uFade.value.y = from ? end : EDGE
    uBand.value = from ? end * this.spread : 1
  }
  // Which of the trees close by are in view? Looked at again when you have turned a little.
  #sort(camera) {
    const eye = camera.position, s = (this.seen ||= { at: new T.Vector3(1e9, 0, 0), turn: new T.Quaternion(), fov: 0, frustum: new T.Frustum(), m: new T.Matrix4(), ball: new T.Sphere() })
    if (!this.fresh && s.at.distanceTo(eye) < 3 && s.turn.angleTo(camera.quaternion) < 0.06 && abs(s.fov - camera.fov) < 1.5 && s.aspect === camera.aspect) return
    this.fresh = false
    s.at.copy(eye)
    s.turn.copy(camera.quaternion)
    s.fov = camera.fov
    s.aspect = camera.aspect
    s.frustum.setFromProjectionMatrix(s.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    for (const m of this.models) {
      let n = 0
      for (const t of m.list) {
        s.ball.center.set(t.x, t.y + t.h * 0.5, t.z)
        s.ball.radius = t.h * 0.6 + 4 + 0.08 * hypot(t.x - eye.x, t.z - eye.z)
        if (s.frustum.intersectsSphere(s.ball)) this.#write(m.at.array, m.look.array, n++, t)
      }
      m.seen = n
      m.mesh.visible = n > 0
      upload(m.at, n)
      upload(m.look, n)
    }
    // Of the trees that cast a sharp shadow, those where any of it may show: the line from the foot of
    // the tree to where the shadow of its top may end.
    const { planes } = s.frustum, sun = this.lit, end = (this.end ||= new T.Vector3())
    for (const c of this.casters) c.n = 0
    for (const t of this.shady) {
      const long = (2 * t.h) / max(sun.y, 0.05), foot = s.ball.center.set(t.x, t.y + t.h * 0.5, t.z), wide = t.h * 0.6 + 4
      end.set(t.x - sun.x * long, t.y + t.h - sun.y * long, t.z - sun.z * long)
      const a = wide + 0.08 * foot.distanceTo(eye), b = wide + 0.08 * end.distanceTo(eye), c = this.casters[t.kind]
      if (c.n < c.room && planes.every((p) => p.distanceToPoint(foot) > -a || p.distanceToPoint(end) > -b)) this.#write(c.at.array, c.look.array, c.n++, t)
    }
    for (const c of this.casters) {
      c.mesh.geometry.instanceCount = c.n
      c.mesh.visible = c.n > 0
      upload(c.at, c.n)
      upload(c.look, c.n)
    }
  }
  #gather(eye) {
    const [near, middle] = this.reach
    this.fresh = true
    this.last = { x: eye.x, z: eye.z }
    for (const m of this.models) m.list.length = 0
    // Nearest first: what they hide costs nothing.
    const all = [...this.world.near(eye.x, eye.z, middle + 8)].filter((t) => !t.rock).map((t) => [hypot(t.x - eye.x, t.z - eye.z), t]).sort((a, b) => a[0] - b[0])
    for (const [d, t] of all) {
      for (const few of [0, 1]) {
        if (few ? d < near - this.soft - 7 || d > middle + 7 : d > near + 7) continue
        const m = this.models[few * KINDS.length + t.kind]
        if (m.list.length < m.room) m.list.push(t)
      }
    }
  }
  // Which trees cast a sharp shadow near here?
  #shade(at, sun) {
    ;(this.spot ||= new T.Vector3()).copy(at)
    ;(this.lit ||= new T.Vector3()).copy(sun)
    const half = this.close + 7, flat = hypot(sun.x, sun.z), reach = min(220, (half + TALL * flat) / max(sun.y, 0.05))
    this.shady = []
    for (const t of this.world.near(at.x, at.z, reach)) if (!t.rock && shades(sun, half, t.x - at.x, t.y - at.y, t.z - at.z, t.h)) this.shady.push(t)
    this.fresh = true
  }
}
