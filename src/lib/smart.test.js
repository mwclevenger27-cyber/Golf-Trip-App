import { describe, it, expect } from 'vitest';
import { toUtm, fromUtm } from './utm.js';
import { encodeGrid, heightAt, puttRead, describePutt, playsLike, slopeArrows } from './terrain.js';
import { tileFor } from './elevation.js';
import { carries, assignHazards, parseOverpass, assignFairways } from './geo.js';
import { windOnShot, windYards } from './wind.js';

const C = { lat: 33.7012, lng: -78.9234 };

function plane(fn) {
  const c = toUtm(C);
  const spec = { e: Math.floor(c.e - 22) + 0.5, n: Math.floor(c.n + 22) + 0.5, s: 1, w: 44, h: 44 };
  const z = new Float32Array(44 * 44);
  for (let j = 0; j < 44; j++) for (let i = 0; i < 44; i++) z[j * 44 + i] = fn(i, j);
  return { c, grid: encodeGrid(spec, z) };
}

describe('UTM', () => {
  it('matches the standard conversion (pyproj) to a few cm', () => {
    const u = toUtm(C);
    expect(u.e).toBeCloseTo(692454.671, 1);
    expect(u.n).toBeCloseTo(3730962.086, 1);
    const back = fromUtm(u);
    expect(back.lat).toBeCloseTo(C.lat, 7);
    expect(back.lng).toBeCloseTo(C.lng, 7);
  });

  it('names the right survey file', () => {
    expect(tileFor(653000.5, 3757999.5).url).toMatch(/17SOT530570\.tif$/);
    expect(tileFor(712345, 3731999).url).toMatch(/17SPT120310\.tif$/);
    expect(tileFor(500000, 3731999)).toBeNull();
  });
});

describe('terrain', () => {
  it('packs heights and reads them back', () => {
    const { c, grid } = plane((i) => 10 + i * 0.1);
    expect(heightAt(grid, { e: grid.e + 5, n: grid.n - 3 })).toBeCloseTo(10.5, 1);
    expect(heightAt(grid, { e: c.e + 500, n: c.n })).toBeNull();
  });

  it('reads a side-hill putt: breaks downhill, aim uphill', () => {
    // Ground rises to the east. Putting north, east is on the right.
    const { c, grid } = plane((i) => 10 + i * 0.02);
    const hole = { green: C, elev: { g: grid } };
    const ball = fromUtm({ e: c.e, n: c.n - 10 * 0.3048 });
    const r = puttRead(hole, ball, C);
    expect(r.feet).toBe(10);
    expect(r.breaks).toBe('left');
    expect(r.aimIn).toBeGreaterThan(6);
    expect(r.aimIn).toBeLessThan(18);
    expect(describePutt(r).brk).toBe('Breaks right to left');
  });

  it('reads an uphill putt as straight and uphill', () => {
    const { c, grid } = plane((i, j) => 10 - j * 0.02); // rises to the north
    const hole = { green: C, elev: { g: grid } };
    const r = puttRead(hole, fromUtm({ e: c.e, n: c.n - 3 }), C);
    expect(r.breaks).toBe('straight');
    expect(r.riseIn).toBeGreaterThan(1);
  });

  it('slope arrows point downhill', () => {
    const { grid } = plane((i) => 10 + i * 0.03);
    const arrows = slopeArrows({ green: C, elev: { g: grid } }, 4);
    expect(arrows.length).toBeGreaterThan(5);
    expect(Math.abs(Math.abs(arrows[0].angle) - 270 % 360) < 1 || Math.abs(arrows[0].angle + 90) < 1).toBe(true);
    expect(arrows[0].pct).toBeCloseTo(3, 0);
    const ring = Array.from({ length: 12 }, (_, k) => ({ lat: C.lat + Math.cos(k / 2) * 0.0001, lng: C.lng + Math.sin(k / 2) * 0.0001 }));
    expect(slopeArrows({ green: C, green_shape: ring, elev: { g: grid } }, 2).length).toBeGreaterThan(20);
  });

  it('plays an uphill shot longer', () => {
    const { c, grid } = plane((i, j) => 10 - j * 0.0); // flat green grid
    const coarse = encodeGrid({ e: c.e - 300, n: c.n + 300, s: 6, w: 101, h: 101 }, Float32Array.from({ length: 101 * 101 }, (_, k) => 10 - (Math.floor(k / 101) - 50) * 0.1));
    const hole = { green: C, elev: { g: grid, c: coarse } };
    const from = fromUtm({ e: c.e, n: c.n - 150 });
    const p = playsLike(hole, from, 164);
    expect(p.feet).toBeGreaterThan(5);
    expect(p.yards).toBeGreaterThan(164);
  });
});

describe('carries', () => {
  const tee = { lat: 33.7, lng: -78.9 };
  const green = { lat: 33.7036, lng: -78.9 }; // ~437 yds north
  const pond = [[33.7016, -78.8999], [33.7016, -78.8996], [33.7020, -78.8996], [33.7020, -78.8999]]; // just right of the line
  it('keeps hazards along the hole and measures reach and carry', () => {
    const [h] = assignHazards([{ tee, green }], [{ kind: 'water', pts: pond.map(([lat, lng]) => ({ lat, lng })) }, { kind: 'bunker', pts: [{ lat: 33.69, lng: -78.95 }, { lat: 33.69, lng: -78.951 }, { lat: 33.691, lng: -78.951 }] }]);
    expect(h.hz).toHaveLength(1);
    const c = carries(tee, h);
    expect(c[0].kind).toBe('water');
    expect(c[0].side).toBe('R');
    expect(c[0].reach).toBeGreaterThan(190);
    expect(c[0].carry).toBeGreaterThan(c[0].reach + 30);
  });

  it('reads bunkers and water out of the map lookup', () => {
    const geom = (pts) => pts.map(([lat, lon]) => ({ lat, lon }));
    const out = parseOverpass({ elements: [
      { type: 'way', tags: { golf: 'bunker' }, geometry: geom([[1, 1], [1, 2], [2, 2]]) },
      { type: 'way', tags: { natural: 'water' }, geometry: geom([[1, 1], [1, 2], [2, 2]]) },
      { type: 'way', tags: { golf: 'lateral_water_hazard' }, geometry: geom([[1, 1], [1, 2], [2, 2]]) },
    ] });
    expect(out.hazards.map((h) => h.kind)).toEqual(['bunker', 'water', 'water']);
  });
});

describe('wind', () => {
  const a = { lat: 33.7, lng: -78.9 };
  const north = { lat: 33.71, lng: -78.9 };
  it('knows into, helping and across', () => {
    expect(windOnShot({ mph: 12, from: 0 }, a, north).label).toBe('12 into');
    expect(windOnShot({ mph: 12, from: 180 }, a, north).label).toBe('12 helping');
    expect(windOnShot({ mph: 12, from: 90 }, a, north).label).toBe('12 R→L');
    expect(windOnShot({ mph: 2, from: 90 }, a, north).label).toBe('Calm');
  });
  it('adds yards into the wind, takes fewer off helping', () => {
    expect(windYards(150, { head: 10 })).toBe(15);
    expect(windYards(150, { head: -10 })).toBe(-7);
  });
});

describe('course drawing data', () => {
  it('gives each fairway to the hole it sits on', () => {
    const holes = [
      { tee: { lat: 33.7040, lng: -78.9210 }, green: { lat: 33.7012, lng: -78.9234 } },
      { tee: { lat: 33.7100, lng: -78.9100 }, green: { lat: 33.7130, lng: -78.9080 } },
    ];
    const fw = [[{ lat: 33.7030, lng: -78.9220 }, { lat: 33.7025, lng: -78.9222 }, { lat: 33.7026, lng: -78.9226 }, { lat: 33.7031, lng: -78.9224 }]];
    const out = assignFairways(holes, fw);
    expect(out[0].fw).toHaveLength(1);
    expect(out[1].fw).toBeUndefined();
  });
});
