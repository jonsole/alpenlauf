// Where the lifts run: towers, sagging ropes and carriers going round their loops.
// Adapted from RC Flight Sim's src/sim/ski.js, which draws Reiteralm's lifts.
// half: half the distance between the two ropes (m); tower: the usual height
// of the rope at a tower; clear: the least height over the ground anywhere;
// station: the rope's height through the stations; sag: of a span's length;
// speed on the line (m/s), and through the stations where the carriers come
// off the rope (`slow`); gap between carriers (m).
export const LIFT_KINDS = {
  gondola: { half: 3, tower: 15, clear: 11, station: 5.6, sag: 0.011, speed: 7, slow: 0.9, gap: 88 },
  chair_lift: { half: 2.9, tower: 11.5, clear: 8, station: 4.65, sag: 0.012, speed: 5, slow: 1.1, gap: 34 },
  button: { half: 1, tower: 4.8, clear: 3.3, station: 3.3, sag: 0.012, speed: 3.4, gap: 14, drag: true },
};

/** `n` equal steps from a to b. */
const spread = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => [0, 1].map((k) => a[k] + ((b[k] - a[k]) * i) / n));

/** `clear(x, z)`: how far this is from the nearest piste (m). */
export function liftLines(lifts, heightAt, clear = () => 9) {
  return lifts.map((lift) => {
    const K = LIFT_KINDS[lift.kind];
    if (!K) throw new Error(`Lift ${lift.name}: unknown kind ${lift.kind}`);
    if (!(lift.path?.length > 1) || !lift.path.flat().every(Number.isFinite)) throw new Error(`Lift ${lift.name}: its path is not a list of points`);
    const [x0, z0] = lift.path[0];
    const [x1, z1] = lift.path.at(-1);
    const length = Math.hypot(x1 - x0, z1 - z0);
    if (length < 60) throw new Error(`Lift ${lift.name}: its stations are only ${length.toFixed()} m apart`);
    const dx = (x1 - x0) / length;
    const dz = (z1 - z0) / length;
    const path = spread(lift.path[0], lift.path.at(-1), Math.ceil(length / (K.drag ? 75 : 135)));
    const last = path.length - 1;
    // They keep off the pistes. Where that is impossible they take the clearest spot.
    const free = (s) => {
      let best = -Infinity, at = s;
      for (let k = 0; k < 60; k++) {
        const q = s + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 4, room = clear(x0 + q * dx, z0 + q * dz);
        if (room > best) [best, at] = [room, q];
        if (room > 2.5) break;
      }
      return at;
    };
    const stops = path.map(([a, b], i) => (i === 0 ? 0 : i === last ? length : free((a - x0) * dx + (b - z0) * dz)));
    // One more just outside each station, where the hill often bulges. Not on a piste.
    const low = new Set();
    if (!K.drag) for (const s of [22, length - 22]) if (clear(x0 + s * dx, z0 + s * dz) > 2.5 && stops.every((q) => Math.abs(q - s) > 12)) low.add(s);
    const towers = [...stops, ...low].sort((a, b) => a - b).map((s, i, all) => {
      const x = x0 + s * dx;
      const z = z0 + s * dz;
      const base = heightAt(x, z);
      const end = i === 0 || i === all.length - 1;
      return { x, z, s, base, end, top: base + (end ? K.station : low.has(s) ? K.station + 3.4 : K.tower) };
    }).filter((t, i, all) => t.end || (t.s > 6 && t.s < length - 6 && t.s - all[i - 1].s > 3));
    const line = { ...lift, length, dx, dz, half: K.half, drag: !!K.drag, sag: K.sag, towers };
    // Raise the towers either side of any span that comes too near the ground.
    const p = { x: 0, y: 0, z: 0, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } };
    for (let pass = 0; pass < 40; pass++) {
      let moved = false;
      for (let i = 1; i < towers.length; i++) {
        const a = towers[i - 1];
        const b = towers[i];
        const n = Math.max(2, Math.ceil((b.s - a.s) / 8));
        for (let k = 1; k < n; k++) {
          const f = k / n;
          const s = a.s + (b.s - a.s) * f;
          // (Close to a station it may come down to platform height.)
          const near = Math.min(s, length - s);
          const need = Math.min(K.clear, K.station - 0.4 + near * 0.25);
          let short = Infinity;
          for (const side of [-1, 1]) {
            cablePoint(p, line, s, side);
            short = Math.min(short, p.y - heightAt(p.x, p.z));
          }
          if (short >= need) continue;
          const up = need - short + 0.05;
          const grow = [!a.end && a.top - a.base < 46 ? 1 - f : 0, !b.end && b.top - b.base < 46 ? f : 0];
          const sum = grow[0] ** 2 + grow[1] ** 2;
          if (sum < 1e-3) continue;
          a.top += (up * grow[0]) / sum;
          b.top += (up * grow[1]) / sum;
          moved = true;
        }
      }
      // And a rope bends only a little over a tower: one standing well below
      // the line between its neighbours comes up to meet it.
      for (let i = 1; i < towers.length - 1; i++) {
        const [a, t, b] = [towers[i - 1], towers[i], towers[i + 1]];
        const line_ = a.top + ((b.top - a.top) * (t.s - a.s)) / (b.s - a.s);
        const low = line_ - 0.09 * Math.min(t.s - a.s, b.s - t.s);
        if (t.top >= low - 0.02) continue;
        t.top = low;
        moved = true;
      }
      if (!moved) break;
    }
    line.loop = 2 * length + 2 * Math.PI * K.half;
    line.timing = timing(line, K);
    line.count = Math.max(4, Math.round((line.timing.period * K.speed) / (K.gap * (lift.kind === 'chair_lift' ? 1 + (lift.seats - 4) * 0.12 : 1))));
    return line;
  });
}

/** A point on the rope, `s` m from the bottom station, on the way up (side 1) or down (-1). */
export function cablePoint(out, line, s, side) {
  const { towers, dx, dz } = line;
  // The first tower at or above s.
  let i = 1, j = towers.length - 1;
  while (i < j) {
    const m = (i + j) >> 1;
    if (towers[m].s < s) i = m + 1;
    else j = m;
  }
  const a = towers[i - 1];
  const b = towers[i];
  const span = b.s - a.s;
  const k = Math.min(1, Math.max(0, (s - a.s) / span));
  const o = side * line.half;
  return out.set(a.x + (b.x - a.x) * k + o * dz, a.top + (b.top - a.top) * k - 4 * line.sag * span * k * (1 - k), a.z + (b.z - a.z) * k - o * dx);
}

/**
 * Where a carrier is `d` m round the whole loop: up one side, round the top
 * wheel, down the other and round the bottom one. Returns its heading
 * (rotation about y, facing the way it's going).
 */
export function loopPoint(out, line, d) {
  const { length: L, half: r, dx, dz, towers } = line;
  const turn = Math.PI * r;
  d = ((d % line.loop) + line.loop) % line.loop;
  if (d < L) {
    cablePoint(out, line, d, 1);
    return Math.atan2(dx, dz);
  }
  if (d >= L + turn && d < 2 * L + turn) {
    cablePoint(out, line, 2 * L + turn - d, -1);
    return Math.atan2(-dx, -dz);
  }
  const top = d < L + turn;
  const c = top ? towers.at(-1) : towers[0];
  const a = (top ? d - L : d - 2 * L - turn) / r;
  const f = top ? 1 : -1; // which way the line points, out of this station
  const co = Math.cos(a) * f;
  const si = Math.sin(a) * f;
  out.set(c.x + r * (co * dz + si * dx), c.top, c.z + r * (-co * dx + si * dz));
  return Math.atan2(-si * dz + co * dx, si * dx + co * dz);
}

/** The first time from `time` on (s) at which that carrier is from `a` to `b` m round the loop. */
export function whenAt(line, time, phase, a, b) {
  for (let t = time; t <= time + line.timing.period + 0.1; t += 0.1) {
    const d = carrierAt(line, t, phase);
    if (d >= a && d < b) return t;
  }
  return time;
}

/** How far round the loop a carrier is, at even steps of time: slow in the stations, fast on the line. */
function timing(line, K) {
  const { loop, length: L, half } = line;
  const turn = Math.PI * half;
  const step = 1;
  const n = Math.ceil(loop / step);
  const t = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const d = (i + 0.5) * (loop / n);
    // How far outside a station (the wheel and 12 m of line before it).
    const at = d < L ? Math.min(d, L - d) : d < L + turn ? 0 : d < 2 * L + turn ? Math.min(d - L - turn, 2 * L + turn - d) : 0;
    const k = Math.min(1, Math.max(0, (at - 7) / 16));
    const v = K.slow ? K.slow + (K.speed - K.slow) * k * k * (3 - 2 * k) : K.speed;
    t[i + 1] = t[i] + loop / n / v;
  }
  const period = t[n];
  const m = Math.ceil(period * 2);
  const at = new Float64Array(m + 1);
  let i = 0;
  for (let q = 0; q <= m; q++) {
    const want = (q / m) * period;
    while (i < n - 1 && t[i + 1] < want) i++;
    at[q] = ((i + (want - t[i]) / (t[i + 1] - t[i])) * loop) / n;
  }
  at[m] = loop;
  return { period, at };
}

/** Distance round the loop at a time (s), for the carrier that starts `phase` (0-1) round. */
export function carrierAt(line, time, phase) {
  const { period, at } = line.timing;
  const f = (((time / period + phase) % 1) + 1) % 1 * (at.length - 1);
  const i = Math.floor(f);
  return at[i] + (at[i + 1] - at[i]) * (f - i);
}
