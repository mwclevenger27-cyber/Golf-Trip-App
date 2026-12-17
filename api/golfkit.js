// Server piece (runs on Vercel, never in the phone's browser) that talks to
// GolfKit for the app. GolfKit's rules say the API key must stay hidden on a
// server, so the phones ask this function and it adds the key.
//
// The key lives in Vercel > Project > Settings > Environment Variables as
// GOLFKIT_API_KEY. Without it the app just keeps using its own hole pins.
//
// Only the handful of tools the app uses are allowed, only from the app's own
// pages, so this can't be used as a free GolfKit for anyone else.
//
// Protecting the credit:
// - On-course lookups only work on trip days (GOLFKIT_DAYS, Eastern time).
//   Linking a course works any day. Anyone whose phone has the test code
//   (GOLFKIT_TEST_CODE, opened once as ?gktest=CODE) can use it any day.
// - When the balance gets low, putt reads stop first, then carries and
//   plays-like, so plain hole maps and yardages last the whole trip.

const NUM = 'number';
const ID = 'id';
const STR = 'string';
const INT = 'int';

// Each tool and the fields the app is allowed to send it.
const TOOLS = {
  search_courses: { query: STR, latitude: NUM, longitude: NUM, radiusKm: NUM, limit: INT },
  list_holes: { courseId: ID, tee: STR, gender: STR },
  get_hole: { courseId: ID, hole: INT, tee: STR, gender: STR },
  get_green_shape: { courseId: ID, hole: INT },
  get_hazard_distances: { courseId: ID, hole: INT, latitude: NUM, longitude: NUM },
  get_plays_like: { courseId: ID, hole: INT, latitude: NUM, longitude: NUM, targetLatitude: NUM, targetLongitude: NUM },
  get_putt_read: { courseId: ID, hole: INT, ballLatitude: NUM, ballLongitude: NUM, pinLatitude: NUM, pinLongitude: NUM, stimp: NUM },
};

function clean(tool, args) {
  const spec = TOOLS[tool];
  const out = {};
  for (const [k, type] of Object.entries(spec)) {
    const v = args?.[k];
    if (v === undefined || v === null || v === '') continue;
    if (type === NUM && Number.isFinite(v)) out[k] = v;
    else if (type === INT && Number.isInteger(v)) out[k] = v;
    else if (type === STR && typeof v === 'string' && v.length <= 120) out[k] = v;
    else if (type === ID && (Number.isInteger(v) || (typeof v === 'string' && v.length <= 64))) out[k] = v;
    else return null;
  }
  return out;
}

const TRIP_DAYS = (process.env.GOLFKIT_DAYS || '2027-04-01,2027-04-02,2027-04-03').split(',').map((d) => d.trim());
const SETUP_TOOLS = new Set(['search_courses', 'list_holes']);
const DOLLAR = 1_000_000; // GolfKit counts money in millionths of a dollar
const PUTT_RESERVE = Number(process.env.GOLFKIT_PUTT_RESERVE || 4) * DOLLAR;
const EXTRAS_RESERVE = Number(process.env.GOLFKIT_EXTRAS_RESERVE || 1.5) * DOLLAR;
const EXTRAS = new Set(['get_hazard_distances', 'get_plays_like']);
let lastBalance = null; // from GolfKit's last answer on this server

export function easternDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function allowed(tool, { testOk, today, balance }) {
  if (!SETUP_TOOLS.has(tool) && !testOk && !TRIP_DAYS.includes(today)) return 'locked';
  if (balance !== null) {
    if (tool === 'get_putt_read' && balance < PUTT_RESERVE) return 'saving_credit';
    if (EXTRAS.has(tool) && balance < EXTRAS_RESERVE) return 'saving_credit';
  }
  return null;
}

// A light brake so a stuck phone can't run up the bill.
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > 90;
}

function sameSite(req) {
  const origin = req.headers.origin || req.headers.referer || '';
  try {
    const host = new URL(origin).host;
    return host === req.headers.host || /^localhost(:\d+)?$/.test(host) || /^127\.0\.0\.1(:\d+)?$/.test(host);
  } catch {
    return false;
  }
}

const fail = (res, status, code, message) => res.status(status).json({ error: { code, message } });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return fail(res, 405, 'method', 'POST only');
  const key = process.env.GOLFKIT_API_KEY;
  if (!key) return fail(res, 503, 'not_configured', 'GolfKit key not set up yet');
  if (!sameSite(req)) return fail(res, 403, 'forbidden', 'Only the trip app can use this');

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const tool = body?.tool;
  if (!TOOLS[tool]) return fail(res, 400, 'tool', 'Tool not allowed');
  const args = clean(tool, body.args || {});
  if (!args) return fail(res, 400, 'args', 'Bad arguments');

  const testCode = process.env.GOLFKIT_TEST_CODE;
  const testOk = Boolean(testCode) && body.test === testCode;
  const blocked = allowed(tool, { testOk, today: easternDate(), balance: lastBalance });
  if (blocked === 'locked') return fail(res, 423, 'locked', 'GolfKit features switch on during the trip');
  if (blocked) return fail(res, 402, 'saving_credit', 'Paused to save credit for yardages');

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return fail(res, 429, 'slow_down', 'Too many lookups, try again in a minute');

  try {
    const r = await fetch(`https://api.golfkit.dev/v1/tools/${tool}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const json = await r.json().catch(() => ({ error: { code: 'bad_reply', message: 'GolfKit sent something unexpected' } }));
    const bal = json?.usage?.balanceMicros;
    if (typeof bal === 'number') lastBalance = bal;
    if (r.status === 402) lastBalance = 0;
    return res.status(r.status).json(json);
  } catch {
    return fail(res, 502, 'unreachable', "Couldn't reach GolfKit");
  }
}
