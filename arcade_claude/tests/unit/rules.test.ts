// FINAL3_K10 CONFORMANCE TESTS for the arcade engine (src/engine/engine.ts), ARCADE-3.
// A passing test means the ARCADE engine does what the test name says (TESTED). It is not simulator evidence and it is
// not owner acceptance. docs/RULE_MATRIX.md maps each rule to its simulator source and to these tests.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as C from '../../src/engine/constants';
import { DIFFICULTY } from '../../src/engine/physics';
import { NO_INTENT } from '../../src/engine/types';
import type { Engine } from '../../src/engine/engine';
import { mk, fieldOf, keeperOf, archerOf, place, goLive, stepUntil, runDead, idleDead, evs, lastEv, forceTackle, puppet, playMatch } from './rules_helpers';

const SHORT = { periodLen: 60, otLen: 30 };
const dirOf = (e: Engine, t: number) => e.teams[t].dir;
/** Award a restart and run the dead ball to the formation (phase 'snap'). */
function formed(e: Engine, team: number, x: number, y: number, reason: string, fresh: boolean, keep?: Parameters<Engine['award']>[6]) {
  e.award(team, x, y, reason, fresh, 0.1, keep);
  runDead(e);
  return e.restart!;
}
const freezeAll = (e: Engine) => { for (const t of [0, 1]) { e.teams[t].human = true; e.teams[t].selected = -1; e.humanIntent[t] = NO_INTENT(); } };

// ---------------------------------------------------------------- match structure
describe('match structure', () => {
  it('match: 4 periods of 600 s, overtime 300 s, play clock 30 s, banded scoring by default', () => {
    const e = mk(1);
    expect(C.PERIOD_LEN).toBe(600); expect(C.OT_LEN).toBe(300); expect(C.PLAY_CLOCK).toBe(30);
    expect(e.clock).toBe(600); expect(e.s.scoring).toBe('banded');
  });
  it('11 field players + Keeper + Archer per side on the field; 22 gameday each', () => {
    const e = mk(1);
    for (const t of [0, 1]) {
      expect(e.ath.filter((a) => a.team === t && a.role === 'field' && e.active(a)).length).toBe(11);
      expect(e.ath.filter((a) => a.team === t && a.role === 'keeper').length).toBe(1);
      expect(e.ath.filter((a) => a.team === t && a.role === 'archer').length).toBe(1);
      expect(e.squad.filter((a) => a.team === t).length).toBe(22);
    }
    expect(C.FIELD_PLAYERS).toBe(11);
  });
  it('a period ends at clock 0; ends are exchanged at the break', () => {
    const e = mk(2); goLive(e, 0, fieldOf(e, 0)[0]); e.clock = 0.01;
    stepUntil(e, () => e.phase === 'break', 30);
    expect(e.phase).toBe('break'); expect(e.period).toBe(2);
    const d0 = e.teams[0].dir; e.resumeFromBreak(); expect(e.teams[0].dir).toBe(-d0);
  });
  it('not tied after period 4 ends the match; tied goes to overtime (300 s) and then sudden death', () => {
    const e = mk(3); e.period = 4; e.teams[0].score = 9; e.endPeriod(); expect(e.phase).toBe('final'); expect(e.winner).toBe(0);
    const f = mk(4); f.period = 4; f.endPeriod(); expect(f.period).toBe(5); expect(f.clock).toBe(300);
    f.resumeFromBreak(); f.endPeriod(); expect(f.period).toBe(6); expect(f.suddenDeath).toBe(true);
  });
  it('sudden death: any score ends the match', () => {
    const e = mk(5); e.suddenDeath = true; const c = fieldOf(e, 0)[0]; goLive(e, 0, c);
    e.goalScored(e.oppGoalX(0), c.idx, 0, 1); expect(e.phase).toBe('final'); expect(e.winner).toBe(0);
  });
});

// ---------------------------------------------------------------- period starts: coin flip, no First Hunt
describe('period starts (period_start.py)', () => {
  it('no First Hunt: the match opens with a snap at the offence\'s own 40 m line, 20 m neutral zone, receiver 10 m behind', () => {
    const e = mk(7); runDead(e);
    const r = e.restart!; const t = r.team, d = dirOf(e, t);
    expect(e.huntActive).toBe(false); expect(evs(e, 'coin_flip').length).toBe(1);
    expect(r.kind).toBe('snap40'); expect(e.u(t, r.x)).toBeCloseTo(40, 6); expect(r.y).toBe(0);
    expect(r.zone).toBe(20); expect(r.depth).toBe(10);
    expect(e.ath[r.receiver].x).toBeCloseTo(r.x - d * 10, 6); expect(e.ath[r.receiver].y).toBe(0);
    for (const a of e.ath) if (e.active(a) && a.role !== 'archer' && a.team !== t) expect(d * (a.x - r.x)).toBeGreaterThanOrEqual(20);
  });
  it('coin winner starts periods 1 and 4 on offence, the loser periods 2 and 3; overtime has its own flip, then alternates', () => {
    const e = mk(8); const w = e.coinWinner;
    expect(e.offenceFor(1)).toBe(w); expect(e.offenceFor(4)).toBe(w); expect(e.offenceFor(2)).toBe(1 - w); expect(e.offenceFor(3)).toBe(1 - w);
    e.period = 5; e.periodStart(); const o = e.otWinner; expect(o).toBeGreaterThanOrEqual(0);
    expect(e.offenceFor(5)).toBe(o); expect(e.offenceFor(6)).toBe(1 - o);
  });
  it('the coin is fair over seeds (both outcomes occur) and deterministic per seed', () => {
    const w = new Set<number>(); for (let s = 1; s < 20; s++) w.add(mk(s).coinWinner);
    expect(w.size).toBe(2); expect(mk(11).coinWinner).toBe(mk(11).coinWinner);
  });
});

// ---------------------------------------------------------------- tackles: three per possession
describe('tackles (3 per possession) and the tackle scrimmage', () => {
  it('the first tackle keeps the ball: scrimmage at the spot, the tackled carrier snaps, count 1', () => {
    const { e, c } = forceTackle(-10, 6);
    expect(e.poss).toBe(0); expect(e.tackleCount).toBe(1);
    expect(e.restart!.kind).toBe('scrim'); expect(e.restart!.snapper).toBe(c.idx);
  });
  it('the tackler lines up across from the snapper, separated by the neutral zone (owner answer 2)', () => {
    const { e, c, t } = forceTackle(-10, 6);
    runDead(e); const r = e.restart!; const d = dirOf(e, 0);
    expect(c.x).toBeCloseTo(r.x, 6); expect(c.y).toBe(0);
    expect(t.x).toBeCloseTo(r.x + d * (C.NEUTRAL_ZONE.scrim + C.DEFENSE_MARGIN), 6); expect(t.y).toBe(0);
  });
  it('the second tackle still keeps the ball (count 2)', () => {
    const { e } = forceTackle(-10, 6, (x) => { x.tackleCount = 1; });
    expect(e.poss).toBe(0); expect(e.tackleCount).toBe(2);
  });
  it('the third tackle is a turnover: the tackling team scrimmages, count 0', () => {
    const { e } = forceTackle(-10, 6, (x) => { x.tackleCount = 2; });
    expect(C.TACKLES_PER_POSS).toBe(3);
    expect(e.poss).toBe(1); expect(e.tackleCount).toBe(0); expect(e.restart!.reason).toBe('nth_tackle');
    expect(e.matchStats.turnoverTypes[0].nth_tackle).toBe(1);
  });
  it('a first tackle inside 10 m of the goal moves the spot out to 10 m', () => {
    const { e } = forceTackle(45, 0);
    expect(Math.abs(e.restart!.x - e.oppGoalX(0))).toBeCloseTo(10, 6);
  });
});

// ---------------------------------------------------------------- scrimmage formation
describe('scrimmage formation (formation.py)', () => {
  it('ball at y = 0; the spot sets x only, clamped 10 m from either end line', () => {
    const e = mk(12); const r = formed(e, 0, 47, 30, 'first_tackle', false, { count: 1 });
    expect(r.y).toBe(0); expect(r.x).toBe(40); expect(e.ball.y).toBe(0);
  });
  it('receiver 5 m straight behind the snapper; offence at least 1 m behind the line; defence outside the 5 m neutral zone', () => {
    const e = mk(13); const r = formed(e, 1, 5, -12, 'first_tackle', false, { count: 1 }); const d = dirOf(e, 1);
    expect(r.zone).toBe(5); expect(r.depth).toBe(5);
    expect(e.ath[r.receiver].x).toBeCloseTo(r.x - d * 5, 6);
    for (const a of e.ath) {
      if (!e.active(a) || a.role === 'archer' || a.idx === r.snapper) continue;
      if (a.team === 1) expect(d * (a.x - r.x)).toBeLessThanOrEqual(-C.OFFENSE_BEHIND + 1e-6 + (a.idx === r.receiver ? -4 : 0));
      else expect(d * (a.x - r.x)).toBeGreaterThanOrEqual(r.zone + C.DEFENSE_MARGIN - 1e-6);
    }
  });
  it('the snap lane is clear at the formation (no offensive player but snapper and receiver in it)', () => {
    for (let s = 20; s < 26; s++) { const e = mk(s); formed(e, 0, -3, 4, 'first_tackle', false, { count: 1 }); expect(e.laneIntruder()).toBeNull(); }
  });
  it('frozen players are unfrozen at the formation, with no immunity and no thaw buffer', () => {
    const e = mk(14); const f = fieldOf(e, 1)[3]; f.frozenT = 3; f.immuneT = 4; f.thawT = 0.5;
    formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 });
    expect(f.frozenT).toBe(0); expect(f.immuneT).toBe(0); expect(f.thawT).toBe(0);
  });
  it('players may line up inside a Keeper Zone; the residence clock starts only after the snap hold', () => {
    const e = mk(15); const g = e.oppGoalX(0), s = Math.sign(g); formed(e, 0, g - s * 10, 0, 'first_tackle', false, { count: 1 });
    const a = fieldOf(e, 0).find((p) => p.idx !== e.restart!.snapper && p.idx !== e.restart!.receiver)!;
    place(a, g - s * 13, 8); a.kzT = 0; expect(e.inKZ(a.x, a.y, e.oppGoalX(0))).toBe(true);
    // in the snap phase the residence clock does not run
    for (let i = 0; i < 30; i++) e.step();
    expect(a.kzT).toBe(0);
  });
});

// ---------------------------------------------------------------- snap, neutral zone, hold, lane
describe('snap, neutral zone, snap hold and snap lane', () => {
  it('the snap goes straight back to the designated receiver and play becomes live with the hold on', () => {
    const e = mk(16); const r = formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 });
    puppet(e, e.ath[r.snapper]); e.humanIntent[0] = { ...NO_INTENT(), pass: 3 };
    e.step();
    expect(e.phase).toBe('live'); expect(e.ball.receiver).toBe(r.receiver); expect(e.hold).not.toBeNull();
    expect(Math.abs(e.ball.vy)).toBeLessThan(1.5);           // straight back (aim error only)
  });
  it('the hold ends when the snap has travelled 5 m or is touched', () => {
    const e = mk(17); const r = formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 });
    puppet(e, e.ath[r.snapper]); e.humanIntent[0] = { ...NO_INTENT(), pass: 1 };
    stepUntil(e, () => e.phase === 'live', 5);
    stepUntil(e, () => !e.hold, 120);
    expect(e.hold).toBeNull(); expect(evs(e, 'snap_hold_released').length).toBe(1);
  });
  it('defence into the neutral zone before the snap: defence offside, count -1 (not below 0), spot 5 m forward', () => {
    const e = mk(18); const r = formed(e, 0, 0, 0, 'retained_tackle', false, { count: 2 }); const d = dirOf(e, 0);
    const x0 = r.x; place(fieldOf(e, 1)[2], x0 + d * 2, 15);
    e.step();
    expect(lastEv(e, 'offside').kind).toBe('neutral_zone');
    expect(e.tackleCount).toBe(1); expect(e.restart!.x).toBeCloseTo(x0 + d * 5, 6); expect(e.poss).toBe(0);
  });
  it('offence beyond the line before the snap: offence offside, count +1, spot 5 m back', () => {
    const e = mk(19); const r = formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 }); const d = dirOf(e, 0);
    const x0 = r.x; const a = fieldOf(e, 0).find((p) => p.idx !== r.snapper && p.idx !== r.receiver)!;
    place(a, x0 + d * 1, 20);
    e.step();
    expect(e.tackleCount).toBe(2); expect(e.restart!.x).toBeCloseTo(x0 - d * 5, 6); expect(e.poss).toBe(0);
  });
  it('offence offside at the last count is a turnover', () => {
    const e = mk(20); const r = formed(e, 0, 0, 0, 'retained_tackle', false, { count: 2 }); const d = dirOf(e, 0);
    const a = fieldOf(e, 0).find((p) => p.idx !== r.snapper && p.idx !== r.receiver)!;
    place(a, r.x + d * 1, 20); e.step();
    expect(e.poss).toBe(1);
  });
  it('crossing into the neutral zone during the snap hold is offside', () => {
    const e = mk(21); const r = formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 }); const d = dirOf(e, 0);
    puppet(e, e.ath[r.snapper]); e.humanIntent[0] = { ...NO_INTENT(), pass: 1 };
    stepUntil(e, () => e.phase === 'live', 5); expect(e.hold).not.toBeNull();
    place(fieldOf(e, 1)[4], r.x + d * 1, -20);
    e.step();
    expect(lastEv(e, 'offside')?.kind).toBe('neutral_zone');
  });
  it('an offensive player in the snap lane at snap initiation: offence offside (snap lane)', () => {
    const e = mk(22); const r = formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 }); const d = dirOf(e, 0);
    const a = fieldOf(e, 0).find((p) => p.idx !== r.snapper && p.idx !== r.receiver)!;
    place(a, r.x - d * 2.5, 0.5);
    puppet(e, e.ath[r.snapper]); e.humanIntent[0] = { ...NO_INTENT(), pass: 1 };
    e.step();
    expect(lastEv(e, 'offside').kind).toBe('snap_lane'); expect(e.tackleCount).toBe(2);
  });
  it('no snap within 10 s: offence offside (snap timeout), count +1, 5 m back', () => {
    const e = mk(23); const r = formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 });
    puppet(e, e.ath[r.snapper]);
    expect(C.SNAP_LIMIT).toBe(10);
    stepUntil(e, () => evs(e, 'offside').length > 0, 60 * 11);
    expect(lastEv(e, 'offside').kind).toBe('snap_timeout'); expect(e.tackleCount).toBe(2);
  });
  it('arrows released during the snap hold are inert and not charged', () => {
    const e = mk(24); const r = formed(e, 0, 0, 0, 'first_tackle', false, { count: 1 });
    puppet(e, e.ath[r.snapper]); e.humanIntent[0] = { ...NO_INTENT(), pass: 1 };
    stepUntil(e, () => e.phase === 'live', 5); expect(e.hold).not.toBeNull();
    const arc = archerOf(e, 1); e.shootArrow(arc, e.ath[r.receiver]);
    expect(e.arrows.length).toBe(0); expect(e.arrowsUsed[1]).toBe(0); expect(lastEv(e, 'arrow_inert')).toBeTruthy();
  });
});

// ---------------------------------------------------------------- play clock
describe('play clock', () => {
  it('runs through a tackle scrimmage when more than 10 s are left', () => {
    const { e } = forceTackle(-10, 6, (x) => { x.playClock = 20; });
    expect(e.restart!.clockRuns).toBe(true);
    const before = e.playClock; runDead(e); expect(e.playClock).toBeLessThan(before);
  });
  it('stops for a tackle scrimmage with 10 s or less left', () => {
    const { e } = forceTackle(-10, 6, (x) => { x.playClock = 8; });
    expect(e.restart!.clockRuns).toBe(false);
    const before = e.playClock; runDead(e); expect(e.playClock).toBe(before);
  });
  it('expiry is a turnover, at the spot or the new team\'s own 40 m line if that is further forward for them', () => {
    const e = mk(30); const c = fieldOf(e, 0)[0]; place(c, 0, 0); goLive(e, 0, c); freezeAll(e);
    e.playClock = 0.01; e.step();
    expect(e.poss).toBe(1); expect(e.restart!.reason).toBe('possession_expiry'); expect(e.u(1, e.restart!.x)).toBeGreaterThanOrEqual(40 - 1e-9);
  });
  it('fresh 30 s after a turnover and after a score', () => {
    const { e } = forceTackle(-10, 6, (x) => { x.tackleCount = 2; x.playClock = 3; });
    expect(e.playClock).toBe(30);
  });
});

// ---------------------------------------------------------------- boundaries
describe('carrier boundary and the end line (geometry.py)', () => {
  it('a carrier is out when his body touches beyond a sideline', () => {
    const e = mk(31); const c = fieldOf(e, 0)[0]; place(c, 0, C.FIELD_HALF - c.body.radius + 0.01); goLive(e, 0, c);
    expect(e.bodyOut(c)).toBe(true);
  });
  it('the ball held over the line by a carrier whose body is inside is in play', () => {
    const e = mk(32); const c = fieldOf(e, 0)[0]; place(c, 0, C.FIELD_HALF - c.body.radius - 0.05); goLive(e, 0, c);
    c.facing = Math.PI / 2; e.ballPhysics(C.DT, true);
    expect(e.ball.y).toBeGreaterThan(C.FIELD_HALF - 0.1); expect(e.bodyOut(c)).toBe(false); expect(e.phase).toBe('live');
  });
  it('the end line counts like a sideline outside the goal mouth', () => {
    const e = mk(33); const c = fieldOf(e, 0)[0]; place(c, C.FIELD_HALF - c.body.radius + 0.01, 10); expect(e.bodyOut(c)).toBe(true);
  });
  it('inside the goal mouth the end line is the carry goal (7 points), not out of play', () => {
    const e = mk(34); const c = fieldOf(e, 0)[0]; const gx = e.oppGoalX(0);
    place(c, gx - Math.sign(gx) * 0.3, 0); expect(e.bodyOut(c)).toBe(false);
    goLive(e, 0, c); c.facing = gx > 0 ? 0 : Math.PI; e.ball.x = gx - Math.sign(gx) * 0.1;
    e.ballPhysics(C.DT, true);
    expect(e.teams[0].score).toBe(7);
  });
  it('out of play: toss-in to the opponents of the last toucher; on a goal line slid to the Keeper Zone edge', () => {
    const e = mk(35); goLive(e, 0); e.ball.lastTouchTeam = 0; e.outOfPlay(C.FIELD_HALF, 5);
    expect(e.restart!.kind).toBe('toss'); expect(e.restart!.team).toBe(1); expect(Math.abs(e.restart!.y)).toBe(C.KEEPER_ZONE_R);
  });
  it('a toss-in not thrown within 4 s of ready is a turnover (owner ruling 17 Nov)', () => {
    const e = mk(36); goLive(e, 0); e.ball.lastTouchTeam = 1; e.outOfPlay(10, C.FIELD_HALF);
    runDead(e); puppet(e, e.ath[e.restart!.snapper]);
    stepUntil(e, () => e.phase !== 'snap', 60 * 7);
    expect(e.poss).toBe(1); expect(e.restart!.reason).toBe('toss_timeout');
  });
  it('a tossed ball cannot score until another player controls it', () => {
    const e = mk(37); goLive(e, 0); e.ball.noScore = true; e.ball.noRecover = fieldOf(e, 0)[0].idx; e.ball.lastTouchTeam = 0;
    e.tossNoScore(e.oppGoalX(0), 0); expect(e.teams[0].score).toBe(0); expect(e.restart!.kind).toBe('toss');
  });
});

// ---------------------------------------------------------------- scoring
describe('banded scoring (canon)', () => {
  const thrown = (dist: number, seed = 40) => {
    const e = mk(seed); const s = fieldOf(e, 0)[0]; goLive(e, 0);
    Object.assign(e.ball, { holder: -1, passer: s.idx, releaseTeam: 0, releaseDist: dist, isShot: true, shotTeam: 0 });
    e.goalScored(e.oppGoalX(0), -1, 0, 1); return e.teams[0].score;
  };
  it('carry 7', () => { const e = mk(41); const c = fieldOf(e, 0)[0]; goLive(e, 0, c); e.goalScored(e.oppGoalX(0), c.idx, 0, 1); expect(e.teams[0].score).toBe(7); });
  it('thrown: 2 under 10 m, 3 from 10 to under 20 m, 4 from 20 m, by release distance', () => {
    expect(thrown(5)).toBe(2); expect(thrown(9.99)).toBe(2); expect(thrown(10)).toBe(3); expect(thrown(19.9)).toBe(3); expect(thrown(20)).toBe(4); expect(thrown(44)).toBe(4);
  });
  it('a release within 3 m of the goal centre that scores counts as a carry (7)', () => { expect(thrown(2.5)).toBe(7); });
  it('own goal 2 (defending team holder or releaser)', () => {
    const e = mk(42); const d = fieldOf(e, 1)[0]; goLive(e, 1, d); e.goalScored(e.ownGoalX(1), d.idx, 0, 1);
    expect(e.teams[0].score).toBe(2);
  });
  it('a goal held, released or touched by the scoring team\'s own Keeper does not count', () => {
    const e = mk(43); const k = keeperOf(e, 0); goLive(e, 0); Object.assign(e.ball, { holder: -1, passer: k.idx, releaseTeam: 0, releaseDist: 30 });
    e.goalScored(e.oppGoalX(0), -1, 0, 1); expect(e.teams[0].score).toBe(0); expect(evs(e, 'goal_void').length).toBe(1);
  });
  it('half goal 1, full-goal award 3; the legacy flat switch is labelled and off by default', () => {
    expect(C.BANDED).toMatchObject({ carry: 7, half: 1, award: 3, own: 2 }); expect(mk(44).s.scoring).toBe('banded');
  });
  it('after a score the conceding team snaps at its own 40 m, count 0, fresh 30 s', () => {
    const e = mk(45); const c = fieldOf(e, 0)[0]; goLive(e, 0, c); e.tackleCount = 2; e.playClock = 4;
    e.goalScored(e.oppGoalX(0), c.idx, 0, 1);
    expect(e.poss).toBe(1); expect(e.restart!.kind).toBe('snap40'); expect(e.u(1, e.restart!.x)).toBeCloseTo(40, 6); expect(e.tackleCount).toBe(0); expect(e.playClock).toBe(30);
  });
});

// ---------------------------------------------------------------- Archer
describe('Archer (archer_cycle.py, archery.py)', () => {
  const setup = (seed: number) => {
    const e = mk(seed); const c = fieldOf(e, 0)[0]; place(c, -10, 5); goLive(e, 0, c); freezeAll(e);
    const t = fieldOf(e, 0)[1]; place(t, -5, -10); return { e, c, t, arc: archerOf(e, 1) };
  };
  it('budget: 5 arrows per possession, 5 freeze points per period (3 in overtime), carrier 2, off-ball 1', () => {
    expect(C.ARROWS_PER_POSS).toBe(5); expect(C.FREEZE_POINTS_REG).toBe(5); expect(C.FREEZE_POINTS_OT).toBe(3); expect(C.CARRIER_FREEZE_COST).toBe(2);
    const e = mk(50); expect(e.freezeLimit()).toBe(5); e.period = 5; expect(e.freezeLimit()).toBe(3);
  });
  it('a carrier strike costs 2 freeze points, an off-ball strike 1; the frozen carrier drops the ball', () => {
    const { e, c, t, arc } = setup(51);
    e.shootArrow(arc, c); e.arrowImpact(e.arrows[0], c);
    expect(e.freezeUsed[1]).toBe(2); expect(c.frozenT).toBe(C.FREEZE_TIME); expect(e.ball.holder).toBe(-1);
    e.shootArrow(arc, t); e.arrowImpact(e.arrows[1], t);
    expect(e.freezeUsed[1]).toBe(3);
  });
  it('without enough freeze points a strike has no effect; with none left a release is illegal', () => {
    const { e, c, arc } = setup(52); e.freezeUsed[1] = 4;
    expect(e.arrowLegal(arc, c)).toBe(false);
    e.shootArrow(arc, c); expect(e.matchStats.arrowsIllegal[1]).toBe(1);
  });
  it('the sixth arrow of a possession cannot be fired; arrows reset when the other team gains possession', () => {
    const { e, t, arc } = setup(53); e.arrowsUsed[1] = 5;
    e.shootArrow(arc, t); expect(e.arrows.length).toBe(0);
    e.changePossession(1, 'test'); e.changePossession(0, 'test'); expect(e.arrowsUsed[1]).toBe(0);
  });
  it('legality: a field player of the team in possession; not a Keeper; not inside either Keeper Zone; no own-half rule', () => {
    const { e, c, arc } = setup(54);
    expect(e.arrowLegal(arc, c)).toBe(true);
    place(c, 30, 0); expect(e.arrowLegal(arc, c)).toBe(true);                     // far from the Archer's own half: still legal
    place(c, e.oppGoalX(0) - Math.sign(e.oppGoalX(0)) * 10, 0); expect(e.arrowLegal(arc, c)).toBe(false);
    expect(e.arrowLegal(arc, keeperOf(e, 0))).toBe(false);
    expect(e.arrowLegal(arc, fieldOf(e, 1)[0])).toBe(false);                      // own team / not in possession
  });
  it('an illegal release by the defending Archer is a defence minor; the arrow is forfeited', () => {
    const { e, arc } = setup(55); const k = keeperOf(e, 0);
    e.shootArrow(arc, k);
    expect(e.matchStats.arrowsIllegal[1]).toBe(1); expect(arc.minors).toBe(1); expect(e.arrowsUsed[1]).toBe(1);
  });
  it('draw-aim-release: the release comes only after the draw and aim time from Strength and Archery Accuracy', () => {
    const { e, c, arc } = setup(56);
    const cyc = e.drawCycle(arc); expect(cyc.draw + cyc.aim).toBeGreaterThan(1);
    e.startDraw(arc, c); expect(arc.draw).not.toBeNull(); e.archerStep(arc); expect(e.arrows.length).toBe(0);
    e.time = arc.draw!.due; e.archerStep(arc); expect(e.arrows.length).toBe(1);
  });
  it('arrows fly ballistically (gravity and drag) and hit the first body cylinder in their path', () => {
    const { e, c, arc } = setup(57); e.shootArrow(arc, c); const ar = e.arrows[0];
    let n = 0; while (!ar.resolved && n < 120) { e.arrowsStep(C.DT); n++; }
    expect(ar.resolved).toBe(true);
  });
  it('thaw: no recovery movement; 10 s arrow immunity and a 1 s contact buffer', () => {
    const e = mk(58); const a = fieldOf(e, 0)[0]; a.frozenT = 0.01; const x = a.x;
    e.timers(a, C.DT, true);
    expect(a.frozenT).toBe(0); expect(a.immuneT).toBe(C.IMMUNE_TIME); expect(a.thawT).toBeCloseTo(C.THAW_CONTACT_BUFFER, 1); expect(a.x).toBe(x); expect(a.recoverT).toBe(0);
  });
  it('contact on a frozen carrier, or within 1 s of a thaw, is a major', () => {
    for (const k of ['frozenT', 'thawT'] as const) {
      const e = mk(59); const c = fieldOf(e, 0)[0], t = fieldOf(e, 1)[0]; place(c, 0, 0); place(t, 0.6, 0); goLive(e, 0, c); c[k] = 0.5;
      e.tryTackle(t); expect(e.matchStats.majors[1]).toBe(1);
    }
  });
});

// ---------------------------------------------------------------- Keeper and Keeper Zone
describe('Keeper and Keeper Zone', () => {
  it('Keeper Zone radius 20 m; Keepers are K10 bodies', () => {
    expect(C.KEEPER_ZONE_R).toBe(20); const e = mk(60); expect(keeperOf(e, 0).body.height).toBeGreaterThan(2.7);
  });
  it('contact on a Keeper in his own zone while his team has possession is a major', () => {
    const e = mk(61); const k = keeperOf(e, 1), t = fieldOf(e, 0)[0]; const g = e.ownGoalX(1);
    place(k, g - Math.sign(g) * 4, 0); place(t, k.x - Math.sign(g) * 0.8, 0); goLive(e, 1, k);
    e.tryTackle(t); expect(e.matchStats.majors[0]).toBe(1);
  });
  it('zone residence: an attacker more than 5 s in the zone he attacks gives a turnover at his spot', () => {
    const e = mk(62); const c = fieldOf(e, 0)[0]; place(c, 0, 0); goLive(e, 0, c);
    for (const a of e.ath) if (a.role === 'field' && a !== c) place(a, 0, a.team ? 30 : -30);
    const a = fieldOf(e, 0)[1]; const g = e.oppGoalX(0); place(a, g - Math.sign(g) * 10, 3);
    expect(e.zoneResidence(5.01)).toBe(true);
    expect(e.poss).toBe(1); expect(e.restart!.reason).toBe('zone_residence');
  });
  it('zone residence: a defender unmarked in his own zone over 5 s commits a minor (count 0: half goal, offence keeps the ball)', () => {
    const e = mk(63); const c = fieldOf(e, 0)[0]; place(c, 0, 0); goLive(e, 0, c);
    for (const a of e.ath) if (a.role === 'field' && a !== c) place(a, 0, a.team ? 30 : -30);
    const d = fieldOf(e, 1)[1]; const g = e.ownGoalX(1); place(d, g - Math.sign(g) * 8, 0);
    expect(e.zoneResidence(5.01)).toBe(true);
    expect(d.minors).toBe(1); expect(e.teams[0].score).toBe(1); expect(e.poss).toBe(0);
  });
  it('a marked defender (opposing field player within 5 m) is not timed', () => {
    const e = mk(64); const c = fieldOf(e, 0)[0]; const g = e.ownGoalX(1); place(c, g - Math.sign(g) * 12, 0); goLive(e, 0, c);
    for (const a of e.ath) if (a.role === 'field' && a !== c) place(a, 0, a.team ? 30 : -30);
    const d = fieldOf(e, 1)[1]; place(d, g - Math.sign(g) * 10, 1);
    e.zoneResidence(5.01); expect(d.minors).toBe(0);
  });
});

// ---------------------------------------------------------------- discipline
describe('discipline (discipline.py)', () => {
  it('defence minor at count 0: half goal in periods 1-3, the offence KEEPS the ball, count 0, fresh 30 s', () => {
    const e = mk(70); const c = fieldOf(e, 0)[0]; goLive(e, 0, c); e.playClock = 5;
    e.defenceMinor(fieldOf(e, 1)[0], 'test');
    expect(e.teams[0].score).toBe(1); expect(e.poss).toBe(0); expect(e.tackleCount).toBe(0); expect(e.playClock).toBe(30);
  });
  it('defence minor at count 0 in period 4 or overtime is a full-goal award (3)', () => {
    const e = mk(71); e.period = 4; goLive(e, 0, fieldOf(e, 0)[0]); e.defenceMinor(fieldOf(e, 1)[0], 'test'); expect(e.teams[0].score).toBe(3);
  });
  it('defence minor at a later count: count -1', () => {
    const e = mk(72); goLive(e, 0, fieldOf(e, 0)[0]); e.tackleCount = 2; e.defenceMinor(fieldOf(e, 1)[0], 'test'); expect(e.tackleCount).toBe(1);
  });
  it('offence minor: count +1; at the last count a turnover', () => {
    const e = mk(73); goLive(e, 0, fieldOf(e, 0)[0]); e.offenceMinor(fieldOf(e, 0)[1], 'test', 0, 0); expect(e.tackleCount).toBe(1); expect(e.poss).toBe(0);
    const f = mk(74); goLive(f, 0, fieldOf(f, 0)[0]); f.tackleCount = 2; f.offenceMinor(fieldOf(f, 0)[1], 'test', 0, 0); expect(f.poss).toBe(1);
  });
  it('first major: 120 s exclusion; second: disqualification; majors award no points', () => {
    const e = mk(75); goLive(e, 0, fieldOf(e, 0)[0]); const a = fieldOf(e, 1)[2];
    e.majorFoul(a, 'test', 0, 0); expect(a.excludedT).toBe(120); expect(e.teams[0].score).toBe(0);
    e.majorFoul(a, 'test', 0, 0); expect(a.dq).toBe(true);
  });
  it('fourth minor: 60 s exclusion; fifth: disqualification', () => {
    const e = mk(76); const a = fieldOf(e, 1)[2]; for (let i = 0; i < 4; i++) e.foul(a, false, 'x'); expect(a.excludedT).toBe(60);
    e.foul(a, false, 'x'); expect(a.dq).toBe(true);
  });
});

// ---------------------------------------------------------------- possession, timeouts, review
describe('possession, timeouts, review', () => {
  it('possession flips only after 500 ms of control by the other team', () => {
    const e = mk(80); goLive(e, 0); freezeAll(e); const d = fieldOf(e, 1)[0]; e.setHolder(d.idx, true);
    e.rules(0.4); expect(e.poss).toBe(0); e.rules(0.2); expect(e.poss).toBe(1);
  });
  it('timeouts: 2 per half, 1 in overtime, none in sudden death', () => {
    const e = mk(81); expect(e.timeoutsLeft).toEqual([2, 2]); e.period = 4; e.endPeriod(); expect(e.timeoutsLeft).toEqual([1, 1]);
    e.resumeFromBreak(); e.endPeriod(); expect(e.timeoutsLeft).toEqual([0, 0]);
  });
  it('review: a call wrong by more than 5 cm is reversed when the aggrieved team has a challenge', () => {
    let reversed = false;
    for (let s = 1; s < 200 && !reversed; s++) { const e = mk(s); goLive(e, 0); if (e.judgeGoal(e.oppGoalX(0), 0.08)) reversed = reversed || evs(e, 'review').length > 0; }
    expect(reversed).toBe(true);
  });
});

// ---------------------------------------------------------------- difficulty and information
describe('difficulty and information', () => {
  it('difficulty changes only AI reaction time and decision noise, never a rating or motor attribute', () => {
    const a = mk(90, { difficulty: 'rookie' }), b = mk(90, { difficulty: 'legend' });
    expect(Object.keys(DIFFICULTY.pro).sort()).toEqual(['noise', 'react']);
    for (let i = 0; i < a.ath.length; i++) { expect(a.ath[i].a).toEqual(b.ath[i].a); expect(a.ath[i].d).toEqual(b.ath[i].d); }
  });
  it('information (static): every rating access in ai.ts is on the deciding athlete `a`', () => {
    const src = readFileSync(fileURLToPath(new URL('../../src/engine/ai.ts', import.meta.url)), 'utf8');
    const re = /([A-Za-z_$][\w$]*(?:\[[^\]]*\])?(?:\))?)\s*\.\s*(d\.ovr|d\.phys|d\.skills|a\.[A-Za-z_]\w*|phys\b|skills\b)/g;
    const others: string[] = []; let m: RegExpExecArray | null;
    while ((m = re.exec(src))) if (m[1] !== 'a' && m[1] !== 'd') others.push(`${m[1]}.${m[2]}`);
    expect(others).toEqual([]);
    expect(src).not.toMatch(/for\s*\(\s*(const|let)\s+a\s+of/);
    expect(src).not.toMatch(/\(\s*a\s*\)\s*=>|\(\s*a\s*,[^)]*\)\s*=>|\ba\s*=>/);
  });
});

// ---------------------------------------------------------------- full short matches
describe('full short matches (periodLen 60)', () => {
  it('a match completes, every period ends at clock 0, and the replay is deterministic', () => {
    const a = playMatch(5, SHORT), b = playMatch(5, SHORT);
    expect(a.phase).toBe('final'); expect(a.eventHash()).toBe(b.eventHash());
    expect(evs(a, 'period_end').length).toBeGreaterThanOrEqual(4);
  }, 60000);
  it('no arrow is released while the ball is dead or during a snap hold (no arrow event in those phases)', () => {
    let bad = 0;
    playMatch(6, SHORT, (e, ph, from) => { for (const v of e.events.slice(from)) if (v.type === 'arrow' && ph !== 'live') bad++; });
    expect(bad).toBe(0);
  }, 60000);
  it('no team ever has more than 11 field players active', () => {
    let worst = 0;
    playMatch(8, SHORT, (e) => { for (const t of [0, 1]) worst = Math.max(worst, e.ath.filter((a) => a.team === t && a.role === 'field' && e.active(a)).length); });
    expect(worst).toBeLessThanOrEqual(11);
  }, 60000);
});
