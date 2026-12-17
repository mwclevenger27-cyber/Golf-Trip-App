// Course and hole drawings, all in one style, drawn from the real map data
// the app saves for each round (tees, greens, fairways, water, bunkers).
// Accurate to the course because they are the course's own outlines.

const C = {
  paper: '#f6f1e3',
  rough: '#d7e3c6',
  fairway: '#a9cc8e',
  fairwayEdge: '#8fb873',
  green: '#5e9f55',
  greenEdge: '#457f3e',
  sand: '#f0e3bd',
  sandEdge: '#d6bf86',
  water: '#9cc9df',
  waterEdge: '#6fa7c4',
  gold: '#b8912f',
  ink: '#1b211d',
};

const YD = 1.09361;
function projector(ref, angle = 0) {
  const kx = Math.cos((ref.lat * Math.PI) / 180) * 111320 * YD;
  const ky = 110574 * YD;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return (p) => {
    const x = (p.lng - ref.lng) * kx;
    const y = -(p.lat - ref.lat) * ky; // SVG y grows downward
    return [x * cos - y * sin, x * sin + y * cos];
  };
}
const pt = (a) => (Array.isArray(a) ? { lat: a[0], lng: a[1] } : a);
const path = (pts) => `M${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}Z`;

// Everything drawable for a hole, in lat/lng.
function holeShapes(h) {
  return {
    tee: h.tee,
    green: h.green,
    greenShape: h.green_shape,
    fairways: (h.fw || []).map((f) => f.map(pt)),
    water: (h.hz || []).filter((z) => z.k === 'w').map((z) => z.p.map(pt)),
    sand: (h.hz || []).filter((z) => z.k === 'b').map((z) => z.p.map(pt)),
  };
}

function Hole({ h, n, P, showNo = true, scale = 1 }) {
  const s = holeShapes(h);
  if (!s.green) return null;
  const g = P(s.green);
  const t = s.tee ? P(s.tee) : null;
  const hasFw = s.fairways.length > 0;
  const par3 = h.par === 3;
  // Without a surveyed fairway, sketch one along the line of play.
  const fwFrom = t && (par3 ? null : [t[0] + (g[0] - t[0]) * 0.28, t[1] + (g[1] - t[1]) * 0.28]);
  const fwTo = t && [t[0] + (g[0] - t[0]) * 0.9, t[1] + (g[1] - t[1]) * 0.9];
  return (
    <g>
      {t && <line x1={t[0]} y1={t[1]} x2={g[0]} y2={g[1]} stroke={C.rough} strokeWidth={62} strokeLinecap="round" />}
      {hasFw
        ? s.fairways.map((f, i) => <path key={i} d={path(f.map(P))} fill={C.fairway} stroke={C.fairwayEdge} strokeWidth={1.2 * scale} />)
        : fwFrom && <line x1={fwFrom[0]} y1={fwFrom[1]} x2={fwTo[0]} y2={fwTo[1]} stroke={C.fairway} strokeWidth={30} strokeLinecap="round" />}
      {s.water.map((w, i) => <path key={`w${i}`} d={path(w.map(P))} fill={C.water} stroke={C.waterEdge} strokeWidth={1.2 * scale} />)}
      {s.sand.map((b, i) => <path key={`b${i}`} d={path(b.map(P))} fill={C.sand} stroke={C.sandEdge} strokeWidth={1 * scale} />)}
      {s.greenShape?.length > 2
        ? <path d={path(s.greenShape.map(P))} fill={C.green} stroke={C.greenEdge} strokeWidth={1.2 * scale} />
        : <circle cx={g[0]} cy={g[1]} r={13} fill={C.green} stroke={C.greenEdge} strokeWidth={1.2 * scale} />}
      <line x1={g[0]} y1={g[1]} x2={g[0]} y2={g[1] - 16 * scale} stroke={C.ink} strokeWidth={1.2 * scale} />
      <path d={`M${g[0]},${g[1] - 16 * scale}l${9 * scale},${3 * scale}l${-9 * scale},${3 * scale}Z`} fill={C.gold} />
      {t && <rect x={t[0] - 5} y={t[1] - 4} width={10} height={8} rx={2} fill={C.green} stroke={C.greenEdge} strokeWidth={scale} />}
      {t && showNo && (
        <g>
          <circle cx={t[0]} cy={t[1]} r={13 * scale} fill={C.gold} stroke="#fff" strokeWidth={1.5 * scale} />
          <text x={t[0]} y={t[1] + 4.6 * scale} textAnchor="middle" fontSize={13 * scale} fontWeight="700" fill="#fff" fontFamily="Inter, sans-serif">{n}</text>
        </g>
      )}
    </g>
  );
}

function bounds(points, pad) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x0 = Math.min(...xs) - pad, y0 = Math.min(...ys) - pad;
  return { x0, y0, w: Math.max(...xs) + pad - x0, h: Math.max(...ys) + pad - y0 };
}

function allPoints(h) {
  const s = holeShapes(h);
  return [s.tee, s.green, ...(s.greenShape || []), ...s.fairways.flat(), ...s.water.flat(), ...s.sand.flat()].filter(Boolean);
}

export const mappedHoles = (round) => round.holes.filter((h) => h.green).length;

// The whole course, north up.
export function CourseMap({ round }) {
  const holes = round.holes.map((h, i) => ({ h, n: i + 1 })).filter((x) => x.h.green);
  if (!holes.length) return null;
  const all = holes.flatMap((x) => allPoints(x.h));
  const ref = all[0];
  const P = projector(ref);
  const b = bounds(all.map(P), 50);
  const scale = Math.max(1, Math.max(b.w, b.h) / 550);
  return (
    <svg className="course-map" viewBox={`${b.x0} ${b.y0} ${b.w} ${b.h}`} role="img" aria-label={`${round.name} course map`}>
      <rect x={b.x0} y={b.y0} width={b.w} height={b.h} fill={C.paper} />
      {holes.map(({ h, n }) => <Hole key={n} h={h} n={n} P={P} scale={scale} />)}
    </svg>
  );
}

// One hole, turned so you look from the tee up toward the green.
export function HoleSketch({ hole }) {
  if (!hole?.green || !hole.tee) return null;
  const ref = hole.tee;
  const flat = projector(ref);
  const g = flat(hole.green);
  const angle = -Math.atan2(g[0], -g[1]); // point the green straight up
  const P = projector(ref, angle);
  const b = bounds(allPoints(hole).map(P), 40);
  // Keep it a tall, narrow card even on short holes.
  const w = Math.max(b.w, b.h * 0.45);
  const x0 = b.x0 - (w - b.w) / 2;
  return (
    <svg className="hole-sketch" viewBox={`${x0} ${b.y0} ${w} ${b.h}`} role="img" aria-label="Hole layout">
      <rect x={x0} y={b.y0} width={w} height={b.h} fill={C.paper} rx={8} />
      <Hole h={hole} n="" P={P} showNo={false} />
    </svg>
  );
}
