import { describe, it, expect } from 'vitest';
import { tierFor, clubTable, pickClub, formToday, buildContext, holePlan, answer, parseYards, parseFeet, makeChance } from './caddie.js';
import { buildScoreMap, handicapHistory } from './golf.js';
import { COURSES } from './courses.js';

const round = { id: 'r1', round_no: 1, ...COURSES[0] };
const round2 = { id: 'r2', round_no: 2, ...COURSES[1] };

function trip(index, strokes = []) {
  const players = [{ id: 'p1', name: 'Clev Test', start_index: index, team: 'A' }, { id: 'p2', name: 'Pal', start_index: 12, team: 'B' }];
  const rows = strokes.map((s, i) => ({ round_id: 'r1', player_id: 'p1', hole: i + 1, strokes: s }));
  const scoreMap = buildScoreMap(rows);
  const rounds = [round, round2];
  return { players, rounds, scoreMap, indexes: Object.fromEntries(players.map((p) => [p.id, handicapHistory(p, rounds, scoreMap)])) };
}
const ctxFor = (index, opts = {}) => {
  const t = trip(index, opts.strokes);
  return buildContext({ trip: t, round, holeIdx: opts.hole ?? 0, player: t.players[0], shot: opts.shot, pos: opts.shot ? { lat: 0, lng: 0 } : null });
};

describe('golfer profile', () => {
  it('sorts golfers into tiers', () => {
    expect(tierFor(-1).id).toBe('scratch');
    expect(tierFor(6).id).toBe('low');
    expect(tierFor(14).id).toBe('mid');
    expect(tierFor(22).id).toBe('high');
    expect(tierFor(34).id).toBe('new');
  });
  it('club distances drop as handicap rises and clubs get shorter', () => {
    const lo = clubTable(2), hi = clubTable(22);
    const seven = (t) => t.find((c) => c.club === '7-iron').yards;
    expect(seven(lo)).toBeGreaterThan(seven(hi));
    for (const t of [lo, hi, clubTable(40)]) {
      for (let i = 1; i < t.length; i++) expect(t[i].yards).toBeLessThan(t[i - 1].yards);
    }
  });
  it('uses your own distances when you set them', () => {
    const t = clubTable(15, { '7-iron': 170 });
    expect(t.find((c) => c.club === '7-iron')).toMatchObject({ yards: 170, mine: true });
  });
  it('picks the club that reaches, not the one that needs a perfect hit', () => {
    const t = clubTable(15);
    const pick = pickClub(150, t, tierFor(15));
    expect(pick.yards).toBeGreaterThanOrEqual(150);
  });
});

describe('form', () => {
  it('reads a hot and a cold day against your handicap', () => {
    const r = round;
    const hot = formToday(r.holes.map((h) => h.par - 1).slice(0, 5).concat(Array(13).fill(null)), r, 10);
    expect(hot.mood).toBe('hot');
    const cold = formToday(r.holes.map((h) => h.par + 3).slice(0, 5).concat(Array(13).fill(null)), r, 10);
    expect(cold.mood).toBe('cold');
    expect(cold.blowups).toBeGreaterThan(0);
  });
});

describe('caddie advice', () => {
  const tee = (extra = {}) => ({ front: 380, middle: 395, back: 410, plays: null, hazards: [], wind: null, windAdj: 0, ...extra });

  it('high handicaps lay up short of a cross hazard that a scratch player carries', () => {
    const shot = tee({ hazards: [{ kind: 'water', reach: 205, carry: 235, side: '' }] });
    const high = holePlan({ ...ctxFor(24, { shot }), spot: 'tee' }).lines.join(' ');
    const scratch = holePlan({ ...ctxFor(0, { shot }), spot: 'tee' }).lines.join(' ');
    expect(high).toMatch(/stay short/);
    expect(scratch).toMatch(/carries it/);
  });
  it('aims at the flag only inside your range', () => {
    const shot = { front: 125, middle: 135, back: 145, plays: null, hazards: [], wind: null, windAdj: 0 };
    const low = holePlan({ ...ctxFor(4, { shot, hole: 3 }), spot: 'fairway' }).lines.join(' ');
    const high = holePlan({ ...ctxFor(22, { shot, hole: 3 }), spot: 'fairway' }).lines.join(' ');
    expect(low).toMatch(/aim at the flag/);
    expect(high).toMatch(/middle of the green/);
  });
  it("keeps handicap strokes out of the hole overview (players asked not to see them mid-round)", () => {
    const c = ctxFor(20, { hole: 4 }); // si 1
    expect(c.pops).toBeGreaterThan(0);
    expect(holePlan(c).lines.join(' ')).not.toMatch(/stroke|net par/);
    expect(holePlan(c).lines.join(' ')).not.toMatch(/game plan/i);
  });
  it('answers questions by topic', () => {
    const c = ctxFor(15);
    expect(answer('what club from 150', c).title).toBe('150 yds');
    expect(answer('how do I read this putt', c).title).toBe('Putting');
    expect(answer('Bunker shot help', c).title).toMatch(/bunker/i);
    expect(answer('I keep slicing it', c).title).toMatch(/slice/);
    expect(answer('ball went in the water', c).title).toBe('Rules help');
    expect(answer('I just made a triple', c).title).toBe('Reset');
    expect(answer('how am I doing', c).title).toBe('Your trip');
    expect(answer('hello', c).title).toMatch(/Hey Clev/);
    expect(answer("what's the play here", c).lines.length).toBeGreaterThan(0);
  });
  it('reads numbers from speech', () => {
    expect(parseYards('i have 165 yards')).toBe(165);
    expect(parseYards('20 feet putt')).toBe(null);
    expect(parseFeet('a 20 foot putt')).toBe(20);
    expect(makeChance(5, 0)).toBeGreaterThan(makeChance(5, 25));
  });
});

import { followUp } from './caddie.js';
import { talkText } from './voice.js';
describe('conversation follow-ups', () => {
  const last = { topic: 'Putting', a: { title: 'x', lines: ['a'] } };
  it('ends and repeats', () => {
    expect(followUp('okay thanks', last)).toEqual({ end: true });
    expect(followUp('say that again', last)).toEqual({ repeat: true });
  });
  it('carries yardage and feet', () => {
    expect(followUp('what about 160?', { ...last, topic: 'Club' })).toEqual({ ask: 'what club from 160' });
    expect(followUp('what about 20 feet', last)).toEqual({ ask: '20 foot putt' });
    expect(followUp('what club from 150', null)).toBeNull();
  });
  it('trims spoken text', () => {
    expect(talkText({ title: 'T', lines: ['a.', 'b.', 'c.', 'd.'] })).toContain('on your screen');
  });
});

describe('tough spots', () => {
  const ask = (q, index = 15) => answer(q, ctxFor(index));
  it('gives specific advice for each awkward lie', () => {
    const cases = [
      ["the ball is above my feet", 'Ball above your feet'],
      ["ball is below my feet", 'Ball below your feet'],
      ["I have a downhill lie", 'Downhill lie'],
      ["it's an uphill lie", 'Uphill lie'],
      ["I'm in the pine straw", 'Pine straw'],
      ["I'm in thick rough", 'Thick rough'],
      ["I'm stuck behind a tree", 'Trouble shot'],
      ["how do I punch out", 'Trouble shot'],
      ["how do I hit a fade", 'Hitting a fade'],
      ["how do I hit a draw", 'Hitting a draw'],
      ["my ball is in a divot", 'Tight or bad lie'],
    ];
    for (const [q, title] of cases) {
      const a = ask(q);
      expect(a.title, q).toBe(title);
      expect(a.lines.length).toBeGreaterThan(2);
    }
  });
  it('still treats a slice complaint as a fault and putts as putts', () => {
    expect(ask('I keep slicing it').title).toBe('Fixing the slice');
    expect(ask('how do I read this downhill putt').title).toBe('Putting');
    expect(ask('ball went in the water').title).toBe('Rules help');
  });
  it('plays it safer for a high handicap', () => {
    expect(ask('thick rough', 28).lines.join(' ')).toMatch(/wedge it back/);
  });
});
