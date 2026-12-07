// AIController: produces athlete INTENTS from what that athlete can perceive.
// Information boundary: decisions read only the athlete's own memory (view cone and range from Vision, last-known
// positions, visible status lights and visible bow draws) plus public referee information (phase, possession call, tackle
// count, clocks, score, the restart spot) and his own coach's call. No hidden or future state.
// Every choice between alternatives goes through the decision menu (menu.ts): situation values plus a symmetric error
// whose width shrinks with the owner rating. Ratings change decision QUALITY, never TENDENCY. Difficulty scales only
// reaction time (engine) and the error width (here).
import * as C from './constants';
import type { Engine, Restart } from './engine';
import { Athlete, ContactChoice, Intent, NO_INTENT } from './types';
import { TRAJ_DT, ballTraj, interceptAt } from './intercept';
import { acquisitionRadius, vReach } from './physics';
import { choose, Option } from './menu';
import { canEngage } from './contact';

const hyp = (...v: number[]) => { let s = 0; for (const x of v) s += x * x; return Math.sqrt(s); };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const FOV = (200 * Math.PI) / 180;
const STALE = 3.0;
const r01 = (v: number | null | undefined) => (v ?? 50) / 100;
export const COACH_OWNER = 0.5;

export interface PlayCall {
  /** offence: lane_left | lane_mid | lane_right | quick_left | quick_right | deep; defence: press | zone | contain */
  offense: string; defense: string; laneY: number;
  /** coach spots at a 40 m snap (offence and defence); empty after a tackle (players keep position) */
  spots: Map<number, [number, number]>;
  /** athlete index -> job: block | support | route | quick | rush | mark | deep | keeper */
  jobs: Map<number, string>;
  quickTarget: number;
}

function angDiff(a: number, b: number) { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); }
const noiseOf = (e: Engine, a: Athlete) => e.diffFor(a.team).noise;

export function perceive(e: Engine, a: Athlete) {
  const range = a.role === 'archer' ? 95 : a.a.view + 20;
  const fov = a.role === 'archer' ? Math.PI * 1.1 : FOV;
  const sees = (x: number, y: number) => {
    const dx = x - a.x, dy = y - a.y, d = hyp(dx, dy);
    if (d < 6) return true;               // proximity (peripheral, hearing)
    if (d > range) return false;
    const gaze = a.facing + Math.sin(e.time * 1.7 + a.idx * 1.3) * 0.9;    // head scan around the body facing
    return angDiff(Math.atan2(dy, dx), gaze) < fov / 2;
  };
  for (const o of e.ath) {
    if (o.idx === a.idx || !e.active(o)) { if (!e.active(o)) a.mem.delete(o.idx); continue; }
    // Archers on their platforms are always visible to a player facing that end (they stand 5 m up)
    if (sees(o.x, o.y) || (o.role === 'archer' && hyp(o.x - a.x, o.y - a.y) < range + 20)) {
      a.mem.set(o.idx, { x: o.x, y: o.y, vx: o.vx, vy: o.vy, t: e.time, frozen: o.frozenT > 0 || o.immuneT > 0, drawing: !!o.draw, aim: o.draw ? o.draw.target : -1 });
    }
  }
  const b = e.ball;
  const holder = b.holder >= 0 ? e.ath[b.holder] : null;
  const bx = holder ? holder.x : b.x, by = holder ? holder.y : b.y;
  if (b.holder === a.idx || sees(bx, by)) {
    a.ballMem = { x: b.x, y: b.y, z: b.z, vx: holder ? holder.vx : b.vx, vy: holder ? holder.vy : b.vy, vz: holder ? 0 : b.vz, t: e.time, holder: b.holder };
  }
}

interface Seen { idx: number; x: number; y: number; vx: number; vy: number; team: number; frozen: boolean; role: string; age: number; drawing: boolean; aim: number; mass: number }
function seen(e: Engine, a: Athlete): Seen[] {
  const out: Seen[] = [];
  for (const [idx, m] of a.mem) {
    const age = e.time - m.t;
    if (age > STALE) continue;
    const o = e.ath[idx];
    const k = Math.min(age, 1);
    out.push({ idx, x: m.x + m.vx * k, y: m.y + m.vy * k, vx: m.vx, vy: m.vy, team: o.team, frozen: m.frozen, role: o.role, age, drawing: m.drawing, aim: m.aim, mass: o.body.mass });
  }
  return out;
}
function ballGuess(e: Engine, a: Athlete) {
  const m = a.ballMem; const age = Math.min(1.5, e.time - m.t);
  return { x: m.x + m.vx * age, y: m.y + m.vy * age, z: m.z, holder: e.time - m.t < STALE ? m.holder : -2, age };
}
/** Targets that are a place to stop at (arrival control applies) versus a heading to run through (pursuit, carry). */
const runThrough = new WeakSet<Athlete>();
function runAt(a: Athlete, x: number, y: number, sprint: boolean) { setTarget(a, x, y, sprint); runThrough.add(a); }
function setTarget(a: Athlete, x: number, y: number, sprint: boolean) {
  runThrough.delete(a);
  a.tx = clamp(x, -C.FIELD_HALF + 0.8, C.FIELD_HALF - 0.8);
  a.ty = clamp(y, -C.FIELD_HALF + 0.8, C.FIELD_HALF - 0.8);
  a.aiSprint = sprint;
}
/** Keep a target on the legal side of the line while the neutral zone is closed (before the snap and during the hold). */
function legalSide(e: Engine, a: Athlete) {
  const r = e.restart;
  if (!r || r.kind === 'toss' || !(e.phase === 'snap' || e.hold)) return;
  const d = e.teams[r.team].dir;
  if (a.team === r.team) { if (d * (a.tx - r.x) > -0.4) a.tx = r.x - d * 0.6; }
  else if (d * (a.tx - r.x) < r.zone + 0.4) a.tx = r.x + d * (r.zone + 0.6);
}
function oppNear(list: Seen[], team: number, x: number, y: number) {
  let m = 99;
  for (const s of list) if (s.team !== team && s.role === 'field' && !s.frozen) m = Math.min(m, hyp(s.x - x, s.y - y));
  return m;
}

/** Expected value (points) of the offence holding the ball at (x, y), as this athlete judges it from what he sees:
 *  the carry (7) discounted by distance and by opponents between the spot and the goal, or the best throw band. */
function spotValue(e: Engine, a: Athlete, list: Seen[], x: number, y: number) {
  const gx = e.oppGoalX(a.team);
  const dGoal = hyp(gx - x, y);
  let blockers = 0;
  for (const s of list) {
    if (s.team === a.team || s.role === 'archer' || s.frozen) continue;
    const sx = gx - x, sy = -y, L = sx * sx + sy * sy || 1;
    let k = ((s.x - x) * sx + (s.y - y) * sy) / L; k = clamp(k, 0, 1);
    const off = hyp(x + sx * k - s.x, y + sy * k - s.y);
    if (off < 6) blockers += (6 - off) / 6 * (s.role === 'keeper' ? 1.4 : 1);
  }
  const sc = e.scale();
  const carry = sc.carry * Math.exp(-dGoal / 22) * Math.pow(0.62, blockers);
  const band = dGoal < 10 ? sc.bands[0][1] : dGoal < 20 ? sc.bands[Math.min(1, sc.bands.length - 1)][1] : sc.bands[sc.bands.length - 1][1];
  const throwV = band * shotChance(dGoal, y, list, a.team, gx);
  return Math.max(carry, throwV) * (1 - 0.12 * e.tackleCount);
}
function shotChance(dGoal: number, y: number, list: Seen[], team: number, gx: number) {
  const keeper = list.find((s) => s.team !== team && s.role === 'keeper');
  const keeperOff = keeper ? clamp(hyp(keeper.x - gx, keeper.y) / 4, 0, 1) : 0.8;
  const angle = clamp(1 - Math.abs(y) / Math.max(4, Math.abs(dGoal) * 0.95), 0, 1);
  return clamp(0.85 - dGoal / 42, 0, 0.9) * (0.35 + 0.65 * keeperOff) * angle;
}

// ---------- coach calls (public team instructions, at each restart) ----------
export function coachCall(e: Engine, team: number, offence: boolean, r: Restart): PlayCall {
  const mine = e.ath.filter((m) => m.team === team && e.active(m) && m.role === 'field');
  const opp = e.ath.filter((m) => m.team !== team && e.active(m) && m.role === 'field');
  const d = e.teams[r.team].dir;
  const pc: PlayCall = { offense: '', defense: '', laneY: 0, spots: new Map(), jobs: new Map(), quickTarget: -1 };
  // the coach has no canon rating: his calls use a middle error width (ARCADE PROVISIONAL, canon question Q-COACH)
  const owner = COACH_OWNER;
  const nz = e.diffFor(team).noise;
  if (r.kind === 'toss') { pc.offense = 'toss'; pc.defense = 'mark'; return pc; }
  if (offence) {
    // count defenders in each lane ahead of the ball (public positions at the dead ball)
    const lanes: [string, number][] = [['lane_left', -14], ['lane_mid', 0], ['lane_right', 14]];
    const crowd = (ly: number) => opp.filter((o) => Math.abs(o.y - ly) < 9 && d * (o.x - r.x) > 0 && d * (o.x - r.x) < 30).length;
    const opts: Option<[string, number]>[] = [];
    for (const [n, ly] of lanes) opts.push({ value: 1.2 - 0.25 * crowd(ly), owner, item: [n, ly], label: n });
    const wide = (side: number) => opp.filter((o) => o.y * side > 12).length;
    opts.push({ value: 1.0 - 0.2 * wide(-1) + 0.1 * e.tackleCount, owner, item: ['quick_left', -18], label: 'quick_left' });
    opts.push({ value: 1.0 - 0.2 * wide(1) + 0.1 * e.tackleCount, owner, item: ['quick_right', 18], label: 'quick_right' });
    opts.push({ value: 0.7 + 0.004 * (100 - e.u(team, r.x)) - 0.1 * opp.filter((o) => d * (o.x - r.x) > 25).length, owner, item: ['deep', 0], label: 'deep' });
    const c = choose(e.rng, opts, nz);
    pc.offense = c.item[0]; pc.laneY = c.item[1];
    // jobs by position group: Defenders block, Rangers support, Attackers run routes
    for (const m of mine) pc.jobs.set(m.idx, m.d.group === 'D' ? 'block' : m.d.group === 'A' ? 'route' : 'support');
    if (pc.offense.startsWith('quick')) {
      const side = Math.sign(pc.laneY);
      const q = mine.filter((m) => m.idx !== r.snapper && m.idx !== r.receiver).sort((p, s) => (s.d.group === 'A' ? 1 : 0) - (p.d.group === 'A' ? 1 : 0) || Math.abs(p.y - pc.laneY) - Math.abs(s.y - pc.laneY) || p.idx - s.idx)[0];
      if (q) { pc.quickTarget = q.idx; pc.jobs.set(q.idx, 'quick'); if (r.kind === 'snap40') pc.spots.set(q.idx, [r.x - d * 3, side * 16]); }
    }
  } else {
    const opts: Option<string>[] = [
      { value: 0.9 + 0.15 * e.tackleCount, owner, item: 'press', label: 'press' },
      { value: 0.9 + 0.012 * Math.abs(e.u(r.team, r.x) - 50) * (e.u(r.team, r.x) > 50 ? 1 : 0), owner, item: 'contain', label: 'contain' },
      { value: 0.85 + 0.05 * opp.filter((o) => Math.abs(o.y) > 15).length, owner, item: 'zone', label: 'zone' },
    ];
    pc.defense = choose(e.rng, opts, nz).item;
    const rushers = pc.defense === 'press' ? 3 : pc.defense === 'contain' ? 2 : 1;
    const byDist = mine.slice().sort((p, q) => hyp(p.x - r.x, p.y) - hyp(q.x - r.x, q.y) || p.idx - q.idx);
    byDist.forEach((m, i) => pc.jobs.set(m.idx, i < rushers ? 'rush' : m.d.group === 'D' && i >= mine.length - 2 ? 'deep' : 'mark'));
  }
  return pc;
}

// ---------- think ----------
export function aiThink(e: Engine, a: Athlete) {
  perceive(e, a);
  a.plan.pass = -1; a.plan.shoot = false; a.plan.fire = -1; a.plan.abort = false; a.plan.tackle = false;
  if (a.role === 'archer') { archerThink(e, a); return; }
  if (!e.canAct(a)) { setTarget(a, a.x, a.y, false); a.plan.contact = ''; return; }
  const b = ballGuess(e, a);
  if (e.phase === 'snap') { snapThink(e, a); legalSide(e, a); return; }
  if (e.ball.holder === a.idx) { carrierThink(e, a); return; }
  if (a.role === 'keeper') { keeperThink(e, a, b); return; }
  const holderTeam = b.holder >= 0 ? e.ath[b.holder].team : -1;
  if (holderTeam === a.team) supportThink(e, a, b);
  else if (holderTeam >= 0) defendThink(e, a, b);
  else looseThink(e, a);
  legalSide(e, a);
}

function snapThink(e: Engine, a: Athlete) {
  const r = e.restart!;
  a.plan.contact = '';
  if (e.ball.holder === a.idx) {
    setTarget(a, a.x, a.y, false);
    if (r.kind === 'toss') {
      if (e.time >= Math.max(a.aiPassAt, r.readyAt)) { const t = bestPass(e, a, seen(e, a), true); if (t) a.plan.pass = t.idx; else a.facing += 1.2; }
      return;
    }
    // snap when the lane is clear (as he sees it) and his teammates are set
    const list = seen(e, a);
    const d = e.teams[r.team].dir;
    const laneBusy = list.some((s) => s.team === a.team && s.idx !== r.receiver && s.role !== 'archer' && d * (s.x - r.x) <= 0 && d * (s.x - r.x) >= -r.depth - C.LANE_BEYOND - 0.3 && Math.abs(s.y) < r.laneHalf + 0.3);
    if (e.time >= a.aiPassAt && (!laneBusy || r.deadline - e.time < 1.5) && r.receiver >= 0) a.plan.pass = r.receiver;
    return;
  }
  // everybody else holds the set formation (the coach placed them); keepers settle on the goal line
  if (a.role === 'keeper') { setTarget(a, e.ownGoalX(a.team) + e.teams[a.team].dir * 2.5, 0, false); return; }
  setTarget(a, a.x, a.y, false);
  // an offensive player who finds himself in the snap lane steps out of it before the snap
  if (r.kind !== 'toss' && a.team === r.team && a.idx !== r.receiver) {
    const along = e.teams[r.team].dir * (a.x - r.x);
    if (along <= 0.5 && along >= -r.depth - C.LANE_BEYOND - 1 && Math.abs(a.y) < r.laneHalf + 0.8) setTarget(a, a.x, (a.y >= 0 ? 1 : -1) * (r.laneHalf + 1.5), false);
  }
}

interface PassOpt { idx: number; value: number }
/** Best pass as the passer sees it: receiver spot value x completion chance - interception risk x possession value. */
function bestPass(e: Engine, a: Athlete, list: Seen[], any = false): PassOpt | null {
  let best: PassOpt | null = null;
  for (const t of passOptions(e, a, list)) if (!best || t.value > best.value) best = t;
  if (!best && any) {
    const mates = list.filter((s) => s.team === a.team && s.role === 'field' && !s.frozen);
    if (mates.length) { mates.sort((p, q) => hyp(p.x - a.x, p.y - a.y) - hyp(q.x - a.x, q.y - a.y) || p.idx - q.idx); return { idx: mates[0].idx, value: 0 }; }
  }
  return best;
}
function passOptions(e: Engine, a: Athlete, list: Seen[]): PassOpt[] {
  const out: PassOpt[] = [];
  const play = e.play[a.team];
  for (const t of list) {
    if (t.team !== a.team || t.role === 'archer' || t.frozen || t.age > 1.2) continue;
    const o = e.ath[t.idx];
    if (!e.canAct(o)) continue;
    const d = hyp(t.x - a.x, t.y - a.y);
    if (d < 2 || d > 60) continue;
    let lane = 9;
    for (const s of list) {
      if (s.team === a.team || s.role === 'archer' || s.frozen) continue;
      const sx = t.x - a.x, sy = t.y - a.y, L = sx * sx + sy * sy;
      let k = ((s.x - a.x) * sx + (s.y - a.y) * sy) / L; k = clamp(k, 0.05, 1);
      lane = Math.min(lane, hyp(a.x + sx * k - s.x, a.y + sy * k - s.y) / Math.max(0.6, k));
    }
    const open = Math.min(9, oppNear(list, a.team, t.x, t.y));
    const pComplete = clamp(0.98 - d * 0.006 - Math.max(0, 3 - lane) * 0.14 - Math.max(0, 3 - open) * 0.06, 0.05, 0.98);
    const pInt = clamp(Math.max(0, 3.5 - lane) * 0.15, 0, 0.6);
    const kzPenalty = (e.inKZ(t.x, t.y, e.oppGoalX(a.team)) ? 0.15 : 0) + Math.max(0, Math.abs(t.y) - 38) * 0.08;
    const quick = play && play.quickTarget === t.idx && e.time - e.playStart < 3 ? 0.35 : 0;
    const v = spotValue(e, a, list, t.x, t.y) * pComplete - pInt * 2.5 - (1 - pComplete) * 0.8 - kzPenalty + quick;
    out.push({ idx: t.idx, value: v });
  }
  return out;
}

type CarrierAct = { kind: 'shoot' } | { kind: 'pass'; idx: number } | { kind: 'carry' } | { kind: 'goal' };
function carrierThink(e: Engine, a: Athlete) {
  const list = seen(e, a);
  const gx = e.oppGoalX(a.team);
  const dGoal = hyp(gx - a.x, a.y);
  const pressure = oppNear(list, a.team, a.x, a.y);
  const nz = noiseOf(e, a);
  const sk = a.d.skills;
  if (a.role === 'keeper') {
    // a Keeper's own goal does not count: he moves the ball on
    if (e.time - e.holderSince > 0.5) { const t = bestPass(e, a, list, true); if (t) a.plan.pass = t.idx; }
    setTarget(a, a.x, a.y, false); return;
  }
  // a visible opposing Archer drawing on me makes holding the ball costly (2 freeze points, the ball goes loose)
  const drawOnMe = list.some((s) => s.role === 'archer' && s.team !== a.team && s.drawing && s.aim === a.idx);
  const here = spotValue(e, a, list, a.x, a.y);
  const clockUrg = e.playClock < 4 ? 1 : 0;
  const tackleRisk = clamp((6 - pressure) / 6, 0, 1) * (e.tackleCount >= C.TACKLES_PER_POSS - 1 ? 1.0 : 0.35);
  const opts: Option<CarrierAct>[] = [];
  const keepV = here * (1 - tackleRisk * 0.6) * (drawOnMe ? 0.45 : 1) * (1 - clockUrg * 0.8);
  opts.push({ value: keepV, owner: r01(sk.playmaking), item: { kind: 'carry' }, label: 'carry' });
  const band = e.releasePoints(dGoal);
  const pShot = shotChance(dGoal, a.y, list, a.team, gx);
  if (dGoal < 45) opts.push({ value: band * pShot + clockUrg * 0.8, owner: r01(sk.finishing), item: { kind: 'shoot' }, label: 'shoot' });
  // carry-goal run: the 7-point carry through the goal mouth, valued from the opponents between him and the goal
  if (dGoal < 26) {
    let blockers = 0;
    for (const s of list) if (s.team !== a.team && s.role !== 'archer' && !s.frozen && hyp(s.x - gx, s.y) < dGoal + 1 && hyp(s.x - a.x, s.y - a.y) < dGoal + 2) blockers += s.role === 'keeper' ? 1.3 : 0.8;
    opts.push({ value: e.scale().carry * Math.pow(0.5, blockers) * (dGoal < 8 ? 1 : 0.8), owner: r01(sk.evasion), item: { kind: 'goal' }, label: 'goal' });
  }
  if (e.time - e.holderSince > 0.25) for (const p of passOptions(e, a, list)) opts.push({ value: p.value + (drawOnMe ? 0.4 : 0), owner: r01(sk.passing), item: { kind: 'pass', idx: p.idx }, label: 'pass' });
  const c = choose(e.rng, opts, nz).item;
  if (c.kind === 'shoot') { a.plan.shoot = true; setTarget(a, a.x, a.y, false); return; }
  if (c.kind === 'pass') { a.plan.pass = c.idx; return; }
  // carrying: contact choice against the nearest closing defender
  a.plan.contact = carrierContact(e, a, list);
  if (c.kind === 'goal') { runAt(a, gx + Math.sign(gx) * 3, clamp(a.y * 0.15, -1.5, 1.5), true); return; }
  // advance: toward the goal, around perceived defenders, on the called lane early in the play
  let ax = 0, ay = 0;
  for (const s of list) {
    if (s.team === a.team || s.role === 'archer' || s.frozen) continue;
    const dx = a.x - s.x, dy = a.y - s.y, d = hyp(dx, dy) || 0.1;
    if (d < 14 && e.teams[a.team].dir * (s.x - a.x) > -3) { ax += dx / d * (14 - d); ay += dy / d * (14 - d); }
  }
  const play = e.play[a.team];
  const laneY = play && e.time - e.playStart < 4 && play.offense.startsWith('lane') ? play.laneY : 0;
  const dir = e.teams[a.team].dir;
  let ty = a.y + (laneY - a.y) * 0.5 - a.y * 0.2 + ay * 0.6;
  if (drawOnMe) ty += Math.sin(e.time * 5 + a.idx) * 6;        // break the Archer's lead: change direction
  ty = clamp(ty, -C.FIELD_HALF + 4, C.FIELD_HALF - 4);
  // stay inside the field: the carrier is out when his body touches a line (the goal mouth is the only way through an end line)
  let tx = a.x + dir * 16 + ax * 0.25;
  const endLimit = C.FIELD_HALF - a.body.radius - 2.5;
  if (Math.abs(tx) > endLimit) { tx = Math.sign(tx) * endLimit; ty = clamp(ty, -12, 12); }
  runAt(a, tx, ty, a.stamina > 0.2);
}
function carrierContact(e: Engine, a: Athlete, list: Seen[]): ContactChoice {
  let near: Seen | null = null, nd = 1e9;
  for (const s of list) if (s.team !== a.team && s.role !== 'archer' && !s.frozen) { const d = hyp(s.x - a.x, s.y - a.y); if (d < nd) { nd = d; near = s; } }
  if (!near || nd > 4.5) return '';
  const closing = Math.max(0, ((a.x - near.x) * near.vx + (a.y - near.y) * near.vy) / Math.max(0.1, nd));
  const room = clamp((C.FIELD_HALF - Math.abs(a.y)) / 10, 0, 1);
  const massR = a.body.mass / Math.max(40, near.mass);
  const opts: Option<ContactChoice>[] = [
    { value: 0.5 + 0.06 * closing + 0.2 * room, owner: r01(a.d.skills.evasion), item: 'dodge', label: 'dodge' },
    { value: 0.35 + 0.5 * (massR - 1) + 0.04 * hyp(a.vx, a.vy), owner: r01(a.d.skills.truck), item: 'run_through', label: 'run_through' },
    { value: 0.4 + (e.tackleCount === C.TACKLES_PER_POSS - 1 ? 0.15 : 0) - 0.03 * hyp(a.vx, a.vy), owner: r01(a.d.skills.ballHandling), item: 'brace', label: 'brace' },
  ];
  return choose(e.rng, opts, noiseOf(e, a)).item;
}

function supportThink(e: Engine, a: Athlete, b: { x: number; y: number; holder: number }) {
  const list = seen(e, a);
  const play = e.play[a.team];
  const job = play?.jobs.get(a.idx) ?? 'support';
  const dir = e.teams[a.team].dir;
  const carrier = list.find((s) => s.idx === b.holder) ?? { x: b.x, y: b.y, vx: 0, vy: 0 } as Seen;
  a.plan.contact = '';
  if (job === 'block') {
    // sustained blocking: pick the perceived defender most threatening the carrier and get between them
    let thr: Seen | null = null, ts = -1e9;
    for (const s of list) {
      if (s.team === a.team || s.role !== 'field' || s.frozen) continue;
      const dc = hyp(s.x - carrier.x, s.y - carrier.y), dm = hyp(s.x - a.x, s.y - a.y);
      if (dc > 16 || dm > 14) continue;
      const busy = e.ath.some((q) => q.block && q.block.def === s.idx && q.idx !== a.idx);
      const sc = -dc - 0.5 * dm - (busy ? 8 : 0);
      if (sc > ts) { ts = sc; thr = s; }
    }
    if (thr) {
      const o = e.ath[thr.idx];
      const mx = thr.x + (carrier.x - thr.x) * 0.3, my = thr.y + (carrier.y - thr.y) * 0.3;
      setTarget(a, mx, my, true);
      if (canEngage(e, a, o)) a.plan.contact = 'block';
      return;
    }
    setTarget(a, carrier.x + dir * 4, carrier.y + a.slotY * 6, false);
    return;
  }
  // receivers get open: a spot ahead of the ball on their side, away from perceived opponents, outside the Keeper Zone
  const bu = e.u(a.team, carrier.x);
  const ahead = job === 'quick' ? 4 : job === 'route' ? 14 : 6;
  const u = clamp(bu + ahead, 6, 80);
  const side = job === 'quick' && play ? Math.sign(play.laneY) * 16 : a.slotY * 26;
  const x0 = e.xFromU(a.team, u), y0 = side + carrier.y * 0.25;
  let ox = 0, oy = 0;
  for (const s of list) {
    if (s.team === a.team || s.role === 'archer') continue;
    const dx = x0 - s.x, dy = y0 - s.y, d = hyp(dx, dy);
    if (d < 9 && d > 0.01) { ox += dx / d * (9 - d); oy += dy / d * (9 - d); }
  }
  let tx = x0 + ox * 0.5, ty = y0 + oy * 0.6;
  const gx = e.oppGoalX(a.team), dg = hyp(tx - gx, ty);
  if (dg < C.KEEPER_ZONE_R + 1 && a.kzT > 2.5) { tx = gx + (tx - gx) / dg * (C.KEEPER_ZONE_R + 2); ty = ty / dg * (C.KEEPER_ZONE_R + 2); }
  else if (dg < C.KEEPER_ZONE_R + 1 && hyp(carrier.x - gx, carrier.y) > C.KEEPER_ZONE_R + 4) { tx = gx + (tx - gx) / dg * (C.KEEPER_ZONE_R + 1); ty = ty / dg * (C.KEEPER_ZONE_R + 1); }
  setTarget(a, tx, ty, hyp(tx - a.x, ty - a.y) > 6);
}

function defendThink(e: Engine, a: Athlete, b: { x: number; y: number; holder: number }) {
  const list = seen(e, a);
  const play = e.play[a.team];
  const job = play?.jobs.get(a.idx) ?? 'mark';
  const c = e.ath[b.holder];
  const carrier = list.find((s) => s.idx === b.holder) ?? { x: b.x, y: b.y, vx: 0, vy: 0, frozen: false, idx: b.holder } as Seen;
  const myD = hyp(carrier.x - a.x, carrier.y - a.y);
  let closer = 0;
  for (const s of list) if (s.team === a.team && s.role === 'field' && !s.frozen && hyp(carrier.x - s.x, carrier.y - s.y) < myD) closer++;
  const protectedK = !!c && c.role === 'keeper' && e.inKZ(carrier.x, carrier.y, e.oppGoalX(a.team));
  const pursue = !carrier.frozen && !protectedK && (job === 'rush' || closer < 2 || myD < 6);
  a.plan.contact = '';
  // engaged by a blocker: pick the answer (push / stab / hip jockey / avoid)
  const blocker = e.ath.find((q) => q.block && q.block.def === a.idx);
  if (blocker) {
    const massR = a.body.mass / Math.max(40, blocker.body.mass);
    const lat = Math.abs(carrier.y - a.y);
    const opts: Option<ContactChoice>[] = [
      { value: 0.5 + 0.6 * (massR - 1), owner: a.a.strength, item: 'push', label: 'push' },
      { value: 0.55, owner: r01(a.d.skills.tackling), item: 'stab', label: 'stab' },
      { value: 0.4 + 0.02 * lat, owner: a.a.agility, item: 'hip_jockey', label: 'hip_jockey' },
      { value: 0.3 + 0.015 * myD, owner: r01(a.d.skills.evasion), item: 'avoid', label: 'avoid' },
    ];
    a.plan.contact = choose(e.rng, opts, noiseOf(e, a)).item;
    setTarget(a, carrier.x, carrier.y, true);
    return;
  }
  if (pursue) {
    const lead = Math.min(1, myD / (a.a.top + 0.1));
    runAt(a, carrier.x + carrier.vx * lead, carrier.y + carrier.vy * lead, true);
    if (c && myD < e.tackleReach(a, c) + 0.3 && c.frozenT <= 0 && c.thawT <= 0 && !e.keeperProtected(c)) {
      a.plan.tackle = true;
      const closing = Math.max(0, (a.vx * (carrier.x - a.x) + a.vy * (carrier.y - a.y)) / Math.max(0.1, myD));
      const help = list.filter((s) => s.team === a.team && s.role === 'field' && s.idx !== a.idx && hyp(s.x - carrier.x, s.y - carrier.y) < 5).length;
      const nearGoal = hyp(e.ownGoalX(a.team) - carrier.x, carrier.y) < 25 ? 0.25 : 0;
      const opts: Option<ContactChoice>[] = [
        { value: 0.45 + 0.25 * Math.min(2, help), owner: r01(a.d.skills.takedown), item: 'contain', label: 'contain' },
        { value: 0.6 + nearGoal, owner: r01(a.d.skills.tackling), item: 'drive', label: 'drive' },
        { value: 0.3 + 0.12 * (closing - 4) + 0.3 * (a.body.mass / Math.max(40, c.body.mass) - 1), owner: r01(a.d.skills.takedown), item: 'hit_stick', label: 'hit_stick' },
      ];
      a.plan.contact = choose(e.rng, opts, noiseOf(e, a)).item;
    }
    return;
  }
  // lane reading: guess which way the play goes from what he sees (carrier drift, blockers' side)
  let read = 0;
  if (hyp(carrier.vx, carrier.vy) > 1.5) {
    const opts: Option<number>[] = [-14, 0, 14].map((ly) => ({ value: 0.5 - Math.abs(carrier.y + carrier.vy * 1.5 - ly) / 20, owner: r01(a.d.skills.anticipation), item: ly, label: String(ly) }));
    read = choose(e.rng, opts, noiseOf(e, a)).item;
  }
  // defender baseline: mark the nearest attacker goal-side within 5 m, never more than 25 m from the ball
  const og = e.ownGoalX(a.team);
  const deep = job === 'deep';
  let mark: Seen | null = null, md = 1e9;
  const zoneX = e.xFromU(a.team, clamp(e.u(a.team, carrier.x) - (deep ? 18 : 6 + 6 * (2 - Math.max(0, a.line))), 4, 90));
  const zoneY = a.slotY * 24 * 0.7 + read * 0.4;
  for (const s of list) {
    if (s.team === a.team || s.role !== 'field' || s.idx === b.holder) continue;
    if (list.some((q) => q.team === a.team && q.idx !== a.idx && hyp(q.x - s.x, q.y - s.y) < C.DEF_MARK_DIST * 0.6)) continue;
    const d = hyp(s.x - zoneX, s.y - zoneY);
    if (d < md && d < 16) { md = d; mark = s; }
  }
  let tx = zoneX, ty = zoneY;
  if (mark && !deep) { const dx = og - mark.x, dy = -mark.y, d = hyp(dx, dy) || 1; tx = mark.x + dx / d * 1.8; ty = mark.y + dy / d * 1.8; }
  const leash = hyp(tx - carrier.x, ty - carrier.y);
  if (leash > C.DEF_BALL_LEASH) { tx = carrier.x + (tx - carrier.x) / leash * C.DEF_BALL_LEASH; ty = carrier.y + (ty - carrier.y) / leash * C.DEF_BALL_LEASH; }
  // a defender may stay in his own Keeper Zone only while an opposing field player is within 5 m
  const dd = hyp(tx - og, ty);
  if (dd < C.KEEPER_ZONE_R && !(mark && hyp(mark.x - tx, mark.y - ty) < C.ZONE_MARKED - 1) && a.kzT > 1.5) { tx = og + (tx - og) / (dd || 1) * (C.KEEPER_ZONE_R + 1); ty = ty / (dd || 1) * (C.KEEPER_ZONE_R + 1); }
  setTarget(a, tx, ty, hyp(tx - a.x, ty - a.y) > 5);
}

function looseThink(e: Engine, a: Athlete) {
  // predict the flight from what he last saw and run onto the earliest point of it he can reach
  const list = seen(e, a);
  const m = a.ballMem;
  const age = Math.min(1.2, e.time - m.t);
  const traj = ballTraj({ x: m.x, y: m.y, z: m.z, vx: m.vx, vy: m.vy, vz: m.vz }, 2.4);
  const k0 = Math.round(age / TRAJ_DT);
  const speed = a.a.top * 0.7;
  const reach = acquisitionRadius(a.body) * 0.8, zMax = vReach(a.body, a.a.jumpH);
  const mine = interceptAt(traj, k0, a.x, a.y, speed, reach, zMax);
  a.plan.contact = '';
  const intended = e.ball.receiver === a.idx;        // the pass call is public: the receiver hears it
  const passerTeam = e.ball.passer >= 0 ? e.ath[e.ball.passer].team : -1;
  if (intended) { (mine.t > 0.4 ? runAt : setTarget)(a, mine.x, mine.y, true); return; }
  if (passerTeam === a.team && e.ball.receiver >= 0) { supportThink(e, a, { x: mine.x, y: mine.y, holder: e.ball.receiver }); return; }
  let quicker = 0;
  for (const s of list) {
    if (s.team !== a.team || s.role === 'archer' || s.frozen) continue;
    const r = interceptAt(traj, k0, s.x, s.y, speed, 1.3, 2.8);
    if (r.t < mine.t - 0.05) quicker++;
  }
  if (quicker < 2) { (mine.t > 0.4 ? runAt : setTarget)(a, mine.x, mine.y, true); return; }
  const og = e.ownGoalX(a.team);
  setTarget(a, (mine.x * 2 + og) / 3, mine.y * 0.6, false);
}

function keeperThink(e: Engine, a: Athlete, b: { x: number; y: number; holder: number }) {
  const og = e.ownGoalX(a.team);
  const dir = e.teams[a.team].dir;
  const dB = hyp(b.x - og, b.y);
  const list = seen(e, a);
  const holderTeam = b.holder >= 0 ? e.ath[b.holder].team : -1;
  a.plan.contact = '';
  if (holderTeam < 0 && dB < C.KEEPER_ZONE_R && e.phase === 'live') {
    const myD = hyp(b.x - a.x, b.y - a.y);
    if (oppNear(list, a.team, b.x, b.y) > myD * 0.9) { setTarget(a, b.x, b.y, true); return; }
  }
  if (holderTeam >= 0 && holderTeam !== a.team && dB < 12 && e.phase === 'live') {
    const c = list.find((s) => s.idx === b.holder);
    const o = e.ath[b.holder];
    if (c && !c.frozen && o) { runAt(a, c.x, c.y, true); if (hyp(c.x - a.x, c.y - a.y) < e.tackleReach(a, o) && o.thawT <= 0) { a.plan.tackle = true; a.plan.contact = 'drive'; } return; }
  }
  const gk = r01(a.d.skills.goalkeeping);
  const r = Math.min(3.4, 0.9 + dB * 0.05 * (0.6 + 0.8 * gk));
  const ang = Math.atan2(b.y, (b.x - og) * dir);
  setTarget(a, og + dir * Math.max(0.6, Math.cos(ang) * r), Math.sin(ang) * r, dB < 25);
}

/**
 * Archer (defending team): draw-aim-release with a shadow price on freeze points. Each candidate is valued as hit
 * chance x what freezing him is worth, minus the points it costs x the shadow price of a point (rarer and earlier in the
 * period = dearer). Legality is judged from what he sees: possessing team's field player, status light off, outside
 * both Keeper Zones at the expected release. A draw is aborted if the target becomes illegal before release.
 */
function archerThink(e: Engine, a: Athlete) {
  const myTeam = a.team;
  const left = e.freezePointsRemaining(myTeam), arrows = e.arrowsRemaining(myTeam);
  const list = seen(e, a);
  const legalNow = (s: Seen | undefined, lead: number) => {
    if (!s || s.team === myTeam || s.role !== 'field' || s.frozen || s.team !== e.poss) return false;
    const x = s.x + s.vx * lead, y = s.y + s.vy * lead, margin = 2 + 4 * (1 - r01(a.d.skills.awareness));
    const zx = Math.min(hyp(x - C.FIELD_HALF, y), hyp(x + C.FIELD_HALF, y));
    return zx > C.KEEPER_ZONE_R + margin;
  };
  if (a.draw) {
    const s = list.find((q) => q.idx === a.draw!.target);
    const cost = e.ball.holder === a.draw.target ? C.CARRIER_FREEZE_COST : 1;
    if (!legalNow(s, Math.max(0, a.draw.due - e.time)) || left < cost || e.phase !== 'live') a.plan.abort = true;
    return;
  }
  if (e.phase !== 'live' || e.hold || arrows <= 0 || left <= 0 || e.poss === myTeam || a.actT > 0) return;
  const cyc = e.drawCycle(a); const T = cyc.draw + cyc.aim;
  const b = ballGuess(e, a);
  const periodLen = e.period <= 4 ? e.s.periodLen : e.s.otLen;
  const lambda = 0.25 + 0.6 * clamp(e.clock / periodLen, 0, 1) * (e.freezeLimit() / Math.max(1, left)) * 0.5;
  const opts: Option<number>[] = [{ value: 0, owner: r01(a.d.skills.vision), item: -1, label: 'hold' }];
  for (const s of list) {
    if (!legalNow(s, T) || s.age > 0.4) continue;
    const isCarrier = s.idx === b.holder;
    const cost = isCarrier ? C.CARRIER_FREEZE_COST : 1;
    if (cost > left) continue;
    const dist = hyp(s.x - a.x, s.y - a.y);
    const pHit = clamp(0.95 - dist / 140 - 0.01 * hyp(s.vx, s.vy), 0.2, 0.95);
    const dBall = hyp(s.x - b.x, s.y - b.y);
    const threat = clamp(1 - e.u(1 - myTeam, s.x) / 100, 0, 1);
    const worth = isCarrier ? 1.8 + 2.5 * (1 - threat) : clamp(0.9 - dBall / 20, 0, 0.9) * (0.6 + 0.8 * (1 - threat));
    opts.push({ value: pHit * worth - cost * lambda, owner: r01(a.d.skills.vision), item: s.idx, label: 'fire' });
  }
  const c = choose(e.rng, opts, noiseOf(e, a));
  if (c.item >= 0) { a.plan.fire = c.item; a.lastFire = e.time; }
}

/** Per-step steering: turns the plan + target into an intent (the engine turns intent into a motor command). */
export function aiSteer(e: Engine, a: Athlete): Intent {
  const it = NO_INTENT();
  it.pass = a.plan.pass; it.shoot = a.plan.shoot; it.tackle = a.plan.tackle; it.fire = a.plan.fire; it.abort = a.plan.abort; it.contact = a.plan.contact;
  a.plan.pass = -1; a.plan.shoot = false; a.plan.fire = -1; a.plan.abort = false;
  if (a.role === 'archer') return it;
  const dx = a.tx - a.x, dy = a.ty - a.y, d = hyp(dx, dy);
  it.sprint = a.aiSprint && a.stamina > 0.18;
  if (d > 0.3) {
    // arrival control: run no faster than he can stop from at the target (braking from Agility)
    const brake = Math.max(2, a.a.braking * 0.8);
    const pace = a.a.top * (it.sprint ? 1 : 0.6);
    let vWant = runThrough.has(a) ? pace : Math.min(pace, Math.sqrt(2 * brake * d) + 0.5);
    // a carrier also keeps the stopping distance to the lines he is running toward (out = body touch)
    if (e.ball.holder === a.idx) {
      const L = C.FIELD_HALF - a.body.radius - 0.8;
      const ux = dx / d, uy = dy / d;
      const room = Math.min(ux > 0.05 ? (L - a.x) / ux : ux < -0.05 ? (L + a.x) / -ux : 99, uy > 0.05 ? (L - a.y) / uy : uy < -0.05 ? (L + a.y) / -uy : 99);
      const mouth = Math.abs(a.ty) < C.GOAL_R - 0.5 && Math.abs(a.tx) > C.FIELD_HALF - 1;
      if (!mouth) vWant = Math.min(vWant, Math.sqrt(2 * brake * Math.max(0, room)) + 0.3);
    }
    const s = clamp(vWant / Math.max(0.1, pace), 0.05, 1);
    it.mx = dx / d * s; it.my = dy / d * s;
  }
  return it;
}
