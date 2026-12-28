import { useEffect, useMemo, useRef, useState } from 'react';
import HoleMap from './HoleMap.jsx';
import { greenYardages, distanceYards } from './lib/geo.js';
import { courseFileNo } from './lib/courses.js';
import { saveMapsOffline } from './lib/courseLookup.js';
import { shotInfo, hazardText } from './lib/shot.js';
import { slopeArrows, greenTilt, puttRead, describePutt } from './lib/terrain.js';
import { WIND_CREDIT } from './lib/wind.js';
import { useGps, setMySpot } from './useGps.js';
import { useCourseGreens } from './useGreens.js';
import { inBounds } from './lib/greenPick.js';

// Full-screen hole map with big yardages. Locked to this course. Nobody can
// move a green by tapping: you can only say where you are (this phone only),
// or save the green you're standing on.
export default function MapSheet({ round, hole, setHole, gps: sharedGps, api, onClose, terrain = {}, terrainStatus = {}, wind, startMode = 'map', onGreenRead }) {
  const ownGps = useGps(!sharedGps);
  const gps = sharedGps || ownGps;
  const [mode, setMode] = useState(startMode === 'setup' ? 'map' : startMode); // map | spot | green
  const course = useCourseGreens(courseFileNo(round));
  // The course area, stretched to hold any pins already saved so nothing is ever cut off.
  const bounds = useMemo(() => {
    const b = course?.bounds;
    if (!b) return undefined;
    const pts = round.holes.flatMap((x) => [x.green, x.tee]).filter(Boolean);
    return [[Math.min(b[0][0], ...pts.map((p) => p.lat - 0.002)), Math.min(b[0][1], ...pts.map((p) => p.lng - 0.002))],
      [Math.max(b[1][0], ...pts.map((p) => p.lat + 0.002)), Math.max(b[1][1], ...pts.map((p) => p.lng + 0.002))]];
  }, [course, round.holes]);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const h0 = round.holes[hole];
  const h = terrain[hole] ? { ...h0, elev: terrain[hole] } : h0;
  const mapped = round.holes.filter((x) => x.green).length;
  const near = gps.pos && h.green && distanceYards(gps.pos, h.green) < 700;
  const from = near ? gps.pos : h.tee;
  const y = from ? shotInfo(h, from, wind) || greenYardages(from, h) : null;
  const putt = usePutt(round, hole, h);
  const fallbackCenter = bounds ? { lat: (bounds[0][0] + bounds[1][0]) / 2, lng: (bounds[0][1] + bounds[1][1]) / 2 } : null;

  // Latest pins, so a quick green-then-tee tap never saves over the green.
  const holesRef = useRef(round.holes);
  useEffect(() => { holesRef.current = round.holes; }, [round.holes]);
  const saveHole = (patch) => {
    holesRef.current = holesRef.current.map((x, i) => (i === hole ? { ...x, ...patch } : x));
    return api.saveRound({ id: round.id, holes: holesRef.current });
  };

  // Save the green you're standing on, for everyone. Uses your GPS spot, not a
  // tap, and asks first.
  const here = gps.pos && !gps.manual && inBounds(course, gps.pos);
  const saveHere = () => {
    if (!window.confirm(`Save where you're standing as the green for hole ${hole + 1}? Everyone will see it.`)) return;
    saveHole({ green: { lat: gps.pos.lat, lng: gps.pos.lng }, green_shape: undefined, guess: false });
  };

  const offline = async () => {
    setBusy('Saving maps…');
    const n = await saveMapsOffline(round.holes, (d, t) => setBusy(`Saving maps… ${Math.round((d / t) * 100)}%`));
    setBusy('');
    setNote(n ? `Saved ${n} map pictures. This course works without signal now.` : 'Set some pins first, then save.');
  };

  return (
    <div className="map-screen">
      <div className="map-top">
        <button className="map-close" onClick={onClose} aria-label="Close map">✕</button>
        <div className="map-hole">
          <div className="num">Hole {hole + 1}</div>
          <div className="meta">Par {h.par} · Hcp {h.si}</div>
        </div>
        {y && mode === 'map' ? (
          <div className="yards">
            <div><span>Front</span><b>{y.front}</b></div>
            <div className="mid"><span>Middle</span><b>{y.middle}</b>{y.plays && <em>plays {y.plays}</em>}</div>
            <div><span>Back</span><b>{y.back}</b></div>
          </div>
        ) : <div className="yards" />}
      </div>

      <HoleMap
        hole={h}
        holeNo={hole}
        gps={gps}
        bounds={bounds}
        course={course}
        setup={mode !== 'map'}
        onTap={mode === 'green' ? (h.green ? putt.tap : undefined) : mode === 'spot' ? (p) => { setMySpot(p); setMode('map'); } : undefined}
        fallbackCenter={fallbackCenter}
        focus={mode === 'green' ? 'green' : undefined}
        marks={mode === 'green' ? putt.marks : undefined}
        arrows={mode === 'green' ? putt.arrows : undefined}
      />

      <div className="map-bottom">
        {mode === 'spot' && <div className="map-instr">Tap the map where you're standing. This is only on your phone.</div>}
        {mode === 'green' && <GreenPanel putt={putt} hole={h} status={terrainStatus[hole]} />}
        {mode === 'map' && y && (y.hazards?.length > 0 || y.wind) && (
          <div className="hazards">
            {y.wind && <span className="hz wind">🌬️ {y.wind.label}{y.windAdj ? ` (${y.windAdj > 0 ? '+' : ''}${y.windAdj})` : ''}</span>}
            {y.hazards.slice(0, 4).map((hz, i) => {
              const t = hazardText(hz);
              return <span key={i} className={`hz ${hz.kind}`}>{t.icon} {t.name}{hz.side ? ` ${hz.side}` : ''} <b>{hz.reach}–{hz.carry}</b></span>;
            })}
          </div>
        )}
        {mode === 'map' && y && (
          <div className="map-instr small">
            {near ? `From you${gps.accuracy ? ` (±${gps.accuracy} yds)` : ''}` : h.tee ? 'From the tee. You\'re not on this hole yet' : 'Turn on location to measure from you'}
            {y.estimated ? ' · front/back estimated' : ''}
            {y.elevFt ? ` · ${Math.abs(y.elevFt)} ft ${y.elevFt > 0 ? 'uphill' : 'downhill'}` : ''} · tap the map to measure a layup
          </div>
        )}
        {mode === 'map' && h.guess && <div className="map-instr small">Best guess for this green from the course map. Stand on the real one and it fixes itself.</div>}
        {mode === 'map' && !h.green && <div className="map-instr">{here ? 'No green saved for this hole yet. When you are standing on it, tap "Save this green".' : 'The green for this hole shows up once you are on the hole.'}</div>}
        {gps.manual && mode === 'map' && <div className="map-instr small">Using the spot you set by hand.</div>}
        {gps.error && mode === 'map' && <div className="map-instr small">{gps.error}</div>}
        {(busy || note) && <div className="map-instr small">{busy || note}</div>}
        <div className="map-actions">
          <button className="btn" onClick={() => setHole(Math.max(0, hole - 1))} disabled={hole === 0}>‹</button>
          {mode === 'spot' ? (
            <button className="btn btn-primary" onClick={() => setMode('map')}>Cancel</button>
          ) : mode === 'green' ? (
            <>
              {h.elev?.g && putt.pin && <button className="btn" onClick={putt.movePin}>Move pin</button>}
              <button className="btn btn-primary" onClick={() => (startMode === 'green' ? onClose() : setMode('map'))}>Done</button>
            </>
          ) : (
            <>
              {h.green && <button className="btn btn-gold" onClick={() => (onGreenRead ? onGreenRead() : setMode('green'))}>Green read</button>}
              {(!h.green || h.guess) && here && <button className="btn btn-gold" onClick={saveHere}>Save this green</button>}
              {gps.manual ? <button className="btn" onClick={() => setMySpot(null)}>Use GPS</button> : <button className="btn" onClick={() => setMode('spot')}>I'm here</button>}
              {mapped > 0 && <button className="btn" onClick={offline} disabled={!!busy}>Save offline</button>}
            </>
          )}
          <button className="btn" onClick={() => setHole(Math.min(17, hole + 1))} disabled={hole === 17}>›</button>
        </div>
        {wind && mode === 'map' && <div className="map-foot">{WIND_CREDIT} · Slopes: USGS lidar</div>}
      </div>
    </div>
  );
}

// Green reading: slope arrows on the green, then tap the pin and your ball.
// The pin stays put for the hole on this phone, so next time it's one tap.
function usePutt(round, holeIdx, hole) {
  const pinKey = `putt-pin:${round.id}:${holeIdx}`;
  const [pin, setPin] = useState(null);
  const [ball, setBall] = useState(null);
  useEffect(() => {
    try { setPin(JSON.parse(sessionStorage.getItem(pinKey))); } catch { setPin(null); }
    setBall(null);
  }, [pinKey]);
  const savePin = (p) => {
    setPin(p);
    try { sessionStorage.setItem(pinKey, JSON.stringify(p)); } catch { /* ignore */ }
  };
  const elev = hole.elev;
  const arrows = useMemo(() => slopeArrows(hole, 3.5), [elev, hole.green_shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const tilt = useMemo(() => greenTilt(hole), [elev, hole.green_shape]); // eslint-disable-line react-hooks/exhaustive-deps
  const read = useMemo(() => (pin && ball ? puttRead(hole, ball, pin) : null), [pin, ball, elev]); // eslint-disable-line react-hooks/exhaustive-deps
  const tap = (p) => {
    if (!pin) savePin(p);
    else setBall(p);
  };
  const flag = pin && { pt: pin, cls: 'map-flag', html: '⛳' };
  const dotBall = ball && { pt: ball, cls: 'map-ball' };
  // With a read: ball → aim point → pin, so you can see the line to start it on.
  const marks = read ? [dotBall, { pt: read.aimPt, cls: 'map-target' }, flag] : [flag, dotBall].filter(Boolean);
  return { pin, ball, read, tilt, arrows, tap, marks, movePin: () => { savePin(null); setBall(null); } };
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

function GreenPanel({ putt, hole, status }) {
  if (!hole.green) return <div className="map-instr">Tap the middle of the green to read it<div className="map-instr small">Pinch to zoom. This saves the green for everyone.</div></div>;
  if (!hole.elev?.g) {
    return status === 'error'
      ? <div className="map-instr">Couldn't load the slope survey for this green<div className="map-instr small">It needs signal once. Close this and open it again, and it's saved on your phone after that.</div></div>
      : <div className="map-instr">Loading the slope survey for this green…<div className="map-instr small">Takes a few seconds the first time, then it works with no signal.</div></div>;
  }
  const tilt = putt.tilt && putt.tilt.avgPct >= 0.8
    ? `This green falls about ${putt.tilt.avgPct}% toward the ${COMPASS[Math.round(((putt.tilt.angle + 360) % 360) / 45) % 8]}.`
    : 'This green is fairly flat.';
  if (!putt.pin) return <div className="map-instr">Tap where the pin is<div className="map-instr small">{tilt} Arrows point downhill.</div></div>;
  if (!putt.ball) return <div className="map-instr">Now tap where your ball is<div className="map-instr small">Arrows point downhill. Red is steep.</div></div>;
  if (!putt.read) return <div className="map-instr small">That spot isn't on the surveyed green. Tap closer to the pin.</div>;
  const d = describePutt(putt.read);
  return (
    <div className="putt-read">
      <div className="putt-main">
        <div><span>Length</span><b>{d.len}</b></div>
        <div><span>Slope</span><b>{d.slope}</b></div>
      </div>
      <div className="putt-aim">{d.brk} · {d.aim}</div>
      <div className="map-instr small">A rough read from a public survey of the ground, not exact. Tap a new spot to read another ball.</div>
    </div>
  );
}
