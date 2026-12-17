// Talks to GolfKit (golf course data by Grassy) through the app's own server
// piece at /api/golfkit, which holds the key.
//
// GolfKit's rules: its answers may only be kept for up to 24 hours on the
// same phone, and never saved to our database. Course ids and hole numbers
// are the exception, so those are what a round stores (holes[i].gk).

const DAY = 24 * 60 * 60 * 1000;
const CACHEABLE = new Set(['search_courses', 'list_holes', 'get_hole', 'get_green_shape']);
const mem = new Map();

export const ATTRIBUTION = 'Data by Grassy · © OpenStreetMap contributors';

export class GolfkitError extends Error {
  constructor(code, message, status) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

// One lookup. Answers for course info (not your position) are reused for a day.
export async function gk(tool, args) {
  const cacheKey = `gk:${tool}:${JSON.stringify(args)}`;
  if (CACHEABLE.has(tool)) {
    const hit = mem.get(cacheKey) || readSession(cacheKey);
    if (hit && Date.now() - hit.at < DAY) return hit.data;
  }
  let res;
  try {
    res = await fetch('/api/golfkit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, args, test: testCode() || undefined }),
    });
  } catch {
    throw new GolfkitError('offline', 'No signal');
  }
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.error) {
    const code = json?.error?.code || (res.status === 404 ? 'not_deployed' : 'failed');
    throw new GolfkitError(code, json?.error?.message, res.status);
  }
  const data = json.data ?? json;
  if (CACHEABLE.has(tool)) {
    const entry = { at: Date.now(), data };
    mem.set(cacheKey, entry);
    try { sessionStorage.setItem(cacheKey, JSON.stringify(entry)); } catch { /* full or blocked */ }
  }
  return data;
}

// The secret test switch: opening the site once with ?gktest=CODE remembers
// the code on this phone, so GolfKit works here before the trip.
const TEST_KEY = 'gk-test-code';
function testCode() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('gktest');
    if (fromUrl !== null) {
      if (fromUrl) localStorage.setItem(TEST_KEY, fromUrl);
      else localStorage.removeItem(TEST_KEY);
    }
    return localStorage.getItem(TEST_KEY);
  } catch {
    return null;
  }
}

function readSession(key) {
  try {
    const v = JSON.parse(sessionStorage.getItem(key));
    if (v && Date.now() - v.at >= DAY) sessionStorage.removeItem(key);
    return v;
  } catch {
    return null;
  }
}

// Clears GolfKit answers older than a day, so nothing outlives the rules.
export function sweepOld() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k?.startsWith('gk:')) readSession(k);
    }
  } catch { /* ignore */ }
}

// No key yet, or the prepaid credit ran out: use the free maps instead.
// Also covers the trip-days lock and the credit saver.
export const notSetUp = (e) => ['not_configured', 'not_deployed', 'locked', 'saving_credit'].includes(e?.code) || e?.status === 402;

// ---- Reading GolfKit's answers ------------------------------------------
// The answers are read loosely (any of the usual names for a point or a
// number), so small changes on GolfKit's side don't break the app.

const inRange = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export function toPoint(v) {
  if (!v || typeof v !== 'object') return null;
  if (Array.isArray(v)) {
    if (v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number' && inRange(v[1], v[0])) return { lat: v[1], lng: v[0] };
    return null;
  }
  const lat = v.lat ?? v.latitude;
  const lng = v.lng ?? v.lon ?? v.longitude;
  if (inRange(lat, lng)) return { lat, lng };
  if (v.type === 'Point') return toPoint(v.coordinates);
  if (v.geometry) return toPoint(v.geometry);
  if (v.location) return toPoint(v.location);
  if (v.point) return toPoint(v.point);
  if (v.center && !Array.isArray(v.center)) return toPoint(v.center);
  return null;
}

// Depth-first: the first key matching `re` whose value is a point.
export function findPoint(obj, re, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 5) return null;
  for (const [k, v] of Object.entries(obj)) {
    if (re.test(k)) {
      const p = toPoint(v);
      if (p) return p;
    }
  }
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object') {
      const p = findPoint(v, re, depth + 1);
      if (p) return p;
    }
  }
  return null;
}

// Depth-first: the first key matching `re` holding a number.
export function findNumber(obj, re, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 4) return null;
  for (const [k, v] of Object.entries(obj)) if (re.test(k) && typeof v === 'number') return v;
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const n = findNumber(v, re, depth + 1);
      if (n !== null) return n;
    }
  }
  return null;
}

function findString(obj, re) {
  if (!obj || typeof obj !== 'object') return null;
  for (const [k, v] of Object.entries(obj)) if (re.test(k) && typeof v === 'string') return v;
  return null;
}

// get_hole → { tee, green, front, back }
export function parseHole(data) {
  const greenPart = data?.green && typeof data.green === 'object' ? data.green : data;
  const front = findPoint(greenPart, /front/i);
  const back = findPoint(greenPart, /back/i);
  const green = findPoint(greenPart, /cent(er|re)|middle|mid$/i) || toPoint(data?.green) || findPoint(data, /green|pin|flag/i);
  const tee = findPoint(data, /^tee|teeBox|tee_box|teeLocation|start/i);
  return { tee, green, front, back };
}

// get_green_shape → [{lat,lng}, ...] (outer ring of the biggest polygon)
export function parseShape(data) {
  const rings = [];
  const walk = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 8) return;
    if (Array.isArray(v)) {
      // A ring: an array of [lng, lat] pairs.
      if (v.length >= 3 && v.every((p) => Array.isArray(p) && typeof p[0] === 'number')) {
        rings.push(v.map((p) => toPoint(p)).filter(Boolean));
        return;
      }
      if (v.length >= 3 && v.every((p) => toPoint(p) && !Array.isArray(p))) {
        rings.push(v.map(toPoint));
        return;
      }
      v.forEach((x) => walk(x, depth + 1));
      return;
    }
    Object.values(v).forEach((x) => walk(x, depth + 1));
  };
  walk(data, 0);
  const best = rings.filter((r) => r.length >= 3).sort((a, b) => b.length - a.length)[0];
  return best || null;
}

const firstArray = (data, test) => {
  if (Array.isArray(data)) return data.filter((x) => x && typeof x === 'object').some(test) ? data : null;
  if (!data || typeof data !== 'object') return null;
  for (const v of Object.values(data)) {
    const a = firstArray(v, test);
    if (a) return a;
  }
  return null;
};

// search_courses → [{ id, name, where }]
export function parseCourses(data) {
  const list = firstArray(data, (x) => 'courseId' in x || 'id' in x) || [];
  return list.map((c) => ({
    id: c.courseId ?? c.id,
    name: c.name || c.courseName || c.clubName || `Course ${c.courseId ?? c.id}`,
    where: [c.city, c.state || c.region].filter(Boolean).join(', ') || c.clubName || '',
  })).filter((c) => c.id !== undefined && c.id !== null);
}

// list_holes → [{ hole, par }]
export function parseHoleList(data) {
  const list = firstArray(data, (x) => typeof (x.hole ?? x.number ?? x.holeNumber) === 'number') || [];
  return list
    .map((h) => ({ hole: h.hole ?? h.number ?? h.holeNumber, par: h.par ?? null }))
    .filter((h) => Number.isInteger(h.hole))
    .sort((a, b) => a.hole - b.hole);
}

// get_hazard_distances → [{ kind, side, reach, carry }] ahead of you, nearest first.
export function parseHazards(data) {
  const list = firstArray(data, (x) => Object.keys(x).some((k) => /carry|reach/i.test(k))) || [];
  return list
    .map((h) => {
      const kind = String(h.kind || h.type || h.hazard || h.feature || '').toLowerCase();
      return {
        kind: /water|lake|pond|creek|penalty/.test(kind) ? 'water' : /bunker|sand/.test(kind) ? 'bunker' : kind || 'hazard',
        side: String(h.side || h.position || '').toLowerCase(),
        reach: numIn(h, /reach|front|start/i),
        carry: numIn(h, /carry|clear|end/i),
      };
    })
    .filter((h) => h.carry !== null && h.carry > 0)
    .sort((a, b) => (a.reach ?? a.carry) - (b.reach ?? b.carry));
}

function numIn(obj, re) {
  for (const [k, v] of Object.entries(obj)) if (re.test(k) && typeof v === 'number') return Math.round(v);
  for (const v of Object.values(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      for (const [k, w] of Object.entries(v)) if (re.test(k) && typeof w === 'number') return Math.round(w);
    }
  }
  return null;
}

// get_plays_like → { yards, playsLike, feet }
export function parsePlaysLike(data) {
  const playsLike = findNumber(data, /plays.?like/i);
  const yards = findNumber(data, /^(straight|distance|yards|actual)/i);
  const feet = findNumber(data, /elev|rise|feet|ft|height|drop/i);
  return playsLike === null ? null : { playsLike: Math.round(playsLike), yards: yards === null ? null : Math.round(yards), feet: feet === null ? null : Math.round(feet) };
}

// get_putt_read → the bits a golfer wants, plus everything else in plain words.
export function parsePuttRead(data) {
  const d = data || {};
  const feet = findNumber(d, /^(distance|length).*(f(ee)?t)?$|distanceFeet|lengthFeet/i);
  const slopeFt = findNumber(d, /uphill|downhill|elevation|rise|drop|height/i);
  const breakDir = findString(d, /break.*(dir|side)|^break$|direction/i);
  const aim = findString(d, /aim/i);
  const aimNum = findNumber(d, /aim/i);
  const breakNum = findNumber(d, /break/i);
  const putts = findNumber(d, /putts|expected/i);
  return {
    feet: feet === null ? null : Math.round(feet),
    slopeFt: slopeFt === null ? null : Math.round(slopeFt * 10) / 10,
    breakDir,
    aim,
    aimNum,
    breakNum,
    putts: putts === null ? null : Math.round(putts * 10) / 10,
    extra: plainFacts(d),
  };
}

// Every simple value in an answer, with its name turned into words.
export function plainFacts(obj, prefix = '', out = [], depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 2) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (/^(terms|usage|courseId|hole|id|attribution|license)$/i.test(k) || /latitude|longitude|^lat$|^lng$|^lon$/i.test(k)) continue;
    const name = (prefix ? `${prefix} ` : '') + words(k);
    if (typeof v === 'number') out.push([name, Math.round(v * 10) / 10]);
    else if (typeof v === 'string' && v.length < 80) out.push([name, v]);
    else if (typeof v === 'boolean') out.push([name, v ? 'yes' : 'no']);
    else if (v && typeof v === 'object' && !Array.isArray(v)) plainFacts(v, name, out, depth + 1);
  }
  return out;
}

const words = (k) => k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();

// Picks the search result that best matches the round's course name.
export function bestMatch(courses, roundName) {
  const want = tokens(roundName);
  let best = null;
  let bestScore = 0;
  for (const c of courses) {
    const have = tokens(c.name);
    const score = want.filter((w) => have.includes(w)).length / Math.max(want.length, 1);
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return bestScore >= 0.6 ? best : null;
}

const STOP = new Set(['golf', 'club', 'links', 'course', 'the', 'cc', 'country', 'at', 'of', 'and', 'mb']);
function tokens(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !STOP.has(w));
}
