// The AI Caddie's brain. Everything here runs on the phone with no signal and
// no account: a playbook built from strokes-gained research (Arccos, Shot
// Scope, Mark Broadie), PGA and Top 100 teacher advice, GOLFTEC aiming data
// and the Rules of Golf, fitted to each player's handicap, today's round and
// the trip so far.
//
// Two jobs:
//   holePlan(ctx)          the caddie's call for the shot in front of you
//   answer(question, ctx)  a reply to anything typed or said to the caddie
// Both return { title, lines: [string] }.

import { courseHandicap, strokesOnHole, played, cardFor, playerRoundLine, tripLeaderboard, toParLabel, sortRounds } from './golf.js';
import { distanceYards } from './geo.js';
import { lieAnswer } from './lies.js';

// ---------- Who is this golfer? ----------

// Five kinds of golfer. `pinMax` is the longest shot worth aiming at the flag
// instead of the middle of the green (GOLFTEC: 70s shooters 172 yds, 80s ~118,
// 90s 78, 100s 50). `risk` is how much trouble the plan is willing to flirt with.
export const TIERS = [
  { id: 'scratch', max: 2.4, label: 'scratch-level', pinMax: 170, risk: 0.8, wedge: 'GW' },
  { id: 'low', max: 9.4, label: 'low handicap', pinMax: 135, risk: 0.65, wedge: 'GW' },
  { id: 'mid', max: 17.4, label: 'mid handicap', pinMax: 105, risk: 0.45, wedge: 'PW' },
  { id: 'high', max: 26.4, label: 'higher handicap', pinMax: 75, risk: 0.3, wedge: 'PW' },
  { id: 'new', max: Infinity, label: 'still-learning', pinMax: 50, risk: 0.2, wedge: 'PW' },
];
export const tierFor = (index) => TIERS.find((t) => index <= t.max);

// Typical total distances by handicap (Arccos / Shot Scope averages for men),
// at handicaps 0, 5, 10, 15, 20 and 25. A player can type in their own.
const DIST = {
  Driver: [285, 261, 248, 236, 220, 205],
  '3-wood': [245, 236, 225, 215, 200, 185],
  Hybrid: [225, 210, 200, 190, 178, 160],
  '4-iron': [215, 203, 195, 186, 169, 151],
  '5-iron': [200, 190, 182, 172, 160, 143],
  '6-iron': [188, 177, 170, 162, 151, 137],
  '7-iron': [176, 166, 160, 154, 144, 130],
  '8-iron': [164, 155, 149, 144, 135, 121],
  '9-iron': [152, 143, 138, 132, 124, 110],
  PW: [140, 131, 125, 120, 112, 100],
  GW: [125, 117, 110, 105, 98, 88],
  SW: [105, 98, 92, 87, 80, 72],
  LW: [85, 78, 72, 68, 62, 55],
};
export const CLUBS = Object.keys(DIST);

export function clubTable(index = 15, custom = {}) {
  const i = Math.max(0, index);
  const lo = Math.min(4, Math.floor(i / 5));
  const t = Math.min(1, (i - lo * 5) / 5);
  const fade = i > 25 ? Math.max(0.75, 1 - (i - 25) * 0.012) : 1;
  return CLUBS
    .filter((c) => !(c === '4-iron' && i >= 15 && !custom[c]))
    .map((club) => {
      const row = DIST[club];
      const typical = Math.round((i >= 25 ? row[5] * fade : row[lo] + (row[lo + 1] - row[lo]) * t));
      const mine = Number(custom[club]);
      return { club, yards: mine > 0 ? mine : typical, mine: mine > 0 };
    })
    .filter((c) => c.yards > 0);
}

// Club for a distance. Most amateur misses come up short (80 to 90% of them),
// so everyone above a low handicap gets the club that reaches the number,
// never the one that needs a perfect strike.
export function pickClub(yards, clubs, tier) {
  const sorted = [...clubs].sort((a, b) => a.yards - b.yards);
  const slack = tier && (tier.id === 'scratch' || tier.id === 'low') ? 4 : 0;
  const fit = sorted.find((c) => c.yards + slack >= yards);
  if (!fit) return { ...sorted[sorted.length - 1], short: yards - sorted[sorted.length - 1].yards };
  const gap = fit.yards - yards;
  const less = sorted[sorted.indexOf(fit) - 1];
  return { ...fit, smooth: gap >= 8 && less, less };
}

// Longest club that stays short of a spot.
function clubShortOf(yards, clubs) {
  return [...clubs].sort((a, b) => b.yards - a.yards).find((c) => c.yards <= yards && c.club !== 'Driver');
}

// ---------- How are they playing? ----------

// Today's round, judged against their own handicap: net par on every hole
// means playing exactly to their number.
export function formToday(card, round, courseHcp) {
  const holes = [];
  card.forEach((s, i) => {
    if (!played(s)) return;
    const h = round.holes[i];
    const pops = strokesOnHole(courseHcp, h.si);
    holes.push({ i, s, par: h.par, net: s - pops - h.par, gross: s - h.par });
  });
  const sum = (arr, k) => arr.reduce((a, x) => a + x[k], 0);
  const last3 = holes.slice(-3);
  const last4 = holes.slice(-4);
  const thru = holes.length;
  const netToPar = sum(holes, 'net');
  const birdies = holes.filter((x) => x.gross < 0).length;
  const blowups = holes.filter((x) => x.net >= 2).length;
  const recentBlowups = last4.filter((x) => x.net >= 2).length;
  let mood = 'steady';
  if (thru < 3) mood = 'early';
  else if (netToPar <= -2 || (sum(last3, 'net') <= -2)) mood = 'hot';
  else if (netToPar >= 5 || recentBlowups >= 2) mood = 'cold';
  const last = holes[holes.length - 1];
  return { thru, netToPar, grossToPar: sum(holes, 'gross'), birdies, blowups, mood, last, streak: last3 };
}

// The trip so far: finished rounds, how they went, and where they stand.
export function formTrip(player, trip, roundId) {
  const done = [];
  for (const r of sortRounds(trip.rounds)) {
    if (r.id === roundId) continue;
    const card = cardFor(trip.scoreMap, r.id, player.id);
    if (!card.every(played)) continue;
    const line = playerRoundLine(card, r, trip.indexes[player.id]?.before[r.id] ?? 0);
    done.push({ name: r.name, net: line.netToPar, gross: line.gross });
  }
  const board = tripLeaderboard(trip.players, trip.rounds, trip.scoreMap, trip.indexes, 'net');
  const started = board.filter((b) => b.holes > 0);
  const rank = started.findIndex((b) => b.player.id === player.id) + 1;
  const idx = trip.indexes[player.id];
  return {
    rounds: done,
    avgNet: done.length ? done.reduce((a, d) => a + d.net, 0) / done.length : null,
    rank: rank || null,
    of: started.length,
    leaderGap: rank > 1 ? started[rank - 1].toPar - started[0].toPar : 0,
    moved: idx ? Math.round((idx.current - idx.start) * 10) / 10 : 0,
  };
}

// ---------- Putting and short-game numbers ----------

// Chance of holing a putt by length (feet) and handicap (Shot Scope).
const MAKE = [
  [3, [98, 96, 96, 93, 90, 88]],
  [6, [76, 67, 65, 59, 55, 48]],
  [9, [49, 44, 39, 36, 33, 30]],
  [12, [34, 34, 26, 22, 18, 17]],
  [18, [19, 19, 18, 16, 14, 12]],
  [24, [12, 13, 10, 9, 7, 6]],
  [30, [7, 7, 7, 7, 5, 4]],
  [999, [4, 3, 3, 2, 2, 2]],
];
export function makeChance(feet, index) {
  const col = Math.max(0, Math.min(5, Math.round(Math.max(0, index) / 5)));
  return (MAKE.find(([ft]) => feet <= ft) || MAKE[MAKE.length - 1])[1][col];
}
// Three-putt odds from 35 to 40 feet: scratch 25%, 5 hcp 34%, 10 hcp 39%, 15 hcp 44%, 20 hcp ~50%.
export function threePuttLong(index) {
  return Math.round(Math.min(55, 25 + Math.max(0, index) * 1.25));
}

// ---------- Context: everything the caddie knows right now ----------

// A tee-to-green distance far outside what the par allows means the mapped tee spot is wrong; don't print it.
const LEN_RANGE = { 3: [80, 250], 4: [230, 500], 5: [400, 650] };
const lenFits = (par, len) => Boolean(len) && len >= (LEN_RANGE[par]?.[0] ?? 0) && len <= (LEN_RANGE[par]?.[1] ?? 9999);

export function buildContext({ trip, round, holeIdx, player, shot, pos, custom }) {
  const index = trip.indexes[player.id]?.before[round.id] ?? Number(player.start_index) ?? 15;
  const tier = tierFor(index);
  const ch = courseHandicap(index, round);
  const h = round.holes[holeIdx];
  const card = cardFor(trip.scoreMap, round.id, player.id);
  const holeLen = h.tee && h.green ? Math.round(distanceYards(h.tee, h.green)) : null;
  const toGreen = shot?.middle ?? null;
  let spot = 'none';
  if (toGreen != null) {
    if (toGreen <= 12) spot = 'green';
    else if (toGreen <= 45) spot = 'short';
    else if (holeLen && toGreen >= holeLen - 30) spot = 'tee';
    else spot = 'fairway';
  } else if (pos && h.green) {
    spot = 'away';
  }
  const form = formToday(card, round, ch);
  const pops = strokesOnHole(ch, h.si);
  const risk = Math.max(0.1, Math.min(0.9,
    tier.risk + (form.mood === 'hot' ? 0.08 : 0) - (form.mood === 'cold' ? 0.15 : 0)));
  return {
    name: player.name.split(' ')[0],
    index, tier, ch, pops, risk,
    clubs: clubTable(index, custom),
    hole: { no: holeIdx + 1, par: h.par, si: h.si, len: holeLen, lenOk: lenFits(h.par, holeLen), hazards: h.hz?.length || 0 },
    shot, toGreen, spot,
    scoreHere: card[holeIdx],
    form,
    trip: formTrip(player, trip, round.id),
    roundName: round.name,
  };
}

// ---------- Helpers for wording ----------

const yds = (n) => `${Math.round(n)} yds`;
const sideWord = (s) => (s === 'L' ? 'left' : s === 'R' ? 'right' : '');
const other = (s) => (s === 'L' ? 'right' : s === 'R' ? 'left' : '');
const hzName = (hz) => (hz.kind === 'water' ? 'water' : 'bunker');
const isLow = (ctx) => ctx.tier.id === 'scratch' || ctx.tier.id === 'low';
const isHigh = (ctx) => ctx.tier.id === 'high' || ctx.tier.id === 'new';
const club = (ctx, name) => ctx.clubs.find((c) => c.club === name);
const longestFairway = (ctx) => (isHigh(ctx) ? club(ctx, 'Hybrid') : club(ctx, '3-wood')) || ctx.clubs[1];
const target = (ctx) => (ctx.shot?.plays ?? ctx.toGreen);

function clubLine(ctx, yards) {
  const pick = pickClub(yards, ctx.clubs, ctx.tier);
  if (pick.short > 0) return `${pick.club} won't quite get there (about ${yds(pick.short)} short), so pick the spot you'd like to hit your next shot from.`;
  const why = ctx.shot?.plays && Math.abs(ctx.shot.plays - ctx.toGreen) >= 3
    ? ` It's ${ctx.toGreen} to the middle but plays ${ctx.shot.plays}${ctx.shot.elevFt ? ` (${Math.abs(ctx.shot.elevFt)} ft ${ctx.shot.elevFt > 0 ? 'uphill' : 'downhill'})` : ''}${ctx.shot.windAdj ? `, wind ${ctx.shot.windAdj > 0 ? '+' : ''}${ctx.shot.windAdj}` : ''}.`
    : '';
  const mine = pick.mine ? '' : ' (typical for your handicap)';
  const smooth = pick.smooth ? ` Between clubs: take the ${pick.club} and make a smooth swing rather than forcing the ${pick.less.club}.` : '';
  return `${pick.club}: your ${pick.club} goes about ${pick.yards}${mine}.${why}${smooth}`;
}

function moodLine(ctx) {
  const f = ctx.form;
  if (f.mood === 'hot') return `You're ${toParLabel(f.netToPar)} net through ${f.thru}, playing better than your handicap. Same routine, same targets. Don't start protecting it and don't start forcing it either.`;
  if (f.mood === 'cold') {
    return isHigh(ctx)
      ? `Rough stretch, it happens to everyone. Take one slow breath and reset. This hole the only goal is to keep the ball in play and walk off with a ${ctx.hole.par + 1} or better. No hero shots.`
      : `A couple of loose holes. Doubles are what cost you, not missed birdies, so play the next two holes to the fat part of every fairway and green and let a few pars settle you down.`;
  }
  return null;
}

function popsLine(ctx) {
  if (ctx.pops >= 2) return `You get ${ctx.pops} strokes here, so a double bogey is net par. Play it as a three-shot par ${ctx.hole.par}${ctx.hole.par === 3 ? ' (two to the green is fine)' : ''}.`;
  if (ctx.pops === 1) return `You get a stroke here, so bogey is net par. That makes the safe play the right play.`;
  if (ctx.pops < 0) return `You give a stroke back on this hole, so par is net bogey. Look for a birdie chance if the shot sets up.`;
  return null;
}

function hazardsInZone(ctx, from, to) {
  return (ctx.shot?.hazards || []).filter((hz) => hz.reach <= to && hz.carry >= from);
}

// ---------- The caddie's call ----------

export function holePlan(ctx) {
  const { hole } = ctx;
  const lines = [];
  let title;

  if (ctx.scoreHere != null && ctx.spot !== 'green' && ctx.spot !== 'short') {
    const d = ctx.scoreHere - hole.par;
    title = `Hole ${hole.no} done`;
    lines.push(d < 0 ? 'Great hole. Enjoy it for ten steps, then forget it.' : d === 0 ? 'Solid par. Keep stacking them.' : d === 1 ? 'Bogey is fine. One swing at a time on the next.' : 'Shake it off. One hole never ruins a round, chasing it does.');
    lines.push('Flip to the next hole for its plan.');
    return { title, lines };
  }

  if (ctx.spot === 'tee' && hole.par >= 4) title = `Tee shot · par ${hole.par}`;
  else if (ctx.spot === 'tee') title = `Par 3 · ${target(ctx)} yds`;
  else if (ctx.spot === 'fairway') title = `${ctx.toGreen} to the middle`;
  else if (ctx.spot === 'short') title = 'Around the green';
  else if (ctx.spot === 'green') title = 'On the green';
  else title = `Par ${hole.par}${hole.lenOk ? ` · ${hole.len} yds` : ''}`;

  if (ctx.spot === 'tee' && hole.par >= 4) lines.push(...teePlan(ctx));
  else if (ctx.spot === 'tee' || ctx.spot === 'fairway') lines.push(...approachPlan(ctx));
  else if (ctx.spot === 'short') lines.push(...shortGamePlan(ctx));
  else if (ctx.spot === 'green') lines.push(...puttingPlan(ctx));
  else lines.push(...generalPlan(ctx));

  const m = moodLine(ctx);
  if (m) lines.push(m);
  return { title, lines };
}

function generalPlan(ctx) {
  const { hole } = ctx;
  const out = [];
  if (hole.par === 3) {
    out.push(isHigh(ctx)
      ? 'Par 3: take enough club to reach the back half of the green and aim at the middle. A bogey from the middle beats a double from the bunker.'
      : `Par 3: aim at the flag only if it's inside ${ctx.tier.pinMax} yds and not tucked by trouble; otherwise middle of the green.`);
  } else if (hole.par === 5) {
    out.push(isLow(ctx)
      ? 'Par 5: hit driver. If your second can reach without carrying water, go for it; otherwise lay up to your favorite full wedge.'
      : 'Par 5: think three good shots. Driver, then a club you hit straight (not the 3-wood off the deck), leaving a full wedge in.');
  } else {
    out.push(hole.len && hole.len < 330 && isLow(ctx)
      ? 'Short par 4: driver is in play if the miss is safe. Short of the green beats a full wedge from the fairway for most players.'
      : 'Par 4: driver unless there is trouble right where your drive lands. Rough costs you about a third of a stroke, water costs a whole one.');
  }
  if (hole.si <= 4) out.push(`This is one of the hardest holes on the course (handicap ${hole.si}). Bogey is a good score for most of the field.`);
  if (hole.si >= 15) out.push(`One of the easier holes (handicap ${hole.si}). A good spot to make a par or better.`);
  if (hole.hazards) out.push(`${hole.hazards === 1 ? 'Water or sand' : `${hole.hazards} spots of water and sand`} along this hole. Exact carries show up once you're standing on it.`);
  return out;
}

function teePlan(ctx) {
  const out = [];
  const drv = club(ctx, 'Driver');
  const toG = ctx.toGreen;
  // Side trouble matters where the drive lands; trouble across the fairway
  // matters anywhere the ball has to fly over it.
  const zone = (ctx.shot?.hazards || []).filter((hz) => hz.reach <= drv.yards + 15 && (hz.side ? hz.carry >= drv.yards - 40 : hz.carry >= 60));
  const water = zone.filter((z) => z.kind === 'water');

  // Drivable or short par 4
  if (ctx.hole.par === 4 && toG <= drv.yards + 25) {
    const wedge = club(ctx, ctx.tier.wedge);
    if (isLow(ctx) && ctx.risk >= 0.6 && !water.some((w) => w.carry >= toG - 40)) {
      out.push(`Short par 4 at ${toG}. Driver gets you at or near the green, and a chip from there is easier than a full wedge. Go for it.`);
    } else {
      const lay = clubShortOf(toG - wedge.yards, ctx.clubs) || club(ctx, '7-iron');
      out.push(`Short par 4. Hit ${lay.club} (${lay.yards}) to leave about ${toG - lay.yards} yds, a full ${wedge.club} you know the distance of. Driver brings trouble in for no real gain.`);
    }
    return out;
  }

  if (!zone.length) {
    out.push(`Driver. Nothing in your landing zone, so swing freely. More distance means a shorter club in, and that's worth more than the fairway.`);
    const side = (ctx.shot?.hazards || []).find((hz) => hz.side && hz.reach < drv.yards + 40);
    if (side) out.push(`There's ${hzName(side)} ${sideWord(side.side)} further on, so start it down the ${other(side.side)} half.`);
    return out;
  }

  for (const hz of zone.slice(0, 2)) {
    const carryClub = drv.yards * 0.93; // carry is a bit less than total
    const margin = isLow(ctx) ? 12 : 25;
    if (hz.side) {
      out.push(`${hz.kind === 'water' ? 'Water' : 'Bunker'} ${sideWord(hz.side)} from ${hz.reach} to ${hz.carry}. Aim at the ${other(hz.side)} edge of the fairway${isHigh(ctx) ? ', even the first cut of rough' : ''}. Missing in the ${other(hz.side)} rough costs a fraction of a shot; the ${hzName(hz)} costs ${hz.kind === 'water' ? 'a full stroke plus distance' : 'most of a stroke'}.`);
    } else if (carryClub >= hz.carry + margin && ctx.risk >= 0.3) {
      out.push(`${hz.kind === 'water' ? 'Water' : 'Bunker'} across the fairway, ${hz.carry} to carry. Your driver carries it with room. Make a confident swing.`);
    } else {
      const lay = clubShortOf(hz.reach - 10, ctx.clubs);
      out.push(lay
        ? `${hz.kind === 'water' ? 'Water' : 'Bunker'} across the fairway at ${hz.reach} to ${hz.carry}. Too close to call with driver, so hit ${lay.club} (${lay.yards}) to stay short of it.`
        : `${hz.kind === 'water' ? 'Water' : 'Bunker'} across the fairway at ${hz.reach}. Hit something you'll keep short of it.`);
    }
  }
  if (isHigh(ctx) && water.length) out.push("Tee it on the side of the box nearest the trouble and aim away from it. It opens up the fairway.");
  return out;
}

function approachPlan(ctx) {
  const out = [];
  const t = target(ctx);
  const par5Second = ctx.hole.par === 5 && ctx.spot === 'fairway' && ctx.toGreen > 200;
  const longest = longestFairway(ctx);

  if (par5Second || t > (longest?.yards ?? 230) + 10) {
    const canReach = t <= (club(ctx, '3-wood')?.yards ?? 0) + 8;
    const frontWater = (ctx.shot?.hazards || []).some((hz) => hz.kind === 'water' && hz.carry >= t - 40);
    if (canReach && isLow(ctx) && (!frontWater || ctx.risk >= 0.75)) {
      out.push(`You can get home. 3-wood at the fat part of the green. Short and on the correct side is fine, you'll have a simple chip.`);
      return out;
    }
    const wedge = club(ctx, ctx.tier.wedge);
    const leave = isHigh(ctx) ? 100 : wedge.yards;
    const want = t - leave;
    const pick = isHigh(ctx)
      ? clubShortOf(Math.min(want, club(ctx, 'Hybrid')?.yards ?? want), ctx.clubs)
      : clubShortOf(want + 5, ctx.clubs);
    out.push(pick
      ? `Lay up. ${pick.club} (${pick.yards}) leaves about ${Math.max(30, t - pick.yards)} yds${isHigh(ctx) ? '' : `, a full ${wedge.club}`}. ${isHigh(ctx) ? "Use a club you hit straight. The 3-wood off the fairway is the lowest-percentage shot in most bags." : 'A full swing is easier to control than a half one.'}`
      : 'Lay up to a spot with a flat lie and a clear look at the green.');
    const lz = hazardsInZone(ctx, (pick?.yards ?? 150) - 25, (pick?.yards ?? 150) + 10);
    if (lz.length) out.push(`Watch the ${hzName(lz[0])} ${sideWord(lz[0].side) || 'across'} at ${lz[0].reach} to ${lz[0].carry} on the layup.`);
    return out;
  }

  out.push(clubLine(ctx, t + (isLow(ctx) ? 0 : 3)));
  const shortWater = (ctx.shot?.hazards || []).find((hz) => hz.kind === 'water' && hz.carry >= t - 35 && !hz.side);
  const sideTrouble = (ctx.shot?.hazards || []).find((hz) => hz.side && hz.carry >= t - 30);
  const pinMax = ctx.tier.pinMax * (ctx.risk >= ctx.tier.risk ? 1 : 0.85);

  if (t <= pinMax && !shortWater) out.push(`At ${t} you're inside your range to aim at the flag. Pick a spot on the green just behind it.`);
  else out.push(`Aim at the middle of the green${ctx.shot?.back ? ` (front ${ctx.shot.front}, back ${ctx.shot.back})` : ''}. From ${t}, your misses spread about ${isHigh(ctx) ? 45 : isLow(ctx) ? 30 : 38} yds wide, so the middle keeps them on the grass.`);

  if (shortWater) out.push(`Water short (${shortWater.carry} to carry). Take one more club. Long is a chip, short is a penalty.`);
  else if (!isLow(ctx)) out.push('Most of your misses will be short, so if in doubt, take more club.');
  if (sideTrouble) out.push(`${hzName(sideTrouble) === 'water' ? 'Water' : 'Bunker'} on the ${sideWord(sideTrouble.side)}. Favor the ${other(sideTrouble.side)} side of the green.`);
  if (ctx.shot?.wind && Math.abs(ctx.shot.wind.head) >= 8) out.push(ctx.shot.wind.head > 0 ? 'Into the wind: take more club and swing easier. Swinging harder adds spin and the ball balloons.' : 'Downwind: the ball will land softer and roll more, so pick a spot short of the flag.');
  return out;
}

function shortGamePlan(ctx) {
  const out = [];
  out.push(isHigh(ctx)
    ? `${ctx.toGreen} to the middle. Putt it if the grass is short and smooth between you and the green. If not, chip with an 8 or 9-iron: land it just onto the green and let it roll like a putt.`
    : `${ctx.toGreen} to the middle. Use the least loft that lands it on the green and gets it rolling. Lob wedge only if you have no green to work with.`);
  out.push(isHigh(ctx)
    ? 'Goal: anywhere on the green. Two putts from there beats a chunked flop shot every time.'
    : `Goal: inside 6 ft. From there you make about ${makeChance(6, ctx.index)}% of putts; from 12 ft it drops to about ${makeChance(12, ctx.index)}%.`);
  out.push('Setup: ball back of center, weight and hands slightly forward, quiet wrists, and turn your chest through the shot.');
  return out;
}

function puttingPlan(ctx) {
  return [
    'Tap Green read to see the slope arrows and the break for your putt.',
    `Lag putts: pace first. Picture a 3 ft circle around the hole. From 35 to 40 ft a ${ctx.tier.label} golfer three-putts about ${threePuttLong(ctx.index)}% of the time, and most of those leave the first one short.`,
    'Inside 8 ft: pick a line, commit, and roll it firmly enough to finish 12 to 18 inches past.',
    'Myrtle Beach greens are Bermuda grass. They break a little less than they look and the grain pulls putts toward the setting sun (west). Shiny grass means downgrain and faster; dull means into the grain and slower.',
  ];
}

// ---------- Talking to the caddie ----------

const has = (q, words) => words.some((w) => (w.includes(' ') ? q.includes(w) : new RegExp(`\\b${w}`).test(q)));

export function parseYards(q) {
  const m = q.match(/(\d{2,3})\s*(ft|feet|foot|yds?|yards?|y)?\b/);
  if (!m || /^f/.test(m[2] || '')) return null;
  const n = Number(m[1]);
  return n >= 20 && n <= 320 ? n : null;
}
export function parseFeet(q) {
  const m = q.match(/(\d{1,2})\s*(?:ft|feet|foot|footer)\b/);
  return m ? Number(m[1]) : null;
}

export const SUGGESTIONS = [
  "What's the play here?",
  'What club?',
  'How do I read this putt?',
  'Bunker shot help',
  'I keep slicing it',
  'How am I doing?',
  'I just made a triple',
  'Ball went in the water',
];

// Short follow-ups in a conversation ("what about 160?", "say that again",
// "thanks") resolved against what was just said. Returns
// { ask: rewritten question } | { repeat: true } | { end: true } | null.
export function followUp(question, last) {
  const q = ` ${question.toLowerCase().replace(/[’']/g, '').replace(/[.,!?]/g, ' ')} `.replace(/\s+/g, ' ');
  if (has(q, ['thanks', 'thank you', 'thats all', 'that is all', 'im good', 'goodbye', 'bye', 'stop listening', 'were done', 'all set', 'nevermind', 'never mind'])) return { end: true };
  if (last && has(q, ['say that again', 'repeat', 'again', 'what was that', 'come again', 'pardon'])) return { repeat: true };
  const words = q.trim().split(' ').length;
  const n = parseYards(q);
  const ft = parseFeet(q);
  const lead = has(q, ['what about', 'how about', 'and from', 'and if', 'what if', 'ok and', 'and']);
  if (last && words <= 7 && (lead || words <= 3)) {
    if (ft && last.topic === 'Putting') return { ask: `${ft} foot putt` };
    if (n && !ft) return { ask: `what club from ${n}` };
  }
  return null;
}

export function answer(question, ctx) {
  const q = ` ${question.toLowerCase().replace(/[’']/g, '')} `;
  const n = parseYards(q);
  const ft = parseFeet(q);
  const reply = (title, lines) => ({ title, lines: lines.filter(Boolean) });

  // Rules first, since "water" also appears in strategy questions.
  if (has(q, ['in the water', 'went in', 'penalty', 'red stake', 'yellow stake', 'drop', 'unplayable', 'out of bounds', 'ob ', 'lost ball', 'lost my ball', 'cart path', 'casual water', 'embedded', 'plugged', 'rule'])) {
    return reply('Rules help', rulesAnswer(q));
  }

  if (has(q, ['putt', 'read ', 'reading', 'break', 'green speed', 'lag', '3 putt', 'three putt', 'yips', 'grain'])) {
    return reply('Putting', [
      ...puttingPlan(ctx),
      ft ? `From ${ft} ft you make about ${makeChance(ft, ctx.index)}% at your level, so ${ft > 15 ? 'the real goal is a tap-in second putt' : 'give it a real chance at the hole'}.` : null,
      'Read it from the low side, the side the ball will break toward. It shows the slope best.',
    ]);
  }

  const tough = lieAnswer(q, ctx);
  if (tough) return tough;

  if (has(q, ['bunker', 'sand', 'trap', 'beach'])) {
    const fairway = has(q, ['fairway bunker', 'fairway sand', 'long bunker']) || (ctx.toGreen && ctx.toGreen > 50);
    return reply(fairway ? 'Fairway bunker' : 'Greenside bunker', fairway ? [
      'First job is getting out. Take enough loft to clear the lip, even if that means a shorter club than the distance needs.',
      'Ball slightly back of center, dig your feet in a little, grip down an inch, and hit the ball first. Think "pick it clean".',
      isHigh(ctx) ? 'If the lip is high, a wedge back to the fairway is the right play. The bunker is a one-shot penalty; a second shot in it is two.' : 'Club up one, swing at 80%. Quiet lower body.',
    ] : [
      'Open the clubface a little before you take your grip, aim your feet slightly left (for a righty), and dig your feet in.',
      'Ball forward of center. Look at a spot about 2 inches behind the ball and splash the sand there. You never touch the ball.',
      'Swing through to a full finish. Slowing down is the number 1 reason balls stay in the bunker.',
      isHigh(ctx) ? 'Goal is anywhere on the green. If the lip is big, aim out the low side even if it is away from the flag.' : 'Distance comes from the length of your swing, not how hard you hit it. Longer swing for longer shots.',
    ]);
  }

  if (has(q, ['chip', 'pitch', 'flop', 'around the green', 'short game', 'up and down', 'fringe'])) {
    return reply('Short game', [...shortGamePlan({ ...ctx, toGreen: n || ctx.toGreen || 20 }),
      `A ${ctx.tier.label} golfer gets up and down about ${isLow(ctx) ? 50 : isHigh(ctx) ? 20 : 35}% of the time, so a sure two-putt is a win.`]);
  }

  const fault = faultAnswer(q, ctx);
  if (fault) return fault;

  if (has(q, ['nervous', 'pressure', 'mad', 'angry', 'frustrat', 'pep', 'sucks', 'mental', 'confiden', 'triple', 'double', 'quadruple', 'snowman', 'terrible', 'awful', 'trash', 'garbage', 'blow up', 'blew up', 'tilt'])) {
    return reply('Reset', mentalAnswer(q, ctx));
  }

  if (has(q, ['how am i', 'how im doing', 'am i doing', 'we doing', 'standing', 'leaderboard', 'rank', 'my score', 'where am i'])) {
    return reply('Your trip', statusAnswer(ctx));
  }

  if (has(q, ['stroke', 'handicap', 'pop', 'dots', 'net'])) {
    return reply('Your strokes', [
      `You're playing off ${ctx.index.toFixed(1)} today, a course handicap of ${ctx.ch} here.`,
      popsLine(ctx) || "You don't get a stroke on this hole, so par is net par.",
      'The strokes go on the hardest holes first (handicap 1 is the hardest). Your dots show next to your name on the Score tab.',
    ]);
  }

  if (has(q, ['wind', 'breez', 'gust'])) {
    const w = ctx.shot?.wind;
    return reply('Wind', [
      w ? `Right now: ${w.label}${ctx.shot.windAdj ? `, worth about ${Math.abs(ctx.shot.windAdj)} yds on this shot` : ''}.` : 'Turn on GPS and I can show the live wind for this hole.',
      'Into the wind: about 1 yd more per mph. Downwind: about half a yard less per mph.',
      'Into it, take more club and swing easier. Hard swings spin the ball up into the wind. Crosswind: aim upwind and let it ride.',
    ]);
  }

  if (has(q, ['cold', 'hot ', 'rain', 'wet', 'temperature', 'humid'])) {
    return reply('Weather', [
      'The ball flies about 2 to 3 yds shorter for every 10 degrees colder (driver distance).',
      'Wet: grip down slightly and play for less roll. Wet sand is firmer, so use less open face in bunkers.',
      'Rain or cold, keep your hands dry and warm between shots. A towel on the cart and one in the bag.',
    ]);
  }

  if (has(q, ['driver', 'tee shot', 'lay up', 'layup', 'go for it', 'reach', '3 wood', '3wood', 'three wood', 'off the tee', 'hybrid off'])) {
    if (ctx.spot === 'tee' || has(q, ['driver', 'tee shot', 'off the tee'])) {
      const plan = ctx.toGreen ? teePlan(ctx) : generalPlan(ctx).slice(0, 1);
      return reply('Off the tee', [...plan,
        'The data says driver beats 3-wood for nearly everyone: about +20 yds, and fairway percentage is almost the same (47% vs 45% for a 25 handicap).']);
    }
    return reply('Go or lay up', approachPlan({ ...ctx, toGreen: n || ctx.toGreen || 230, shot: n ? null : ctx.shot }));
  }

  if (has(q, ['club', 'how far', 'what iron', 'which iron', 'what should i hit', 'what do i hit', 'yards', 'yds']) || n) {
    const d = n || target(ctx);
    if (!d) return reply('Club', ['Tell me the distance, like "what club from 145", or turn on GPS and I\'ll use your yardage.', myBag(ctx)]);
    return reply(`${d} yds`, [clubLine({ ...ctx, shot: n ? null : ctx.shot, toGreen: d }, d + (isLow(ctx) ? 0 : 3)),
      d <= ctx.tier.pinMax ? 'Inside your range to aim at the flag if it is not tucked by trouble.' : 'Aim at the middle of the green from this far.']);
  }

  if (has(q, ['aim', 'target', 'pin', 'flag', 'where should', 'which side'])) {
    return reply('Where to aim', [
      ctx.toGreen ? (target(ctx) <= ctx.tier.pinMax ? `From ${target(ctx)}, go at the flag.` : `From ${target(ctx)}, aim at the middle of the green.`) : null,
      `For your game, aim at the flag only from inside about ${ctx.tier.pinMax} yds. Further out, the middle of the green saves strokes even when the flag is right there.`,
      'If there is trouble on one side, aim at the middle of the safe half. Your miss should end up where the next shot is easy.',
    ]);
  }

  if (has(q, ['par 5', 'par five'])) return reply('Par 5s', generalPlan({ ...ctx, hole: { ...ctx.hole, par: 5 }, spot: 'none' }).slice(0, 1));
  if (has(q, ['par 3', 'par three'])) return reply('Par 3s', generalPlan({ ...ctx, hole: { ...ctx.hole, par: 3 }, spot: 'none' }).slice(0, 1));
  if (has(q, ['distance', 'bag', 'my clubs'])) return reply('Your bag', [myBag(ctx)]);
  if (has(q, ['warm up', 'warmup', 'range', 'before the round', 'first tee'])) {
    return reply('Before you tee off', [
      'Spend most of the warm-up on putting: 5 minutes of long lag putts to learn the speed, then a few 3 footers so you see some go in.',
      'On the range, hit a few wedges, a few mid irons, and the club you will hit off the first tee. Finish with that one.',
      'First tee: pick a club you trust and a wide target. A bogey start is fine.',
    ]);
  }
  if (has(q, ['tired', 'hungover', 'hangover', 'exhausted', 'legs'])) {
    return reply('Running on fumes', [
      'Tired players swing faster and shorter. Slow the takeaway down and finish your swing.',
      'Drink water every couple of holes and eat something at the turn. Most late-round blowups start around hole 13 or 14.',
      'Take one more club and swing at 80%. Easy speed goes straighter than tired, forced speed.',
    ]);
  }

  if (has(q, ['hi', 'hey', 'hello', 'help', 'what can you'])) {
    return reply(`Hey ${ctx.name}`, [
      "I'm your caddie for the trip. Ask me anything during the round, typed or out loud.",
      'Try: "what club from 150", "driver or lay up", "how do I read this putt", "I keep hooking it", "ball went in the water", "ball above my feet", "in pine straw", "behind a tree", or "how am I doing".',
      `I play you as a ${ctx.tier.label} golfer (index ${ctx.index.toFixed(1)}, course handicap ${ctx.ch}), and I adjust to how today is going.`,
    ]);
  }

  // Default: the plan for right here.
  return holePlan(ctx);
}

function myBag(ctx) {
  return `Your numbers: ${ctx.clubs.map((c) => `${c.club} ${c.yards}`).join(', ')}.`;
}

function rulesAnswer(q) {
  if (has(q, ['out of bounds', 'ob ', 'lost'])) return [
    'Out of bounds (white stakes) or lost: the official rule is stroke and distance. Replay from where you hit it, adding 1 stroke.',
    'Most casual groups use the local rule instead: drop near where it went out or was lost, in the fairway edge no closer to the hole, for 2 strokes. Agree on it before the round.',
    'If you think it might be lost or OB, hit a provisional ball before walking forward. It saves a long walk back.',
  ];
  if (has(q, ['unplayable'])) return [
    'Unplayable (1 stroke, anywhere except in a penalty area): 1) replay from where you last hit, 2) drop within 2 club lengths, no closer to the hole, or 3) go back as far as you like keeping the spot between you and the flag.',
    'In a bunker you can do the same, but options 2 and 3 keep you in the bunker. For 2 strokes you can drop back outside it on the line from the flag.',
  ];
  if (has(q, ['cart path', 'casual water', 'puddle', 'sprinkler', 'ground under repair'])) return [
    'Free relief from cart paths, puddles and ground under repair. Find the nearest spot where it no longer interferes, no closer to the hole, and drop within 1 club length of it.',
    'Nearest point is not always the better side. Check before you pick the ball up.',
  ];
  if (has(q, ['embedded', 'plugged'])) return ['Plugged in its own pitch mark anywhere except sand: free relief. Drop within 1 club length right behind where it was, no closer to the hole.'];
  return [
    'Red stakes or lines (most water): 1 stroke. Drop within 2 club lengths of where it last crossed into the hazard, no closer to the hole. Or go back on the line from the flag through that spot as far as you want. Or replay from where you hit it.',
    'Yellow stakes: same, but no 2 club-length drop beside it. Go back on the line, or replay.',
    'You can also play it as it lies if you can reach it. You may ground your club in a penalty area now.',
    'Strategy: drop where you get a full swing from a good lie. One bad shot costs 1 stroke; a rushed hero shot costs 2.',
  ];
}

function faultAnswer(q, ctx) {
  const tips = [];
  let title = '';
  if (has(q, ['slice', 'slicing', 'fade', 'banana', 'going right', 'went right', 'miss right'])) {
    title = 'Fixing the slice';
    tips.push('Quick fix on the course: tee it up a bit higher, ball just inside your front heel, and close your stance slightly (back foot pulled away from the line).',
      'Strengthen your grip: turn both hands slightly away from the target until you see 2 to 3 knuckles on your lead hand.',
      'Feel like your back elbow stays close to your side coming down and swing out toward right field (for a righty).',
      'Until it is fixed, aim down the left side and let it curve back. Play the shot you have today.');
  } else if (has(q, ['hook', 'hooking', 'draw too much', 'going left', 'went left', 'miss left', 'pull'])) {
    title = 'Stopping the hook';
    tips.push('Weaken your grip a touch: lead hand turned toward the target so you see 2 knuckles, not 3 or 4.',
      'Keep your body turning through the ball. Hooks usually happen when the hips stop and the hands flip.',
      'Hold your finish facing the target. Until it settles, aim down the right side.');
  } else if (has(q, ['top', 'topping', 'thin', 'skull', 'blade', 'bladed'])) {
    title = 'Stop topping it';
    tips.push('Usually you are lifting up through impact. Keep your chest over the ball and feel like you stay down until it is gone.',
      'For irons: ball in the middle, 60 to 70% of your weight on the front foot at impact, hit down so the divot starts after the ball.',
      'Woods: it is fine to sweep it, just keep your head behind the ball.');
  } else if (has(q, ['fat', 'chunk', 'heavy', 'divot before', 'ground first'])) {
    title = 'Stop hitting it fat';
    tips.push('Shift your weight to the front foot on the way down. Feel your chest moving toward the target before your arms swing.',
      'Move the ball back half a ball and press your hands slightly forward at address.',
      'Check it with a practice swing: the divot should start at or just ahead of where the ball would be.');
  } else if (has(q, ['shank', 'hosel', 'socket'])) {
    title = 'Shanks';
    tips.push('Stand a little further from the ball and keep your weight toward your heels, not your toes.',
      'Feel like you swing the club around your body, not out at the ball. Keep the clubface square and slightly closed through impact.',
      'Calm down, it is usually one bad move. Take a breath and make a slower, shorter swing for a few holes.');
  } else if (has(q, ['short off the tee', 'no distance', 'weak', 'more distance', 'hit it far'])) {
    title = 'More distance';
    tips.push('Tee it higher and play it off your front heel. Hit up on it.',
      'Make a full shoulder turn and finish your swing. Most lost distance is from a short, quick backswing.',
      'Choke down an inch for control if it is going everywhere. A straight 220 beats a crooked 250.');
  } else if (has(q, ['sky', 'pop up', 'popped up', 'skied'])) {
    title = 'Popping it up';
    tips.push('Tee it a little lower and widen your stance. Keep your back shoulder from dropping coming down.',
      'Feel a shallower swing, sweeping the ball rather than chopping down on it.');
  } else if (has(q, ['swing tip', 'swing thought', 'swing advice', 'tempo'])) {
    title = 'One swing thought';
    tips.push('Pick one thought only, never three. A good one is: smooth back, full finish, hold it.',
      'Tempo: count "one" on the way back, "two" at impact. Most bad days come from getting quick.');
  }
  if (!tips.length) return null;
  tips.push(isHigh(ctx) ? 'Today is not the day to rebuild your swing. Pick one fix, use it for 3 holes, and play your miss.' : 'Pick one fix and commit for a few holes before judging it.');
  return { title, lines: tips };
}

function mentalAnswer(q, ctx) {
  const lines = [];
  if (has(q, ['triple', 'double', 'quadruple', 'snowman', 'blow up', 'blew up', 'terrible', 'awful', 'trash', 'garbage', 'sucks'])) {
    lines.push('That hole is over and it only counts once. The real damage comes from the next two holes if you try to win it back.');
    lines.push('Reset routine: take your glove off, take one slow breath, and say what you want to do next, out loud if you like.');
    lines.push(`Next hole goal: ball in play off the tee and a ${isHigh(ctx) ? 'bogey' : 'par'}. ${ctx.form.thru < 14 ? `Plenty of round left (${18 - ctx.form.thru} holes).` : ''}`);
  } else if (has(q, ['nervous', 'pressure', 'confiden'])) {
    lines.push('Nerves mean it matters. Breathe in for 4 and out for 6 before you set up.');
    lines.push('Pick the smallest target you can see and commit to it. Doubt causes more bad shots than bad swings do.');
    lines.push("Under pressure, take the club you know you can hit, not the one that needs your best swing.");
  } else {
    lines.push('Every shot is its own shot. Stick to the same routine and pick a target, then let it go.');
    lines.push('Shoot for good decisions, not perfect swings. A smart miss is still a good shot.');
  }
  const m = moodLine(ctx);
  if (m) lines.push(m);
  return lines;
}

function statusAnswer(ctx) {
  const f = ctx.form;
  const t = ctx.trip;
  const lines = [];
  if (f.thru) {
    lines.push(`Today: ${toParLabel(f.grossToPar)} gross, ${toParLabel(f.netToPar)} net through ${f.thru}. ${f.netToPar < 0 ? 'Better than your handicap. Keep going.' : f.netToPar <= 2 ? 'Right around your handicap.' : 'A bit above your handicap, plenty of time to steady it.'}`);
    if (f.birdies) lines.push(`${f.birdies} birdie${f.birdies === 1 ? '' : 's'} so far.`);
    if (f.blowups) lines.push(`${f.blowups} hole${f.blowups === 1 ? '' : 's'} at net double or worse. Cutting those is the fastest way to lower the number.`);
  } else lines.push(`No scores yet on ${ctx.roundName}.`);
  if (t.rounds.length) lines.push(`Earlier rounds: ${t.rounds.map((r) => `${toParLabel(r.net)} net at ${r.name.replace('Myrtle Beach National ', 'MBN ')}`).join(', ')}.`);
  if (t.rank) lines.push(`Trip net leaderboard: ${ordinal(t.rank)} of ${t.of}${t.rank > 1 ? `, ${t.leaderGap} back` : ''}.`);
  if (t.moved) lines.push(`Your trip handicap has moved ${t.moved > 0 ? 'up' : 'down'} ${Math.abs(t.moved).toFixed(1)}.`);
  return lines;
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// One string a phone can read out loud.
export const spoken = (r) => [r.title, ...r.lines].join('. ').replace(/\.\./g, '.');
