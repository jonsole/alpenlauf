// The lifts: gondola cabins, chairs and button bars going round their loops, on towers with their
// sheaves, catwalks and ladders, between stations. Ported from RC Flight Sim (src/world/lifts.js).
// Where everything runs is in lift-lines.js, shared with the physics.
import * as T from 'three'
import { cablePoint, carrierAt, loopPoint } from './lift-lines.js'
import { min, max, abs, hypot, clamp } from './math.js'
import { shades } from './cull.js'
import { U } from './light.js'
import { SolidCells, Solids, solidMaterial, depthMaterial } from './solids.js'
import { seatedSkier } from './people.js'

const NEAR = 170 // carriers closer than this (m) are drawn in full detail
const galvanised = '#9aa3a6'
const dark = '#23282c'
const rubber = '#15171a'
const steel = '#737d82'

const LIVERY = {
  falken: { shell: '#c8323a', band: '#1d2b36', trim: '#f4efe4' },
  silber: { shell: '#dfe5e8', band: '#1f2c36', trim: '#d8342b' },
  wild: { shell: '#1f5f8f', band: '#17222b', trim: '#f2b233' },
  chairs: { seat: '#9c1f28', frame: '#3b4247', bubble: '#d8843c' },
}

/** A rounded rectangle, w along x and d along z, as points round it. */
function rounded(w, d, r, y, n = 5) {
  const out = [];
  for (const [cx, cz, a0] of [[w / 2 - r, d / 2 - r, 0], [-w / 2 + r, d / 2 - r, 1], [-w / 2 + r, -d / 2 + r, 2], [w / 2 - r, -d / 2 + r, 3]]) {
    for (let i = 0; i < n; i++) {
      const a = (a0 + i / (n - 1)) * Math.PI / 2;
      out.push([cx + r * Math.cos(a), y, cz + r * Math.sin(a)]);
    }
  }
  return out;
}

// Carriers hang straight down from the origin (the rope), facing +z.

/** An eight-seat cabin: rounded shell, a band of dark glass all round, doors, ski racks. */
function cabin({ shell, band, trim }) {
  const s = new Solids();
  // Grip, hanger arm and the frame on the roof.
  s.box(0, 0.02, 0, 0.16, 0.2, 0.62, dark);
  s.box(0.1, 0.16, 0, 0.12, 0.16, 0.34, steel);
  s.pipe([[0, 0, 0], [0.34, -0.14, 0], [0.5, -0.5, 0], [0.5, -1.35, 0], [0.32, -1.74, 0], [0, -1.86, 0], [0, -2.1, 0]], 0.055, galvanised, 7);
  s.box(0, -2.12, 0, 0.3, 0.12, 1.25, galvanised);
  for (const z of [-0.55, 0.55]) s.bar([0, -2.12, z], [0, -2.3, z], 0.05, dark);
  const roof = -2.28;
  const H = 2.2;
  // Width (x), length (z) and corner of the shell, bottom to top.
  const profile = [
    [0, 1.66, 1.72, 0.34], [0.1, 1.84, 1.92, 0.4], [0.5, 1.98, 2.1, 0.44], [0.86, 2.02, 2.16, 0.46],
    [0.9, 2.02, 2.16, 0.46], [1.5, 1.94, 2.08, 0.45], [1.86, 1.82, 1.94, 0.43],
    [1.9, 1.82, 1.94, 0.43], [2.08, 1.66, 1.76, 0.4], [H, 1.2, 1.3, 0.34],
  ];
  const glassBand = (i) => i >= 3 && i <= 6;
  s.skin(profile.map(([y, w, d, r], i) => ({
    points: rounded(w, d, r, roof - H + y),
    colour: (j) => (j < 0 ? (i ? shell : dark)
      : glassBand(i) && i !== 3 && i !== 6 ? band
        : i === 3 || i === 6 ? dark : i === 0 ? dark : i === 2 ? trim : shell),
  })));
  // Pillars between the panes, door seams and the racks outside the doors.
  for (const side of [-1, 1]) {
    for (const z of [-0.5, 0, 0.5]) s.box(side * 0.985, roof - H + 1.36, z, 0.05, 1.02, z ? 0.05 : 0.025, dark, [0, 0, side * 0.09]);
    s.box(side * 1.0, roof - H + 0.48, 0, 0.03, 0.78, 0.025, dark);
    for (const z of [-0.3, 0.3]) {
      s.box(side * 1.1, roof - H + 0.42, z, 0.2, 0.26, 0.42, dark);
      s.box(side * 1.1, roof - H + 0.98, z, 0.15, 0.05, 0.42, steel);
      // Skis standing in it.
      for (let k = 0; k < 2; k++) s.box(side * 1.12, roof - H + 1.14, z - 0.1 + k * 0.17, 0.035, 1.5, 0.08, ['#c43c2c', '#2f6db0', '#e0c23a', '#e6e8ea'][(k + (z > 0 ? 2 : 0) + (side > 0 ? 1 : 0)) % 4], [0.03, 0, 0]);
    }
  }
  for (const end of [-1, 1]) s.box(0, roof - H + 1.36, end * 1.045, 0.045, 1.02, 0.05, dark, [end * -0.09, 0, 0]);
  // Benches through the glass's line, and the floor's bumper.
  s.skin([[-0.06, 1.72, 1.8], [0.03, 1.78, 1.86]].map(([y, w, d]) => ({ points: rounded(w, d, 0.36, roof - H + y), colour: () => rubber })));
  return s.geometry();
}

function cabinFar({ shell, band, trim }) {
  const s = new Solids();
  s.pipe([[0, 0, 0], [0.45, -0.4, 0], [0.45, -1.5, 0], [0, -2, 0]], 0.06, galvanised, 4);
  s.skin([[0, 1.7, 1.8, dark], [0.12, 1.95, 2.1, trim], [0.5, 1.98, 2.1, shell], [0.88, 2, 2.14, band], [1.85, 1.84, 1.95, shell], [2.2, 1.3, 1.4, shell]]
    .map(([y, w, d, c]) => ({ points: rounded(w, d, 0.4, -4.48 + y, 2), colour: () => c })));
  return s.geometry();
}

/** A chair for `seats`: hanger, frame, padded seats, headrests, safety bar and footrests. */
function chair(seats, { seat, frame }) {
  const s = new Solids();
  const W = seats * 0.52;
  const y = -3.25; // the seats
  s.box(0, 0.02, 0, 0.16, 0.2, 0.66, dark);
  s.box(0.1, 0.16, 0, 0.12, 0.16, 0.34, steel);
  // The arm: out from the grip, down behind the seats, and forward again.
  s.pipe([[0, 0, 0], [0.02, -0.25, -0.1], [0.02, -0.75, -0.34], [0.02, -1.5, -0.44], [0.02, -2.0, -0.42]], 0.06, galvanised, 7);
  s.box(0, -2.02, -0.42, W * 0.86, 0.1, 0.1, frame);
  for (const side of [-1, 1]) {
    s.pipe([[side * W * 0.43, -2.02, -0.42], [side * W * 0.5, -2.14, -0.42], [side * (W / 2 + 0.06), -2.5, -0.4], [side * (W / 2 + 0.06), -3.1, -0.36], [side * (W / 2 + 0.05), y - 0.1, 0.1], [side * (W / 2 + 0.03), y - 0.06, 0.42]], 0.035, frame, 6);
    s.box(side * (W / 2 + 0.05), y + 0.24, 0.04, 0.07, 0.05, 0.44, dark); // armrest
  }
  s.box(0, y - 0.11, 0.02, W, 0.05, 0.08, frame);
  s.box(0, y + 0.3, -0.3, W, 0.05, 0.06, frame);
  for (let i = 0; i < seats; i++) {
    const x = (i - (seats - 1) / 2) * 0.52;
    s.box(x, y - 0.02, 0.1, 0.48, 0.09, 0.5, seat, [-0.07, 0, 0]);
    s.box(x, y - 0.02, 0.33, 0.46, 0.08, 0.08, '#6f1519', [0.5, 0, 0]);
    s.box(x, y + 0.34, -0.2, 0.47, 0.62, 0.09, seat, [-0.2, 0, 0]);
    s.box(x, y + 0.3, -0.262, 0.44, 0.5, 0.03, rubber, [-0.2, 0, 0]);
    s.box(x, y + 0.72, -0.27, 0.3, 0.14, 0.08, rubber, [-0.2, 0, 0]);
    // Its footrest, on a stalk from the bar.
    if (i % 2 === 0 || seats < 5) {
      s.pipe([[x, y + 0.36, 0.52], [x, y + 0.02, 0.62], [x, y - 0.5, 0.56]], 0.018, steel, 5);
      s.box(x, y - 0.5, 0.56, 0.44, 0.04, 0.05, dark);
    }
  }
  // The safety bar.
  s.pipe([[-W / 2 - 0.02, y + 0.5, -0.3], [-W / 2 - 0.02, y + 0.42, 0.3], [-W / 2 + 0.1, y + 0.36, 0.52], [W / 2 - 0.1, y + 0.36, 0.52], [W / 2 + 0.02, y + 0.42, 0.3], [W / 2 + 0.02, y + 0.5, -0.3]], 0.024, steel, 6);
  return s.geometry();
}

/** The chair's weather bubble, down: a curved shell from behind the heads to in front of the knees. */
function bubble(seats) {
  const s = new Solids();
  const W = seats * 0.52 + 0.16;
  const y = -3.25;
  const arc = [];
  for (let i = 0; i <= 10; i++) {
    const a = -0.35 + (i / 10) * 2.35; // from behind the head, over and down
    arc.push([y + 0.12 + 1.02 * Math.cos(a), 0.08 + 0.78 * Math.sin(a)]);
  }
  s.skin(arc.map(([yy, z]) => ({
    points: Array.from({ length: 9 }, (_, j) => {
      const u = j / 4 - 1;
      const in_ = Math.abs(u) ** 5 * 0.1;
      return [(u * W) / 2, yy - in_, z - in_ * 0.6];
    }),
    colour: () => '#fff',
  })), { closed: false, cap: false });
  return s.geometry();
}

function chairFar(seats, { seat, frame }) {
  const s = new Solids();
  const W = seats * 0.52;
  s.box(0, -1, -0.28, 0.1, 2.05, 0.1, galvanised);
  s.box(0, -2.02, -0.42, W, 0.1, 0.1, frame);
  for (const side of [-1, 1]) s.box(side * W / 2, -2.65, -0.38, 0.08, 1.3, 0.08, frame);
  s.box(0, -3.27, 0.1, W, 0.1, 0.5, seat);
  s.box(0, -2.9, -0.2, W, 0.65, 0.1, seat, [-0.2, 0, 0]);
  s.box(0, -2.9, 0.52, W, 0.05, 0.05, steel);
  return s.geometry();
}

/** A T-bar (two skiers) or a button, wound up on its spring box. */
function drag(kind) {
  const s = new Solids();
  const tee = kind === 't-bar';
  s.box(0, 0.02, 0, 0.12, 0.14, 0.3, dark);
  s.bar([0, 0, 0], [0, -0.45, 0], 0.03, steel);
  if (tee) s.ball(0, -0.62, 0, 0.24, '#d9b21c', [0.6, 1, 1], 10);
  s.bar([0, -0.8, 0], [0, tee ? -2.2 : -1.9, 0], tee ? 0.022 : 0.028, tee ? '#55401f' : steel);
  if (tee) s.box(0, -2.22, 0, 1.25, 0.075, 0.085, '#2a2c2e');
  else s.bar([0, -1.95, 0], [0, -1.9, 0], 0.17, '#17191b', 12);
  return s.geometry();
}

/** A tower: footing, tapered tube, ladder, crossarm, and the sheaves with their catwalks. */
function tower(s, line, i) {
  const fine = true;
  const { towers, dx, dz, half, drag: isDrag } = line;
  const t = towers[i];
  const o = new T.Object3D();
  o.position.set(t.x, 0, t.z);
  o.rotation.y = Math.atan2(dx, dz);
  o.updateMatrix();
  s.at.copy(o.matrix);
  const h = t.top - t.base;
  // The rope's slope through it, the mean of the two spans.
  const a = towers[i - 1];
  const b = towers[i + 1];
  const pitch = -Math.atan2(b.top - a.top, b.s - a.s);
  const c = Math.cos(pitch);
  const n = Math.sin(pitch);
  // On the arm's tilted frame: (x, up, along) to the tower's.
  const q = (x, u, v) => [x, t.top + u * c - v * n, u * n + v * c];
  if (isDrag) {
    s.bar([0, t.base - 0.4, 0], [0, t.top + 0.1, 0], 0.17, galvanised, 8, 0.13);
    s.box(0, t.base + 0.05, 0, 0.7, 0.3, 0.7, '#8d8d88');
    s.box(...q(0, 0.12, 0), 2 * half + 0.5, 0.16, 0.18, galvanised, [pitch, 0, 0]);
    for (const side of [-1, 1]) {
      const x = side * half;
      s.box(...q(x, -0.02, 0), 0.05, 0.12, 0.9, steel, [pitch, 0, 0]);
      for (const v of [-0.32, 0.32]) wheel(s, q(x, -0.17, v), 0.15);
    }
    return;
  }
  // Footing and its bolts' flange.
  s.box(0, t.base + 0.1, 0, 2, 0.8, 2, '#8f908b');
  s.bar([0, t.base + 0.45, 0], [0, t.base + 0.55, 0], 0.72, steel, 12);
  s.bar([0, t.base + 0.4, 0], [0, t.top - 0.35, 0], 0.48, galvanised, 14, 0.33);
  // Padding where the skiers go by.
  s.bar([0, t.base + 0.55, 0], [0, t.base + 2.4, 0], 0.62, '#cf2027', 12);
  s.bar([0, t.base + 1.35, 0], [0, t.base + 1.65, 0], 0.63, '#f4f4f2', 12);
  // The ladder up the back, and its hoops.
  const r = (y) => 0.48 - 0.15 * (y - t.base) / h;
  const y0 = t.base + 2.7;
  const y1 = t.top - 0.1;
  for (const side of fine ? [-1, 1] : []) s.bar([side * 0.2, y0, -(r(y0) + 0.16)], [side * 0.2, y1, -(r(y1) + 0.16)], 0.022, steel, 4);
  for (let y = y0 + 0.2; fine && y < y1; y += 0.45) s.box(0, y, -(r(y) + 0.16), 0.4, 0.025, 0.025, steel);
  // The crossarm: a tapering box beam, with lifting frames above it.
  for (const side of [-1, 1]) {
    s.bar(q(0, 0.12, 0), q(side * (half + 0.45), 0.24, 0), 0.26, galvanised, 4, 0.15);
    s.pipe([q(side * half, 0.3, 0), q(side * half, 1.25, 0), q(side * (half - 0.75), 1.25, 0), q(side * (half - 0.75), 0.28, 0)], 0.045, galvanised, 5);
  }
  s.box(...q(0, 0.12, 0), 0.8, 0.44, 0.6, galvanised, [pitch, 0, 0]);
  // Sheaves: more wheels where the rope bends more.
  const bend = Math.abs(Math.atan2(b.top - t.top, b.s - t.s) - Math.atan2(t.top - a.top, t.s - a.s));
  const wheels = Math.min(12, 4 + 2 * Math.round(bend / 0.05));
  const len = wheels * 0.5;
  for (const side of [-1, 1]) {
    const x = side * half;
    s.box(...q(x + side * 0.13, -0.04, 0), 0.07, 0.2, len + 0.1, '#c7b02a', [pitch, 0, 0]);
    for (let k = 0; k < wheels / 2; k++) s.box(...q(x + side * 0.1, -0.16, (k - (wheels / 2 - 1) / 2)), 0.06, 0.12, 0.72, steel, [pitch, 0, 0]);
    for (let k = 0; k < wheels; k++) wheel(s, q(x, -0.27, (k - (wheels - 1) / 2) * 0.5), 0.22, fine);
    // Catwalk outside them, with a handrail.
    const w = x + side * 0.62;
    s.box(...q(w, -0.42, 0), 0.55, 0.05, len + 0.7, '#6d7579', [pitch, 0, 0]);
    if (!fine) continue;
    for (const u of [0.1, 0.6]) s.bar(q(w + side * 0.26, u, -len / 2 - 0.3), q(w + side * 0.26, u, len / 2 + 0.3), 0.02, galvanised, 4);
    for (const v of [-0.5, 0, 0.5]) s.bar(q(w + side * 0.26, -0.42, v * (len + 0.6)), q(w + side * 0.26, 0.6, v * (len + 0.6)), 0.022, galvanised, 4);
  }
  // Its number.
  s.box(0, t.base + 3.4, r(t.base + 3.4) + 0.05, 0.5, 0.36, 0.03, '#f3f4f4');
  s.box(0, t.base + 3.4, r(t.base + 3.4) + 0.07, 0.42, 0.05, 0.02, '#1c4f8f');
}

function wheel(s, [x, y, z], r, hub = true) {
  s.bar([x - 0.05, y, z], [x + 0.05, y, z], r, rubber, hub ? 10 : 6);
  if (hub) s.bar([x - 0.06, y, z], [x + 0.06, y, z], r * 0.55, steel, 8);
}

/** A station: the wheel, and for the big lifts the long smooth roof over it on its legs, deck and cabin. */
function station(s, line, end, ground) {
  const glass = { box: (...a) => { s.as = 1; s.box(...a); s.as = 0; } };
  const t = end ? line.towers.at(-1) : line.towers[0];
  const o = new T.Object3D();
  o.position.set(t.x, t.top, t.z);
  // +z out along the line.
  o.rotation.y = Math.atan2(line.dx, line.dz) + (end ? Math.PI : 0);
  o.updateMatrix();
  s.at.copy(o.matrix);
  const g = t.base - t.top;
  const R = line.half;
  if (line.drag) {
    for (const x of [-0.7, 0.7]) s.bar([x, g - 0.4, -0.2], [x * 0.4, 0.3, 0], 0.13, galvanised, 8);
    s.bar([0, -0.06, 0], [0, 0.06, 0], R, steel, 20);
    s.bar([0, 0.06, 0], [0, 0.5, 0], 0.45, '#c4161c', 10);
    s.box(0, 0.35, -0.4, 1.3, 0.5, 1.7, '#d8dadb');
    if (!end) s.box(-3.4, g + 1.2, 0.5, 2, 2.5, 2.2, '#7a5a3a').box(-3.4, g + 2.55, 0.5, 2.6, 0.16, 2.8, '#3f4448');
    return;
  }
  const gondola = line.kind === 'gondola';
  const trim = gondola ? '#c4161c' : '#1f4e79';
  // The bullwheel, with its spokes.
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * 2 * Math.PI;
    const b = ((k + 1) / 24) * 2 * Math.PI;
    s.bar([R * Math.cos(a), 0, R * Math.sin(a)], [R * Math.cos(b), 0, R * Math.sin(b)], 0.12, '#c7b02a', 6);
    if (k % 4 === 0) s.bar([0, 0, 0], [R * Math.cos(a), 0, R * Math.sin(a)], 0.07, '#c7b02a', 5);
  }
  s.bar([0, -0.5, 0], [0, 0.9, 0], 0.4, steel, 12);
  // Legs, front and back.
  for (const [x, z] of [[-1.1, -4.2], [1.1, -4.2], [0, 6]]) {
    const [wx, , wz] = new T.Vector3(x, 0, z).applyMatrix4(o.matrix).toArray();
    const foot = Math.min(0, ground(wx, wz) - t.top);
    s.bar([x, foot - 0.8, z], [x, 0.9, z], z > 0 ? 0.5 : 0.36, '#d5d8da', 12);
    s.box(x, foot + 0.05, z, 1.5, 0.5, 1.5, '#8f908b');
  }
  // The roof: a long smooth shell, glazed along its sides.
  const L = 9.6;
  const shell = [];
  for (let i = 0; i <= 18; i++) {
    const u = (i / 18) * 2 - 1;
    const k = Math.max(0.02, (1 - Math.abs(u) ** 5) ** 0.4);
    shell.push({ z: u * L, w: (R + 1.35) * (0.55 + 0.45 * k), h: k });
  }
  const section = 22;
  const rings = shell.map(({ z, w, h }) => {
    const points = [];
    for (let j = 0; j < section; j++) {
      const a = (j / section) * 2 * Math.PI;
      const cx = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.55;
      const cy = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.7;
      points.push([cx * w, 1.15 + cy * (cy > 0 ? 1.25 : 0.62) * h, z]);
    }
    return points;
  });
  s.skin(rings.map((points) => ({
    points: points.slice().reverse(),
    colour: (j) => {
      const y = j < 0 ? 9 : points[section - 1 - j][1];
      return y > 1.95 ? '#e9ebec' : y > 1.02 ? (gondola ? '#c9ced1' : '#dfe3e5') : y > 0.9 ? trim : '#5a6469';
    },
  })), { cap: false });
  for (const side of [-1, 1]) {
    glass.box(side * (R + 1.33), 1.5, 0, 0.06, 0.62, 13.5, '#fff');
    s.box(side * (R + 1.37), 1.16, 0, 0.05, 0.07, 13.8, trim);
  }
  // The boarding deck, with its edge and the way in.
  s.box(0, g + 0.18, -0.6, 2 * R + 5.2, 0.5, 15.5, '#8b8d8c');
  s.box(0, g + 0.45, -0.6, 2 * R + 4.6, 0.06, 15, '#565c5f');
  for (const side of [-1, 1]) {
    for (let k = -3; k <= 3; k++) s.bar([side * (R + 2.4), g + 0.4, k * 2.3 - 0.6], [side * (R + 2.4), g + 1.45, k * 2.3 - 0.6], 0.035, galvanised, 5);
    for (const u of [0.95, 1.45]) s.bar([side * (R + 2.4), g + u, -7.5], [side * (R + 2.4), g + u, 6.3], 0.03, galvanised, 5);
  }
  // The operator's cabin.
  s.box(R + 4.6, g + 0.9, 1.5, 2.6, 1.9, 3, '#e4e6e6').box(R + 4.6, g + 3.05, 1.5, 3.2, 0.22, 3.6, trim);
  s.box(R + 4.6, g + 2.86, 1.5, 2.6, 0.2, 3, '#e4e6e6');
  glass.box(R + 4.6, g + 2.3, 1.5, 2.52, 0.95, 2.92, '#fff');
  for (const x of [-1, 1]) for (const z of [-1, 1]) s.box(R + 4.6 + x * 1.25, g + 2.3, 1.5 + z * 1.45, 0.12, 1, 0.12, '#e4e6e6');
}


export class Lifts {
  constructor(world, stage, fixtures) {
    this.reach = stage.quality.lite ? 1000 : 2600
    this.sharp = stage.quality.close[1] // half the width of the map of sharp shadows (m)
    this.lines = world.lines
    const fixed = new SolidCells(300), stations = new SolidCells(60), ropes = new SolidCells(300), p = new T.Vector3()
    for (const line of world.lines) {
      for (let i = 1; i < line.towers.length - 1; i++) tower(fixed.at(line.towers[i].x, line.towers[i].z), line, i)
      for (const end of [0, 1]) station(stations.at(line.towers.at(-end).x, line.towers.at(-end).z), line, end, (x, z) => world.ground(x, z))
      // The rope: a chain of thin bars, closer together where it curves most.
      for (const side of [-1, 1]) {
        let last = null
        for (let k = 1; k < line.towers.length; k++) {
          const a = line.towers[k - 1].s, b = line.towers[k].s, n = Math.max(2, Math.ceil((b - a) / 14))
          for (let i = last ? 1 : 0; i <= n; i++) {
            cablePoint(p, line, a + ((b - a) * i) / n, side)
            const q = [p.x, p.y, p.z]
            if (last) ropes.at(p.x, p.z).bar(last, q, line.drag ? 0.014 : 0.028, '#30363a', 4)
            last = q
          }
        }
      }
    }
    const depth = depthMaterial(), paint = solidMaterial({ shine: 0.15 })
    for (const { m, range, broad } of [...fixed.meshes(paint), ...stations.meshes(paint)]) stage.scene.add(fixtures.add(stage.cast(m, depth, depth, broad), 6000, range))
    // Ropes stay whole: thin as they are, you see them against the sky.
    for (const { m } of ropes.meshes(solidMaterial({ cap: 0 }))) stage.scene.add(fixtures.add(m, 1500))
    const shiny = solidMaterial({ shine: 0.5 }), instanced = depthMaterial(), plain = solidMaterial({ shine: 0.3 }), jackets = solidMaterial({ tinted: true, cap: 0.4 }), glass = solidMaterial({ shine: 1, opacity: 0.22, double: true, cap: 0 })
    this.groups = world.lines.map((line, index) => {
      const n = line.count, livery = LIVERY[line.id] || LIVERY.chairs, chairs = line.kind === 'chair_lift'
      const make = (geo, mat, count = n) => {
        const m = new T.InstancedMesh(geo, mat, count)
        m.instanceMatrix.setUsage(T.DynamicDrawUsage)
        m.frustumCulled = false
        stage.scene.add(m)
        return m
      }
      const parts = line.kind === 'gondola' ? { near: make(cabin(livery), shiny), far: make(cabinFar(livery), plain) } : chairs ? { near: make(chair(line.seats, livery), shiny), far: make(chairFar(line.seats, livery), plain) } : { near: make(drag(line.kind), plain) }
      stage.cast(parts.near, instanced, null)
      parts.near.geometry.computeBoundingBox()
      if (chairs && line.seats > 4) parts.bubble = make(bubble(line.seats), glass)
      if (chairs) {
        const g = seatedSkier(), count = n * line.seats, tint = new Float32Array(count * 3), c = new T.Color()
        for (let i = 0; i < count; i++) c.setHSL((i * 0.381966) % 1, 0.66, 0.4 + 0.16 * ((i * 7) % 3)).toArray(tint, i * 3)
        g.setAttribute('iTint', new T.InstancedBufferAttribute(tint, 3))
        parts.riders = make(g, jackets, count)
        parts.taken = Array.from({ length: count }, (_, i) => Math.abs(Math.sin(i * 91.17 + index * 7.3)) < 0.55)
      }
      return { line, n, parts, chairs }
    })
    this.at = new T.Object3D()
    this.seat = new T.Matrix4()
    this.time = 0
    this.frustum = new T.Frustum()
    this.view = new T.Matrix4()
    this.ball = new T.Sphere(new T.Vector3(), 7)
  }
  // Where carrier i of a line is now: position and heading.
  carrier(line, i, out) {
    return loopPoint(out, line, carrierAt(line, this.time, i / line.count))
  }
  // Which carrier will come through the bottom station next.
  next(line) {
    let best = 0, d0 = 1e9
    for (let i = 0; i < line.count; i++) {
      const d = carrierAt(line, this.time, i / line.count), ahead = (line.loop + 3 - d) % line.loop
      if (ahead < d0) [best, d0] = [i, ahead]
    }
    return best
  }
  // `keep`: { line, i } a carrier whose seats belong to the player. `focus`: the middle of the sharp shadows.
  update(dt, camera, keep, focus) {
    this.time += dt
    const { at, seat } = this, look = camera.getWorldDirection((this.look ||= new T.Vector3()))
    this.frustum.setFromProjectionMatrix(this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    for (const { line, n, parts, chairs } of this.groups) {
      let near = 0, far = 0, sat = 0, casts = false
      const { min: low, max: high } = parts.near.geometry.boundingBox, wide = this.sharp + 1 + hypot(max(-low.x, high.x), max(-low.z, high.z))
      // Seen from above a line is straight, so this tells quickly what is too far away or behind you.
      const L = line.length, reach = line.drag ? 260 : this.reach, ex = line.towers[0].x - camera.position.x, ez = line.towers[0].z - camera.position.z, s0 = -clamp(-(ex * line.dx + ez * line.dz), 0, L)
      const none = hypot(ex - s0 * line.dx, ez - s0 * line.dz) > reach + 10
      for (let i = 0; i < n && !none; i++) {
        const d = carrierAt(line, this.time, i / n), s = min(d, max(0, line.loop - d), L), x = ex + s * line.dx, z = ez + s * line.dz
        if (x * x + z * z > (reach + 20) ** 2 || x * look.x + z * look.z < -25 - 500 * abs(look.y)) continue
        const heading = loopPoint(at.position, line, d)
        this.ball.center.copy(at.position)
        if (!this.frustum.intersectsSphere(this.ball)) continue
        const away = at.position.distanceTo(camera.position)
        if (away > reach) continue
        at.rotation.set(0, heading, 0.018 * Math.sin(this.time * 0.9 + i * 2.1))
        at.updateMatrix()
        if (away < NEAR || !parts.far) {
          casts ||= shades(U.uSunDir.value, wide, at.position.x - focus.x, at.position.y + low.y - focus.y, at.position.z - focus.z, high.y - low.y)
          parts.near.setMatrixAt(near, at.matrix)
          parts.bubble?.setMatrixAt(near++, at.matrix)
          if (!parts.bubble) near++
          if (parts.riders && d < line.length)
            for (let k = 0; k < line.seats; k++) {
              if (!parts.taken[i * line.seats + k] || (keep && keep.line === line && keep.i === i)) continue
              parts.riders.setMatrixAt(sat++, seat.makeTranslation((k - (line.seats - 1) / 2) * 0.52, -3.2, 0.02).premultiply(at.matrix))
            }
        } else parts.far.setMatrixAt(far++, at.matrix)
      }
      // One draws all of them, so only when no shadow comes near is there something to save.
      parts.near.userData.aside = !casts
      for (const [m, c] of [[parts.near, near], [parts.far, far], [parts.bubble, near], [parts.riders, sat]]) {
        if (!m) continue
        m.count = c
        m.visible = c > 0
        if (!c) continue
        m.instanceMatrix.clearUpdateRanges()
        m.instanceMatrix.addUpdateRange(0, c * 16)
        m.instanceMatrix.needsUpdate = true
      }
    }
  }
}
