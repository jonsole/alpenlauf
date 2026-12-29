// Building shapes out of simple solids in one coloured mesh, and the one material they all share.
// Adapted from RC Flight Sim (src/world/solids.js).
import * as T from 'three'
import { U, COMMON, SHADOW } from './light.js'
import { enough } from './cull.js'

// The graphics card has its own copy of a shape that never changes, so ours can go.
export function release(g) {
  for (const a of [...Object.values(g.attributes), g.index]) a?.onUpload(function () { this.array = null })
  return g
}

const Y = new T.Vector3(0, 1, 0), _c = new T.Color(), _m = new T.Matrix4(), _q = new T.Quaternion(), _e = new T.Euler(), _s = new T.Vector3(), _p = new T.Vector3()

// `kind` marks a surface: 0 paint, 1 glass that glows at night, 2 metal, 3 lamp.
export class Solids {
  constructor() {
    this.pos = []
    this.nor = []
    this.col = []
    this.kind = []
    this.index = []
    this.parts = [] // where each part starts in the index, and how big it is
    this.at = new T.Matrix4() // everything added is placed by this
    this.as = 0
  }
  add(geo, m, colour) {
    geo.applyMatrix4(m).applyMatrix4(this.at)
    _c.set(colour)
    const p = geo.attributes.position.array, n = geo.attributes.normal.array, base = this.kind.length
    this.#part(p)
    if (geo.index) for (const i of geo.index.array) this.index.push(base + i)
    else for (let i = 0; i < p.length / 3; i++) this.index.push(base + i)
    for (let i = 0; i < p.length; i += 3) {
      this.pos.push(p[i], p[i + 1], p[i + 2])
      this.nor.push(n[i], n[i + 1], n[i + 2])
      this.col.push(_c.r, _c.g, _c.b)
      this.kind.push(this.as)
    }
    return this
  }
  // Its size is that of a square covering as much of the picture.
  #part(p) {
    const size = [0, 1, 2].map((a) => {
      let lo = 1e9, hi = -1e9
      for (let i = a; i < p.length; i += 3) (lo = Math.min(lo, p[i])), (hi = Math.max(hi, p[i]))
      return hi - lo
    }).sort((a, b) => b - a)
    this.parts.push([this.index.length, Math.sqrt(size[0] * size[1])])
  }
  box(x, y, z, w, h, d, colour, turn = [0, 0, 0]) {
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(...turn)), _s.set(1, 1, 1))
    return this.add(new T.BoxGeometry(w, h, d), _m, colour)
  }
  // A round bar between two points (r1 at the far end).
  bar(a, b, r, colour, sides = 6, r1 = r) {
    const from = new T.Vector3(...a), to = new T.Vector3(...b), len = from.distanceTo(to)
    _q.setFromUnitVectors(Y, to.clone().sub(from).normalize())
    _m.compose(from.lerp(to, 0.5), _q, _s.set(1, 1, 1))
    return this.add(new T.CylinderGeometry(r1, r, len, sides), _m, colour)
  }
  pipe(points, r, colour, sides = 6) {
    for (let i = 1; i < points.length; i++) this.bar(points[i - 1], points[i], r, colour, sides)
    return this
  }
  ball(x, y, z, r, colour, scale = [1, 1, 1], detail = 8) {
    _m.compose(_p.set(x, y, z), _q.identity(), _s.set(...scale))
    return this.add(new T.SphereGeometry(r, detail, Math.max(4, detail - 2)), _m, colour)
  }
  // A flat face through four points, seen from both sides.
  quad(a, b, c, d, colour) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...c, ...d], 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.computeVertexNormals()
    return this.add(g, _m.identity(), colour)
  }
  tri(a, b, c, colour) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...c], 3))
    g.computeVertexNormals()
    return this.add(g, _m.identity(), colour)
  }
  // A smooth skin through a stack of rings: [{ points, colour(j) }].
  skin(rings, { closed = true, cap = true } = {}) {
    const n = rings[0].points.length, v = rings.map((r) => r.points.map((q) => new T.Vector3(...q)))
    const N = v.map((ring, i) => ring.map((_, j) => {
      const up = v[Math.min(v.length - 1, i + 1)][j].clone().sub(v[Math.max(0, i - 1)][j]), l = closed ? (j + n - 1) % n : Math.max(0, j - 1), r = closed ? (j + 1) % n : Math.min(n - 1, j + 1)
      return ring[r].clone().sub(ring[l]).cross(up).normalize().negate()
    }))
    const put = (i, j, colour, normal = N[i][j]) => {
      const q = v[i][j].clone().applyMatrix4(this.at), m = normal.clone().transformDirection(this.at)
      _c.set(colour)
      this.pos.push(q.x, q.y, q.z)
      this.nor.push(m.x, m.y, m.z)
      this.col.push(_c.r, _c.g, _c.b)
      this.kind.push(this.as)
    }
    this.#part(v.flat().flatMap((q) => [q.x, q.y, q.z]))
    for (let i = 1; i < v.length; i++)
      for (let j = 0; j < (closed ? n : n - 1); j++) {
        const k = (j + 1) % n, c = rings[i - 1].colour(j)
        const base = this.kind.length
        for (const [a, b] of [[i - 1, j], [i, j], [i, k], [i - 1, k]]) put(a, b, c)
        this.index.push(base, base + 1, base + 2, base, base + 2, base + 3)
      }
    if (cap)
      for (const [i, up] of [[0, -1], [v.length - 1, 1]]) {
        const normal = new T.Vector3(0, up, 0), c = rings[i].colour(-1)
        const base = this.kind.length
        for (let j = 0; j < n; j++) put(i, j, c, normal)
        for (let j = 1; j < n - 1; j++) this.index.push(base, base + (up > 0 ? j + 1 : j), base + (up > 0 ? j : j + 1))
      }
    return this
  }
  // Big parts first, so that far away the small ones can be left out.
  sort() {
    const { index } = this, total = index.length, order = this.parts.map(([from, size], i) => ({ from, to: this.parts[i + 1]?.[0] ?? total, size })).sort((a, b) => b.size - a.size)
    this.index = order.flatMap(({ from, to }) => index.slice(from, to))
    let n = 0
    return order.map(({ from, to, size }) => [size, (n += to - from)])
  }
  geometry() {
    const g = new T.BufferGeometry(), n = this.kind.length, nor = new Int8Array(n * 4), col = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        nor[i * 4 + k] = Math.round(this.nor[i * 3 + k] * 127)
        col[i * 4 + k] = Math.round(Math.sqrt(this.col[i * 3 + k]) * 255)
      }
      col[i * 4 + 3] = this.kind[i] * 85
    }
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.BufferAttribute(nor, 4, true))
    g.setAttribute('aPaint', new T.BufferAttribute(col, 4, true)) // the root of the colour, and a third of the kind
    g.setIndex(this.index)
    return g
  }
}

// Solids sorted into squares, so that only what is in view gets drawn.
export class SolidCells {
  constructor(size) {
    this.size = size
    this.cells = new Map()
  }
  at(x, z) {
    const key = `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`
    if (!this.cells.has(key)) this.cells.set(key, new Solids())
    return this.cells.get(key)
  }
  meshes(material) {
    return [...this.cells.values()].filter((s) => s.index.length).map((s) => {
      const sizes = s.sort(), m = new T.Mesh(s.geometry(), material)
      m.geometry.computeBoundingSphere()
      release(m.geometry)
      m.matrixAutoUpdate = false
      return { m, range: (least) => [0, enough(sizes, least)], broad: enough(sizes, 0.35) }
    })
  }
}

const VERTEX = COMMON + /* glsl */ `
attribute vec4 aPaint;
#ifdef TINTED
attribute vec3 iTint;
#endif
#ifdef BONES
uniform mat4 uBones[BONES]; attribute vec2 aBones; attribute float aWeight;
#endif
varying vec3 vPos, vN, vColor, vLocal; varying float vKind;
void main() {
  vec4 p = vec4(position, 1.0); vec3 n = normal;
  #ifdef USE_INSTANCING
    p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
  #endif
  #ifdef BONES
    mat4 bone = uBones[int(aBones.x + 0.5)] * (1.0 - aWeight) + uBones[int(aBones.y + 0.5)] * aWeight;
    p = bone * p; n = mat3(bone) * n;
  #endif
  p = modelMatrix * p; vN = normalize(mat3(modelMatrix) * n); vPos = p.xyz; vLocal = position;
  vec3 color = aPaint.rgb * aPaint.rgb;
  vColor = color; vKind = aPaint.w * 3.0;
  #ifdef TINTED
    // Pure white parts take the tint: jackets, cabins.
    vColor = mix(color, iTint, step(2.97, color.r + color.g + color.b));
  #endif
  gl_Position = projectionMatrix * viewMatrix * p;
}`
const FRAGMENT = COMMON + SHADOW + /* glsl */ `
varying vec3 vPos, vN, vColor, vLocal; varying float vKind;
uniform float uCap, uShine, uOpacity;
void main() {
  vec3 view = normalize(cameraPosition - vPos), n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  float dist = distance(cameraPosition, vPos), grain = vnoise(vPos.xz * 7.0 + vPos.y * 9.0);
  // Relief worked out from the place itself, not read from a picture: paint, timber and stone are
  // rough, metal and glass are smooth. Close up only, and it fades before it can shimmer.
  float polished = step(1.5, vKind) * step(vKind, 2.5) + step(0.5, vKind) * step(vKind, 1.5);
  float closeUp = (1.0 - smoothstep(16.0, 80.0, dist)) * (1.0 - polished);
  if (closeUp > 0.0) {
    vec2 q = abs(n.y) > 0.65 ? vPos.xz : (abs(n.x) > abs(n.z) ? vPos.zy : vPos.xy);
    float sc = 7.0, e = 0.022, h0 = vnoise(q * sc) + 0.5 * vnoise(q * sc * 3.1 + 5.0);
    float hx = vnoise((q + vec2(e, 0.0)) * sc) + 0.5 * vnoise((q + vec2(e, 0.0)) * sc * 3.1 + 5.0);
    float hy = vnoise((q + vec2(0.0, e)) * sc) + 0.5 * vnoise((q + vec2(0.0, e)) * sc * 3.1 + 5.0);
    vec3 t = normalize(cross(n, vec3(0.0, 1.0, 0.0)) + vec3(0.002, 0.0, 0.001)), b = cross(n, t);
    n = normalize(n + (t * (h0 - hx) + b * (h0 - hy)) * 2.6 * closeUp);
  }
  float sun = sunlight(vPos, n);
  vec3 lamps = lampLight(vPos, n), c = vColor;
  vec3 col = solidLight(c * (0.94 + 0.12 * grain), n, sun, 0.9) + c * lamps;
  vec3 r = reflect(-view, n);
  float fres = pow(1.0 - sat(dot(n, view)), 5.0), glass = step(0.5, vKind) * step(vKind, 1.5), metal = step(1.5, vKind) * step(vKind, 2.5);
  float shine = max(uShine, max(glass, metal * 0.5));
  col += (skyColor(normalize(vec3(r.x, abs(r.y), r.z))) * (0.04 + 0.7 * fres) + uSunColor * pow(sat(dot(r, uSunDir)), 90.0) * 5.0 * sun) * shine;
  if (glass > 0.5) {
    float lit = step(0.32, hash21(floor(vPos.xz * 0.45) + floor(vPos.y * 0.4)));
    col += vec3(1.0, 0.56, 0.2) * uNight * lit * (1.5 + 0.8 * grain);
  }
  if (vKind > 2.5) col = mix(c * 0.7, c * 7.0, uNight);
  // New snow settles on everything that faces the sky.
  float cap = smoothstep(0.35, 0.75, n.y + (grain - 0.5) * 0.35) * uCap * clamp(0.2 + uFresh * 4.5, 0.0, 1.0) * step(vKind, 2.5);
  col = mix(col, snowLight(vec3(0.9, 0.925, 0.95), n, view, sun, 1.0, 0.6, 0.0) + 0.9 * lamps, cap);
  gl_FragColor = vec4(haze(col, vPos), uOpacity < 1.0 ? uOpacity : AWAY(vPos));
}`
export function solidMaterial({ cap = 1, shine = 0.12, opacity = 1, tinted = false, double = false, bones } = {}) {
  return new T.ShaderMaterial({
    uniforms: { ...U, uCap: { value: cap }, uShine: { value: shine }, uOpacity: { value: opacity }, ...(bones && { uBones: bones }) },
    vertexShader: VERTEX, fragmentShader: FRAGMENT, defines: { ...(tinted && { TINTED: 1 }), ...(bones && { BONES: bones.value.length }) },
    side: double ? T.DoubleSide : T.FrontSide, transparent: opacity < 1, depthWrite: opacity >= 1,
  })
}
export const depthMaterial = (bones) => new T.ShaderMaterial({
  uniforms: bones ? { uBones: bones } : {}, defines: bones ? { BONES: bones.value.length } : {},
  vertexShader: '#ifdef BONES\nuniform mat4 uBones[BONES]; attribute vec2 aBones; attribute float aWeight;\n#endif\nvoid main() { vec4 p = vec4(position, 1.0);\n#ifdef BONES\n p = (uBones[int(aBones.x + 0.5)] * (1.0 - aWeight) + uBones[int(aBones.y + 0.5)] * aWeight) * p;\n#endif\n#ifdef USE_INSTANCING\n p = instanceMatrix * p;\n#endif\n gl_Position = projectionMatrix * modelViewMatrix * p; }',
  fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }', side: T.DoubleSide,
})

// Soft white blankets that grow as the snow falls: roofs, stations, signs.
export function snowMaterial() {
  return new T.ShaderMaterial({
    uniforms: U,
    vertexShader: COMMON + 'attribute float aLift; varying vec3 vPos, vN; void main() { vec4 p = modelMatrix * vec4(position, 1.0); p.y += aLift * (0.12 + uFresh * 1.35); vPos = p.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: COMMON + SHADOW + /* glsl */ `varying vec3 vPos, vN;
      void main() { vec3 view = normalize(cameraPosition - vPos); vec3 n = normalize(vN);
        float d = distance(cameraPosition, vPos), k = 1.0 - smoothstep(20.0, 120.0, d);
        vec2 g = vec2(vnoise(vPos.xz * 1.7 + vPos.y) - 0.5, vnoise(vPos.zx * 1.7 - vPos.y) - 0.5) * 0.5 + (vec2(vnoise(vPos.xz * 19.0), vnoise(vPos.zx * 19.0)) - 0.5) * 0.3 * k;
        n = normalize(n + vec3(g.x, 0.0, g.y));
        float sun = sunlight(vPos, n); vec3 a = vec3(0.9, 0.925, 0.95);
        gl_FragColor = vec4(haze(snowLight(a, n, view, sun, 1.0, 0.75, 0.0) + a * lampLight(vPos, n), vPos), AWAY(vPos)); }`,
    side: T.DoubleSide,
  })
}
