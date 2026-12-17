// Everything about the next shot from where you stand, all worked out on the
// phone from free data: yardages, uphill/downhill, wind, and carries.
import { greenYardages } from './geo.js';
import { carries } from './geo.js';
import { playsLike } from './terrain.js';
import { windOnShot, windYards } from './wind.js';

export function shotInfo(hole, from, wind) {
  const y = greenYardages(from, hole);
  if (!y) return null;
  const elev = playsLike(hole, from, y.middle);
  const w = windOnShot(wind, from, hole.green);
  const windAdj = windYards(y.middle, w);
  const plays = y.middle + (elev ? elev.yards - y.middle : 0) + windAdj;
  return {
    ...y,
    plays: Math.abs(plays - y.middle) >= 3 ? plays : null,
    elevFt: elev?.feet ?? null,
    windAdj,
    wind: w,
    hazards: carries(from, hole),
  };
}

export function hazardText(hz) {
  return { icon: hz.kind === 'water' ? '💧' : '⛱️', name: hz.kind === 'water' ? 'Water' : 'Bunker' };
}
