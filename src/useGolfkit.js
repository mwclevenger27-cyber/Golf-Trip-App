import { useEffect, useRef, useState } from 'react';
import { gk, parseHole, parseShape, parseHazards, parsePlaysLike, sweepOld } from './lib/golfkit.js';
import { distanceYards } from './lib/geo.js';

// The hole as the app should draw it: GolfKit's tee, green and outline when
// the round is linked to GolfKit, otherwise the pins saved on the round.
// GolfKit's answers stay in memory only (their rules), never in the database.
export function useGkHole(round, holeIdx) {
  const h = round.holes[holeIdx];
  const link = h?.gk;
  const key = link ? `${link.c}:${link.h}` : '';
  const [geo, setGeo] = useState({ key: '', data: null });

  useEffect(() => {
    if (!link) return undefined;
    let live = true;
    sweepOld();
    const args = { courseId: link.c, hole: link.h };
    Promise.allSettled([gk('get_hole', args), gk('get_green_shape', args)]).then(([hole, shape]) => {
      if (!live) return;
      const parsed = hole.status === 'fulfilled' ? parseHole(hole.value) : {};
      const outline = shape.status === 'fulfilled' ? parseShape(shape.value) : null;
      setGeo({ key, data: { ...parsed, green_shape: outline, failed: hole.status === 'rejected' } });
    });
    // Get the next hole ready too, in case signal drops on the walk over.
    const next = round.holes[holeIdx + 1]?.gk;
    if (next) {
      const nargs = { courseId: next.c, hole: next.h };
      gk('get_hole', nargs).catch(() => {});
      gk('get_green_shape', nargs).catch(() => {});
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!h) return h;
  const g = geo.key === key ? geo.data : null;
  if (!link || !g) return h;
  // No key, out of credit, or no signal: fall back to the round's own pins.
  if (g.failed) return { ...h, gkFailed: true };
  return {
    ...h,
    tee: g.tee || h.tee,
    green: g.green || h.green,
    green_shape: g.green_shape || h.green_shape,
    front: g.front || null,
    back: g.back || null,
    fromGk: Boolean(g.green),
  };
}

const MOVE_YD = 20;
const MIN_GAP_MS = 20_000;

// Water/bunker carries and the uphill/downhill "plays like" number from where
// you're standing. Asks again only after you've moved, to keep the cost tiny.
export function useGkShot(round, holeIdx, view, pos, on) {
  const link = round.holes[holeIdx]?.gk;
  const [shot, setShot] = useState(null);
  const last = useRef(null);

  const dist = pos && view?.green ? distanceYards(pos, view.green) : null;
  const useful = on && link && pos && dist !== null && dist < 650 && dist > 25;

  useEffect(() => {
    setShot(null);
    last.current = null;
  }, [link?.c, link?.h]);

  useEffect(() => {
    if (!useful) return;
    const prev = last.current;
    const now = Date.now();
    if (prev && (now - prev.at < MIN_GAP_MS || distanceYards(prev.pos, pos) < MOVE_YD)) return;
    last.current = { pos, at: now };
    const args = { courseId: link.c, hole: link.h, latitude: pos.lat, longitude: pos.lng };
    Promise.allSettled([gk('get_hazard_distances', args), gk('get_plays_like', args)]).then(([hz, pl]) => {
      setShot({
        hazards: hz.status === 'fulfilled' ? parseHazards(hz.value) : [],
        plays: pl.status === 'fulfilled' ? parsePlaysLike(pl.value) : null,
        from: pos,
      });
    });
  });

  // Hide numbers once you've walked well away from where they were measured.
  if (!shot || !pos || distanceYards(shot.from, pos) > 40 || !useful) return null;
  return shot;
}

export function hazardLabel(hz) {
  const icon = hz.kind === 'water' ? '💧' : hz.kind === 'bunker' ? '⛱️' : '⚠️';
  const side = /left/.test(hz.side) ? ' L' : /right/.test(hz.side) ? ' R' : '';
  return { icon, side, name: hz.kind === 'water' ? 'Water' : hz.kind === 'bunker' ? 'Bunker' : 'Hazard' };
}
