// Ground height math from the free lidar survey: green slopes, putt reads and
// "plays like" yardages. Grids are stored on each hole as
// { e, n, s, w, h, b, z }: the UTM spot (metres) of the north-west cell's
// centre, the cell size s, the size w×h, a base height b (metres) and z, the
// heights in centimetres above b packed as base64 16-bit numbers.

import { toUtm, fromUtm } from './utm.js';

const NODATA = -32768;
const M_TO_FT = 3.28084;
const M_TO_YD = 1.09361;
const CUP_IN = 4.25;

// ---- Packing grids ---------------------------------------------------------

export function encodeGrid({ e, n, s, w, h }, values) {
  let lo = Infinity;
  for (const v of values) if (Number.isFinite(v) && v < lo) lo = v;
  if (!Number.isFinite(lo)) return null;
  const b = Math.floor(lo);
  const ints = new Int16Array(values.length);
  values.forEach((v, i) => { ints[i] = Number.isFinite(v) ? Math.max(-32767, Math.min(32767, Math.round((v - b) * 100))) : NODATA; });
  const bytes = new Uint8Array(ints.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return { e: round2(e), n: round2(n), s, w, h, b, z: btoa(bin) };
}

const decoded = new WeakMap();
function heights(g) {
  let out = decoded.get(g);
  if (out) return out;
  const bin = atob(g.z);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const ints = new Int16Array(bytes.buffer);
  out = new Float32Array(ints.length);
  ints.forEach((v, i) => { out[i] = v === NODATA ? NaN : g.b + v / 100; });
  // The survey is a few cm noisy point to point. On the fine green grid that
  // would show as fake bumps, so smooth it over about 3 metres.
  if (g.s <= 1) out = smooth(smooth(out, g.w, g.h), g.w, g.h);
  decoded.set(g, out);
  return out;
}

function smooth(z, w, h) {
  const out = new Float32Array(z.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const v = z[yy * w + xx];
          if (Number.isFinite(v)) { sum += v; n++; }
        }
      }
      out[y * w + x] = n && Number.isFinite(z[y * w + x]) ? sum / n : NaN;
    }
  }
  return out;
}

const round2 = (x) => Math.round(x * 100) / 100;

// ---- Reading grids ---------------------------------------------------------

// Height (metres) at a UTM point, smoothly between cells. null if off the grid.
export function heightAt(g, p) {
  if (!g || !p) return null;
  const z = heights(g);
  const x = (p.e - g.e) / g.s;
  const y = (g.n - p.n) / g.s;
  if (x < 0 || y < 0 || x > g.w - 1 || y > g.h - 1) return null;
  const i = Math.min(Math.floor(x), g.w - 2);
  const j = Math.min(Math.floor(y), g.h - 2);
  const fx = x - i;
  const fy = y - j;
  const at = (a, b) => z[b * g.w + a];
  const v = at(i, j) * (1 - fx) * (1 - fy) + at(i + 1, j) * fx * (1 - fy) + at(i, j + 1) * (1 - fx) * fy + at(i + 1, j + 1) * fx * fy;
  return Number.isFinite(v) ? v : null;
}

// Uphill direction and steepness at a point: { de, dn } in metres of rise per metre.
export function slopeAt(g, p) {
  const d = Math.max(g.s, 1.5);
  const e1 = heightAt(g, { e: p.e + d, n: p.n });
  const e0 = heightAt(g, { e: p.e - d, n: p.n });
  const n1 = heightAt(g, { e: p.e, n: p.n + d });
  const n0 = heightAt(g, { e: p.e, n: p.n - d });
  if ([e1, e0, n1, n0].some((v) => v === null)) return null;
  return { de: (e1 - e0) / (2 * d), dn: (n1 - n0) / (2 * d) };
}

// Height at a lat/lng from whichever of the hole's grids covers it (the
// detailed green grid first).
export function heightAtLatLng(hole, pt) {
  const p = toUtm(pt);
  return heightAt(hole?.elev?.g, p) ?? heightAt(hole?.elev?.c, p);
}

// ---- Plays like --------------------------------------------------------------

// Uphill shots play longer, downhill shorter: about 1 yard per 3 feet.
export function playsLike(hole, from, yards) {
  if (!hole?.green || !from || !yards) return null;
  const z0 = heightAtLatLng(hole, from);
  const z1 = heightAtLatLng(hole, hole.green);
  if (z0 === null || z1 === null) return null;
  const feet = (z1 - z0) * M_TO_FT;
  return { yards: Math.round(yards + feet / 3), feet: Math.round(feet) };
}

// ---- Green slope arrows -------------------------------------------------------

// Arrows pointing downhill across the green, every `every` metres, only where
// the green is (inside its outline when we have one).
export function slopeArrows(hole, every = 3) {
  const g = hole?.elev?.g;
  if (!g) return [];
  const shape = hole.green_shape?.map((pt) => toUtm(pt));
  const out = [];
  for (let y = 1; y < g.h - 1; y += every / g.s) {
    for (let x = 1; x < g.w - 1; x += every / g.s) {
      const p = { e: g.e + x * g.s, n: g.n - y * g.s };
      if (shape ? !inside(p, shape) : Math.hypot(p.e - (g.e + (g.w - 1) * g.s / 2), p.n - (g.n - (g.h - 1) * g.s / 2)) > 14) continue;
      const sl = slopeAt(g, p);
      if (!sl) continue;
      const pct = Math.hypot(sl.de, sl.dn) * 100;
      out.push({ at: fromUtm(p), angle: Math.atan2(-sl.de, -sl.dn) * 180 / Math.PI, pct: Math.round(pct * 10) / 10 });
    }
  }
  // Perfectly level ground is the survey being flattened there, not a flat
  // green: draw no arrows rather than claim the green has no slope.
  if (out.length && out.every((a) => a.pct < 0.05)) return [];
  return out;
}

function inside(p, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.n > p.n) !== (b.n > p.n) && p.e < ((b.e - a.e) * (p.n - a.n)) / (b.n - a.n) + a.e) ins = !ins;
  }
  return ins;
}

// Overall tilt of the green, in plain words.
export function greenTilt(hole) {
  const arrows = slopeArrows(hole, 2);
  if (!arrows.length) return null;
  let x = 0, y = 0, pct = 0;
  for (const a of arrows) {
    const r = (a.angle * Math.PI) / 180;
    x += Math.sin(r) * a.pct;
    y += Math.cos(r) * a.pct;
    pct += a.pct;
  }
  return { angle: Math.atan2(x, y) * 180 / Math.PI, avgPct: Math.round((pct / arrows.length) * 10) / 10 };
}

// ---- Putt reads ------------------------------------------------------------------

const G = 9.81;
const ROLL = 5 / 7; // a rolling ball feels 5/7 of the slope's pull
const STIMP_SPEED = 1.83; // m/s a ball leaves a Stimpmeter ramp

// Rolls a ball across the green grid. Returns where it stops and how far left
// or right of the ball→pin line it was when it reached the pin's distance.
function roll(g, ball, axis, dist, angle, speed, decel, path) {
  const ca = Math.cos(angle), sa = Math.sin(angle);
  // Rotate the aim clockwise (to the right) by `angle`.
  let vx = (axis.e * ca + axis.n * sa) * speed;
  let vy = (axis.n * ca - axis.e * sa) * speed;
  let x = ball.e, y = ball.n;
  const right = { e: axis.n, n: -axis.e };
  let lateralAtPin = null;
  const dt = 0.01;
  for (let t = 0; t < 25; t += dt) {
    const sl = slopeAt(g, { e: x, n: y }) || { de: 0, dn: 0 };
    const v = Math.hypot(vx, vy);
    if (v < 0.02) {
      // Stopped, unless the slope is steep enough to start it rolling again.
      if (Math.hypot(sl.de, sl.dn) * G * ROLL < decel) break;
    }
    const fx = v > 1e-6 ? (-decel * vx) / v : 0;
    const fy = v > 1e-6 ? (-decel * vy) / v : 0;
    vx += (-G * ROLL * sl.de + fx) * dt;
    vy += (-G * ROLL * sl.dn + fy) * dt;
    x += vx * dt;
    y += vy * dt;
    if (path && Math.round(t / dt) % 5 === 0) path.push({ e: x, n: y });
    const along = (x - ball.e) * axis.e + (y - ball.n) * axis.n;
    if (lateralAtPin === null && along >= dist) lateralAtPin = (x - ball.e) * right.e + (y - ball.n) * right.n;
  }
  const along = (x - ball.e) * axis.e + (y - ball.n) * axis.n;
  const lateral = (x - ball.e) * right.e + (y - ball.n) * right.n;
  return { along, lateral: lateralAtPin ?? lateral };
}

// Reads a putt from ball to pin (lat/lng). Speed is set so the ball would
// finish about 18 inches past the hole. Returns null off the surveyed green.
export function puttRead(hole, ballPt, pinPt, stimpFt = 10) {
  return puttReadUtm(hole?.elev?.g, toUtm(ballPt), toUtm(pinPt), stimpFt);
}

// Same, with the ball and pin already in UTM metres.
export function puttReadUtm(g, ball, pin, stimpFt = 10) {
  if (!g) return null;
  const zb = heightAt(g, ball);
  const zp = heightAt(g, pin);
  if (zb === null || zp === null) return null;
  const dist = Math.hypot(pin.e - ball.e, pin.n - ball.n);
  if (dist < 0.3) return null;
  const axis = { e: (pin.e - ball.e) / dist, n: (pin.n - ball.n) / dist };
  const decel = STIMP_SPEED ** 2 / (2 * stimpFt * 0.3048);
  const target = dist + 0.45;

  const speedFor = (angle) => {
    let lo = 0.05, hi = 12;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if (roll(g, ball, axis, dist, angle, mid, decel).along < target) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const miss = (angle) => roll(g, ball, axis, dist, angle, speedFor(angle), decel).lateral;

  let lo = -0.6, hi = 0.6;
  const mLo = miss(lo), mHi = miss(hi);
  let angle;
  if (mLo > 0) angle = lo;
  else if (mHi < 0) angle = hi;
  else {
    for (let k = 0; k < 18; k++) {
      const mid = (lo + hi) / 2;
      if (miss(mid) < 0) lo = mid; else hi = mid;
    }
    angle = (lo + hi) / 2;
  }

  const speed = speedFor(angle);
  const path = [{ e: ball.e, n: ball.n }];
  roll(g, ball, axis, dist, angle, speed, decel, path);
  // The flat putt that needs the same pace: "hit it like a 25 footer".
  const likeFt = Math.max(1, Math.round(((speed * speed) / (2 * decel) - 0.45) * M_TO_FT));
  const aimIn = Math.tan(angle) * dist * 39.37; // + right of the hole
  const riseIn = (zp - zb) * 39.37;
  const cups = Math.abs(aimIn) / CUP_IN;
  return {
    feet: Math.round(dist * M_TO_FT),
    riseIn: Math.round(riseIn),
    aimIn: Math.round(aimIn),
    cups: Math.round(cups * 2) / 2,
    breaks: Math.abs(aimIn) < 1.5 ? 'straight' : aimIn < 0 ? 'right' : 'left',
    aimPt: fromUtm({ e: pin.e + axis.n * Math.tan(angle) * dist, n: pin.n - axis.e * Math.tan(angle) * dist }),
    aimUtm: { e: pin.e + axis.n * Math.tan(angle) * dist, n: pin.n - axis.e * Math.tan(angle) * dist },
    likeFt,
    path,
  };
}

export function describePutt(r) {
  const len = `${r.feet} ft`;
  const slope = Math.abs(r.riseIn) < 1 ? 'flat' : r.riseIn > 0 ? `${r.riseIn} in uphill` : `${Math.abs(r.riseIn)} in downhill`;
  const brk = r.breaks === 'straight' ? 'Pretty straight' : r.breaks === 'right' ? 'Breaks left to right' : 'Breaks right to left';
  const side = r.aimIn < 0 ? 'left' : 'right';
  const aim = r.breaks === 'straight'
    ? 'Aim at the hole'
    : r.cups < 1
      ? `Aim inside the ${side} edge`
      : r.cups <= 4
        ? `Aim ${r.cups} cup${r.cups === 1 ? '' : 's'} ${side}`
        : `Aim ${Math.round(Math.abs(r.aimIn) / 6) / 2} ft ${side}`;
  return { len, slope, brk, aim };
}

export const metresToYards = (m) => m * M_TO_YD;
