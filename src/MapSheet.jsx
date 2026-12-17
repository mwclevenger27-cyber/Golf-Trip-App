import { useEffect, useRef, useState } from 'react';
import HoleMap from './HoleMap.jsx';
import { greenYardages, distanceYards } from './lib/geo.js';
import { lookUpCourse, mergeLookup, saveMapsOffline } from './lib/courseLookup.js';
import { gk, notSetUp, parseCourses, parseHoleList, bestMatch, parsePuttRead, ATTRIBUTION } from './lib/golfkit.js';
import { useGps } from './useGps.js';
import { useGkHole, useGkShot, hazardLabel } from './useGolfkit.js';

const MYRTLE = { latitude: 33.72, longitude: -78.92 };

// Full-screen hole map with big yardages, carries, putt reads, and the
// one-time course setup.
export default function MapSheet({ round, hole, setHole, gps: sharedGps, api, onClose, onGpsOff }) {
  const ownGps = useGps(!sharedGps);
  const gps = sharedGps || ownGps;
  const [mode, setMode] = useState('map'); // map | setup | putt
  const [step, setStep] = useState('green');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [link, setLink] = useState(null); // course picker while linking to GolfKit
  const h = round.holes[hole];
  const view = useGkHole(round, hole);
  const linked = round.holes.every((x) => x.gk) && !view.gkFailed;
  const mapped = round.holes.filter((x) => x.green || x.gk).length;
  const near = gps.pos && view.green && distanceYards(gps.pos, view.green) < 700;
  const y = greenYardages(near ? gps.pos : view.tee, view);
  const shot = useGkShot(round, hole, view, near ? gps.pos : null, mode === 'map');
  const anyPin = round.holes.find((x) => x.green || x.tee);
  const fallbackCenter = anyPin ? anyPin.green || anyPin.tee : null;

  useEffect(() => { setNote(''); }, [hole]);

  // Latest holes, so a quick green-then-tee tap never saves over the green.
  const holesRef = useRef(round.holes);
  useEffect(() => { holesRef.current = round.holes; }, [round.holes]);
  const saveHole = (patch) => {
    holesRef.current = holesRef.current.map((x, i) => (i === hole ? { ...x, ...patch } : x));
    return api.saveRound({ id: round.id, holes: holesRef.current });
  };

  const onPinTap = (p) => {
    if (step === 'green') {
      saveHole({ green: p, green_shape: undefined });
      setStep('tee');
    } else {
      saveHole({ tee: p });
      setStep('green');
      if (hole < 17) setHole(hole + 1);
    }
  };

  // ---- Linking the round to GolfKit ------------------------------------
  const findHoles = async () => {
    setBusy('Looking up the course…');
    setNote('');
    try {
      const courses = parseCourses(await gk('search_courses', { query: round.name, ...MYRTLE, radiusKm: 80, limit: 8 }));
      setBusy('');
      if (!courses.length) {
        setNote("GolfKit doesn't know this course. Trying the free map instead…");
        return osmFind();
      }
      const pick = bestMatch(courses, round.name);
      if (pick && courses.length === 1) return chooseCourse(pick);
      setLink({ courses, suggested: pick?.id });
    } catch (e) {
      setBusy('');
      if (notSetUp(e)) return osmFind();
      setNote(`GolfKit lookup didn't work (${e.message}). Check your signal and try again.`);
    }
  };

  const chooseCourse = async (course) => {
    setBusy('Loading holes…');
    try {
      const list = parseHoleList(await gk('list_holes', { courseId: course.id }));
      setBusy('');
      const count = list.length || 18;
      if (count > 18) {
        // 27/36-hole clubs: pick which nines this round plays.
        const nines = Array.from({ length: Math.floor(count / 9) }, (_, i) => i);
        setLink({ course, list, nines, front: 0, back: 1 });
        return;
      }
      await saveLink(course, list, 0, 1);
    } catch (e) {
      setBusy('');
      setNote(`Couldn't load the holes (${e.message}).`);
    }
  };

  const saveLink = async (course, list, frontNine, backNine) => {
    const gkHole = (i) => (i < 9 ? frontNine * 9 + i + 1 : backNine * 9 + (i - 9) + 1);
    holesRef.current = holesRef.current.map((x, i) => ({ ...x, gk: { c: course.id, h: gkHole(i) } }));
    await api.saveRound({ id: round.id, holes: holesRef.current });
    setLink(null);
    saveBackupMaps();
    const byNo = Object.fromEntries(list.map((x) => [x.hole, x.par]));
    const off = round.holes.map((x, i) => (byNo[gkHole(i)] && byNo[gkHole(i)] !== x.par ? i + 1 : null)).filter(Boolean);
    setNote(off.length
      ? `Linked to ${course.name}. Heads up: GolfKit has different pars on hole${off.length > 1 ? 's' : ''} ${off.join(', ')}. Check them on the Trip tab.`
      : `Linked to ${course.name}. All 18 holes load on their own now.`);
  };

  // Free backup pins, used if GolfKit is ever unavailable mid-round.
  const saveBackupMaps = async () => {
    try {
      const found = await lookUpCourse(round);
      if (!Object.keys(found.holes).length) return;
      const merged = mergeLookup(holesRef.current, found);
      holesRef.current = holesRef.current.map((x, i) => (x.green ? x : { ...merged[i], gk: x.gk }));
      await api.saveRound({ id: round.id, holes: holesRef.current });
    } catch { /* backup is a bonus */ }
  };

  const osmFind = async () => {
    setBusy('Looking up the course…');
    try {
      const found = await lookUpCourse(round);
      const count = Object.keys(found.holes).length;
      if (count) {
        holesRef.current = mergeLookup(holesRef.current, found);
        await api.saveRound({ id: round.id, holes: holesRef.current });
      }
      setNote(count === 18
        ? 'Found all 18 holes. Flip through and check the flags look right.'
        : count
          ? `Found ${count} of 18 holes. Tap "Set pins" to place the rest.`
          : "Couldn't find this course's holes in the public map. Use \"Set pins\" to place them, about 10 minutes.");
    } catch (e) {
      setNote(`Lookup didn't work (${e.message}). Check your connection, or place pins by hand.`);
    }
    setBusy('');
  };

  const offline = async () => {
    setBusy('Saving maps…');
    const holes = round.holes.map((x, i) => (i === hole ? view : x));
    const n = await saveMapsOffline(holes, (d, t) => setBusy(`Saving maps… ${Math.round((d / t) * 100)}%`));
    setBusy('');
    setNote(n ? `Saved ${n} map pictures. This course works without signal now.` : 'Set some pins first, then save.');
  };

  // ---- Putt reads ------------------------------------------------------
  const putt = usePutt(round, hole, view);

  const close = () => { setMode('map'); setStep('green'); };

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
            <div className="mid"><span>Middle</span><b>{y.middle}</b>{shot?.plays && Math.abs(shot.plays.playsLike - y.middle) >= 3 && <em>plays {shot.plays.playsLike}</em>}</div>
            <div><span>Back</span><b>{y.back}</b></div>
          </div>
        ) : <div className="yards" />}
      </div>

      <HoleMap
        hole={view}
        holeNo={hole}
        gps={gps}
        setup={mode !== 'map'}
        onTap={mode === 'putt' ? putt.tap : onPinTap}
        fallbackCenter={fallbackCenter}
        focus={mode === 'putt' ? 'green' : undefined}
        marks={mode === 'putt' ? putt.marks : undefined}
      />

      <div className="map-bottom">
        {link && <CoursePicker link={link} setLink={setLink} onChoose={chooseCourse} onSave={saveLink} onCancel={() => setLink(null)} />}

        {mode === 'setup' && (
          <div className="map-instr">
            {step === 'green' ? `Tap the middle of the green on hole ${hole + 1}` : `Now tap the tee on hole ${hole + 1} (or skip)`}
          </div>
        )}

        {mode === 'putt' && <PuttPanel putt={putt} />}

        {mode === 'map' && !link && (
          <>
            {shot?.hazards?.length > 0 && (
              <div className="hazards">
                {shot.hazards.slice(0, 4).map((hz, i) => {
                  const l = hazardLabel(hz);
                  return <span key={i} className={`hz ${hz.kind}`}>{l.icon} {l.name}{l.side} <b>{hz.reach !== null ? `${hz.reach}–` : ''}{hz.carry}</b></span>;
                })}
              </div>
            )}
            {y && (
              <div className="map-instr small">
                {near ? `From you${gps.accuracy ? ` (±${gps.accuracy} yds)` : ''}` : view.tee ? 'From the tee. You\'re not on this hole yet' : 'Turn on location to measure from you'}
                {y.estimated ? ' · front/back estimated' : ''} · tap the map to measure a layup
              </div>
            )}
            {!view.green && (!h.gk || view.gkFailed) && <div className="map-instr">This hole isn't mapped yet. Tap "Find holes" to load the course.</div>}
            {gps.error && <div className="map-instr small">{gps.error}</div>}
          </>
        )}
        {(busy || note) && <div className="map-instr small">{busy || note}</div>}

        <div className="map-actions">
          <button className="btn" onClick={() => setHole(Math.max(0, hole - 1))} disabled={hole === 0}>‹</button>
          {mode === 'setup' ? (
            <>
              {step === 'tee' && <button className="btn" onClick={() => { setStep('green'); if (hole < 17) setHole(hole + 1); }}>Skip tee</button>}
              <button className="btn btn-primary" onClick={close}>Done</button>
            </>
          ) : mode === 'putt' ? (
            <>
              <button className="btn" onClick={putt.movePin}>Move pin</button>
              <button className="btn btn-primary" onClick={close}>Done</button>
            </>
          ) : (
            <>
              {h.gk && view.fromGk && <button className="btn btn-gold" onClick={() => setMode('putt')}>Putt read</button>}
              {!linked && <button className="btn" onClick={findHoles} disabled={!!busy}>Find holes</button>}
              {linked ? (
                <button className="btn" onClick={findHoles} disabled={!!busy}>Change course</button>
              ) : (
                <button className="btn" onClick={() => setMode('setup')}>Set pins</button>
              )}
              {mapped > 0 && !h.gk && <button className="btn" onClick={offline} disabled={!!busy}>Save offline</button>}
            </>
          )}
          <button className="btn" onClick={() => setHole(Math.min(17, hole + 1))} disabled={hole === 17}>›</button>
        </div>
        <div className="map-foot">
          {h.gk && <span>{ATTRIBUTION}</span>}
          {onGpsOff && <button className="link-btn" onClick={onGpsOff}>Turn off yardages</button>}
        </div>
      </div>
    </div>
  );
}

function CoursePicker({ link, setLink, onChoose, onSave, onCancel }) {
  if (link.nines) {
    const label = (n) => `Holes ${n * 9 + 1}–${n * 9 + 9}`;
    return (
      <div className="picker">
        <div className="map-instr">This club has {link.nines.length} nines. Which ones are you playing?</div>
        <label>Front nine <select value={link.front} onChange={(e) => setLink({ ...link, front: Number(e.target.value) })}>{link.nines.map((n) => <option key={n} value={n}>{label(n)}</option>)}</select></label>
        <label>Back nine <select value={link.back} onChange={(e) => setLink({ ...link, back: Number(e.target.value) })}>{link.nines.map((n) => <option key={n} value={n}>{label(n)}</option>)}</select></label>
        <div className="map-actions">
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button className="btn btn-primary" onClick={() => onSave(link.course, link.list, link.front, link.back)}>Use these</button>
        </div>
      </div>
    );
  }
  return (
    <div className="picker">
      <div className="map-instr">Which course is it?</div>
      {link.courses.map((c) => (
        <button key={c.id} className={`btn btn-block pick ${c.id === link.suggested ? 'on' : ''}`} onClick={() => onChoose(c)}>
          {c.name}{c.where ? <small> · {c.where}</small> : null}
        </button>
      ))}
      <button className="btn btn-block" onClick={onCancel}>None of these</button>
    </div>
  );
}

// Tap the pin, tap your ball, get the read. The pin stays put for the hole,
// so the rest of the group only taps their ball.
function usePutt(round, holeIdx, view) {
  const link = round.holes[holeIdx]?.gk;
  const pinKey = `putt-pin:${round.id}:${holeIdx}`;
  const [pin, setPin] = useState(null);
  const [ball, setBall] = useState(null);
  const [read, setRead] = useState(null);
  const [state, setState] = useState('');

  useEffect(() => {
    try { setPin(JSON.parse(sessionStorage.getItem(pinKey))); } catch { setPin(null); }
    setBall(null);
    setRead(null);
    setState('');
  }, [pinKey]);

  const savePin = (p) => {
    setPin(p);
    try { sessionStorage.setItem(pinKey, JSON.stringify(p)); } catch { /* ignore */ }
  };

  const ask = async (b, p) => {
    setState('Reading the green…');
    setRead(null);
    try {
      const data = await gk('get_putt_read', {
        courseId: link.c, hole: link.h, ballLatitude: b.lat, ballLongitude: b.lng, pinLatitude: p.lat, pinLongitude: p.lng,
      });
      setRead(parsePuttRead(data));
      setState('');
    } catch (e) {
      setState(e.code === 'saving_credit' || e.status === 402
        ? 'Putt reads are paused to save credit for yardages.'
        : e.code === 'locked'
          ? 'Putt reads switch on during the trip.'
        : e.code === 'not_found' || e.status === 404
        ? "GolfKit doesn't have a 3D survey of this green, so no read here."
        : `Couldn't get a read (${e.message}).`);
    }
  };

  const tap = (p) => {
    if (!link) return;
    if (!pin) { savePin(p); return; }
    setBall(p);
    ask(p, pin);
  };

  const marks = [
    pin && { pt: pin, cls: 'map-flag', html: '⛳' },
    ball && { pt: ball, cls: 'map-ball' },
  ].filter(Boolean);

  return {
    pin, ball, read, state, marks, tap,
    movePin: () => { savePin(null); setBall(null); setRead(null); setState(''); },
    feetToPin: pin && ball ? Math.round(distanceYards(ball, pin) * 3) : null,
    hasGreen: Boolean(view.green),
  };
}

function PuttPanel({ putt }) {
  if (!putt.pin) return <div className="map-instr">Tap where the pin is on the green</div>;
  if (!putt.ball) return <div className="map-instr">Now tap where your ball is</div>;
  if (putt.state) return <div className="map-instr small">{putt.state}</div>;
  const r = putt.read;
  if (!r) return null;
  const feet = r.feet ?? putt.feetToPin;
  const slope = r.slopeFt === null ? null : r.slopeFt > 0 ? `${r.slopeFt} ft uphill` : r.slopeFt < 0 ? `${Math.abs(r.slopeFt)} ft downhill` : 'flat';
  return (
    <div className="putt-read">
      <div className="putt-main">
        <div><span>Length</span><b>{feet} ft</b></div>
        {slope && <div><span>Slope</span><b>{slope}</b></div>}
        {(r.breakDir || r.breakNum !== null) && <div><span>Break</span><b>{r.breakDir || `${r.breakNum}`}</b></div>}
      </div>
      {(r.aim || r.aimNum !== null) && <div className="putt-aim">Aim: {r.aim || r.aimNum}</div>}
      {r.extra.length > 0 && (
        <details className="putt-more">
          <summary>More detail</summary>
          {r.extra.map(([k, v]) => <div key={k}><span>{k}</span><b>{String(v)}</b></div>)}
        </details>
      )}
      <div className="map-instr small">Tap a new spot to read another ball. Phone GPS maps are only accurate to a few feet, so tap carefully.</div>
    </div>
  );
}
