import { useEffect, useMemo, useRef, useState } from 'react';
import { cardFor, played } from '../lib/golf.js';
import { defaultRoundId, readSpot, saveSpot, Sheet } from '../ui.jsx';
import { distanceYards } from '../lib/geo.js';
import { shotInfo, hazardText } from '../lib/shot.js';
import { buildContext, holePlan, answer, spoken, clubTable, SUGGESTIONS } from '../lib/caddie.js';
import { WIND_CREDIT } from '../lib/wind.js';
import { useCourseTerrain, useWind } from '../useTerrain.js';
import { useGps, gpsWanted, useWakeLock } from '../useGps.js';
import MapSheet from '../MapSheet.jsx';
import GreenReader from '../GreenReader.jsx';
import { HoleSketch } from '../CourseMap.jsx';
import { useAutoMap } from '../useAutoMap.js';
import { useHoleGreen } from '../useGreens.js';

export default function Caddie(props) {
  if (!props.me) {
    return (
      <div className="card caddie-intro">
        <h3 className="card-title">Your caddie</h3>
        <p className="muted">Yardages, green reads and advice for your game. Pick your name first so the caddie knows your handicap.</p>
        <button className="btn btn-primary btn-block" onClick={props.onPickMe}>Pick your name</button>
      </div>
    );
  }
  return <CaddieFor {...props} />;
}

function CaddieFor({ trip, api, me }) {
  const spot = readSpot(trip);
  const [roundId, setRoundId] = useState(() => spot?.roundId || defaultRoundId(trip));
  const round = trip.rounds.find((r) => r.id === roundId) || trip.rounds[0];
  const card = cardFor(trip.scoreMap, round.id, me.id);
  const [hole, setHole] = useState(() => (spot?.roundId === round.id ? spot.hole : Math.max(0, card.findIndex((s) => !played(s)))));
  useEffect(() => saveSpot(round.id, hole), [round.id, hole]);

  const [gpsOn, setGpsOn] = useState(gpsWanted);
  const [map, setMap] = useState(null); // null | 'map' | 'setup'
  const [reader, setReader] = useState(false);
  const gps = useGps(gpsOn || !!map);
  useWakeLock(true);
  const course = useAutoMap(round, api);
  // The saved green, or the one the app picks from where you're standing.
  const picked = useHoleGreen({ round, holeIdx: hole, pos: gps.pos, course, api });
  const h = picked.hole;
  const vround = useMemo(
    () => (picked.auto ? { ...round, holes: round.holes.map((x, i) => (i === hole ? h : x)) } : round),
    [round, hole, picked.auto, h.green?.lat, h.green?.lng], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const { terrain, status: terrainStatus } = useCourseTerrain(vround, hole);
  const wind = useWind(round, gpsOn || !!map);
  const view = terrain[hole] ? { ...h, elev: terrain[hole] } : h;
  const near = gps.pos && h.green && distanceYards(gps.pos, h.green) < 700;
  const shot = near ? shotInfo(view, gps.pos, wind) : null;

  const custom = useClubs(me.id);
  const ctx = useMemo(
    () => buildContext({ trip, round: vround, holeIdx: hole, player: me, shot, pos: gps.pos, custom: custom.mine }),
    [trip, vround, hole, me, shot?.middle, shot?.plays, shot?.wind?.label, !!gps.pos, custom.mine], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const plan = holePlan(ctx);
  const index = trip.indexes[me.id]?.before[round.id] ?? 0;

  return (
    <>
      <div className="chips">
        {trip.rounds.map((r) => (
          <button key={r.id} className={`chip ${r.id === round.id ? 'on' : ''}`} onClick={() => { setRoundId(r.id); setHole(0); }}>
            R{r.round_no} · {r.day_label}
          </button>
        ))}
      </div>

      <div className="hole-hero">
        <div className="hole-head">
          <button className="arrow" aria-label="Previous hole" onClick={() => setHole(Math.max(0, hole - 1))} disabled={hole === 0}>‹</button>
          <div className="hole-title">
            <div className="num">Hole {hole + 1}</div>
            <div className="meta">Par {h.par} · Handicap {h.si}</div>
          </div>
          <button className="arrow" aria-label="Next hole" onClick={() => setHole(Math.min(17, hole + 1))} disabled={hole === 17}>›</button>
        </div>
        <button className="yard-bar" onClick={() => (!gpsOn ? setGpsOn(true) : h.green || !course ? setMap(h.green ? 'map' : 'setup') : null)}>
          {shot ? (
            <>
              <span><small>F</small>{shot.front}</span>
              <span className="big"><small>to the middle</small>{shot.middle}{shot.plays && <em>plays {shot.plays}</em>}</span>
              <span><small>B</small>{shot.back}</span>
            </>
          ) : !gpsOn ? (
            <span className="hint">📍 Tap to turn on GPS yardages</span>
          ) : !h.green && course ? (
            <span className="hint">{gps.pos ? 'Head to the tee and the caddie will find your green' : 'Finding you…'}</span>
          ) : !h.green ? (
            <span className="hint">🗺️ Set up the hole map for GPS yardages ›</span>
          ) : !gpsOn ? (
            <span className="hint">📍 Tap to turn on GPS yardages</span>
          ) : gps.error ? (
            <span className="hint">{gps.error}</span>
          ) : gps.pos ? (
            <span className="hint">You're not on this hole yet</span>
          ) : (
            <span className="hint">Finding you…</span>
          )}
        </button>
        {shot && (shot.hazards.length > 0 || shot.wind || shot.elevFt) && (
          <div className="hazards">
            {shot.wind && <span className="hz wind">🌬️ {shot.wind.label}</span>}
            {shot.elevFt ? <span className="hz">{shot.elevFt > 0 ? '⬆' : '⬇'} {Math.abs(shot.elevFt)} ft</span> : null}
            {shot.hazards.slice(0, 3).map((hz, i) => {
              const t = hazardText(hz);
              return <span key={i} className={`hz ${hz.kind}`}>{t.icon} {t.name}{hz.side ? ` ${hz.side}` : ''} <b>{hz.reach}–{hz.carry}</b></span>;
            })}
          </div>
        )}
        {picked.auto && shot && (
          <div className="auto-green">
            Green found from where you are{picked.others > 0 && <> · <button onClick={picked.next}>Not this one?</button></>}
          </div>
        )}
        <div className="caddie-tools">
          <button onClick={() => setMap('map')}>Hole map</button>
          <button className="gold" onClick={() => (h.green ? setReader(true) : course && !gpsOn ? setGpsOn(true) : setMap('setup'))}>Green read</button>
        </div>
        <div className="hole-strip">
          {round.holes.map((_, i) => (
            <button key={i} className={i === hole ? 'cur' : played(card[i]) ? 'done' : ''} onClick={() => setHole(i)}>{i + 1}</button>
          ))}
        </div>
      </div>

      <div className="card caddie-call">
        <div className="between">
          <div className="lbl">Hole overview</div>
          <button className="say-btn" aria-label="Read it out loud" onClick={() => say(spoken(plan))}>🔊</button>
        </div>
        <h3 className="caddie-title">{plan.title}</h3>
        <div className="overview-body">
          <HoleSketch hole={h} />
          <ul className="caddie-lines">{plan.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        </div>
      </div>

      <AskCaddie ctx={ctx} me={me} />

      <div className="row" style={{ justifyContent: 'center', marginTop: 6 }}>
        <button className="btn btn-sm" onClick={custom.open}>My club distances</button>
      </div>
      <p className="muted small caddie-foot">
        Advice is built from golf strategy research and fitted to your handicap ({index.toFixed(1)}), today's card and the trip.
        {wind ? ` ${WIND_CREDIT}.` : ''}
      </p>

      {custom.editing && <ClubsSheet index={index} custom={custom} />}
      {reader && (view.elev?.g
        ? <GreenReader hole={view} holeNo={hole} gpsPos={gps.pos} onClose={() => setReader(false)} />
        : (
          <Sheet title={`Green ${hole + 1}`} onClose={() => setReader(false)}>
            <p className="muted">
              {terrainStatus[hole] === 'error'
                ? "Couldn't download the slope survey for this green. It needs signal once, then it's saved on your phone. Close this and try again in a moment."
                : 'Downloading the slope survey for this green. It takes a few seconds the first time, then works with no signal.'}
            </p>
            <div className="sheet-actions"><button className="btn btn-primary" onClick={() => setReader(false)}>OK</button></div>
          </Sheet>
        ))}
      {map && <MapSheet onGreenRead={() => { setMap(null); setReader(true); }} round={vround} hole={hole} setHole={setHole} gps={gps} api={api} terrain={terrain} terrainStatus={terrainStatus} wind={wind} startMode={map} onClose={() => setMap(null)} />}
    </>
  );
}

// ---------- Ask the caddie: type or talk ----------

function AskCaddie({ ctx, me }) {
  const key = `caddie-chat:${me.id}`;
  const [chat, setChat] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(key)) || []; } catch { return []; }
  });
  const [text, setText] = useState('');
  const endRef = useRef(null);
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(chat.slice(-20))); } catch { /* ignore */ }
  }, [chat, key]);

  const ask = (q, byVoice) => {
    const question = q.trim();
    if (!question) return;
    const a = answer(question, ctx);
    setChat((c) => [...c, { q: question, a }].slice(-20));
    setText('');
    if (byVoice) say(spoken(a));
    setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };
  const mic = useListen((heard) => ask(heard, true));

  return (
    <div className="card caddie-ask">
      <div className="between">
        <div className="lbl">Ask your caddie</div>
        {chat.length > 0 && <button className="clear" onClick={() => setChat([])}>clear</button>}
      </div>
      {chat.length > 0 && (
        <div className="caddie-chat">
          {chat.map((m, i) => (
            <div key={i}>
              <div className="bubble me">{m.q}</div>
              <div className="bubble cad">
                <div className="between"><b>{m.a.title}</b><button className="say-btn sm" aria-label="Read it out loud" onClick={() => say(spoken(m.a))}>🔊</button></div>
                <ul>{m.a.lines.map((l, j) => <li key={j}>{l}</li>)}</ul>
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>
      )}
      <div className="chips caddie-suggest">
        {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>)}
      </div>
      <form className="ask-row" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <input
          className="inp"
          value={mic.on ? mic.heard || 'Listening…' : text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Ask anything: what club from 150?"
          enterKeyHint="send"
          readOnly={mic.on}
        />
        {mic.supported && (
          <button type="button" className={`btn mic ${mic.on ? 'live' : ''}`} aria-label={mic.on ? 'Stop listening' : 'Talk to your caddie'} onClick={mic.on ? mic.stop : mic.start}>
            🎤
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={!text.trim() || mic.on}>Ask</button>
      </form>
      {mic.error && <div className="caddie-note dark">{mic.error}</div>}
      {mic.supported && !mic.error && !chat.length && <div className="caddie-note dark">Tap 🎤 and talk. The caddie answers out loud when you ask by voice.</div>}
    </div>
  );
}

// Speech to text, built into the phone's browser (Safari and Chrome).
function useListen(onText) {
  const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
  const [on, setOn] = useState(false);
  const [heard, setHeard] = useState('');
  const [error, setError] = useState('');
  const rec = useRef(null);
  const cb = useRef(onText);
  cb.current = onText;

  const start = () => {
    if (!SR) return;
    window.speechSynthesis?.cancel();
    setError('');
    setHeard('');
    const r = new SR();
    r.lang = 'en-US';
    r.interimResults = true;
    r.maxAlternatives = 1;
    let final = '';
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) final += e.results[i][0].transcript;
        else live += e.results[i][0].transcript;
      }
      setHeard(final + live);
    };
    r.onerror = (e) => {
      setError(e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'The microphone is blocked. Allow it for this site in your phone settings, or type instead.'
        : e.error === 'no-speech' ? "Didn't hear anything. Tap 🎤 and try again." : "Couldn't catch that. Try again or type it.");
    };
    r.onend = () => {
      setOn(false);
      setHeard('');
      if (final.trim()) cb.current(final);
    };
    rec.current = r;
    try {
      r.start();
      setOn(true);
    } catch {
      setError("Couldn't start the microphone. Type your question instead.");
    }
  };
  const stop = () => rec.current?.stop();
  useEffect(() => () => rec.current?.abort?.(), []);
  return { supported: !!SR, on, heard, error, start, stop };
}

function say(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-US';
  u.rate = 1.03;
  window.speechSynthesis.speak(u);
}

// ---------- My club distances (kept on this phone) ----------

function useClubs(playerId) {
  const key = `caddie-clubs:${playerId}`;
  const [mine, setMine] = useState(() => {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
  });
  const [editing, setEditing] = useState(false);
  const save = (next) => {
    setMine(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* ignore */ }
  };
  return { mine, save, editing, open: () => setEditing(true), close: () => setEditing(false) };
}

function ClubsSheet({ index, custom }) {
  const typical = clubTable(index, {});
  const [form, setForm] = useState(custom.mine);
  return (
    <Sheet title="My club distances" onClose={custom.close}>
      <p className="muted" style={{ marginTop: -6 }}>
        How far each club goes for you, in yards. Leave a box empty to use the typical number for your handicap. Saved on this phone only.
      </p>
      <div className="clubs-grid">
        {typical.concat(form['4-iron'] || typical.some((c) => c.club === '4-iron') ? [] : [{ club: '4-iron', yards: '' }]).map((c) => (
          <label key={c.club} className="club-in">
            <span>{c.club}</span>
            <input
              className="inp"
              type="number"
              inputMode="numeric"
              value={form[c.club] ?? ''}
              placeholder={String(c.yards || '')}
              onChange={(e) => setForm({ ...form, [c.club]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="sheet-actions">
        <button className="btn" onClick={() => setForm({})} style={{ marginRight: 'auto' }}>Reset</button>
        <button className="btn" onClick={custom.close}>Cancel</button>
        <button
          className="btn btn-primary"
          onClick={() => {
            const clean = Object.fromEntries(Object.entries(form).filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)]));
            custom.save(clean);
            custom.close();
          }}
        >
          Save
        </button>
      </div>
    </Sheet>
  );
}
