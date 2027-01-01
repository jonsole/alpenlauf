// The game: loads the mountain, runs the clock, and joins skier, lifts, weather, scores and screens.
import * as T from 'three'
import { loadWorld, bytes, HOME } from './world.js'
import { VILLAGE_ALTITUDE } from './grid.js'
import { bring } from './bring.js'
import { spawn, step, fall, heading, FIXED } from './sim.js'
import { Stage, U, connect } from './light.js'
import { Terrain, loadPictures } from './terrain.js'
import { Deform } from './deform.js'
import { Weather, TIMES, WEATHERS } from './weather.js'
import { Forest } from './trees.js'
import { Props } from './props.js'
import { Lifts } from './lifts.js'
import { Skier, Crowd } from './people.js'
import { OUTFITS } from './look.js'
import { take, keep } from './closet.js'
import { Powder, Spindrift, Snowfall, Smoke } from './effects.js'
import { Eye, VIEWS, VIEW_NAMES } from './camera.js'
import { Sound } from './audio.js'
import { Input } from './input.js'
import { advanceAttempt, courseOf, projectRun } from './run-progress.js'
import { readSave, keepKnown, merge, PROGRESS } from './save.js'
import { Passages } from './passage.js'
import { Lobby } from './lobby.js'
import { pisteAt } from './spots.js'
import { Hints, wording } from './hints.js'
import { Rewind } from './rewind.js'
import { Reel } from './reel.js'
import { Replay } from './replay.js'
import { Meter } from './meter.js'
import { drawMap, toMap, fromMap, SCALE as MAP_SCALE, MAP_W, MAP_H, COLOURS } from './map.js'
import { Pace, limits } from './pace.js'
import { CardTime } from './gputime.js'
import { Backdrop, EDGE } from './backdrop.js'
import { Ridges, Fixtures } from './cull.js'
import { cablePoint, carrierAt, loopPoint, whenAt } from './lift-lines.js'
import { clamp, mix, smooth, turnTo, hypot, minutes, sin, cos, atan2, abs, min, max, floor, PI } from './math.js'
import { TIERS, PARTS, levels, usual, tidy, write, read, quality as graphics } from './graphics.js'

const $ = (id) => document.getElementById(id)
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
// A laptop with a touchscreen gets the buttons for thumbs once a finger touches it.
addEventListener('pointerdown', (e) => e.pointerType === 'touch' && document.body.classList.add('touch'), true)
const asked = new URLSearchParams(location.search)
// After the picture was lost twice in a row this visit is drawn with less, without changing what was picked.
const since = cameBack() || {}
const tier = since.lighter ? 'low' : Object.hasOwn(TIERS, asked.get('graphics')) ? asked.get('graphics') : saved.tier || (touch || (navigator.hardwareConcurrency || 8) < 5 ? 'low' : 'medium')
// Settings picked by themselves belong to the level they were picked on.
const own = since.lighter ? {} : tidy(asked.has('graphics') ? read(asked.get('own')) : saved.own, tier, touch)
const draft = { ...own } // as picked in the menu, not used yet

// Where you are, for when the game has to start again: other graphics, or a lost picture.
// It is kept with this entry of the browser's history, which works even where nothing may be stored.
const leave = (place, url = location.href) => {
  try {
    history.replaceState({ ...history.state, [KEY]: JSON.stringify(place) }, '', url)
  } catch {}
  location.reload()
}
function cameBack() {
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
    loadWorld((name) => bring('./world/' + name, { bytes: bytes[name] })),
    loadPictures(),
    document.fonts.load('600 20px Barlow').catch(() => {}),
    document.fonts.load('italic 800 20px Peak').catch(() => {}),
  ])
  await wait(0.4, 'Planting the forest')
  const quality = graphics(tier, own, touch)
  const gl = await connect($('view'), async (n) => {
    if (n > 24) return false
    $('loading').textContent = n < 3 ? 'Waiting for the graphics chip' : 'The browser is holding back the graphics after losing them. Trying again every few seconds, for up to two minutes.'
    await new Promise((r) => setTimeout(r, n < 3 ? 700 : 5000))
    return true
  })
  const named = gl.getExtension('WEBGL_debug_renderer_info'), maker = gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ''
  const stage = new Stage($('view'), quality, gl), fixtures = new Fixtures(new Ridges(world), quality.lite ? EDGE : 0, quality.lite ? 2.5 : 1.5), terrain = new Terrain(world, stage, fixtures), deform = new Deform(stage.renderer, quality, world)
  const weather = new Weather(stage, terrain)
  await wait(0.55, 'Starting the lifts')
  const forest = new Forest(world, stage, fixtures.ridges)
  await wait(0.7, 'Lighting the stoves')
  const props = new Props(world, stage, fixtures), lifts = new Lifts(world, stage, fixtures), crowd = new Crowd(world, stage, quality.crowd)
  const powder = new Powder(stage, quality.powder), drift = new Spindrift(world, stage, quality.drift), flakes = new Snowfall(stage, quality.flakes)
  new Smoke(stage, props.chimneys)
  const skier = new Skier(stage, world, OUTFITS[saved.outfit]), eye = new Eye(stage.camera, world), sound = new Sound()
  // Someone from the designer is kept ready to be drawn. After an update they have to be made again, and if that
  // fails you ski as the simple skier, who needs nothing else.
  const designer = document.querySelector('meta[name=designer]').content === 'on' // whether there is a changing room, see index.html
  if (designer && saved.look) {
    try {
      let made = await take(saved.look)
      if (!made) {
        await wait(0.8, 'Getting you dressed')
        made = (await import('./designer.js').then((d) => d.make(saved.look)))
        keep(saved.look, made)
      }
      skier.become(made, saved.look.kit)
    } catch (e) {
      console.warn(e)
    }
  }
  const backdrop = quality.lite ? new Backdrop(stage, terrain, forest) : null
  stage.lighten()
  await wait(0.9, 'Printing the piste map')
  const chart = drawMap(world)
  world.release()
  sound.on = saved.sound
  eye.view = saved.view
  weather.time = saved.time
  if (saved.weather) weather.set(saved.weather)
  weather.look = null
  weather.hurry()
  const ids = (list) => list.map((t) => t.id)
  caughtUp = () => {
    keepKnown(saved, { runs: world.runs.map((r) => r.n), bells: world.bells.map((b) => b.id), trails: ids(world.trails), links: ids(world.links) })
    for (const b of props.bells) b.got = saved.bells.includes(b.id)
  }
  caughtUp()
  base = structuredClone(saved)
  const lessMotion = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => (eye.calm = lessMotion.matches)
  lessMotion.addEventListener('change', calm)
  calm()

  // ---- State ----
  let lost = false // the picture: see below
  let mode = 'lobby', paused = false, mapOpen = false, dressing = false, tuning = '', tab = 'sky', p = spawn(world, HOME.x, HOME.z - 40, 0), left = 0, clock = 0, was = null
  let attempt = null, atHome = false, ride = null, filled = 0, onPiste = null, near = null, banked = 0
  const idle = { steer: 0, tuck: 0, brake: 0, jump: false, sharp: false }
  const session = { points: 0, runs: 0 }
  let ready = 0 // s, how long it took to load
  // To take back a fall, and to watch a run again: this one, and the one before it.
  const rewind = new Rewind()
  let reel = new Reel(), before = new Reel(), slow = 1, offer = 0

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
  const spilt = (points) => {
    $('trick').innerHTML = `<b>${points.toLocaleString('en')} points lost</b><span>They count once you have stayed on your feet</span>`
    $('trick').className = 'on'
    trickLeft = 2.4
  }
  let blackout = null
  const cut = (then) => {
    if (blackout) return
    $('fade').classList.add('on')
    blackout = setTimeout(() => {
      blackout = null
      try {
        then()
      } finally {
        $('fade').classList.remove('on')
      }
    }, 330)
  }

  // ---- Going places ----
  const setMode = (m) => {
    mode = m
    document.body.dataset.mode = m
  }
  function place(x, z, yaw, same = false) {
    p = spawn(world, x, z, yaw)
    rewind.clear()
    offer = 0
    slow = 1
    if (same) reel.jump()
    else {
      // What was worth watching is kept until the next run.
      if (reel.length > 8) [reel, before] = [before, reel]
      reel.clear()
      hints.start()
    }
    banked = 0
    was = null
    attempt = null
    left = 0
    eye.cut()
    skier.reset()
    input.clear()
    input.look.x = input.look.y = 0
    pace.again()
    powder.age.fill(1e3)
    atHome = hypot(x - HOME.x, z - HOME.z) < 90
    setMode('ski')
  }
  // `at`: how far down the run, or one of its places from spots.js.
  function dropIn(run, at = 26) {
    const s = at.s ?? at, q = at.s === undefined ? world.onRun(run, s) : at
    place(q.x, q.z, atan2(q.dx, -q.dz))
    // A push out of the start.
    p.vx = sin(p.yaw) * 4.5
    p.vz = -cos(p.yaw) * 4.5
    p.vy = -(p.normal[0] * p.vx + p.normal[2] * p.vz) / p.normal[1]
    if (run.n && s < 100) begin(run, s)
    if (s < 100) toast(run.n ? `${run.n}  ${run.name}` : run.name, `${metres(run.length)} long, ${metres(run.drop)} down`)
    else toast(at.name || run.name, `${at.name ? run.name + ', ' : ''}${metres(run.length - s)} to go`)
  }
  const begin = (run, s) => {
    attempt = { run, t: 0, s, furthest: s, onRun: true, done: 0, top: 0, points: session.points, going: false }
  }
  function board(line) {
    const i = lifts.next(line)
    ride = { line, i, t: 0, jumped: false }
    eye.cut()
    input.look.x = input.look.y = 0
    setMode('ride')
    toast(line.name, `${metres(line.length)}, up ${metres(line.towers.at(-1).base - line.towers[0].base)}`)
    // Bring that carrier to the platform.
    lifts.time = whenAt(line, lifts.time, i / line.count, 9, 13)
  }
  // Go on to the last stretch before the top.
  function skipRide() {
    if (!ride || ride.jumped || blackout) return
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
    place(HOME.x, HOME.z - 55, PI)
    atHome = true
    toast('Lauftal', 'Ski up to a lift station to ride up')
  }

  // ---- What the physics reports ----
  const thud = (q, { hit, soft }) => {
    sound.land(hit, soft)
    eye.shake = max(eye.shake, clamp(hit / 9))
    if (hit > 2.2) powder.burst(q.x, q.y, q.z, q.vx, q.vz, min(6, 1 + hit * 0.42) * (soft ? 1.2 : 0.8), floor(10 + hit * (soft ? 7 : 4)))
  }
  const tumble = (q, { hit }) => {
    sound.fall()
    eye.shake = 1.6
    powder.burst(q.x, q.y, q.z, q.vx, q.vz, min(7, 2 + hit * 0.4), 80)
  }
  let jumped = false
  const emit = (what, e) => {
    if (what === 'land') thud(p, e)
    else if (what === 'air') {
      if (e.jumped) {
        sound.jump()
        jumped = true
      }
    } else if (what === 'trick') {
      trick(e.name, e.points, e.links)
      sound.trick(e.links)
    } else if (what === 'bank') {
      session.points += e
      saved.score += e
    } else if (what === 'fall') {
      tumble(p, e)
      if (e.lost) spilt(e.lost)
      rewind.fall(p)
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
  // What share of the speed for gold each medal takes, and how much of it a time was worth.
  const MEDALS = { bronze: 0.62, silver: 0.8, gold: 1 }
  const worth = (run, t) => run.length / t / { blue: 19, red: 20.5, black: 17 }[run.colour]
  const medal = (run, t) => Object.keys(MEDALS).findLast((m) => worth(run, t) > MEDALS[m]) || ''
  const passages = new Passages()
  function progress(dt) {
    const s = p.snow, run = s.run && s.edge < 1.5 ? s.run : null
    if (run) {
      const { along } = s
      onPiste = courseOf(attempt, s)
      if (run.n && along < 110 && attempt?.run !== run && !p.air) {
        // Several runs share a summit: whichever you settle on counts.
        const from = projectRun(run, p.x, p.z, 0, 120)
        if (from !== null) {
          const t = attempt && attempt.t < 25 ? attempt.t : 0
          begin(run, from)
          attempt.t = t
        }
      }
      if (run.link && passages.at(run, along) && !saved.links.includes(run.id)) {
        saved.links.push(run.id)
        toast(run.name, `Traverse ${saved.links.length} of ${world.links.length}`)
        save()
      }
    }
    if (attempt) advanceAttempt(attempt, p, dt)
    if (s.trail) {
      const t = s.trail
      if (passages.at(t, s.trailAlong) && !saved.trails.includes(t.id)) {
        saved.trails.push(t.id)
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
      const n = Object.keys(saved.best).length, next = Object.entries(MEDALS).find(([k, v]) => worth(a.run, a.t) <= v)
      html = `<h2><i class="disc ${a.run.colour}">${a.run.n}</i>${escape(a.run.name)}</h2><p class="big">${minutes(a.t)}${m ? `<em class="medal ${m}">${m}</em>` : ''}</p><div class="race" style="--much:${clamp(worth(a.run, a.t) / 1.06).toFixed(3)}">${Object.entries(MEDALS).map(([k, v]) => `<i class="medal ${k}" style="left:${(v / 1.06 * 100).toFixed(1)}%"></i>`).join('')}</div><p>${best ? (old ? (old - a.t < 0.05 ? 'A new best time' : `${minutes(old - a.t)} faster than before`) : 'First time down') : `Best ${minutes(old)}`}</p><p>${Math.round(a.top * 3.6)} km/h top speed, ${session.points - a.points} points</p><p>${next ? `${next[0]} is ${minutes(max(0.1, a.t - a.run.length / (a.run.length / a.t / worth(a.run, a.t) * next[1])))} away` : `${n} of ${world.runs.length} runs skied`}</p>`
    } else html = `<h2>Back at the base</h2><p class="big">${metres(p.descent)} down</p><p>${metres(p.distance)} skied, ${Math.round(p.top * 3.6)} km/h top speed</p><p>Stay on one run from top to bottom to set a time.</p>`
    $('result').innerHTML = html + (watchable() ? '<button class="again">Watch it again</button>' : '')
    $('result').querySelector('.again')?.addEventListener('click', () => (sound.click(), watch()))
    $('result').classList.add('on')
    resultLeft = 11
    attempt = null
    if (!save() && !warned) {
      warned = true
      toast('Not saved', 'This browser stores nothing, so your times last until you close the game')
    }
  }
  // ---- Hints ----
  const hints = new Hints(saved.learnt, () => save())
  const padded = () => navigator.getGamepads?.().find?.((q) => q?.connected && q.mapping === 'standard')
  let hinted = null
  function hint(now) {
    if (now === hinted) return
    hinted = now
    for (const b of document.querySelectorAll('[data-hold].wanted')) b.classList.remove('wanted')
    $('hint').classList.toggle('on', !!now)
    document.body.classList.toggle('steers', saved.learnt.includes('steer'))
    if (!now) return
    const how = padded() ? 'pad' : touch ? 'touch' : 'keys'
    $('hint').innerHTML = wording(now, how).map(({ text, key }) => (text ? escape(text) : how === 'touch' ? `<b>${key}</b>` : `<kbd>${key}</kbd>`)).join('')
    if (how === 'touch') for (const u of now.use) document.querySelector(`[data-hold=${u}]`)?.classList.add('wanted')
  }

  // ---- After a fall, and watching it again ----
  const watchable = () => (reel.length > (offer > 0 ? 1 : 4) ? reel : before.length > 4 ? before : null)
  function takeBack() {
    if (mode !== 'ski' || paused || mapOpen || !(offer > 0) || !rewind.moment) return
    offer = 0
    cut(() => {
      const m = rewind.take()
      if (!m) return
      p = m.p
      // Where you were on the run comes back. The time doesn't: a fall costs what it costs.
      if (attempt && m.attempt?.run === attempt.run) attempt = { ...m.attempt, t: attempt.t, top: m.attempt.top }
      // Points that have been counted since then don't count again.
      if (session.points !== m.points) p.chain = p.chainTime = 0
      reel.trim(m.reel)
      was = null
      left = 0
      slow = 0.15 // time to get ready
      input.clear()
      input.look.x = input.look.y = 0
      skier.reset()
      eye.cut()
      trickLeft = 0
      pace.again()
    })
  }
  const seen = {} // how you were, in the replay
  let from = null, saw = null
  const replay = new Replay($('view'), { close: () => cut(unwatch), click: () => (sound.wake(), sound.click()) })
  /** `start`: how many seconds before the end it begins. Without it you see all of it. */
  function watch(start) {
    const film = watchable()
    if (!film || replay.on || mapOpen || dressing || lost || mode === 'lobby') return
    cut(() => {
      from = { mode, paused, time: lifts.time }
      paused = false
      resultLeft = trickLeft = toastLeft = 0
      hint(null)
      input.clear()
      setMode('replay')
      replay.open(film, start === undefined ? 0 : film.length - start)
      saw = null
      pace.again()
      refresh()
      $('replayplay').focus({ preventScroll: true })
    })
  }
  function unwatch() {
    if (!replay.on) return
    replay.shut()
    deform.asOf(Infinity)
    setMode(from.mode)
    ;({ paused } = from)
    if (mode === 'ride') lifts.time = from.time
    was = null
    input.clear()
    skier.reset()
    eye.cut()
    pace.again()
    from = null
    refresh()
    focus($(paused ? 'resume' : 'view'))
  }
  // One frame of it. `dt` is the time that goes by in the recording.
  function replaying(dt) {
    const q = replay.step(dt, seen), { air, crash } = q
    q.snow = world.surface(q.x, q.z, q.y)
    if (replay.jumped || !saw) {
      replay.jumped = false
      saw = null
      was = null
      deform.asOf(q.clock)
      skier.reset()
      eye.cut()
      powder.age.fill(1e3)
    }
    if (replay.cut) {
      replay.cut = false
      eye.cut()
    }
    deform.until = q.clock
    if (saw) {
      if (crash && !saw.crash) tumble(q, { hit: 8 })
      else if (saw.air && !air && !q.rail) thud(q, { hit: q.landing * 9, soft: q.snow.type === 'powder' ? 1 : 0 })
      if (air && !saw.air && !saw.rail && q.vy > saw.vy + 1.5) sound.jump()
    }
    // After a place was picked, the body needs a moment to get into its stance.
    const settle = saw ? 1 : 25
    saw = { air, crash, rail: q.rail, vy: q.vy }
    if (dt > 0 && settle === 1) {
      flying(q, dt)
      wake(q)
      mark(q)
    }
    skier.show(true)
    for (let i = 1; i < settle; i++) skier.skeleton.pose(q, q, 1 / 40, world)
    if (dt > 0 || settle > 1) skier.pose(q, q, dt || 1 / 60, U.uWind.value)
    if (replay.camera === 'free') eye.orbit(q, replay, dt)
    else if (replay.camera === 'beside') eye.beside(q, (t) => replay.reel.at(replay.t + t), dt)
    else {
      const { view } = eye
      if (view === 'helmet') eye.view = 'chase'
      eye.turn = { x: 0, y: 0 }
      eye.ski(q, dt, skier.eyes)
      eye.view = view
    }
    return q
  }
  let warned = false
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
    const dialog = lost ? $('gone') : dressing ? $('designer') : mapOpen ? $('map') : paused || tuning ? $('pause') : null
    for (const d of [$('designer'), $('map'), $('pause')]) if (d.open && d !== dialog) hide(d)
    if (dialog && !dialog.open) show(dialog)
    $('again').hidden = mode !== 'ski'
    $('watch').hidden = !watchable()
    document.body.classList.toggle('paused', paused)
    document.body.classList.toggle('mapping', mapOpen)
    $('menu').hidden = !!tuning
    document.body.classList.toggle('tuning', !!tuning)
    $('settings').hidden = !tuning
    $('resume2').hidden = mode === 'lobby'
    for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === tab)
    for (const e of document.querySelectorAll('[data-page]')) e.hidden = e.dataset.page !== tab
    for (const [k, { now }] of Object.entries(CHOICES)) for (const b of document.querySelectorAll(`[data-set=${k}] button`)) b.setAttribute('aria-pressed', b.dataset.to === String(now()))
    $('frames').hidden = !saved.meter
    if (paused) $('pausenote').textContent = mode === 'ride' ? ride.line.name : attempt ? `${attempt.run.name}, ${Math.round(100 * clamp(attempt.s / attempt.run.length))}% of the way down` : p.y < 25 ? 'In the village' : `${metres(max(0, p.y))} above the village`
    if (tuning) report()
    const changed = Object.keys(own).length
    for (const b of document.querySelectorAll('[data-tier]')) b.setAttribute('aria-pressed', b.dataset.tier === tier)
    for (const b of document.querySelectorAll('[data-part]')) b.setAttribute('aria-pressed', b.dataset.level === (draft[b.dataset.part] || usual(b.dataset.part, tier, touch)))
    $('changed').textContent = changed ? `${changed} changed` : ''
    $('useown').hidden = write(tidy(draft, tier, touch)) === write(own)
    $('dropown').hidden = !changed
    $('outfit').textContent = designer && saved.look ? 'Change your design' : OUTFITS[saved.outfit].name
    lobby.show()
  }
  const setTime = (time) => {
    saved.time = weather.time = time
    // A new day: the pistes have been groomed.
    if (!TIMES[time].skied) deform.groom((x, z) => world.sample(world.edge, x, z) < 0)
    if (mode === 'lobby' || backdrop) weather.light(1e3) // the panorama can't keep up with a quick change
    save()
    refresh()
  }
  const setWeather = (kind) => {
    saved.weather = kind
    if (kind) weather.set(kind)
    else weather.set(weather.kind, false)
    if (mode === 'lobby') weather.hurry()
    save()
    refresh()
  }
  // Settings of which one can be picked: what there is, which it is now, and what a tap does.
  const names = (list) => Object.fromEntries(Object.entries(list).map(([k, v]) => [k, v.name]))
  const CHOICES = {
    time: { of: names(TIMES), now: () => weather.time, set: setTime },
    weather: { of: { '': 'Changing', ...names(WEATHERS) }, now: () => (weather.fixed ? weather.kind : ''), set: setWeather },
    spare: { of: { false: 'As many as run well', true: '30, saves battery' }, now: () => saved.spare, set: (v) => ((saved.spare = v === 'true'), pace.spare(saved.spare), save(), refresh()) },
    meter: { of: { false: 'Hidden', true: 'Shown' }, now: () => saved.meter, set: (v) => v !== String(saved.meter) && act.meter() },
    view: { of: VIEW_NAMES, now: () => eye.view, set: (v) => ((saved.view = eye.view = v), eye.cut(), save(), refresh()) },
    hints: { of: { true: 'On', false: 'Off' }, now: () => saved.hints, set: (v) => {
      // Switched on again, they start from the beginning.
      if (v === 'true' && !saved.hints) saved.learnt.length = 0
      saved.hints = v === 'true'
      save()
      refresh()
    } },
    sound: { of: { true: 'On', false: 'Off' }, now: () => sound.on, set: (v) => v !== String(sound.on) && ((saved.sound = sound.toggle()), save(), refresh()) },
  }
  const cycle = (list, now) => list[(list.indexOf(now) + 1) % list.length]
  const resting = () => mode === 'ski' && !p.crash && !p.air && p.speed < 0.6 && skier.next !== null
  const act = {
    pause(opener = document.activeElement) {
      if (dressing) return room?.finish()
      if (mapOpen) return act.map()
      if (tuning) return act.tune()
      if (mode === 'lobby') return
      if (mode === 'replay') return cut(unwatch)
      paused = !paused
      if (paused) pauseOpener = opener
      input.clear()
      refresh()
      focus(paused ? $('resume') : pauseOpener)
    },
    map(opener = document.activeElement) {
      if (mode === 'replay') return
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
    // The settings are a page of the menu, and one by themselves at the start.
    tune() {
      tuning = tuning ? '' : 'on'
      refresh()
      focus(tuning ? $('back') : $(mode === 'lobby' ? 'tune' : 'tune2'))
    },
    // Only for someone who stands still: it is too cold otherwise.
    layer() {
      if (paused || mapOpen || !resting()) return
      const off = skier.strip()
      sound.click()
      toast(off ? `${off} off` : 'All dressed again')
      refresh()
    },
    view() {
      if (mode !== 'ski' || paused || mapOpen) return
      saved.view = eye.view = cycle(VIEWS, eye.view)
      eye.cut()
      toast(VIEW_NAMES[eye.view])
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
      setTime(cycle(Object.keys(TIMES), weather.time))
    },
    weather() {
      setWeather(cycle(['', ...Object.keys(WEATHERS)], weather.fixed ? weather.kind : ''))
    },
    lift() {
      if (paused || mapOpen) return
      if (mode === 'replay') return cut(unwatch)
      if (mode === 'ride') skipRide()
      else if (mode === 'ski' && near) {
        const line = near
        cut(() => board(line))
      }
    },
    jump() {
      if (mode === 'replay') return replay.toggle()
      if (mode === 'ride' && !paused && !mapOpen) skipRide()
    },
    // After a fall: back to just before it.
    undo: takeBack,
    // On a gamepad one button does both.
    back: () => (offer > 0 && rewind.moment ? takeBack() : act.reset()),
    watch() {
      if (mode === 'replay') cut(unwatch)
      else if (!paused && mode === 'ski') watch(offer > 0 ? sinceFall + 7 : undefined)
    },
    reset() {
      if (mode !== 'ski' || paused || mapOpen) return
      const s = p.safe
      cut(() => {
        const keep = attempt, down = banked, arrived = atHome, { descent, distance, top } = p
        place(s.x, s.z, s.yaw, true)
        atHome = arrived // the finish may still lie ahead
        Object.assign(p, { descent, distance, top })
        attempt = keep
        banked = down
      })
    },
  }
  // While the picture is dark nothing new opens: you are already on your way somewhere else.
  const fading = (name) => blackout && !mapOpen && !paused && /^(map|pause|view)$/.test(name)
  const input = new Input($('view'), (name) => lost || (dressing && name !== 'pause') || fading(name) || (mapOpen && /^(time|weather|meter)$/.test(name)) || act[name]?.(), () => mode !== 'lobby' && mode !== 'replay' && !paused && !mapOpen && !dressing && !tuning)
  for (const id of ['map', 'pause']) {
    $(id).addEventListener('cancel', (e) => {
      e.preventDefault()
      act[id]()
    })
    // A phone's back gesture can close it without asking.
    $(id).addEventListener('close', () => !$(id).open && !lost && !dressing && (id === 'map' ? mapOpen : (paused || tuning) && !mapOpen) && act[id]())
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
    b.innerHTML = `<span>${escape(pin.name)}</span>`
    b.onclick = () => leaveMap(pin.go)
    $('sheet').append(b)
  }
  // A tap on a piste: start right there.
  let picked = null
  const pick = (found) => {
    picked = found
    $('mark').hidden = $('here').hidden = !found
    if (!found) return
    const { run, s } = found, q = world.onRun(run, s), [x, y] = toMap(q.x, q.z)
    $('mark').style.left = (x / MAP_W) * 100 + '%'
    $('mark').style.top = (y / MAP_H) * 100 + '%'
    $('here').innerHTML = `<i class="disc ${run.colour}">${run.n}</i><span>Start here<small>${escape(run.name)}, ${metres(run.length - s)} to go</small></span>`
  }
  $('chart').onclick = (e) => {
    const box = $('chart').getBoundingClientRect(), scale = MAP_W / box.width, x = (e.clientX - box.left) * scale, y = (e.clientY - box.top) * scale, [x0, z0] = fromMap(x, y)
    // As near as a finger can be sure of.
    pick(pisteAt(world, x0, z0, (22 * scale) / MAP_SCALE))
    if (picked) sound.wake(), sound.click()
  }
  $('here').onclick = () => {
    const { run, s } = picked
    leaveMap(() => dropIn(run, clamp(s, 26, run.length - 150)))
  }
  const leaveMap = (go) => cut(() => {
    mapOpen = paused = false
    ride = null
    go()
    refresh()
    focus($('view'))
  })
  // The run on which a trail or traverse begins.
  const leaves = (t) => (t.leaves ||= world.runs.map((r) => ({ r, d: world.beside(r, t.pts[0].x, t.pts[0].z).edge })).reduce((a, b) => (b.d < a.d ? b : a)).r.name)
  function showMap() {
    pick(null)
    ctx.drawImage(chart, 0, 0)
    for (const b of props.bells) if (b.got) {
      const [x, y] = toMap(b.x, b.z)
      ctx.fillStyle = '#f0a51e'
      ctx.beginPath()
      ctx.arc(x, y, 5, 0, 7)
      ctx.fill()
    }
    if (mode !== 'lobby') arrow(ctx, ...toMap(p.x, p.z), heading(p), 13)
    const row = (r) => {
      const t = saved.best[r.n], m = t && medal(r, t)
      return `<button data-run="${r.n}"><i class="disc ${r.colour}">${r.n}</i><span>${escape(r.name)}<small>${metres(r.length)}, ${metres(r.drop)} down${world.lit.has(r.n) ? ', lit at night' : ''}</small></span><b>${t ? minutes(t) : ''}${m ? `<em class="medal ${m}">${m}</em>` : ''}</b></button>`
    }
    // Trails and traverses have no number and no time: only whether you have skied them.
    const way = (t, kind, i) => `<button data-way="${kind} ${i}"><i class="disc ${t.colour}"></i><span>${escape(t.name)}<small>${metres(t.length)}, ${metres(t.drop)} down, from ${escape(leaves(t))}</small></span><b>${saved[kind].includes(t.id) ? 'Skied' : ''}</b></button>`
    $('list').innerHTML = world.peaks.slice().sort((a, b) => b.y - a.y).map((q) => `<h3>${escape(q.name)}<small>${Math.round(VILLAGE_ALTITUDE + q.y).toLocaleString('en')} m</small></h3>` + world.runs.filter((r) => r.from === q.id).map(row).join('')).join('')
      + '<h3>Forest trails</h3>' + world.trails.map((t, i) => way(t, 'trails', i)).join('') + '<h3>Traverses</h3>' + world.links.map((t, i) => way(t, 'links', i)).join('')
    $('tally').innerHTML = [['Runs', Object.keys(saved.best), world.runs], ['Trails', saved.trails, world.trails], ['Traverses', saved.links, world.links], ['Cowbells', saved.bells, props.bells]]
      .map(([what, done, all]) => `<p style="--much:${(done.length / all.length).toFixed(3)}"><b>${done.length}</b>/${all.length}<small>${what}</small></p>`).join('')
    for (const b of $('list').querySelectorAll('button')) {
      const [kind, i] = b.dataset.way?.split(' ') || []
      b.onclick = () => leaveMap(() => (kind ? dropIn(world[kind][i], 4) : dropIn(world.runs.find((r) => r.n === +b.dataset.run))))
    }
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
    arrow(mini, n / 2, n / 2, heading(p), n * 0.055)
  }

  const lobby = new Lobby({
    world, eye, skier, saved, home: { x: HOME.x, z: HOME.z - 55, name: 'Lauftal', note: 'The village. Ski up to a lift and ride to any top.' },
    texts: { metres, minutes, medal, height: (y) => Math.round(VILLAGE_ALTITUDE + y).toLocaleString('en') + ' m' },
    click: () => (sound.wake(), sound.click()), still: () => lessMotion.matches,
  })
  const click = (id, f) => ($(id).onclick = () => {
    sound.wake()
    sound.click()
    f()
  })
  // From the keyboard, the focus comes back to the button; after a click the keys belong to the skier.
  const opens = (id, name) => ($(id).onclick = (e) => {
    sound.wake()
    sound.click()
    if (!fading(name)) act[name](e.detail && mode !== 'lobby' && !paused ? null : $(id))
  })
  click('go', () => cut(() => {
    if (lobby.run) dropIn(lobby.run, lobby.spot)
    else home()
    focus($('view'))
  }))
  opens('openmap', 'map')
  opens('openmap2', 'map')
  click('closemap', () => act.map())
  click('resume', () => act.pause())
  click('resume2', () => {
    tuning = ''
    act.pause()
  })
  click('tune', () => act.tune())
  click('tune2', () => act.tune())
  click('back', () => act.tune())
  $('tabs').addEventListener('click', ({ target: { dataset: d } }) => {
    if (!d.tab) return
    sound.click()
    tab = d.tab
    document.querySelector('#settings .pages').scrollTop = 0
    refresh()
  })
  for (const [k, { of, set }] of Object.entries(CHOICES)) {
    const e = document.querySelector(`[data-set=${k}]`)
    e.className = 'words'
    e.setAttribute('role', 'group')
    e.setAttribute('aria-label', e.previousElementSibling.textContent)
    e.innerHTML = Object.entries(of).map(([to, word]) => `<button data-to="${to}">${word}</button>`).join('')
    e.addEventListener('click', ({ target: { dataset: d } }) => {
      if (d.to === undefined) return
      sound.wake()
      set(d.to)
      sound.click()
    })
  }
  click('again', () => {
    act.pause()
    act.reset()
  })
  click('quit', () => cut(() => {
    paused = false
    ride = null
    setMode('lobby')
    lobby.stand()
    refresh()
    focus($('go'))
  }))
  // ---- The changing room ----
  let room = null
  async function changing(opener) {
    if (dressing || lost || blackout) return
    dressing = true
    input.clear()
    $('designer').classList.add('busy')
    refresh()
    const leave = () => {
      room = null
      dressing = false
      refresh()
      focus(opener)
    }
    try {
      const { design } = await import('./designer.js')
      await new Promise((r) => setTimeout(r, 60)) // the words that it opens have to be seen first
      const opened = await design($('designer'), {
        look: saved.look, outfit: saved.outfit, click: () => (sound.wake(), sound.click()),
        done(look, made) {
          if (made) {
            saved.look = look
            skier.become(made, look.kit)
            keep(look, made)
            save()
          }
          leave()
          if (!made) toast('That did not work', 'You keep the skier you had')
        },
        plain() {
          saved.look = null
          skier.dress(OUTFITS[saved.outfit])
          save()
          leave()
        },
      })
      if (lost) return opened.finish()
      room = opened
      $('designer').classList.remove('busy')
      $('designer').querySelector('[data-is=done]').focus({ preventScroll: true })
    } catch (e) {
      console.warn(e)
      leave()
      toast('The changing room is closed', 'It did not load. Check your connection and try again')
    }
  }
  $('dressing').hidden = !designer
  if (designer) $('outfit-label').textContent = 'Your skier'
  click('dressing', () => changing($('dressing')))
  click('wear', () => {
    if (designer) return changing($('wear'))
    saved.outfit = cycle(Object.keys(OUTFITS), saved.outfit)
    skier.dress(OUTFITS[saved.outfit])
    save()
    refresh()
  })
  $('designer').addEventListener('cancel', (e) => {
    e.preventDefault()
    room?.finish()
  })
  $('designer').addEventListener('close', () => dressing && !$('designer').open && !lost && (room ? room.finish() : show($('designer'))))
  click('copy', async () => {
    const lines = meter.summary().map((r) => `${r.name}: ${[...words(r), ...load(r)].join(', ')} (${Math.round(r.seconds)} s)`)
    const text = [`Alpenlauf ${$('build').textContent}, ${tier}${Object.keys(own).length ? ` (${write(own)})` : ''}, ${innerWidth}x${innerHeight} at ${devicePixelRatio}, drawn at ${stage.drawn.join('x')}`, about(), ...lines].join('\n')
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
    peak: lobby.top.id, run: lobby.run?.n, mode, atHome, banked, attempt: attempt && { ...attempt, run: attempt.run.name },
    ...(mode === 'ski' && { at: [p.safe.x, p.safe.z, p.safe.yaw] }),
    ...(mode === 'ride' && { ride: { ...ride, line: ride.line.name }, liftTime: lifts.time }),
    // Paused, everything stays exactly as it is. Otherwise you start again from a safe spot.
    ...(paused && mode !== 'lobby' && { player: { ...p, snow: undefined }, left }),
  })
  function comeBack({ why, points, runs, kind, at, attempt: a, ride: r, liftTime, player, ...more }) {
    if (more.peak) lobby.pick(more.peak)
    if (lobby.runs.some((q) => q.n === more.run)) lobby.run = lobby.runs.find((q) => q.n === more.run)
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
    unwatch()
    lost = true
    const at = performance.now() / 1000
    $('lostwhen').textContent = `Build ${document.querySelector('meta[name=build]').content}, ${tier} graphics, ${ready ? `after ${at.toFixed(0)} s` : 'while loading'}${since.again ? `, for the ${['second', 'third', 'fourth'][since.again - 1] || 'umpteenth'} time` : ''}. ${maker}${e.statusMessage ? ' ' + e.statusMessage : ''}`
    input.clear()
    save()
    sound.away(true)
    refresh()
    $('restart').focus({ preventScroll: true })
    restart()
  })
  // By itself only while you are looking, and not over and over.
  const restart = () => {
    if (lost && !document.hidden && !((since.again || 0) > 2 && performance.now() < 60000)) setTimeout(again, 900)
  }
  const again = () => {
    const quick = performance.now() < 60000, times = (since.again || 0) + (quick ? 1 : 0), lighter = !!since.lighter || times > 1
    leave({ ...whereabouts(lighter && !since.lighter ? 'The picture is back, with Low graphics' : 'The picture is back'), again: times, lighter })
  }
  $('restart').onclick = again
  $('gone').addEventListener('cancel', (e) => e.preventDefault())
  // The other pictures need other models and maps, so the game starts again, right where you were.
  const redraw = (level, own, why) => {
    if (blackout) return
    saved.tier = level
    saved.own = own
    const kept = save(), url = new URL(location.href), says = { graphics: level, own: write(own) }
    // Where nothing can be stored, the address has to say it.
    for (const k of ['graphics', 'own']) if (kept || !says[k]) url.searchParams.delete(k)
    else url.searchParams.set(k, says[k])
    leave({ ...whereabouts(why), settings: tuning && { tab, own: $('own').open } }, url)
  }
  for (const b of document.querySelectorAll('[data-tier]')) b.addEventListener('click', () => b.dataset.tier !== tier && redraw(b.dataset.tier, {}, `Graphics: ${b.dataset.tier}`))
  // The settings one by one. They are picked first and then used all at once, as the game has to start again.
  for (const [part, { name }] of Object.entries(PARTS)) {
    const row = document.createElement('div')
    row.innerHTML = `<span id="part-${part}">${name}</span><div class="tiers" role="group" aria-labelledby="part-${part}">${Object.entries(levels(part, touch)).map(([l, word]) => `<button data-part="${part}" data-level="${l}">${word}</button>`).join('')}</div>`
    $('parts').append(row)
  }
  $('parts').addEventListener('click', ({ target: { dataset: d } }) => {
    if (!d.part) return
    sound.wake()
    sound.click()
    draft[d.part] = d.level
    refresh()
  })
  $('useown').onclick = () => redraw(tier, tidy(draft, tier, touch), 'Your own graphics')
  $('dropown').onclick = () => redraw(tier, {}, `Graphics: ${tier}`)
  opens('pausebtn', 'pause')
  opens('mapbtn', 'map')
  click('undobtn', takeBack)
  click('watchbtn', () => act.watch())
  click('watch', () => watch())
  click('layerbtn', () => fading('layer') || act.layer())
  click('viewbtn', () => fading('view') || act.view())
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
    if (mode === 'replay') replay.playing && replay.toggle()
    else if (mode !== 'lobby' && !paused && !mapOpen) act.pause()
  })
  addEventListener('pagehide', save)

  // ---- Every frame ----
  const shown = {}, text = (id, v) => shown[id] !== v && ($(id).textContent = shown[id] = v)
  let frame = 0
  function hud(dt) {
    const rest = resting()
    if ($('layerbtn').hidden === rest) $('layerbtn').hidden = !rest
    if (rest) text('layername', skier.next ? `Take off ${/^t-/i.test(skier.next) ? skier.next : skier.next.toLowerCase()}` : 'Get dressed')
    frame++
    toastLeft -= dt
    if (toastLeft < 0) $('toast').classList.remove('on')
    trickLeft -= dt
    if (trickLeft < 0) $('trick').className = ''
    resultLeft -= dt
    if (resultLeft < 0) $('result').classList.remove('on')
    if (mode === 'lobby' || mode === 'replay') return
    const falls = mode === 'ski' && offer > 0 && !!rewind.moment
    if (shown.falls !== falls) $('fallen').classList.toggle('on', (shown.falls = falls))
    hint(saved.hints && mode === 'ski' && dt ? hints.step(dt, p, input.state, { jumped, quiet: falls || !!near || resultLeft > 0 }) : mode === 'ski' && !dt ? hinted : null)
    jumped = false
    if (frame % 3 === 0) {
      text('speed', Math.round(mode === 'ride' ? ride.line.timing && ({ gondola: 7, chair_lift: 5 }[ride.line.kind] || 3.4) * 3.6 : p.speed * 3.6) + '')
      text('height', Math.round(VILLAGE_ALTITUDE + p.y).toLocaleString('en') + ' m')
      $('rush').style.setProperty('--much', clamp(p.speed / 33).toFixed(2))
      $('done').style.setProperty('--much', mode === 'ski' && attempt ? clamp(attempt.s / attempt.run.length).toFixed(3) : 0)
      const s = p.snow, run = s.trail || (s.edge < 3 ? courseOf(attempt, s).run : null), name = mode === 'ride' ? ride.line.name : run ? run.name : 'Off piste'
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
  // they are half a centimetre to two deep, with pressed shoulders, and on ice hardly a scratch.
  function mark(v) {
    const yaw = heading(v), sx = cos(yaw), sz = sin(yaw), fx = sin(yaw), fz = -cos(yaw), now = [-1, 1].map((s) => [v.x + sx * s * 0.17 + fx * 0.3, v.z + sz * s * 0.17 + fz * 0.3])
    const deck = world.deck(v.x, v.z, v.y)
    if (was && was.back !== v.back) was.reverse()
    now.back = v.back
    if (!v.air && !v.rail && was && v.speed > 0.15 && !deck && hypot(now[0][0] - was[0][0], now[0][1] - was[0][1]) < 4) {
      const s = v.snow, soft = (1 - s.hard) * (s.type === 'powder' ? 0.6 + 0.4 * s.light : 1), skid = abs(sin(v.slip)), firm = s.type === 'ice' ? 0 : 1, depth = mix(0.0015, 0.0075, firm) + 0.075 * soft ** 3 + max(0, U.uFresh.value - 0.05) * 0.25 + abs(v.edge) * (0.025 * soft + 0.002 * firm), width = v.crash ? 0.34 : 0.055 + 0.05 * soft + firm * (0.012 + 0.02 * abs(v.edge)) + skid * 0.42 * clamp(v.speed / 6)
      // In powder the legs plough a trench, and the skis cut two ruts in its floor.
      const light = s.type === 'powder' ? s.light : 1, sink = v.sink || 0, mid = (q) => [(q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2], from = mid(was), to = mid(now)
      if (sink > 0.08) deform.groove(...from, ...to, mix(0.17, 0.27, light) + 0.14 * sink + skid * 0.3, sink * 0.94, 0.05 + sink * 0.2 + (1 - light) * (0.05 + 0.12 * abs(v.edge) + 0.1 * skid), v.edge > 0.15 ? -1 : v.edge < -0.15 ? 1 : 0, light)
      for (const k of [0, 1]) {
        const outer = (k ? 1 : -1) * v.edge < 0 ? 1 : 0.62
        deform.groove(was[k][0], was[k][1], now[k][0], now[k][1], width, sink + depth * outer * (1 - 0.55 * skid), (sink > 0.08 ? 0 : 1) * depth * (0.45 + 0.45 * firm + 1.2 * abs(v.edge) + 1.5 * skid), v.edge > 0.1 ? -1 : v.edge < -0.1 ? 1 : 0, light)
      }
    }
    was = v.air || v.rail ? null : now
  }

  const view = {}
  let old = null
  // The snow that the skis throw up.
  function flying(q, dt) {
    // It flies away from where the skis are going, not from where they point.
    const s = q.snow, runs = q.back ? { ...q, yaw: heading(q) } : q
    if (!q.air && !q.crash && !q.rail) {
      const v = q.speed, skid = abs(sin(q.slip)) * smooth(3, 10, v), bite = abs(q.edge) * smooth(6, 20, v), soft = s.type === 'powder' ? 0.12 + 0.88 * s.light : s.type === 'ice' ? 0 : 0.35 + min(0.4, U.uFresh.value * 2)
      const amount = clamp(bite * 0.75 + skid * 0.9 + q.brake * smooth(2, 9, v) * 0.8) * (s.type === 'ice' ? 0.35 : 0.65 + 0.35 * soft)
      if (amount > 0.05) powder.spray(runs, amount, abs(q.slip) > 0.12 ? -Math.sign(q.slip) : q.edge > 0 ? -1 : 1, soft, dt)
      if (s.type === 'powder') powder.deep(runs, dt)
    } else if (q.crash && q.speed > 2) powder.spray(q, 0.7, Math.random() < 0.5 ? 1 : -1, 0.8, dt)
  }
  const wake = (q) => powder.who.value.set(q.x, q.y + 0.75 - (q.sink || 0) * 0.5, q.z)
  let sinceFall = 0
  const more = () => ({ attempt: attempt && { ...attempt }, points: session.points, reel: reel.next })
  function skiing(dt) {
    // After a fall is taken back, time starts slowly.
    if (slow < 1) {
      dt *= slow
      slow = min(1, slow + dt * 1.1 + 0.002)
    }
    const keys = input.read(dt)
    // A pause lets go of the keys: that is no jump.
    if (input.dropped) p.crouch = 0
    input.dropped = false
    left = min(left + dt, 0.1)
    while (left >= FIXED) {
      old = { x: p.x, y: p.y, z: p.z, yaw: p.yaw }
      step(p, keys, world, FIXED, emit)
      rewind.watch(p, more)
      progress(FIXED)
      left -= FIXED
    }
    // For as long as you lie there, and a little longer.
    if (p.crash) {
      sinceFall = offer === 5 ? sinceFall + dt : 0
      offer = 5
    } else {
      offer = max(0, offer - dt)
      sinceFall += dt
    }
    const k = left / FIXED, a = old && hypot(old.x - p.x, old.z - p.z) < 3 ? old : p
    Object.assign(view, p, { x: mix(a.x, p.x, k), y: mix(a.y, p.y, k), z: mix(a.z, p.z, k), yaw: a.yaw + turnTo(a.yaw, p.yaw) * k })
    flying(p, dt)
    wake(view)
    reel.add(view, keys, deform.clock, dt)
    mark(view)
    eye.turn = input.look
    skier.pose(view, keys, dt, U.uWind.value)
    eye.ski(view, dt, skier.eyes)
    const own = eye.view === 'helmet' && !p.crash
    skier.show(!own || !eye.calm || !p.air || abs(p.flip) < 0.01, own)
    return view
  }
  const at = new T.Vector3()
  function riding(dt) {
    const { line, i } = ride
    input.read(dt)
    ride.t += dt
    const kind = line.kind, quick = ride.jumped ? 1.6 : 1 + (line.drag ? 1.6 : 3) * smooth(0.4, 3, ride.t), L = line.length
    lifts.time += dt * (quick - 1)
    const d = carrierAt(line, lifts.time + dt, i / line.count), heading = loopPoint(at, line, d)
    if (!blackout && (d > L - 4 || (ride.done && d < L * 0.5))) {
      if (!ride.done) {
        ride.done = true
        cut(getOff)
      }
    } else if (ride.t > 17 && d < L * 0.7) skipRide()
    // Where you are on it.
    const yaw = PI - heading
    Object.assign(p, { x: at.x, z: at.z, yaw, speed: 0, edge: 0, vx: 0, vy: 0, vz: 0, air: false, crash: 0, slip: 0, sink: 0, rail: null, normal: [0, 1, 0], back: 0, round: 0 })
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
  // Where live clothes are worked out, and how long that takes.
  const clothes = () => {
    const live = [skier.loose, skier.sway].filter((c) => c?.away).map(({ away: { core, known, took } }) => (!core.ok ? `on the main core (${core.why.join(', ')})` : known ? `${took.toFixed(1)} ms on another core` : 'waiting for another core'))
    return `\nclothes${live.length ? ' ' + live.join(', ') : skier.loose || skier.sway ? ': recorded or still' : ': none that move'}`
  }
  // About the device and what the game holds in its memory.
  const about = () => {
    const { memory, programs } = stage.renderer.info
    return `${clothes().trim()}. Ready in ${ready.toFixed(1)} s, ${memory.geometries} shapes, ${memory.textures} pictures, ${programs.length} shaders. Graphics: ${maker}`
  }
  const card = new CardTime(stage.renderer.getContext())
  function report() {
    const rows = meter.summary()
    $('sums').innerHTML = rows.map((r) => `<tr><th>${r.name}</th>${[Math.round(r.fps), r.slowest + ' ms', r.code.toFixed(1) + ' ms', Math.round(r.picture * 100) + '%'].map((w) => `<td>${w}</td>`).join('')}</tr>`).join('')
    $('sums').parentElement.hidden = $('copy').hidden = !rows.length
    $('nosums').hidden = !!rows.length
  }
  function measure(ms, code) {
    if (paused || mapOpen || mode === 'lobby' || mode === 'replay') return meter.skip(), card.end([])
    const names = [mode === 'ride' ? 'Lifts' : p.snow.type === 'powder' ? 'Powder' : 'Pistes']
    if (p.y > 800) names.push('Near the tops')
    const { triangles, calls } = stage.renderer.info.render
    card.end(names)
    card.read((ms, names) => meter.card(ms, names))
    if (!meter.frame(ms, code, sharp, names, { triangles, draws: calls, capped: pace.steady, eased: pace.level > 0 }) || !saved.meter) return
    const [fps, slowest, game, picture] = words(meter.now), { gpu } = meter.now
    $('now').textContent = `${fps}, ${slowest}\n${picture}, ${game}${gpu === null ? '' : `, graphics ${gpu.toFixed(1)} ms`}\n${(meter.now.triangles / 1e6).toFixed(2)}M triangles, ${Math.round(meter.now.draws)} draws${clothes()}${pace.steady ? '\nheld at 30 fps' : ''}${pace.level ? '\neffects eased' : ''}`
  }

  let last = 0
  const look = new T.Vector3()
  function tick(dt, draw = true) {
    input.buttons()
    stage.renderer.info.reset()
    stage.level = pace.level
    // In a replay time can go slower, or stand still.
    if (mode === 'replay' && !paused) dt *= replay.rate
    clock += dt
    const still = paused || (mapOpen && mode !== 'lobby'), move = still ? 0 : dt
    let who = p
    if (!still) {
      if (mode === 'ski') who = skiing(dt)
      else if (mode === 'ride') who = riding(dt)
      else if (mode === 'replay') who = replaying(dt)
      else {
        who = lobby.tick(dt, U.uWind.value)
      }
    }
    const e = stage.camera.position, fallen = still ? 0 : weather.update(move)
    needsDraw ||= !still
    if (!still) {
      deform.day(weather.wear, max(0, U.uFresh.value - 0.06) * 0.3)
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
      const night = mode === 'ski' || mode === 'replay' || (mode === 'lobby' && lobby.flight === null) ? 1 : 0, facing = mode === 'ski' || mode === 'replay' ? heading(who) : who.yaw || 0
      U.uHead.value.set(who.x, (who.y ?? 0) + 1.75, who.z, night)
      U.uHeadDir.value.set(sin(facing), -0.2 + clamp(((mode === 'replay' ? who : p).vy || 0) / 24, -0.4, 0.2), -cos(facing)).normalize()
    }
    sound.update(mode === 'replay' ? seen : p, still || (mode === 'replay' && !dt) ? 'still' : mode === 'replay' ? 'ski' : mode, hypot(U.uWind.value.x, U.uWind.value.z), weather.wear)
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
    if (document.hidden || lost || dressing) return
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
  refresh()
  tick(0.016, false) // warm() draws the first picture, bit by bit
  await wait(0.96, 'Waxing the skis')
  deform.groove(deform.near.x, deform.near.z, deform.near.x + 1, deform.near.z, 0.3, 0.2)
  deform.fallen = 0.003 // as if it had snowed a little
  powder.burst(p.x, p.y, p.z, 0, 0, 1, 2)
  tick(0.016, false)
  await stage.warm(() => new Promise((r) => setTimeout(r)))
  tick(0.016)
  deform.mine.clear() // that groove was only for show
  deform.reload()
  await wait(1, 'Ready')
  document.body.classList.add('ready')
  // What the changing room needs is fetched once there is nothing else to do.
  if (designer) (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => import('./designer.js').then((d) => d.early()).catch(() => {}))
  ready = performance.now() / 1000
  comeBack(since)
  if (since.settings) {
    tab = since.settings.tab || 'picture'
    $('own').open = !!since.settings.own
    tuning = 'on'
    refresh()
    focus($('back'))
  }
  // Handles for the tests and for tinkering in the console.
  window.lauftal = { get room() { return room }, changing, emit, deform, forest, crowd, pace, terrain, backdrop, meter, measure, skier, powder, world, stage, weather, eye, input, sound, saved, session, rewind, replay, seen, watch, get reel() { return reel }, tick, place, dropIn, board, home, act, lifts, get p() { return p }, get mode() { return mode }, get attempt() { return attempt }, get ride() { return ride }, fall: () => fall(p, emit, 9) }
  if (!asked.has('still')) requestAnimationFrame((t) => {
    last = t
    loop(t)
  })
}

start().catch((e) => {
  console.error(e)
  document.body.classList.add('failed')
  // Another try may help with the connection, or when the graphics are held back.
  $('retry').hidden = !e.missing && !e.known
  $('retry').onclick = () => location.reload()
  $('loading').textContent = e.missing ? `The mountain did not load (${e.missing}). Check your connection.` : /float/.test(e.message) ? 'The graphics of this device are too old for the game.' : /WebGL/.test(e.message) ? (e.known ? 'The browser does not let the game use the graphics chip right now. Close the app or the browser completely and open it again.' + (e.why ? ` (It says: ${e.why})` : '') : 'This browser does not have WebGL 2, which the game needs.') : /2D/.test(e.message) ? 'This browser does not let the game paint its pictures. A privacy setting or add-on may be blocking it.' : 'The game could not start: ' + e.message
})
