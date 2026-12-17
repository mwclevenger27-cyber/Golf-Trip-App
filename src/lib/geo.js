// GPS math and course map data. Points are { lat, lng }.

const EARTH_M = 6371000;
const M_TO_YD = 1.09361;
const rad = (d) => (d * Math.PI) / 180;

export function distanceYards(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h)) * M_TO_YD;
}

// A typical green is about 30 yards deep, so without its outline we call the
// front and back 12 yards either side of the middle.
const HALF_GREEN_YD = 12;

// Front / middle / back yardages from where you're standing to a hole's green.
// With the green's outline (from public map data) front and back are the
// nearest and farthest edge; otherwise they're estimated.
export function greenYardages(from, hole) {
  if (!from || !hole?.green) return null;
  const middle = distanceYards(from, hole.green);
  const shape = hole.green_shape;
  if (shape?.length >= 3) {
    const pts = densify(shape);
    const ds = pts.map((p) => distanceYards(from, p));
    return { front: Math.round(Math.min(...ds)), middle: Math.round(middle), back: Math.round(Math.max(...ds)), estimated: false };
  }
  return { front: Math.round(Math.max(0, middle - HALF_GREEN_YD)), middle: Math.round(middle), back: Math.round(middle + HALF_GREEN_YD), estimated: true };
}

// Add points along each edge so the nearest edge isn't missed between corners.
function densify(shape, steps = 4) {
  const out = [];
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i];
    const b = shape[(i + 1) % shape.length];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push({ lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
    }
  }
  return out;
}

export function centroid(points) {
  const n = points.length;
  return { lat: points.reduce((s, p) => s + p.lat, 0) / n, lng: points.reduce((s, p) => s + p.lng, 0) / n };
}

function insidePolygon(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.lat > p.lat) !== (b.lat > p.lat) && p.lng < ((b.lng - a.lng) * (p.lat - a.lat)) / (b.lat - a.lat) + a.lng) inside = !inside;
  }
  return inside;
}

// Box around Myrtle Beach that the course lookup searches in.
const AREA = '33.45,-79.35,34.05,-78.55';

// OpenStreetMap query for a course by name: the course outline, each hole's
// line of play (tee to green, tagged with its number) and every green outline.
export function overpassQuery(nameRegex) {
  return `[out:json][timeout:25];
(way["leisure"="golf_course"]["name"~"${nameRegex}",i](${AREA});relation["leisure"="golf_course"]["name"~"${nameRegex}",i](${AREA});)->.c;
.c out center tags;
.c map_to_area->.a;
(way["golf"="hole"](area.a);way["golf"="green"](area.a);way["golf"="fairway"](area.a);way["golf"="bunker"](area.a);way["natural"="water"](area.a);way["golf"~"water_hazard"](area.a););
out geom tags;`;
}

// Turns an Overpass answer into { center, holes: { 1: { tee, green, green_shape }, ... }, duplicates }.
// A hole number that shows up more than once (27-hole clubs, or several
// courses sharing one outline) is listed in duplicates and left out.
export function parseOverpass(json) {
  const els = json?.elements || [];
  const course = els.find((e) => e.tags?.leisure === 'golf_course');
  const center = course?.center ? { lat: course.center.lat, lng: course.center.lon } : null;
  const toPts = (geom) => (geom || []).map((g) => ({ lat: g.lat, lng: g.lon }));
  const greens = els.filter((e) => e.tags?.golf === 'green' && e.geometry).map((e) => toPts(e.geometry));
  const byRef = {};
  for (const e of els) {
    if (e.tags?.golf !== 'hole' || !e.geometry?.length) continue;
    const ref = parseInt(e.tags.ref, 10);
    if (!(ref >= 1 && ref <= 18)) continue;
    (byRef[ref] ??= []).push(toPts(e.geometry));
  }
  const holes = {};
  const duplicates = [];
  for (const [ref, lines] of Object.entries(byRef)) {
    if (lines.length > 1) { duplicates.push(Number(ref)); continue; }
    const line = lines[0];
    const end = line[line.length - 1];
    const shape = greens.find((g) => insidePolygon(end, g))
      || greens.map((g) => ({ g, d: distanceYards(end, centroid(g)) })).filter((x) => x.d < 45).sort((a, b) => a.d - b.d)[0]?.g;
    holes[ref] = {
      tee: line[0],
      green: shape ? centroid(shape) : end,
      ...(shape ? { green_shape: shape.map((p) => ({ lat: round6(p.lat), lng: round6(p.lng) })) } : {}),
    };
  }
  const hazards = els
    .filter((e) => e.geometry?.length >= 3 && (e.tags?.golf === 'bunker' || e.tags?.natural === 'water' || /water_hazard/.test(e.tags?.golf || '')))
    .map((e) => ({ kind: e.tags.golf === 'bunker' ? 'bunker' : 'water', pts: toPts(e.geometry) }));
  const fairways = els.filter((e) => e.tags?.golf === 'fairway' && e.geometry?.length >= 3).map((e) => toPts(e.geometry));
  return { center, holes, hazards, fairways, duplicates: duplicates.sort((a, b) => a - b) };
}

// ---- Water and bunker carries --------------------------------------------

// Flat-earth yards around a reference point; plenty accurate across a hole.
function localYards(ref) {
  const kx = Math.cos(rad(ref.lat)) * 111320 * M_TO_YD;
  const ky = 110574 * M_TO_YD;
  return (p) => ({ x: (p.lng - ref.lng) * kx, y: (p.lat - ref.lat) * ky });
}

// Keeps the hazards that sit along each hole (within 40 yards of the line
// from tee to green), trimmed to at most 24 corners, as hz: [{ k, p }].
export function assignHazards(holes, hazards) {
  return holes.map((h) => {
    if (!h.tee || !h.green || !hazards?.length) return h;
    const toXY = localYards(h.tee);
    const g = toXY(h.green);
    const len = Math.hypot(g.x, g.y) || 1;
    const ux = g.x / len, uy = g.y / len;
    const near = hazards.filter((hz) => hz.pts.some((p) => {
      const q = toXY(p);
      const along = q.x * ux + q.y * uy;
      const side = Math.abs(q.x * uy - q.y * ux);
      return along > -10 && along < len + 25 && side < 40;
    }));
    const hz = near.map((x) => {
      const step = Math.ceil(x.pts.length / 24);
      return { k: x.kind === 'bunker' ? 'b' : 'w', p: x.pts.filter((_, i) => i % step === 0).map((p) => [round5(p.lat), round5(p.lng)]) };
    });
    return { ...h, hz };
  });
}

// Each fairway outline goes to the hole whose tee-to-green line runs
// through it, trimmed to at most 24 corners, as fw: [[[lat, lng], ...], ...].
// Used to draw the course maps.
export function assignFairways(holes, fairways = []) {
  if (!fairways.length) return holes;
  const out = holes.map((h) => ({ ...h, fw: [] }));
  for (const f of fairways) {
    const c = centroid(f);
    let best = null;
    out.forEach((h, i) => {
      if (!h.tee || !h.green) return;
      const toXY = localYards(h.tee);
      const g = toXY(h.green), p = toXY(c);
      const len = Math.hypot(g.x, g.y) || 1;
      const t = Math.max(0, Math.min(1, (p.x * g.x + p.y * g.y) / (len * len)));
      const d = Math.hypot(p.x - g.x * t, p.y - g.y * t);
      if (d < 45 && (!best || d < best.d)) best = { i, d };
    });
    if (!best) continue;
    const step = Math.ceil(f.length / 24);
    out[best.i].fw.push(f.filter((_, k) => k % step === 0).map((p) => [round5(p.lat), round5(p.lng)]));
  }
  return out.map((h) => (h.fw.length ? h : (({ fw, ...rest }) => rest)(h))); // eslint-disable-line no-unused-vars
}

// From where you stand: for each water or bunker in front of you near your
// line to the green, how far to reach it and to carry it, and which side.
export function carries(from, hole) {
  if (!from || !hole?.green || !hole.hz?.length) return [];
  const toXY = localYards(from);
  const g = toXY(hole.green);
  const dist = Math.hypot(g.x, g.y);
  if (dist < 30) return [];
  const ux = g.x / dist, uy = g.y / dist;
  const out = [];
  for (const hz of hole.hz) {
    const pts = densify(hz.p.map(([lat, lng]) => ({ lat, lng })), 3).map(toXY);
    let reach = Infinity, carry = -Infinity, sideSum = 0, n = 0;
    for (const q of pts) {
      const along = q.x * ux + q.y * uy;
      const side = q.x * uy - q.y * ux; // + is right of your line
      if (along < 5 || along > dist + 15 || Math.abs(side) > 30) continue;
      reach = Math.min(reach, along);
      carry = Math.max(carry, along);
      sideSum += side;
      n++;
    }
    if (!n) continue;
    const avg = sideSum / n;
    out.push({ kind: hz.k === 'b' ? 'bunker' : 'water', reach: Math.round(reach), carry: Math.round(carry), side: avg > 8 ? 'R' : avg < -8 ? 'L' : '' });
  }
  return out.sort((a, b) => a.reach - b.reach);
}

const round5 = (n) => Math.round(n * 1e5) / 1e5;

const round6 = (n) => Math.round(n * 1e6) / 1e6;
