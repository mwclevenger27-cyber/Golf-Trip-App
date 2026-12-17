import { useEffect, useMemo, useRef, useState } from 'react';
import HoleMap from './HoleMap.jsx';
import { greenYardages, distanceYards, assignHazards } from './lib/geo.js';
import { mapCourse } from './useAutoMap.js';
import { lookUpCourse, saveMapsOffline } from './lib/courseLookup.js';
import { shotInfo, hazardText } from './lib/shot.js';
import { slopeArrows, greenTilt, puttRead, describePutt } from './lib/terrain.js';
import { WIND_CREDIT } from './lib/wind.js';
import { useGps } from './useGps.js';

// Full-screen hole map with big yardages, plus the one-time pin setup.
export default function MapSheet({ round, hole, setHole, gps: sharedGps, api, onClose, terrain = {}, terrainStatus = {}, wind, startMode = 'map', onGreenRead }) {
  const ownGps = useGps(!sharedGps);
  const gps = sharedGps || ownGps;
  const [mode, setMode] = useState(startMode); // map | setup | green
  const setup = mode === 'setup';
  const setSetup = (on) => setMode(on ? 'setup' : 'map');
  const [step, setStep] = useState('green');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const h0 = round.holes[hole];
  const h = terrain[hole] ? { ...h0, elev: terrain[hole] } : h0;
  const mapped = round.holes.filter((x) => x.green).length;
  const near = gps.pos && h.green && distanceYards(gps.pos, h.green) < 700;
  const from = near ? gps.pos : h.tee;
  const y = from ? shotInfo(h, from, wind) || greenYardages(from, h) : null;
  const putt = usePutt(round, hole, h);
  const anyPin = round.holes.find((x) => x.green || x.tee);
  const fallbackCenter = anyPin ? anyPin.green || anyPin.tee : null;

  // Latest pins, so a quick green-then-tee tap never saves over the green.
  const holesRef = useRef(round.holes);
  useEffect(() => { holesRef.current = round.holes; }, [round.holes]);
  const saveHole = (patch) => {
    holesRef.current = holesRef.current.map((x, i) => (i === hole ? { ...x, ...patch } : x));
    return api.saveRound({ id: round.id, holes: holesRef.current });
  };

  const onTap = (p) => {
    if (step === 'green') {
      saveHole({ green: p, green_shape: undefined });
      setStep('tee');
    } else {
      saveHole({ tee: p });
      setStep('green');
      if (hole < 17) setHole(hole + 1);
    }
  };

  const autoFind = async () => {
    setBusy('Looking up the course…');
    setNote('');
    try {
      const found = await lookUpCourse(round);
      const count = Object.keys(found.holes).length;
      if (count || found.hazards.length) {
        holesRef.current = mapCourse({ holes: holesRef.current }, found);
        await api.saveRound({ id: round.id, holes: holesRef.current });
      }
      setNote(count === 18
        ? 'Found all 18 holes, plus the water and bunkers. Flip through and check the flags look right.'
        : count
          ? `Found ${count} of 18 holes. Tap "Set pins" to place the rest.`
          : "Couldn't find this course's holes in the public map. Use \"Set pins\" to place them, about 10 minutes.");
    } catch (e) {
      setNote(`Lookup didn't work (${e.message}). Check your connection, or place pins by hand.`);
    }
    setBusy('');
  };

  // Water and bunkers for holes placed by hand.
  const loadHazards = async () => {
    try {
      const found = await lookUpCourse(round);
      if (!found.hazards.length) return;
      holesRef.current = assignHazards(holesRef.current, found.hazards);
      await api.saveRound({ id: round.id, holes: holesRef.current });
    } catch { /* bonus only */ }
  };

  const finishSetup = () => {
    setSetup(false);
    setStep('green');
    loadHazards();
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
        setup={mode !== 'map'}
        onTap={mode === 'green' ? (h.green ? putt.tap : (p) => saveHole({ green: p, green_shape: undefined })) : onTap}
        fallbackCenter={fallbackCenter}
        focus={mode === 'green' ? 'green' : undefined}
        marks={mode === 'green' ? putt.marks : undefined}
        arrows={mode === 'green' ? putt.arrows : undefined}
      />

      <div className="map-bottom">
        {setup && (
          <div className="map-instr">
            {step === 'green' ? `Tap the middle of the green on hole ${hole + 1}` : `Now tap the tee on hole ${hole + 1}, or Skip tee`}
            <div className="map-instr small">{mapped} of 18 greens marked. Each one you mark works for everyone.</div>
          </div>
        )}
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
        {mode === 'map' && !h.green && <div className="map-instr">No flag for this hole yet. Tap "Set pins" to place it, or "Find holes" to look the course up.</div>}
        {gps.error && mode === 'map' && <div className="map-instr small">{gps.error}</div>}
        {(busy || note) && <div className="map-instr small">{busy || note}</div>}
        <div className="map-actions">
          <button className="btn" onClick={() => setHole(Math.max(0, hole - 1))} disabled={hole === 0}>‹</button>
          {setup ? (
            <>
              {step === 'tee' && <button className="btn" onClick={() => { setStep('green'); if (hole < 17) setHole(hole + 1); }}>Skip tee</button>}
              <button className="btn btn-primary" onClick={finishSetup}>Done</button>
            </>
          ) : mode === 'green' ? (
            <>
              {h.elev?.g && putt.pin && <button className="btn" onClick={putt.movePin}>Move pin</button>}
              <button className="btn btn-primary" onClick={() => (startMode === 'green' ? onClose() : setMode('map'))}>Done</button>
            </>
          ) : (
            <>
              {h.green && <button className="btn btn-gold" onClick={() => (onGreenRead ? onGreenRead() : setMode('green'))}>Green read</button>}
              <button className="btn" onClick={() => setSetup(true)}>Set pins</button>
              {mapped < 18 && <button className="btn" onClick={autoFind} disabled={!!busy}>Find holes</button>}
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
