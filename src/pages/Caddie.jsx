import { useEffect, useMemo, useRef, useState } from 'react';
import { cardFor, played } from '../lib/golf.js';
import { defaultRoundId, readSpot, saveSpot, Sheet } from '../ui.jsx';
import { distanceYards } from '../lib/geo.js';
import { shotInfo, hazardText } from '../lib/shot.js';
import { buildContext, holePlan, answer, followUp, spoken, clubTable, SUGGESTIONS } from '../lib/caddie.js';
import { speak, stopSpeaking, unlockAudio, talkText, englishVoices, savedVoice, saveVoice, speechRecognition, isHomeScreenApp } from '../lib/voice.js';
import { WIND_CREDIT } from '../lib/wind.js';
import { useCourseTerrain, useWind } from '../useTerrain.js';
import { useGps, gpsWanted, useWakeLock } from '../useGps.js';
import MapSheet from '../MapSheet.jsx';
import GreenReader, { GreenNotice } from '../GreenReader.jsx';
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
  const [map, setMap] = useState(null); // null | 'map'
  const [reader, setReader] = useState(false);
  const gps = useGps(gpsOn || !!map);
  useWakeLock(true);
  const course = useAutoMap(round, api);
  // The saved green, or the one the app picks from where you're standing.
  const picked = useHoleGreen({ round, holeIdx: hole, pos: gps.pos, course, api });
  const h = picked.hole;
  const vround = useMemo(
    () => (h !== round.holes[hole] ? { ...round, holes: round.holes.map((x, i) => (i === hole ? h : x)) } : round),
    [round, hole, h, h.green?.lat, h.green?.lng], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const { terrain, status: terrainStatus } = useCourseTerrain(vround, hole);
  const wind = useWind(round, gpsOn || !!map);
  const stepHole = (d) => setHole((x) => Math.max(0, Math.min(17, x + d)));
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
        <button className="yard-bar" onClick={() => (!gpsOn ? setGpsOn(true) : h.green || !course ? setMap('map') : null)}>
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
          <button className="gold" onClick={() => (h.green ? setReader(true) : course && !gpsOn ? setGpsOn(true) : setMap('map'))}>Green read</button>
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
          <button className="say-btn" aria-label="Read it out loud" onClick={() => { unlockAudio(); speak(spoken(plan)); }}>🔊</button>
        </div>
        <h3 className="caddie-title">{plan.title}</h3>
        <div className="overview-body">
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
        ? <GreenReader key={hole} hole={view} holeNo={hole} gpsPos={gps.pos} onClose={() => setReader(false)} onHole={stepHole} />
        : (
          <GreenNotice holeNo={hole} onClose={() => setReader(false)} onHole={stepHole}>
            {!view.green
              ? 'No green is mapped for this hole yet. Use the arrows to check another hole.'
              : terrainStatus[hole] === 'error'
                ? "Couldn't download the slope survey for this green. It needs signal once, then it's saved on your phone. Try again in a moment."
                : 'Downloading the slope survey for this green. It takes a few seconds the first time, then works with no signal.'}
          </GreenNotice>
        ))}
      {map && <MapSheet onGreenRead={() => { setMap(null); setReader(true); }} round={vround} hole={hole} setHole={setHole} gps={gps} api={api} terrain={terrain} terrainStatus={terrainStatus} wind={wind} startMode={map} onClose={() => setMap(null)} />}
    </>
  );
}

// ---------- Ask the caddie: type or talk ----------

export function AskCaddie({ ctx, me }) {
  const key = `caddie-chat:${me.id}`;
  const [chat, setChat] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(key)) || []; } catch { return []; }
  });
  const [text, setText] = useState('');
  const [voiceOpen, setVoiceOpen] = useState(false);
  const endRef = useRef(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const lastRef = useRef(null);
  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(chat.slice(-20))); } catch { /* ignore */ }
  }, [chat, key]);

  const scroll = () => setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  const record = (question, a) => {
    lastRef.current = { topic: a.title, a };
    setChat((c) => [...c, { q: question, a }].slice(-20));
    scroll();
  };

  const ask = (q) => {
    const question = q.trim();
    if (!question) return;
    setText('');
    record(question, answer(question, ctxRef.current));
  };

  // Called by the talk loop with what was heard. Returns what to say, and
  // whether the conversation is over.
  const handleHeard = (heard) => {
    const f = followUp(heard, lastRef.current);
    if (f?.end) return { say: 'Anytime. Good luck out there.', end: true };
    if (f?.repeat) return { say: talkText(lastRef.current.a) };
    const a = answer(f?.ask || heard, ctxRef.current);
    record(heard, a);
    return { say: talkText(a) };
  };
  const talk = useTalk(handleHeard);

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
                <div className="between"><b>{m.a.title}</b><button className="say-btn sm" aria-label="Read it out loud" onClick={() => { unlockAudio(); speak(spoken(m.a)); }}>🔊</button></div>
                <ul>{m.a.lines.map((l, j) => <li key={j}>{l}</li>)}</ul>
              </div>
            </div>
          ))}
          <div ref={endRef} />
        </div>
      )}
      {talk.on ? (
        <div className="talk-live">
          <div className={`talk-status ${talk.phase}`}>
            {talk.phase === 'listening' ? (talk.heard || 'Listening…') : talk.phase === 'speaking' ? 'Caddie is talking…' : 'One sec…'}
          </div>
          <button className="btn talk-end" onClick={talk.stop}>End conversation</button>
        </div>
      ) : (
        <>
          {talk.supported && (
            <button className="btn btn-primary talk-start" onClick={talk.start}>🎤 Talk to your caddie</button>
          )}
          <div className="chips caddie-suggest">
            {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>)}
          </div>
          <form className="ask-row" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
            <input
              className="inp"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Or type: what club from 150?"
              enterKeyHint="send"
            />
            <button type="submit" className="btn btn-primary" disabled={!text.trim()}>Ask</button>
          </form>
        </>
      )}
      {talk.error && <div className="caddie-note dark">{talk.error}</div>}
      {talk.supported && !talk.error && !talk.on && !chat.length && (
        <div className="caddie-note dark">Tap Talk once. Ask, listen, then just keep talking: "what about 160?" works. Say "thanks" or tap End when you're done.</div>
      )}
      {!talk.on && <button className="clear voice-link" onClick={() => setVoiceOpen(true)}>Change voice</button>}
      {voiceOpen && <VoiceSheet onClose={() => setVoiceOpen(false)} />}
      {!talk.supported && <div className="caddie-note dark">Voice needs Safari or Chrome. You can still type.</div>}
    </div>
  );
}

const ACCENTS = { GB: 'British', US: 'American', AU: 'Australian', IE: 'Irish', ZA: 'South African', IN: 'Indian', CA: 'Canadian', SC: 'Scottish' };
const accent = (v) => ACCENTS[v.lang.replace('_', '-').split('-')[1]] || v.lang;

function VoiceSheet({ onClose }) {
  const [voices, setVoices] = useState(() => englishVoices());
  const [sel, setSel] = useState(savedVoice());
  useEffect(() => {
    const s = window.speechSynthesis;
    const f = () => setVoices(englishVoices());
    s?.addEventListener?.('voiceschanged', f);
    return () => s?.removeEventListener?.('voiceschanged', f);
  }, []);
  const choose = (v) => { setSel(v.voiceURI); saveVoice(v.voiceURI); unlockAudio(); speak("Welcome to the course. Take dead aim, and trust your swing."); };
  const auto = !sel || !voices.some((v) => v.voiceURI === sel);
  return (
    <Sheet title="Caddie voice" onClose={onClose}>
      <p className="muted" style={{ marginTop: -6 }}>Tap a voice to hear it. British voices are listed first.</p>
      <div className="voice-list">
        {voices.slice(0, 12).map((v, i) => (
          <button key={v.voiceURI} className={`chip ${(auto ? i === 0 : sel === v.voiceURI) ? 'on' : ''}`} onClick={() => choose(v)}>
            {v.name.replace(/\s*\(.*\)/, '')} · {accent(v)}{/enhanced|premium/i.test(v.name) ? ' · HD' : ''}
          </button>
        ))}
        {!voices.length && <p className="muted">This browser has no voices to pick from.</p>}
      </div>
      <p className="muted">
        For a smoother, more human sound on iPhone: Settings, Accessibility, Spoken Content, Voices, English (UK), and download Daniel or Arthur (the Enhanced version). Then pick it here.
      </p>
      <p className="muted">No sound at all? Check the silent switch on the side of the phone and the volume.</p>
      <div className="sheet-actions"><button className="btn btn-primary" onClick={onClose}>Done</button></div>
    </Sheet>
  );
}

// Hands-free conversation: listen, answer out loud, listen again, until ended.
function useTalk(handle) {
  const SR = speechRecognition();
  const [on, setOn] = useState(false);
  const [phase, setPhase] = useState('listening');
  const [heard, setHeard] = useState('');
  const [error, setError] = useState('');
  const live = useRef(false);
  const rec = useRef(null);
  const misses = useRef(0);
  const cb = useRef(handle);
  cb.current = handle;

  const end = (msg = '') => {
    live.current = false;
    try { rec.current?.abort?.(); } catch { /* ignore */ }
    stopSpeaking();
    setOn(false);
    setHeard('');
    if (msg) setError(msg);
  };

  const listen = () => {
    if (!live.current) return;
    const r = new SR();
    rec.current = r;
    r.lang = 'en-US';
    r.interimResults = true;
    r.maxAlternatives = 1;
    let final = '';
    let failed = false;
    setPhase('listening');
    setHeard('');
    r.onresult = (e) => {
      let interim = '';
      final = '';
      for (let i = 0; i < e.results.length; i++) {
        if (e.results[i].isFinal) final += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      setHeard(final + interim);
    };
    r.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        failed = true;
        end(isHomeScreenApp()
          ? "The microphone doesn't work from the home-screen icon on iPhone. Open the app in Safari instead, or type."
          : 'The microphone is blocked. Allow it for this site in Settings, or type instead.');
      } else if (e.error === 'aborted') failed = true;
    };
    r.onend = () => {
      if (!live.current || failed) return;
      const said = (final || '').trim();
      if (!said) {
        misses.current += 1;
        if (misses.current >= 3) { end("Didn't hear anything, so I stopped. Tap Talk when you're ready."); return; }
        setTimeout(listen, 250);
        return;
      }
      misses.current = 0;
      setPhase('thinking');
      const out = cb.current(said);
      setPhase('speaking');
      speak(out.say, () => {
        if (!live.current) return;
        if (out.end) end();
        else setTimeout(listen, 300);
      });
    };
    try { r.start(); } catch { end("Couldn't start the microphone. Type your question instead."); }
  };

  const start = () => {
    if (!SR || live.current) return;
    unlockAudio(); // must happen inside this tap or iPhone stays silent
    setError('');
    misses.current = 0;
    live.current = true;
    setOn(true);
    listen();
  };
  useEffect(() => () => { live.current = false; try { rec.current?.abort?.(); } catch { /* ignore */ } stopSpeaking(); }, []);
  return { supported: !!SR, on, phase, heard, error, start, stop: () => end() };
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
