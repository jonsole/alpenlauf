// The design of the fictional ski area. Positions are metres east and south of the village square.
// They were drawn on a bigger mountain, and are shrunk to SCALE: short, steep runs are more fun.
export const SCALE = 0.52
const shrink = (list) => list.map(([x, z]) => [x * SCALE, z * SCALE])
export const peaks = [
  { id: 'falken', name: 'Falkenkogel', x: -2750 * SCALE, z: -3450 * SCALE, lift: 130 },
  { id: 'silber', name: 'Silberspitze', x: 60 * SCALE, z: -4680 * SCALE, lift: 215 },
  { id: 'wild', name: 'Wildhorn', x: 2720 * SCALE, z: -3560 * SCALE, lift: 165 },
  { id: 'alm', name: 'Sonnalm', x: 80, z: -1400, lift: -128 },
]
const home = [0, -95]
// `width`: from the middle to the edge (m). `limits`: the least and greatest gradient anywhere on it, so
// no run has a flat part. `bends`: roughly how far it swings and how long its turns are (m). `rolls`: height
// and length of its steeper and gentler stretches. `lips`: height of the natural jumps. `edges`: how many short
// stretches have a drop beside them, and `cliff` how deep it is.
// `land`: what lies beside it, and from where (fraction of its length): a bowl, a gully, the forest, an
// open face, or a hillside that is up on one side. The ideas come from real pistes: bowls that run together
// into a gully, a long gorge, a steep last face above the village.
const blue = { colour: 'blue', grade: 0.26, limits: [0.2, 0.44], width: 9.5, bends: [46, 380], rolls: [3, 300], lips: 1.3, edges: 0, cliff: 0 }
const red = { colour: 'red', grade: 0.36, limits: [0.25, 0.7], width: 7.8, bends: [74, 310], rolls: [9, 280], lips: 2.3, edges: 1, cliff: 12 }
const black = { colour: 'black', grade: 0.5, limits: [0.29, 1.05], width: 6.4, bends: [74, 270], rolls: [15, 270], lips: 2, edges: 2, cliff: 18 }
// Snow is the prepared surface: corduroy, mogul, ice or park.
// Runs cross each other on the way down, and Panorama takes a bridge over Hexenkessel.
export const bridges = [{ over: 2, under: 4 }]
// `wide` opens part of a run out into a freestyle area: from, to (fractions of its length), half width.
export const runs = [
  { ...red, n: 1, name: 'Kaiserabfahrt', from: 'silber', land: [['bowl', 0], ['hill', 0.3], ['forest', 0.55]], width: 9, via: [...shrink([[1000, -3650], [820, -2750], [450, -1950], [450, -1150]]), [172, -330], home] },
  { ...blue, n: 2, name: 'Panorama', from: 'silber', land: [['face', 0], ['bowl', 0.12], ['forest', 0.5], ['hill', 0.7]], via: [...shrink([[-1050, -3900], [-1000, -2850], [-430, -2000], [-560, -1150]]), home] },
  { ...black, n: 3, name: 'Silberrinne', from: 'silber', land: [['gully', 0], ['bowl', 0.45], ['forest', 0.6]], snow: 'mogul', via: [...shrink([[300, -3500], [480, -2600], [810, -1800], [650, -1050]]), [228, -330], home] },
  { ...red, n: 4, name: 'Hexenkessel', from: 'silber', land: [['bowl', 0], ['gully', 0.35], ['forest', 0.65]], via: [...shrink([[-420, -3500], [-520, -2700], [-960, -1950], [-820, -1150]]), home] },
  { ...blue, n: 5, name: 'Sonnenweg', from: 'falken', land: [['bowl', 0], ['hill', 0.3], ['forest', 0.55]], via: [...shrink([[-3350, -2550], [-2550, -1600], [-1500, -1500], [-1040, -1000], [-600, -640]]), home] },
  { ...red, n: 6, name: 'Adlerhorst', from: 'falken', land: [['hill', 0], ['bowl', 0.2], ['gully', 0.5], ['forest', 0.65]], via: [...shrink([[-1850, -2750], [-1330, -1900], [-1180, -1420], [-1180, -1080], [-1350, -740], [-900, -480]]), home] },
  { ...black, n: 7, name: 'Falkensturz', from: 'falken', land: [['gully', 0], ['face', 0.3], ['forest', 0.5]], snow: 'mogul', via: [...shrink([[-2500, -2500], [-1950, -1850], [-1720, -1250], [-1560, -800], [-760, -330]]), home] },
  { ...black, n: 8, name: 'Gasselhöhe Weltcup', from: 'wild', land: [['face', 0], ['gully', 0.2], ['hill', 0.4], ['forest', 0.6]], snow: 'ice', width: 8, via: [...shrink([[2050, -2650], [1750, -1800], [1150, -1080], [600, -560]]), home] },
  { ...red, n: 9, name: 'Gamsgraben', from: 'wild', land: [['bowl', 0], ['gully', 0.15], ['forest', 0.75]], via: [...shrink([[2700, -2400], [2300, -1550], [1880, -1000], [1080, -520], [480, -240]]), home] },
  { ...blue, n: 10, name: 'Murmeltier', from: 'wild', land: [['bowl', 0], ['forest', 0.4], ['hill', 0.65]], via: [...shrink([[1700, -3350], [1520, -2500], [1480, -1750], [1620, -1250], [1180, -700], [520, -310]]), home] },
  { ...blue, n: 11, name: 'Dorfwiese', from: 'alm', land: [['bowl', 0], ['forest', 0.4]], width: 11, via: [...shrink([[-170, -1250], [-160, -700]]), home] },
  { ...red, n: 12, name: 'Snowpark', from: 'alm', land: [['bowl', 0]], snow: 'park', width: 12, bends: [14, 600], rolls: [0, 400], lips: 0, edges: 0, cliff: 0, limits: [0.2, 0.35], wide: [0.06, 0.84, 34], via: [[104, -1160], [112, -900], [112, -640], [92, -380], home] },
]

// Narrow, ungroomed trails through the forest. They leave one run and join another
// (run number, fraction of its length), by way of the points in between.
export const trails = [
  { name: 'Wichtelweg', from: [2, 0.66], to: [4, 0.86], via: shrink([[-600, -1500]]) },
  { name: 'Hexensteig', from: [4, 0.6], to: [6, 0.8], via: shrink([[-1080, -1350]]) },
  { name: 'Eulenpfad', from: [1, 0.68], to: [3, 0.86], via: shrink([[560, -1330]]) },
  { name: 'Fuchsbau', from: [3, 0.62], to: [8, 0.82], via: shrink([[900, -1400]]) },
  { name: 'Luchspfad', from: [10, 0.62], to: [8, 0.72], via: shrink([[1430, -1650]]) },
  { name: 'Hirschgraben', from: [6, 0.42], to: [5, 0.7], via: shrink([[-1500, -1980]]) },
  { name: 'Zwergenschuss', from: [9, 0.3], to: [8, 0.62], via: [[1344, -1200]] },
]
// Groomed traverses that join neighbouring runs, and so the three mountains.
export const links = [
  { name: 'Adlerquerung', from: [7, 0.2], to: [6, 0.3] },
  { name: 'Sonnenquerung', from: [5, 0.35], to: [7, 0.35] },
  { name: 'Hoher Ziehweg', from: [2, 0.3], to: [6, 0.31] },
  { name: 'Kesselweg', from: [6, 0.38], to: [4, 0.56] },
  { name: 'Wildwechsel', from: [1, 0.3], to: [10, 0.3] },
  { name: 'Silberquerung', from: [10, 0.35], to: [1, 0.5] },
  { name: 'Hornquerung', from: [9, 0.4], to: [8, 0.5] },
  { name: 'Gamssteig', from: [8, 0.4], to: [10, 0.5] },
  { name: 'Almweg', from: [2, 0.52], to: [12, 0.24] },
]
// Lifts. An end is a point beside the village ([x, z]), a summit, or a place beside a run:
// { run, at: fraction of its length, side: 1 or -1, off: metres from its edge }.
export const lifts = [
  { id: 'falken', name: 'Falkenbahn', kind: 'gondola', from: [-44, 16], to: 'falken' },
  { id: 'silber', name: 'Silberbahn', kind: 'gondola', from: [0, 16], to: 'silber' },
  { id: 'wild', name: 'Wildhornbahn', kind: 'gondola', from: [44, 16], to: 'wild' },
  { id: 'alm', name: 'Sonnalmbahn', kind: 'chair_lift', seats: 6, from: [330, -60], to: 'alm' },
  { id: 'kessel', name: 'Kesselbahn', kind: 'chair_lift', seats: 4, from: { run: 4, at: 0.47, side: 1, off: 22 }, to: { run: 2, at: 0.17, side: -1, off: 20 } },
  { id: 'adler', name: 'Adlersessel', kind: 'chair_lift', seats: 4, from: { run: 7, at: 0.52, side: -1, off: 22 }, to: { run: 6, at: 0.2, side: 1, off: 20 } },
  { id: 'horn', name: 'Hornsessel', kind: 'chair_lift', seats: 4, from: { run: 8, at: 0.6, side: 1, off: 24 }, to: { run: 10, at: 0.24, side: -1, off: 20 } },
  { id: 'park', name: 'Parklift', kind: 'button', from: { run: 12, at: 0.88, side: -1, off: 16 }, to: { run: 12, at: 0.24, side: -1, off: 16 } },
  { id: 'baby', name: 'Zwergerllift', kind: 'button', from: [-190, -60], to: [-330, -420] },
]
