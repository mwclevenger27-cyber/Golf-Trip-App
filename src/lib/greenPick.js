// Real greens for each course (public/greens/r{round}.json, built from
// OpenStreetMap) and the logic that works out which one you're playing.
//
// Most holes on these courses have never had their hole number mapped, so the
// app finds the green from where you stand: on the tee it picks the unclaimed
// green that fits the hole's par, and once anyone stands on a green while on
// that hole, the green is saved to the hole for everyone.

import { distanceYards } from './geo.js';

const pt = ([lat, lng]) => ({ lat, lng });

export function greenHole(course, gi) {
  const g = course.greens[gi];
  return { green: pt(g.c), green_shape: g.s.map(pt) };
}

export function hazardsOf(course) {
  return (course?.hz || []).map((h) => ({ kind: h.k === 'b' ? 'bunker' : 'water', pts: h.p.map(pt) }));
}

function inside(p, poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) hit = !hit;
  }
  return hit;
}

// Which course green a hole's saved green is (or -1).
export function greenIndex(course, green) {
  if (!course || !green) return -1;
  let best = -1, bd = 25;
  course.greens.forEach((g, i) => {
    const d = distanceYards(green, pt(g.c));
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

// The green you're standing on (or within a few yards of), or -1.
export function greenUnder(course, pos) {
  if (!course || !pos) return -1;
  for (let i = 0; i < course.greens.length; i++) {
    const s = course.greens[i].s.map(pt);
    if (inside(pos, s)) return i;
  }
  for (let i = 0; i < course.greens.length; i++) {
    const s = course.greens[i].s.map(pt);
    if (Math.min(...s.map((p) => distanceYards(pos, p))) < 4) return i;
  }
  return -1;
}

const RANGE = { 3: [80, 250], 4: [230, 500], 5: [400, 650] };
const TYPICAL = { 3: 165, 4: 370, 5: 510 };

// Greens that could be this hole, best first. `from` is where you were when
// you got to the hole (your tee), `pos` is where you are now.
export function candidates(course, holes, holeIdx, from, pos) {
  if (!course || !(from || pos)) return [];
  // Only pick when you're actually at the course (not from home).
  const here = pos || from;
  if (course.bounds ? !inBounds(course, here) : !course.greens.some((g) => distanceYards(here, pt(g.c)) < 700)) return [];
  const taken = new Set(holes.map((h, i) => (i === holeIdx ? -1 : greenIndex(course, h.green))));
  const [lo, hi] = RANGE[holes[holeIdx].par] || RANGE[4];
  const prev = holes[holeIdx - 1]?.green;
  const start = from || pos;
  const moved = from && pos ? distanceYards(from, pos) : 0;
  const out = [];
  course.greens.forEach((g, i) => {
    if (taken.has(i)) return;
    const c = pt(g.c);
    const d = distanceYards(start, c);
    let cost = d < lo ? (lo - d) / 8 : d > hi ? (d - hi) / 8 : 0;
    cost += Math.abs(d - (TYPICAL[holes[holeIdx].par] || 370)) / 80;
    if (d < 60) cost += 20; // the green you just left, or a practice green
    if (prev && distanceYards(prev, c) < 60) cost += 15;
    if (moved > 40) {
      // You've walked toward your green: it should now be closer than from the tee.
      const now = distanceYards(pos, c);
      cost += Math.max(0, now - (d - moved * 0.6)) / 10;
    }
    out.push({ gi: i, cost, yards: Math.round(d) });
  });
  return out.sort((a, b) => a.cost - b.cost).slice(0, 4);
}

export function inBounds(course, p) {
  const b = course?.bounds;
  if (!b || !p) return false;
  return p.lat >= b[0][0] && p.lat <= b[1][0] && p.lng >= b[0][1] && p.lng <= b[1][1];
}

// A saved green that isn't on this course is ignored (and re-seeded) so the
// course's own greens take over. Another course's greens count as stray too:
// King's North's greens once got saved onto South Creek, which sits beside it,
// by a phone still running an older version of the app. A hand-saved green on
// this course is always inside its map area, so it is never touched.
const EDGE = 0.0004; // about 45 m of slack around the course's map area
export function strayGreen(course, green) {
  if (!course || !green) return false;
  if (course.bounds) {
    const b = course.bounds;
    return !(green.lat >= b[0][0] - EDGE && green.lat <= b[1][0] + EDGE && green.lng >= b[0][1] - EDGE && green.lng <= b[1][1] + EDGE);
  }
  return !course.greens.some((g) => distanceYards(green, pt(g.c)) < 400);
}
