// Live wind from Open-Meteo (free, no account). Weather data by Open-Meteo.com.

export const WIND_CREDIT = 'Weather data by Open-Meteo.com';

export async function fetchWind({ lat, lng }) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lng.toFixed(3)}`
    + '&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=mph&timezone=auto';
  const res = await fetch(url);
  if (!res.ok) throw new Error(`wind ${res.status}`);
  const c = (await res.json()).current;
  return { mph: Math.round(c.wind_speed_10m), gust: Math.round(c.wind_gusts_10m), from: c.wind_direction_10m, at: Date.now() };
}

const rad = (d) => (d * Math.PI) / 180;

// Compass bearing (degrees) from a to b.
export function bearing(a, b) {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// How the wind plays on a shot from a to b: head (+ into you, - helping) and
// cross (+ pushes the ball right) in mph, plus a short label.
export function windOnShot(wind, a, b) {
  if (!wind || !a || !b) return null;
  const rel = rad(wind.from - bearing(a, b));
  const head = Math.round(wind.mph * Math.cos(rel));
  const cross = Math.round(-wind.mph * Math.sin(rel));
  let label;
  if (wind.mph < 3) label = 'Calm';
  else if (Math.abs(head) >= Math.abs(cross) * 1.7) label = head > 0 ? `${wind.mph} into` : `${wind.mph} helping`;
  else if (Math.abs(cross) >= Math.abs(head) * 1.7) label = `${wind.mph} ${cross > 0 ? 'L→R' : 'R→L'}`;
  else label = `${wind.mph} ${head > 0 ? 'into' : 'helping'}, ${cross > 0 ? 'L→R' : 'R→L'}`;
  return { head, cross, label };
}

// Rule of thumb: into the wind costs about 1% per mph, helping gives back half that.
export function windYards(yards, w) {
  if (!w || !yards) return 0;
  return Math.round(w.head > 0 ? yards * w.head * 0.01 : yards * w.head * 0.005);
}
