// The game in a real browser: does it start, can you ski, pause and come back, and does it survive
// damaged saves? It needs Playwright, which is not part of the repository:
//   npm install --no-save playwright@1.63.0 && npx playwright install chromium
import assert from 'node:assert/strict'
import { spriteCoverage } from './sprites.mjs'
import { snowTrace } from './low-probe.mjs'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('../dist/', import.meta.url))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const server = createServer(async (q, r) => {
  try {
    const pathname = decodeURIComponent(new URL(q.url, 'http://x').pathname)
    const file = resolve(root, '.' + (pathname.endsWith('/') ? pathname + 'index.html' : pathname))
    const within = relative(root, file)
    if (within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) {
      r.writeHead(404).end()
      return
    }
    const body = await readFile(file)
    r.writeHead(200, { 'content-type': types[extname(file) || '.html'] || 'application/octet-stream' }).end(body)
  } catch {
    r.writeHead(404).end()
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const home = `http://127.0.0.1:${server.address().port}/?still&graphics=low`
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--expose-gc', '--enable-precise-memory-info'] })

// `still` stops the game's own clock, so a test moves it on with tick() and always sees the same.
// Drawing takes most of the time here, so only the tests with `draw` really do it.
async function visit(name, test, { save, expect, draw, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 480, height: 270 }, ...options }), page = await context.newPage(), wrong = []
  page.on('crash', () => wrong.push('the page crashed'))
  page.on('pageerror', (e) => wrong.push(e.message))
  page.on('console', (m) => (m.type() === 'error' || /GL_INVALID/.test(m.text())) && !/favicon/.test(m.location().url) && !expect?.test(m.text()) && wrong.push(m.text()))
  if (!draw) await page.addInitScript(() => {
    for (const n of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear']) WebGL2RenderingContext.prototype[n] = () => {}
  })
  if (save !== undefined) await page.addInitScript((s) => sessionStorage.seen || ((sessionStorage.seen = 1), localStorage.setItem('lauftal', s)), save)
  const ready = async () => {
    await page.waitForFunction(() => window.lauftal || document.body.classList.contains('failed'), null, { timeout: 60000 })
    assert.ok(await page.evaluate(() => !!window.lauftal), 'the game does not start: ' + wrong.join('; '))
  }
  try {
    assert.equal((await page.goto(home)).status(), 200, 'the test page is served')
    await ready()
    await test(page, ready)
    assert.deepEqual(wrong, [], 'errors in the console')
    console.log('ok  ', name)
  } catch (e) {
    process.exitCode = 1
    console.log('FAIL', name, '\n', e.message)
  }
  await context.close()
}
// The picture fades out and in again before you stand on the snow.
const dropIn = async (page, press = 'click') => {
  await page[press]('#go')
  await page.waitForFunction(() => lauftal.mode === 'ski', null, { timeout: 10000 })
}
const run = (page, frames) => page.evaluate((n) => {
  for (let i = 0; i < n; i++) lauftal.tick(1 / 60, i === n - 1)
}, frames)

const tests = [
  () => visit('Low snow settling across map seams', async (page) => {
    const [full] = await page.evaluate(snowTrace, { lite: false, quick: true })
    const [low] = await page.evaluate(snowTrace, { lite: true, quick: true })
    assert.equal(low.map, full.map, 'all four snow channels must match the full patch')
    assert.ok(low.texels < full.texels / 2 && low.copies <= full.copies)
  }, { draw: true }),
  () => visit('Low skips and restores bloom without changing resolution', async (page) => {
    await dropIn(page)
    const draws = await page.evaluate(() => {
      const { stage, tick, pace } = lauftal, r = stage.renderer, render = r.render.bind(r)
      let bloom = 0
      r.render = (scene, camera) => {
        if (stage.chain.includes(r.getRenderTarget())) bloom++
        render(scene, camera)
      }
      return [0, 1, 2, 1, 0].map((level) => {
        pace.level = level
        bloom = 0
        tick(1 / 30)
        return [bloom, stage.scenePass.uGlow.value.x, ...stage.drawn]
      })
    })
    const on = [5, 1, 480, 270]
    assert.deepEqual(draws, [on, on, [0, 0, 480, 270], on, on])
  }),
  () => visit('sound comes back after an interruption', async (page) => {
    await page.click('#openmap')
    const state = () => page.evaluate(() => lauftal.sound.ac?.state)
    await page.waitForFunction(() => lauftal.sound.ac?.state === 'running', null, { timeout: 5000 })
    // As after a phone call: stopped from outside, and the page is told nothing.
    await page.evaluate(() => lauftal.sound.ac.suspend())
    assert.equal(await state(), 'suspended')
    await page.mouse.click(5, 5)
    await page.waitForFunction(() => lauftal.sound.ac.state === 'running', null, { timeout: 5000 })
    // Switched off, it stays off.
    await page.evaluate(() => (lauftal.sound.toggle(), new Promise((done) => setTimeout(done, 500))))
    await page.mouse.click(5, 5)
    await page.waitForTimeout(200)
    assert.equal(await state(), 'suspended')
  }),
  () => visit('eight minutes: nothing piles up', async (page) => {
    // Loading draws for real; without it, the driver keeps every upload waiting for its first use.
    await page.evaluate(() => {
      const gl = lauftal.stage.renderer.getContext()
      for (const n of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear']) gl[n] = () => {}
    })
    const minute = (m) => page.evaluate((m) => {
      const { world, stage, input, weather, tick } = lauftal, { memory, programs } = stage.renderer.info
      if (m % 4 === 3) lauftal.board(world.lines[m % world.lines.length])
      else lauftal.dropIn(world.runs[m])
      weather.set(['snow', 'blue', 'storm'][m % 3])
      input.held.add('KeyW')
      for (let i = 0; i < 1800; i++) {
        const s = Math.sin(i / 30)
        for (const [k, on] of [['KeyD', s > 0.4], ['KeyA', s < -0.4]]) input.held[on ? 'add' : 'delete'](k)
        tick(1 / 30)
      }
      input.held.clear()
      gc()
      gc()
      return { shaders: programs.length, shapes: memory.geometries, pictures: memory.textures, mb: performance.memory.usedJSHeapSize / 1e6 }
    }, m)
    const shaders = await page.evaluate(() => lauftal.stage.renderer.info.programs.length), first = await minute(0)
    let last
    for (let m = 1; m < 8; m++) last = await minute(m)
    assert.equal(last.shaders, shaders, 'every shader is built while loading')
    assert.ok(last.shapes <= first.shapes + 6 && last.pictures <= first.pictures + 2, JSON.stringify([first, last]))
    assert.ok(last.mb < first.mb + 6, `memory went from ${first.mb.toFixed()} to ${last.mb.toFixed()} MB`)
  }, { draw: true }),
  () => visit('nothing may be stored', async (page, ready) => {
    await page.addInitScript(() => {
      for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('Blocked', 'SecurityError') } })
    })
    await page.reload()
    await ready()
    await dropIn(page)
    await page.keyboard.press('KeyP')
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click('#pause [data-tier=medium]')])
    assert.match(page.url(), /graphics=medium/)
    await ready()
    assert.equal(await page.getAttribute('#pause [data-tier=medium]', 'aria-pressed'), 'true')
  }),
  () => visit('a run to the bottom, twice', async (page) => {
    await dropIn(page)
    for (const [t, says] of [[100, /1:40\.0/], [59.97, /1:00\.0.*0:40\.0 faster/s]]) {
      await page.evaluate((t) => {
        const { world } = lauftal, r = world.runs[0], q = world.onRun(r, r.length - 60)
        lauftal.dropIn(r)
        const a = lauftal.attempt
        lauftal.tick(1 / 60, false)
        Object.assign(lauftal.p, { x: q.x, z: q.z, y: world.height(q.x, q.z) })
        Object.assign(a, { t, going: true, done: r.length, s: r.length - 60 })
        for (let k = 0; k < 900 && lauftal.attempt; k++) {
          Object.assign(lauftal.p, { x: lauftal.p.x * 0.99, z: -95 + (lauftal.p.z + 95) * 0.99 })
          a.t = t
          lauftal.tick(1 / 60, false)
        }
      }, t)
      assert.match(await page.textContent('#result'), says)
    }
  }),
  () => visit('keys and gamepad: skier or menu', async (page) => {
    await page.evaluate(() => {
      window.pressed = []
      navigator.getGamepads = () => [{ connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ value: +pressed.includes(i) })) }]
    })
    const pad = async (i) => {
      for (const on of [[i], []]) await page.evaluate((on) => {
        window.pressed = on
        lauftal.tick(1 / 60, false)
      }, on)
    }
    await dropIn(page)
    // The same button opens and closes.
    for (const [i, panel] of [[9, '#pause'], [8, '#map']]) for (const open of [true, false]) {
      await pad(i)
      assert.equal(await page.isVisible(panel), open, `button ${i}: ${panel} ${open ? 'opens' : 'closes'}`)
    }
    // Space belongs to the skier, also after a click on a button of the display.
    const view = () => page.evaluate(() => lauftal.eye.view), held = () => page.evaluate(() => [...lauftal.input.held])
    await page.click('#viewbtn')
    const now = await view()
    await page.keyboard.down('Space')
    assert.deepEqual(await held(), ['Space'])
    await page.keyboard.up('Space')
    assert.equal(await view(), now)
    // In a menu the arrows scroll.
    await page.keyboard.press('KeyM')
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(() => [...document.querySelectorAll('#map, .split, #list')].some((e) => e.scrollTop > 0), null, { timeout: 3000 })
    assert.deepEqual(await held(), [])
    await page.keyboard.press('KeyM')
    // And Space on the map leaves the lift alone.
    await page.evaluate(() => {
      lauftal.board(lauftal.world.lines[0])
      lauftal.tick(1 / 60, false)
    })
    await page.keyboard.press('KeyM')
    await page.keyboard.press('Space')
    assert.equal(await page.evaluate(() => lauftal.ride.jumped), false)
    await page.keyboard.press('KeyM')
    await page.keyboard.press('Space')
    assert.equal(await page.evaluate(() => lauftal.ride.jumped), true)
  }),
  () => visit('back to the last safe spot', async (page) => {
    assert.deepEqual(await page.evaluate(() => {
      const ids = [...document.querySelectorAll('[id]')].map((e) => e.id)
      return ids.filter((id, i) => ids.indexOf(id) !== i)
    }), [], 'every id is there once')
    await dropIn(page)
    const [x, z] = await page.evaluate(() => {
      const s = lauftal.p.safe
      lauftal.p.x += 40
      return [s.x, s.z]
    })
    await page.keyboard.press('KeyP')
    await page.click('#again')
    await page.waitForFunction(([x, z]) => Math.hypot(lauftal.p.x - x, lauftal.p.z - z) < 1, [x, z], { timeout: 5000 })
    assert.ok(!(await page.isVisible('#pause')))
  }),
  () => visit('up a lift and out at the top', async (page) => {
    await dropIn(page)
    for (const kind of ['gondola', 'chair_lift', 'button']) {
      const [d, name] = await page.evaluate((k) => {
        const line = lauftal.world.lines.find((l) => l.kind === k)
        lauftal.board(line)
        lauftal.tick(1 / 60)
        return [Math.hypot(lauftal.p.x - line.towers[0].x, lauftal.p.z - line.towers[0].z), line.name]
      }, kind)
      assert.ok(d < 25, `${name} starts at its station, not ${Math.round(d)} m away`)
      // E goes to the last stretch; then it is a short way to the top. (The fades run on real time.)
      await page.keyboard.press('KeyE')
      await page.waitForFunction(() => {
        for (let k = 0; k < 20 && lauftal.mode === 'ride'; k++) lauftal.tick(1 / 20, false)
        return lauftal.mode === 'ski'
      }, null, { timeout: 20000 })
      const [away, up, on] = await page.evaluate((n) => {
        const l = lauftal.world.lines.find((q) => q.name === n), t = l.towers.at(-1), { p, world } = lauftal
        lauftal.tick(1 / 60)
        return [Math.hypot(p.x - t.x, p.z - t.z), Math.abs(p.y - world.ground(p.x, p.z)), lauftal.ride]
      }, name)
      assert.ok(away < 130, `${name} ends at the top, not ${Math.round(away)} m away`)
      assert.ok(up < 3 && !on, 'back on the snow')
    }
  }),
  () => visit('no ski area, then a second try', async (page, ready) => {
    await page.route('**/world/far.bin', (r) => r.abort())
    await page.reload()
    await page.waitForFunction(() => document.body.classList.contains('failed'), null, { timeout: 60000 })
    assert.match(await page.textContent('#loading'), /far\.bin/)
    await page.unroute('**/world/far.bin')
    await page.click('#retry')
    await ready()
  }, { expect: /far\.bin|ERR_FAILED/ }),
  () => visit('without its pictures', async (page, ready) => {
    await page.route('**/textures/*', (r) => r.abort())
    await page.reload()
    await ready()
    await dropIn(page)
    await run(page, 5)
  }, { draw: true, expect: /ERR_FAILED/ }),
  () => visit('start, ski, pause, go on', async (page) => {
    assert.equal(await page.evaluate(() => lauftal.mode), 'lobby')
    await dropIn(page)
    await page.keyboard.down('KeyW')
    await run(page, 180)
    await page.keyboard.up('KeyW')
    const before = await page.evaluate(() => [lauftal.p.speed, lauftal.p.x, lauftal.p.z])
    assert.ok(before[0] > 3, 'the skier moves')
    await page.keyboard.press('KeyP')
    assert.ok(await page.isVisible('#pause'))
    await run(page, 30)
    assert.deepEqual(await page.evaluate(() => [lauftal.p.speed, lauftal.p.x, lauftal.p.z]), before, 'nothing moves while paused')
    await page.click('#resume')
    assert.ok(!(await page.isVisible('#pause')))
    await run(page, 30)
    assert.notDeepEqual(await page.evaluate(() => [lauftal.p.speed, lauftal.p.x, lauftal.p.z]), before)
    // After a long hiccup the game goes on from where it was, and doesn't try to catch up.
    const far = await page.evaluate(() => {
      const { x, z, speed } = lauftal.p
      lauftal.tick(5)
      return [Math.hypot(lauftal.p.x - x, lauftal.p.z - z), speed]
    })
    assert.ok(far[0] < far[1] * 0.11 + 0.2, 'no more than a tenth of a second at once')
    await page.keyboard.press('KeyM')
    assert.ok(await page.isVisible('#map'))
    await page.keyboard.press('Escape')
    assert.ok(!(await page.isVisible('#map')))
  }, { draw: true }),
  () => visit('a lost picture brings you back', async (page, ready) => {
    await dropIn(page)
    await run(page, 200)
    const before = await page.evaluate(() => {
      lauftal.session.points = 321
      return [lauftal.p.safe.x, lauftal.p.safe.z]
    })
    await page.evaluate(() => {
      window.old = true
      lauftal.stage.renderer.getContext().getExtension('WEBGL_lose_context').loseContext()
    })
    await page.waitForSelector('#gone', { state: 'visible', timeout: 1000 })
    await page.waitForFunction(() => !window.old, null, { timeout: 10000 })
    await ready()
    const after = await page.evaluate(() => [lauftal.mode, lauftal.p.x, lauftal.p.z, lauftal.session.points])
    assert.equal(after[0], 'ski')
    assert.ok(Math.hypot(after[1] - before[0], after[2] - before[1]) < 3, 'the same place')
    assert.equal(after[3], 321)
  }, { draw: true }),
  () => visit('other graphics while on a lift', async (page, ready) => {
    await page.evaluate(() => {
      window.old = true
      lauftal.board(lauftal.world.lines[0])
      for (let i = 0; i < 300; i++) lauftal.tick(1 / 30, false)
    })
    const before = await page.evaluate(() => [lauftal.p.x, lauftal.p.z])
    await page.keyboard.press('KeyP')
    await page.evaluate(() => document.querySelector('[data-tier=medium]').click())
    await page.waitForFunction(() => !window.old, null, { timeout: 10000 })
    await ready()
    await page.evaluate(() => lauftal.tick(1 / 30, false))
    const after = await page.evaluate(() => [lauftal.mode, lauftal.p.x, lauftal.p.z])
    assert.equal(after[0], 'ride')
    assert.ok(Math.hypot(after[1] - before[0], after[2] - before[1]) < 12, 'the same place: ' + [before, after])
  }),
  () => visit('many resizes, one new picture', async (page) => {
    const made = () => page.evaluate(() => lauftal.stage.main.texture.uuid)
    const first = await made()
    await page.evaluate(() => {
      const { stage } = lauftal, size = stage.size.bind(stage)
      stage.resizeCount = 0
      stage.size = (w, h) => {
        stage.resizeCount++
        size(w, h)
      }
      for (let i = 0; i < 10; i++) dispatchEvent(new Event('resize'))
    })
    await page.waitForFunction(() => lauftal.stage.resizeCount > 0, null, { timeout: 5000 })
    assert.equal(await page.evaluate(() => lauftal.stage.resizeCount), 1, 'one resize after the burst')
    assert.equal(await made(), first, 'the same size needs no new picture')
    await page.setViewportSize({ width: 300, height: 500 })
    await page.waitForFunction(() => lauftal.stage.main.width === 300 && lauftal.stage.main.height === 500, null, { timeout: 5000 })
    assert.notEqual(await made(), first)
    await run(page, 2)
  }, { draw: true }),
  () => visit('open twice', async (page) => {
    const other = await page.context().newPage()
    await other.goto(home)
    await other.waitForFunction(() => window.lauftal, null, { timeout: 60000 })
    const bell = await page.evaluate(() => {
      const b = lauftal.world.bells[0]
      lauftal.place(b.x, b.z, 0)
      lauftal.tick(1 / 60, false)
      return b.id
    })
    const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('lauftal')))
    assert.deepEqual((await kept()).bells, [bell])
    await other.evaluate(() => lauftal.act.meter())
    const all = await kept()
    assert.deepEqual([all.bells, all.meter], [[bell], true])
    await other.close()
  }),
  () => visit('leaving the page', async (page) => {
    await dropIn(page)
    await run(page, 30)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    assert.ok(await page.isVisible('#pause'), 'the game pauses')
    await page.waitForFunction(() => lauftal.sound.ac.state === 'suspended', null, { timeout: 5000 })
    await page.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.waitForFunction(() => lauftal.sound.ac.state === 'running', null, { timeout: 5000 })
  }),
  () => visit('fixed-step clock, descent accounting, and precise best times', async (page) => {
    const totals = await page.evaluate(() => {
      const g = lauftal
      const run = g.world.runs.find((r) => r.name === 'Falkensturz')
      g.dropIn(run)
      g.tick(1 / 240, false)
      const beforeStep = g.attempt.t
      g.tick(1 / 240, false)
      const afterStep = g.attempt.t
      const pose = (s) => {
        const { x, z } = g.world.onRun(run, s)
        Object.assign(g.p, { x, z, y: g.world.height(x, z), vx: 0, vy: 0, vz: 0 })
        g.tick(1 / 60, false)
      }
      const finish = (seconds, descent) => {
        g.dropIn(run)
        Object.assign(g.attempt, { done: run.length * 0.8, t: seconds })
        g.p.descent = descent
        pose(run.length)
        return g.saved.best[run.n]
      }
      const firstTime = finish(59.94, 100)
      const firstDown = g.saved.down
      pose(run.length - 400)
      g.p.descent = 120
      pose(run.length)
      const secondDown = g.saved.down
      const improvedTime = finish(59.92, 100)
      return { beforeStep, afterStep, firstTime, improvedTime, firstDown, secondDown }
    })
    assert.equal(totals.beforeStep, 0)
    assert.equal(totals.afterStep, 1 / 120)
    assert.equal(totals.firstTime, 59.94)
    assert.equal(totals.improvedTime, 59.92)
    assert.ok(Math.abs(totals.firstDown - 100) < 0.1, JSON.stringify(totals))
    assert.ok(Math.abs(totals.secondDown - 120) < 0.1, JSON.stringify(totals))
  }),
  () => visit('losing the focus lets go of keys and mouse', async (page) => {
    await dropIn(page)
    // A spot with nothing over the picture.
    const [x, y] = await page.evaluate(() => {
      for (let y = 250; y > 60; y -= 10) for (let x = 60; x < 380; x += 10) if ([0, 40].every((d) => document.elementFromPoint(x + d, y)?.id === 'view')) return [x, y]
    })
    const look = () => page.evaluate(() => lauftal.input.look.x)
    await page.keyboard.down('KeyA')
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 20, y)
    const turned = await look()
    assert.ok(turned > 0, 'dragging looks round')
    await page.evaluate(() => dispatchEvent(new Event('blur')))
    await page.mouse.move(x + 40, y)
    assert.equal(await look(), turned)
    assert.equal(await page.evaluate(() => lauftal.input.held.size), 0)
    await page.mouse.up()
    await page.mouse.down()
    await page.mouse.move(x, y)
    assert.ok((await look()) < turned, 'and the mouse works again')
    // A finger lifted elsewhere does not end the drag.
    const now = await look()
    await page.evaluate(() => dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', pointerId: 77 })))
    await page.mouse.move(x + 40, y)
    assert.ok((await look()) > now)
    await page.mouse.up()
  }),
  () => visit('controller menus, modal focus, and overlapping keys', async (page) => {
    await dropIn(page)
    const toggles = await page.evaluate(() => {
      const buttons = Array.from({ length: 10 }, () => ({ value: 0 }))
      navigator.getGamepads = () => [{ connected: true, mapping: 'standard', buttons, axes: [0, 0, 0, 0] }]
      const toggle = (i, menu) => [1, 0, 1, 0].map((value) => {
        buttons[i].value = value
        lauftal.tick(1 / 60, false)
        return document.getElementById(menu).open
      })
      return [toggle(9, 'pause'), toggle(8, 'map')]
    })
    assert.deepEqual(toggles, [[true, true, false, false], [true, true, false, false]])

    const focused = () => page.evaluate(() => document.activeElement.id)
    await page.click('#pausebtn')
    assert.equal(await focused(), 'resume')
    await page.click('#openmap2')
    assert.ok(await page.evaluate(() => !!document.activeElement.closest('#map')))
    await page.keyboard.press('Tab')
    assert.ok(await page.evaluate(() => document.activeElement.closest('#map')))
    const scrollKey = await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowDown', bubbles: true, cancelable: true })))
    assert.ok(scrollKey, 'the browser can scroll the map with arrow keys')
    await page.keyboard.press('Escape')
    assert.equal(await focused(), 'openmap2')
    // It was opened with a click, so the keys belong to the skier again.
    await page.keyboard.press('Escape')
    assert.equal(await focused(), 'view')
    await page.focus('#pausebtn')
    await page.keyboard.press('Enter')
    assert.ok(await page.isVisible('#pause'))
    await page.keyboard.press('Escape')
    assert.equal(await focused(), 'pausebtn')

    await page.keyboard.down('KeyA')
    await page.keyboard.down('ArrowLeft')
    await page.keyboard.up('ArrowLeft')
    assert.equal(await page.evaluate(() => lauftal.input.read(0).steer), -1)
    await page.keyboard.up('KeyA')
    assert.equal(await page.evaluate(() => lauftal.input.read(0).steer), 0)

    await page.evaluate(() => lauftal.board(lauftal.world.lines[0]))
    await page.keyboard.press('KeyP')
    assert.ok(await page.isHidden('#again'), 'safe-spot reset is unavailable on the lift')
  }),
  () => visit('graphics changes preserve an active run and lift ride', async (page, ready) => {
    const changeGraphics = async (tier) => {
      await Promise.all([page.waitForEvent('domcontentloaded'), page.click(`#pause [data-tier=${tier}]`)])
      await ready()
      assert.equal(await page.getAttribute(`#pause [data-tier=${tier}]`, 'aria-pressed'), 'true')
      assert.ok(await page.isVisible('#pause'))
    }
    const skier = () => page.evaluate(() => {
      const { p, attempt, session, mode } = lauftal
      return { mode, x: p.x, z: p.z, yaw: p.yaw, speed: p.speed, descent: p.descent, distance: p.distance, run: attempt.run.name, time: attempt.t, points: session.points }
    })
    await dropIn(page)
    await run(page, 60)
    await page.evaluate(() => { lauftal.session.points = 200 })
    await page.keyboard.press('KeyP')
    const before = await skier()
    assert.ok(before.time > 0)
    await changeGraphics('medium')
    assert.deepEqual(await skier(), before)

    await page.click('#resume')
    await page.evaluate(() => lauftal.board(lauftal.world.lines[0]))
    await run(page, 60)
    await page.keyboard.press('KeyP')
    const lift = () => page.evaluate(() => {
      const { ride, lifts, mode } = lauftal
      return { mode, line: ride.line.name, carrier: ride.i, rideTime: ride.t, liftTime: lifts.time }
    })
    const beforeRide = await lift()
    await changeGraphics('low')
    assert.deepEqual(await lift(), beforeRide)
  }),
  () => visit('touch', async (page) => {
    await dropIn(page, 'tap')
    const touch = (type, x, pointerId = 9) => page.evaluate(([type, x, pointerId]) => document.getElementById('view').dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId, clientX: x, clientY: 150 })), [type, x, pointerId])
    const steer = () => page.evaluate(() => lauftal.input.touch.steer)
    await touch('pointerdown', 100)
    await touch('pointermove', 200)
    assert.equal(await steer(), 1)
    await touch('pointerup', 200, 10)
    assert.equal(await steer(), 1, 'another finger does not stop the steering')
    await touch('pointercancel', 200)
    assert.equal(await steer(), 0)
    await touch('pointerdown', 100)
    await page.evaluate(() => dispatchEvent(new Event('blur')))
    await touch('pointermove', 200)
    assert.equal(await steer(), 0, 'a lost finger does not steer')
    await touch('pointerdown', 200, 11)
    await touch('pointermove', 100, 11)
    assert.equal(await steer(), -1)
    // The buttons can be found and worked by a screen reader, which only clicks.
    const brake = page.getByRole('button', { name: 'Brake', exact: true }), held = () => page.evaluate(() => lauftal.input.held.has('t-brake'))
    for (const on of [true, false]) {
      await brake.evaluate((b) => b.click())
      assert.equal(await held(), on)
      assert.equal(await brake.getAttribute('aria-pressed'), String(on))
    }
    await brake.tap()
    assert.equal(await held(), false, 'a tap lets go again')
    assert.ok(!/user-scalable|maximum-scale/.test(await page.getAttribute('meta[name=viewport]', 'content')), 'the page can be enlarged')
  }, { hasTouch: true, isMobile: true }),
  () => visit('other skiers move smoothly', async (page) => {
    await dropIn(page)
    const jumps = await page.evaluate(() => {
      const { crowd } = lauftal, out = []
      for (let i = 0; i < 90; i++) {
        const e = lauftal.stage.camera.position, was = crowd.list.map((q) => [q.x, q.z, q.d])
        lauftal.tick(1 / 60, false)
        crowd.list.forEach((q, k) => q.d > was[k][2] && Math.hypot(was[k][0] - e.x, was[k][1] - e.z) < 700 && out.push(Math.hypot(q.x - was[k][0], q.z - was[k][1])))
      }
      return [out.length, Math.min(...out), Math.max(...out)]
    })
    assert.ok(jumps[0] > 90 && jumps[1] > 0 && jumps[2] < 1, 'each frame a little: ' + jumps)
  }),
  () => visit('hidden points draw nothing', async (page) => {
    // The game's own vertex shaders, with every pixel they cover white: a big point that is to be
    // hidden (the 1st, 2nd, ...) and one in plain sight (the last), alone and together.
    const seen = await page.evaluate(spriteCoverage)
    for (const [name, wide] of Object.entries({ powder: 39.9, flakes: 9.3, smoke: 27.5, lamps: 22.2 })) {
      const { hidden, shown, all } = seen[name], what = name + ': ' + JSON.stringify(seen[name])
      assert.ok(hidden.every((n) => n === 0), what)
      assert.ok(Math.abs(Math.sqrt(shown) - wide) < 1.1, what)
      assert.equal(all, shown, what)
    }
  }, { draw: true }),
  () => visit('less motion', async (page) => {
    await dropIn(page)
    const shaken = () => page.evaluate(() => ((lauftal.eye.shake = 1), lauftal.tick(1 / 60, false), lauftal.eye.shake))
    assert.equal(await shaken(), 0)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.waitForFunction(() => !lauftal.eye.calm, null, { timeout: 5000 })
    assert.ok((await shaken()) > 0.5, 'a change counts without starting again')
  }, { reducedMotion: 'reduce' }),
  () => visit('a saved game comes back', async (page, ready) => {
    assert.deepEqual(await page.evaluate(() => [lauftal.saved.score, lauftal.saved.bells, lauftal.eye.view]), [700, [2], 'wide'])
    await dropIn(page)
    await page.keyboard.press('KeyV')
    const view = await page.evaluate(() => lauftal.eye.view)
    assert.notEqual(view, 'wide')
    await page.reload()
    await ready()
    assert.deepEqual(await page.evaluate(() => [lauftal.saved.score, lauftal.eye.view]), [700, view])
  }, { save: '{"score":700,"bells":[2],"view":"wide"}' }),
  () => visit('a paused game is drawn only when something changes; graphics that are too old', async (page) => {
    await dropIn(page)
    const paused = await page.evaluate(() => {
      const { act, stage, tick } = window.lauftal, draw = stage.draw.bind(stage)
      const targets = [stage.main, stage.shaft].filter(Boolean)
      const stats = (window.renderingStats = { draws: 0, remaining: targets.length, scale: stage.camera.projectionMatrix.elements[0] })
      stage.draw = (...args) => { stats.draws++; draw(...args) }
      for (const target of targets) target.addEventListener('dispose', () => { stats.remaining-- })
      act.pause()
      for (let i = 0; i < 3; i++) tick(0.016)
      return stats.draws
    })
    assert.equal(paused, 1, 'a paused scene draws once')
    await page.setViewportSize({ width: 320, height: 270 })
    await page.waitForFunction(() => window.renderingStats.remaining === 0)
    const resized = await page.evaluate(() => {
      const { stage, tick } = window.lauftal, { draws, scale } = window.renderingStats
      tick(0.016)
      return { draws: window.renderingStats.draws - draws, scaleRatio: stage.camera.projectionMatrix.elements[0] / scale }
    })
    assert.equal(resized.draws, 1, 'resize invalidates the paused frame')
    assert.ok(Math.abs(resized.scaleRatio - 1.5) < 1e-6, 'resize immediately updates the projection')

    const unsupported = await page.context().newPage()
    await unsupported.addInitScript(() => {
      const get = WebGL2RenderingContext.prototype.getExtension
      WebGL2RenderingContext.prototype.getExtension = function (name) {
        return name.startsWith('EXT_color_buffer') ? null : get.call(this, name)
      }
    })
    await unsupported.goto(page.url())
    await unsupported.waitForFunction(() => window.lauftal || document.body.classList.contains('failed'))
    assert.match(await unsupported.locator('#loading').textContent(), /too old for the game/)
    assert.equal(await unsupported.evaluate(() => !!window.lauftal), false)
    await unsupported.close()
  }),
  () => visit('frame times', async (page, ready) => {
    await dropIn(page)
    // Three seconds at 50 frames a second, with the picture as it is.
    const second = (ms) => page.evaluate((ms) => {
      for (let i = 0; i < 151; i++) {
        lauftal.tick(1 / 60, i === 150)
        lauftal.measure(ms, 4)
      }
    }, ms)
    await second(20)
    assert.equal(await page.textContent('#now'), '', 'hidden until you ask for it')
    await page.keyboard.press('KeyF')
    await second(20)
    assert.match(await page.textContent('#now'), /^50 fps, slowest 20 ms\nsharpness 100%, game 4\.0 ms(, graphics [\d.]+ ms)?\n[\d.]+M triangles, \d+ draws$/)
    await page.keyboard.press('KeyP')
    assert.match(await page.textContent('#sums'), /5020 ms4\.0 ms100%/)
    const before = await page.evaluate(() => lauftal.meter.summary())
    assert.ok(before[0].draws > 3 && before[0].mostDraws > before[0].draws * 2, 'the snow counts in every frame, the picture in the last')
    await second(200)
    assert.deepEqual(await page.evaluate(() => lauftal.meter.summary()), before, 'a pause does not count')
    await page.reload()
    await ready()
    assert.equal(await page.evaluate(() => lauftal.saved.meter), true)
  }),
  () => visit('turning the phone', async (page) => {
    await dropIn(page)
    const look = () => page.evaluate(() => {
      const c = document.getElementById('view'), b = c.getBoundingClientRect(), { drawn, main, chain } = lauftal.stage
      return { drawn, all: [main.width, main.height], shown: [b.width, b.height, b.left, b.top].map(Math.round), style: c.style.transform, view: [...lauftal.stage.renderer.getContext().getParameter(2978)], glow: chain.every((t) => t.viewport.z <= t.width && t.viewport.w <= t.height && t.viewport.z >= 1), pace: [lauftal.pace.pixels, lauftal.pace.least, lauftal.pace.most], size: [innerWidth, innerHeight] }
    })
    // The page is small: all of it fits into what Low may draw, so there is nothing to make coarser.
    let v = await look()
    assert.deepEqual(v.pace, [129600, 129600, 129600])
    assert.deepEqual(v.drawn, [480, 270])
    // A coarser picture still fills the whole canvas, and the canvas the page. (Scaling the canvas
    // instead made it flash: that and the new picture don't always arrive together.)
    for (const [width, height] of [[900, 700], [700, 900], [480, 270]]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction(([w, h]) => lauftal.stage.main.width === w && lauftal.stage.main.height === h, [width, height], { timeout: 5000 })
      for (const pixels of [2e5, 3e5, 1e9]) {
        await page.evaluate((n) => (lauftal.stage.sharpen(innerWidth, innerHeight, n), lauftal.tick(1 / 60)), pixels)
        v = await look()
        assert.ok(v.drawn[0] * v.drawn[1] <= Math.min(pixels, width * height) * 1.01 && v.glow, JSON.stringify(v))
        assert.deepEqual([v.shown, v.style], [[...v.size, 0, 0], ''])
        assert.deepEqual(v.view, [0, 0, ...v.all])
      }
    }
  }),
  () => visit('turning the phone: the ground further off', async (page) => {
    await dropIn(page)
    await page.evaluate(() => {
      const { chunks, wide } = lauftal.terrain, gather = chunks.gather
      window.gathers = 0
      chunks.gather = function (...a) {
        // The panorama has a list of its own.
        if (a.at(-1) === wide.out) window.gathers++
        return gather.apply(this, a)
      }
    })
    const turn = async (width, height) => {
      await page.setViewportSize({ width, height })
      await page.waitForFunction((a) => lauftal.stage.camera.aspect === a, width / height, { timeout: 5000 })
    }
    await turn(390, 844)
    for (const s of [26, 1400, 2770]) {
      await page.evaluate((s) => {
        lauftal.dropIn(lauftal.world.runs[0], s)
        lauftal.tick(1 / 60)
        // From here on the camera stays where it is.
        lauftal.act.pause()
      }, s)
      const count = {}
      for (const [width, height] of [[844, 390], [390, 844]]) {
        await turn(width, height)
        const v = await page.evaluate(() => {
          const { terrain, stage, tick } = lauftal, { out, g } = terrain.wide
          const list = () => [out.v.slice(0, out.corners * 3), out.index.slice(0, out.count)].map(String).join()
          window.gathers = 0
          tick(1 / 60)
          const now = list(), drawn = g.drawRange.count, first = window.gathers
          terrain.look(stage.camera)
          const second = window.gathers
          terrain.seen.at.x = 1e9
          terrain.look(stage.camera)
          return { same: list() === now, drawn, fresh: out.count, first, second }
        })
        const where = `${s} m, ${width} x ${height}: ${JSON.stringify(v)}`
        assert.ok(v.same && v.drawn === v.fresh, 'the ground that shows now, ' + where)
        assert.deepEqual([v.first, v.second], [1, 1], 'found once, and not again while nothing changes, ' + where)
        count[width] = v.fresh
      }
      assert.ok(count[844] > count[390], `a wide picture shows more ground, ${s} m: ${JSON.stringify(count)}`)
      await page.evaluate(() => lauftal.act.pause())
    }
  }),
  ...['{"bells":null,"best":null,"score":"abc","outfit":"constructor"}', '{oops'].map((save) => () => visit('damaged save ' + save, async (page) => {
    await page.click('#openmap')
    assert.ok(await page.isVisible('#map'))
    assert.equal(await page.evaluate(() => lauftal.saved.score), 0)
  }, { save })),
]
// Two at a time: with more, memory runs out.
await Promise.all([0, 1].map(async () => {
  while (tests.length) await tests.shift()()
}))
await browser.close()
server.close()
if (!process.exitCode) console.log('Browser: all checks passed')
