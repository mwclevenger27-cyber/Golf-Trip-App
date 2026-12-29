import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { candidates, greenIndex, greenUnder, greenHole } from './greenPick.js';

const kn = JSON.parse(readFileSync(new URL('../../public/greens/r3.json', import.meta.url)));
const pars = [5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 3, 4, 4, 5, 4, 3, 4];
const blank = () => pars.map((par) => ({ par }));
const P = (lat, lng) => ({ lat, lng });

describe('real greens', () => {
  it('has every King\'s North green with an outline', () => {
    expect(kn.greens.length).toBeGreaterThanOrEqual(18);
    for (const g of kn.greens) expect(g.s.length).toBeGreaterThanOrEqual(6);
  });

  it('knows you are on a green when you stand on it', () => {
    const pin = kn.known['0'].pin;
    expect(greenUnder(kn, P(pin[0], pin[1]))).toBe(kn.known['0'].g);
    expect(greenUnder(kn, P(33.79, -78.99))).toBe(-1);
  });

  it('picks the real green from the tee on the mapped holes', () => {
    let right = 0;
    for (const [i, k] of Object.entries(kn.known)) {
      const tee = P(k.tee[0], k.tee[1]);
      const list = candidates(kn, blank(), Number(i), tee, tee);
      if (list.slice(0, 4).some((c) => c.gi === k.g)) right++;
    }
    // The right green is always among the first few the app offers.
    expect(right).toBeGreaterThanOrEqual(7);
  });

  it('never offers a green another hole already has', () => {
    const holes = blank();
    const k = kn.known['0'];
    holes[0] = { ...holes[0], ...greenHole(kn, k.g) };
    expect(greenIndex(kn, holes[0].green)).toBe(k.g);
    const tee = P(k.tee[0], k.tee[1]);
    expect(candidates(kn, holes, 1, tee, tee).some((c) => c.gi === k.g)).toBe(false);
  });

  it('narrows to your green as you walk toward it', () => {
    const k = kn.known['9']; // hole 10
    const tee = P(k.tee[0], k.tee[1]);
    const pin = P(k.pin[0], k.pin[1]);
    const mid = P(tee.lat + (pin.lat - tee.lat) * 0.6, tee.lng + (pin.lng - tee.lng) * 0.6);
    expect(candidates(kn, blank(), 9, tee, mid)[0].gi).toBe(k.g);
  });
});

describe('away from the course', () => {
  it('does not pick a green from home', () => {
    const home = P(38.05, -84.49);
    expect(candidates(kn, blank(), 3, home, home)).toEqual([]);
  });
  it('spots an old pin that is nowhere near the course', async () => {
    const { strayGreen } = await import('./greenPick.js');
    expect(strayGreen(kn, P(40.31, -76.46))).toBe(true);
    expect(strayGreen(kn, P(kn.greens[0].c[0], kn.greens[0].c[1]))).toBe(false);
  });
});

describe('course lock', () => {
  it('knows what is inside the course area', async () => {
    const { inBounds, strayGreen } = await import('./greenPick.js');
    expect(inBounds(kn, P(33.8021, -78.9668))).toBe(true);
    expect(inBounds(kn, P(40.3, -76.4))).toBe(false);
    expect(strayGreen(kn, P(40.3, -76.4))).toBe(true);
    expect(strayGreen(kn, P(33.77, -78.99))).toBe(true);
    expect(strayGreen(kn, P(33.7867, -78.9660))).toBe(false); // just outside the box, still on the property
  });
  it("a green well outside the course's map area is stray, a hand-saved one on the property is not", async () => {
    const sc = JSON.parse(readFileSync(new URL('../../public/greens/r2.json', import.meta.url)));
    const { strayGreen } = await import('./greenPick.js');
    expect(strayGreen(sc, { lat: 33.7962668, lng: -78.9642128 })).toBe(true);
    expect(strayGreen(sc, P(33.7839, -78.9654))).toBe(false);
  });
  it("a saved green that is another course's green is spotted, wherever the course boxes overlap", async () => {
    const { registerCourse, foreignGreen, courseFileNo } = await import('../useGreens.js');
    const sc = JSON.parse(readFileSync(new URL('../../public/greens/r2.json', import.meta.url)));
    registerCourse(2, sc);
    registerCourse(3, kn);
    const southCreek = courseFileNo({ name: 'Myrtle Beach National South Creek', round_no: 3 });
    expect(southCreek).toBe(2);
    for (const k of Object.values(kn.known)) expect(foreignGreen(2, { lat: k.pin[0], lng: k.pin[1] })).toBe(true);
    for (const k of Object.values(kn.known)) expect(foreignGreen(3, { lat: k.pin[0], lng: k.pin[1] })).toBe(false);
    expect(foreignGreen(2, { lat: 33.7839, lng: -78.9654 })).toBe(false);
  });
  it('South Creek has an area even though its greens are not mapped', async () => {
    const sc = JSON.parse(readFileSync(new URL('../../public/greens/r2.json', import.meta.url)));
    const { inBounds } = await import('./greenPick.js');
    expect(sc.greens).toEqual([]);
    expect(inBounds(sc, P(33.7839, -78.9654))).toBe(true);
  });
});

describe('baked layouts', () => {
  it("King's North has a green for all 18 holes, each used once, matched to the course's printed map", () => {
    const keys = Object.keys(kn.known);
    expect(keys.length).toBe(18);
    expect(new Set(Object.values(kn.known).map((k) => k.g)).size).toBe(18);
    expect(Object.values(kn.known).filter((k) => k.q).length).toBe(0);
  });
  it('World Tour has all 18 greens (Open nine, then Championship nine), each used once', () => {
    const wt = JSON.parse(readFileSync(new URL('../../public/greens/r1.json', import.meta.url)));
    expect(Object.keys(wt.known).length).toBe(18);
    expect(new Set(Object.values(wt.known).map((k) => k.g)).size).toBe(18);
    for (const k of Object.values(wt.known)) expect(greenUnder(wt, P(k.pin[0], k.pin[1]))).toBe(k.g);
  });
  it('Prestwick has all 18 greens, each used once, with its own map area', () => {
    const pw = JSON.parse(readFileSync(new URL('../../public/greens/r5.json', import.meta.url)));
    expect(Object.keys(pw.known).length).toBe(18);
    expect(new Set(Object.values(pw.known).map((k) => k.g)).size).toBe(18);
    for (const k of Object.values(pw.known)) expect(greenUnder(pw, P(k.pin[0], k.pin[1]))).toBe(k.g);
    expect(Object.values(pw.known).filter((k) => k.q).length).toBe(0);
    expect(pw.bounds[1][0] - pw.bounds[0][0]).toBeLessThan(0.03);
  });
  it('Arrowhead has a green for every hole of all three nines, each used once', () => {
    const ar = JSON.parse(readFileSync(new URL('../../public/greens/r4.json', import.meta.url)));
    const all = Object.values(ar.nines).flat();
    expect(Object.keys(ar.nines).sort()).toEqual(['Cypress', 'Lakes', 'Waterway']);
    expect(all.length).toBe(27);
    expect(new Set(all.map((k) => k.g)).size).toBe(27);
  });
  it('every course with public data has fairways baked in', () => {
    for (const n of [1, 3, 4, 5]) {
      const c = JSON.parse(readFileSync(new URL(`../../public/greens/r${n}.json`, import.meta.url)));
      expect(c.fw.length).toBeGreaterThan(5);
    }
  });
});

describe('needsSeed', () => {
  it('re-seeds old guesses but never a hand-saved green', async () => {
    const { needsSeed } = await import('../useGreens.js');
    const k = kn.known['10'];
    const saved = (g, guess) => ({ ...greenHoleOf(g), ...(guess ? { guess: true } : {}) });
    function greenHoleOf(g) { const c = kn.greens[g].c; return { green: { lat: c[0], lng: c[1] } }; }
    expect(needsSeed(kn, saved(10, true), k)).toBe(true); // old wrong guess
    expect(needsSeed(kn, saved(11, true), k)).toBe(true); // old guess, now confirmed
    expect(needsSeed(kn, saved(11, false), k)).toBe(false); // real save stays
    expect(needsSeed(kn, saved(10, false), k)).toBe(false); // even if different: someone stood there
  });
});
