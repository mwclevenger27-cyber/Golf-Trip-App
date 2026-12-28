import { describe, it, expect } from 'vitest';
import { COURSES, ROSTER } from './courses.js';
import {
  buildScoreMap, handicapHistory, tripLeaderboard, roundLeaderboard, teamRoundScore, teamTripScore,
  courseHandicap, strokesOnHole, cardFor, playerRoundLine, played,
} from './golf.js';

// Small seeded random so the simulated trip is the same every run.
function rng(seed) { let s = seed; return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296); }

function build(seed = 7, { skipSunday = [] } = {}) {
  const r = rng(seed);
  const rounds = COURSES.map((c, i) => ({ id: `r${i + 1}`, round_no: i + 1, ...c }));
  const players = ROSTER.map((name, i) => ({ id: `p${i}`, name, team: i % 2 ? 'B' : 'A', start_index: Math.round(r() * 24 * 10) / 10 }));
  const rows = [];
  const groups = [];
  for (const rd of rounds) {
    players.forEach((p, i) => {
      groups.push({ round_id: rd.id, player_id: p.id, group_no: Math.floor(i / 4) + 1 });
      if (rd.round_no === 5 && skipSunday.includes(p.id)) return;
      rd.holes.forEach((h, hi) => {
        const bump = Math.floor(r() * 4) - (r() < 0.12 ? 1 : 0) + Math.floor(p.start_index / 9);
        rows.push({ round_id: rd.id, player_id: p.id, hole: hi + 1, strokes: Math.max(1, h.par + bump) });
      });
    });
  }
  const scoreMap = buildScoreMap(rows);
  const indexes = Object.fromEntries(players.map((p) => [p.id, handicapHistory(p, rounds, scoreMap)]));
  return { rounds, players, rows, groups, scoreMap, indexes };
}

describe('simulated five-round trip, 16 players', () => {
  const t = build();

  it('has 5 rounds x 16 players x 18 holes of scores', () => {
    expect(t.rounds).toHaveLength(5);
    expect(t.rows).toHaveLength(5 * 16 * 18);
  });

  it('never moves a handicap more than 1 stroke in a round, and one entry is never doubled', () => {
    for (const p of t.players) {
      const h = t.indexes[p.id];
      expect(h.changes).toHaveLength(5);
      for (const c of h.changes) expect(Math.abs(c.to - c.from)).toBeLessThanOrEqual(1.0001);
      // the index a round is played off is the index after the previous round
      t.rounds.forEach((r, i) => expect(h.before[r.id]).toBe(i === 0 ? h.start : h.changes[i - 1].to));
    }
  });

  it('trip leaderboard equals the sum of each round line', () => {
    const lb = tripLeaderboard(t.players, t.rounds, t.scoreMap, t.indexes, 'net');
    for (const row of lb) {
      let sum = 0, holes = 0;
      for (const r of t.rounds) {
        const l = playerRoundLine(cardFor(t.scoreMap, r.id, row.player.id), r, t.indexes[row.player.id].before[r.id]);
        sum += l.netToPar; holes += l.thru;
      }
      expect(row.toPar).toBe(sum);
      expect(row.holes).toBe(holes);
      expect(row.holes).toBe(90);
    }
    for (let i = 1; i < lb.length; i++) expect(lb[i].toPar).toBeGreaterThanOrEqual(lb[i - 1].toPar);
  });

  it('team scores add up across rounds for every format', () => {
    for (const fmt of ['aggregate', 'bestball', 'matchplay']) {
      const total = teamTripScore(fmt, t.players, t.rounds, t.groups, t.scoreMap, t.indexes);
      let a = 0, b = 0;
      for (const r of t.rounds) {
        const g = {};
        t.groups.filter((x) => x.round_id === r.id).forEach((x) => (g[x.group_no] ??= []).push(x.player_id));
        const s = teamRoundScore(fmt, t.players, r, Object.values(g), t.scoreMap, t.indexes);
        a += s.A; b += s.B;
      }
      expect(total.A).toBeCloseTo(a); expect(total.B).toBeCloseTo(b);
      if (fmt === 'matchplay') expect(total.A + total.B).toBe(5 * 4 * 18); // 4 groups x 18 holes x 1 point, 5 rounds
    }
  });

  it('best ball is never worse than the team\'s average player', () => {
    const r = t.rounds[0];
    const g = {};
    t.groups.filter((x) => x.round_id === r.id).forEach((x) => (g[x.group_no] ??= []).push(x.player_id));
    const bb = teamRoundScore('bestball', t.players, r, Object.values(g), t.scoreMap, t.indexes);
    const ag = teamRoundScore('aggregate', t.players, r, Object.values(g), t.scoreMap, t.indexes);
    expect(bb.A).toBeLessThan(ag.A / 2); // two players per side count one score each, so far lower
  });
});

describe('someone skips Sunday', () => {
  const skip = ['p3', 'p9'];
  const t = build(11, { skipSunday: skip });

  it('keeps the earlier 4 rounds, no 5th handicap change, no crash', () => {
    for (const id of skip) {
      expect(t.indexes[id].changes).toHaveLength(4);
      expect(t.indexes[id].current).toBe(t.indexes[id].changes[3].to);
    }
    const lb = tripLeaderboard(t.players, t.rounds, t.scoreMap, t.indexes, 'net');
    expect(lb.find((x) => x.player.id === 'p3').holes).toBe(72);
    const day = roundLeaderboard(t.players, t.rounds[4], t.scoreMap, t.indexes, 'net');
    expect(day.slice(-2).every((x) => x.thru === 0)).toBe(true); // non-players sink to the bottom
    for (const fmt of ['aggregate', 'bestball', 'matchplay']) {
      const g = {};
      t.groups.filter((x) => x.round_id === 'r5').forEach((x) => (g[x.group_no] ??= []).push(x.player_id));
      const s = teamRoundScore(fmt, t.players, t.rounds[4], Object.values(g), t.scoreMap, t.indexes);
      expect(Number.isFinite(s.A) && Number.isFinite(s.B)).toBe(true);
    }
  });
});

describe('course handicap and strokes', () => {
  it('gives every stroke once, on the hardest holes first, for 0 to 36', () => {
    const r = { ...COURSES[0] };
    for (let ch = 0; ch <= 36; ch++) {
      const total = r.holes.reduce((s, h) => s + strokesOnHole(ch, h.si), 0);
      expect(total).toBe(ch);
    }
  });
  it('every course has stroke indexes 1-18 exactly once', () => {
    for (const c of COURSES) expect([...c.holes.map((h) => h.si)].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });
  it('a typical 15 index gets a sensible course handicap on all five courses', () => {
    for (const c of COURSES) {
      const ch = courseHandicap(15, { ...c });
      expect(ch).toBeGreaterThanOrEqual(10); expect(ch).toBeLessThanOrEqual(22);
    }
  });
});
