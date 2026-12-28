// Round-day weather from Open-Meteo (free, no account). Weather data by Open-Meteo.com.
// Real forecasts only reach about 16 days out; before that we show typical
// early-April weather for Myrtle Beach, clearly labeled as typical.

export const WEATHER_CREDIT = 'Weather data by Open-Meteo.com';
const MYRTLE_BEACH = { lat: 33.75, lng: -78.85 };
export const TYPICAL = { high: 67, low: 51, rain: 27, wind: 12, sunset: '7:35 PM' };
const MAX_DAYS_OUT = 15;

export function daysUntil(dateStr, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.round((new Date(y, m - 1, d) - today) / 86400000);
}

export function teeHour(teeTime) {
  const m = /(\d{1,2})(?::\d{2})?\s*([AP]M)/i.exec(teeTime || '');
  if (!m) return 8;
  return (Number(m[1]) % 12) + (m[2].toUpperCase() === 'PM' ? 12 : 0);
}

const CODES = [
  [0, 'Clear'], [2, 'Partly cloudy'], [3, 'Overcast'], [48, 'Fog'], [57, 'Drizzle'],
  [67, 'Rain'], [77, 'Snow'], [82, 'Rain showers'], [86, 'Snow showers'], [99, 'Thunderstorms'],
];
export function describeCode(code) {
  return (CODES.find(([max]) => code <= max) || CODES[CODES.length - 1])[1];
}

// 'typical' (too far out or no connection) or 'forecast' for the round's tee time and the next four hours.
export async function fetchRoundWeather(round) {
  const out = daysUntil(round.play_date);
  if (out < -1) return { kind: 'none', out };
  if (out > MAX_DAYS_OUT) return { kind: 'typical', out };
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${MYRTLE_BEACH.lat}&longitude=${MYRTLE_BEACH.lng}`
    + '&hourly=temperature_2m,precipitation_probability,weather_code,wind_speed_10m,wind_gusts_10m'
    + `&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=America%2FNew_York&start_date=${round.play_date}&end_date=${round.play_date}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`weather ${res.status}`);
  const h = (await res.json()).hourly;
  const start = teeHour(round.tee_time);
  const idx = [0, 1, 2, 3, 4].map((i) => start + i).filter((i) => i < 24);
  const at = (k, i) => h[k][i];
  return {
    kind: 'forecast',
    out,
    temp: Math.round(at('temperature_2m', start)),
    rain: Math.max(...idx.map((i) => at('precipitation_probability', i) ?? 0)),
    wind: Math.round(Math.max(...idx.map((i) => at('wind_speed_10m', i)))),
    gust: Math.round(Math.max(...idx.map((i) => at('wind_gusts_10m', i)))),
    text: describeCode(Math.max(...idx.map((i) => at('weather_code', i)))),
  };
}
