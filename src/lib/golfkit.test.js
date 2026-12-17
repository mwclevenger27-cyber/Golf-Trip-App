import { describe, it, expect } from 'vitest';
import { toPoint, parseHole, parseShape, parseCourses, parseHoleList, parseHazards, parsePlaysLike, parsePuttRead, bestMatch } from './golfkit.js';
import { greenYardages } from './geo.js';

describe('reading GolfKit answers', () => {
  it('reads points in the usual shapes', () => {
    expect(toPoint({ lat: 33.7, lng: -78.9 })).toEqual({ lat: 33.7, lng: -78.9 });
    expect(toPoint({ latitude: 33.7, longitude: -78.9 })).toEqual({ lat: 33.7, lng: -78.9 });
    expect(toPoint([-78.9, 33.7])).toEqual({ lat: 33.7, lng: -78.9 });
    expect(toPoint({ type: 'Point', coordinates: [-78.9, 33.7] })).toEqual({ lat: 33.7, lng: -78.9 });
    expect(toPoint({ foo: 1 })).toBeNull();
  });

  it('finds tee and green front/center/back on a hole', () => {
    const h = parseHole({
      par: 4,
      tee: { latitude: 33.70, longitude: -78.90 },
      green: { front: { latitude: 33.701, longitude: -78.903 }, center: { latitude: 33.7012, longitude: -78.9032 }, back: { latitude: 33.7014, longitude: -78.9034 }, depthYards: 30 },
    });
    expect(h.tee).toEqual({ lat: 33.70, lng: -78.90 });
    expect(h.front.lat).toBe(33.701);
    expect(h.green.lat).toBe(33.7012);
    expect(h.back.lat).toBe(33.7014);
  });

  it('uses front and back points for yardages', () => {
    const hole = { green: { lat: 33.7012, lng: -78.9 }, front: { lat: 33.7010, lng: -78.9 }, back: { lat: 33.7014, lng: -78.9 } };
    const y = greenYardages({ lat: 33.7, lng: -78.9 }, hole);
    expect(y.front).toBeLessThan(y.middle);
    expect(y.back).toBeGreaterThan(y.middle);
    expect(y.estimated).toBe(false);
  });

  it('reads a GeoJSON green outline', () => {
    const ring = [[-78.9, 33.7], [-78.9001, 33.7], [-78.9001, 33.7001], [-78.9, 33.7001], [-78.9, 33.7]];
    const shape = parseShape({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] } }] });
    expect(shape).toHaveLength(5);
    expect(shape[0]).toEqual({ lat: 33.7, lng: -78.9 });
  });

  it('reads course search results and picks the right one', () => {
    const list = parseCourses({ courses: [{ courseId: 1, name: 'Myrtle Beach National - King\'s North', city: 'Myrtle Beach', state: 'SC' }, { courseId: 2, name: 'Myrtle Beach National - South Creek' }] });
    expect(list[0]).toEqual({ id: 1, name: "Myrtle Beach National - King's North", where: 'Myrtle Beach, SC' });
    expect(bestMatch(list, 'MB National South Creek').id).toBe(2);
    expect(bestMatch(list, 'Arrowhead CC')).toBeNull();
  });

  it('reads the hole list', () => {
    expect(parseHoleList({ holes: [{ hole: 2, par: 3 }, { hole: 1, par: 4 }] })).toEqual([{ hole: 1, par: 4 }, { hole: 2, par: 3 }]);
  });

  it('reads hazards ahead, nearest first', () => {
    const hz = parseHazards({ hazards: [
      { kind: 'water', penalty: 'red', side: 'right', reachYards: 180, carryYards: 215 },
      { kind: 'bunker', side: 'left', reachYards: 150, carryYards: 170 },
      { kind: 'bunker', side: 'left', reachYards: -20, carryYards: -5 },
    ] });
    expect(hz.map((h) => h.kind)).toEqual(['bunker', 'water']);
    expect(hz[1]).toMatchObject({ side: 'right', reach: 180, carry: 215 });
  });

  it('reads plays-like', () => {
    expect(parsePlaysLike({ yards: 150, elevationChangeFeet: 18, playsLikeYards: 156 })).toEqual({ playsLike: 156, yards: 150, feet: 18 });
    expect(parsePlaysLike({ nothing: 1 })).toBeNull();
  });

  it('reads a putt and lists the rest in plain words', () => {
    const r = parsePuttRead({ distanceFeet: 18.4, uphillFeet: 0.8, breakDirection: 'left to right', aim: '6 in left of the cup', expectedPutts: 1.84 });
    expect(r.feet).toBe(18);
    expect(r.slopeFt).toBe(0.8);
    expect(r.breakDir).toBe('left to right');
    expect(r.aim).toBe('6 in left of the cup');
    expect(r.extra.find(([k]) => k === 'expected putts')[1]).toBe(1.8);
  });
});
