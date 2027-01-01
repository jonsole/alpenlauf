// The game in a real browser: does it start, can you ski, pause and come back, and does it survive
// damaged saves? It needs Playwright, which is not part of the repository:
//   npm install --no-save playwright@1.63.0 && npx playwright install chromium
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { start } from '../dist/src/look.js'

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
async function visit(name, test, { save, expect, draw, designer, before, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 480, height: 270 }, ...options }), page = await context.newPage(), wrong = []
  page.on('crash', () => wrong.push('the page crashed'))
  page.on('pageerror', (e) => wrong.push(e.message))
  page.on('console', (m) => (m.type() === 'error' || /GL_INVALID/.test(m.text())) && !/favicon/.test(m.location().url) && !expect?.test(m.text()) && wrong.push(m.text()))
  if (designer === false) await page.route((u) => u.pathname === '/', async (r) => {
    const got = await r.fetch()
    await r.fulfill({ response: got, body: (await got.text()).replace('name="designer" content="on"', 'name="designer" content="off"') })
  })
  if (!draw) await page.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype, real = {}
    for (const n of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'clear']) {
      real[n] = gl[n]
      gl[n] = () => {}
    }
    window.drawFromNowOn = () => Object.assign(gl, real) // when loading needn't be drawn
  })
  if (save !== undefined) await page.addInitScript((s) => sessionStorage.seen || ((sessionStorage.seen = 1), localStorage.setItem('lauftal', s)), save)
  if (before) await page.addInitScript(before)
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
// Looked at by the clock: a test beside it that draws can hold up the frames for a while.
const dropIn = async (page, press = 'click') => {
  await page[press]('#go')
  await page.waitForFunction(() => lauftal.mode === 'ski', null, { timeout: 60000, polling: 100 })
}
// The graphics are a page of the settings, and those a page of the menu.
const graphics = async (page) => {
  if (await page.isVisible('#tune2')) await page.click('#tune2')
  await page.click('[data-tab=picture]')
}
const run = (page, frames) => page.evaluate((n) => {
  for (let i = 0; i < n; i++) lauftal.tick(1 / 60, i === n - 1)
}, frames)

const tests = [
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
  () => visit('the skis make themselves heard', async (page) => {
    const heard = await page.evaluate(async () => {
      const { Sound } = await import('./src/audio.js'), { SNOW } = await import('./src/world.js'), out = {}
      // Two seconds of a turn to the right on this snow: how loud it is, and how much that goes up and down.
      const turn = async (type, wear = 0) => {
        const rate = 44100, long = 2.5, ac = new OfflineAudioContext(2, rate * long, rate), s = new Sound()
        s.build(ac)
        for (let t = 0.02, k = 0; t < long - 0.1; t += 0.08, k++) ac.suspend(t).then(() => {
          const way = k * 0.064
          s.update({ x: 9.6, z: 13, vx: 18 * Math.sin(way), vy: 0, vz: -18 * Math.cos(way), speed: 18, edge: 0.95, slip: 0.2, brake: 0, load: 1, sink: 0, snow: { type, ...SNOW[type] } }, 'ski', 3, wear)
          ac.resume()
        })
        const sound = await ac.startRendering(), [l, r] = [0, 1].map((c) => sound.getChannelData(c)), loud = []
        let most = 0, sides = [0, 0]
        // In steps of 8 ms, without the deep tones a phone can't play.
        for (let i = rate; i + 353 < l.length; i += 353) {
          let sum = 0
          for (let j = i; j < i + 353; j++) {
            sum += (l[j] - l[j - 4]) ** 2
            most = Math.max(most, Math.abs(l[j]), Math.abs(r[j]))
            sides = [sides[0] + l[j] ** 2, sides[1] + r[j] ** 2]
          }
          loud.push(Math.sqrt(sum / 353))
        }
        const mean = loud.reduce((a, b) => a + b) / loud.length, sorted = [...loud].sort((a, b) => a - b), part = (k) => sorted[Math.floor(k * (sorted.length - 1))]
        return { mean, most, spike: part(0.98) / part(0.5), left: sides[0] / sides[1], beat: Math.sqrt(loud.reduce((a, b) => a + (b - mean) ** 2, 0) / loud.length) / mean }
      }
      for (const type of Object.keys(SNOW)) out[type] = await turn(type)
      out.worn = await turn('corduroy', 0.9)
      return out
    })
    console.log('     beat and spikes', Object.entries(heard).map(([k, v]) => k + ' ' + v.beat.toFixed(2) + '/' + v.spike.toFixed(2)).join(', '))
    const say = JSON.stringify(heard)
    for (const v of Object.values(heard)) assert.ok(v.mean > 1e-4 && v.most < 0.98 && v.left > 1.05, say)
    // To be heard on ice, but only just: strong chatter soon gets on your nerves.
    assert.ok(heard.ice.beat > heard.corduroy.beat * 1.35, say)
    for (const v of Object.values(heard)) assert.ok(v.beat < 0.24, say)
    assert.ok(heard.ice.mean > heard.powder.mean * 3, say)
    // It shudders. Single loud knocks out of the quiet are a rattle.
    for (const v of Object.values(heard)) assert.ok(v.spike < 1.65, say)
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
    await graphics(page)
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click('#pause [data-tier=medium]')])
    assert.match(page.url(), /graphics=medium/)
    await ready()
    assert.equal(await page.getAttribute('#pause [data-tier=medium]', 'aria-pressed'), 'true')
    await page.click('#own summary')
    await page.click('[data-part=air][data-level=low]')
    await Promise.all([page.waitForNavigation({ timeout: 20000 }), page.click('#useown')])
    await ready()
    assert.match(page.url(), /graphics=medium&own=air\.low/)
    assert.equal(await page.evaluate(() => lauftal.stage.quality.flakes), 5000)
  }),
  () => visit('a run to the bottom, three times', async (page) => {
    await dropIn(page)
    for (const [t, says] of [[100, /1:40\.0/], [59.97, /1:00\.0.*0:40\.0 faster/s], [230, /3:50\.0.*Best 1:00\.0.*bronze is 0:01\.9 away/s]]) {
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
  () => visit('small things around the game', async (page) => {
    // Set back close to the village, before the finish: arriving still counts.
    await dropIn(page)
    const got = await page.evaluate(async () => {
      const L = lauftal, fade = () => new Promise((r) => setTimeout(r, 500))
      L.place(20, -230, Math.PI)
      L.p.safe = { x: 0, z: -170, yaw: Math.PI }
      L.act.reset()
      await fade()
      const near = Math.hypot(L.p.x, L.p.z + 170) < 5
      L.p.vz = 12
      for (let i = 0; i < 240; i++) L.tick(1 / 60, false)
      const result = document.getElementById('result').classList.contains('on')
      // In the village you face the lifts, and still do after going back to the last safe spot.
      L.home()
      const turned = [L.p.yaw, L.p.safe.yaw]
      // Behind the map, the keys leave the day and the weather alone.
      const before = [L.weather.time, L.saved.weather, L.saved.meter].join()
      L.act.map()
      for (const code of ['KeyT', 'KeyN', 'KeyF']) dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }))
      const same = [L.weather.time, L.saved.weather, L.saved.meter].join() === before
      L.act.map()
      // Only the main button of the mouse looks round.
      const view = document.getElementById('view'), down = (button) => view.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', button, pointerId: 1 }))
      try { down(2) } catch {}
      const right = L.input.drag.mouse
      L.board(L.world.lines[0])
      const camera = getComputedStyle(document.getElementById('viewbtn')).display
      return { near, result, turned, same, right, camera }
    })
    assert.deepEqual(got, { near: true, result: true, turned: [Math.PI, Math.PI], same: true, right: null, camera: 'none' })
    assert.equal(await page.getAttribute('a[href="credits.html"]', 'target'), '_blank')
  }),
  () => visit('keys, thumbs and looking round', async (page) => {
    await dropIn(page)
    const got = await page.evaluate(() => {
      const L = lauftal, I = L.input, key = (type, code) => dispatchEvent(new KeyboardEvent(type, { code, bubbles: true })), out = {}
      // Two keys for the same thing: one let go of leaves the other.
      key('keydown', 'KeyA'), key('keydown', 'ArrowLeft'), key('keyup', 'ArrowLeft')
      out.steer = I.read(0).steer
      key('keyup', 'KeyA')
      // A pause with Space held is no jump.
      L.place(0, -140, 0)
      key('keydown', 'Space')
      for (let i = 0; i < 20; i++) L.tick(1 / 60, false)
      out.crouched = L.p.crouch > 0.5
      L.act.pause(), L.act.pause()
      L.tick(1 / 60, false)
      out.after = L.p.crouch
      // A worn stick doesn't take the steering away from the keys.
      const pads = navigator.getGamepads
      navigator.getGamepads = () => [{ connected: true, mapping: 'standard', buttons: [], axes: [0.3, 0, 0, 0] }]
      key('keydown', 'KeyA')
      out.worn = I.read(0).steer
      key('keyup', 'KeyA')
      out.stick = I.read(0).steer > 0.2
      // A stick or trigger held through a pause does nothing until it is let go of.
      const axes = [0.8, 0, 0, 0], buttons = Array.from({ length: 10 }, () => ({ value: 0 }))
      buttons[7].value = 1
      navigator.getGamepads = () => [{ connected: true, mapping: 'standard', buttons, axes }]
      const now = () => { const { steer, tuck } = I.read(0); return [+(steer > 0.5), tuck] }
      out.held = [now()]
      L.act.pause(), L.act.pause()
      out.held.push(now())
      axes[0] = buttons[7].value = 0
      out.held.push(now())
      axes[0] = 0.8, buttons[7].value = 1
      out.held.push(now())
      navigator.getGamepads = pads
      // Set back on your feet, you look ahead.
      I.look.x = 3
      L.place(L.p.x, L.p.z, 0)
      out.look = I.look.x
      // What only shows something lets a thumb or the mouse through.
      out.through = ['place', 'dial', 'score'].map((id) => getComputedStyle(document.getElementById(id)).pointerEvents)
      out.cover = getComputedStyle(document.getElementById('cover')).pointerEvents
      // A finger on a laptop's screen brings the buttons for thumbs.
      const pads2 = () => getComputedStyle(document.getElementById('pads')).display
      out.pads = [pads2()]
      document.getElementById('view').dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', pointerId: 5, bubbles: true }))
      out.pads.push(pads2())
      // On a chair the others stay in their seats.
      const line = L.world.lines.find((l) => l.kind === 'chair_lift')
      L.board(line)
      L.tick(1 / 60, false)
      return out
    })
    assert.deepEqual(got, { steer: -1, crouched: true, after: 0, worn: -1, stick: true, held: [[1, 1], [0, 0], [0, 0], [1, 1]], look: 0, through: Array(3).fill('none'), cover: 'none', pads: ['none', 'block'] })
  }),
  () => visit('a page from before an update', async (page, ready) => {
    await page.route('**/src/main.js', (r) => r.fulfill({ status: 404 }))
    await page.goto(home)
    // It asks for the page once more by itself, then says what is wrong.
    await page.waitForFunction(() => document.body.classList.contains('failed'), null, { timeout: 30000 })
    assert.match(page.url(), /graphics=low.*fresh=/)
    await page.unroute('**/src/main.js')
    await page.click('#retry')
    await ready()
  }, { expect: /404/ }),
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
  () => visit('the mountains are the start page, and settings are a tap away', async (page) => {
    const now = () => page.evaluate(() => ({ top: document.getElementById('topname').textContent, runs: document.getElementById('ways').textContent, way: document.getElementById('wayname').textContent, go: document.getElementById('go').textContent, down: [...document.querySelectorAll('#peaks [aria-pressed=true]')].map((b) => b.dataset.id).join() }))
    assert.deepEqual(await now(), { top: 'Silberspitze', runs: '1234', way: 'Kaiserabfahrt', go: 'Drop in', down: 'silber' })
    // By its button, with the arrows and with a swipe, all the way round.
    await page.click('#peaks [data-id=wild]')
    assert.equal((await now()).top, 'Wildhorn')
    await page.keyboard.press('ArrowRight')
    assert.deepEqual(await now(), { top: 'Lauftal', runs: '', way: 'Gasselhöhe Weltcup', go: 'Start here', down: 'village' })
    assert.ok(await page.isHidden('#way'))
    await page.mouse.move(400, 90)
    await page.mouse.down()
    await page.mouse.move(240, 95, { steps: 4 })
    await page.mouse.up()
    assert.equal((await now()).top, 'Falkenkogel')
    // Your skier stands there, and another run is shown from above.
    await run(page, 90)
    const seen = () => page.evaluate(() => ({ mesh: lauftal.skier.mesh.visible, far: Math.hypot(lauftal.stage.camera.position.x - lauftal.eye.aim.x, lauftal.stage.camera.position.z - lauftal.eye.aim.z) }))
    const stood = await seen()
    assert.ok(stood.mesh && stood.far < 9, JSON.stringify(stood))
    await page.click('#ways [data-n="7"]')
    await run(page, 5)
    assert.ok(!(await seen()).mesh)
    // The settings, from here too. One tap picks, and the page behind shows it.
    await page.click('#tune')
    await page.click('[data-to=golden]')
    await page.click('[data-to=storm]')
    assert.deepEqual(await page.evaluate(() => [lauftal.weather.time, lauftal.weather.kind, lauftal.saved.time, lauftal.saved.weather, document.querySelectorAll('[data-set=time] [aria-pressed=true]').length]), ['golden', 'storm', 'golden', 'storm', 1])
    await page.click('[data-tab=play]')
    const sound = await page.evaluate(() => lauftal.saved.sound)
    await page.click(`[data-set=sound] [data-to=${!sound}]`)
    await page.click('[data-set=view] [data-to=wide]')
    assert.deepEqual(await page.evaluate(() => [lauftal.saved.sound, lauftal.eye.view]), [!sound, 'wide'])
    await page.keyboard.press('Escape')
    assert.deepEqual(await page.evaluate(() => [document.getElementById('pause').open, lauftal.mode]), [false, 'lobby'])
    await dropIn(page)
    assert.equal(await page.evaluate(() => lauftal.attempt.run.name), 'Falkensturz')
    await page.keyboard.press('KeyP')
    await page.click('#tune2')
    await page.keyboard.press('Escape')
    assert.ok(await page.isVisible('#menu') && await page.isHidden('#settings'), 'back to the menu first')
    await page.click('#quit')
    await run(page, 3)
    assert.deepEqual(await now(), { top: 'Falkenkogel', runs: '567', way: 'Falkensturz', go: 'Drop in', down: 'falken' })
    await page.click('#peaks [data-id=village]')
    await dropIn(page)
    assert.equal(await page.evaluate(() => lauftal.attempt), null)
  }),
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
    await page.waitForFunction(() => !window.old, null, { timeout: 60000, polling: 100 })
    await ready()
    const after = await page.evaluate(() => [lauftal.mode, lauftal.p.x, lauftal.p.z, lauftal.session.points])
    assert.equal(after[0], 'ski')
    assert.ok(Math.hypot(after[1] - before[0], after[2] - before[1]) < 3, 'the same place')
    assert.equal(after[3], 321)
  }, { draw: true }),
  () => visit('lost twice in a row, it comes back with less', async (page, ready) => {
    await page.goto(home.replace('graphics=low', 'graphics=medium'))
    await ready()
    assert.equal(await page.evaluate(() => lauftal.stage.quality.lite), undefined)
    for (const lite of [undefined, true]) {
      await page.evaluate(() => {
        window.old = true
        lauftal.stage.renderer.getContext().getExtension('WEBGL_lose_context').loseContext()
      })
      await page.waitForFunction(() => !window.old, null, { timeout: 60000, polling: 100 })
      await ready()
      assert.equal(await page.evaluate(() => lauftal.stage.quality.lite), lite)
    }
    assert.ok(await page.evaluate(() => asked.at(-1).powerPreference === undefined), 'whichever graphics card the browser likes')
    assert.equal(await page.evaluate(() => new URL(location.href).searchParams.get('graphics')), 'medium', 'what was picked stays')
   }, { before: () => {
    window.asked = []
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ask) {
      if (kind === 'webgl2' && this.id === 'view') window.asked.push({ ...ask })
      return get.call(this, kind, ask)
    }
  } }),
  () => visit('a browser that holds back the graphics is asked again', async (page) => {
    assert.ok((await page.evaluate(() => window.refused)) >= 4)
    assert.ok(await page.evaluate(() => window.said.includes('Waiting for the graphics chip')))
  }, { before: () => {
    window.refused = 0
    window.said = []
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...more) {
      if (kind !== 'webgl2' || window.refused >= 4) return get.call(this, kind, ...more)
      window.refused++
      setTimeout(() => window.said.push(document.getElementById('loading').textContent), 20)
      return null
    }
  } }),
  () => visit('other graphics while on a lift', async (page, ready) => {
    await page.evaluate(() => {
      window.old = true
      lauftal.board(lauftal.world.lines[0])
      for (let i = 0; i < 300; i++) lauftal.tick(1 / 30, false)
    })
    const before = await page.evaluate(() => [lauftal.p.x, lauftal.p.z])
    await page.keyboard.press('KeyP')
    await page.evaluate(() => document.querySelector('[data-tier=medium]').click())
    await page.waitForFunction(() => !window.old, null, { timeout: 60000, polling: 100 })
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
      const kept = JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => localStorage[k].includes('"best"')))).best[run.n]
      const shown = document.getElementById('result')
      return { kept, on: shown.classList.contains('on'), says: shown.textContent, beforeStep, afterStep, firstTime, improvedTime, firstDown, secondDown }
    })
    assert.equal(totals.beforeStep, 0)
    assert.equal(totals.afterStep, 1 / 120)
    assert.equal(totals.firstTime, 59.94)
    assert.equal(totals.improvedTime, 59.92)
    assert.equal(totals.kept, 59.92, 'the best time is saved')
    assert.ok(totals.on && /Falkensturz/.test(totals.says) && /gold|silver|bronze|best/i.test(totals.says), totals.says)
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
  () => visit('trails on the map, tricks and fades', async (page) => {
    await dropIn(page)
    const got = await page.evaluate(async () => {
      const L = lauftal, W = L.world, out = {}, key = (code) => dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true })), open = () => [...document.querySelectorAll('dialog[open]')].map((d) => d.id)
      const wait = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 30)) }
      const dark = () => document.getElementById('fade').classList.contains('on')
      const list = () => [...document.querySelectorAll('#list [data-way]')]
      key('KeyM')
      out.rows = list().length === W.trails.length + W.links.length
      out.first = list()[0].textContent
      out.tally = document.getElementById('tally').textContent
      out.went = []
      // Every one of them puts you on it, at its start.
      for (let i = 0; i < W.trails.length + W.links.length; i += 5) {
        if (!open().length) key('KeyM')
        const t = [...W.trails, ...W.links][i]
        list()[i].click()
        // While the picture is dark, nothing opens and nothing closes behind your back.
        await wait(() => !dark())
        out.went.push(!open().length && Math.hypot(L.p.x - t.pts[0].x, L.p.z - t.pts[0].z) < 12 && !L.attempt)
      }
      L.act.reset()
      key('KeyP'), key('KeyM')
      out.fading = [dark(), open()]
      await wait(() => !dark())
      key('KeyP')
      out.later = open()
      key('KeyP')
      // A fall says what it cost.
      L.emit('fall', { hit: 8, lost: 1450 })
      out.lost = document.getElementById('trick').textContent
      return out
    })
    assert.ok(got.rows)
    assert.match(got.first, /Wichtelweg.*down, from Panorama/)
    assert.match(got.tally, /^\d+\/12Runs\d+\/7Trails\d+\/9Traverses\d+\/24Cowbells$/)
    assert.deepEqual(got.went, [true, true, true, true])
    assert.deepEqual(got.fading, [true, []])
    assert.deepEqual(got.later, ['pause'])
    assert.match(got.lost, /1,450 points lost/)
  }),
  () => visit('graphics settings one by one', async (page, ready) => {
    const pressed = () => page.$$eval('#parts [aria-pressed=true]', (all) => Object.fromEntries(all.map((b) => [b.dataset.part, b.dataset.level])))
    const again = async (id) => {
      await Promise.all([page.waitForEvent('domcontentloaded'), page.click(id)])
      await ready()
    }
    const parts = ['sharp', 'smooth', 'shadows', 'ground', 'trees', 'air', 'cloth']
    await dropIn(page)
    await run(page, 40)
    await page.keyboard.press('KeyP')
    const x = await page.evaluate(() => lauftal.p.x)
    await graphics(page)
    assert.ok(await page.isHidden('#parts'))
    await page.click('#own summary')
    assert.deepEqual(await pressed(), { ...Object.fromEntries(parts.map((k) => [k, 'low'])), cloth: 'medium' })
    assert.ok(await page.isHidden('#useown') && await page.isHidden('#dropown'))
    // Picked and put back: nothing to use.
    await page.click('[data-part=trees][data-level=high]')
    assert.ok(await page.isVisible('#useown'))
    await page.click('[data-part=trees][data-level=low]')
    assert.ok(await page.isHidden('#useown'))
    // Everything on High, on top of Low.
    for (const k of parts) await page.click(`[data-part=${k}][data-level=high]`)
    await again('#useown')
    assert.ok(await page.isVisible('#parts') && await page.isVisible('#dropown') && await page.isHidden('#useown'))
    assert.deepEqual(await pressed(), Object.fromEntries(parts.map((k) => [k, 'high'])))
    assert.equal(await page.textContent('#changed'), '7 changed')
    assert.equal(await page.getAttribute('#pause [data-tier=low]', 'aria-pressed'), 'true')
    const now = await page.evaluate(() => {
      const { stage, p } = lauftal, { quality: q } = stage
      return { x: p.x, lite: q.lite, samples: stage.main.samples, grid: q.grid, trees: q.trees, flakes: q.flakes, shadow: q.close[0] }
    })
    assert.deepEqual(now, { x, lite: true, samples: 4, grid: 192, trees: [66, 180, 440, 1400], flakes: 20000, shadow: 2048 })
    await page.click('#resume2')
    await run(page, 60)
    await page.keyboard.press('KeyP')
    await graphics(page)
    // Another level starts afresh.
    await again('#pause [data-tier=high]')
    assert.equal(await page.textContent('#changed'), '')
    // Everything on Low, on top of High.
    if (await page.isHidden('#parts')) await page.click('#own summary')
    for (const k of parts) await page.click(`[data-part=${k}][data-level=low]`)
    await again('#useown')
    await page.click('#resume2')
    await run(page, 60)
    assert.deepEqual(await page.evaluate(() => [lauftal.stage.quality.grid, lauftal.stage.main.samples, !!lauftal.stage.quality.lite]), [64, 0, false])
    await page.keyboard.press('KeyP')
    await graphics(page)
    await again('#dropown')
    assert.equal(await page.evaluate(() => lauftal.stage.quality.grid), 192)
    assert.equal(await page.evaluate(() => lauftal.stage.renderer.getContext().getError()), 0)
  }),
  () => visit('graphics changes preserve an active run and lift ride', async (page, ready) => {
    const changeGraphics = async (tier) => {
      await graphics(page)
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

    await page.click('#resume2')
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
  () => visit('lamps far off by day are left out', async (page) => {
    await dropIn(page)
    const all = await page.evaluate(() => {
      const { stage, world, weather, tick, dropIn } = lauftal, r = stage.renderer, { camera } = stage, gl = r.getContext(), out = []
      let lights
      stage.scene.traverse((o) => { if (o.isPoints && o.geometry.attributes.aLook && !o.material.uniforms.uWho) lights = o })
      const g = lights.geometry, some = g.index, every = some.clone(), N = g.attributes.position.count
      every.array = Uint16Array.from({ length: N }, (_, i) => i)
      const T = stage.main.constructor, target = new T(480, 270), look = (index, n) => {
        const was = lights.visible, px = new Uint8Array(480 * 270 * 4)
        g.setIndex(index)
        g.setDrawRange(0, n)
        lights.visible = n > 0
        r.setRenderTarget(target)
        r.setClearColor(0, 0)
        r.clear()
        if (n) r.render(lights, camera)
        gl.readPixels(0, 0, 480, 270, gl.RGBA, gl.UNSIGNED_BYTE, px)
        r.setRenderTarget(null)
        lights.visible = was
        return px
      }
      const check = (time, run, d) => {
        weather.time = time
        weather.hurry()
        dropIn(run, d)
        for (let i = 0; i < 20; i++) tick(1 / 60, false)
        const n = g.drawRange.count, a = look(some, n), b = look(every, N)
        g.setIndex(some)
        g.setDrawRange(0, n)
        out.push({ time, run: run.name, d: Math.round(d), n, N, shown: lights.visible, lit: b.reduce((s, v) => s + (v > 0), 0), wrong: a.reduce((s, v, i) => s + (v !== b[i]), 0) })
      }
      for (const run of world.runs.slice(0, 6)) for (const part of [0.05, 0.5, 0.97]) check('midday', run, run.length * part)
      check('moon', world.runs[0], 900)
      check('midday', world.runs[0], 900)
      target.dispose()
      return out
    })
    const say = JSON.stringify(all), day = all.filter((v) => v.time === 'midday'), [night] = all.filter((v) => v.time === 'moon')
    assert.ok(all.every((v) => v.wrong === 0 && v.shown === v.n > 0), 'a lamp is missing: ' + say)
    assert.ok(day.some((v) => v.lit > 0) && day.reduce((s, v) => s + v.n, 0) < day.length * night.N * 0.3, say)
    assert.ok(night.n === night.N && night.lit > 0, say)
    console.log(`     by day ${Math.round(day.reduce((s, v) => s + v.n, 0) / day.length)} of ${night.N} lamps, at most ${Math.max(...day.map((v) => v.n))}`)
  }, { draw: true }),
  () => visit('hidden points draw nothing', async (page) => {
    // The game's own vertex shaders, with every pixel they cover white: a big point that is to be
    // hidden (the 1st, 2nd, ...) and one in plain sight (the last), alone and together.
    const seen = await page.evaluate(async () => {
      const T = await import('three'), { renderer, scene } = lauftal.stage, N = 512, points = [], out = {}
      scene.traverse((m) => m.isPoints && points.push(m))
      const pixel = (2 * Math.tan(Math.PI / 6)) / N, camera = new T.PerspectiveCamera(60, 1, 0.1, 5000), target = new T.WebGLRenderTarget(N, N), rgba = new Uint8Array(N * N * 4)
      camera.updateMatrixWorld()
      const look = (name, is, at, attribute, values, uniforms) => {
        const { material } = points.find(is), g = new T.BufferGeometry(), all = new T.Scene(), n = at.length
        g.setAttribute('position', new T.Float32BufferAttribute(at.flat(), 3))
        g.setAttribute(attribute, new T.Float32BufferAttribute(values.flat(), values[0].length))
        const own = { uPixel: pixel, uTime: 0, uWind: new T.Vector3(), ...uniforms }
        const mesh = new T.Points(g, new T.ShaderMaterial({
          uniforms: { ...material.uniforms, ...Object.fromEntries(Object.entries(own).map(([k, value]) => [k, { value }])) },
          vertexShader: material.vertexShader, fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }', depthWrite: false, blending: T.NoBlending,
        }))
        mesh.frustumCulled = false
        all.add(mesh)
        const count = (from, some) => {
          g.setDrawRange(from, some)
          renderer.setRenderTarget(target)
          renderer.setClearColor(0, 1)
          renderer.clear()
          renderer.render(all, camera)
          renderer.readRenderTargetPixels(target, 0, 0, N, N, rgba)
          return rgba.reduce((sum, v, i) => sum + (i % 4 === 0 && v > 127), 0)
        }
        out[name] = { hidden: at.slice(1).map((_, i) => count(i, 1)), shown: count(n - 1, 1), all: count(0, n) }
      }
      const behind = [0, 0, 10], ahead = [0, 0, -10], has = (m, a) => !!m.geometry.attributes[a]
      // A cloud and a grain that are over, and a live cloud too close to the eye.
      look('powder', (m) => m.material.uniforms.uWho, [behind, behind, behind, ahead], 'aLook', [[2, 0, 0, 0.5], [2, 0, 1, 0.5], [2, 0.45, 0, 0.5], [0.9, 0.45, 0, 0.5]], { uWho: new T.Vector3(0, 0, -6) })
      // More flakes than fall in this weather.
      look('flakes', (m) => has(m, 'seed'), [behind, ahead], 'seed', [[0, 0, -1.5 / 26, 0.9], [0, 0, -1.5 / 26, 0.3]], { uSnowfall: 0.5, uDrift: new T.Vector3() })
      // Smoke that is only just leaving the chimney.
      look('smoke', (m) => has(m, 'aSeed'), [behind, [0, -5, -30]], 'aSeed', [[0, 0], [0.3, 0]])
      // Far lamps by day.
      look('lamps', (m) => has(m, 'aLook') && !m.material.uniforms.uWho, [[0, 0, -100], ahead], 'aLook', [[1, 1, 1, 80], [1, 1, 1, 0.5]], { uNight: 0 })
      renderer.setRenderTarget(null)
      return out
    })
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
    assert.match(await page.textContent('#now'), /^50 fps, slowest 20 ms\nsharpness 100%, game 4\.0 ms(, graphics [\d.]+ ms)?\n[\d.]+M triangles, \d+ draws\nclothes: none that move$/)
    await page.keyboard.press('KeyP')
    await graphics(page)
    assert.match(await page.textContent('#sums'), /5020 ms4\.0 ms100%/)
    const before = await page.evaluate(() => lauftal.meter.summary())
    assert.ok(before[0].draws > 1 && before[0].mostDraws > before[0].draws * 2, 'the snow counts in every frame, the picture in the last: ' + JSON.stringify(before[0]))
    await second(200)
    assert.deepEqual(await page.evaluate(() => lauftal.meter.summary()), before, 'a pause does not count')
    await page.reload()
    await ready()
    assert.equal(await page.evaluate(() => lauftal.saved.meter), true)
  }),
  () => visit('tracks are still there when you come back', async (page) => {
    const got = await page.evaluate(async () => {
      const { Deform } = await import('./src/deform.js'), { renderer } = lauftal.stage, gl = renderer.getContext(), P = 512
      const d = new Deform(renderer, { dig: P }), read = (map) => {
        const out = new Float32Array(map.pixels * map.pixels * 4)
        renderer.setRenderTarget(map.target)
        gl.readPixels(0, 0, map.pixels, map.pixels, gl.RGBA, gl.FLOAT, out)
        renderer.setRenderTarget(null)
        return out
      }
      const compare = (a, b) => {
        let marked = 0, worst = 0, sum = 0
        for (let i = 0; i < a.length; i += 4) { // how deep it is
          const e = Math.abs(a[i] - b[i])
          if (a[i] > 0.001) marked++
          worst = Math.max(worst, e)
          sum += e * e
        }
        return { marked, worst, mean: Math.sqrt(sum / marked) }
      }
      const go = (x, z) => {
        d.centre(x, z)
        d.update(0, 1 / 60, x, z, 0, 0)
      }
      // A curve on a hard piste, all of it within the close map.
      go(100, 100)
      for (let i = 0; i < 60; i++) d.groove(92 + i / 4, 100 + 4 * Math.sin(i / 9), 92 + (i + 1) / 4, 100 + 4 * Math.sin((i + 1) / 9), 0.08, 0.02, 0.01, 1)
      go(100, 100)
      for (let i = 0; i < 5; i++) go(100, 100) // the wide map waits its turn
      const near = read(d.near), far = read(d.far)
      // Away, first bit by bit and then right across the mountain, and back.
      for (let x = 100; x < 160; x += 1.5) go(x, 100)
      const gone = compare(near, read(d.near))
      for (let x = 160; x > 100; x -= 1.5) go(x, 100)
      go(100, 100)
      const walked = compare(near, read(d.near))
      go(2000, -3000)
      go(100, 100)
      const jumped = [compare(near, read(d.near)), compare(far, read(d.far))]
      // Snow fills them meanwhile, and a groomer clears the piste.
      go(2000, -3000)
      d.update(0.03, 1 / 60, 2000, -3000, 0, 0)
      go(100, 100)
      const snowed = read(d.near).reduce((m, v, i) => (i % 4 ? m : Math.max(m, v)), 0)
      for (const t of [d.near.target, d.far.target, d.slump.target]) t.dispose()
      return { gone, walked, jumped, snowed, error: gl.getError() }
    })
    const text = JSON.stringify(got)
    assert.equal(got.error, 0)
    assert.ok(got.gone.worst > 0.015, text)
    // Straight pieces of up to a metre stand for the curve, so its edges may be a centimetre off.
    const [near, far] = got.jumped
    for (const back of [got.walked, near]) assert.ok(back.marked > 400 && back.mean < 0.0025 && back.worst < 0.012, text)
    assert.ok(far.marked > 5 && far.mean < 0.01, text)
    assert.ok(got.snowed < 0.001, text)
  }, { draw: true }),
  () => visit('powder closes behind you', async (page) => {
    // The same trench as when all of the patch is settled, with far less to draw and to copy.
    const all = await page.evaluate(async () => {
      const { Deform } = await import('./src/deform.js'), { renderer } = lauftal.stage, gl = renderer.getContext(), P = 1024
      const ski = (heading, v, secs, hz, whole) => {
        const d = new Deform(renderer, { dig: P }), { slump } = d, n = { draws: 0, copies: 0, copied: 0 }, { render } = renderer
        if (whole) slump.active.take = () => [[0, 0, slump.active.patch, slump.active.patch]]
        renderer.render = (o, c) => ((n.draws += o === slump.settle), render.call(renderer, o, c))
        gl.copyTexSubImage2D = (...a) => (n.copies++, (n.copied += a[6] * a[7]), WebGL2RenderingContext.prototype.copyTexSubImage2D.apply(gl, a))
        // Both rates follow the same line, over a border of the map.
        for (let i = 0, x = 44, z = 40, from = [x, z]; i < secs * 60; i++) {
          const a = heading(i / 60), vx = Math.cos(a) * v, vz = Math.sin(a) * v
          x += vx / 60
          z += vz / 60
          if ((i + 1) % (60 / hz)) continue
          d.centre(x, z)
          d.groove(...from, x, z, 0.3, 0.2, 0.05)
          d.update(0, 1 / hz, x, z, vx, vz)
          from = [x, z]
        }
        renderer.render = render
        delete gl.copyTexSubImage2D
        n.snow = new Float32Array(P * P * 4)
        renderer.setRenderTarget(d.near.target)
        gl.readPixels(0, 0, P, P, gl.RGBA, gl.FLOAT, n.snow)
        renderer.setRenderTarget(null)
        for (const t of [d.near.target, d.far.target, slump.target]) t.dispose()
        return n
      }
      const differ = ({ snow: a }, { snow: b }) => {
        const [hole, heap] = [0, 1].map((c) => {
          let most = 0, sum = 0, n = 0
          for (let i = c; i < a.length; i += 4) {
            const e = Math.abs(a[i] - b[i])
            most = Math.max(most, e)
            if (a[i] > 0.004 || b[i] > 0.004) n++, (sum += e * e)
          }
          return { most, mean: Math.sqrt(sum / n), n }
        })
        return { hole, heap }
      }
      return [['straight', () => 0, 20, 1.5], ['crossing', (t) => 0.4 + 2.3 * Math.sin(1.6 * t), 14, 3]].map(([name, ...line]) => {
        const [whole, wholeFast, slow, fast] = [ski(...line, 30, true), ski(...line, 60, true), ski(...line, 30), ski(...line, 60)], depth = whole.snow.reduce((m, v, i) => (i % 4 ? m : Math.max(m, v)), 0)
        const out = { name, depth, whole: differ(whole, slow), rate: differ(slow, fast), before: differ(whole, wholeFast), work: [whole, slow, fast] }
        for (const w of out.work) delete w.snow
        return out
      })
    })
    for (const { name, depth, whole, rate, before, work: [old, slow, fast] } of all) {
      const say = name + ' ' + JSON.stringify({ depth, whole, rate, before, old, slow, fast })
      assert.ok(depth > 0.15 && whole.hole.n > 4000, say)
      assert.ok(whole.hole.most < 0.002 && whole.hole.mean < 0.0002 && whole.heap.most < 0.002, 'another trench: ' + say)
      // 30 and 60 frames a second don't stamp the same grooves, so the trenches differ a little: as
      // much as when all of the patch is settled, and never more than a couple of centimetres.
      assert.ok(rate.hole.most < before.hole.most + 0.001 && rate.hole.mean < before.hole.mean + 0.0001 && rate.hole.most < 0.025, 'the frame rate shows: ' + say)
      for (const n of [slow, fast]) assert.ok(n.draws === old.draws && n.copied < old.copied * (name === 'straight' ? 0.3 : 0.45) && n.copies < old.draws * 3, 'too much work: ' + say)
    }
    // Dense snow keeps its walls, and costs nothing to settle.
    const dense = await page.evaluate(async () => {
      const { Deform } = await import('./src/deform.js'), { renderer } = lauftal.stage, d = new Deform(renderer, { dig: 1024 }), { render } = renderer
      let draws = 0
      renderer.render = (o, c) => ((draws += o === d.slump.settle), render.call(renderer, o, c))
      d.centre(8, 8)
      d.groove(6, 8, 10, 8, 0.2, 0.4, 0.05, 0, 0.5)
      for (let i = 0; i < 120; i++) d.update(0, 1 / 60, 8, 8, 0, 0)
      renderer.render = render
      const snow = new Float32Array(4), at = Math.round((8 / 32) * 1024)
      renderer.setRenderTarget(d.near.target)
      renderer.getContext().readPixels(at, at, 1, 1, 6408, 5126, snow)
      renderer.setRenderTarget(null)
      for (const t of [d.near.target, d.far.target, d.slump.target]) t.dispose()
      return { draws, depth: snow[0] }
    })
    assert.ok(dense.draws === 0 && dense.depth > 0.3, JSON.stringify(dense))
    // The map of tracks far off keeps one number for each place. It has to be the same one as with four.
    const wide = await page.evaluate(async () => {
      const { Map2 } = await import('./src/deform.js'), { RedFormat } = await import('three'), { renderer } = lauftal.stage, gl = renderer.getContext(), N = 1024
      const maps = [new Map2(renderer, 512, N), new Map2(renderer, 512, N, RedFormat)], out = [], bits = []
      const compare = (name) => {
        const [four, one] = maps.map((m) => {
          const all = new Float32Array(N * N * 4)
          renderer.setRenderTarget(m.target)
          bits.push([gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE, ...[gl.RED_BITS, gl.GREEN_BITS, gl.BLUE_BITS, gl.ALPHA_BITS].map((b) => gl.getParameter(b))].join(' '))
          gl.readPixels(0, 0, N, N, gl.RGBA, gl.FLOAT, all)
          return all.filter((_, i) => i % 4 === 0)
        })
        renderer.setRenderTarget(null)
        out.push({ name, tracks: four.filter((v) => v > 0).length, differ: four.filter((v, i) => v !== one[i]).length })
      }
      for (const m of maps) {
        m.centre(0, 0)
        for (let i = 0; i < 600; i++) {
          const at = (t) => [80 * Math.sin(0.025 * t), 60 * Math.sin(0.05 * t)], big = i % 9 === 0
          m.add(...at(i), ...at(i + 1), big ? 0.5 : 0.16, big ? 0.3 : 0.425, 0, 0, 1)
          if (i % 5 === 4) m.draw(0)
        }
        // Across the seam where the map wraps round.
        m.add(-3, 40, 3, 41, 0.3, 0.3, 0, 0, 1)
        m.draw(0)
      }
      compare('tracks')
      for (const m of maps) m.draw(0.009)
      compare('snowfall')
      for (const m of maps) m.centre(224, -224)
      compare('moved on')
      for (const m of maps) m.centre(-800, 900)
      compare('somewhere else')
      for (const m of maps) m.target.dispose()
      return { out, bits: [...new Set(bits)], error: gl.getError(), used: lauftal.stage.renderer && (await import('./src/terrain.js')).SNOW_DATA.uFarDig.value.format === RedFormat }
    })
    assert.ok(wide.out.every((o) => o.differ === 0) && wide.out[0].tracks > 1500 && wide.out[2].tracks < wide.out[1].tracks && wide.out[3].tracks === 0, JSON.stringify(wide))
    assert.ok(wide.error === 0 && wide.used, JSON.stringify(wide))
    assert.deepEqual(wide.bits, ['true 16 16 16 16', 'true 16 0 0 0'])
  }, { draw: true }),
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
  () => visit('shadows of the lifts', async (page) => {
    await dropIn(page)
    const all = await page.evaluate(async () => {
      const { Vector3, Matrix4 } = await import('three'), { lifts, stage, weather, world } = lauftal, cam = stage.near.camera, v = new Vector3(), m = new Matrix4(), out = { batches: 0, aside: 0, casting: 0, lost: 0, drawn: 0 }
      const corners = new Map(lifts.groups.map(({ parts }) => {
        // Each corner of the shape once.
        const p = parts.near.geometry.attributes.position, seen = new Map()
        for (let i = 0; i < p.count; i++) seen.set([p.getX(i), p.getY(i), p.getZ(i)].map((n) => n.toFixed(1)).join(), new Vector3().fromBufferAttribute(p, i))
        return [parts.near, [...seen.values()]]
      }))
      // What goes into the map of sharp shadows?
      const render = stage.render
      let list = []
      stage.render = function (meshes, camera) {
        if (camera === cam) list = [...meshes]
        return render.call(this, meshes, camera)
      }
      for (const time of ['morning', 'midday', 'golden']) {
        weather.time = time
        weather.hurry()
        for (const n of [0, 10, 11]) for (let s = 40; s < world.runs[n].length - 60; s += 90) {
          lauftal.dropIn(world.runs[n], s)
          lauftal.tick(1 / 30, true)
          for (const { parts: { near } } of lifts.groups) {
            if (!near.visible) continue
            out.batches++
            const falls = Array.from({ length: near.count }, (_, i) => i).some((i) => {
              near.getMatrixAt(i, m)
              return corners.get(near).some((c) => (v.copy(c).applyMatrix4(m).project(cam), Math.abs(v.x) < 1 && Math.abs(v.y) < 1))
            })
            out.casting += falls
            out.aside += near.userData.aside
            out.lost += falls && !list.includes(near)
            out.drawn += list.includes(near)
          }
        }
      }
      stage.render = render
      return out
    })
    const say = JSON.stringify(all)
    assert.equal(all.lost, 0, 'a shadow is missing: ' + say)
    assert.ok(all.casting > 5 && all.batches > 100 && all.drawn < all.batches / 2 && all.drawn === all.batches - all.aside, say)
    console.log('     lifts ' + say)
  }),
  () => visit('shadows of poles and towers', async (page) => {
    await dropIn(page)
    // What is left out is drawn into the map of sharp shadows all the same, by itself: not one dot may appear.
    const got = await page.evaluate(async () => {
      const { stage, weather, world } = lauftal, gl = stage.renderer.getContext(), wide = stage.casters.filter((c) => c.near && c.mesh.userData.patches), render = stage.render, out = { places: 0, lost: 0, seen: 0, drawn: 0, before: 0 }
      drawFromNowOn()
      let queries = []
      const count = (list, camera) => {
        const q = gl.createQuery(), was = list.map((c) => c.mesh.material)
        for (const c of list) c.mesh.material = c.near
        gl.beginQuery(gl.ANY_SAMPLES_PASSED, q)
        render.call(stage, list.map((c) => c.mesh), camera)
        gl.endQuery(gl.ANY_SAMPLES_PASSED)
        list.forEach((c, i) => (c.mesh.material = was[i]))
        return q
      }
      // Nothing else has to be drawn.
      stage.render = (meshes, camera) => {
        if (camera !== stage.near.camera) return
        const all = wide.filter((c) => c.mesh.visible), kept = all.filter((c) => meshes.includes(c.mesh))
        out.before += all.length
        out.drawn += kept.length
        queries = [count(all.filter((c) => !kept.includes(c)), camera), count(kept, camera)]
      }
      const answer = async (q) => {
        while (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) await new Promise((r) => setTimeout(r))
        return gl.getQueryParameter(q, gl.QUERY_RESULT)
      }
      for (const time of ['morning', 'golden']) {
        weather.time = time
        weather.hurry()
        for (const k of [0, 9, 11]) for (let s = 120; s < world.runs[k].length - 60; s += 250) {
          lauftal.dropIn(world.runs[k], s)
          lauftal.tick(1 / 30, true)
          gl.flush()
          out.places++
          out.lost += await answer(queries[0])
          out.seen += await answer(queries[1])
        }
      }
      stage.render = render
      return out
    })
    const say = JSON.stringify(got)
    assert.ok(got.lost === 0 && got.places > 30 && got.seen > 10, say)
    assert.ok(got.drawn < got.before * 0.7, say)
    console.log('     poles and towers ' + say)
  }),
  () => visit('only the powder in the air is sent', async (page) => {
    const got = await page.evaluate(async () => {
      const { Powder } = await import('./src/effects.js'), T = await import('three'), { stage } = lauftal, r = stage.renderer, gl = r.getContext(), N = 600
      drawFromNowOn()
      const d = new Powder({ scene: new T.Scene() }, N), full = d.mesh.geometry.clone(), cam = new T.PerspectiveCamera(60, 1, 0.1, 100), target = new T.WebGLRenderTarget(128, 128, { type: T.HalfFloatType })
      cam.position.set(0, 1, 9)
      cam.updateMatrixWorld()
      let bytes = 0
      gl.bufferSubData = (...a) => {
        bytes += (a[4] || a[2].length) * a[2].BYTES_PER_ELEMENT
        return WebGL2RenderingContext.prototype.bufferSubData.apply(gl, a)
      }
      const shot = (geometry) => {
        const own = d.mesh.geometry, a = new Float32Array(128 * 128 * 4)
        d.mesh.geometry = geometry
        r.setRenderTarget(target)
        r.clear()
        r.render(d.mesh, cam)
        gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.FLOAT, a)
        r.setRenderTarget(null)
        d.mesh.geometry = own
        return a
      }
      const out = { shots: 0, differ: 0, wrong: 0, lit: 0, bytes: 0, whole: 0, spans: 0 }
      let seed = 7
      const random = Math.random
      Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
      for (let i = 0; i < 400; i++) {
        // Bursts with pauses, so that it goes round, runs dry and starts again.
        if (i % 90 < 50) for (let k = 0; k < (i % 180 < 90 ? 2 : 7); k++) d.puff(Math.random() * 6 - 3, 1, Math.random() * 3, 0, 1, 0, 0.6, 0.5 + Math.random(), 0.5, k % 2)
        d.update(1 / 30, () => -9)
        if (i % 3 || !d.mesh.visible) continue // some steps aren't drawn
        bytes = 0
        const a = shot(d.mesh.geometry)
        out.bytes += bytes
        out.whole += N * 28
        const { start, count } = d.mesh.geometry.drawRange
        out.wrong += start < 0 || start + count > N
        out.spans += count < N
        for (const n of ['position', 'aLook']) {
          full.attributes[n].array.set(d.mesh.geometry.attributes[n].array)
          full.attributes[n].clearUpdateRanges()
          full.attributes[n].needsUpdate = true
        }
        full.setDrawRange(0, N)
        const b = shot(full)
        out.shots++
        out.lit += b.some((v) => v > 0.01)
        out.differ += a.some((v, i) => v !== b[i])
      }
      Math.random = random
      delete gl.bufferSubData
      return { ...out, error: gl.getError() }
    })
    const say = JSON.stringify(got)
    assert.ok(got.error === 0 && got.differ === 0 && got.wrong === 0 && got.shots > 60 && got.lit > 50 && got.spans > 20, say)
    assert.ok(got.bytes < got.whole * 0.8, say)
    console.log('     powder ' + say)
  }),
  () => visit('what only the loading needed is let go', async (page) => {
    const kept = await page.evaluate(() => ['glow', 'across', 'occlusion'].filter((k) => lauftal.world[k]))
    assert.deepEqual(kept, [])
  }),
  () => visit('pictures of trees: little around them, and nothing cut off', async (page) => {
    const seen = await page.evaluate(async () => {
      window.requestAnimationFrame = () => 0
      const T = await import('three'), { world, stage, forest, place, tick } = lauftal, run = world.runs[1], at = world.onRun(run, run.length / 2), r = stage.renderer
      place(at.x, at.z, Math.atan2(at.dx, -at.dz))
      for (let i = 0; i < 8; i++) tick(1 / 60, i > 6)
      const w = 900, h = 400, to = new T.WebGLRenderTarget(w, h, { type: T.FloatType }), data = new Float32Array(w * h * 4), scene = new T.Scene(), out = {}
      // How many screens full of pixels are worked out (`drawn` false) or really drawn, in outlines of this kind.
      const count = (grove, margin, drawn) => {
        const made = new Map()
        scene.clear()
        for (const { mesh } of forest.tiles) {
          const from = mesh.material
          if (!mesh.visible || !!from.defines.GROVE !== grove) continue
          if (!made.has(from)) {
            const m = from.clone(), vertexShader = from.vertexShader.replace('more = 0.6 *', `more = ${margin} *`)
            if (margin !== '0.6' && vertexShader === from.vertexShader) throw new Error('no margin to change')
            m.uniforms = from.uniforms
            Object.assign(m, { vertexShader, fragmentShader: drawn ? from.fragmentShader.replace(/gl_FragColor = [^;]*;/, 'gl_FragColor = vec4(1.0);') : 'void main() { gl_FragColor = vec4(1.0); }', blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneFactor, depthTest: false, depthWrite: false, transparent: true })
            made.set(from, m)
          }
          const copy = new T.Mesh(mesh.geometry, made.get(from))
          copy.frustumCulled = copy.matrixAutoUpdate = false
          scene.add(copy)
        }
        r.setRenderTarget(to)
        r.setClearColor(0, 0)
        r.clear()
        r.render(scene, stage.camera)
        r.readRenderTargetPixels(to, 0, 0, w, h, data)
        r.setRenderTarget(null)
        for (const m of made.values()) m.dispose()
        return data.reduce((sum, v, i) => (i % 4 ? sum : sum + v), 0) / w / h
      }
      for (const grove of [false, true]) out[grove ? 'groves' : 'trees'] = { all: count(grove, '1000.0', false), now: count(grove, '0.6', false), whole: count(grove, '1000.0', true), kept: count(grove, '0.6', true) }
      to.dispose()
      return out
    })
    console.log('     pictures of trees', JSON.stringify(seen, (k, v) => (v > 0 ? +v.toFixed(3) : v)))
    for (const [name, { all, now, whole, kept }] of Object.entries(seen)) {
      assert.ok(whole > 0.05 && Math.abs(kept / whole - 1) < 0.003, `${name}: ${kept} of ${whole} drawn`)
      assert.ok(now < all * (name === 'trees' ? 0.5 : 0.95), `${name}: ${now} of ${all} worked out`)
    }
  }, { draw: true }),
  () => visit('start partway down a run, from the start page and from the map', async (page) => {
    const names = await page.$$eval('#starts button', (l) => l.map((b) => b.textContent))
    assert.ok(names.length >= 3 && names[0] === 'Top', names.join())
    await page.click('#starts button:last-child')
    assert.equal(await page.getAttribute('#starts button:last-child', 'aria-pressed'), 'true')
    await dropIn(page)
    const at = () => page.evaluate(() => { const { p, world } = lauftal, run = world.runs.find((r) => r.n === 1); return { s: world.beside(run, p.x, p.z).s, long: run.length, timed: !!lauftal.attempt, air: p.air } })
    let now = await at()
    assert.ok(now.s > now.long - 800 && !now.timed && !now.air, JSON.stringify(now))
    // Another mountain has other places.
    await page.evaluate(() => lauftal.act.map())
    const goal = await page.evaluate(() => { const { world } = lauftal, q = world.onRun(world.runs[6], 1200), box = document.getElementById('chart').getBoundingClientRect(); return [box.left + ((q.x + 2500) / 5000) * box.width, box.top + ((q.z + 3500) / 3980) * box.height] })
    await page.mouse.click(...goal)
    assert.match(await page.textContent('#here'), /Start here/)
    const run = await page.textContent('#here i')
    await page.click('#here')
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    now = await page.evaluate((n) => { const { p, world } = lauftal; return world.beside(world.runs.find((r) => r.n === n), p.x, p.z) }, +run)
    assert.ok(now.edge < 1 && now.s > 100, JSON.stringify(now))
    // A tap far from any run picks nothing.
    await page.evaluate(() => lauftal.act.map())
    assert.equal(await page.isVisible('#here'), false)
    await page.mouse.click(4, 4)
    assert.equal(await page.isVisible('#here'), false)
  }),
  () => visit('hints come when they are of use, and go for good', async (page) => {
    await dropIn(page)
    await run(page, 220)
    assert.match(await page.textContent('#hint.on'), /to steer/)
    await page.keyboard.down('ArrowLeft')
    await run(page, 80)
    await page.keyboard.up('ArrowLeft')
    await run(page, 40)
    assert.equal(await page.$('#hint.on'), null)
    assert.ok((await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => localStorage[k].includes('learnt')))).learnt)).includes('steer'))
    // Switched off there are none; switched on again they start anew.
    await page.evaluate(() => { document.querySelector('[data-set=hints] [data-to=false]').click() })
    await run(page, 900)
    assert.equal(await page.$('#hint.on'), null)
    await page.evaluate(() => { document.querySelector('[data-set=hints] [data-to=true]').click() })
    assert.deepEqual(await page.evaluate(() => lauftal.saved.learnt), [])
  }),
  () => visit('a fall can be taken back, but not the time it took', async (page) => {
    await dropIn(page)
    await run(page, 420)
    const before = await page.evaluate(() => { const { p } = lauftal; p.chain = 500; p.chainTime = 30; for (let i = 0; i < 90; i++) lauftal.tick(1 / 60, false); return { t: lauftal.attempt.t, time: p.time, chain: p.chain } })
    assert.equal(before.chain, 500)
    assert.equal(await page.isVisible('#fallen'), false)
    await page.evaluate(() => { lauftal.fall(); for (let i = 0; i < 40; i++) lauftal.tick(1 / 60, false) })
    assert.equal(await page.isVisible('#undobtn'), true)
    await page.click('#undobtn')
    await page.waitForFunction(() => !lauftal.p.crash)
    const after = await page.evaluate(() => { const { p, attempt } = lauftal; return { t: attempt.t, time: p.time, speed: p.speed, air: p.air } })
    assert.ok(after.time < before.time - 1.9 && after.time > before.time - 4 && after.speed > 1 && !after.air, JSON.stringify([before, after]))
    assert.ok(after.t >= before.t + 0.6, 'the clock went on')
    await run(page, 1)
    assert.equal(await page.isVisible('#fallen'), false)
    // Points that were counted in the meantime are not counted twice.
    const points = await page.evaluate(async () => {
      const { p } = lauftal
      for (let i = 0; i < 200; i++) lauftal.tick(1 / 60, false)
      Object.assign(lauftal.p, { chain: 300, chainTime: 0.9 })
      for (let i = 0; i < 90; i++) lauftal.tick(1 / 60, false)
      const sum = lauftal.session.points
      lauftal.fall()
      for (let i = 0; i < 5; i++) lauftal.tick(1 / 60, false)
      lauftal.act.undo()
      await new Promise((r) => setTimeout(r, 500))
      return [sum, lauftal.session.points, lauftal.p.chain, !!p, lauftal.p.crash]
    })
    assert.ok(points[0] >= 300 && points[1] === points[0] && points[2] === 0 && !points[4], JSON.stringify(points))
  }),
  () => visit('watch a run again, and come back to where you were', async (page) => {
    await dropIn(page)
    await run(page, 300)
    await page.keyboard.down('ArrowRight')
    await run(page, 240)
    await page.keyboard.up('ArrowRight')
    const state = () => page.evaluate(() => { const { p, mode, attempt, deform, lifts } = lauftal; return { x: p.x, z: p.z, time: p.time, speed: p.speed, mode, t: attempt?.t, until: deform.until, tracks: deform.mine.next } })
    const before = await state()
    await page.keyboard.press('b')
    await page.waitForFunction(() => lauftal.mode === 'replay')
    await run(page, 60)
    const seen = await page.evaluate(() => ({ ...lauftal.seen, t: lauftal.replay.t, length: lauftal.replay.length, until: lauftal.deform.until, clock: lauftal.deform.clock }))
    assert.ok(Math.abs(seen.t - 1) < 0.05 && seen.length > 8.5 && seen.until < seen.clock - 6, JSON.stringify(seen))
    // Slow motion, a pause and a jump to the end, where it stops.
    await page.click('#replaypace')
    await run(page, 60)
    assert.ok(Math.abs((await page.evaluate(() => lauftal.replay.t)) - 1.5) < 0.05)
    await page.click('#replayplay')
    await run(page, 30)
    assert.ok(Math.abs((await page.evaluate(() => lauftal.replay.t)) - 1.5) < 0.05)
    for (const camera of ['Behind', 'From the piste', 'Free camera']) {
      await page.click('#replaycamera')
      assert.equal(await page.textContent('#replaycamera'), camera)
      await page.evaluate(() => { lauftal.replay.playing = true })
      await run(page, 40)
      const far = await page.evaluate(() => { const c = lauftal.stage.camera.position, { x, y, z } = lauftal.seen; return Math.hypot(c.x - x, c.y - y, c.z - z) })
      assert.ok(far > 1.5 && far < 70, `${camera}: ${far} m away`)
    }
    await page.evaluate(() => lauftal.replay.seek(99))
    await run(page, 5)
    const end = await page.evaluate(() => [lauftal.replay.playing, lauftal.seen.x, lauftal.seen.z])
    assert.ok(!end[0] && Math.hypot(end[1] - before.x, end[2] - before.z) < 1.5, JSON.stringify(end))
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => lauftal.mode === 'ski')
    const after = await state()
    assert.deepEqual({ ...after, until: 0 }, { ...before, until: 0 })
    assert.equal(after.until, Infinity)
    // From the menu, and back to the menu.
    await page.evaluate(() => lauftal.act.pause())
    await page.click('#watch')
    await page.waitForFunction(() => lauftal.mode === 'replay')
    await run(page, 10)
    await page.click('#replaydone')
    await page.waitForFunction(() => lauftal.mode === 'ski' && document.querySelector('#pause[open]'))
    await page.click('#resume')
    // On a lift the run before it can still be watched, and the lift waits.
    await page.evaluate(() => lauftal.board(lauftal.world.lines[0]))
    await run(page, 60)
    const time = await page.evaluate(() => { lauftal.watch(); return lauftal.lifts.time })
    await page.waitForFunction(() => lauftal.mode === 'replay')
    await run(page, 120)
    await page.click('#replaydone')
    await page.waitForFunction(() => lauftal.mode === 'ride')
    assert.equal(await page.evaluate(() => lauftal.lifts.time), time)
    await run(page, 30)
  }),
  () => visit('tracks on a piste: half a centimetre to two, and a scratch on ice', async (page) => {
    const seen = await page.evaluate(() => {
      window.requestAnimationFrame = () => 0
      const { world, weather, deform, place, tick, input } = lauftal, groove = deform.groove, out = {}
      weather.set('blue')
      weather.hurry()
      const spot = (type) => {
        for (const run of world.runs) for (let s = 60; s < run.length - 90; s += 15) {
          if ([0, 5, 10, 15, 20, 25, 30].every((d) => { const q = world.onRun(run, s + d); return world.surface(q.x, q.z, world.ground(q.x, q.z)).type === type })) return world.onRun(run, s)
        }
      }
      for (const [name, type, key] of [['straight', 'corduroy'], ['carved', 'corduroy', 'ArrowLeft'], ['ice', 'ice', 'ArrowLeft']]) {
        const at = spot(type), fast = 9 / Math.hypot(at.dx, at.dz), deep = []
        place(at.x, at.z, Math.atan2(at.dx, -at.dz))
        // Along the slope: whoever starts level flies off it.
        const n = world.normal(at.x, at.z), vx = at.dx * fast, vz = at.dz * fast
        Object.assign(lauftal.p, { vx, vz, vy: -(n[0] * vx + n[2] * vz) / n[1] })
        input.held.clear()
        if (key) input.held.add(key)
        deform.groove = function (ax, az, bx, bz, width, depth, ...more) {
          const { p } = lauftal
          if (!p.air && !p.crash && p.snow.type === type && Math.hypot(ax - p.x, az - p.z) < 1.5) deep.push(depth)
          return groove.call(this, ax, az, bx, bz, width, depth, ...more)
        }
        for (let i = 0; i < 60; i++) tick(1 / 60, false)
        out[name] = deep.length > 20 ? Math.max(...deep) : 0
      }
      deform.groove = groove
      input.held.clear()
      return out
    })
    console.log('     tracks', JSON.stringify(seen))
    assert.ok(seen.straight > 0.0045 && seen.straight < 0.0075 && seen.carved > 0.013 && seen.carved < 0.022 && seen.ice > 0.0005 && seen.ice < 0.003, JSON.stringify(seen))
  }),
  () => visit('boughs: nothing of them is cut off, and little is empty', async (page) => {
    const seen = await page.evaluate(() => {
      const { models } = lauftal.forest, { image } = models[0].mesh.material.uniforms.uBough.value, S = image.height, data = image.getContext('2d').getImageData(0, 0, S * 2, S).data
      return models.map(({ mesh: { geometry: { attributes: { uv } } }, kind }) => {
        const at = [0, 1, 2, 3].map((i) => [uv.getX(i), uv.getY(i)]), from = kind === 3 ? S : 0, side = (i, x, y) => (at[(i + 1) % 4][0] - at[i][0]) * (y - at[i][1]) - (at[(i + 1) % 4][1] - at[i][1]) * (x - at[i][0])
        let drawn = 0, lost = 0, rim = 0
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
          const a = data[(y * S * 2 + from + x) * 4 + 3]
          if (a > 107) (drawn++, (lost += [0, 1, 2, 3].some((i) => side(i, (x + 0.5) / S, 1 - (y + 0.5) / S) < 0)))
          if (a && (!y || y === S - 1)) rim++
        }
        return { kind, drawn, lost, rim, area: at.reduce((sum, [x, y], i) => sum + x * at[(i + 1) % 4][1] - y * at[(i + 1) % 4][0], 0) / 2 }
      })
    })
    assert.equal(seen.length, 10)
    for (const s of seen) assert.ok(s.drawn > 9000 && !s.lost && !s.rim && s.area > 0.2 && s.area < 0.62, JSON.stringify(s))
  }),
  () => visit('a panorama without ground in it', async (page) => {
    await dropIn(page)
    const all = await page.evaluate(async () => {
      const { terrain, stage } = lauftal, { pano } = terrain, { renderer } = stage, gl = renderer.getContext(), send = gl.bufferSubData, camera = stage.camera.clone()
      let sent = 0
      gl.bufferSubData = function (target, at, from, start, length) {
        if (from === pano.out.v || from === pano.out.index) sent += (length || from.length - (start || 0)) * from.BYTES_PER_ELEMENT
        return send.apply(this, arguments)
      }
      camera.layers.enableAll()
      const out = [true, false, false, true].map((seen) => {
        sent = 0
        terrain.distant(camera.position, { intersectsBox: (b) => seen && Math.abs(b.min.x - camera.position.x) < 900 && Math.abs(b.min.z - camera.position.z) < 900 })
        renderer.render(pano.m, camera)
        const { corners, count } = pano.out
        return { count, drawn: pano.g.drawRange.count, sent, needed: corners * 12 + count * 4 }
      })
      gl.bufferSubData = send
      return out
    })
    const say = JSON.stringify(all)
    for (const v of all) assert.ok(v.drawn === v.count && v.sent === (v.count ? v.needed : 0), say)
    assert.deepEqual(all.map((v) => v.count > 0), [true, false, false, true], say)
  }, { draw: true }),
  () => visit('design a skier, ski as them, and find them again', async (page) => {
    const open = async (button) => {
      await page.click(button)
      await page.waitForFunction(() => lauftal.room, null, { timeout: 60000 })
    }
    const closed = () => page.waitForFunction(() => !document.getElementById('designer').open && !lauftal.room, null, { timeout: 60000 })
    assert.equal(await page.locator('#version').innerText(), 'Build dev', 'the start page says which build it is')
    await open('#dressing')
    const seen = await page.evaluate(async () => {
      const room = lauftal.room, told = [], by = {}, q = (s) => [...document.querySelectorAll('#designer ' + s)], tap = (s, text) => q(s).find((b) => b.textContent.trim() === text).click()
      // Every page has something to change, with a name, and all of it can be drawn.
      for (const first of ['Outfit', 'Body', 'Face']) {
        tap('[data-is=rooms] button', first)
        for (const text of q('[data-is=places] button').map((b) => b.textContent)) {
          tap('[data-is=places] button', text)
          room.draw(0.02)
          by[first + ' ' + text] = [q('[data-is=panel] :is(button, input)').length, q('button, input').filter((b) => !(b.textContent || b.ariaLabel || b.getAttribute('aria-label'))).length, room.renderer.info.render.triangles]
        }
      }
      tap('[data-is=rooms] button', 'Outfit')
      // The name of what is worn stands in the sky, and every part has a picture of it.
      const word = () => document.querySelector('#designer [data-is=word]').textContent, pictured = (text) => q('[data-is=places] button').find((b) => b.textContent === text).firstChild
      told.push(word())
      tap('.sets button', 'Retro 86')
      told.push(word(), q('[data-is=places] i > svg').length, pictured('Top').innerHTML.includes(room.look.kit.jacket), pictured('Socks').className)
      const retro = room.look.kit.jacket
      document.querySelector('[data-is=undo]').click()
      const back = room.look.kit.jacket
      tap('.sets button', 'Glacier')
      tap('[data-is=places] button', 'Underlayers')
      const plain = q('.things button').map((b) => b.textContent.trim())
      // What is unusual to ski in is hidden, until it is worn.
      const things = (text) => (tap('[data-is=places] button', text), q('.things button').map((b) => b.textContent.trim())), hidden = [things('Top').includes('Tank top'), things('Bottoms').includes('Shorts'), things('Socks').includes('Leg warmers'), q('.row button').some((b) => b.textContent === 'Wear shorts')]
      tap('[data-is=places] button', 'Ready-made')
      hidden.push(q('.sets button').some((b) => b.textContent.trim() === 'Late spring'))
      Object.assign(room.look.kit, { fit: 'shorts', calves: 'warmers' })
      room.wear()
      room.go('outfit', 'sets')
      hidden.push('worn', q('.sets button').some((b) => b.textContent.trim() === 'Late spring'), things('Top').includes('Tank top'), things('Bottoms').includes('Skirt'), things('Socks').includes('Leg warmers'))
      Object.assign(room.look.kit, { fit: 'loose', calves: 'none' })
      // Shorts have no turn-ups to choose, and a slider changes what is worn.
      tap('[data-is=places] button', 'Bottoms')
      tap('.things button', 'Shorts')
      const shape = () => {
        // How far the front of the jacket stands off, on average.
        const { position: at, aWear } = room.sewn.geometry.attributes
        let sum = 0, n = 0
        for (let i = 0; i < at.count; i++) if (Math.round(aWear.getX(i)) === 1 && Math.abs(at.getX(i)) < 0.1 && at.getZ(i) > 0.05) (sum += at.getZ(i)), n++
        return sum / n
      }
      // Socks and leg warmers show below them, and lenses are drawn after everything else.
      const kinds = () => new Set(Array.from({ length: room.sewn.geometry.attributes.aWear.count }, (_, i) => Math.round(room.sewn.geometry.attributes.aWear.getX(i))))
      room.go('outfit', 'socks')
      tap('.things button', 'Striped tops')
      tap('.things button', 'Leg warmers')
      const legs = [8, 6].every((k) => kinds().has(k)) && room.sewn.geometry.groups.length === 2
      // The highest socks stay on top of the skin that is seen, which is finer than what they are cut from.
      const { cloth, skier } = await import('./src/tailor.js'), skin = room.body.mesh.geometry.attributes, sock = cloth(room.body, { ...room.look.kit, fit: 'skirt', sockHigh: 1 }, (name) => name === 'socks')[0]
      let below = 0, all = 0
      for (let v = 0; v < sock.position.length / 3; v += 5) {
        if (sock.wear[v * 4 + 3] < 0.001 || sock.wear[v * 4 + 1] > 0.6) continue
        let far = 9, best = 0
        for (let i = 0; i < skin.position.count; i++) {
          const d = (skin.position.getX(i) - sock.position[v * 3]) ** 2 + (skin.position.getY(i) - sock.position[v * 3 + 1]) ** 2 + (skin.position.getZ(i) - sock.position[v * 3 + 2]) ** 2
          if (d < far) (far = d), (best = i)
        }
        all++
        if ((sock.position[v * 3] - skin.position.getX(best)) * skin.normal.getX(best) + (sock.position[v * 3 + 1] - skin.position.getY(best)) * skin.normal.getY(best) + (sock.position[v * 3 + 2] - skin.position.getZ(best)) * skin.normal.getZ(best) < 0) below++
      }
      const socks = [all, below]
      // The straps on them end on the sock, two to four on each leg, and lie, as every belt does, on the skin and not in it, on any body.
      const straps = await (async () => {
        const { cloth, measured } = await import('./src/tailor.js'), { DEFAULTS } = await import('./src/body/body.js'), out = []
        for (const [set, strapCut, ...belts] of [[{}, 'two', 'plain', 'alpine'], [{ fat: 54 }, 'three', 'wide', 'scallop'], [{ fat: 14, legLength: 1 }, 'forked', 'pointed', 'double', 'arched']]) for (const [fit, beltCut] of [['shorts', 'plain'], ...belts.map((b) => ['leggings', b])]) {
          room.body.set({ ...DEFAULTS, ...set })
          room.body.cutOut = null
          const kit = measured(room.body, { ...room.look.kit, fit, cut: 'none', socks: 'plain', sockHigh: 0.7, sockHold: 'straps', strapCut, beltCut, under: 'thermals', tights: 'bare' }), { position: { array: P }, normal: { array: N } } = room.body.mesh.geometry.attributes
          // With leggings below it, a belt stays on the hips when the legs bend.
          const names = [...room.body.kit.bones, ...room.body.kit.soft].map(({ name }) => name), g = cloth(room.body, kit, (n) => n === 'garter' || n === 'trousers').find((p) => p.wear[0] === 9)
          let clips = 0, under = 0, many = 0, belt = 0
          for (let i = 0; i < g.position.length / 3; i++) {
            if (g.wear[i * 4 + 2] !== 0) continue
            if (g.wear[i * 4 + 1] === 1) belt++
            else if (g.wear[i * 4 + 1] === 0) clips++
            let near = 9, on = 0
            for (let v = 0; v < P.length / 3; v++) { const d = (P[v * 3] - g.position[i * 3]) ** 2 + (P[v * 3 + 1] - g.position[i * 3 + 1]) ** 2 + (P[v * 3 + 2] - g.position[i * 3 + 2]) ** 2; if (d < near) (near = d), (on = v) }
            many++, (under += near > 0.025 ** 2 || [0, 1, 2].reduce((sum, c) => sum + (g.position[i * 3 + c] - P[on * 3 + c]) * N[on * 3 + c], 0) < 0)
          }
          let pull = 0, folded = 0
          for (let i = 0; i < g.position.length / 3; i++) if (g.wear[i * 4 + 1] === 1) {
            for (let c = i * 4; c < i * 4 + 4; c++) if (/(UpLeg|Fold|Seat)$/.test(names[g.bone[c]])) pull = Math.max(pull, g.hold[c] / 255)
            if (g.wear[i * 4 + 5] === 1 && g.wear[i * 4 + 6] === g.wear[i * 4 + 2]) folded += Math.hypot(...[0, 1, 2].map((c) => g.position[i * 3 + 3 + c] - g.position[i * 3 + c])) < 0.001
          }
          // The points of the arched belt are where the straps begin, and move with the same bones.
          let apart = 0
          if (beltCut === 'arched') {
            const all = [...Array(g.position.length / 3).keys()], edge = all.filter((i) => g.wear[i * 4 + 1] === 1 && g.wear[i * 4 + 2] === 1), line = all.filter((i) => g.wear[i * 4 + 1] < 1 && g.wear[i * 4 + 2] === 0), y = (i) => g.position[i * 3 + 1]
            const share = (i, b) => [0, 1, 2, 3].reduce((sum, c) => sum + (g.bone[i * 4 + c] === b ? g.hold[i * 4 + c] / 255 : 0), 0), tips = edge.filter((v, k) => k && k < edge.length - 1 && y(v) < y(edge[k - 1]) - 0.002 && y(v) < y(edge[k + 1]) - 0.002)
            for (const t of tips) {
              const beside = (i) => Math.hypot(g.position[i * 3] - g.position[t * 3], g.position[i * 3 + 2] - g.position[t * 3 + 2]), on = line.filter((i) => Math.hypot(beside(i), y(i) - y(t)) < 0.02).sort((a, b) => Math.abs(y(a) - y(t)) - Math.abs(y(b) - y(t)))[0]
              if (on === undefined || beside(on) > 0.003 || [...g.bone.slice(t * 4, t * 4 + 4)].some((b) => Math.abs(share(t, b) - share(on, b)) > 0.15)) apart++
            }
            if (tips.length !== 4) apart = 9
          }
          out.push([clips, under === 0, many > 100, belt > 0, g.position.every(Number.isFinite), pull < 0.25, folded + apart].join())
        }
        room.body.set({ ...DEFAULTS, ...room.look.body })
        room.body.cutOut = null
        return out
      })()
      // A skirt and shorts hang from the waist, also in a tuck, and there is one for the mountain.
      room.go('outfit', 'trousers')
      const skirts = []
      for (const [name, sewn] of [['Skirt'], ['Shorts', 'Gathered'], ['Shorts', 'Box pleats']]) {
        tap('.things button', name)
        if (sewn) tap('.things button', sewn)
        room.wear()
        skirts.push(...['Stand', 'Tuck'].map((pose) => {
          tap('[data-is=poses] button', pose)
          for (let i = 0; i < 30; i++) room.stance.update(1 / 30, room.up), room.hang.follow(1 / 30)
          const { array } = room.hang.geometry.attributes.position, ys = array.filter((_, i) => i % 3 === 1)
          return array.every(Number.isFinite) && Math.max(...ys) - Math.min(...ys) > 0.15 && Math.min(...ys) > 0.1
        }))
        tap('[data-is=poses] button', 'Stand')
        const made = skier(room.body, room.look), of = made.aWear.filter((k, i) => i % 4 === 0 && k === 7).length
        skirts.push(of > 300 && of < 4500, made.position.every(Number.isFinite))
        // On the mountain it is a blend of what was recorded, or really hangs. Either way it goes along with the skier.
        const people = lauftal.skier, shown = people.mesh.visible, { quality } = lauftal.stage, kept = quality.sway, { base, moves } = made.skirt.few.shapes
        skirts.push(moves.length === 11 && [base, ...moves].every((m) => m.length === base.length && m.every(Number.isFinite)))
        for (const sway of ['', 'recorded', 'live']) {
          quality.sway = sway
          people.become(made, room.look.kit)
          people.show(true)
          const low = [0, 1].map((tuck) => {
            for (let i = 0; i < 40; i++) people.pose({ ...lauftal.p, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -15, speed: 15, edge: 0.5, tuck, air: false, crash: 0, rail: null, normal: [0, 1, 0], yaw: 0, time: i / 60 }, { sharp: false }, 1 / 60, { x: 0, z: 0 })
            return sway ? people.skirt.geometry.attributes.position.array.reduce((m, v, i) => (i % 3 === 1 ? Math.min(m, v) : m), 9) : 0.3
          })
          skirts.push(people.skirt.visible === !!sway && low.every((y) => y > 0.1 && y < 0.7) && (!sway || low[0] !== low[1]))
        }
        people.show(shown)
        quality.sway = kept
      }
      tap('.things button', 'Loose')
      room.wear()
      // A gathered hem is drawn in around the boot, and the cloth above it is wider than that.
      const girth = () => {
        const { aRest, aWear, position } = room.sewn.geometry.attributes, end = reach(room.look.kit), ring = (from, to) => {
          const xs = [], zs = []
          for (let i = 0; i < aWear.count; i++) if (Math.round(aWear.getX(i)) === 2 && aRest.getX(i) > 0 && aWear.getY(i) > end - to && aWear.getY(i) < end - from) xs.push(position.getX(i)), zs.push(position.getZ(i))
          return Math.max(...xs) - Math.min(...xs) + Math.max(...zs) - Math.min(...zs)
        }
        return [ring(0, 0.02), ring(0.08, 0.13)]
      }
      const { reach } = await import('./src/look.js'), open = girth()
      tap('.things button', 'Gathered')
      room.wear()
      const drawn = girth()
      skirts.push(drawn[1] > drawn[0] + 0.04 && open[1] < open[0] + 0.02 && drawn[0] < open[0] - 0.02)
      tap('.things button', 'Open')
      room.wear()
      skirts.push(!room.hang && !room.skirt.visible)
      // What clothes cover of the cords and bows of a bikini is left out.
      const was = structuredClone(room.look.kit)
      Object.assign(room.look.kit, room.ready('spring'), { under: 'swim', backTies: 'long', hipTies: 'long' })
      room.go('outfit', 'under')
      room.wear()
      room.draw(9)
      room.go('outfit', 'sets')
      room.wear()
      room.draw(9)
      const { cords, ties } = room.body, chest = room.body.joints[room.body.kit.boneAt.Spine2].y, C = cords[0].geometry
      const covered = [Array.from(C.index.array).filter((v) => C.attributes.position.getY(v) < chest).length + cords[1].geometry.index.count, ...['hip1', 'hip-1', 'band'].map((k) => ties[k].visible)]
      room.look.kit = was
      room.go('outfit', 'under')
      room.wear()
      room.draw(9)
      room.go('outfit', 'sets')
      room.wear()
      // The shortest top and thermals still cover the chest, whatever the body.
      const { surface, measured } = await import('./src/tailor.js'), { hemline, thermals } = await import('./src/look.js'), { DEFAULTS } = await import('./src/body/body.js'), { inside } = await import('./src/body/cloth.js'), { under: beneath } = await import('./src/designer.js'), covers = []
      for (const set of [{}, { bust: 2.4, bustGel: -1.2, bustSkin: -1.2, age: 80 }, { fat: 54, age: 80 }]) {
        room.body.set({ ...DEFAULTS, ...set })
        room.body.cutOut = null
        const s = surface(room.body), kit = measured(room.body, { ...room.look.kit, cut: 'tank', topLong: -1, baseLong: -1 }), under = []
        for (const i of new Set(s.index)) if (![1, 3].includes(s.part[i]) && !s.eye[i] && s.rest[i * 3 + 1] > 1.04 && s.rest[i * 3 + 1] < 1.25 && Math.abs(s.P[i * 3]) > 0.04 && Math.abs(s.P[i * 3]) < 0.15 && s.P[i * 3 + 2] > 0.05 && s.N[i * 3 + 1] < -0.4) under.push(s.rest[i * 3 + 1])
        covers.push(Math.max(hemline(kit), thermals(kit).hem) < Math.min(...under))
        // And no thermals leave any of it bare, however short their sleeves are. Armholes begin above it.
        const was = { ...room.look.kit }
        for (const sleeves of ['long', 'short', 'bare']) for (const baseArms of [-1, 0, 1]) {
          Object.assign(room.look.kit, { under: 'thermals', sleeves, baseArms, baseLong: -1 })
          room.body.wear(beneath(room.look), { quick: true })
          const { kit: cut, worn } = room.body
          let chest = 0, open = 0
          for (const i of new Set(s.index)) if (![1, 3].includes(s.part[i]) && !s.eye[i] && s.rest[i * 3 + 1] > 1.1 && s.rest[i * 3 + 1] < 1.28 && Math.abs(s.P[i * 3]) < 0.16 && s.P[i * 3 + 2] > 0.03) chest++, (open += inside(cut, worn, worn.top, i) <= 0)
          covers.push(chest > 100 && open === 0)
        }
        room.look.kit = was
        room.body.wear(beneath(room.look), { quick: true })
      }
      room.body.set({ ...DEFAULTS, ...room.look.body })
      room.body.cutOut = null
      room.go('outfit', 'jacket')
      const usual = shape(), fit = q('.cuts input')[0]
      fit.value = fit.max
      fit.dispatchEvent(new Event('input', { bubbles: true }))
      room.wear()
      const baggy = shape(), poses = {}
      // Skis are straight and side by side while one stands on them.
      tap('[data-is=poses] button', 'Stand')
      tap('[data-is=places] button', 'Skis')
      room.wear()
      room.stance.update(1 / 30, room.up)
      room.stance.body.updateMatrixWorld(true)
      const [left, right] = ['Left', 'Right'].map((s) => room.stance.body.bone[s + 'Foot'].matrixWorld.elements), ahead = [left, right].map((e) => Math.hypot(e[8], e[9]))
      // Every pose can be drawn, in every light.
      for (const b of q('[data-is=poses] button').map((b) => b.textContent)) {
        tap('[data-is=poses] button', b)
        document.querySelector('#designer [data-is=light]').click()
        for (let i = 0; i < 25; i++) room.stance.update(1 / 25, room.up)
        room.draw(0.04)
        poses[b] = [room.stance.much, ...room.stance.body.bone.Hips.position.toArray(), ...room.stance.body.bone.LeftLeg.quaternion.toArray()].every(Number.isFinite)
      }
      tap('[data-is=poses] button', 'Stand')
      // The back of a boot leans with the shin, shell and all, and the toes stay on the ski.
      const { Fitting, PIECES } = await import('./src/wardrobe.js'), { boneIndex } = await import('./src/skeleton.js'), feet = [boneIndex.footL, boneIndex.footR], boots = [0, 1].map((covered) => {
        const f = new Fitting()
        PIECES.boots(f, { boots: '#ffffff', buckle: '#ffffff', covered })
        // How much of it goes along with the shin.
        const much = (where) => f.weight.map((w, i) => (feet.includes(f.bones[i * 2]) ? 0 : 1 - w) + (feet.includes(f.bones[i * 2 + 1]) ? 0 : w)).filter((_, i) => where(f.pos[i * 3 + 1], f.pos[i * 3 + 2]))
        return [Math.min(...much((y, z) => y > 0.19 && z > 0.05)) > 0.7, Math.max(...much((y, z) => y < 0.14 && z < -0.11)) === 0]
      })
      return { told, boots, ahead, straps, by, hidden, retro, back, plain, usual, baggy, poses, legs, covers, socks, skirts, covered, under: room.look.kit.under, gl: room.renderer.getContext().getError() }
    })
    assert.deepEqual(seen.boots, [[true, true], [true, true]])
    assert.deepEqual(seen.told, ['Classic', 'Retro 86', 8, true, 'off'])
    // Five taps on the light and then five on the underlayers show the rest of them. Fewer do not, nor does either alone.
    const spot = (name) => page.locator('#designer [data-is=places] button', { hasText: name }), light = page.locator('#designer [data-is=light]')
    const offers = (name) => page.evaluate((name) => [...document.querySelectorAll('#designer .things button')].some((b) => b.textContent.trim() === name), name)
    // Fingers that come down all at once, on the place where the button was at first, like on a phone that is too busy to follow.
    const touch = await page.context().newCDPSession(page)
    const tap = async (button, times) => {
      // The row is swiped until 40 px of it show, so choosing it moves the row, and it must not slip away from under the finger.
      const [x, y] = await button.evaluate((b) => {
        const row = b.parentElement, sides = row.getBoundingClientRect(), at = () => b.getBoundingClientRect()
        if (row.dataset.is !== 'places') return [(at().left + at().right) / 2, (at().top + at().bottom) / 2]
        if (at().right > sides.right) row.scrollLeft += at().left + 40 - sides.right
        else if (at().left < sides.left) row.scrollLeft += at().right - 40 - sides.left
        return [(Math.max(at().left, sides.left) + Math.min(at().right, sides.right)) / 2, (at().top + at().bottom) / 2]
      }), sent = []
      for (let i = 0; i < times; i++) for (const type of ['touchStart', 'touchEnd']) sent.push(touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }))
      await Promise.all(sent)
      await page.waitForTimeout(400)
    }
    await light.evaluate((b) => b.classList.remove('armed')) // the poses above went through all lights
    await tap(spot('Underlayers'), 6)
    assert.equal(await spot('Underlayers').getAttribute('aria-pressed'), 'true')
    assert.equal(await offers('Bikini'), false, 'without the light')
    await tap(light, 4)
    await tap(spot('Underlayers'), 5)
    assert.equal(await offers('Bikini'), false, 'four times the light')
    await tap(light, 5)
    await tap(spot('Underlayers'), 4)
    assert.equal(await offers('Bikini'), false, 'four times the place')
    await tap(spot('Underlayers'), 1)
    assert.equal(await offers('Bikini'), true, 'five times both')
    // The other places have their own.
    await tap(spot('Top'), 4)
    assert.equal(await offers('Tank top'), false)
    await tap(spot('Top'), 1)
    assert.equal(await offers('Tank top'), true, 'another place')
    assert.deepEqual(seen.hidden, [false, false, false, false, false, 'worn', true, false, true, true], 'unusual clothes')
    for (const [name, [controls, nameless, triangles]] of Object.entries(seen.by)) assert.ok((controls > 0 || name === 'Outfit Socks') && nameless === 0 && triangles > 5000, `${name}: ${controls}, ${nameless}, ${triangles}`)
    assert.equal(Object.keys(seen.by).length, 24)
    assert.deepEqual([seen.legs, seen.covers], [true, Array(30).fill(true)], 'socks, leg warmers, and tops that cover')
    assert.deepEqual(seen.straps, [4, 6, 8].flatMap((n) => [`${n},true,true,false,true,true,0`, ...Array(n === 8 ? 3 : 2).fill(`${n},true,true,true,true,true,0`)]), 'straps')
    assert.ok(seen.socks[0] > 500 && seen.socks[1] < seen.socks[0] * 0.01, `${seen.socks[1]} of ${seen.socks[0]} points of the socks are under the skin`)
    assert.deepEqual(seen.skirts, Array(26).fill(true), 'skirts and hems')
    assert.deepEqual(seen.covered, [0, false, false, false], 'a bikini under a T-shirt')
    assert.ok(seen.retro !== seen.back)
    assert.ok(seen.plain.includes('Sleeveless') && !seen.plain.includes('Bikini'))
    assert.deepEqual([seen.under, seen.gl], ['thermals', 0])
    assert.ok(seen.baggy > seen.usual + 0.005, `${seen.usual} to ${seen.baggy}`)
    assert.ok(seen.ahead.every((v) => v < 0.02), 'skis straight ahead: ' + seen.ahead)
    assert.deepEqual([Object.keys(seen.poses).length, Object.values(seen.poses).every(Boolean)], [8, true])
    // The skin has a page of its own, and each of its settings gets as far as the graphics card.
    const skins = await page.evaluate(() => {
      const { room } = lauftal, { uSkin, uSheen, uFreckles, uComplexion } = room.body.mesh.material.userData.uniforms, now = () => [uSkin.value.getHexString(), uSheen.value, uFreckles.value, ...uComplexion.value], out = {}
      room.go('body', 'complexion')
      const colours = document.querySelectorAll('#designer .dyes button')
      const plain = now()
      colours[8].click()
      out.colour = [now().filter((v, i) => v !== plain[i]).length]
      for (const input of document.querySelectorAll('#designer [data-is=panel] input[type=range]')) {
        const was = now()
        input.value = 0.95
        input.dispatchEvent(new Event('input', { bubbles: true }))
        out[input.ariaLabel] = [now().filter((v, i) => v !== was[i]).length]
      }
      return out
    })
    assert.deepEqual(skins, { colour: [1], Shine: [1], Texture: [1], Rosiness: [1], Unevenness: [1], Freckles: [1] })
    // On the slope they wear what they wear in here, in the same colours, on any body and with any ties.
    const worn = await page.evaluate(async () => {
      const { skier } = await import('./src/tailor.js'), { room } = lauftal, { kit } = room.look, was = { ...kit }, out = []
      for (const more of [{ under: 'thermals' }, { under: 'swim' }, { under: 'swim', hipTies: 'bow', backTies: 'ring', swimLow: -1, swimTop: -1 }, { under: 'swim', swimBack: 'full', hipTies: 'ring', backTies: 'long', swimLow: 1, swimTop: 1 }, { under: 'suit' }, { under: 'suit', ...Object.fromEntries(['suitNeck', 'suitBack', 'suitWide', 'suitLeg'].map((k) => [k, 1])), suitFront: -1, suitSeat: -1 }]) {
        const [red, blue] = ['#c42712', '#1c8fd0'].map((base) => {
          Object.assign(kit, was, { cut: 'none', fit: 'none', ...more, base })
          room.wear()
          room.draw(0.02)
          return skier(room.stance.body, room.look)
        })
        let changed = 0
        for (let i = 0; i < red.aPaint.length; i += 4) if ([0, 1, 2].some((c) => red.aPaint[i + c] !== blue.aPaint[i + c])) changed++
        out.push([changed, red.position.every(Number.isFinite), red.index.length / 3])
      }
      Object.assign(kit, was)
      room.wear()
      return out
    })
    for (const [changed, whole, triangles] of worn) assert.ok(changed > 300 && whole && triangles < 46000, JSON.stringify(worn))
    // The straps are elastic: with bent legs none is longer than if it went with the skin, and the ones in front are shorter. They are there on the slope too.
    const taut = await page.evaluate(async () => {
      const { room } = lauftal, { kit } = room.look, before = { ...kit }, pose = room.stance.name, long = (p, rows, from) => { let sum = 0; for (let i = from + 1; i < rows; i++) sum += Math.hypot(...[0, 1, 2].map((c) => p(i, c) - p(i - 1, c))); return sum }
      Object.assign(kit, { under: 'thermals', cut: 'tee', fit: 'leggings', socks: 'plain', calves: 'none', sockHigh: 0.7, sockHold: 'straps', beltCut: 'arched', strapCut: 'three' })
      room.go('outfit', 'socks')
      room.strike('tuck')
      room.wear()
      for (let i = 0; i < 40; i++) room.stance.update(1 / 30, room.up), room.loose.follow(1 / 30, room.stance.air)
      const { bands, lines, now, way } = room.loose.picture.taut, out = bands.map(({ at, rows, from }, b) => long((i, c) => lines[b].p[i * 3 + c], rows, from) / long((i, c) => (now[(at + i * 2) * 3 + c] + now[(at + i * 2 + 1) * 3 + c]) / 2, rows, from))
      const { skier } = await import('./src/tailor.js'), made = skier(room.stance.body, room.look)
      Object.assign(kit, before)
      room.strike(pose)
      room.wear()
      return [out, way.every(Number.isFinite), made.taut?.bands.length, structuredClone(made).taut.position.every(Number.isFinite)]
    })
    assert.ok(taut[0].length === 6 && taut[0].every((v, i) => v < (i < 2 ? 0.985 : 1.004) && v > 0.6), `straps: ${taut[0]}`)
    assert.deepEqual(taut.slice(1), [true, 6, true])
    // A scarf has two ends, which hang down here and are gone with it.
    const ends = await page.evaluate(() => {
      const { room } = lauftal, { kit } = room.look, was = kit.neck, out = []
      for (const neck of ['scarf', 'none', 'scarf']) {
        kit.neck = neck
        room.wear()
        room.draw(0.02)
        out.push(!!room.ends)
      }
      for (let i = 0; i < 30; i++) room.draw(1 / 30)
      const { at, n } = room.ends, top = at[1], low = Math.min(...[...at].filter((_, i) => i % 3 === 1))
      kit.neck = was
      room.wear()
      return [out, at.every(Number.isFinite), n, top - low > 0.35 && top - low < 0.75, room.renderer.getContext().getError()]
    })
    assert.deepEqual(ends, [[true, false, true], true, 140, true, 0], 'scarf')
    // The belts can be chosen under any clothes, and one tap uncovers the belt.
    const belts = await page.evaluate(() => {
      const { room } = lauftal, before = { ...room.look.kit }, wear = () => [...document.querySelectorAll('#designer button')].find((b) => /^Wear leggings and/.test(b.textContent))
      Object.assign(room.look.kit, { fit: 'shorts', socks: 'plain', sockHigh: 0.7, sockHold: 'straps' })
      room.go('outfit', 'socks')
      const out = [document.querySelectorAll('#designer .things[aria-label="Belt"] button').length, room.look.kit.fit]
      wear().click()
      out.push(room.look.kit.fit, !wear())
      Object.assign(room.look.kit, before)
      room.wear()
      return out
    })
    assert.deepEqual(belts, [7, 'shorts', 'leggings', true], 'belts to choose from')
    // The keys of the game do nothing in here.
    await page.keyboard.press('m')
    assert.equal(await page.evaluate(() => document.getElementById('map').open), false)
    await page.click('#designer [data-is=done]')
    await closed()
    const mine = () => page.evaluate(() => ({ cut: lauftal.saved.look?.kit.pattern, points: lauftal.skier.mesh.geometry.attributes.position.count, focus: document.activeElement.id }))
    const one = await mine()
    assert.deepEqual([one.cut, one.focus], ['yoke', 'dressing'])
    await dropIn(page)
    await run(page, 30)
    // Whoever stands still can take off a layer, and put it on again. Clothes move in every setting.
    const rested = await page.evaluate(async () => {
      const L = lauftal, { skier, stage: { quality } } = L, button = document.getElementById('layerbtn'), out = [], kept = quality.sway
      const at = () => [button.hidden, document.getElementById('layername').textContent, skier.mesh.geometry.index.count]
      L.place(40, -60, 0)
      for (let i = 0; i < 90; i++) Object.assign(L.p, { vx: 0, vz: 0 }), L.tick(1 / 60, false)
      out.push(at())
      for (let i = 0; i < skier.worn.all.length; i++) button.click(), L.tick(1 / 60, false), out.push(at())
      Object.assign(L.p, { vx: 9, vz: 0 })
      L.tick(1 / 60, false)
      out.push(at())
      const moved = []
      for (const sway of ['', 'recorded', 'live']) {
        quality.sway = sway
        skier.become(skier.worn.all[0].made, L.saved.look.kit)
        const way = []
        for (const tuck of [0, 1]) {
          for (let i = 0; i < 40; i++, await new Promise((next) => setTimeout(next, sway === 'live' ? 8 : 0))) skier.pose({ ...L.p, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -15, speed: 15, edge: 0.5, tuck, air: false, crash: 0, rail: null, normal: [0, 1, 0], yaw: 0, time: i / 60 }, { sharp: false }, 1 / 60, { x: 0, z: 0 })
          way.push(skier.loose ? [...skier.suit.uNet.value.image.data] : [])
        }
        moved.push([skier.suit.uLoose.value, way[0].some((v, i) => Math.abs(v - way[1][i]) > 0.005), way.flat().every(Number.isFinite)])
      }
      quality.sway = kept
      return { out, moved, many: skier.worn.all.length }
    })
    const { out: steps, many } = rested
    assert.ok(many > 1 && steps.slice(0, -1).every(([hidden]) => !hidden) && steps.at(-1)[0], JSON.stringify(rested))
    assert.ok(/^Take off/.test(steps[0][1]) && steps[many - 1][1] === 'Get dressed' && steps[many][1] === steps[0][1], JSON.stringify(rested))
    assert.ok(steps[1][2] < steps[0][2] && steps[many][2] === steps[0][2], JSON.stringify(rested))
    assert.deepEqual(rested.moved, [[0, false, true], [1, true, true], [1, true, true]])
    // Again from the pause menu; Escape closes the room and leaves you there.
    await page.click('#pausebtn')
    await open('#outfit')
    await page.keyboard.press('Escape')
    await closed()
    assert.deepEqual(await page.evaluate(() => [document.getElementById('pause').open, document.body.classList.contains('paused')]), [true, true])
    assert.equal((await mine()).points, one.points)
    // The next visit finds them ready, without loading the bodies.
    await page.route(/body\.bin|designer\.js/, (r) => r.abort())
    await page.reload()
    await page.waitForFunction(() => window.lauftal && document.body.classList.contains('ready'), null, { timeout: 60000 })
    assert.equal((await mine()).points, one.points, 'nothing had to be made again')
  }, { hasTouch: true }),
  () => visit('a finger scrolls the designer without changing anything', async (page) => {
    await page.click('#dressing')
    await page.waitForFunction(() => lauftal.room, null, { timeout: 60000 })
    await page.evaluate(() => lauftal.room.go('outfit', 'trousers'))
    const touch = await page.context().newCDPSession(page), send = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints })
    // Drags from the middle of something, and tells how far the panel is scrolled and what the first slider says.
    const drag = async (selector, dx, dy) => {
      const { x, y } = await page.evaluate((s) => {
        const e = document.querySelector('#designer ' + s)
        if (s.startsWith('.')) e.scrollIntoView()
        const r = e.getBoundingClientRect()
        return { x: r.x + r.width / 2 + (s.startsWith('.') ? 60 : 0), y: r.y + r.height / 2 }
      }, selector)
      const top = await page.evaluate(() => document.querySelector('#designer [data-is=panel]').scrollTop)
      await send('touchStart', [{ x, y }])
      for (let i = 1; i <= 8; i++) await send('touchMove', [{ x: x + (dx * i) / 8, y: y + (dy * i) / 8 }])
      await send('touchEnd', [])
      await page.waitForTimeout(300)
      return page.evaluate((top) => [document.querySelector('#designer [data-is=panel]').scrollTop - top, lauftal.room.look.kit.legRoom], top)
    }
    assert.deepEqual((await drag('.slide input', 0, 0))[1], 0, 'a tap')
    const [down, still] = await drag('.slide input', 4, -90)
    assert.ok(down > 40 && still === 0, `a swipe: ${down}, ${still}`)
    const [, less] = await drag('.slide input', -70, 5)
    assert.ok(less < -0.2 && less > -0.8, `sideways: ${less}`)
    const [far, same] = await drag('[data-is=bar] i', 0, 80)
    assert.ok(far > 100 && same === less, `the bar: ${far}, ${same}`)
  }, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 780 } }),
  ...['another core', 'another core, in one piece', 'this core'].map((where) => () => visit('clothes move on ' + where, async (page, ready) => {
    const cores = where !== 'this core'
    if (where !== 'another core') {
      // No worker at all, or none from a file.
      await page.addInitScript((none) => { const Real = window.Worker; window.Worker = none ? undefined : class { constructor(url, how) { if (!/^blob:/.test(url)) throw new Error('no files'); return new Real(url, how) } } }, !cores)
      await page.reload()
      await ready()
    }
    const all = await page.evaluate(async () => {
      window.requestAnimationFrame = () => 0
      const { loadBodies } = await import('./src/body/body.js'), { skier: tailor } = await import('./src/tailor.js'), { start } = await import('./src/look.js'), bodies = await loadBodies(), { skier, world, place, p, tick, stage } = lauftal, out = {}
      stage.quality.sway = 'live'
      for (const [name, fit] of [['trousers', null], ['skirt', 'skirt'], ['shorts', 'shorts']]) {
        const look = start('classic')
        if (fit) look.kit.fit = fit
        skier.become(tailor(bodies.create({ ...look.body, clothes: { skin: look.face.skin } }), look), look.kit)
        const cloth = fit ? skier.sway : skier.loose, { away } = cloth, at = world.onRun(world.runs[3], 200), fast = 12 / Math.hypot(at.dx, at.dz), took = [], follow = cloth.follow.bind(cloth), shapes = new Set(), wait = () => new Promise((next) => setTimeout(next, 12))
        place(at.x, at.z, Math.atan2(at.dx, -at.dz))
        Object.assign(p, { vx: at.dx * fast, vz: at.dz * fast })
        for (let i = 0; i < 300 && away.core.ok && !away.known; i++) tick(1 / 60, false), await wait()
        cloth.follow = (...how) => {
          const t = performance.now()
          follow(...how)
          took.push(performance.now() - t)
        }
        let furthest = 0, wild = 0
        for (let i = 0; i < 120; i++) {
          tick(1 / 60, false)
          const way = fit ? cloth.geometry.attributes.position.array : (cloth.here || away).way
          for (let k = 0; k < way.length; k += fit ? 3 : 6) furthest = Math.max(furthest, Math.hypot(way[k], way[k + 1], way[k + 2]))
          if (fit) for (let k = 0; k < way.length; k += 3) if (way[k + 1] < 0.1 || way[k + 1] > 1.4) wild++
          shapes.add(way.reduce((a, v, k) => a + v * (k % 97), 0))
          await wait()
        }
        out[name] = { there: away.core.ok && away.known, shapes: shapes.size, furthest, wild, took: took.sort((a, b) => a - b)[60], far: away.took, why: away.core.why }
      }
      return out
    })
    console.log('     clothes', JSON.stringify(all))
    for (const [name, seen] of Object.entries(all)) {
      assert.equal(seen.there, cores, name)
      assert.ok(seen.shapes > 50 && seen.furthest > 0.01 && seen.furthest < (name === 'trousers' ? 0.4 : 1.4) && !seen.wild, name + ' move')
      if (cores) assert.ok(seen.took < (name === 'trousers' ? 0.3 : 0.9) && seen.far > seen.took * 2, 'and the game hardly has to do anything for ' + name)
    }
    assert.deepEqual([all.trousers, all.skirt].map((s) => s.why.length), { 'another core': [0, 0], 'this core': [2, 1] }[where] ?? [1, 0])
  })),
  () => visit('see the skier from behind, close by and through their own eyes', async (page) => {
    const got = await page.evaluate(async () => {
      const { boneIndex } = await import('./src/skeleton.js'), L = lauftal, { eye, skier, stage, world } = L, run = world.runs[1], out = {}
      L.dropIn(run, 520)
      for (let i = 0; i < 120 && document.body.dataset.mode !== 'ski'; i++) L.tick(1 / 60, false)
      const q = world.onRun(run, 520), names = []
      const settle = (n = 60) => { for (let i = 0; i < n; i++) L.tick(1 / 60, false) }
      for (let i = 0; i < 4; i++) {
        L.place(q.x, q.z, Math.atan2(q.dx, -q.dz))
        settle()
        const c = stage.camera.position, { p } = L, head = skier.seen.value[boneIndex.head]
        out[eye.view] = { far: Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z), up: c.y - p.y, seen: skier.mesh.visible, head: head.determinant() !== 0, shadow: skier.skeleton.uniform.value[boneIndex.head].determinant() !== 0, scarf: skier.scarf.visible }
        document.getElementById('viewbtn').click()
        names.push(document.querySelector('[data-set=view] [aria-pressed=true]').textContent)
      }
      // A flip goes right round, except for who asked for less motion.
      const flip = (calm) => {
        eye.view = 'helmet'
        eye.calm = calm
        const { p } = L
        Object.assign(p, { air: true, flip: Math.PI, crash: 0 })
        eye.cut()
        eye.ski(p, 1 / 60, skier.eyes)
        return stage.camera.up.clone().applyQuaternion(stage.camera.quaternion).y
      }
      return { out, names, flip: flip(false), calm: flip(true) }
    })
    const { chase, close, helmet, wide } = got.out
    assert.deepEqual(got.names, ['Close', 'First person', 'Wide', 'Behind'])
    assert.ok(helmet.far < 2 && helmet.up > 0.9 && close.far < 4 && close.far > 1.5 && chase.far > close.far + 1.5 && wide.far > chase.far + 2, JSON.stringify(got))
    assert.deepEqual([helmet.seen, helmet.head, helmet.shadow, helmet.scarf], [true, false, true, false])
    for (const v of [chase, close, wide]) assert.ok(v.seen && v.head && v.shadow, JSON.stringify(got))
    assert.ok(got.flip < -0.5 && got.calm > 0.5, JSON.stringify(got))
  }),
  () => visit('without the designer there is a choice of outfits', async (page) => {
    const loaded = []
    page.on('request', (r) => loaded.push(r.url()))
    const now = () => page.evaluate(() => ({ outfit: lauftal.saved.outfit, look: !!lauftal.saved.look, kept: !!JSON.parse(localStorage.getItem('lauftal')).look, says: document.getElementById('outfit').textContent, label: document.getElementById('outfit-label').textContent, colour: lauftal.skier.outfit.jacket }))
    assert.equal(await page.isVisible('#dressing'), false)
    await page.evaluate(() => (lauftal.dropIn(lauftal.world.runs[1]), lauftal.act.pause()))
    const seen = [await now()]
    for (let i = 0; i < 2; i++) await page.click('#outfit'), seen.push(await now())
    assert.equal(new Set(seen.map((s) => s.colour)).size, 3, JSON.stringify(seen))
    // A design from when there was one is not worn, but it isn't lost either.
    for (const s of seen) assert.ok(s.label === 'Outfit' && s.look && s.kept && s.says !== 'Change your design', JSON.stringify(seen))
    assert.equal(await page.evaluate(() => document.getElementById('designer').open), false)
    assert.ok(!loaded.some((u) => /body\.bin|designer\.js/.test(u)))
  }, { save: JSON.stringify({ outfit: 'classic', look: start('retro') }), designer: false }),
  ...['{"bells":null,"best":null,"score":"abc","outfit":"constructor"}', '{oops'].map((save) => () => visit('damaged save ' + save, async (page) => {
    await page.click('#openmap')
    assert.ok(await page.isVisible('#map'))
    assert.equal(await page.evaluate(() => lauftal.saved.score), 0)
  }, { save })),
]
// SHARD=2/5 runs only the second fifth, and ONLY=designer only what has that in its text.
const [part, parts] = (process.env.SHARD || '1/1').split('/').map(Number), only = new RegExp(process.env.ONLY || '', 'i')
assert.ok(part >= 1 && part <= parts, 'SHARD is like 2/5')
tests.splice(0, tests.length, ...tests.filter((t, i) => i % parts === part - 1 && only.test(String(t))))
assert.ok(tests.length, 'nothing to test')
// Two at a time: with more, memory runs out.
await Promise.all([0, 1].map(async () => {
  while (tests.length) await tests.shift()()
}))
await browser.close()
server.close()
if (!process.exitCode) console.log('Browser: all checks passed')
