import { useEffect, useMemo, useRef, useState } from 'react';
import { assignHazards, distanceYards } from './lib/geo.js';
import { candidates, greenHole, greenIndex, greenUnder, hazardsOf, strayGreen } from './lib/greenPick.js';

const loaded = {};
const registry = {}; // every course's green file, once fetched
const ALL_COURSES = [1, 2, 3, 4, 5];
export const registerCourse = (n, c) => { registry[n] = c; };
export function loadCourse(roundNo) {
  if (typeof roundNo !== 'number') return Promise.resolve(null);
  if (!loaded[roundNo]) {
    loaded[roundNo] = fetch(`/greens/r${roundNo}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => { if (c) registerCourse(roundNo, c); return c; })
      .catch(() => { delete loaded[roundNo]; return null; });
  }
  return loaded[roundNo];
}

// A saved green that is really another course's green (King's North's greens
// once got saved onto South Creek, next door, by a phone running an older
// version of the app). Those are ignored and re-seeded like any stray green.
export function foreignGreen(fileNo, green) {
  if (!green) return false;
  const near = (c) => c?.greens?.some((g) => distanceYards(green, { lat: g.c[0], lng: g.c[1] }) < 7);
  if (near(registry[fileNo])) return false;
  return ALL_COURSES.some((n) => n !== fileNo && near(registry[n]));
}
const isStray = (round, course, green) => strayGreen(course, green) || foreignGreen(courseFileNo(round), green);

// Which green file belongs to a course. Keyed by the course's name, not its
// round number, so reordering the rounds never swaps the maps.
export function courseFileNo(round) {
  const n = (round?.name || '').toLowerCase();
  if (n.includes('world tour')) return 1;
  if (n.includes('south creek') || n.includes('southcreek')) return 2;
  if (n.includes('king')) return 3;
  if (n.includes('arrowhead')) return 4;
  if (n.includes('prestwick')) return 5;
  return round?.round_no;
}

// Only ever returns the course that belongs to this round. Without the check,
// switching rounds handed the previous course to the new round for one render,
// and that course's greens got saved onto the wrong round.
export function useCourseGreens(round) {
  const fileNo = courseFileNo(round);
  const [state, setState] = useState({ fileNo: null, course: null });
  useEffect(() => {
    let live = true;
    // Every course's file is loaded first, so a green that belongs to another course can be spotted.
    Promise.all(ALL_COURSES.map(loadCourse)).then(() => loadCourse(fileNo)).then((c) => live && setState({ fileNo, course: c }));
    return () => { live = false; };
  }, [fileNo]);
  return state.fileNo === fileNo ? state.course : null;
}

// A saved green is left alone unless it is missing, stray, or an old guess
// the course data has since confirmed or corrected (real saves are never touched).
export const needsSeed = (course, h, k, foreign = false) =>
  !h?.green || foreign || strayGreen(course, h.green) || (h.guess === true && (!k.q || greenIndex(course, h.green) !== k.g));

const addHazards = (course) => (holes) => assignHazards(holes, hazardsOf(course));

// Holes that public maps already number (King's North has some) are saved
// to the round the first time anyone opens it, so they just work.
export function useSeedKnown(round, course, api) {
  useEffect(() => {
    if (!course?.known) return;
    const missing = Object.entries(course.known).filter(([i, k]) => needsSeed(course, round.holes[i], k, foreignGreen(courseFileNo(round), round.holes[i]?.green)));
    if (!missing.length) return;
    const flag = `greens-seeded:${round.id}`;
    try { if (sessionStorage.getItem(flag)) return; sessionStorage.setItem(flag, '1'); } catch { /* ignore */ }
    const holes = round.holes.map((h, i) => {
      const k = course.known[i];
      if (!k || !needsSeed(course, h, k, foreignGreen(courseFileNo(round), h?.green))) return h;
      return { par: h.par, si: h.si, ...greenHole(course, k.g), tee: { lat: k.tee[0], lng: k.tee[1] }, ...(k.q ? { guess: true } : {}) };
    });
    api.saveRound({ id: round.id, holes: addHazards(course)(holes) });
  }, [round.id, course]); // eslint-disable-line react-hooks/exhaustive-deps
}

// The green for the hole you're on. A saved green wins; otherwise the app
// picks one from where you are, and saves it once you stand on it.
export function useHoleGreen({ round, holeIdx, pos, course, api }) {
  const raw = round.holes[holeIdx];
  const h = isStray(round, course, raw.green) ? { par: raw.par, si: raw.si } : raw;
  const [tees, setTees] = useState({}); // where you were when you reached each hole
  const [skip, setSkip] = useState(0);
  const saving = useRef('');

  useEffect(() => setSkip(0), [round.id, holeIdx]);
  useEffect(() => {
    if (!pos || tees[`${round.id}:${holeIdx}`]) return;
    setTees((t) => ({ ...t, [`${round.id}:${holeIdx}`]: pos }));
  }, [pos, round.id, holeIdx]); // eslint-disable-line react-hooks/exhaustive-deps
  const tee = tees[`${round.id}:${holeIdx}`] || null;

  const list = useMemo(
    () => (h.green || !course ? [] : candidates(course, round.holes, holeIdx, tee, pos)),
    [h.green, course, round.holes, holeIdx, tee?.lat, pos?.lat, pos?.lng], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Standing on an unclaimed green while on this hole: that's the one. Save it.
  useEffect(() => {
    if ((h.green && !h.guess) || !course || !pos || !tee) return;
    // Wait for the mapped holes to be saved first, and ignore the green you
    // were on when you got to this hole (that's the last hole's).
    if (Object.keys(course.known || {}).some((i) => !round.holes[i]?.green)) return;
    if (distanceYards(tee, pos) < 40) return;
    const gi = greenUnder(course, pos);
    if (gi < 0) return;
    if (h.guess && greenIndex(course, h.green) === gi) {
      // You're on the green we guessed: confirmed.
      api.saveRound({ id: round.id, holes: round.holes.map((x, i) => (i === holeIdx ? { ...x, guess: false } : x)) });
      return;
    }
    const taken = round.holes.some((x, i) => i !== holeIdx && x.guess !== true && greenIndex(course, x.green) === gi);
    const key = `${round.id}:${holeIdx}:${gi}`;
    if (taken || saving.current === key) return;
    saving.current = key;
    const holes = round.holes.map((x, i) => (i === holeIdx ? { ...x, ...greenHole(course, gi), guess: false, ...(x.tee && !x.guess || !tee ? {} : { tee }) } : x));
    const fixed = addHazards(course)([holes[holeIdx]])[0];
    api.saveRound({ id: round.id, holes: holes.map((x, i) => (i === holeIdx ? fixed : x)) });
  }, [pos?.lat, pos?.lng, course, h.green, h.guess]); // eslint-disable-line react-hooks/exhaustive-deps

  if (h.green) return { hole: h, auto: false, others: 0, guess: !!h.guess };
  const pick = list.length ? list[skip % list.length] : null;
  if (!pick) return { hole: h, auto: false, others: 0 };
  const base = { ...h, ...greenHole(course, pick.gi) };
  if (!base.tee && tee) base.tee = tee;
  return {
    hole: addHazards(course)([base])[0],
    auto: true,
    others: list.length - 1,
    next: () => setSkip((s) => s + 1),
  };
}
