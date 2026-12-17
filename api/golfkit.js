// Server piece (runs on Vercel, never in the phone's browser) that talks to
// GolfKit for the app. GolfKit's rules say the API key must stay hidden on a
// server, so the phones ask this function and it adds the key.
//
// The key lives in Vercel > Project > Settings > Environment Variables as
// GOLFKIT_API_KEY. Without it the app just keeps using its own hole pins.
//
// Only the handful of tools the app uses are allowed, only from the app's own
// pages, so this can't be used as a free GolfKit for anyone else.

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

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  if (tooMany(ip)) return fail(res, 429, 'slow_down', 'Too many lookups, try again in a minute');

  try {
    const r = await fetch(`https://api.golfkit.dev/v1/tools/${tool}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const json = await r.json().catch(() => ({ error: { code: 'bad_reply', message: 'GolfKit sent something unexpected' } }));
    return res.status(r.status).json(json);
  } catch {
    return fail(res, 502, 'unreachable', "Couldn't reach GolfKit");
  }
}
