// What one frame costs, counted at the graphics interface: node tests/perf-probe.mjs [low,high] [out.json]
// With --check it fails if Low costs more than it should.
// It needs Playwright, like browser.mjs. The counts repeat from run to run. The graphics are
// drawn in software here, so this says nothing about the frame rate or the heat of a real phone.
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const args = process.argv.slice(2).filter((a) => !a.startsWith('--')), check = process.argv.includes('--check')
const effects = process.argv.includes('--effects')
const tiers = (args[0] || 'low,high').split(','), file = args[1]
if (effects && (check || tiers.join(',') !== 'low')) throw Error('Use low --effects separately from --check')
const LIMITS = { low: { memory: 215, most: 200000, draws: 150, kb: 80, late: 0 } } // MB, triangles in one frame, then means for a frame
const root = process.env.DIST || fileURLToPath(new URL('../dist/', import.meta.url))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.woff2': 'font/woff2' }
const server = createServer(async (q, r) => {
  const path = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))
  try {
    const body = await readFile(join(root, path.endsWith(sep) ? path + 'index.html' : path))
    r.writeHead(200, { 'content-type': types[extname(path) || '.html'] || 'application/octet-stream' }).end(body)
  } catch {
    r.writeHead(404).end()
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const view = effects ? { width: 844, height: 390 } : { width: 390, height: 844 }, scale = 2

// Runs in the page before the game: counts what goes through WebGL.
function spy() {
  const P = WebGL2RenderingContext.prototype, n = (window.gpu = { uploads: 0, uploaded: 0, pictures: 0, deleted: 0, programs: 0, framebuffers: 0, memory: { textures: 0, buffers: 0, targets: 0 } })
  const bytes = { 0x8058: 4, 0x8c43: 4, 0x881a: 8, 0x8814: 16, 0x822d: 2, 0x822e: 4, 0x8229: 1, 0x822b: 2, 0x822f: 4, 0x8230: 8, 0x81a6: 4, 0x81a5: 2, 0x8cac: 4, 0x88f0: 4, 0x8c3a: 4, 0x1908: 4, 0x1907: 3, 0x8051: 3, 0x8c41: 3 }
  const sizes = new WeakMap(), kind = new WeakMap(), bound = {}
  const own = (o, b, where) => {
    n.memory[where] += b - (sizes.get(o) || 0)
    sizes.set(o, b)
    kind.set(o, where)
  }
  const wrap = (name, f) => {
    const was = P[name]
    P[name] = function (...a) {
      f.call(this, a)
      return was.apply(this, a)
    }
  }
  const size = (d) => (typeof d === 'number' ? d : d?.byteLength || 0)
  wrap('bindTexture', ([t, o]) => (bound[t] = o))
  wrap('bindBuffer', ([t, o]) => (bound['b' + t] = o))
  wrap('bindRenderbuffer', ([, o]) => (bound.r = o))
  wrap('bufferData', ([t, d]) => (bound['b' + t] && own(bound['b' + t], size(d), 'buffers'), n.uploads++, (n.uploaded += size(d))))
  wrap('bufferSubData', ([, , d, , l]) => (n.uploads++, (n.uploaded += l ? l * d.BYTES_PER_ELEMENT : size(d))))
  wrap('texStorage2D', ([t, l, f, w, h]) => bound[t] && own(bound[t], w * h * (bytes[f] || 4) * (l > 1 ? 4 / 3 : 1), 'textures'))
  wrap('texImage2D', (a) => {
    const t = a[0] >= 0x8515 && a[0] <= 0x851a ? 0x8513 : a[0]
    if (a[1] === 0 && a.length > 6 && bound[t]) own(bound[t], a[3] * a[4] * (bytes[a[2]] || 4), 'textures')
  })
  wrap('texSubImage2D', () => n.pictures++)
  wrap('renderbufferStorage', ([, f, w, h]) => bound.r && own(bound.r, w * h * (bytes[f] || 4), 'targets'))
  wrap('renderbufferStorageMultisample', ([, s, f, w, h]) => bound.r && own(bound.r, w * h * (bytes[f] || 4) * Math.max(1, s), 'targets'))
  for (const name of ['deleteTexture', 'deleteBuffer', 'deleteRenderbuffer']) wrap(name, ([o]) => {
    if (!o) return
    n.deleted++
    if (kind.has(o)) own(o, 0, kind.get(o))
  })
  wrap('linkProgram', () => n.programs++)
  wrap('createFramebuffer', () => n.framebuffers++)
}

const result = { browser: browser.version(), view, scale, note: 'software graphics: counts only, not the speed or memory of a phone', tiers: {} }
for (const tier of tiers) {
  const page = await (await browser.newContext({ viewport: view, deviceScaleFactor: scale, hasTouch: true, isMobile: true })).newPage()
  page.on('pageerror', (e) => ((process.exitCode = 1), console.log('ERROR', e.message)))
  await page.addInitScript(spy)
  const t = Date.now()
  await page.goto(`http://127.0.0.1:${server.address().port}/?still&graphics=${tier}`)
  await page.waitForFunction(() => window.lauftal || document.body.classList.contains('failed'), null, { timeout: 90000 })
  if (effects) {
    const { measureLow } = await import('./low-probe.mjs')
    result.tiers[tier] = await measureLow(page)
    await page.context().close()
    continue
  }
  const out = (result.tiers[tier] = { ready: Date.now() - t, places: {} })
  out.start = await page.evaluate(() => ({ ...lauftal.stage.renderer.info.memory, programs: gpu.programs, drawn: lauftal.stage.drawn, mb: Object.fromEntries(Object.entries(gpu.memory).map(([k, v]) => [k, +(v / 2 ** 20).toFixed(1)])) }))
  // From here on only the counting matters, so nothing is really drawn.
  await page.evaluate(() => {
    const gl = lauftal.stage.renderer.getContext()
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear']) gl[name] = () => {}
  })
  // Half a second to settle in, then a second of skiing at a steady speed, 30 frames of it.
  const look = (run, at) => page.evaluate(([n, at]) => {
    const { world, stage, tick, place, weather } = lauftal, run = world.runs.find((r) => r.n === n), info = stage.renderer.info.render, sum = { triangles: 0, draws: 0, uploads: 0, kb: 0, most: 0, late: 0 }
    weather.set('blue')
    const set = (s) => {
      const q = world.onRun(run, s), p = lauftal.p, l = Math.hypot(q.dx, q.dz)
      Object.assign(p, { x: q.x, z: q.z, y: world.height(q.x, q.z), yaw: Math.atan2(q.dx, -q.dz), vx: (q.dx / l) * 17, vz: (q.dz / l) * 17, vy: 0 })
    }
    const from = at * run.length, q = world.onRun(run, from)
    place(q.x, q.z, Math.atan2(q.dx, -q.dz))
    const programs = gpu.programs
    for (let i = 0; i < 45; i++) {
      set(from + i * 0.57)
      const was = { ...gpu }
      tick(1 / 30)
      if (i < 15) continue
      sum.triangles += info.triangles / 30
      sum.draws += info.calls / 30
      sum.uploads += (gpu.uploads - was.uploads) / 30
      sum.kb += (gpu.uploaded - was.uploaded) / 1024 / 30
      sum.most = Math.max(sum.most, info.triangles)
    }
    sum.late = gpu.programs - programs // shaders built while you ski
    return Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, Math.round(v)]))
  }, [run, at])
  for (const [name, run, at] of [['summit', 1, 0.02], ['25%', 1, 0.25], ['50%', 1, 0.5], ['75%', 1, 0.75], ['village', 1, 0.97], ['forest', 6, 0.5], ['park', 12, 0.4]]) out.places[name] = await look(run, at)
  out.end = await page.evaluate(() => ({ ...lauftal.stage.renderer.info.memory, programs: gpu.programs }))
  await page.context().close()
  console.log(`\n${tier}: ready in ${(out.ready / 1000).toFixed(1)} s, ${out.start.geometries} geometries, ${out.start.textures} textures, ${out.start.programs} programs (${out.end.programs} at the end)`)
  console.log(`memory (MB): ${Object.entries(out.start.mb).map(([k, v]) => k + ' ' + v).join(', ')}`)
  console.table(out.places)
  const limit = check && LIMITS[tier]
  if (!limit) continue
  const wrong = Object.entries(out.places).flatMap(([name, v]) => ['most', 'draws', 'kb', 'late'].filter((k) => v[k] > limit[k]).map((k) => `${name}: ${k} is ${v[k]}, the limit is ${limit[k]}`))
  const mb = Math.round(Object.values(out.start.mb).reduce((a, b) => a + b))
  if (mb > limit.memory) wrong.push(`memory is ${mb} MB, the limit is ${limit.memory}`)
  if (wrong.length) process.exitCode = 1
  console.log(wrong.length ? 'TOO MUCH\n' + wrong.join('\n') : 'Cost: all checks passed')
}
await browser.close()
server.close()
if (file) await writeFile(file, JSON.stringify(result, null, 2) + '\n')
