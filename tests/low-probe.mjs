// Optional Low benchmark. Run the same probe against an older build with DIST set to its dist folder.
import { spriteCoverage } from './sprites.mjs'

// Force only the feature level to compare identical journeys at the same resolution.
// Count submissions without rasterising several thousand full scenes in software.
function descent(level) {
  const { world, stage, backdrop, tick, dropIn, weather, pace } = lauftal
  const r = stage.renderer, gl = r.getContext(), run = world.runs[0]
  for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear', 'copyTexSubImage2D']) gl[name] = () => {}
  weather.set('blue')
  weather.hurry()
  dropIn(run, 26)
  pace.level = level
  const render = r.render.bind(r), calls = [], triangles = []
  let renewals = 0, bloom = 0
  r.render = (scene, camera) => {
    if (camera === backdrop.near.camera || camera === backdrop.beyond.camera) renewals++
    if (stage.chain.includes(r.getRenderTarget())) bloom++
    render(scene, camera)
  }
  for (let d = 26; d < run.length - 45; d += 20 / 30) {
    const q = world.onRun(run, d), yaw = Math.atan2(q.dx, -q.dz)
    Object.assign(lauftal.p, { x: q.x, z: q.z, y: world.height(q.x, q.z), yaw, vx: 20 * Math.sin(yaw), vz: -20 * Math.cos(yaw), speed: 20, air: false, crash: 0 })
    tick(1 / 30)
    if (d === 26) {
      renewals = bloom = 0
      continue
    }
    calls.push(r.info.render.calls)
    triangles.push(r.info.render.triangles)
  }
  const mean = (a) => Math.round(a.reduce((s, x) => s + x, 0) / a.length)
  const p95 = (a) => a.sort((a, b) => a - b)[Math.ceil(0.95 * a.length) - 1]
  return { level, frames: calls.length, renewals, bloom, calls: mean(calls), p95Calls: p95(calls), triangles: mean(triangles), p95Triangles: p95(triangles) }
}

// Real draws. A straight groove and a figure of eight over both seams of the near map.
export async function snowTrace({ lite = true, quick = false } = {}) {
  const { Deform } = await import('/src/deform.js')
  const r = lauftal.stage.renderer, gl = r.getContext(), copy = gl.copyTexSubImage2D.bind(gl)
  const rows = []
  for (const fps of quick ? [30] : [30, 60]) for (const crossing of quick ? [true] : [false, true]) {
    const snow = new Deform(r, { dig: 1024, lite })
    const point = (t) => crossing ? [64 + 6 * Math.sin(Math.PI * t), 64 + 3 * Math.sin(2 * Math.PI * t)] : [44 + 20 * t, 32]
    let copies = 0, texels = 0, [a, b] = point(-1 / fps)
    gl.copyTexSubImage2D = (...args) => {
      copies++
      texels += args[6] * args[7]
      copy(...args)
    }
    for (let i = 0; i < fps * (crossing ? 2 : 1); i++) {
      const [x, z] = point(i / fps)
      snow.centre(x, z)
      snow.groove(a, b, x, z, 0.3, 0.2)
      snow.update(0, 1 / fps, x, z, (x - a) * fps, (z - b) * fps)
      a = x
      b = z
    }
    gl.copyTexSubImage2D = copy
    r.setRenderTarget(snow.near.target)
    const pixels = new Float32Array(1024 * 1024 * 4)
    gl.readPixels(0, 0, 1024, 1024, gl.RGBA, gl.FLOAT, pixels)
    if (gl.getError() || !pixels.some((v) => v > 0)) throw Error('No snow map readback')
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))
    rows.push({ path: crossing ? 'crossing' : 'straight', fps, copies, texels, map: Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('') })
    r.setRenderTarget(null)
    for (const pass of [snow.near, snow.far, snow.slump]) pass.target.dispose()
  }
  return rows
}

export async function measureLow(page) {
  const sprites = await page.evaluate(spriteCoverage)
  console.table(Object.entries(sprites).map(([kind, { hidden, shown, all }]) => ({ kind, hidden: hidden.join(', '), shown, all })))
  const levels = await page.evaluate(() => 'level' in lauftal.pace ? [0, 2] : [0])
  const runs = []
  for (const level of levels) {
    if (level) {
      await page.reload()
      await page.waitForFunction(() => window.lauftal, null, { timeout: 90000 })
    }
    runs.push(await page.evaluate(descent, level))
    console.table(runs.slice(-1))
  }
  await page.reload()
  await page.waitForFunction(() => window.lauftal, null, { timeout: 90000 })
  const snow = await page.evaluate(snowTrace)
  console.table(snow)
  return { sprites, runs, snow }
}
