// The game: loads the mountain, runs the clock, and joins skier, lifts, weather, scores and screens.
import * as T from 'three'
import { loadWorld, HOME } from './world.js'
import { bring } from './bring.js'
import { spawn, step, fall, FIXED } from './sim.js'
import { Stage, U } from './light.js'
import { Terrain, loadPictures } from './terrain.js'
import { Deform } from './deform.js'
import { Weather, TIMES, WEATHERS } from './weather.js'
import { Forest } from './trees.js'
import { Props } from './props.js'
import { Lifts } from './lifts.js'
import { Skier, Crowd, OUTFITS } from './people.js'
import { Powder, Spindrift, Snowfall, Smoke } from './effects.js'
import { Eye, VIEWS } from './camera.js'
import { Sound } from './audio.js'
import { Input } from './input.js'
import { advanceAttempt, projectRun } from './run-progress.js'
import { readSave, keepKnown, merge, PROGRESS } from './save.js'
import { Passages } from './passage.js'
import { Meter } from './meter.js'
import { drawMap, toMap, MAP_W, MAP_H, COLOURS } from './map.js'
import { Pace, limits } from './pace.js'
import { CardTime } from './gputime.js'
import { Backdrop, EDGE } from './backdrop.js'
import { Ridges, Fixtures } from './cull.js'
import { cablePoint, carrierAt, loopPoint, whenAt } from './lift-lines.js'
import { clamp, mix, smooth, turnTo, hypot, minutes, sin, cos, atan2, abs, min, max, floor, PI } from './math.js'

const $ = (id) => document.getElementById(id)
const TIERS = {
  low: { lite: true, ao: false, refl: false, vol: false, shadow: 1024, close: [512, 26], ratio: 1.5, pixels: 0.8e6, first: 5.5e5, least: 3e5, samples: 0, panorama: [768, 512], grid: 64, cell: 0.155, levels: 12, woods: [700, 1300], dig: 1024, trees: [19, 45, 440, 1400], powder: 2200, drift: 34, flakes: 5000, crowd: 60 },
  medium: { ao: true, refl: true, vol: true, shadow: 2048, close: [2048, 42], ratio: 1.5, pixels: 2.1e6, first: 2.1e6, least: 4.5e5, samples: 2, grid: 160, cell: 0.14, levels: 11, woods: [1100, 2000], dig: 2048, trees: [52, 140, 1300, 3000], powder: 3800, drift: 60, flakes: 11000, crowd: 110 },
  high: { casts: 'full', ao: true, refl: true, vol: true, shadow: 2048, close: [2048, 42], ratio: 2, pixels: 4.2e6, first: 4.2e6, least: 9e5, samples: 4, grid: 192, cell: 0.12, levels: 11, woods: [1500, 2600], dig: 2048, trees: [66, 180, 2000, 4500], powder: 5000, drift: 90, flakes: 20000, crowd: 160 },
}

// Each part of a tier can also be picked on its own, over the tier.
const PARTS = {
  sharp: ['ratio', 'pixels', 'first', 'least'],
  shadows: ['shadow', 'close', 'casts'],
  smooth: ['samples'],
  terrain: ['grid', 'cell', 'levels'],
  trees: ['woods', 'trees', 'crowd'],
  snow: ['powder', 'drift', 'flakes'],
  ao: ['ao'],
  refl: ['refl'],
  vol: ['vol'],
}
const SETTINGS = [
  { key: 'sharp', name: 'Sharpness' },
  { key: 'shadows', name: 'Shadows' },
  { key: 'smooth', name: 'Smooth edges' },
  { key: 'terrain', name: 'Ground detail' },
  { key: 'trees', name: 'Trees and people' },
  { key: 'snow', name: 'Snow and spray' },
  { key: 'ao', name: 'Contact shadows', off: true },
  { key: 'refl', name: 'Reflections', off: true },
  { key: 'vol', name: 'Light in the air', off: true },
]
// On and off for the effects, three steps for everything else.
const LEVELS = (s) => (s.off ? [['low', 'Off'], ['high', 'On']] : [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])
// The tier, with the player's own choices laid over it. A choice counts only where it exists.
function withChoices(q, gfx = {}) {
  for (const [name, keys] of Object.entries(PARTS)) {
    const choice = gfx[name]
    if (!Object.hasOwn(TIERS, choice)) continue
    for (const k of keys) {
      if (TIERS[choice][k] === undefined) delete q[k]
      else q[k] = TIERS[choice][k]
    }
  }
  return q
}

// ---- What is kept between visits ----
const KEY = 'lauftal'
let stored = null
try {
  stored = localStorage.getItem(KEY)
} catch {}
const choices = { view: VIEWS, time: Object.keys(TIMES), weather: Object.keys(WEATHERS), tier: Object.keys(TIERS), outfit: Object.keys(OUTFITS) }
const saved = readSave(stored, choices)
let base = structuredClone(saved), caughtUp = () => {}
// Returns whether it worked: the browser may not allow it.
const save = () => {
  try {
    const all = merge(saved, base, readSave(localStorage.getItem(KEY), choices))
    localStorage.setItem(KEY, JSON.stringify(all))
    for (const k of PROGRESS) saved[k] = all[k]
    caughtUp()
    base = structuredClone(saved)
    return true
  } catch {
    return false
  }
}

const touch = matchMedia('(pointer: coarse)').matches
document.body.classList.toggle('touch', touch)
const asked = new URLSearchParams(location.search)
const tier = Object.hasOwn(TIERS, asked.get('graphics')) ? asked.get('graphics') : saved.tier || (touch || (navigator.hardwareConcurrency || 8) < 5 ? 'low' : 'medium')

// Where you are, for when the game has to start again: other graphics, or a lost picture.
// It is kept with this entry of the browser's history, which works even where nothing may be stored.
const leave = (place, url = location.href) => {
  try {
    history.replaceState({ ...history.state, [KEY]: JSON.stringify(place) }, '', url)
  } catch {}
  location.reload()
}
const cameBack = () => {
  try {
    const { [KEY]: place, ...rest } = history.state || {}
    if (!place) return
    history.replaceState(rest, '')
    return JSON.parse(place)
  } catch {}
}

const metres = (m) => (m >= 10000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m).toLocaleString('en') + ' m')
const escape = (s) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`)

async function start() {
  const bar = $('bar')
  const wait = (f, text) => {
    bar.style.transform = `scaleX(${f})`
    $('loading').textContent = text
    return new Promise((r) => setTimeout(r, 30))
  }
  await wait(0.08, 'Grooming the pistes')
  const [world] = await Promise.all([
    loadWorld((name) => bring('./world/' + name)),
    loadPictures(),
    document.fonts.load('600 20px Barlow').catch(() => {}),
    document.fonts.load('italic 800 20px Peak').catch(() => {}),
  ])
  await wait(0.4, 'Planting the forest')
  const quality = withChoices({ ...TIERS[tier] }, saved.gfx)
  quality.most = quality.pixels
  // Phones and tablets have less memory to spare, and pixels too small for smoothed edges to matter.
  // The player's own choice counts here too, up to 2 samples: more is too costly on a phone.
  if (touch) Object.assign(quality, { dig: 1024, samples: min(quality.samples, 2) })
  const stage = new Stage($('view'), quality), fixtures = new Fixtures(new Ridges(world), quality.lite ? EDGE : 0, quality.lite ? 2.5 : 1.5), terrain = new Terrain(world, stage, fixtures), deform = new Deform(stage.renderer, quality)
  const weather = new Weather(stage, terrain)
  await wait(0.55, 'Starting the lifts')
  const forest = new Forest(world, stage, fixtures.ridges)
  await wait(0.7, 'Lighting the stoves')
  const props = new Props(world, stage, fixtures), lifts = new Lifts(world, stage, fixtures), crowd = new Crowd(world, stage, quality.crowd)
  const powder = new Powder(stage, quality.powder), drift = new Spindrift(world, stage, quality.drift), flakes = new Snowfall(stage, quality.flakes)
  new Smoke(stage, props.chimneys)
  const skier = new Skier(stage, world, OUTFITS[saved.outfit]), eye = new Eye(stage.camera, world), sound = new Sound()
  const backdrop = quality.lite ? new Backdrop(stage, terrain, forest) : null
  stage.lighten()
  await wait(0.9, 'Printing the piste map')
  const chart = drawMap(world)
  sound.on = saved.sound
  eye.view = saved.view
  weather.time = saved.time
  if (saved.weather) weather.set(saved.weather)
  weather.look = null
  weather.hurry()
  const names = (list) => list.map((t) => t.name)
  caughtUp = () => {
    keepKnown(saved, { runs: world.runs.map((r) => r.n), bells: world.bells.map((b) => b.id), trails: names(world.trails), links: names(world.links) })
    for (const b of props.bells) b.got = saved.bells.includes(b.id)
  }
  caughtUp()
  base = structuredClone(saved)
  const lessMotion = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => (eye.calm = lessMotion.matches)
  lessMotion.addEventListener('change', calm)
  calm()

  // ---- State ----
  let lost = false // the picture: see below
  const since = cameBack() || {}
  let mode = 'lobby', paused = false, mapOpen = false, p = spawn(world, HOME.x, HOME.z - 40, 0), left = 0, clock = 0, was = null
  let attempt = null, atHome = false, ride = null, filled = 0, onPiste = null, near = null, banked = 0
  const idle = { steer: 0, tuck: 0, brake: 0, jump: false, sharp: false }
  const session = { points: 0, runs: 0 }
  const tour = { run: world.runs[0], s: 300 }
  let ready = 0 // s, how long it took to load
  let peak = world.peaks.find((q) => q.id === 'silber')

  let needsDraw = true // a paused game is drawn only when something has changed
  const meter = new Meter()
  // Keep it smooth: fewer pixels when frames take too long.
  const bounds = () => limits(innerWidth, innerHeight, devicePixelRatio, { least: quality.least, most: quality.most, ratio: quality.ratio })
  const pace = new Pace(quality.first, ...bounds(), quality.lite)
  if (saved.spare) pace.spare(true)
  let sharp = 1 // how much of the full picture is drawn: see pace.js
  const size = () => {
    pace.fit(...bounds())
    quality.pixels = pace.pixels
    stage.size(innerWidth, innerHeight)
    sharp = stage.sharpen(innerWidth, innerHeight, quality.pixels)
    $('mini').width = $('mini').height = 2 * $('mini').clientWidth || 260
    needsDraw = true
  }
  // New pictures of the right size take a while to make, and turning a phone sends a whole row of
  // these: wait for the last one.
  let sizing = 0
  addEventListener('resize', () => {
    clearTimeout(sizing)
    sizing = setTimeout(size, 200)
  })
  size()

  // ---- Little messages ----
  let toastLeft = 0
  const toast = (text, small = '') => {
    $('toast').innerHTML = `<b>${escape(text)}</b>${small ? `<span>${escape(small)}</span>` : ''}`
    $('toast').classList.add('on')
    toastLeft = 3.4
  }
  let trickLeft = 0
  const trick = (name, points, links) => {
    $('trick').innerHTML = `<b>${escape(name)}</b><span>${links > 1 ? `${links} in a row, ` : ''}+${points}</span>`
    $('trick').className = 'on'
    trickLeft = 2.4
  }
  let blackout = null
  const cut = (then) => {
    if (blackout) return
    $('fade').classList.add('on')
    blackout = setTimeout(() => {
      blackout = null
      then()
      $('fade').classList.remove('on')
    }, 330)
  }

  // ---- Going places ----
  const setMode = (m) => {
    mode = m
    document.body.dataset.mode = m
  }
  function place(x, z, yaw) {
    p = spawn(world, x, z, yaw)
    banked = 0
    was = null
    attempt = null
    left = 0
    eye.cut()
    skier.reset()
    input.clear()
    pace.again()
    powder.age.fill(1e3)
    atHome = hypot(x - HOME.x, z - HOME.z) < 90
    setMode('ski')
  }
  function dropIn(run, s = 26) {
    const q = world.onRun(run, s)
    place(q.x, q.z, atan2(q.dx, -q.dz))
    // A push out of the start.
    p.vx = sin(p.yaw) * 4.5
    p.vz = -cos(p.yaw) * 4.5
    if (s < 100) begin(run, s)
    toast(run.n ? `${run.n}  ${run.name}` : run.name, `${metres(run.length)} long, ${metres(run.drop)} down`)
  }
  const begin = (run, s) => {
    attempt = { run, t: 0, s, furthest: s, onRun: true, done: 0, top: 0, points: session.points, going: false }
  }
  function board(line) {
    const i = lifts.next(line)
    ride = { line, i, t: 0, jumped: false }
    eye.cut()
    setMode('ride')
    toast(line.name, `${metres(line.length)}, up ${metres(line.towers.at(-1).base - line.towers[0].base)}`)
    // Bring that carrier to the platform.
    lifts.time = whenAt(line, lifts.time, i / line.count, 9, 13)
  }
  // Go on to the last stretch before the top.
  function skipRide() {
    if (!ride || ride.jumped) return
    ride.jumped = true
    cut(() => {
      if (!ride) return
      const { line, i } = ride, goal = line.length - (line.drag ? 40 : 110)
      lifts.time = whenAt(line, lifts.time, i / line.count, goal, line.length - 5)
      eye.cut()
    })
  }
  function getOff() {
    const { line } = ride, end = line.towers.at(-1)
    ride = null
    if (line.top) {
      const run = world.runs.find((r) => r.from === line.top.id), q = world.onRun(run, 12)
      place(q.x, q.z, atan2(q.dx, -q.dz))
      const others = world.runs.filter((r) => r.from === line.top.id)
      toast(line.top.name, others.map((r) => `${r.n} ${r.name}`).join(', '))
    } else if (line.beside) {
      const run = world.runs.find((r) => r.n === line.beside)
      let best = 0, d0 = 1e9
      for (let s = 0; s < run.length; s += 8) {
        const q = world.onRun(run, s), d = hypot(q.x - end.x, q.z - end.z)
        if (d < d0) [best, d0] = [s, d]
      }
      const q = world.onRun(run, best + 14)
      place(q.x, q.z, atan2(q.dx, -q.dz))
      toast(`${run.n}  ${run.name}`, 'Joining further down')
    } else place(end.x - line.dz * 6, end.z + line.dx * 6, atan2(-line.dx, line.dz))
  }
  function home() {
    ride = null
    place(HOME.x, HOME.z - 55, 0)
    p.yaw = PI
    atHome = true
    toast('Lauftal', 'Ski up to a lift station to ride up')
  }

  // ---- What the physics reports ----
  const emit = (what, e) => {
    if (what === 'land') {
      sound.land(e.hit, e.soft)
      eye.shake = max(eye.shake, clamp(e.hit / 9))
      if (e.hit > 2.2) powder.burst(p.x, p.y, p.z, p.vx, p.vz, min(6, 1 + e.hit * 0.42) * (e.soft ? 1.2 : 0.8), floor(10 + e.hit * (e.soft ? 7 : 4)))
    } else if (what === 'air') {
      if (e.jumped) sound.jump()
    } else if (what === 'trick') {
      trick(e.name, e.points, e.links)
      sound.trick(e.links)
    } else if (what === 'bank') {
      session.points += e
      saved.score += e
    } else if (what === 'fall') {
      sound.fall()
      eye.shake = 1.6
      powder.burst(p.x, p.y, p.z, p.vx, p.vz, min(7, 2 + e.hit * 0.4), 80)
    } else if (what === 'hit') {
      if (e.tree && !e.tree.rock) powder.shake(e.tree)
    } else if (what === 'rail') sound.rail()
    else if (what === 'lost') cut(() => {
      const s = onPiste || { run: world.runs[0], s: 40 }, q = world.onRun(s.run, s.s)
      place(q.x, q.z, atan2(q.dx, -q.dz))
      toast('Edge of the ski area', 'Back to the last piste')
    })
  }

  // ---- Runs, trails and bells ----
  const medal = (run, t) => {
    const pace = run.length / t, par = { blue: 19, red: 20.5, black: 17 }[run.colour]
    return pace > par ? 'gold' : pace > par * 0.8 ? 'silver' : pace > par * 0.62 ? 'bronze' : ''
  }
  const passages = new Passages()
  function progress(dt) {
    const s = p.snow, run = s.run && s.edge < 1.5 ? s.run : null
    if (run) {
      const { along } = s
      onPiste = { run, s: along }
      if (run.n && along < 110 && attempt?.run !== run && !p.air) {
        // Several runs share a summit: whichever you settle on counts.
        const from = projectRun(run, p.x, p.z, 0, 120)
        if (from !== null) {
          const t = attempt && attempt.t < 25 ? attempt.t : 0
          begin(run, from)
          attempt.t = t
        }
      }
      if (run.link && passages.at(run, along) && !saved.links.includes(run.name)) {
        saved.links.push(run.name)
        toast(run.name, `Traverse ${saved.links.length} of ${world.links.length}`)
        save()
      }
    }
    if (attempt) advanceAttempt(attempt, p, dt)
    if (s.trail) {
      const t = s.trail
      if (passages.at(t, s.trailAlong) && !saved.trails.includes(t.name)) {
        saved.trails.push(t.name)
        toast(t.name, `Forest trail ${saved.trails.length} of ${world.trails.length}`)
        sound.finish()
        save()
      }
    }
    for (const b of props.bells) if (!b.got && hypot(b.x - p.x, b.z - p.z) < 2.6 && abs(b.y + 1 - p.y) < 3.2) {
      b.got = true
      saved.bells.push(b.id)
      sound.cowbell(4)
      powder.burst(b.x, b.y + 1, b.z, p.vx, p.vz, 2, 25)
      toast('Cowbell!', `${saved.bells.length} of ${props.bells.length} found`)
      save()
    }
    // Everything ends at the base.
    const d = hypot(p.x - HOME.x, p.z - HOME.z)
    if (d < 42 && !atHome) {
      atHome = true
      arrive()
    } else if (d > 240) atHome = false
    saved.top = max(saved.top, p.crash ? 0 : p.speed)
  }
  function arrive() {
    const a = attempt
    session.runs++
    if (p.chain) emit('bank', p.chain)
    p.chain = 0
    saved.down += max(0, p.descent - banked)
    banked = p.descent
    sound.finish()
    let html
    if (a && a.done > a.run.length * 0.72) {
      const old = saved.best[a.run.n], best = !old || a.t < old, m = medal(a.run, a.t)
      if (best) saved.best[a.run.n] = a.t
      const n = Object.keys(saved.best).length
      html = `<h2><i class="disc ${a.run.colour}">${a.run.n}</i>${escape(a.run.name)}</h2><p class="big">${minutes(a.t)}${m ? `<em class="medal ${m}">${m}</em>` : ''}</p><p>${best ? (old ? (old - a.t < 0.05 ? 'A new best time' : `${minutes(old - a.t)} faster than before`) : 'First time down') : `Best ${minutes(old)}`}</p><p>${Math.round(a.top * 3.6)} km/h top speed, ${session.points - a.points} points</p><p>${n} of ${world.runs.length} runs skied</p>`
    } else html = `<h2>Back at the base</h2><p class="big">${metres(p.descent)} down</p><p>${metres(p.distance)} skied, ${Math.round(p.top * 3.6)} km/h top speed</p><p>Stay on one run from top to bottom to set a time.</p>`
    $('result').innerHTML = html
    $('result').classList.add('on')
    resultLeft = 11
    attempt = null
    save()
  }
  let resultLeft = 0

  // ---- Screens ----
  // The menus are real dialogs: only what is in them can be reached. Closing one gives the focus
  // back to the button that opened it, or to the skier.
  let pauseOpener = null, mapOpener = null
  const focus = (e) => (e && e !== document.body ? e : $(mode === 'lobby' ? 'go' : 'view')).focus({ preventScroll: true })
  const show = (dialog) => (dialog.showModal ? dialog.showModal() : dialog.setAttribute('open', ''))
  const hide = (dialog) => (dialog.close ? dialog.close() : dialog.removeAttribute('open'))
  function refresh() {
    needsDraw = true
    const dialog = lost ? $('gone') : mapOpen ? $('map') : paused ? $('pause') : null
    for (const d of [$('map'), $('pause')]) if (d.open && d !== dialog) hide(d)
    if (dialog && !dialog.open) show(dialog)
    $('again').hidden = mode !== 'ski'
    document.body.classList.toggle('paused', paused)
    document.body.classList.toggle('mapping', mapOpen)
    $('sound').textContent = sound.on ? 'Sound on' : 'Sound off'
    $('sound').setAttribute('aria-pressed', sound.on)
    for (const id of ['when', 'when2']) $(id).textContent = TIMES[weather.time].name
    for (const id of ['sky', 'sky2']) $(id).textContent = weather.fixed ? WEATHERS[weather.kind].name : 'Changing weather'
    $('meter').textContent = saved.meter ? 'Shown' : 'Hidden'
    $('meter').setAttribute('aria-pressed', saved.meter)
    $('frames').hidden = !saved.meter
    $('spare').textContent = saved.spare ? '30 a second, saves battery' : 'As many as run well'
    $('spare').setAttribute('aria-pressed', saved.spare)
    if (paused) report()
    $('viewname').textContent = { chase: 'Behind', wide: 'Wide', helmet: 'Helmet' }[eye.view]
    const custom = Object.keys(saved.gfx || {}).length > 0
    for (const b of document.querySelectorAll('.tiers button')) {
      const group = b.closest('[data-gfx]')
      if (!group) b.setAttribute('aria-pressed', !custom && b.dataset.tier === tier)
      else {
        const s = SETTINGS.find((q) => q.key === group.dataset.gfx)
        // An effect that is on or off has no medium step to show.
        const now = (saved.gfx || {})[s.key] || (s.off ? (quality[s.key] ? 'high' : 'low') : tier)
        b.setAttribute('aria-pressed', now === b.dataset.level)
      }
    }
    $('outfit').textContent = OUTFITS[saved.outfit].name
    for (const b of document.querySelectorAll('#peaks button')) b.setAttribute('aria-pressed', b.dataset.id === peak.id)
  }
  const cycle = (list, now) => list[(list.indexOf(now) + 1) % list.length]
  const act = {
    pause(opener = document.activeElement) {
      if (mapOpen) return act.map()
      if (mode === 'lobby') return
      // Leaving the pause screen is when the settings you picked take effect.
      if (paused && changed) return applyGfx()
      paused = !paused
      if (paused) pauseOpener = opener
      input.clear()
      refresh()
      focus(paused ? $('resume') : pauseOpener)
    },
    map(opener = document.activeElement) {
      mapOpen = !mapOpen
      input.clear()
      if (mapOpen) {
        mapOpener = opener
        showMap()
      }
      refresh()
      // The arrow keys scroll whatever has the focus.
      focus(mapOpen ? [$('map'), document.querySelector('.split'), $('list')].find((e, i) => i > 1 || e.scrollHeight > e.clientHeight + 1) : mapOpener)
    },
    view() {
      if (mode !== 'ski' || paused || mapOpen) return
      saved.view = eye.view = cycle(VIEWS, eye.view)
      eye.cut()
      save()
      refresh()
    },
    meter() {
      saved.meter = !saved.meter
      $('now').textContent = ''
      save()
      refresh()
    },
    time() {
      saved.time = weather.time = cycle(Object.keys(TIMES), weather.time)
      if (mode === 'lobby' || backdrop) weather.light(1e3) // the panorama can't keep up with a quick change
      save()
      refresh()
    },
    weather() {
      const list = ['', ...Object.keys(WEATHERS)]
      saved.weather = cycle(list, weather.fixed ? weather.kind : '')
      if (saved.weather) weather.set(saved.weather)
      else weather.set(weather.kind, false)
      if (mode === 'lobby') weather.hurry()
      save()
      refresh()
    },
    lift() {
      if (paused || mapOpen) return
      if (mode === 'ride') skipRide()
      else if (mode === 'ski' && near) {
        const line = near
        cut(() => board(line))
      }
    },
    jump() {
      if (mode === 'ride' && !paused && !mapOpen) skipRide()
    },
    reset() {
      if (mode !== 'ski' || paused || mapOpen) return
      const s = p.safe
      cut(() => {
        const keep = attempt, down = banked, { descent, distance, top } = p
        place(s.x, s.z, s.yaw)
        Object.assign(p, { descent, distance, top })
        attempt = keep
        banked = down
      })
    },
  }
  const input = new Input($('view'), (name) => lost || act[name]?.(), () => mode !== 'lobby' && !paused && !mapOpen)
  for (const id of ['map', 'pause']) {
    $(id).addEventListener('cancel', (e) => {
      e.preventDefault()
      act[id]()
    })
    // A phone's back gesture can close it without asking.
    $(id).addEventListener('close', () => !$(id).open && !lost && (id === 'map' ? mapOpen : paused && !mapOpen) && act[id]())
  }

  // The piste map, with every top as a button.
  const ctx = $('chart').getContext('2d')
  $('chart').width = MAP_W
  $('chart').height = MAP_H
  const pins = [...world.peaks.map((q) => ({ name: q.name, x: q.x, z: q.z, go: () => dropIn(world.runs.find((r) => r.from === q.id)) })), { name: 'Lauftal', x: 0, z: 30, go: home }]
  for (const pin of pins) {
    const b = document.createElement('button'), [x, y] = toMap(pin.x, pin.z)
    b.className = 'pin'
    b.style.left = (x / MAP_W) * 100 + '%'
    b.style.top = (y / MAP_H) * 100 + '%'
    b.setAttribute('aria-label', 'Go to ' + pin.name)
    b.title = pin.name
    b.onclick = () => leaveMap(pin.go)
    $('sheet').append(b)
  }
  const leaveMap = (go) => cut(() => {
    mapOpen = paused = false
    ride = null
    go()
    refresh()
    focus($('view'))
  })
  function showMap() {
    ctx.drawImage(chart, 0, 0)
    for (const b of props.bells) if (b.got) {
      const [x, y] = toMap(b.x, b.z)
      ctx.fillStyle = '#f0a51e'
      ctx.beginPath()
      ctx.arc(x, y, 5, 0, 7)
      ctx.fill()
    }
    if (mode !== 'lobby') arrow(ctx, ...toMap(p.x, p.z), p.yaw, 13)
    const row = (r) => {
      const t = saved.best[r.n], m = t && medal(r, t)
      return `<button data-run="${r.n}"><i class="disc ${r.colour}">${r.n}</i><span>${escape(r.name)}<small>${metres(r.length)}, ${metres(r.drop)} down${world.lit.has(r.n) ? ', lit at night' : ''}</small></span><b>${t ? minutes(t) : ''}${m ? `<em class="medal ${m}">${m}</em>` : ''}</b></button>`
    }
    $('list').innerHTML = world.peaks.slice().sort((a, b) => b.y - a.y).map((q) => `<h3>${escape(q.name)}</h3>` + world.runs.filter((r) => r.from === q.id).map(row).join('')).join('')
    $('tally').textContent = `${Object.keys(saved.best).length}/${world.runs.length} runs, ${saved.trails.length}/${world.trails.length} forest trails, ${saved.links.length}/${world.links.length} traverses, ${saved.bells.length}/${props.bells.length} cowbells`
    for (const b of $('list').querySelectorAll('button')) b.onclick = () => leaveMap(() => dropIn(world.runs.find((r) => r.n === +b.dataset.run)))
  }
  function arrow(g, x, y, yaw, r) {
    g.save()
    g.translate(x, y)
    g.rotate(yaw)
    g.beginPath()
    g.moveTo(0, -r)
    g.lineTo(r * 0.72, r * 0.8)
    g.lineTo(0, r * 0.4)
    g.lineTo(-r * 0.72, r * 0.8)
    g.closePath()
    g.fillStyle = '#ff5a1f'
    g.strokeStyle = '#fff'
    g.lineWidth = r * 0.24
    g.lineJoin = 'round'
    g.stroke()
    g.fill()
    g.restore()
  }
  const mini = $('mini').getContext('2d')
  function drawMini() {
    const n = $('mini').width, zoom = (n / 260) * 1.15, [x, y] = toMap(p.x, p.z)
    mini.fillStyle = '#e8f1f8'
    mini.fillRect(0, 0, n, n)
    mini.save()
    mini.translate(n / 2, n / 2)
    mini.scale(zoom, zoom)
    mini.drawImage(chart, -x, -y)
    mini.restore()
    arrow(mini, n / 2, n / 2, p.yaw, n * 0.055)
  }

  for (const q of world.peaks.slice().sort((a, b) => a.x - b.x)) {
    const b = document.createElement('button')
    b.dataset.id = q.id
    b.innerHTML = `${escape(q.name)}<small>${Math.round(1040 + q.y).toLocaleString('en')} m</small>`
    b.onclick = () => {
      peak = q
      sound.wake()
      sound.click()
      tour.run = world.runs.find((r) => r.from === q.id)
      tour.s = 60
      eye.cut()
      refresh()
    }
    $('peaks').append(b)
  }
  const click = (id, f) => ($(id).onclick = () => {
    sound.wake()
    sound.click()
    f()
  })
  // From the keyboard, the focus comes back to the button; after a click the keys belong to the skier.
  const opens = (id, name) => ($(id).onclick = (e) => {
    sound.wake()
    sound.click()
    act[name](e.detail && mode !== 'lobby' && !paused ? null : $(id))
  })
  click('go', () => cut(() => {
    dropIn(world.runs.find((r) => r.from === peak.id))
    focus($('view'))
  }))
  click('village', () => cut(() => {
    home()
    focus($('view'))
  }))
  opens('openmap', 'map')
  opens('openmap2', 'map')
  click('closemap', () => act.map())
  click('resume', () => act.pause())
  click('again', () => {
    act.pause()
    act.reset()
  })
  click('quit', () => cut(() => {
    paused = false
    ride = null
    setMode('lobby')
    tour.s = 60
    eye.cut()
    refresh()
    focus($('go'))
    applyGfx()
  }))
  click('when', act.time)
  click('when2', act.time)
  click('sky', act.weather)
  click('sky2', act.weather)
  click('viewname', () => {
    saved.view = eye.view = cycle(VIEWS, eye.view)
    eye.cut()
    save()
    refresh()
  })
  click('outfit', () => {
    saved.outfit = cycle(Object.keys(OUTFITS), saved.outfit)
    skier.dress(OUTFITS[saved.outfit])
    save()
    refresh()
  })
  click('sound', () => {
    saved.sound = sound.toggle()
    save()
    refresh()
  })
  click('meter', act.meter)
  click('spare', () => {
    saved.spare = !saved.spare
    pace.spare(saved.spare)
    save()
    refresh()
  })
  click('copy', async () => {
    const lines = meter.summary().map((r) => `${r.name}: ${[...words(r), ...load(r)].join(', ')} (${Math.round(r.seconds)} s)`)
    const text = [`Alpenlauf ${$('build').textContent}, ${tier}, ${innerWidth}x${innerHeight} at ${devicePixelRatio}, drawn at ${stage.drawn.join('x')}`, about(), ...lines].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      $('copy').textContent = 'Copied'
    } catch {
      $('copy').textContent = 'Copying is not allowed here'
    }
    setTimeout(() => ($('copy').textContent = 'Copy the numbers'), 2500)
  })
  const whereabouts = (why) => ({
    why, points: session.points, runs: session.runs, kind: weather.kind,
    peak: peak.id, mode, atHome, banked, attempt: attempt && { ...attempt, run: attempt.run.name },
    ...(mode === 'ski' && { at: [p.safe.x, p.safe.z, p.safe.yaw] }),
    ...(mode === 'ride' && { ride: { ...ride, line: ride.line.name }, liftTime: lifts.time }),
    // Paused, everything stays exactly as it is. Otherwise you start again from a safe spot.
    ...(paused && mode !== 'lobby' && { player: { ...p, snow: undefined }, left }),
  })
  function comeBack({ why, points, runs, kind, at, attempt: a, ride: r, liftTime, player, ...more }) {
    peak = world.peaks.find((q) => q.id === more.peak) || peak
    if (Object.hasOwn(WEATHERS, kind) && !weather.fixed) {
      weather.set(kind, false)
      weather.hurry()
    }
    if (points > 0) session.points = points
    if (runs > 0) session.runs = runs
    const line = world.lines.find((l) => l.name === r?.line), sound = (list) => list.every(Number.isFinite)
    if (line && r.i < line.count && sound([r.i, r.t, liftTime])) {
      place(line.towers[0].x, line.towers[0].z, 0)
      ride = { ...r, line, done: false }
      lifts.time = liftTime
      setMode('ride')
    } else if (at?.length === 3 && sound(at)) {
      place(...at)
      const run = world.pistes.find((q) => q.name === a?.run)
      if (run && sound([a.t, a.s, a.furthest, a.done])) attempt = { ...a, run }
    } else return refresh()
    if (player && sound([player.x, player.y, player.z, player.yaw, player.vx, player.vy, player.vz])) {
      Object.assign(p, player, { snow: world.surface(player.x, player.z, player.y) })
      left = more.left || 0
    }
    atHome = !!more.atHome
    banked = more.banked || 0
    toast(why, 'Back where you were')
    tick(0) // the camera and everything around you
    if (player) act.pause()
    else refresh()
    focus($(player ? 'resume' : 'view'))
  }
  // Phones sometimes take the graphics card away. Nothing can be drawn then, and the only sure way
  // out is to start again.
  $('view').addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    lost = true
    input.clear()
    save()
    sound.away(true)
    refresh()
    $('restart').focus({ preventScroll: true })
    restart()
  })
  // By itself only while you are looking, and not over and over.
  const restart = () => {
    if (lost && !document.hidden && !((since.again || 0) > 1 && performance.now() < 60000)) setTimeout(again, 900)
  }
  const again = () => leave({ ...whereabouts('The picture is back'), again: (since.again || 0) + (performance.now() < 60000 ? 1 : 0) })
  $('restart').onclick = again
  $('gone').addEventListener('cancel', (e) => e.preventDefault())
  // The other pictures need other models and maps, so the game starts again, right where you were.
  for (const b of document.querySelectorAll('.tiers button')) if (b.dataset.tier) b.addEventListener('click', () => {
    if (b.dataset.tier === tier || blackout) return
    saved.tier = b.dataset.tier
    saved.gfx = {}
    const kept = save()
    const url = new URL(location.href)
    // Where nothing can be stored, the address has to say it.
    if (kept) url.searchParams.delete('graphics')
    else url.searchParams.set('graphics', b.dataset.tier)
    leave(whereabouts(`Graphics: ${b.dataset.tier}`), url)
  })
  // Every graphics setting can be picked on its own, on top of the tier.
  const gfxBox = $('gfx')
  for (const s of SETTINGS) {
    const row = document.createElement('div'), label = document.createElement('span'), group = document.createElement('div')
    label.textContent = s.name
    group.className = 'tiers'
    group.dataset.gfx = s.key
    group.setAttribute('role', 'group')
    group.setAttribute('aria-label', s.name)
    for (const [level, word] of LEVELS(s)) {
      const b = document.createElement('button')
      b.textContent = word
      b.dataset.level = level
      group.append(b)
    }
    row.append(label, group)
    gfxBox.append(row)
  }
  // A setting is kept at once, but the game starts again only when the pause screen closes,
  // so the settings you picked cost one start between them, not one each.
  let changed = false
  const applyGfx = () => {
    if (!changed || blackout) return
    changed = false
    const place = whereabouts('Graphics: your own settings')
    // Come back skiing where you stood, not at the pause screen again.
    leave(paused ? { ...place, at: mode === 'ski' ? [p.x, p.z, p.yaw] : undefined, player: undefined } : place)
  }
  gfxBox.addEventListener('click', (e) => {
    const b = e.target.closest('button'), s = b && SETTINGS.find((q) => q.key === b.parentElement.dataset.gfx)
    if (!s || blackout || b.getAttribute('aria-pressed') === 'true') return
    sound.wake()
    sound.click()
    saved.gfx = { ...(saved.gfx || {}), [s.key]: b.dataset.level }
    changed = true
    save()
    refresh()
  })
  opens('pausebtn', 'pause')
  opens('mapbtn', 'map')
  click('viewbtn', act.view)
  click('prompt', act.lift)
  $('full').hidden = !document.fullscreenEnabled
  click('full', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}))
  // Every time, not only the first: after a phone call, say, the browser waits for a touch before it goes on.
  for (const e of ['pointerdown', 'pointerup', 'keydown']) addEventListener(e, () => sound.wake())
  document.addEventListener('visibilitychange', () => {
    if (lost) return restart()
    sound.away(document.hidden)
    meter.skip()
    needsDraw = true
    if (!document.hidden) return
    save()
    if (mode !== 'lobby' && !paused && !mapOpen) act.pause()
  })
  addEventListener('pagehide', save)

  // ---- Every frame ----
  const shown = {}, text = (id, v) => shown[id] !== v && ($(id).textContent = shown[id] = v)
  let frame = 0
  function hud(dt) {
    frame++
    toastLeft -= dt
    if (toastLeft < 0) $('toast').classList.remove('on')
    trickLeft -= dt
    if (trickLeft < 0) $('trick').className = ''
    resultLeft -= dt
    if (resultLeft < 0) $('result').classList.remove('on')
    if (mode === 'lobby') return
    if (frame % 3 === 0) {
      text('speed', Math.round(mode === 'ride' ? ride.line.timing && ({ gondola: 7, chair_lift: 5 }[ride.line.kind] || 3.4) * 3.6 : p.speed * 3.6) + '')
      text('height', Math.round(1040 + p.y).toLocaleString('en') + ' m')
      const s = p.snow, run = s.trail || (s.edge < 3 ? s.run : null), name = mode === 'ride' ? ride.line.name : run ? run.name : 'Off piste'
      text('where', name)
      text('disc', mode === 'ski' && run?.n ? run.n + '' : '')
      $('disc').className = 'disc ' + (mode === 'ski' && run ? run.colour : 'none')
      text('snow', mode === 'ride' ? metres(ride.line.length) : s.type !== 'powder' ? s.name : s.light > 0.72 ? 'Light, deep powder' : s.light < 0.3 ? 'Firm powder' : s.name)
      text('clock', mode === 'ski' && attempt?.going ? minutes(attempt.t) : '')
      const sum = session.points + (p.chain || 0)
      text('points', sum ? sum.toLocaleString('en') + ' points' : '')
      text('note', mode === 'ride' ? `Up ${metres(ride.line.towers.at(-1).base - ride.line.towers[0].base)}` : s.note)
    }
    if (frame % 8 === 0) {
      drawMini()
      near = null
      if (mode === 'ski' && !p.crash) for (const l of world.lines) if (hypot(p.x - l.towers[0].x, p.z - l.towers[0].z) < (l.drag ? 16 : 25) && p.speed < 14) near = l
      const say = mode === 'ride' ? (ride.jumped ? '' : 'Skip the ride') : near ? 'Ride ' + near.name : ''
      if (shown.prompt !== say) {
        $('prompt').innerHTML = say ? (touch ? '' : '<kbd>E</kbd>') + escape(say) : ''
        $('prompt').classList.toggle('on', !!say)
        shown.prompt = say
      }
    }
  }

  // Tracks: one groove for each ski, deeper on the outside ski and in soft snow. On a groomed run
  // they are only scratches, 1 to 3 cm deep.
  function mark(v) {
    const sx = cos(v.yaw), sz = sin(v.yaw), fx = sin(v.yaw), fz = -cos(v.yaw), now = [-1, 1].map((s) => [v.x + sx * s * 0.17 + fx * 0.3, v.z + sz * s * 0.17 + fz * 0.3])
    const deck = world.deck(v.x, v.z, v.y)
    if (!v.air && !v.rail && was && v.speed > 0.15 && !deck && hypot(now[0][0] - was[0][0], now[0][1] - was[0][1]) < 4) {
      const s = v.snow, soft = (1 - s.hard) * (s.type === 'powder' ? 0.6 + 0.4 * s.light : 1), skid = abs(sin(v.slip)), depth = 0.006 + 0.075 * soft * soft + U.uFresh.value * 0.25 + abs(v.edge) * 0.025 * (0.3 + soft), width = v.crash ? 0.34 : 0.055 + 0.05 * soft + skid * 0.42 * clamp(v.speed / 6)
      // In powder the legs plough a trench, and the skis cut two ruts in its floor.
      const light = s.type === 'powder' ? s.light : 1, sink = v.sink || 0, mid = (q) => [(q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2], from = mid(was), to = mid(now)
      if (sink > 0.08) deform.groove(...from, ...to, mix(0.17, 0.27, light) + 0.14 * sink + skid * 0.3, sink * 0.94, 0.05 + sink * 0.2 + (1 - light) * (0.05 + 0.12 * abs(v.edge) + 0.1 * skid), v.edge > 0.15 ? -1 : v.edge < -0.15 ? 1 : 0, light)
      for (const k of [0, 1]) {
        const outer = (k ? 1 : -1) * v.edge < 0 ? 1 : 0.62
        deform.groove(was[k][0], was[k][1], now[k][0], now[k][1], width, sink + depth * outer * (1 - 0.55 * skid), (sink > 0.08 ? 0 : 1) * depth * (0.45 + 1.2 * abs(v.edge) + 1.5 * skid), v.edge > 0.1 ? -1 : v.edge < -0.1 ? 1 : 0, light)
      }
    }
    was = v.air || v.rail ? null : now
  }

  const view = {}
  let old = null
  function skiing(dt) {
    const keys = input.read(dt)
    left = min(left + dt, 0.1)
    while (left >= FIXED) {
      old = { x: p.x, y: p.y, z: p.z, yaw: p.yaw }
      step(p, keys, world, FIXED, emit)
      progress(FIXED)
      left -= FIXED
    }
    const k = left / FIXED, a = old && hypot(old.x - p.x, old.z - p.z) < 3 ? old : p
    Object.assign(view, p, { x: mix(a.x, p.x, k), y: mix(a.y, p.y, k), z: mix(a.z, p.z, k), yaw: a.yaw + turnTo(a.yaw, p.yaw) * k })
    const s = p.snow
    if (!p.air && !p.crash && !p.rail) {
      const v = p.speed, skid = abs(sin(p.slip)) * smooth(3, 10, v), bite = abs(p.edge) * smooth(6, 20, v), soft = s.type === 'powder' ? 0.12 + 0.88 * s.light : s.type === 'ice' ? 0 : 0.35 + min(0.4, U.uFresh.value * 2)
      const amount = clamp(bite * 0.75 + skid * 0.9 + p.brake * smooth(2, 9, v) * 0.8) * (s.type === 'ice' ? 0.35 : 0.65 + 0.35 * soft)
      if (amount > 0.05) powder.spray(p, amount, abs(p.slip) > 0.12 ? -Math.sign(p.slip) : p.edge > 0 ? -1 : 1, soft, dt)
      if (s.type === 'powder') powder.deep(p, dt)
    } else if (p.crash && p.speed > 2) powder.spray(p, 0.7, Math.random() < 0.5 ? 1 : -1, 0.8, dt)
    powder.who.value.set(view.x, view.y + 0.75 - (view.sink || 0) * 0.5, view.z)
    mark(view)
    eye.turn = input.look
    eye.ski(view, dt)
    skier.show(eye.view !== 'helmet' || !!p.crash)
    skier.pose(view, keys, dt, U.uWind.value)
    return view
  }
  const at = new T.Vector3()
  function riding(dt) {
    const { line, i } = ride
    input.read(dt)
    ride.t += dt
    const kind = line.kind, quick = ride.jumped ? 1.6 : 1 + (line.drag ? 1.6 : 3) * smooth(0.4, 3, ride.t), L = line.length
    lifts.time += dt * (quick - 1)
    const d = carrierAt(line, lifts.time, i / line.count), heading = loopPoint(at, line, d)
    if (!blackout && (d > L - 4 || (ride.done && d < L * 0.5))) {
      if (!ride.done) {
        ride.done = true
        cut(getOff)
      }
    } else if (ride.t > 17 && d < L * 0.7) skipRide()
    // Where you are on it.
    const yaw = PI - heading
    Object.assign(p, { x: at.x, z: at.z, yaw, speed: 0, edge: 0, vx: 0, vy: 0, vz: 0, air: false, crash: 0, slip: 0, sink: 0, rail: null, normal: [0, 1, 0], back: 0, backSide: 1 })
    p.y = line.drag ? world.height(at.x, at.z) : at.y - 3.72
    if (line.drag) {
      p.normal = world.normal(at.x, at.z)
      p.speed = 3.4
      mark(p)
    }
    const seated = kind === 'chair_lift'
    skier.show(kind !== 'gondola')
    Object.assign(view, p, { sit: seated ? 1 : 0, snow: world.surface(p.x, p.z) })
    if (seated) {
      view.x += cos(heading) * 0.26
      view.z -= sin(heading) * 0.26
    }
    skier.pose(view, idle, dt, U.uWind.value)
    eye.turn = input.look
    if (line.drag) at.y = p.y + 1.1
    eye.ride(at, heading, dt, kind, ride.t, ride.jumped ? 99 : d)
    return p
  }

  // ---- Frame times ----
  const words = (r) => [`${Math.round(r.fps)} fps`, `slowest ${r.slowest} ms`, `game ${r.code.toFixed(1)} ms`, `sharpness ${Math.round(r.picture * 100)}%`]
  const load = (r) => [...(r.gpu === null ? [] : [`graphics ${r.gpu.toFixed(1)} ms (most ${r.mostGpu.toFixed(1)})`]), `${Math.round(r.triangles / 1e3)}k triangles (most ${Math.round(r.mostTriangles / 1e3)}k)`, `${Math.round(r.draws)} draws (most ${r.mostDraws})`, ...(r.capped > 0.005 ? [`held at 30 fps ${Math.round(r.capped * 100)}% of the time`] : []), ...(r.eased > 0.005 ? [`effects eased ${Math.round(r.eased * 100)}% of the time`] : [])]
  // About the device and what the game holds in its memory.
  const about = () => {
    const gl = stage.renderer.getContext(), more = gl.getExtension('WEBGL_debug_renderer_info'), { memory, programs } = stage.renderer.info
    return `Ready in ${ready.toFixed(1)} s, ${memory.geometries} shapes, ${memory.textures} pictures, ${programs.length} shaders. Graphics: ${gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER)}`
  }
  const card = new CardTime(stage.renderer.getContext())
  function report() {
    const rows = meter.summary()
    $('sums').innerHTML = rows.map((r) => `<tr><th>${r.name}</th>${[Math.round(r.fps), r.slowest + ' ms', r.code.toFixed(1) + ' ms', Math.round(r.picture * 100) + '%'].map((w) => `<td>${w}</td>`).join('')}</tr>`).join('')
    $('sums').parentElement.hidden = $('copy').hidden = !rows.length
    $('nosums').hidden = !!rows.length
  }
  function measure(ms, code) {
    if (paused || mapOpen || mode === 'lobby') return meter.skip(), card.end([])
    const names = [mode === 'ride' ? 'Lifts' : p.snow.type === 'powder' ? 'Powder' : 'Pistes']
    if (p.y > 800) names.push('Near the tops')
    const { triangles, calls } = stage.renderer.info.render
    card.end(names)
    card.read((ms, names) => meter.card(ms, names))
    if (!meter.frame(ms, code, sharp, names, { triangles, draws: calls, capped: pace.steady, eased: pace.level > 0 }) || !saved.meter) return
    const [fps, slowest, game, picture] = words(meter.now), { gpu } = meter.now
    $('now').textContent = `${fps}, ${slowest}\n${picture}, ${game}${gpu === null ? '' : `, graphics ${gpu.toFixed(1)} ms`}\n${(meter.now.triangles / 1e6).toFixed(2)}M triangles, ${Math.round(meter.now.draws)} draws${pace.steady ? '\nheld at 30 fps' : ''}${pace.level ? '\neffects eased' : ''}`
  }

  let last = 0
  const look = new T.Vector3()
  function tick(dt, draw = true) {
    input.buttons()
    stage.renderer.info.reset()
    stage.level = pace.level
    clock += dt
    const still = paused || (mapOpen && mode !== 'lobby'), move = still ? 0 : dt
    let who = p
    if (!still) {
      if (mode === 'ski') who = skiing(dt)
      else if (mode === 'ride') who = riding(dt)
      else {
        tour.s += dt * 17
        if (tour.s > tour.run.length - 180) {
          tour.run = world.runs[floor(Math.random() * world.runs.length)]
          tour.s = 60
          eye.cut()
        }
        skier.show(false)
        eye.fly(tour.run, tour.s, dt)
        who = world.onRun(tour.run, tour.s)
      }
    }
    const e = stage.camera.position, fallen = still ? 0 : weather.update(move)
    needsDraw ||= !still
    if (!still) {
      deform.centre(who.x, who.z)
      deform.update(fallen, move, who.x, who.z, who.vx || 0, who.vz || 0)
      filled += fallen
      world.fresh = U.uFresh.value
      if (filled > 0.004) {
        world.fill(filled * 5)
        filled = 0
      }
      powder.update(dt, (x, z) => world.ground(x, z))
      drift.update(dt, e, stage.camera.getWorldDirection(look))
      flakes.update(dt)
    }
    const f = mode === 'lobby' ? eye.aim : at.set(who.x, who.y ?? world.ground(who.x, who.z), who.z)
    // What there is to see from here, also when the window changes its shape during a pause.
    if (!still || (draw && needsDraw)) {
      stage.camera.updateMatrixWorld()
      lifts.update(move, stage.camera, ride, f)
      crowd.update(move, e, deform, lifts.frustum)
      props.update(move, stage.camera, clock)
      fixtures.update(e, U.uPixel.value)
      forest.update(stage.camera, f)
      terrain.update(e.x, e.z, lifts.frustum)
      terrain.look(stage.camera)
      if (backdrop) stage.panorama = () => backdrop.update(move, stage.camera)
      // The torch on the helmet.
      const night = mode === 'ski' ? 1 : 0
      U.uHead.value.set(who.x, (who.y ?? 0) + 1.75, who.z, night)
      U.uHeadDir.value.set(sin(who.yaw || 0), -0.2 + clamp((p.vy || 0) / 24, -0.4, 0.2), -cos(who.yaw || 0)).normalize()
    }
    sound.update(p, still ? 'still' : mode, hypot(U.uWind.value.x, U.uWind.value.z))
    hud(move)
    if (!draw || !needsDraw) return
    needsDraw = false
    stage.draw(f, mode === 'ski' && !still && !quality.lite && !lessMotion.matches ? smooth(19, 40, p.speed) * 0.34 : 0)
  }
  function loop(now) {
    requestAnimationFrame(loop)
    // An even 30 frames a second looks smoother than an uneven 45.
    // After a change of size the canvas is empty, and can't wait for its picture.
    if (!needsDraw && !pace.due(now, last)) return
    const ms = now - last, dt = clamp(ms / 1000, 0.001, 0.05)
    last = now
    if (document.hidden || lost) return
    const from = performance.now()
    if (saved.meter) card.begin()
    tick(dt)
    const code = performance.now() - from
    measure(ms, code)
    if (pace.frame(ms, code, !paused && !mapOpen && mode !== 'lobby' && !blackout)) {
      quality.pixels = pace.pixels
      sharp = stage.sharpen(innerWidth, innerHeight, quality.pixels)
    }
  }
  setMode('lobby')
  tour.run = world.runs.find((r) => r.from === peak.id)
  refresh()
  tick(0.016)
  await wait(0.96, 'Waxing the skis')
  deform.groove(deform.near.x, deform.near.z, deform.near.x + 1, deform.near.z, 0.3, 0.2)
  deform.fallen = 0.003 // as if it had snowed a little
  powder.burst(p.x, p.y, p.z, 0, 0, 1, 2)
  tick(0.016, false)
  stage.warm()
  tick(0.016)
  await wait(1, 'Ready')
  document.body.classList.add('ready')
  ready = performance.now() / 1000
  comeBack(since)
  // Handles for the tests and for tinkering in the console.
  window.lauftal = { forest, crowd, pace, terrain, backdrop, meter, measure, skier, powder, world, stage, weather, eye, input, sound, saved, session, tick, place, dropIn, board, home, act, lifts, get p() { return p }, get mode() { return mode }, get attempt() { return attempt }, get ride() { return ride }, fall: () => fall(p, emit, 9) }
  if (!asked.has('still')) requestAnimationFrame((t) => {
    last = t
    loop(t)
  })
}

start().catch((e) => {
  console.error(e)
  document.body.classList.add('failed')
  // Another try may help with the connection, but not with the graphics.
  $('retry').hidden = !e.missing
  $('retry').onclick = () => location.reload()
  $('loading').textContent = e.missing ? `The mountain did not load (${e.missing}). Check your connection.` : /float/.test(e.message) ? 'The graphics of this device are too old for the game.' : /WebGL/.test(e.message) ? 'This browser has WebGL 2 switched off. Turn on hardware acceleration and reload.' : /2D/.test(e.message) ? 'This browser does not let the game paint its pictures. A privacy setting or add-on may be blocking it.' : 'The game could not start: ' + e.message
})
