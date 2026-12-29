// Effects worked out from the depth of the picture, after the scene is drawn: contact shadows
// (ambient occlusion), reflections of what is on the screen, and the light that hangs in the air.
import * as T from 'three'
import { U, pass, screenMaterial } from './light.js'

// The point a pixel shows, in front of the camera. (View space: x right, y up, z towards you.)
const VIEW = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uProj, uInvProj;
uniform vec2 uPart, uTexel;
vec3 eyeAt(vec2 uv, float d) { vec4 c = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); vec4 v = uInvProj * c; return v.xyz / v.w; }
vec2 edge(vec2 uv) { return clamp(uv, uTexel, uPart - uTexel); }
`
// The way the surface faces. Neighbours that belong to something else are ignored, so that the
// outline of a roof or a tree doesn't lean the normal of the snow behind it.
const NORMAL = /* glsl */ `
vec3 facing(vec2 uv, float d, vec3 p, out float far) {
  vec2 e = uTexel * 1.5;
  float dr = texture2D(tDepth, edge(uv + vec2(e.x, 0.0))).x, dl = texture2D(tDepth, edge(uv - vec2(e.x, 0.0))).x;
  float du = texture2D(tDepth, edge(uv + vec2(0.0, e.y))).x, dd = texture2D(tDepth, edge(uv - vec2(0.0, e.y))).x;
  vec3 pr = eyeAt(uv + vec2(e.x, 0.0), dr), pl = eyeAt(uv - vec2(e.x, 0.0), dl);
  vec3 pu = eyeAt(uv + vec2(0.0, e.y), du), pd = eyeAt(uv - vec2(0.0, e.y), dd);
  far = max(max(length(pr - p), length(pl - p)), max(length(pu - p), length(pd - p)));
  vec3 n = normalize(cross(pr - pl, pu - pd));
  float front = dot(n, -normalize(p));
  n *= front < 0.0 ? -1.0 : 1.0;
  // A sudden step is a hole or an edge: there, take the face that looks at you.
  return normalize(mix(n, -normalize(p), smoothstep(0.7, 3.0, far)));
}
float grain2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float nois(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f);
  return mix(mix(grain2(i), grain2(i + vec2(1.0, 0.0)), f.x), mix(grain2(i + vec2(0.0, 1.0)), grain2(i + 1.0), f.x), f.y); }
`

export class PostFx {
  constructor(quality = {}) {
    // Each effect can be switched off on its own.
    this.useAO = !!quality.ao
    this.useRefl = !!quality.refl
    this.useVol = !!quality.vol
    this.on = this.useAO || this.useRefl || this.useVol
    const shared = {
      tDepth: { value: null }, uProj: { value: new T.Matrix4() }, uInvProj: { value: new T.Matrix4() },
      uPart: { value: new T.Vector2(1, 1) }, uTexel: { value: new T.Vector2(1 / 1920, 1 / 1080) },
    }
    this.share = shared
    this.u = {
      ...shared,
      tColor: { value: null }, tAO: { value: null }, tAOin: { value: null },
      uWorld: { value: new T.Matrix4() }, uCam: { value: new T.Vector3() },
      uSunDir: U.uSunDir, uSunColor: U.uSunColor, uFill: U.uFill, uShade: U.uShade, uNight: U.uNight, uTime: U.uTime,
      uAO: { value: 0.55 }, uRefl: { value: 0.16 }, uVol: { value: 0.8 },
    }

    this.occ = screenMaterial(VIEW + NORMAL + /* glsl */ `
      uniform float uAO;
      void main() {
        vec2 uv = vUv * uPart;
        float d = texture2D(tDepth, edge(uv)).x;
        if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
        vec3 p = eyeAt(uv, d);
        float far;
        vec3 n = facing(uv, d, p, far);
        float rnd = grain2(gl_FragCoord.xy);
        vec3 t = normalize(cross(n, vec3(0.0, 1.0, 0.0)) + vec3(0.003, 0.0, 0.0)), b = cross(n, t);
        float hidden = 0.0, reach = 0.62 + 0.5 * far;
        for (int i = 0; i < 12; i++) {
          float a = (float(i) + 0.5) / 12.0, ang = a * 19.74 + rnd * 6.28;
          vec3 dir = normalize(t * cos(ang) + b * sin(ang) + n * (0.3 + 0.7 * a));
          vec3 q = p + dir * reach * (0.3 + 0.7 * rnd);
          vec4 clip = uProj * vec4(q, 1.0);
          if (clip.w <= 0.0) continue;
          vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
          if (suv.x < 0.0 || suv.y < 0.0 || suv.x > uPart.x || suv.y > uPart.y) continue;
          float sd = texture2D(tDepth, suv).x, qd = clip.z / clip.w * 0.5 + 0.5;
          hidden += clamp((qd - sd) * 26.0, 0.0, 1.0);
        }
        float ao = 1.0 - clamp(hidden / 12.0 * 1.5, 0.0, 1.0) * uAO;
        gl_FragColor = vec4(ao, ao, ao, 1.0);
      }`, shared)
    this.blur = screenMaterial(VIEW + /* glsl */ `
      uniform sampler2D tAOin;
      void main() {
        vec2 uv = vUv * uPart, e = uTexel * 1.6;
        float c = texture2D(tAOin, edge(uv)).r, w = 1.0, sum = c;
        for (int i = 0; i < 8; i++) {
          vec2 o = i == 0 ? vec2(e.x, 0.0) : i == 1 ? vec2(-e.x, 0.0) : i == 2 ? vec2(0.0, e.y) : i == 3 ? vec2(0.0, -e.y)
            : i == 4 ? vec2(e.x, e.y) : i == 5 ? vec2(-e.x, e.y) : i == 6 ? vec2(e.x, -e.y) : vec2(-e.x, -e.y);
          float k = texture2D(tAOin, edge(uv + o)).r;
          sum += k * 0.7; w += 0.7;
        }
        gl_FragColor = vec4(vec3(sum / w), 1.0);
      }`, { ...shared, tAOin: this.u.tAOin })

    this.lit = screenMaterial(VIEW + NORMAL + /* glsl */ `
      uniform sampler2D tColor, tAO, uShade;
      uniform mat4 uWorld;
      uniform vec3 uCam, uSunDir, uSunColor, uFill;
      uniform float uTime, uAO, uRefl, uVol, uNight;
      void main() {
        vec2 uv = vUv * uPart;
        float d = texture2D(tDepth, edge(uv)).x;
        vec3 col = texture2D(tColor, edge(uv)).rgb;
        // The sky needs none of this: it is already air.
        if (d >= 0.99999) { gl_FragColor = vec4(col, 1.0); return; }
        vec3 p = eyeAt(uv, d);
        vec3 view = normalize(p);
        float far;
        vec3 n = facing(uv, d, p, far);
#ifdef AO
        col *= mix(1.0, texture2D(tAO, edge(uv)).r, 0.9);
#endif

#ifdef REFL
        // What the screen shows that this surface would catch.
        vec3 r = reflect(view, n);
        if (r.z < -0.03) {
          float reach = 0.6, fade = 1.0, found = 0.0;
          vec3 got = col;
          for (int i = 0; i < 20; i++) {
            vec3 q = p + n * 0.06 + r * reach;
            vec4 clip = uProj * vec4(q, 1.0);
            if (clip.w <= 0.0) break;
            vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
            if (suv.x < 0.0 || suv.y < 0.0 || suv.x > uPart.x || suv.y > uPart.y) break;
            float sd = texture2D(tDepth, suv).x, qd = clip.z / clip.w * 0.5 + 0.5;
            if (qd > sd + 0.0004) { got = texture2D(tColor, suv).rgb; found = fade; break; }
            fade *= 0.93;
            reach = reach * 1.34 + 0.25;
          }
          float fres = pow(1.0 - clamp(dot(n, -view), 0.0, 1.0), 4.0);
          col = mix(col, got, found * uRefl * (0.05 + 0.4 * fres) * (1.0 - smoothstep(0.6, 3.0, far)) * (1.0 - smoothstep(30.0, 120.0, length(p))));
        }
#endif

#ifdef VOL
        // The light in the air between you and the surface, and how the mountain shadows it.
        vec3 dir = normalize((uWorld * vec4(view, 0.0)).xyz), air = vec3(0.0);
        float path = min(max(length(p) - 6.0, 0.0), 260.0), step1 = path / 9.0;
        for (int i = 0; i < 9; i++) {
          vec3 wp = uCam + dir * ((float(i) + 0.5) * step1 + 0.4);
          // Cold air pools low: thickest in the valleys, thinning with height above them.
          float height = exp(-max(wp.y - (uCam.y - 140.0), 0.0) / 210.0);
          float thick = height * (0.6 + 0.8 * nois(wp.xz * 0.014 + vec2(uTime * 0.012, uTime * 0.007)));
          float lit = texture2D(uShade, (wp.xz - vec2(-4096.0, -6400.0)) / 8192.0 + 0.5 / 1024.0).r;
          air += thick * (0.35 + 0.65 * lit) * step1;
        }
        float mu = max(dot(dir, uSunDir), 0.0), glow = 0.45 + 0.55 * pow(mu, 6.0);
        col += (uSunColor * glow + uFill * 0.35) * air * 0.0006 * uVol * (1.0 - 0.7 * uNight);
#endif
        gl_FragColor = vec4(col, 1.0);
      }`, this.u, { defines: { ...(this.useAO && { AO: 1 }), ...(this.useRefl && { REFL: 1 }), ...(this.useVol && { VOL: 1 }) } })

    this.ao = null
    this.blurred = null
    this.out = null
    this.size = null
  }

  setSize(W, H) {
    const now = W + 'x' + H
    if (now === this.size) return
    this.size = now
    for (const t of [this.ao, this.blurred, this.out]) t?.dispose()
    const half = { type: T.HalfFloatType, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter }
    // The contact shadows need their own small pictures; the other effects do not.
    this.ao = this.useAO ? new T.WebGLRenderTarget(Math.max(1, W >> 1), Math.max(1, H >> 1), half) : null
    this.blurred = this.useAO ? new T.WebGLRenderTarget(Math.max(1, W >> 1), Math.max(1, H >> 1), half) : null
    this.out = new T.WebGLRenderTarget(W, H, { type: T.HalfFloatType, depthBuffer: false })
    this.share.uTexel.value.set(1 / W, 1 / H)
  }

  // `main` holds the scene and its depth; returns the picture with the effects in it.
  run(renderer, main, camera) {
    if (!this.on || !this.out) return main.texture
    const vp = main.viewport, W = vp.z, H = vp.w, part = this.share.uPart.value
    if (!W || !H) return main.texture
    this.u.tColor.value = main.texture
    this.share.tDepth.value = main.depthTexture
    this.share.uProj.value.copy(camera.projectionMatrix)
    this.share.uInvProj.value.copy(camera.projectionMatrixInverse)
    this.u.uWorld.value.copy(camera.matrixWorld)
    this.u.uCam.value.copy(camera.position)

    if (this.useAO) {
      this.ao.viewport.set(0, 0, Math.max(1, W >> 1), Math.max(1, H >> 1))
      pass(renderer, this.occ, this.ao, true)
      this.blurred.viewport.copy(this.ao.viewport)
      this.u.tAOin.value = this.ao.texture
      pass(renderer, this.blur, this.blurred)
      this.u.tAO.value = this.blurred.texture
    }

    this.out.viewport.set(0, 0, W, H)
    pass(renderer, this.lit, this.out, true)
    return this.out.texture
  }

  dispose() {
    for (const t of [this.ao, this.blurred, this.out]) t?.dispose()
    this.ao = this.blurred = this.out = null
    this.size = null
  }
}
