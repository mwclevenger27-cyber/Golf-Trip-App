import { useEffect, useState } from 'react';
import { lookUpCourse, mergeLookup } from './lib/courseLookup.js';
import { assignHazards, assignFairways } from './lib/geo.js';

// The first time anyone opens a round that has no holes mapped yet, look the
// course up in OpenStreetMap and save the tees, greens, fairways, water and
// bunkers for everyone. Never touches a round that already has pins, so
// hand-placed pins are safe. Tried once per round per visit.
export function mapCourse(round, found) {
  return assignFairways(assignHazards(mergeLookup(round.holes, found), found.hazards), found.fairways);
}

export function useAutoMap(round, api) {
  const [state, setState] = useState('');
  const mapped = round.holes.some((h) => h.green);
  useEffect(() => {
    if (mapped || !navigator.onLine) return undefined;
    const flag = `auto-map:${round.id}`;
    try {
      if (sessionStorage.getItem(flag)) return undefined;
      sessionStorage.setItem(flag, '1');
    } catch { /* ignore */ }
    let live = true;
    setState('looking');
    lookUpCourse(round)
      .then(async (found) => {
        if (!Object.keys(found.holes).length) { if (live) setState('notfound'); return; }
        await api.saveRound({ id: round.id, holes: mapCourse(round, found) });
        if (live) setState('done');
      })
      .catch(() => live && setState('failed'));
    return () => { live = false; };
  }, [round.id, mapped]); // eslint-disable-line react-hooks/exhaustive-deps
  return state;
}
