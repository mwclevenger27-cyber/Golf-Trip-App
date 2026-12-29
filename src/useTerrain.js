import { useEffect, useState } from 'react';
import { holeTerrain } from './lib/elevation.js';
import { fetchWind } from './lib/wind.js';

const VERSION = 'terrain-v2'; // v2: bigger window for big greens
const keyFor = (round, i, h) => `${VERSION}:${round.id}:${i}:${h.green.lat.toFixed(5)},${h.green.lng.toFixed(5)}:${h.tee ? h.tee.lat.toFixed(4) : '-'}`;

function cached(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

// Ground heights for every mapped hole of a round, from the free lidar
// survey. Loaded once per phone (current hole first) and kept on the phone,
// so it works with no signal on the course.
export function useCourseTerrain(round, current) {
  const [terrain, setTerrain] = useState({});
  // Per hole: 'loading' while the survey downloads, 'error' if it couldn't.
  const [status, setStatus] = useState({});
  const sig = round.holes.map((h) => (h.green ? `${h.green.lat},${h.green.lng},${h.tee?.lat}` : '')).join('|');

  useEffect(() => {
    let live = true;
    const found = {};
    const order = round.holes.map((_, i) => i).sort((a, b) => (a === current ? -1 : b === current ? 1 : 0));
    for (const i of order) {
      const h = round.holes[i];
      if (!h.green) continue;
      const hit = cached(keyFor(round, i, h));
      if (hit) found[i] = hit;
    }
    setTerrain(found);
    const st = {};
    for (const i of order) if (round.holes[i].green && !found[i]) st[i] = 'loading';
    setStatus({ ...st });
    (async () => {
      for (const i of order) {
        const h = round.holes[i];
        if (!live || !h.green || found[i]) continue;
        try {
          const t = await holeTerrain(h);
          if (!live) return;
          if (!t) { st[i] = 'error'; setStatus({ ...st }); continue; }
          found[i] = t;
          delete st[i];
          try { localStorage.setItem(keyFor(round, i, h), JSON.stringify(t)); } catch { clearOld(round.id); }
          setTerrain({ ...found });
          setStatus({ ...st });
        } catch {
          // No signal: try again next time the tab opens.
          if (!live) return;
          st[i] = 'error';
          setStatus({ ...st });
        }
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round.id, sig]);

  return { terrain, status };
}

// Out of room: drop other rounds' saved terrain.
function clearOld(keepRoundId) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(`${VERSION}:`) && !k.startsWith(`${VERSION}:${keepRoundId}:`)) localStorage.removeItem(k);
    }
  } catch { /* ignore */ }
}

// Live wind at the course, refreshed every 10 minutes.
export function useWind(round, on) {
  const spot = round.holes.find((h) => h.green)?.green;
  const [wind, setWind] = useState(null);
  const where = spot ? `${spot.lat.toFixed(2)},${spot.lng.toFixed(2)}` : '';
  useEffect(() => {
    if (!on || !spot) return undefined;
    let live = true;
    const get = () => fetchWind(spot).then((w) => live && setWind(w)).catch(() => {});
    get();
    const id = setInterval(get, 10 * 60 * 1000);
    return () => { live = false; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [where, on]);
  return wind && Date.now() - wind.at < 40 * 60 * 1000 ? wind : null;
}
