// The snow itself: one surface that is centimetres fine at your feet and kilometres wide.
// Rings of ever coarser grid follow the player (a geometry clipmap). The graphics card works out
// the same smooth heights as World.ground(), so what you see is what you ski on.
import * as T from 'three'
import { U, COMMON, SHADOW, CRYSTALS, pass, screenMaterial } from './light.js'
import { GRID, CELL, X0, Z0, SIZE, FAR_GRID, FAR_CELL, FAR0 } from './grid.js'
import { N, STEP, MOGUL_K, MOGUL_H, WIND, sweep } from './world.js'
import { Chunks, WIDE } from './chunks.js'
import { EDGE, LIVE, FAR_OFF, BEYOND } from './backdrop.js'
import { clamp, mix, smooth, min, max, hypot, abs, floor, random } from './math.js'

const DATA = {
  uHeight: { value: null },
  uSlope: { value: null },
  uEdge: { value: null },
  uSurface: { value: null },
  uRelief: { value: null },
  uRock: { value: null },
  uNearDig: { value: null },
  uFarDig: { value: null },
  uDigAt: { value: new T.Vector4(0, 0, 0, 0) },
  uCentre: { value: new T.Vector2() },
  uSpin: { value: 0 },
  uLake: { value: new T.Vector4() },
  uFarSun: { value: null }, // sun and shade on the ranges beyond the map
}
export const SNOW_DATA = DATA
export const FAR_SUN = (p) => `texture2D(uFarSun, (${p} - ${FAR0.toFixed(1)}) / ${(FAR_GRID * FAR_CELL).toFixed(1)} + 0.5 / ${FAR_GRID.toFixed(1)}).r`

export const GROUND = /* glsl */ `
precision highp sampler2D;
uniform sampler2D uHeight, uSlope, uEdge, uSurface;
const vec2 ORIGIN = vec2(${X0.toFixed(1)}, ${Z0.toFixed(1)});
vec2 surfaceUv(vec2 p) { return (p - ORIGIN) / ${SIZE.toFixed(1)} + 0.5 / ${GRID.toFixed(1)}; }
float smoothHeight(vec2 p) {
  vec2 q = clamp((p - ORIGIN) / ${STEP.toFixed(1)}, 1.0, ${(N - 3).toFixed(1)});
  ivec2 i = ivec2(floor(q)); vec2 a = q - vec2(i), a2 = a * a, a3 = a2 * a, r = 1.0 - a;
  vec2 w0 = r * r * r / 6.0, w1 = (3.0 * a3 - 6.0 * a2 + 4.0) / 6.0, w2 = (-3.0 * a3 + 3.0 * a2 + 3.0 * a + 1.0) / 6.0, w3 = a3 / 6.0;
  float y = 0.0;
  for (int j = 0; j < 4; j++) {
    float w = j == 0 ? w0.y : j == 1 ? w1.y : j == 2 ? w2.y : w3.y;
    ivec2 k = i + ivec2(-1, j - 1);
    y += w * (w0.x * texelFetch(uHeight, k, 0).r + w1.x * texelFetch(uHeight, k + ivec2(1, 0), 0).r + w2.x * texelFetch(uHeight, k + ivec2(2, 0), 0).r + w3.x * texelFetch(uHeight, k + ivec2(3, 0), 0).r);
  }
  return y;
}
// x: distance across the piste, y: distance outside its edge, zw: which way "across" points.
vec4 pisteAt(vec2 p) {
  vec2 q = clamp((p - ORIGIN) / ${CELL.toFixed(1)}, 0.0, ${(GRID - 1.001).toFixed(3)});
  ivec2 i = ivec2(floor(q)); vec2 a = q - vec2(i);
  vec2 A = texelFetch(uEdge, i, 0).rg, B = texelFetch(uEdge, i + ivec2(1, 0), 0).rg, C = texelFetch(uEdge, i + ivec2(0, 1), 0).rg, D = texelFetch(uEdge, i + ivec2(1, 1), 0).rg;
  vec2 v = mix(mix(A, B, a.x), mix(C, D, a.x), a.y);
  vec2 g = vec2(mix(B.x - A.x, D.x - C.x, a.y), mix(C.x - A.x, D.x - B.x, a.x)) / ${CELL.toFixed(1)};
  return vec4(v, g);
}
const float MK = ${MOGUL_K.toFixed(6)}, MH = ${MOGUL_H.toFixed(3)};
float mogulAt(vec2 p) { return MH * (0.5 + 0.5 * cos((p.x + p.y) * MK)) * (0.5 + 0.5 * cos((p.x - p.y) * MK)); }
float bankAt(float edge) { float e = (edge - 2.2) / 1.7; return 0.42 * exp(-e * e); }
`

const DIG = /* glsl */ `
uniform sampler2D uNearDig, uFarDig;
uniform vec4 uDigAt;
uniform vec2 uCentre;
// Dug depth, thrown-up bank and scraping, from a map that wraps round as the player moves.
vec3 digAt(vec2 local, vec2 world) {
  vec2 e = abs(world - uDigAt.xy);
  return max(texture2D(uNearDig, local / 32.0).rgb, 0.0) * (1.0 - smoothstep(12.0, 14.5, max(e.x, e.y)));
}
float digHeight(vec3 d) { return d.g * (1.0 - clamp(d.r * 9.0, 0.0, 1.0)) - d.r; }
`

const VERTEX = COMMON + GROUND + DIG + /* glsl */ `
varying vec2 vSoft;
varying vec3 vPos;
varying vec2 vLocal;
varying vec2 vLift;
#ifdef PATCH
attribute vec2 aSlope;
#elif !defined(CHUNK)
attribute vec3 aLevel;
uniform float uHalf;
#endif
void main() {
  #ifdef PATCH
    vec3 p = position;
    vLift = aSlope;
    vLocal = mod(p.xz, 64.0) + (p.xz - floor(p.xz / 64.0) * 64.0 - mod(p.xz, 64.0));
    vPos = p;
  #elif defined(CHUNK)
    vPos = position; vLift = vLocal = vec2(0.0);
  #else
    float cell = aLevel.x;
    vec2 ij = position.xy, w = aLevel.yz + ij * cell, off = abs(w - uCentre);
    float far = max(off.x, off.y), m = clamp((far / (uHalf * cell) - 0.7) / 0.2, 0.0, 1.0);
    vec2 slide = -fract(ij * 0.5) * 2.0 * cell * m;
    w += slide;
    vec2 base = floor(aLevel.yz / 64.0) * 64.0;
    vLocal = (aLevel.yz - base) + ij * cell + slide;
    // It stops at the rim. Done here rather than for every pixel, so that what lies behind a slope is skipped early.
    w = clamp(w, ORIGIN + 4.0, ORIGIN + ${(SIZE - 12).toFixed(1)});
    vec2 q = w;
    float y = smoothHeight(q), fade = 1.0 - smoothstep(70.0, 130.0, far);
    if (fade > 0.0) {
      vec4 s = texture2D(uSurface, surfaceUv(q));
      y += fade * (s.g > 0.0 ? s.g * mogulAt(q) : 0.0) + fade * bankAt(pisteAt(q).y);
      if (cell < 0.6) y += digHeight(digAt(vLocal, w));
    }
    vLift = vec2(0.0);
    vPos = vec3(w.x, y, w.y);
  #endif
  // Where the powder is light and where dense: it changes so slowly that the corners will do.
  vSoft = vec2(0.43 + 0.68 * sin(vPos.x / 43.0 + 1.7 * sin(vPos.z / 67.0)) * sin(vPos.z / 49.0 + 1.9 * sin(vPos.x / 73.0)) + 0.16 * sin(vPos.x / 15.0 + 1.3 * sin(vPos.z / 21.0)) * sin(vPos.z / 17.0 + 1.5 * sin(vPos.x / 23.0)),
    // ... and where the wind and the trees have left it uneven. Open slopes lie smooth, but for a patch here and there.
    0.5 + 0.5 * sin(vPos.x / 61.0 + 2.1 * sin(vPos.z / 88.0)) * sin(vPos.z / 53.0 + 1.6 * sin(vPos.x / 97.0)));
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`

const FRAGMENT = COMMON + SHADOW + CRYSTALS + GROUND + DIG + /* glsl */ `
varying vec2 vSoft;
varying vec3 vPos;
varying vec2 vLocal;
varying vec2 vLift;
uniform sampler2D uRelief, uRock;
uniform float uSpin;
#ifdef CHUNK
uniform float uInner;
#endif
#ifdef LITE
#define GRAINS 90.0
#define SUNSTEPS 4
#define TRACKS 135.0
#define BLOWN 700.0
#else
#define GRAINS 250.0
#define SUNSTEPS 5
#define TRACKS 250.0
#define BLOWN 1500.0
#endif
uniform vec4 uLake;
const vec2 W = vec2(${WIND[0]}, ${WIND[1]});
// Slopes (xy) and height (z) of real snow, scanned, ${'`h`'} metres deep on a tile ${'`size`'} metres wide.
vec3 relief(vec2 p, float size, float h) {
  vec3 t = texture2D(uRelief, p / size).rgb;
  return vec3((t.xy - 0.502) * 128.0 * h / size, (t.z - 0.43) * h);
}
vec4 rockAt(vec3 p, vec3 n) {
  vec3 k = pow(abs(n), vec3(4.0)); k /= k.x + k.y + k.z;
  vec4 c = vec4(0.0);
  // The scan holds its colour on the left and its height on the right.
  for (int i = 0; i < 3; i++) {
    float w = i == 0 ? k.x : i == 1 ? k.y : k.z;
    if (w < 0.02) continue;
    vec2 q = (i == 0 ? p.zy : i == 1 ? p.xz : p.xy) / 11.0;
    vec2 dx = dFdx(q) * vec2(0.5, 1.0), dy = dFdy(q) * vec2(0.5, 1.0);
    vec2 f = clamp(fract(q), 0.004, 0.996) * vec2(0.5, 1.0);
    c += w * vec4(textureGrad(uRock, f, dx, dy).rgb, textureGrad(uRock, f + vec2(0.5, 0.0), dx, dy).r);
  }
  return c;
}
void main() {
  #if defined(CHUNK) && !defined(PANO)
    // Closer than this the fine ground is drawn, and beyond EDGE the panorama.
    vec2 from = vPos.xz - uCentre;
    if (max(abs(from.x), abs(from.y)) < uInner || dot(from, from) > ${(EDGE * EDGE).toFixed(1)}) discard;
  #endif
  vec2 p = vPos.xz;
  vec3 toEye = cameraPosition - vPos;
  float dist = length(toEye), px = dist * uPixel;
  vec3 view = toEye / dist;
  float grazing = px / max(0.12, view.y);
  vec4 surf = texture2D(uSurface, surfaceUv(p)), shade = texture2D(uShade, worldUv(p));
  vec4 piste = pisteAt(p);
  vec2 g = texture2D(uSlope, (p - ORIGIN) / ${SIZE.toFixed(1)} + 0.5 / ${N.toFixed(1)}).rg + vLift;
  vec3 N0 = normalize(vec3(-g.x, 1.0, -g.y));
  float steep = length(g);
  #ifdef LITE
    float broad = 0.2 + vnoise(p / 23.0) * 0.6;
  #else
    float broad = vnoise(p / 37.0) * 0.6 + vnoise(p / 11.0) * 0.4;
  #endif

  float dug = 0.0, bank = 0.0, scraped = 0.0;
  vec2 digSlope = vec2(0.0);
  #ifndef FAR
  if (dist < 70.0) {
    float e = 0.035;
    vec3 d = digAt(vLocal, p);
    dug = d.r; bank = d.g; scraped = d.b;
    #ifdef LITE
      // Untouched snow, which is nearly all of it, needs no second look.
      if (d.r + d.g > 0.0004) digSlope = (vec2(digHeight(digAt(vLocal + vec2(e, 0.0), p)), digHeight(digAt(vLocal + vec2(0.0, e), p))) - digHeight(d)) / e;
    #else
      digSlope = vec2(digHeight(digAt(vLocal + vec2(e, 0.0), p)) - digHeight(digAt(vLocal - vec2(e, 0.0), p)), digHeight(digAt(vLocal + vec2(0.0, e), p)) - digHeight(digAt(vLocal - vec2(0.0, e), p))) / (2.0 * e);
    #endif
    digSlope = clamp(digSlope, -4.0, 4.0) * (1.0 - smoothstep(0.03, 0.09, px));
  }
  vec2 fe = abs(p - uDigAt.zw), ne = abs(p - uDigAt.xy);
  float away = smoothstep(10.0, 14.0, max(ne.x, ne.y)) * (1.0 - smoothstep(TRACKS * 0.88, TRACKS, max(fe.x, fe.y)));
  if (away > 0.0) {
    float e = 0.3;
    float c = max(texture2D(uFarDig, p / 512.0).r, 0.0);
    #ifdef LITE
      vec2 s = c < 0.004 ? vec2(0.0) : 2.0 * (vec2(texture2D(uFarDig, (p + vec2(e, 0.0)) / 512.0).r, texture2D(uFarDig, (p + vec2(0.0, e)) / 512.0).r) - c);
    #else
      vec2 s = vec2(texture2D(uFarDig, (p + vec2(e, 0.0)) / 512.0).r - texture2D(uFarDig, (p - vec2(e, 0.0)) / 512.0).r, texture2D(uFarDig, (p + vec2(0.0, e)) / 512.0).r - texture2D(uFarDig, (p - vec2(0.0, e)) / 512.0).r);
    #endif
    dug += c * away * 0.7;
    digSlope -= s * away * 1.3 * (1.0 - smoothstep(0.25, 0.7, px));
  }

  #endif

  float fresh = smoothstep(0.02, 0.22, uFresh), cover = fresh * (1.0 - clamp(dug * 6.0, 0.0, 1.0));
  float edge = piste.y;
  #ifndef FAR
    if (abs(edge) < 1.0)
  #endif
    edge += (vnoise(p * 1.3) - 0.5) * 0.7;
  float on = (1.0 - smoothstep(-0.35, 0.35, edge));
  float mogul = surf.g, off = 1.0 - on;
  float ice = smoothstep(0.3, 0.62, surf.r + (broad - 0.5) * 0.35) * (1.0 - fresh * 0.92);
  float crust = off * smoothstep(0.28, 0.72, surf.b + (broad - 0.5) * 0.3) * (1.0 - 0.7 * fresh);
  float slush = smoothstep(0.45, 0.85, shade.a + (broad - 0.5) * 0.3) * (1.0 - fresh);
  float trod = off * surf.a * (1.0 - 0.8 * fresh);
  crust *= 1.0 - trod;
  float powder = off * (1.0 - crust) * (1.0 - 0.8 * trod);
  off *= 1.0 - 0.72 * trod;
  // Patches of light and of dense powder: see World.softness. Light snow lies in smooth pillows and
  // sparkles, dense snow is duller and shows its lumps.
  float light = vSoft.x;
  light = clamp(light + 0.22 * shade.b - 0.5 * surf.b - 0.6 * shade.a + 1.5 * uFresh, 0.0, 1.0);
  float plush = powder * light, dense = powder * (1.0 - light);
  float uneven = max(smoothstep(0.12, 0.6, shade.b), smoothstep(0.72, 0.92, vSoft.y) * 0.7), rough = mix(1.0, mix(0.16, 1.0, uneven), powder);

  vec2 s = g;
  float lumps = 0.0, groove = 0.0, pass = 0.0;
  // Groomed snow: fine ridges left by the piste basher, in passes 5.2 m wide.
  float good = (1.0 - smoothstep(0.12, 0.3, abs(length(piste.zw) - 1.0)));
  float groomed = on * good * (1.0 - smoothstep(0.02, 0.4, mogul)) * (1.0 - 0.85 * ice) * (1.0 - fresh * 0.94) * (1.0 - clamp(dug * 22.0 + scraped * 1.3, 0.0, 1.0)) * (1.0 - 0.6 * slush);
  if (groomed > 0.0) {
    float K = 6.28318 / 0.125, u = piste.x + 0.03 * sin(p.x * 0.21) + 0.02 * vnoise(p * 0.8);
    float w = max(fwidth(u), 1e-5);
    float sharp = 1.0 - smoothstep(0.05, 0.13, w);
    float wave = u * K;
    groove = -cos(wave) * sharp;
    s += piste.zw * sin(wave) * 0.62 * groomed * sharp;
    float lane = u / 5.2, seam = abs(fract(lane) - 0.5);
    pass = (mod(floor(lane), 2.0) * 2.0 - 1.0) * (1.0 - smoothstep(0.7, 2.6, w)) * groomed;
    float line = smoothstep(0.47, 0.492, seam) * (1.0 - smoothstep(0.05, 0.6, w));
    s += piste.zw * sign(fract(lane) - 0.5) * line * 0.4 * groomed;
  }
  // Moguls are worn hard and shiny on top, soft in the troughs.
  if (mogul > 0.01) {
    float fade = 1.0 - smoothstep(0.6, 2.4, grazing);
    vec2 q = vec2(p.x + p.y, p.x - p.y) * MK;
    float a = 0.5 + 0.5 * cos(q.x), b = 0.5 + 0.5 * cos(q.y), da = -0.5 * sin(q.x) * MK, db = -0.5 * sin(q.y) * MK;
    s += mogul * MH * vec2(da * b + a * db, da * b - a * db) * fade;
    lumps += mogul * (a * b - 0.35) * 0.5 * fade;
  }
  // The bank of pushed snow along the edge.
  { float e = (piste.y - 2.2) / 1.7; s += piste.zw * sign(piste.x) * bankAt(piste.y) * -2.0 * e / 1.7 * step(-3.0, e) * step(e, 3.0) * good; }

  // Lumps, hollows and wind ripples, from big to small as you come closer.
  float near1 = 1.0 - smoothstep(0.02, 0.09, grazing), near2 = 1.0 - smoothstep(0.1, 0.5, grazing), near3 = 1.0 - smoothstep(0.8, 5.0, grazing);
  float soft = mix(0.35, 1.0, max(powder, fresh * 0.6)) * (1.0 - 0.75 * ice);
  if (near3 > 0.0) { vec3 r = relief(p + 3.7, 41.0, (1.15 - 0.35 * plush) * off * soft * mix(0.35, 1.0, rough)); s += r.xy * near3; lumps += r.z * 0.5 * near3; }
  #ifndef FAR
  if (near2 > 0.0) { vec3 r = relief(p.yx * vec2(1.0, -1.0), 7.3, mix(0.012, (0.15 - 0.1 * plush) * rough, off) * soft + 0.05 * slush); s += vec2(-r.y, r.x) * near2; lumps += r.z * 1.4 * near2; }
  if (near1 > 0.0) { vec3 r = relief(p, 1.7, (0.011 + 0.022 * dense * rough + 0.03 * slush + 0.02 * bank * 6.0) * (1.0 - 0.7 * ice)); s += r.xy * near1; lumps += r.z * 5.0 * near1; }
  if (crust > 0.0) {
    // Sastrugi: the wind carves hard ripples, steep on the side it comes from.
    float u = dot(p, W), v = p.x * W.y - p.y * W.x, warp = vnoise(vec2(u * 0.35, v * 0.9)) * 2.6 + vnoise(p * 0.11) * 5.0;
    for (int i = 0; i < 2; i++) {
      float size = i == 0 ? 2.4 : 0.55, f = fract(u / size + warp * (i == 0 ? 1.0 : 1.7)), k = f < 0.25 ? -0.55 : 0.2;
      float fade = 1.0 - smoothstep(size * 0.06, size * 0.3, grazing);
      s += W * k * crust * fade * smoothstep(0.25, 0.6, vnoise(vec2(u * 0.5 / size, v * 1.4 / size) + 7.0));
    }
  }
  #endif
  s += digSlope;

  float grain; vec3 tilt = vec3(0.0); float flash = 0.0;
  vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
  // Crystal grains.
  float grit = (1.0 - smoothstep(6.0, 34.0, dist)) * (1.0 - 0.8 * ice);
  vec2 local = mod(vLocal, 64.0);
  grain = 0.0;
  #ifndef FAR
    if (dist < GRAINS) flash = crystals(local, px, n, view, tilt, grain);
  #endif
  n = normalize(n + tilt * grit * mix(0.3, 0.52, max(powder, slush)));

  // Colours.
  vec3 albedo = vec3(0.9, 0.925, 0.95);
  albedo *= 1.0 + grain * 0.24 * grit;
  albedo *= 1.0 + pass * 0.035;
  albedo = mix(albedo, vec3(0.93, 0.945, 0.96), cover * 0.6);
  albedo = mix(albedo, vec3(0.83, 0.88, 0.92), crust * 0.5);
  albedo = mix(albedo, vec3(0.83, 0.875, 0.925), dense * 0.7);
  albedo = mix(albedo, vec3(0.74, 0.79, 0.82), slush * 0.55);
  albedo *= 1.0 - 0.07 * scraped - 0.045 * trod;
  float ao = 1.0 - shade.g * 0.5;
  ao *= clamp(1.0 + lumps * 1.3 + groove * 0.2 * groomed, 0.45, 1.12);
  ao *= 1.0 - 0.5 * clamp(dug * mix(3.4, 1.3, plush), 0.0, 1.0);

  float sun = sunlight(vPos, N0);
  #ifndef FAR
    // Down in a track and behind its lumps the sun doesn't reach: follow the ray of light a little way.
    if (dist < 26.0 && sun > 0.01 && dug + bank > 0.004) {
      float here = bank * (1.0 - clamp(dug * 9.0, 0.0, 1.0)) - dug, flat2 = length(uSunDir.xz), climb = max((uSunDir.y + dot(g, uSunDir.xz) * -1.0) / flat2, 0.05), lit = 1.0, far2 = 0.05;
      vec2 to = uSunDir.xz / flat2;
      for (int i = 0; i < SUNSTEPS; i++) {
        lit = min(lit, 1.0 - (digHeight(digAt(vLocal + to * far2, p + to * far2)) - here - far2 * climb) / (0.012 + far2 * 0.12));
        far2 *= 1.9;
      }
      sun *= clamp(lit, 0.0, 1.0);
    }
  #endif
  float thin = clamp(0.25 + plush * 0.45 + bank * 7.0 + crust * 0.3 + lumps * 1.2 + mogul * 0.25, 0.0, 1.0) * (1.0 - ice);
  float inside = clamp((dug - 0.09 * powder) * mix(4.5, 1.8, powder), 0.0, 1.0) * (1.0 - 0.6 * smoothstep(0.0, 0.7, abs(s.x) + abs(s.y)));
  vec3 lamps = lampLight(vPos, n);
  vec3 col = snowLight(albedo, n, view, sun, ao, thin, inside) + albedo * lamps;

  // Ice: clear, hard and blue, with the sky in it.
  if (ice > 0.0) {
    float veins = vnoise(p * 0.9 + vnoise(p * 0.35) * 3.0), crack = (1.0 - smoothstep(0.0, 0.035, abs(veins - 0.5))) * near2;
    vec3 ni = normalize(mix(N0, n, 0.35)), r = reflect(-view, ni);
    float fres = 0.05 + 0.95 * pow(1.0 - sat(dot(ni, view)), 5.0);
    vec3 deep = mix(vec3(0.2, 0.44, 0.6), vec3(0.42, 0.64, 0.75), veins) + crack * 0.2;
    vec3 body = snowLight(deep, ni, view, sun, ao, 0.0, 0.25) + deep * lamps;
    float spec = pow(sat(dot(r, uSunDir)), 340.0) * 26.0 + pow(sat(dot(r, uSunDir)), 30.0) * 0.55;
    col = mix(col, body + skyColor(normalize(vec3(r.x, abs(r.y) + 0.02, r.z))) * fres + uSunColor * spec * sun * 0.4, ice * 0.82);
  }
  // Smooth hard snow has a soft sheen towards the sun. New snow has none.
  float sheen = pow(sat(dot(normalize(uSunDir + view), n)), 26.0) * (0.06 + 0.3 * groomed + 0.2 * mogul + 0.25 * crust + 0.3 * slush);
  col += uSunColor * sheen * sun * 0.42 * (1.0 - cover * 0.7);

  // Rock shows where snow can't lie.
  float bare = steep + (broad - 0.5) * 0.5 + surf.b * 0.16 - fresh * 0.3;
  float rocky = smoothstep(0.98, 1.2, bare) * smoothstep(-2.0, 6.0, piste.y);
  if (rocky > 0.0) {
    #ifdef FAR
      vec4 r = rockAt(vPos * 0.17 + 5.0, N0), r2 = r;
    #elif defined(LITE)
      // Small stones close by, big ones further off.
      float big = smoothstep(50.0, 130.0, dist);
      vec4 r = vec4(0.0), r2 = r;
      if (big < 1.0) r = rockAt(vPos, N0);
      if (big > 0.0) r2 = rockAt(vPos * 0.17 + 5.0, N0);
      r = r2 = mix(r, r2, big);
    #else
      vec4 r = rockAt(vPos, N0);
      vec4 r2 = rockAt(vPos * 0.17 + 5.0, N0);
    #endif
    float h = mix(r.a, r2.a, 0.45);
    float strata = vnoise(vec2(vPos.y * 0.16 + vnoise(p * 0.02) * 6.0, dot(p, vec2(0.004)))) ;
    // Snow holds on to the ledges.
    float ledge = smoothstep(0.2, 0.75, bare * 0.62 + (h - 0.5) * 1.5 - (vnoise(vec2(vPos.y * 0.5, dot(p, vec2(0.09, 0.07)))) - 0.5) * 0.7);
    rocky *= ledge;
    vec3 stone = mix(r.rgb, r2.rgb, 0.5);
    stone = mix(vec3(dot(stone, vec3(0.33))), stone, 0.4) * mix(vec3(0.3, 0.32, 0.38), vec3(0.5, 0.48, 0.5), strata);
    vec3 nr = normalize(N0 + (h - 0.5) * vec3(N0.x, -0.8, N0.z) * 1.1);
    col = mix(col, solidLight(stone, nr, sun, ao * (0.5 + 0.6 * h)) + stone * lamps, rocky);
  }
  // Glints: facets that happen to face you, sparse and very bright.
  #ifndef FAR
  float glint = flash * (1.0 - rocky) * (1.0 - 0.6 * ice) * (1.0 - smoothstep(30.0, GRAINS, dist)) * (0.4 + 0.8 * max(plush, max(cover, groomed * 0.6)));
  col += (uSunColor * 1.2 + 0.3) * glint * sun * 11.0;
  // Under a clouded sky they still twinkle, faintly.
  col += uFill * glint * 0.5 * uCloud;
  col += lamps * glint * 14.0;
  #endif

  // Distant forest, beyond where trees are drawn one by one.
  float woods = shade.b * smoothstep(${'WOOD_NEAR'}, ${'WOOD_FAR'}, dist);
  if (woods > 0.02) {
    float t = mix(vnoise(p / 7.0) * 0.55 + vnoise(p / 3.1) * 0.45, 0.5, smoothstep(1.0, 4.0, px)), crown = smoothstep(1.0 - woods * 1.15, 1.1 - woods * 1.05, t);
    col = mix(col, forestLight(vPos.y, N0, sun, ao) * mix(0.45, 0.95, t), crown * min(1.0, woods * 1.7));
  }

  // Spindrift: the wind drags loose snow along the ground like smoke.
  float blow = uSpin * (0.45 + 0.55 * smoothstep(0.1, 0.6, surf.b + N0.y * 0.1)) * (1.0 - 0.75 * shade.b) * smoothstep(0.5, 6.0, dist) * (1.0 - smoothstep(200.0, BLOWN, dist));
  if (blow > 0.004) {
    vec2 dir = WIND_DIR;
    float u = dot(p, dir) - uBlown * 1.25, v = p.x * dir.y - p.y * dir.x;
    #ifndef LITE
      v += (vnoise(vec2(u * 0.05, v * 0.12)) - 0.5) * 7.0;
    #endif
    float a = vnoise(vec2(u * 0.09, v * 0.6)), b = vnoise(vec2(u * 0.24 + uTime * 0.4, v * 1.9)), c = vnoise(vec2(u * 0.024, v * 0.07));
    float gust = 0.55 + 0.45 * smoothstep(0.35, 0.6, c), smoke = smoothstep(0.5, 0.74, a * 0.62 + b * 0.38) * gust, gap = (1.0 - smoothstep(0.4, 0.62, a * 0.62 + b * 0.38)) * gust;
    // The streaks shade the snow between them, and glow when the sun is behind.
    float back = pow(sat(dot(-view, uSunDir)), 3.0);
    col *= 1.0 - vec3(0.72, 0.52, 0.28) * gap * sat(blow);
    col = mix(col, uSunColor * (0.34 + 1.0 * back) * sun + uFill * 1.25, sat(smoke * blow * 0.9));
  }
  gl_FragColor = vec4(haze(col, vPos), AWAY(vPos));
}`

// `quarter`: only the part towards east, south, west or north (0..3).
function gridGeometry(n, hole, quarter) {
  const h = n / 2, pos = new Float32Array((n + 1) * (n + 1) * 3), index = []
  for (let j = 0, k = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      pos[k++] = i - h
      pos[k++] = j - h
      pos[k++] = 0
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      if (hole && abs(i + 0.5 - h) < hole && abs(j + 0.5 - h) < hole) continue
      const u = i + 0.5 - h, v = j + 0.5 - h
      if (quarter !== undefined && (abs(u) > abs(v) ? (u > 0 ? 0 : 2) : v > 0 ? 1 : 3) !== quarter) continue
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1
      if ((i + j) % 2) index.push(a, c, b, b, c, d)
      else index.push(a, c, d, a, d, b)
    }
  const g = new T.InstancedBufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(pos, 3))
  g.setIndex(new T.BufferAttribute(new Uint32Array(index), 1))
  return g
}

function texture(data, n, format, type, filter = T.LinearFilter) {
  const t = new T.DataTexture(data, n, n, format, type)
  t.magFilter = t.minFilter = filter
  t.needsUpdate = true
  return t
}

// Its data can go once it is on the graphics card.
const once = (t) => {
  t.onUpdate = () => {
    t.onUpdate = null
    t.source.data = null
  }
  return t
}

const picture = (url) => new Promise((done, fail) => {
  const i = new Image()
  i.onload = () => done(i)
  i.onerror = () => fail(new Error('Could not load ' + url))
  i.src = url
})
// The game can do without these: plain grey takes the place of a picture that won't load.
const orPlain = (url) => picture(url).catch(() => picture(url + '?again')).catch((e) => {
  console.warn(e.message)
  const c = document.createElement('canvas'), g = c.getContext('2d')
  c.width = c.height = 64
  if (g) {
    g.fillStyle = '#808080'
    g.fillRect(0, 0, 64, 64)
  }
  return c
})

export async function loadPictures() {
  const [snow, rock] = await Promise.all([orPlain('./textures/snow-height.webp'), orPlain('./textures/rock.webp')])
  // Heights to slopes, so that patches of different sizes simply add up. (From RC Flight Sim.)
  const n = 512, c = document.createElement('canvas')
  c.width = c.height = n
  const g = c.getContext('2d', { willReadFrequently: true })
  if (!g) throw new Error('No 2D drawing')
  g.drawImage(snow, 0, 0, n, n)
  const p = g.getImageData(0, 0, n, n).data, out = new Uint8Array(n * n * 4), at = (x, y) => p[(((y + n) % n) * n + ((x + n) % n)) * 4]
  for (let y = 0, k = 0; y < n; y++)
    for (let x = 0; x < n; x++, k += 4) {
      out[k] = clamp(128 + (at(x + 1, y) - at(x - 1, y)) * 2, 0, 255)
      out[k + 1] = clamp(128 + (at(x, y + 1) - at(x, y - 1)) * 2, 0, 255)
      out[k + 2] = at(x, y)
      out[k + 3] = 255
    }
  // Broad lumps only (the same as its 16 times smaller copy), for planting the forests far away.
  const few = n / 16
  DATA.broad = new Float32Array(few * few)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) DATA.broad[floor(y / 16) * few + floor(x / 16)] += out[(y * n + x) * 4 + 2] / 255 / 256
  const relief = texture(out, n, T.RGBAFormat, T.UnsignedByteType)
  const stone = new T.Texture(rock)
  for (const t of [relief, stone]) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.minFilter = T.LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.anisotropy = 4
    t.needsUpdate = true
  }
  stone.colorSpace = T.NoColorSpace
  DATA.uRelief.value = relief
  DATA.uRock.value = stone
}

export class Terrain {
  constructor(world, stage, fixtures) {
    this.world = world
    this.ridges = fixtures.ridges
    const q = stage.quality, n = q.grid, levels = q.levels
    this.cell = q.cell
    this.n = n
    const count = GRID * GRID
    DATA.uHeight.value = texture(world.H, N, T.RedFormat, T.FloatType, T.NearestFilter)
    const edges = new Float32Array(count * 2), surf = new Uint8Array(count * 4), byte = (v) => clamp(v) * 255
    for (let k = 0; k < count; k++) {
      edges[k * 2] = world.across[k]
      edges[k * 2 + 1] = world.edge[k]
      surf[k * 4] = byte(world.ice[k])
      surf[k * 4 + 1] = byte(world.mogul[k])
      surf[k * 4 + 2] = byte(world.scour[k])
      surf[k * 4 + 3] = byte(max(smooth(3.5, -1, world.trailEdge[k]), 0.62 * smooth(330, 230, hypot((X0 + (k % GRID) * CELL) / 1.5, Z0 + floor(k / GRID) * CELL - 70)))) // trodden: trails, streets, the village
    }
    DATA.uEdge.value = once(texture(edges, GRID, T.RGFormat, T.FloatType, T.NearestFilter))
    DATA.uSurface.value = once(texture(surf, GRID, T.RGBAFormat, T.UnsignedByteType))
    DATA.uLake.value.set(world.lake.x, world.lake.z, world.lake.rx, world.lake.rz)
    this.#slopes(stage.renderer, q.lite ? 2 : 1)

    // Mountain shadow, occlusion, forest and slush.
    this.shade = new Uint8Array(count * 4)
    for (let k = 0; k < count; k++) {
      this.shade[k * 4] = 255
      this.shade[k * 4 + 1] = byte(world.occlusion[k])
      this.shade[k * 4 + 2] = byte(world.forest[k])
      this.shade[k * 4 + 3] = byte(world.slush[k])
    }
    // By night: how much light the lamps throw on each spot.
    const glow = new Uint8Array(count * 4)
    for (let k = 0; k < count; k++) for (let c = 0; c < 3; c++) glow[k * 4 + c] = byte(world.glow[k * 3 + c] / 2)
    U.uLampMap.value = once(texture(glow, GRID, T.RGBAFormat, T.UnsignedByteType))
    U.uShade.value = texture(this.shade, GRID, T.RGBAFormat, T.UnsignedByteType)
    // Half-resolution heights are plenty for the shadows of whole mountains.
    this.low = new Float32Array(count)
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) this.low[j * GRID + i] = world.H[j * 2 * N + i * 2]

    const uniforms = { ...U, ...DATA, uHalf: { value: n / 2 } }
    const fragmentShader = FRAGMENT.replace('WOOD_NEAR', q.woods[0].toFixed(1)).replace('WOOD_FAR', q.woods[1].toFixed(1))
    this.material = new T.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader })
    // Further off a simpler shader will do: without grains, tracks, ridges and the shadows of small things.
    this.plain = new T.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, defines: { FAR: 1 } })
    this.level = Array.from({ length: levels }, (_, i) => ({ cell: q.cell * 2 ** i }))
    // The ring you stand in, and the others in quarters: those behind you aren't drawn.
    const plain = this.level.findIndex(({ cell }) => (n / 4 - 2) * cell > (q.lite ? 135 : 255)), round = (from, to) => [0, 1, 2, 3].map((q) => [from, to, n / 4 - 2, q])
    
    const part = (material, layer) => ([a, b, hole, quarter]) => {
      const g = gridGeometry(n, hole, quarter), at = new T.InstancedBufferAttribute(new Float32Array((b - a) * 3), 3)
      at.setUsage(T.DynamicDrawUsage)
      g.setAttribute('aLevel', at)
      g.instanceCount = b - a
      const m = new T.Mesh(g, material || (a >= plain ? this.plain : this.material))
      m.layers.set(layer)
      m.frustumCulled = false
      m.renderOrder = 20 + a
      stage.scene.add(m)
      return { at, from: a, to: b, quarter, g, m }
    }
    this.parts = [[0, 1, 0], ...round(1, plain), ...(q.lite ? [] : round(plain, levels))].map(part(null, LIVE))
    if (q.lite) {
      // Further off it comes in chunks, simplified beforehand: once as you see it, out to where the
      // panorama takes over, and once for the panorama.
      const inner = this.level[plain - 1].cell * (n / 2 - 5)
      this.chunks = new Chunks(world)
      this.wide = this.#chunk(stage, { ...uniforms, uInner: { value: inner } }, fragmentShader, {}, LIVE, 40000, { from: inner, to: EDGE, far: [320, 600, 1e9] })
      this.farCentre = { value: new T.Vector2() }
      this.pano = this.#chunk(stage, { ...uniforms, uCentre: this.farCentre }, fragmentShader, { PANO: 1 }, FAR_OFF, 60000, { from: 0, to: 1e6, far: [0, 900, 2000] })
    }
    this.#shapes(stage, uniforms, fragmentShader, fixtures)
    this.#distance(stage)
  }

  // Slopes of the smooth surface, with smaller copies for the distance. `per`: how many heights to a
  // pixel, each way.
  #slopes(renderer, per) {
    const target = new T.WebGLRenderTarget(N / per, N / per, { format: T.RGFormat, type: T.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter })
    target.texture.anisotropy = 4
    const m = screenMaterial('precision highp sampler2D; uniform sampler2D uHeight; ' + /* glsl */ `
      float h(ivec2 p) { return texelFetch(uHeight, clamp(p, ivec2(0), ivec2(${N - 1})), 0).r; }
      vec2 slope(ivec2 p) { vec3 w = vec3(1.0, 4.0, 1.0) / 6.0; vec2 g = vec2(0.0);
        for (int i = -1; i <= 1; i++) { g.x += w[i + 1] * (h(p + ivec2(1, i)) - h(p + ivec2(-1, i))); g.y += w[i + 1] * (h(p + ivec2(i, 1)) - h(p + ivec2(i, -1))); }
        return g / ${(2 * STEP).toFixed(1)}; }
      void main() { vec2 g = vec2(0.0); for (int j = 0; j < ${per}; j++) for (int i = 0; i < ${per}; i++) g += slope(ivec2(gl_FragCoord.xy) * ${per} + ivec2(i, j));
        gl_FragColor = vec4(g / ${(per * per).toFixed(1)}, 0.0, 1.0); }`, { uHeight: DATA.uHeight })
    pass(renderer, m, target)
    m.dispose()
    renderer.setRenderTarget(null)
    DATA.uSlope.value = target.texture
  }

  // Jumps, pipe, bowls and the bridge are patches of the same snow, laid on top.
  #shapes(stage, uniforms, fragmentShader, fixtures) {
    const w = this.world, pos = [], slope = [], index = []
    const patch = (f, height, lift) => {
      const [u0, u1, nu, v0, v1, nv] = f.grid, base = pos.length / 3
      const place = (u, v) => [f.x + f.dx * u + f.dz * v, f.z + f.dz * u - f.dx * v]
      for (let i = 0; i <= nu; i++)
        for (let j = 0; j <= nv; j++) {
          const u = mix(u0, u1, i / nu), v = mix(v0, v1, j / nv), [x, z] = place(u, v)
          pos.push(x, height(u, v, x, z), z)
          const e = 0.12, ds = (lift(min(u1, u + e), v) - lift(max(u0, u - e), v)) / (min(u1, u + e) - max(u0, u - e)), dv = (lift(u, v + e) - lift(u, v - e)) / (2 * e)
          slope.push(f.dx * ds + f.dz * dv, f.dz * ds - f.dx * dv)
          if (i && j) {
            const d = base + i * (nv + 1) + j
            index.push(d, d - 1, d - nv - 2, d, d - nv - 2, d - nv - 1)
          }
        }
      return place
    }
    for (const f of w.shapes) {
      const place = patch(f, (u, v, x, z) => {
        const up = f.up(u, v)
        return w.ground(x, z) + up + (up > 0.02 ? 0.015 : -0.05)
      }, f.up)
      if (!f.face) continue
      // The upright face under the lip.
      const [, u1, , v0, v1, nv] = f.grid, lip = pos.length / 3
      for (let j = 0; j <= nv; j++) {
        const v = mix(v0, v1, j / nv), up = f.up(u1, v), [x, z] = place(u1, v)
        for (const y of [up, -0.3]) {
          const out = y > 0 ? 0 : 0.25
          pos.push(x + f.dx * out, w.ground(x, z) + y, z + f.dz * out)
          slope.push(-f.dx * 2.4, -f.dz * 2.4)
        }
        if (j) {
          const d = lip + j * 2
          index.push(d, d - 2, d - 1, d, d - 1, d + 1)
        }
      }
    }
    for (const b of w.bridges) {
      // Slopes come out right only if the ground's own slope is taken away again.
      const n = pos.length / 3
      patch({ ...b, grid: [-b.reach, b.reach, 60, -b.half, b.half, 10] }, (u) => b.deck(u) + 0.01, () => 0)
      const fall = (b.y1 - b.y0) / (2 * b.reach)
      for (let k = n; k < pos.length / 3; k++) {
        const x = pos[k * 3], z = pos[k * 3 + 2], e = 1
        slope[k * 2] = b.dx * fall - (w.ground(x + e, z) - w.ground(x - e, z)) / (2 * e)
        slope[k * 2 + 1] = b.dz * fall - (w.ground(x, z + e) - w.ground(x, z - e)) / (2 * e)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    g.setAttribute('aSlope', new T.Float32BufferAttribute(slope, 2))
    const material = new T.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, defines: { PATCH: 1 }, side: T.DoubleSide }), squares = new Map()
    for (let k = 0; k < index.length; k += 3) {
      const at = index[k] * 3, key = floor(pos[at] / 160) + ',' + floor(pos[at + 2] / 160)
      if (!squares.has(key)) squares.set(key, [])
      squares.get(key).push(index[k], index[k + 1], index[k + 2])
    }
    for (const list of squares.values()) {
      const part = new T.BufferGeometry(), box = new T.Box3(), p = new T.Vector3()
      for (const name of ['position', 'aSlope']) part.setAttribute(name, g.attributes[name])
      part.setIndex(list)
      for (const k of list) box.expandByPoint(p.fromArray(pos, k * 3))
      part.boundingSphere = box.getBoundingSphere(new T.Sphere())
      const mesh = new T.Mesh(part, material)
      mesh.matrixAutoUpdate = false
      mesh.renderOrder = 19
      stage.scene.add(fixtures.add(mesh, 1800))
    }
  }

  // The ranges beyond the edge of the map.
  #distance(stage) {
    const n = FAR_GRID, h = this.world.far, x1 = X0 + SIZE, z1 = Z0 + SIZE
    const inside = (x, z) => min(x - X0, x1 - x, z - Z0, z1 - z)
    this.farSun = new Uint8Array(n * n).fill(255)
    DATA.uFarSun.value = texture(this.farSun, n, T.RedFormat, T.UnsignedByteType)
    const at = (i, j) => h[clamp(j, 0, n - 1) * n + clamp(i, 0, n - 1)]
    const material = new T.ShaderMaterial({
      uniforms: { ...U, ...DATA },
      vertexShader: COMMON + 'uniform sampler2D uFarSun; attribute vec2 aSlope; varying vec3 vPos; varying vec2 vSlope; varying float vSun; void main() { vPos = position; vSlope = aSlope; vSun = ' + FAR_SUN('position.xz') + '; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: COMMON + SHADOW + /* glsl */ `
        varying vec3 vPos; varying vec2 vSlope; varying float vSun; uniform sampler2D uRelief;
        void main() {
          vec2 p = vPos.xz, rim = abs(p - vec2(${(X0 + SIZE / 2 - 4).toFixed(1)}, ${(Z0 + SIZE / 2 - 4).toFixed(1)}));
          if (max(rim.x, rim.y) < ${(SIZE / 2 - 60).toFixed(1)}) discard;
          vec3 a = texture2D(uRelief, p / 2900.0).rgb, b = texture2D(uRelief, p.yx / 700.0).rgb, c = texture2D(uRelief, p / 190.0).rgb;
          float high = smoothstep(200.0, 900.0, vPos.y), al = textureLod(uRelief, p / 2900.0, 4.0).b, bl = textureLod(uRelief, p.yx / 700.0, 4.0).b, cl = textureLod(uRelief, p / 190.0, 4.0).b;
          vec2 s = vSlope * 1.15 + ((a.xy - 0.5) * 1.5 + (b.xy - 0.5).yx * 1.6 + (c.xy - 0.5)) * (0.3 + 0.7 * high);
          vec3 n = normalize(vec3(-s.x, 1.0, -s.y)), view = normalize(cameraPosition - vPos);
          float ao = 0.72 + (a.z - 0.43) * 1.0, sun = vSun * (1.0 - 0.93 * uCloud), steep = length(s);
          vec3 col = snowLight(vec3(0.9, 0.925, 0.95), n, view, sun, ao, 0.2, 0.0);
          float rock = smoothstep(0.78, 1.15, steep + (b.z - 0.43) * 1.6 - uFresh * 0.6) * smoothstep(120.0, 500.0, vPos.y);
          col = mix(col, solidLight(mix(vec3(0.15, 0.16, 0.19), vec3(0.27, 0.25, 0.25), b.z), n, sun, ao), rock * 0.86);
          float wood = (1.0 - smoothstep(560.0, 860.0, vPos.y + (al - 0.43) * 700.0)) * smoothstep(30.0, 110.0, vPos.y) * smoothstep(0.33, 0.5, bl + (cl - 0.43) * 0.8 + length(vSlope) * 0.12) * (1.0 - rock);
          col = mix(col, forestLight(vPos.y, n, sun, ao), wood * 0.94);
          gl_FragColor = vec4(haze(col, vPos), AWAY(vPos));
        }`,
    })
    // In squares, so that those out of view are skipped. Coarser far away, with a skirt to hide the seams.
    const side = 32
    for (let tj = 0; tj < n - 1; tj += side)
      for (let ti = 0; ti < n - 1; ti += side) {
        const away = hypot(FAR0 + (ti + side / 2) * FAR_CELL - X0 - SIZE / 2, FAR0 + (tj + side / 2) * FAR_CELL - Z0 - SIZE / 2)
        const step = away > 15000 ? 4 : away > 9500 ? 2 : 1, m = side / step, pos = [], slope = [], index = []
        for (let b = -1; b <= m + 1; b++)
          for (let a = -1; a <= m + 1; a++) {
            const i = min(n - 1, ti + clamp(a, 0, m) * step), j = min(n - 1, tj + clamp(b, 0, m) * step), rim = a < 0 || b < 0 || a > m || b > m
            const x = FAR0 + i * FAR_CELL, z = FAR0 + j * FAR_CELL
            pos.push(x, at(i, j) - 30 * smooth(60, 300, inside(x, z)) - (rim ? 60 * step : 0), z)
            slope.push((at(i + step, j) - at(i - step, j)) / (2 * step * FAR_CELL), (at(i, j + step) - at(i, j - step)) / (2 * step * FAR_CELL))
            const w = m + 3, k = pos.length / 3 - 1
            if (a >= 0 && b >= 0 && inside(x, z) < 400) index.push(k - w - 1, k - 1, k, k - w - 1, k, k - w)
          }
        if (!index.length) continue
        const g = new T.BufferGeometry()
        g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
        g.setAttribute('aSlope', new T.Float32BufferAttribute(slope, 2))
        g.setIndex(index)
        const mesh = new T.Mesh(g, material)
        mesh.renderOrder = 25 + away / 1e5
        mesh.matrixAutoUpdate = false
        if (stage.quality.lite) mesh.layers.set(BEYOND)
        stage.scene.add(mesh)
      }
    // Forest stands on them out to some distance; beyond that it is only a colour on the ground.
    const few = 32, broad = (x, z, size) => {
      const u = x / size * few - 0.5, v = z / size * few - 0.5, i = floor(u), j = floor(v), a = u - i, b = v - j
      const p = (i, j) => DATA.broad[(((j % few) + few) % few) * few + (((i % few) + few) % few)]
      return (p(i, j) * (1 - a) + p(i + 1, j) * a) * (1 - b) + (p(i, j + 1) * (1 - a) + p(i + 1, j + 1) * a) * b
    }
    const out = (this.world.beyond = []), rnd = random(77), gap = 50, reach = 5500
    for (let z0 = Z0 - reach; z0 < z1 + reach; z0 += gap)
      for (let x0 = X0 - reach; x0 < x1 + reach; x0 += gap) {
        const x = x0 + rnd() * gap * 0.8, z = z0 + rnd() * gap * 0.8, pick = rnd()
        if (inside(x, z) > -14) continue
        const u = (x - FAR0) / FAR_CELL, v = (z - FAR0) / FAR_CELL, i = floor(u), j = floor(v), a = u - i, b = v - j
        const y = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b
        const gx = (at(i + 1, j) - at(i, j)) / FAR_CELL, gz = (at(i, j + 1) - at(i, j)) / FAR_CELL, steep = hypot(gx, gz)
        const wood = (1 - smooth(780, 1080, y + (broad(x, z, 2900) - 0.43) * 700)) * smooth(30, 110, y) * smooth(0.33, 0.5, broad(z, x, 700) + (broad(x, z, 190) - 0.43) * 0.8 + steep * 0.12) * (1 - smooth(0.85, 1.2, steep))
        if (pick > wood) continue
        const k = min(1, 1.1 / (steep || 1))
        out.push({ x, y: y - 3, z, size: 32, tall: 0.85 + 0.3 * rnd(), tone: rnd(), snow: clamp(0.26 + y / 1500), kind: wood > 0.75 ? 2 : 1, lean: [gx * k, gz * k] })
      }
  }

  // Which slopes the sun reaches. Called when the sun has moved.
  sun() {
    const d = U.uSunDir.value, flat = hypot(d.x, d.z) || 1e-3, fall = d.y / flat
    const inner = sweep(this.low, GRID, CELL, -d.x / flat, -d.z / flat, fall)
    const wide = 1.5 + 3 / max(0.15, d.y)
    for (let k = 0; k < inner.length; k++) this.shade[k * 4] = 255 * (1 - smooth(0, wide, inner[k]))
    U.uShade.value.needsUpdate = true
    const outer = sweep(this.world.far, FAR_GRID, FAR_CELL, -d.x / flat, -d.z / flat, fall)
    for (let k = 0; k < outer.length; k++) this.farSun[k] = 255 * (1 - smooth(0, 50, outer[k]))
    DATA.uFarSun.value.needsUpdate = true
  }
  // 0..1: is this place in the shadow of a mountain?
  lit(x, z) {
    const i = clamp(Math.round((x - X0) / CELL), 0, GRID - 1), j = clamp(Math.round((z - Z0) / CELL), 0, GRID - 1)
    return this.shade[(j * GRID + i) * 4] / 255
  }

  update(x, z, frustum) {
    DATA.uCentre.value.set(x, z)
    this.#around(this.parts, x, z, frustum)
  }
  // One shape that holds all the chunks to be drawn.
  #chunk(stage, uniforms, fragmentShader, defines, layer, room, range) {
    const g = new T.BufferGeometry(), out = { v: new Float32Array(room * 3), index: new Uint32Array(room * 3), corners: 0, count: 0 }
    g.setAttribute('position', new T.BufferAttribute(out.v, 3).setUsage(T.DynamicDrawUsage))
    g.setIndex(new T.BufferAttribute(out.index, 1).setUsage(T.DynamicDrawUsage))
    g.setDrawRange(0, 0)
    const m = new T.Mesh(g, new T.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, defines: { FAR: 1, CHUNK: 1, ...defines } }))
    m.layers.set(layer)
    m.frustumCulled = false
    m.renderOrder = 24
    stage.scene.add(m)
    return { g, m, out, range, box: new T.Box3() }
  }
  // `spare`: how much further than the picture to look, as a share of the distance.
  #gather({ g, out, range, box }, eye, frustum, spare) {
    const { from, to, far } = range
    this.chunks.gather(eye, from, to, far, (c) => {
      const more = spare ? 12 + spare * hypot(c.x - eye.x, c.z - eye.z) : 0, half = WIDE / 2 + more
      box.min.set(c.x - half, c.low - more - 8, c.z - half)
      box.max.set(c.x + half, c.high + more, c.z + half)
      return frustum.intersectsBox(box) && !(spare && this.ridges.hide(eye, c.tops))
    }, out)
    // With nothing in view there is nothing to send. (To WebGL a length of 0 means all of the array.)
    if (out.count) for (const [a, n] of [[g.attributes.position, out.corners * 3], [g.index, out.count]]) {
      a.clearUpdateRanges()
      a.addUpdateRange(0, n)
      a.needsUpdate = true
    }
    g.setDrawRange(0, out.count)
  }
  // For one piece of the panorama.
  distant(from, frustum) {
    this.farCentre.value.set(from.x, from.z)
    this.#gather(this.pano, from, frustum, 0)
  }
  // The chunks in view, found again when you have moved or turned a little.
  look(camera) {
    if (!this.wide) return
    const s = (this.seen ||= { at: new T.Vector3(1e9, 0, 0), turn: new T.Quaternion(), fov: 0, frustum: new T.Frustum(), m: new T.Matrix4() }), eye = camera.position
    if (s.at.distanceTo(eye) < 12 && s.turn.angleTo(camera.quaternion) < 0.07 && abs(s.fov - camera.fov) < 2 && s.aspect === camera.aspect) return
    s.at.copy(eye)
    s.turn.copy(camera.quaternion)
    s.fov = camera.fov
    s.aspect = camera.aspect
    s.frustum.setFromProjectionMatrix(s.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    this.#gather(this.wide, eye, s.frustum, 0.09)
  }
  #around(parts, x, z, frustum) {
    const box = (this.box ||= new T.Box3()), { low } = this
    for (const { at, from, to, quarter, g, m } of parts) {
      let n = 0
      for (let l = from; l < to; l++) {
        const c = this.level[l].cell, reach = (this.n / 2) * c
        if (quarter !== undefined) {
          // A box round this quarter, tall enough for any slope within it.
          const side = [0, 1, 0, 1][quarter], sign = quarter < 2 ? 1 : -1, y = low[clamp(Math.round((z - Z0) / CELL), 0, GRID - 1) * GRID + clamp(Math.round((x - X0) / CELL), 0, GRID - 1)]
          const near = sign * reach * 0.44, wide = sign * reach * 1.06, tall = reach * 1.3 + 6
          box.min.set(side ? x - reach * 1.06 : x + min(near, wide), max(-80, y - tall), side ? z + min(near, wide) : z - reach * 1.06)
          box.max.set(side ? x + reach * 1.06 : x + max(near, wide), min(1700, y + tall), side ? z + max(near, wide) : z + reach * 1.06)
          if (!frustum.intersectsBox(box)) continue
        }
        at.setXYZ(n++, c, Math.round(x / (2 * c)) * 2 * c, Math.round(z / (2 * c)) * 2 * c)
      }
      g.instanceCount = n
      m.visible = n > 0
      at.needsUpdate = true
    }
  }
}
