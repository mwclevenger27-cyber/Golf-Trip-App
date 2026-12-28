import { it, expect } from 'vitest';
import { buildContext, answer } from './caddie.js';
import { buildScoreMap, handicapHistory } from './golf.js';
import { COURSES } from './courses.js';
const round = { id: 'r1', round_no: 1, ...COURSES[0] };
const players = [{ id: 'p1', name: 'Clev Test', start_index: 15, team: 'A' }];
const rows = [5, 4, 3, 6, 5].map((s, i) => ({ round_id: 'r1', player_id: 'p1', hole: i + 1, strokes: s }));
const scoreMap = buildScoreMap(rows);
const trip = { players, rounds: [round], scoreMap, indexes: { p1: handicapHistory(players[0], [round], scoreMap) } };
const ctx = () => buildContext({ trip, round, holeIdx: 5, player: players[0], shot: null, pos: null });
// Each plain-English question should reach the right topic, and nothing should throw.
const ROUTES = [
  ['whats the wind doing', 'Wind'], ['how am i doing?', 'Your trip'], ['ball went in the water', 'Rules help'],
  ['how do i read this putt', 'Putting'], ['i keep slicing it', 'Fixing the slice'], ['how many strokes do i get', 'Your strokes'],
  ['i am nervous', 'Reset'], ['warm up tips', 'Before you tee off'], ['what club from 150', '150 yds'], ['my ball is out of bounds', 'Rules help'],
];
it.each(ROUTES)('"%s" is answered as %s', (q, title) => {
  expect(answer(q, ctx()).title).toBe(title);
});
it('never throws on odd questions', () => {
  for (const q of ['', '???', 'tell me a joke', 'ball above my feet', 'in the pine straw', '9999 yards', '0 feet']) expect(() => answer(q, ctx())).not.toThrow();
});
