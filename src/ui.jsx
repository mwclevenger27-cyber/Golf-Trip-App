import { useEffect, useState } from 'react';
import { fetchRoundWeather, TYPICAL } from './lib/weather.js';
import { toParLabel, played, cardFor } from './lib/golf.js';
import { courseFileNo } from './useGreens.js';

export function initials(name = '') {
  return name.split(' ').filter(Boolean).slice(0, 2).map((n) => n[0].toUpperCase()).join('');
}

export function Avatar({ player, size = 36 }) {
  return (
    <div className={`avatar ${player?.team === 'B' ? 'b' : ''}`} style={{ width: size, height: size, fontSize: size * 0.36 }}>
      {initials(player?.name)}
    </div>
  );
}

export function ToPar({ value, className = '' }) {
  const cls = value < 0 ? 'under' : value > 0 ? 'over' : 'even';
  return <span className={`${cls} ${className}`}>{toParLabel(value)}</span>;
}

export function TeamPill({ team, settings }) {
  return <span className={`pill ${team === 'A' ? 'pill-a' : 'pill-b'}`}>{teamName(team, settings)}</span>;
}

export function teamName(team, settings) {
  return team === 'A' ? settings.team_a_name || 'Team A' : settings.team_b_name || 'Team B';
}

export function Sheet({ title, onClose, children }) {
  return (
    <div className="sheet-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet" role="dialog" aria-label={title}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

// Round to show by default: today's round, else the first one not finished, else the first.
export function defaultRoundId(trip) {
  const today = new Date().toLocaleDateString('en-CA');
  const todays = trip.rounds.filter((r) => r.play_date === today);
  const unfinished = (r) => trip.players.some((p) => !cardFor(trip.scoreMap, r.id, p.id).every(played));
  const pick = todays.find(unfinished) || todays[0] || trip.rounds.find(unfinished) || trip.rounds[0];
  return pick?.id;
}

export function formatIndex(n) {
  return n < 0 ? `+${Math.abs(n).toFixed(1)}` : Number(n).toFixed(1);
}

// Compact weather line for one round: a real forecast inside ~2 weeks, typical weather before that.
export function RoundWeather({ round }) {
  const [w, setW] = useState(null);
  useEffect(() => {
    let live = true;
    const key = `golf-trip-wx-${round.id}-${round.tee_time}`;
    const lastKey = `golf-trip-wxlast-${round.id}-${round.tee_time}`;
    try {
      const c = JSON.parse(sessionStorage.getItem(key));
      if (c && Date.now() - c.at < 30 * 60000) { setW(c.w); return undefined; }
    } catch { /* ignore */ }
    fetchRoundWeather(round)
      .then((r) => {
        if (!live) return;
        setW(r);
        if (r.kind !== 'forecast') return;
        try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), w: r })); } catch { /* ignore */ }
        try { localStorage.setItem(lastKey, JSON.stringify({ at: Date.now(), w: r })); } catch { /* ignore */ }
      })
      .catch(() => {
        if (!live) return;
        // Inside the forecast window never fall back to "typical": show the last saved forecast, or say so.
        let last = null;
        try { last = JSON.parse(localStorage.getItem(lastKey)); } catch { /* ignore */ }
        setW(last?.w?.kind === 'forecast' ? { ...last.w, savedAt: last.at } : { kind: 'unavailable' });
      });
    return () => { live = false; };
  }, [round.id, round.play_date, round.tee_time]);
  if (!w || w.kind === 'none') return null;
  if (w.kind === 'unavailable') {
    return <div className="wx">Forecast unavailable right now<span className="wx-sub">Try again when you have signal.</span></div>;
  }
  if (w.kind === 'forecast') {
    return (
      <div className="wx">
        <b>{w.temp}°</b> {w.text} · {w.rain}% rain · wind {w.wind} mph{w.gust > w.wind + 4 ? `, gusts ${w.gust}` : ''}
        <span className="wx-sub">{/\d/.test(round.tee_time || '') ? `Forecast for your ${round.tee_time} tee time` : 'Forecast for the morning'}{w.savedAt ? ` · saved ${new Date(w.savedAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}, offline` : ''}</span>
      </div>
    );
  }
  const T = TYPICAL;
  return (
    <div className="wx">
      <b>Typical:</b> {T.high}°/{T.low}° · {T.rain}% chance of rain · wind about {T.wind} mph
      <span className="wx-sub">Not a forecast. The real one shows up about two weeks before.</span>
    </div>
  );
}

// Course art for each round.
const COURSE_ART = { 1: '/courses/r1.jpg', 2: '/courses/r2.jpg', 3: '/courses/r3.jpg', 4: '/courses/r4.jpg', 5: '/courses/r5.jpg' };
export function CourseArt({ round }) {
  const src = COURSE_ART[courseFileNo(round)] || (/prestwick/i.test(round.name || '') ? COURSE_ART[5] : null);
  return src ? <img className="course-art" src={src} alt={`${round.name} course map`} loading="lazy" /> : null;
}

// The round and hole you're on, shared by the Score and Caddie tabs.
const SPOT_KEY = 'golf-trip-hole';
export function readSpot(trip) {
  try {
    const s = JSON.parse(sessionStorage.getItem(SPOT_KEY));
    if (s && trip.rounds.some((r) => r.id === s.roundId)) return s;
  } catch { /* ignore */ }
  return null;
}
export function saveSpot(roundId, hole) {
  try { sessionStorage.setItem(SPOT_KEY, JSON.stringify({ roundId, hole })); } catch { /* ignore */ }
}
