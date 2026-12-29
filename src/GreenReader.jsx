import { useEffect, useMemo, useRef, useState } from 'react';
import { toUtm } from './lib/utm.js';
import { heightAt, slopeAt, puttReadUtm, describePutt } from './lib/terrain.js';

// Green reader: the green's real shape from the free lidar survey, drawn
// three ways. From above it's colored by how steep each spot is, with
// contour lines and lines that flow downhill the way a ball would. In 3D you
// can spin it and look from any side, with the slopes exaggerated so you
// can see them. Tap where your ball is and it shows the line and the pace.

const RES = 0.25; // metres per cell
const MIN_HALF = 20; // metres either side of the green centre (more for a very big green)
const M_TO_FT = 3.28084;

// ---------- The green, in "as you walk up from the fairway" coordinates ----------

function buildField(hole) {
  const g = hole.elev.g;
  const gc = toUtm(hole.green);
  // The window grows for a big green so its edges are never cut off. It must
  // never be wider than the lidar grid that was downloaded for it.
  const reach = hole.green_shape?.length > 2 ? Math.max(...hole.green_shape.map((p) => { const u = toUtm(p); return Math.hypot(u.e - gc.e, u.n - gc.n); })) : 0;
  const gridHalf = Math.floor((g.w * g.s) / 2);
  const HALF = Math.max(MIN_HALF, Math.min(gridHalf, Math.ceil(reach + 3)));
  const N = (HALF * 2) / RES;
  let dir = { e: 0, n: 1 };
  if (hole.tee) {
    const t = toUtm(hole.tee);
    const d = Math.hypot(gc.e - t.e, gc.n - t.n);
    if (d > 20) dir = { e: (gc.e - t.e) / d, n: (gc.n - t.n) / d };
  }
  const right = { e: dir.n, n: -dir.e };
  const toUtmLocal = (x, y) => ({ e: gc.e + x * right.e + y * dir.e, n: gc.n + x * right.n + y * dir.n });
  const toLocal = (p) => {
    const de = p.e - gc.e, dn = p.n - gc.n;
    return { x: de * right.e + dn * right.n, y: de * dir.e + dn * dir.n };
  };
  const shape = hole.green_shape?.length > 2 ? hole.green_shape.map((p) => toLocal(toUtm(p))) : null;
  // Outlines come from public maps. One about three times a normal green (500 m²) is probably drawn too big.
  const areaM2 = shape ? Math.abs(shape.reduce((a, p, i) => { const q = shape[(i + 1) % shape.length]; return a + p.x * q.y - q.x * p.y; }, 0)) / 2 : 0;
  const inGreen = (x, y) => (shape ? insidePoly(x, y, shape) : Math.hypot(x, y) < 13);
  const nearGreen = (x, y) => inGreen(x, y) || inGreen(x + 2, y) || inGreen(x - 2, y) || inGreen(x, y + 2) || inGreen(x, y - 2);

  const z = new Float32Array(N * N).fill(NaN);
  const gx = new Float32Array(N * N);
  const gy = new Float32Array(N * N);
  const mask = new Uint8Array(N * N); // 0 off, 1 fringe, 2 green
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  let zMin = Infinity, zMax = -Infinity, sx = 0, sy = 0, cnt = 0;
  let low = null, high = null;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = -HALF + (i + 0.5) * RES;
      const y = HALF - (j + 0.5) * RES;
      const k = j * N + i;
      const m = inGreen(x, y) ? 2 : nearGreen(x, y) ? 1 : 0;
      if (!m) continue;
      const u = toUtmLocal(x, y);
      const h = heightAt(g, u);
      const sl = slopeAt(g, u);
      if (h === null || !sl) continue;
      mask[k] = m;
      z[k] = h;
      gx[k] = sl.de * right.e + sl.dn * right.n; // rise per metre to the right
      gy[k] = sl.de * dir.e + sl.dn * dir.n; // rise per metre away from you
      if (m === 2) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        if (h < zMin) { zMin = h; low = { x, y }; }
        if (h > zMax) { zMax = h; high = { x, y }; }
        sx += gx[k]; sy += gy[k]; cnt++;
      }
    }
  }
  if (!cnt) return null;
  // A perfectly level surface is not a flat green: the county survey flattens
  // some spots (it treats them like water). Say there is no slope data there.
  if (zMax - zMin < 0.02) return { noSlope: true };
  return {
    half: HALF, n: N, z, gx, gy, mask, g, unsure: areaM2 > 1000, toUtmLocal, toLocal, inGreen,
    box: { x0: x0 - 3, x1: x1 + 3, y0: y0 - 3, y1: y1 + 3 },
    zMin, zMax, low, high,
    tilt: { x: sx / cnt, y: sy / cnt }, // average uphill
  };
}

function insidePoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const cellAt = (f, x, y) => {
  const i = Math.floor((x + f.half) / RES), j = Math.floor((f.half - y) / RES);
  return i < 0 || j < 0 || i >= f.n || j >= f.n ? -1 : j * f.n + i;
};

// Slope colours: flat green → yellow → orange → red.
const STOPS = [[0, [64, 140, 78]], [1, [124, 179, 66]], [2, [214, 196, 58]], [3, [234, 144, 46]], [4.5, [214, 72, 58]]];
function slopeColor(pct) {
  for (let s = 1; s < STOPS.length; s++) {
    if (pct <= STOPS[s][0]) {
      const [p0, c0] = STOPS[s - 1], [p1, c1] = STOPS[s];
      const t = (pct - p0) / (p1 - p0);
      return c0.map((v, i) => Math.round(v + (c1[i] - v) * t));
    }
  }
  return STOPS[STOPS.length - 1][1];
}

// ---------- Words ----------

function sideWords(vx, vy) {
  // vx, vy: downhill direction in local coordinates (x right, y away from you)
  const a = (Math.atan2(vx, vy) * 180) / Math.PI; // 0 = away (back), 90 = right
  const names = ['the back', 'the back right', 'the right', 'the front right', 'the front', 'the front left', 'the left', 'the back left'];
  return names[Math.round(((a + 360) % 360) / 45) % 8];
}

function greenSummary(f) {
  const pct = Math.hypot(f.tilt.x, f.tilt.y) * 100;
  const fall = sideWords(-f.tilt.x, -f.tilt.y);
  const rise = Math.round((f.zMax - f.zMin) * 39.37);
  const lines = [];
  lines.push(pct < 0.6 ? 'Fairly flat overall, so the small local slopes decide each putt.' : `The whole green falls toward ${fall}, about ${pct.toFixed(1)}% on average.`);
  lines.push(`About ${rise} inches from the highest spot to the lowest.`);
  return lines;
}

// ---------- Component ----------

const VIEWS = [
  { id: 'above', label: 'Above' },
  { id: 'fairway', label: 'From fairway', yaw: 0 },
  { id: 'left', label: 'Left side', yaw: -90 },
  { id: 'right', label: 'Right side', yaw: 90 },
  { id: 'behind', label: 'From behind', yaw: 180 },
];
const SPEEDS = [{ label: 'Slow', stimp: 8.5 }, { label: 'Medium', stimp: 10 }, { label: 'Fast', stimp: 11.5 }];

export default function GreenReader({ hole, holeNo, gpsPos, onClose, onHole }) {
  const built = useMemo(() => buildField(hole), [hole.elev, hole.green_shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = built?.noSlope ? null : built;
  const [view, setView] = useState('above');
  const [yaw, setYaw] = useState(0);
  const [pitch, setPitch] = useState(32);
  const [pin, setPin] = useState({ x: 0, y: 0 });
  const [ball, setBall] = useState(null);
  const [placing, setPlacing] = useState('ball');
  const [speed, setSpeed] = useState(1);
  const canvasRef = useRef(null);

  const read = useMemo(() => {
    if (!field || !ball) return null;
    const r = puttReadUtm(field.g, field.toUtmLocal(ball.x, ball.y), field.toUtmLocal(pin.x, pin.y), SPEEDS[speed].stimp);
    if (!r) return null;
    return { ...r, local: r.path.map((p) => field.toLocal(p)), aimLocal: field.toLocal(r.aimUtm) };
  }, [field, ball, pin, speed]);

  // GPS: put the ball where you're standing, if you're on this green.
  const gpsLocal = useMemo(() => {
    if (!field || !gpsPos) return null;
    const p = field.toLocal(toUtm(gpsPos));
    return Math.abs(p.x) < field.half && Math.abs(p.y) < field.half && field.mask[cellAt(field, p.x, p.y)] ? p : null;
  }, [field, gpsPos]);

  const pickView = (v) => {
    setView(v.id);
    if (v.yaw !== undefined) setYaw(v.yaw);
  };
  const behindBall = () => {
    if (!ball) return;
    // Look from behind the ball toward the hole.
    setYaw((Math.atan2(pin.x - ball.x, pin.y - ball.y) * 180) / Math.PI);
    setPitch(24);
    setView('ball');
  };

  useCanvas(canvasRef, field, { view, yaw, pitch, pin, ball, read, setYaw, setPitch, onTap: (p) => {
    if (!field.mask[cellAt(field, p.x, p.y)]) return;
    if (placing === 'pin') { setPin(p); setPlacing('ball'); } else setBall(p);
  } });

  if (!field) {
    return (
      <div className="gr-screen">
        <Header holeNo={holeNo} onClose={onClose} onHole={onHole} />
        <div className="gr-empty">
          {built?.noSlope
            ? "There's no slope data for this green. The county survey comes back perfectly level here, which most likely means the survey flattened it, not that the green is flat. Use your own read."
            : "The slope survey doesn't cover this green. Check that the green pin is on the green."}
        </div>
      </div>
    );
  }

  const d = read && describePutt(read);
  return (
    <div className="gr-screen">
      <Header holeNo={holeNo} par={hole.par} onClose={onClose} onHole={onHole} />
      <div className="gr-scroll">
        <div className="gr-views">
          {VIEWS.map((v) => <button key={v.id} className={view === v.id ? 'on' : ''} onClick={() => pickView(v)}>{v.label}</button>)}
          {ball && <button className={view === 'ball' ? 'on' : ''} onClick={behindBall}>Behind ball</button>}
        </div>
        {field.unsure && <p className="gr-unsure">Outline not confirmed: about three times a normal green, so it may include more than the putting surface.</p>}
        <div className="gr-stage">
          <canvas ref={canvasRef} className="gr-canvas" />
          <div className="gr-hint">
            {view === 'above'
              ? (placing === 'pin' ? 'Tap where the hole is' : ball ? 'Tap to move your ball' : 'Tap where your ball is')
              : 'Drag to spin and tilt. Slopes are exaggerated so you can see them.'}
          </div>
        </div>
        <div className="gr-legend">
          <span><i style={{ background: 'rgb(64,140,78)' }} />Flat</span>
          <span><i style={{ background: 'rgb(214,196,58)' }} />2%</span>
          <span><i style={{ background: 'rgb(234,144,46)' }} />3%</span>
          <span><i style={{ background: 'rgb(214,72,58)' }} />Steep</span>
          <span className="gr-flow">Moving lines run downhill</span>
        </div>

        <div className="gr-panel">
          {read ? (
            <>
              <div className="gr-big">{d.brk} · {d.aim}</div>
              <div className="gr-stats">
                <div><span>Length</span><b>{d.len}</b></div>
                <div><span>Slope</span><b>{d.slope}</b></div>
                <div><span>Hit it like</span><b>{read.likeFt} ft</b></div>
              </div>
              <div className="gr-note">
                {read.likeFt > read.feet + 1 ? `Uphill, so give it the pace of a ${read.likeFt} footer.` : read.likeFt < read.feet - 1 ? `Downhill, so only the pace of a ${read.likeFt} footer. Let it die at the hole.` : 'Normal pace: roll it about 18 inches past.'}
                {' '}The gold line is the ball's path; aim at the white dot.
              </div>
            </>
          ) : (
            <div className="gr-note">{ball ? "Can't read from that spot. Tap on the green." : 'Tap your ball on the green to see the line, the aim point and the pace.'}</div>
          )}
          <div className="gr-row">
            <div className="seg">
              {SPEEDS.map((s, i) => <button key={s.label} className={speed === i ? 'on' : ''} onClick={() => setSpeed(i)}>{s.label}</button>)}
            </div>
            <button className="btn btn-sm" onClick={() => { setView('above'); setPlacing('pin'); }}>Move hole</button>
            {gpsLocal && <button className="btn btn-sm btn-primary" onClick={() => setBall(gpsLocal)}>Use my spot</button>}
          </div>
        </div>

        <div className="card gr-teach">
          <div className="lbl">How this green breaks</div>
          <ul className="caddie-lines">
            {greenSummary(field).map((l) => <li key={l}>{l}</li>)}
            <li>Read it from the low side, looking up the slope. Break is easiest to see from below.</li>
            <li>Uphill putts break less and need more pace. Downhill putts break more; die them at the hole.</li>
            <li>Most golfers under-read break. If you're torn, play a little more and roll it softer.</li>
            <li>Bermuda greens: grain grows toward the setting sun (west). Shiny grass is downgrain and fast; dull is into the grain and slow.</li>
          </ul>
        </div>
        <p className="muted small gr-foot">Built from a public lidar survey of the ground (accurate to a few cm), not a laser scan of the green. Use it as a guide alongside your own read.</p>
      </div>
    </div>
  );
}

export function GreenNotice({ holeNo, onClose, onHole, children }) {
  return (
    <div className="gr-screen">
      <Header holeNo={holeNo} onClose={onClose} onHole={onHole} />
      <div className="gr-empty">{children}</div>
    </div>
  );
}

function Header({ holeNo, par, onClose, onHole }) {
  return (
    <div className="map-top">
      <button className="map-close" onClick={onClose} aria-label="Close">✕</button>
      <div className="map-hole">
        <div className="num">Green {holeNo + 1}</div>
        {par && <div className="meta">Par {par} · looking from the fairway</div>}
      </div>
      <div className="yards gr-hole-nav">
        {onHole && <button className="arrow" aria-label="Previous hole" onClick={() => onHole(-1)} disabled={holeNo === 0}>‹</button>}
        {onHole && <button className="arrow" aria-label="Next hole" onClick={() => onHole(1)} disabled={holeNo === 17}>›</button>}
      </div>
    </div>
  );
}

// ---------- Drawing ----------

function useCanvas(ref, field, opts) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const staticRef = useRef(null);

  // The coloured green, drawn once at survey resolution.
  useEffect(() => {
    if (!field) return;
    const { half: HALF, n: N } = field; // eslint-disable-line no-unused-vars
    const c = document.createElement('canvas');
    c.width = N; c.height = N;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(N, N);
    const step = 0.05; // contour every 5 cm
    for (let k = 0; k < N * N; k++) {
      const m = field.mask[k];
      let rgb = [22, 59, 42];
      if (m) {
        const pct = Math.hypot(field.gx[k], field.gy[k]) * 100;
        rgb = m === 2 ? slopeColor(pct) : [36, 86, 58];
        if (m === 2) {
          const i = k % N;
          const here = Math.floor(field.z[k] / step);
          const r = i < N - 1 ? field.z[k + 1] : NaN, dn = k + N < N * N ? field.z[k + N] : NaN;
          if ((Number.isFinite(r) && Math.floor(r / step) !== here) || (Number.isFinite(dn) && Math.floor(dn / step) !== here)) rgb = rgb.map((v) => v * 0.72);
        }
      }
      img.data.set([rgb[0], rgb[1], rgb[2], 255], k * 4);
    }
    ctx.putImageData(img, 0, 0);
    staticRef.current = c;
  }, [field]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !field) return undefined;
    const { half: HALF, n: N } = field;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    let W = 0;
    const resize = () => {
      W = Math.min(canvas.parentElement.clientWidth, 520);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${W}px`;
      canvas.width = W * dpr;
      canvas.height = W * dpr;
    };
    resize();
    window.addEventListener('resize', resize);

    // Particles that flow downhill.
    const parts = [];
    const greenCells = [];
    for (let k = 0; k < N * N; k++) if (field.mask[k] === 2) greenCells.push(k);
    const spawn = (p) => {
      const k = greenCells[Math.floor(Math.random() * greenCells.length)];
      p.x = -HALF + ((k % N) + Math.random()) * RES;
      p.y = HALF - (Math.floor(k / N) + Math.random()) * RES;
      p.age = 0;
      p.life = 160 + Math.random() * 120;
      p.trail = [];
      return p;
    };
    // Fewer, slower lines so the slope reads calmly.
    for (let i = 0; i < 110; i++) parts.push(spawn({}));

    // 2D view transform (fit the green's box).
    const b = field.box;
    const span = Math.max(b.x1 - b.x0, b.y1 - b.y0);
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const to2d = (x, y) => [((x - cx) / span + 0.5) * W, ((cy - y) / span + 0.5) * W];
    const from2d = (px, py) => ({ x: (px / W - 0.5) * span + cx, y: cy - (py / W - 0.5) * span });

    // 3D view transform.
    const zMid = (field.zMin + field.zMax) / 2;
    const EXAG = Math.max(4, Math.min(14, 2.5 / Math.max(0.1, field.zMax - field.zMin)));
    const to3d = (x, y, z) => {
      const o = optsRef.current;
      const yw = (o.yaw * Math.PI) / 180, pt = (o.pitch * Math.PI) / 180;
      const dx = x - cx, dy = y - cy;
      const xr = dx * Math.cos(yw) - dy * Math.sin(yw);
      const yr = dx * Math.sin(yw) + dy * Math.cos(yw);
      const zz = (z - zMid) * EXAG;
      const sx = xr;
      const sy = yr * Math.sin(pt) + zz * Math.cos(pt);
      const depth = yr * Math.cos(pt) - zz * Math.sin(pt);
      const f = 70 / (70 + depth);
      const scale = (W / span) * 1.3;
      return [W / 2 + sx * f * scale, W * 0.5 - sy * f * scale, depth];
    };
    const zAt = (x, y) => {
      const k = cellAt(field, x, y);
      return k >= 0 && Number.isFinite(field.z[k]) ? field.z[k] : null;
    };

    // 3D mesh quads (1 m), built once.
    const quads = [];
    const STEP = 4;
    for (let j = 0; j < N - STEP; j += STEP) {
      for (let i = 0; i < N - STEP; i += STEP) {
        const ks = [j * N + i, j * N + i + STEP, (j + STEP) * N + i + STEP, (j + STEP) * N + i];
        if (ks.some((k) => !field.mask[k] || !Number.isFinite(field.z[k]))) continue;
        const pts = ks.map((k) => ({ x: -HALF + ((k % N) + 0.5) * RES, y: HALF - (Math.floor(k / N) + 0.5) * RES, z: field.z[k] }));
        const kc = ks[0];
        const pct = Math.hypot(field.gx[kc], field.gy[kc]) * 100;
        const base = field.mask[kc] === 2 ? slopeColor(pct) : [36, 86, 58];
        // Light from the upper left, on the exaggerated surface.
        const nx = -field.gx[kc] * EXAG, ny = -field.gy[kc] * EXAG;
        const shade = Math.max(0.55, Math.min(1.25, 0.9 + (nx * -0.5 + ny * 0.5) * 0.5));
        quads.push({ pts, fill: `rgb(${base.map((v) => Math.min(255, Math.round(v * shade))).join(',')})` });
      }
    }

    let raf;
    const frame = () => {
      const o = optsRef.current;
      const three = o.view !== 'above';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0d2a1e';
      ctx.fillRect(0, 0, W, W);

      if (!three) {
        ctx.imageSmoothingEnabled = true;
        const [ax, ay] = to2d(-HALF, HALF);
        const [bx, by] = to2d(HALF, -HALF);
        if (staticRef.current) ctx.drawImage(staticRef.current, ax, ay, bx - ax, by - ay);
      } else {
        const proj = quads.map((q) => {
          const p = q.pts.map((v) => to3d(v.x, v.y, v.z));
          return { p, depth: (p[0][2] + p[2][2]) / 2, fill: q.fill };
        }).sort((a, c) => c.depth - a.depth);
        for (const q of proj) {
          ctx.beginPath();
          ctx.moveTo(q.p[0][0], q.p[0][1]);
          for (let i = 1; i < 4; i++) ctx.lineTo(q.p[i][0], q.p[i][1]);
          ctx.closePath();
          ctx.fillStyle = q.fill;
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.12)';
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
      }

      // Flow lines
      const P = (x, y) => (three ? to3d(x, y, (zAt(x, y) ?? zMid) + 0.01) : to2d(x, y));
      ctx.lineCap = 'round';
      for (const p of parts) {
        const k = cellAt(field, p.x, p.y);
        if (k < 0 || field.mask[k] !== 2 || p.age > p.life) { spawn(p); continue; }
        const gxv = field.gx[k], gyv = field.gy[k];
        const s = Math.hypot(gxv, gyv);
        if (s < 0.003) { p.age += 4; } else {
          const v = Math.min(0.035, s * 0.9);
          p.x -= (gxv / s) * v;
          p.y -= (gyv / s) * v;
        }
        p.age++;
        p.trail.push([p.x, p.y]);
        if (p.trail.length > 24) p.trail.shift();
        if (p.trail.length < 2) continue;
        const fade = Math.min(1, p.age / 30, (p.life - p.age) / 30);
        ctx.strokeStyle = `rgba(255,255,255,${(three ? 0.8 : 0.6) * fade})`;
        ctx.lineWidth = three ? 1.8 : 1.4;
        ctx.beginPath();
        const [sx0, sy0] = P(p.trail[0][0], p.trail[0][1]);
        ctx.moveTo(sx0, sy0);
        for (let i = 1; i < p.trail.length; i++) {
          const [sx, sy] = P(p.trail[i][0], p.trail[i][1]);
          ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }

      // High and low spots (from above)
      if (!three && field.high && field.low) {
        ctx.font = '600 10px Inter, sans-serif';
        ctx.textAlign = 'center';
        for (const [pt, label] of [[field.high, 'HIGH'], [field.low, 'LOW']]) {
          const [x, y] = to2d(pt.x, pt.y);
          ctx.fillStyle = 'rgba(13,42,30,0.75)';
          ctx.fillRect(x - 17, y - 8, 34, 15);
          ctx.fillStyle = '#e8d9ae';
          ctx.fillText(label, x, y + 3);
        }
      }

      // Putt path, aim, ball and hole
      if (o.read) {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 1.5;
        const [bx0, by0] = P(o.ball.x, o.ball.y);
        const [ax0, ay0] = P(o.read.aimLocal.x, o.read.aimLocal.y);
        ctx.beginPath(); ctx.moveTo(bx0, by0); ctx.lineTo(ax0, ay0); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = '#f3c75b';
        ctx.lineWidth = 3;
        ctx.beginPath();
        o.read.local.forEach((q, i) => { const [x, y] = P(q.x, q.y); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(ax0, ay0, 4, 0, Math.PI * 2); ctx.fill();
      }
      {
        const [hx, hy] = P(o.pin.x, o.pin.y);
        ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(hx, hy, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx, hy - 26); ctx.stroke();
        ctx.fillStyle = '#e04b3a';
        ctx.beginPath(); ctx.moveTo(hx, hy - 26); ctx.lineTo(hx + 13, hy - 21); ctx.lineTo(hx, hy - 16); ctx.fill();
      }
      if (o.ball) {
        const [x, y] = P(o.ball.x, o.ball.y);
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#333'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      // Which way is the fairway
      if (!three) {
        ctx.fillStyle = 'rgba(232,217,174,0.85)';
        ctx.font = '600 11px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('▼ fairway', W / 2, W - 8);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    // Taps (from above) and drags (3D).
    let drag = null;
    const down = (e) => {
      drag = { x: e.clientX, y: e.clientY, yaw: optsRef.current.yaw, pitch: optsRef.current.pitch, moved: false };
      canvas.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 6) drag.moved = true;
      if (optsRef.current.view !== 'above' && drag.moved) {
        optsRef.current.setYaw(drag.yaw - dx * 0.6);
        optsRef.current.setPitch(Math.max(10, Math.min(85, drag.pitch + dy * 0.3)));
      }
    };
    const up = (e) => {
      if (drag && !drag.moved && optsRef.current.view === 'above') {
        const r = canvas.getBoundingClientRect();
        optsRef.current.onTap(from2d(e.clientX - r.left, e.clientY - r.top));
      }
      drag = null;
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', () => { drag = null; });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
    };
  }, [ref, field]);
}
