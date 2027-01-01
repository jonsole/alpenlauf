// The light everything shares: sun, blue skylight, haze, shadows and the way snow scatters light.
import * as T from 'three'
import { touches } from './cull.js'

const v3 = () => ({ value: new T.Vector3() })
// Every material points at these same objects, so changing one changes the whole scene.
export const U = {
  uSunDir: { value: new T.Vector3(0.5, 0.4, 0.6).normalize() },
  uSunColor: v3(),
  uSkyTop: v3(),
  uSkyLow: v3(),
  uGlow: v3(),
  uFill: v3(), // skylight on the snow: this is what turns the shadows blue
  uBounce: v3(),
  uFog: { value: 0.00012 },
  uCloud: { value: 0 },
  uTime: { value: 0 },
  uFresh: { value: 0 }, // metres of new snow lying on everything
  uSnowfall: { value: 0 },
  uWind: { value: new T.Vector3(4, 0, 5) },
  uBlown: { value: 0 }, // how far the air has moved, so gusts never make a pattern jump
  uPlayer: v3(),
  uShade: { value: null }, // mountain shadow, occlusion, forest, slush
  uShadowNear: { value: null },
  uShadowFar: { value: null },
  uNear: { value: new T.Matrix4() },
  uFar: { value: new T.Matrix4() },
  uGrain: { value: null },
  uLampMap: { value: null }, // light of the lamps on the ground, by night
  uNight: { value: 0 },
  uHead: { value: new T.Vector4(0, 0, 0, 0) }, // the skier's head torch: where, and how bright
  uHeadDir: { value: new T.Vector3(0, 0, 1) },
  uPixel: { value: 0.001 }, // size of a pixel, in metres, one metre away
}

export const COMMON = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
uniform vec3 uSunDir, uSunColor, uSkyTop, uSkyLow, uGlow, uFill, uBounce, uWind, uPlayer;
uniform float uBlown;
const vec2 WIND_DIR = vec2(0.6, 0.8);
uniform float uFog, uCloud, uTime, uFresh, uSnowfall, uPixel;
uniform sampler2D uShade, uLampMap;
uniform float uNight;
uniform vec4 uHead;
uniform vec3 uHeadDir;
uniform sampler2DShadow uShadowNear, uShadowFar;
uniform mat4 uNear, uFar;
float sat(float x) { return clamp(x, 0.0, 1.0); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec3 hash23(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yzz) * q.zyx); }
float vnoise(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + 1.0), f.x), f.y); }
vec3 skyColor(vec3 d) {
  float up = max(d.y, 0.0), s = max(dot(d, uSunDir), 0.0);
  vec3 c = mix(uSkyLow, uSkyTop, 1.0 - exp(-up * 3.4));
  float low = exp(-up * 5.0);
  return c + uGlow * (pow(s, 4.0) * 0.34 * low + pow(s, 24.0) * 0.4 + pow(s, 220.0) * 0.7) * (1.0 - 0.85 * uCloud);
}
// Haze that thins with height and scatters blue light first, so that distance turns things blue.
void hazeAt(vec3 pos, out vec3 through, out vec3 air) {
  vec3 v = pos - cameraPosition;
  float dist = length(v), k = 0.0011, dy = v.y * k;
  vec3 d = v / max(dist, 0.001);
  float path = abs(dy) < 0.001 ? 1.0 : (1.0 - exp(-dy)) / dy;
  float depth = uFog * exp(-cameraPosition.y * k) * path * dist + uSnowfall * dist * 0.003;
  through = exp(-depth * vec3(0.72, 1.0, 1.42));
  air = skyColor(normalize(vec3(d.x, max(d.y, 0.0) * 0.5 + 0.015, d.z))) * (1.0 - through);
}
// The panorama (backdrop.js) wants to know how far off everything is (km).
#ifdef LITE
#define AWAY(p) distance(cameraPosition, p) * 0.001
#else
#define AWAY(p) 1.0
#endif
vec3 haze(vec3 col, vec3 pos) { vec3 through, air; hazeAt(pos, through, air); return col * through + air; }
`
export const SHADOW = /* glsl */ `
vec2 worldUv(vec2 p) { return (p - vec2(-4096.0, -6400.0)) / 8192.0 + 0.5 / 1024.0; }
float sunMap(sampler2DShadow map, mat4 m, vec3 p, float soft, float rim, out float inside) {
  vec3 q = (m * vec4(p, 1.0)).xyz;
  vec2 e = abs(q.xy - 0.5);
  inside = 1.0 - smoothstep(rim, 0.495, max(e.x, e.y));
  if (inside <= 0.0 || q.z > 1.0) return 1.0;
  float a = hash21(gl_FragCoord.xy) * 6.283, s = 0.0;
  mat2 r = mat2(cos(a), sin(a), -sin(a), cos(a));
  #ifdef LITE
    return 0.5 * (texture(map, vec3(q.xy + r * vec2(0.55, 0.2) * soft, q.z)) + texture(map, vec3(q.xy - r * vec2(0.55, 0.2) * soft, q.z)));
  #endif
  s += texture(map, vec3(q.xy + r * vec2(-0.7, -0.35) * soft, q.z));
  s += texture(map, vec3(q.xy + r * vec2(0.55, -0.62) * soft, q.z));
  s += texture(map, vec3(q.xy + r * vec2(-0.28, 0.75) * soft, q.z));
  s += texture(map, vec3(q.xy + r * vec2(0.8, 0.42) * soft, q.z));
  s += texture(map, vec3(q.xy, q.z));
  return s * 0.2;
}
// Sunlight reaching a point: nearby things, distant trees, then whole mountains. One gives way to the
// other over many metres, as the shadows in them differ a little.
float sunlight(vec3 p, vec3 n) {
  float near, far, base = 0.0;
  float shade = texture2D(uShade, worldUv(p.xz)).r * (1.0 - 0.93 * uCloud);
  if (shade < 0.004) return 0.0;
  #ifdef FAR
    float a = 1.0; near = 0.0;
  #else
    #ifdef LITE
      // The map is coarser: blur as many of its dots, and keep clear of the ground by as many.
      float dot1 = 1.0 / float(textureSize(uShadowNear, 0).x), a = sunMap(uShadowNear, uNear, p + n * 20.0 * dot1, 0.65 * dot1, 0.3, near);
    #else
      float a = sunMap(uShadowNear, uNear, p + n * 0.035, 0.00085, 0.3, near);
    #endif
  #endif
  if (near >= 1.0) return a * shade;
  float b = sunMap(uShadowFar, uFar, p + n * 0.6, 0.0013, 0.42, far);
  float s = mix(1.0, mix(b, a, near), max(far, near));
  if (far <= 0.0) s = 1.0;
  return s * shade;
}
// Snow is not a surface but a deep pile of clear crystals. Light enters, bounces about and leaves
// somewhere else. Red is absorbed first, so what comes from deep inside is blue.
vec3 snowLight(vec3 albedo, vec3 n, vec3 view, float sun, float ao, float thin, float inside) {
  float ndl = dot(n, uSunDir);
  // Loose snow lets it wander further, so its lumps have no hard edges.
  vec3 wrap = vec3(0.07, 0.15, 0.31) + vec3(0.16, 0.17, 0.19) * thin;
  vec3 lit = clamp((ndl + wrap) / (1.0 + wrap), 0.0, 1.0);
  // The edges of shadows glow blue where light has seeped in sideways.
  vec3 seep = pow(vec3(sun), vec3(1.4, 1.0, 0.66));
  vec3 sky = mix(uBounce, uFill, 0.5 + 0.5 * n.y) * ao;
  vec3 col = uSunColor * lit * seep + sky;
  // Thin crests and loose banks pass sunlight from behind.
  float behind = pow(sat(dot(-view, normalize(uSunDir + n * 0.3))), 3.0);
  col += uSunColor * vec3(0.42, 0.78, 1.0) * behind * thin * (0.25 + 0.75 * sun) * 0.9;
  // Down in a track, light arrives through its walls.
  col += (uFill * 0.5 + uSunColor * 0.16 * sun) * vec3(0.05, 0.55, 1.0) * inside;
  return albedo * col;
}
// Floodlights, strings of bulbs, windows, and the torch on the skier's helmet.
vec3 lampLight(vec3 p, vec3 n) {
  if (uNight < 0.01) return vec3(0.0);
  vec3 c = texture2D(uLampMap, worldUv(p.xz)).rgb * (0.55 + 0.45 * n.y) * 2.1;
  vec3 to = uHead.xyz - p;
  float d = length(to);
  c += vec3(1.0, 0.93, 0.8) * uHead.w * smoothstep(0.8, 0.975, dot(-to / d, uHeadDir)) * (0.25 + 0.75 * max(dot(n, to / d), 0.0)) * 42.0 / (14.0 + d * d);
  return c * uNight;
}
// Forest from far off, where a tree is smaller than a pixel: needles and snow in one colour.
vec3 forestLight(float y, vec3 n, float sun, float ao) {
  float load = clamp(0.26 + y / 1500.0 + uFresh * 1.5, 0.0, 1.0);
  vec3 a = mix(vec3(0.045, 0.078, 0.07), vec3(0.84, 0.88, 0.93), 0.03 + 0.2 * load);
  return a * (uSunColor * (max(dot(n, uSunDir), 0.0) * 0.6 + 0.1) * sun + mix(uBounce, uFill, 0.62) * ao * 0.9);
}
vec3 solidLight(vec3 albedo, vec3 n, float sun, float ao) {
  return albedo * (uSunColor * max(dot(n, uSunDir), 0.0) * sun + mix(uBounce, uFill, 0.5 + 0.5 * n.y) * ao);
}
`
// Real snow is a heap of crystals. Each has its own facet, which lights up when it mirrors the sun
// to the eye, so the field flashes as you move. The grains keep a constant size on screen.
export const CRYSTALS = /* glsl */ `
float crystalLayer(vec2 p, float size, vec3 n, vec3 h, float rough, inout vec3 tilt) {
  vec2 c = floor(p / size), f = p / size - c - 0.5;
  vec3 r = hash23(c);
  vec2 o = f - (r.xy - 0.5) * 0.7;
  float body = (1.0 - smoothstep(0.12, 0.62, length(o)));
  tilt += vec3(r.x - 0.5, 0.0, r.y - 0.5) * body;
  vec3 facet = normalize(n + (hash23(c + 71.7) * 2.0 - 1.0) * rough);
  float flash = pow(sat(dot(facet, h)), 900.0) * step(0.55, r.z);
  return flash * (1.0 - smoothstep(0.05, 0.5, length(o))) ;
}
// Returns the strength of the flashes, and leans the normal of each grain.
float crystals(vec2 p, float px, vec3 n, vec3 view, out vec3 tilt, out float grain) {
  vec3 h = normalize(uSunDir + view);
  tilt = vec3(0.0);
  float level = log2(max(px * 2.4, 0.0045)), f = fract(level), s = exp2(floor(level));
  vec3 a = vec3(0.0), b = vec3(0.0);
  #ifdef LITE
    // Two sizes of crystals only where one gives way to the other.
    f = smoothstep(0.3, 0.7, f);
    float x = f < 1.0 ? crystalLayer(p, s, n, h, 0.42, a) : 0.0, y = f > 0.0 ? crystalLayer(p + 13.7, s * 2.0, n, h, 0.42, b) : 0.0;
  #else
    float x = crystalLayer(p, s, n, h, 0.42, a), y = crystalLayer(p + 13.7, s * 2.0, n, h, 0.42, b);
  #endif
  tilt = mix(a, b, f);
  grain = tilt.x + tilt.z;
  return mix(x, y, f);
}
`

// Two sun shadow maps: a sharp one around the skier and a wide one for the forest.
class ShadowMap {
  constructor(size, half, depth) {
    this.size = size
    this.half = half
    this.camera = new T.OrthographicCamera(-half, half, half, -half, 1, depth)
    this.depth = depth
    // Only the depth counts, but there has to be a colour too: the smallest there is.
    this.target = new T.WebGLRenderTarget(size, size, { depthBuffer: true, format: T.RedFormat, magFilter: T.NearestFilter, minFilter: T.NearestFilter })
    this.target.depthTexture = new T.DepthTexture(size, size, T.UnsignedIntType)
    this.target.depthTexture.compareFunction = T.LessEqualCompare
    this.target.depthTexture.magFilter = this.target.depthTexture.minFilter = T.LinearFilter
    this.matrix = new T.Matrix4()
  }
  aim(centre) {
    const sun = U.uSunDir.value, cam = this.camera, texel = (2 * this.half) / this.size
    cam.up.set(0, 1, 0)
    cam.position.set(0, 0, 0)
    cam.lookAt(-sun.x, -sun.y, -sun.z)
    cam.updateMatrixWorld()
    // Move in whole texels, so that shadow edges don't crawl.
    const local = centre.clone().applyMatrix4(cam.matrixWorld.clone().invert())
    local.x = Math.round(local.x / texel) * texel
    local.y = Math.round(local.y / texel) * texel
    local.z += this.depth * 0.5
    cam.position.copy(local.applyMatrix4(cam.matrixWorld))
    cam.updateMatrixWorld()
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5 - 0.0004, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse)
  }
}

export const SKY = COMMON + /* glsl */ `
varying vec3 vDir;
#ifdef LITE
#define OCTAVES 3
#else
#define OCTAVES 5
#endif
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < OCTAVES; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return s; }
uniform float uStars;
vec3 sky(vec3 d) {
  vec3 c = skyColor(d);
  float s = max(dot(d, uSunDir), 0.0);
  // High, combed-out cirrus, brightest towards the sun.
  if (d.y > 0.01) {
    vec2 q = d.xz / (d.y + 0.16);
    vec2 w = q + uTime * vec2(0.0022, 0.0031);
    float streak = fbm(vec2(w.x * 0.9 + w.y * 0.5, w.y * 0.35 - w.x * 0.2) * 2.6 + fbm(w * 1.3) * 1.3);
    float cirrus = smoothstep(0.46, 0.86, streak) * smoothstep(0.01, 0.2, d.y);
    vec3 lit = uSunColor * (0.2 + 0.36 * pow(s, 6.0)) + uFill * 0.5;
    c = mix(c, lit, cirrus * 0.62 * (1.0 - uCloud));
    float deck = fbm(w * 1.7 + 4.0) * 0.6 + fbm(w * 4.1) * 0.4;
    c = mix(c, mix(uSkyLow, uSkyTop, 0.35) * (0.86 + 0.34 * deck) + uGlow * 0.1 * pow(s, 3.0), uCloud * smoothstep(0.0, 0.12, d.y));
    vec2 cell = floor(d.xz / (d.y + 0.4) * 190.0);
    c += uStars * step(0.9972, hash21(cell)) * (0.5 + 0.5 * sin(uTime * 2.0 + cell.x)) * smoothstep(0.05, 0.35, d.y) * (1.0 - uCloud);
  }
  c += uSunColor * smoothstep(0.99955, 0.99975, dot(d, uSunDir)) * 9.0 * (1.0 - uCloud);
  return c;
}`
const SKY_FRAGMENT = SKY + 'void main() { gl_FragColor = vec4(sky(normalize(vDir)), 60.0); }'

const quad = new T.Mesh(new T.PlaneGeometry(2, 2))
quad.frustumCulled = false
const quadCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
const FULL = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'
export function pass(renderer, material, target, clear = false) {
  quad.material = material
  renderer.setRenderTarget(target)
  const auto = renderer.autoClear
  renderer.autoClear = clear
  renderer.render(quad, quadCamera)
  renderer.autoClear = auto
}
export const screenMaterial = (fragmentShader, uniforms, more = {}) => new T.ShaderMaterial({ vertexShader: FULL, fragmentShader: 'precision highp float; varying vec2 vUv;\n' + fragmentShader, uniforms, depthTest: false, depthWrite: false, ...more })

// Copy what was just drawn into `from` to a spot in another picture. Drawing straight into a corner of
// a large picture costs a phone far more: it fetches and stores all of it, each time.
export function paste(renderer, from, to, x, y, w = from.width, h = from.height, x0 = 0, y0 = 0) {
  const gl = renderer.getContext()
  renderer.setRenderTarget(from)
  renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(to.texture).__webglTexture)
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, x, y, x0, y0, w, h)
}
// What is in the depth buffer won't be needed again, so it need not be stored.
export function forgetDepth(renderer) {
  const gl = renderer.getContext()
  gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT])
}

const _a = new T.Vector3(), _b = new T.Vector3()

// The way to the graphics card. Right after a browser has lost it, it may say no for a minute or two, so
// this asks again for a while. `wait(n)` is called before each new try, and says how it goes on.
// Which card of a computer with two it gives is left to the browser: asking for the strongest may mean a switch, and a loss.
export async function connect(canvas, wait) {
  const ask = { antialias: false, alpha: false, depth: false, stencil: false }
  let why = ''
  const hear = (e) => (why = e.statusMessage || why)
  canvas.addEventListener('webglcontextcreationerror', hear)
  try {
    for (let n = 1; ; n++) {
      const gl = canvas.getContext('webgl2', ask)
      if (gl) return gl
      if (!self.WebGL2RenderingContext || !(await wait(n))) throw Object.assign(new Error('WebGL 2 is unavailable'), { why, known: !!self.WebGL2RenderingContext })
    }
  } finally {
    canvas.removeEventListener('webglcontextcreationerror', hear)
  }
}

export class Stage {
  constructor(canvas, quality, gl) {
    // Without these there is no way to draw light brighter than white.
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('WebGL cannot draw into float pictures here')
    this.quality = quality
    this.level = 0
    this.renderer = new T.WebGLRenderer({ canvas, context: gl })
    this.renderer.info.autoReset = false
    this.renderer.autoClear = false
    this.scene = new T.Scene()
    this.scene.matrixWorldAutoUpdate = false // draw() does it, once for all the passes
    this.camera = new T.PerspectiveCamera(62, 1, 0.12, 42000)
    this.near = new ShadowMap(quality.close[0], quality.close[1], 700)
    this.far = new ShadowMap(quality.shadow, 330, 2600)
    U.uShadowNear.value = this.near.target.depthTexture
    U.uShadowFar.value = this.far.target.depthTexture
    U.uNear.value = this.near.matrix
    U.uFar.value = this.far.matrix
    this.stars = { value: 0 }
    this.sky = new T.Mesh(
      new T.SphereGeometry(30000, 32, 24),
      new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, uniforms: { ...U, uStars: this.stars }, fragmentShader: SKY_FRAGMENT, vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0); gl_Position.z = gl_Position.w; }' }),
    )
    this.sky.frustumCulled = false
    this.sky.renderOrder = 30 // last, and only where nothing else is
    this.scene.add(this.sky)
    this.distant = new T.Scene() // casts shadows in the wide map and nothing else
    this.distant.matrixWorldAutoUpdate = false
    // What is to be drawn now, by layer. Most chunks of the scene are hidden, and going through all
    // of them for every pass takes longer than drawing the rest.
    this.lists = [[], [], []]
    this.view = new T.Scene()
    this.view.matrixWorldAutoUpdate = false
    this.moving = [] // things with a position that changes
    this.known = 0
    this.casters = [] // { mesh, near: material, far: material }
    this.casting = []
    this.before = []
    this.farAt = new T.Vector3(1e9, 0, 0)
    this.#post()
  }

  // Once everything is in place: the simpler version of every shader, for phones.
  lighten() {
    if (!this.quality.lite) return
    const all = new Set(this.casters.flatMap((c) => [c.near, c.far]))
    this.scene.traverse((o) => all.add(o.material))
    for (const m of all) if (m) m.defines = { ...m.defines, LITE: 1 }
  }

  // Draws everything there is once, seen or not, so that all shaders and shapes are ready
  // before you set off. Otherwise each would hold the game up when it first comes into view.
  // It goes in small parts, and `rest` waits between them: a browser that gets no answer from the
  // graphics card for too long takes it away.
  async warm(rest) {
    const { scene, distant, renderer } = this, gl = renderer.getContext(), back = [], parts = new Map()
    this.warming = true
    this.camera.layers.enableAll()
    // Some shadows are cast by simpler stand-ins, which are in no scene.
    const apart = this.casters.map((c) => c.mesh).filter((m) => !m.parent)
    for (const s of [scene, distant, ...apart]) s.traverse((o) => {
      if (!o.isMesh && !o.isPoints) return
      const g = o.geometry, was = [o.visible, o.frustumCulled, o.count, g.instanceCount, g.drawRange.count]
      back.push(() => ([o.visible, o.frustumCulled] = was, o.isInstancedMesh && (o.count = was[2]), g.isInstancedBufferGeometry && (g.instanceCount = was[3]), (g.drawRange.count = was[4])))
      const key = [o.material].flat()[0]
      parts.set(key, [...(parts.get(key) || []), o])
      o.visible = false
      o.frustumCulled = false
      if (o.isInstancedMesh) o.count = Math.max(1, o.count)
      if (g.isInstancedBufferGeometry) g.instanceCount = Math.max(1, g.instanceCount)
      if (!g.drawRange.count) g.drawRange.count = 3
    })
    const at = this.camera.position.clone(), MOST = 400
    const show = (list, on) => {
      for (const o of list) for (let up = o; up && up !== scene && up !== distant; up = up.parent) if (up === o || on) up.visible = on
    }
    const all = [...parts.values()]
    try {
      for (let i = 0; i < all.length && !gl.isContextLost(); ) {
        // Two shaders at a time, and not too many things.
        const list = all[i].splice(0, MOST)
        if (!all[i].length) i++
        if (i < all.length && list.length < MOST / 2) {
          list.push(...all[i].splice(0, MOST - list.length))
          if (!all[i].length) i++
        }
        show(list, true)
        this.staleSun = true
        this.draw(at, 0.2)
        gl.readPixels(0, 0, 1, 1, 6408, 5121, new Uint8Array(4)) // wait until it is done
        show(list, false)
        await rest()
      }
    } finally {
      for (const f of back) f()
    }
    this.camera.layers.set(0)
    this.staleSun = true
    this.warming = false
  }

  // Go through the scene once, for all the passes of this frame.
  #sift() {
    const { scene, lists, warming } = this, all = scene.children
    if (all.length !== this.known) scene.updateMatrixWorld(true)
    else for (const o of this.moving) if (o.visible) o.updateMatrixWorld()
    this.known = all.length
    for (const l of lists) l.length = 0
    for (const o of all) {
      if (!o.visible) continue
      const { mask } = o.layers
      if (mask & 1 || warming) lists[0].push(o)
      if (mask & 2) lists[1].push(o)
      if (mask & 4) lists[2].push(o)
    }
  }
  // Draw only these.
  render(list, camera) {
    this.view.children = list
    this.renderer.render(this.view, camera)
  }

  // Register something that casts shadows, with the materials to use in each map.
  // `broad`: the first so many corners are enough for a shadow.
  cast(mesh, near, far, broad = Infinity) {
    this.casters.push({ mesh, near, far, broad })
    for (const m of [near, far]) if (m) m.colorWrite = false
    return mesh
  }

  #post() {
    this.scenePass = { tScene: { value: null }, tBloom: { value: null }, tRays: { value: null }, uSun: { value: new T.Vector3() }, uSpeed: { value: 0 }, uExposure: { value: 1 }, uPart: { value: new T.Vector2(1, 1) }, uGlow: { value: new T.Vector2(1, 1) }, uShaft: { value: new T.Vector2(1, 1) }, uTime: U.uTime, uFlash: { value: 0 }, uWarm: { value: new T.Vector3(1, 1, 1) }, uTint: { value: new T.Vector3(1, 1, 1) } }
    // One broken pixel (not a number, or endless) would spread through the glow over the whole picture
    // for a frame.
    const SOUND = 'vec3 sound(vec3 c) { return vec3(c.r >= 0.0 ? min(c.r, 14.0) : 0.0, c.g >= 0.0 ? min(c.g, 14.0) : 0.0, c.b >= 0.0 ? min(c.b, 14.0) : 0.0); }\n'
    this.bright = screenMaterial(SOUND + `uniform sampler2D tScene; uniform float uExposure; uniform vec2 uPart;
      void main() { vec2 e = 1.0 / vec2(textureSize(tScene, 0)), at = min(vUv * uPart, uPart - 1.5 * e); vec3 c = vec3(0.0);
        for (int i = 0; i < 4; i++) { vec3 s = sound(texture2D(tScene, at + e * (vec2(i % 2, i / 2) * 2.0 - 1.0)).rgb * uExposure); c += s / (1.0 + 0.22 * max(s.r, max(s.g, s.b))); }
        c *= 0.25; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(0.92, 1.9, l), 1.0); }`, { tScene: this.scenePass.tScene, uExposure: this.scenePass.uExposure, uPart: this.scenePass.uPart })
    // Only the part of a picture that is in use may be read (uIn): what lies beyond it is old.
    const READ = 'uniform sampler2D tIn; uniform vec2 uIn; vec2 e; vec3 at(vec2 p) { return texture2D(tIn, min(p, uIn - 0.5 * e)).rgb; } '
    this.down = screenMaterial(READ + `void main() { e = 1.0 / vec2(textureSize(tIn, 0)); vec2 p = vUv * uIn; vec3 c = at(p) * 4.0;
        c += at(p + e) + at(p - e) + at(p + vec2(e.x, -e.y)) + at(p + vec2(-e.x, e.y)); gl_FragColor = vec4(c / 8.0, 1.0); }`, { tIn: { value: null }, uIn: { value: null } })
    this.up = screenMaterial(READ + `void main() { e = 1.0 / vec2(textureSize(tIn, 0)); vec2 p = vUv * uIn; vec3 c = vec3(0.0);
        c += at(p + vec2(-2.0, 0.0) * e) + at(p + vec2(2.0, 0.0) * e) + at(p + vec2(0.0, 2.0) * e) + at(p + vec2(0.0, -2.0) * e);
        c += 2.0 * (at(p + e) + at(p - e) + at(p + vec2(e.x, -e.y)) + at(p + vec2(-e.x, e.y))); gl_FragColor = vec4(c / 12.0, 1.0); }`, { tIn: { value: null }, uIn: { value: null } }, { blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, transparent: true })
    this.rays = screenMaterial(READ + `uniform vec3 uSun; void main() { vec3 c = vec3(0.0); vec2 p = vUv, s = (uSun.xy - vUv) / 26.0; float w = 1.0; e = 1.0 / vec2(textureSize(tIn, 0));
        for (int i = 0; i < 26; i++) { p += s; c += at(p * uIn) * w; w *= 0.945; } gl_FragColor = vec4(c / 16.0 * uSun.z, 1.0); }`, { tIn: { value: null }, uIn: { value: null }, uSun: this.scenePass.uSun })
    this.final = screenMaterial(SOUND + `uniform sampler2D tScene, tBloom, tRays; uniform float uSpeed, uExposure, uTime, uFlash; uniform vec3 uSun, uTint; uniform vec2 uPart, uGlow, uShaft;
      vec3 soft(sampler2D t, vec2 part) { return texture2D(t, min(vUv * part, part - 0.5 / vec2(textureSize(t, 0)))).rgb; }
      vec3 scene(vec2 uv) { return sound(texture2D(tScene, min(uv * uPart, uPart - 0.5 / vec2(textureSize(tScene, 0)))).rgb); }
      float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float film(float x) { x = max(x, 0.0); float a = x * (x * 2.35 + 0.08), b = x * (x * 2.18 + 0.62) + 0.16; return clamp(a / b, 0.0, 1.0); }
      vec3 film(vec3 x) { x = max(x, 0.0); vec3 a = x * (x * 2.35 + 0.08), b = x * (x * 2.18 + 0.62) + 0.16; return clamp(a / b, 0.0, 1.0); }
      void main() {
        vec2 c = vUv - 0.5; vec3 col;
        #ifdef LITE
        col = scene(vUv) * uExposure;
        if (uGlow.x > 0.0) col += soft(tBloom, uGlow) * 0.11;
        #else
        float blur = uSpeed * dot(c, c);
        if (blur > 0.0004) { col = vec3(0.0); for (int i = 0; i < 6; i++) col += scene(vUv - c * blur * (float(i) + h(gl_FragCoord.xy)) / 6.0); col /= 6.0; }
        else col = scene(vUv);
        col = col * uExposure + soft(tBloom, uGlow) * 0.11 + soft(tRays, uShaft) * 0.26;
        #endif
        col *= uTint;
        // Brightness goes through the curve and takes the colour along, so that a low sun stays gold where
        // each colour on its own would bleach. Only the very brightest turns a warm white.
        float peak = mix(dot(col, vec3(0.2126, 0.7152, 0.0722)), max(col.r, max(col.g, col.b)), 0.5) + 1e-5, y = film(peak);
        vec3 hue = mix(col / peak, vec3(1.006, 0.995, 0.975), smoothstep(0.62, 0.98, y) * 0.72);
        col = mix(hue * y, film(col), 0.5);
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = max(mix(vec3(l), col, 1.12) + vec3(-0.004, 0.0, 0.013) * (1.0 - l) * (1.0 - l), 0.0);
        col *= 1.0 - 0.42 * dot(c, c);
        col = mix(col, vec3(0.96, 0.98, 1.0), uFlash);
        col = mix(col * 12.92, 1.055 * pow(max(col, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, col));
        gl_FragColor = vec4(col + (h(gl_FragCoord.xy + fract(uTime)) - 0.5) / 255.0, 1.0);
      }`, this.scenePass, this.quality.lite ? { defines: { LITE: 1 } } : {})
  }

  // How many pixels are drawn for each one of the page, if a picture may have so many in all.
  ratio(w, h, pixels) {
    return Math.min(devicePixelRatio || 1, this.quality.ratio, Math.sqrt(pixels / (w * h)))
  }
  size(w, h) {
    // An embedded or hidden page can be 0 pixels wide for a moment.
    w = Math.max(16, w || 0)
    h = Math.max(16, h || 0)
    const q = this.quality, ratio = this.ratio(w, h, q.most), now = [w, h, ratio].join()
    if (now === this.sized) return
    this.sized = now
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    for (const t of [this.main, this.shaft, ...(this.chain || [])]) t?.dispose()
    const W = Math.round(w * ratio), H = Math.round(h * ratio), half = { type: T.HalfFloatType, depthBuffer: false }
    this.main = new T.WebGLRenderTarget(W, H, { type: T.HalfFloatType, samples: q.samples })
    // The glow starts from a picture half the size, or a quarter where every pixel counts.
    const from = q.lite ? 2 : 1
    this.chain = Array.from({ length: q.lite ? 3 : 6 }, (_, i) => new T.WebGLRenderTarget(Math.max(2, W >> (i + from)), Math.max(2, H >> (i + from)), half))
    this.shaft = q.lite ? null : new T.WebGLRenderTarget(Math.max(2, W >> 2), Math.max(2, H >> 2), half)
    this.sharpen(w, h, q.pixels)
  }
  // Draw only so many pixels, in a corner of the picture that is there already: making a new one
  // for every change would hold the game up. Returns the share of all pixels.
  sharpen(w, h, pixels) {
    const { width, height } = this.main, k = Math.min(1, this.ratio(w, h, pixels) / this.ratio(w, h, this.quality.most)), W = Math.round(width * k), H = Math.round(height * k)
    this.main.viewport.set(0, 0, W, H)
    this.scenePass.uPart.value.set(W / width, H / height)
    // The glow uses the same part of its pictures.
    for (const t of [this.shaft, ...this.chain]) {
      if (!t) continue
      const a = Math.max(1, Math.round(t.width * k)), b = Math.max(1, Math.round(t.height * k))
      t.viewport.set(0, 0, a, b)
      t.used = new T.Vector2(a / t.width, b / t.height)
    }
    if (this.shaft) this.scenePass.uShaft.value = this.shaft.used
    this.pixels = H
    this.drawn = [W, H]
    return (W * H) / (width * height)
  }

  #forget() {
    const gl = this.renderer.getContext()
    gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0])
  }
  #within({ geometry: { boundingSphere: s }, userData }, { right, matrixWorldInverse: { elements: m } }) {
    const { x, y, z } = s.center
    if (Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > right + s.radius || Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > right + s.radius) return false
    return touches(userData.patches, m, right)
  }
  #shadows(focus) {
    const r = this.renderer, move = this.farAt.distanceTo(focus) > (this.quality.lite ? 60 : 30) || this.staleSun
    this.busy = move // enough to do in this frame
    const maps = [[this.near, 'near']]
    this.near.aim(focus)
    if (move) {
      this.far.aim(focus)
      this.farAt.copy(focus)
      this.staleSun = false
      maps.push([this.far, 'far'])
    }
    for (const [map, key] of maps) {
      const list = this.casting, back = this.before, wide = map.camera.right * 1.5
      list.length = back.length = 0
      for (let k = 0; k < this.casters.length; k++) {
        const c = this.casters[k], { mesh } = c
        // `aside`: its shadow falls somewhere else (see lifts.js).
        if (!c[key] || !mesh.visible || (key === 'near' && mesh.userData.aside && !this.warming)) continue
        // Nor does that of what stands far apart in a wide area.
        if (key === 'near' && mesh.userData.patches && !this.warming && !this.#within(mesh, map.camera)) continue
        list.push(mesh)
        back.push(mesh.material, mesh.geometry.drawRange.count)
        mesh.material = c[key]
        if (mesh.geometry.drawRange.count > c.broad) mesh.geometry.drawRange.count = c.broad
      }
      if (key === 'far')
        for (const m of this.distant.children) {
          const { center, radius } = m.geometry.boundingSphere
          if (this.warming || Math.hypot(center.x - focus.x, center.z - focus.z) < radius + wide) list.push(m)
        }
      r.setRenderTarget(map.target)
      this.#forget() // no need to fetch the old colour, nor to keep the new one
      r.clear(false, true, false)
      this.render(list, map.camera)
      this.#forget()
      for (let k = 0; k < back.length; k += 2) {
        list[k / 2].material = back[k]
        list[k / 2].geometry.drawRange.count = back[k + 1]
      }
    }
  }

  draw(focus, speed) {
    const r = this.renderer, cam = this.camera
    cam.updateMatrixWorld()
    this.#sift()
    U.uPixel.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / this.pixels
    this.#shadows(focus)
    this.panorama?.() // needs the shadows
    r.setRenderTarget(this.main)
    r.clear()
    this.render(this.lists[0], cam)
    if (!this.quality.samples) forgetDepth(r) // three.js does it itself for smoothed pictures
    const sun = _a.copy(U.uSunDir.value).multiplyScalar(1000).add(cam.position).project(cam), facing = cam.getWorldDirection(_b).dot(U.uSunDir.value)
    const s = this.scenePass
    s.uSun.value.set(sun.x * 0.5 + 0.5, sun.y * 0.5 + 0.5, Math.max(0, Math.min(1, facing * 2 - 0.5)) * (1 - U.uCloud.value))
    s.tScene.value = this.main.texture
    s.uSpeed.value = speed
    if (this.level >= 2) {
      // Keep the same final shader and never sample a previous frame's glow.
      s.tBloom.value = null
      s.uGlow.value.set(0, 0)
      pass(r, this.final, null)
      return
    }
    const { chain } = this, last = chain.length - 1
    s.uGlow.value.copy(chain[0].used)
    // What a picture held before is of no use, except where the glow is added up.
    const from = (material, source, target, fresh) => {
      material.uniforms.tIn.value = source.texture
      material.uniforms.uIn.value = source.used
      pass(r, material, target, fresh)
    }
    pass(r, this.bright, chain[0], true)
    for (let i = 1; i <= last; i++) from(this.down, chain[i - 1], chain[i], true)
    if (this.shaft) from(this.rays, chain[2], this.shaft, true)
    for (let i = last; i > 0; i--) from(this.up, chain[i], chain[i - 1], false)
    s.tBloom.value = chain[0].texture
    if (this.shaft) s.tRays.value = this.shaft.texture
    pass(r, this.final, null)
  }
}
