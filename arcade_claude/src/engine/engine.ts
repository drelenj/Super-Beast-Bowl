// SUPER BEAST BOWL (Beastball arcade) authoritative engine. Fixed 60 Hz steps, seeded RNG only, no rendering.
// A separate TypeScript arcade implementation of the canon as built in the simulator's FINAL3_K10 configuration
// (beastball_simulator codex/rb-3-46c @ 78e5742). It is NOT the simulator: arcade results are never simulator evidence.
// Comments cite the simulator file (native/rulebook/...) each rule comes from. Real units (metres, seconds, kilograms).
import * as C from './constants';
import { Rng } from './rng';
import { Arrow, Athlete, GameEvent, Intent, MatchStats, NO_INTENT, Phase, PlayerData, Settings, TeamData, Whistle, newStats } from './types';
import { buildLineup, lookFor } from './data';
import { PHYS, DIFFICULTY, attrsFor, bodyFor, ballStep, collide, injuryChance, acquisitionRadius, vReach, secureProbability, plannedPassSpeed,
  technique, reserveAfter, speedFactor, accelFactor } from './physics';
import { aiThink, aiSteer, coachCall, PlayCall } from './ai';
import { blockStep } from './contact';
import { Rotation } from './rotation';

const hyp = (...v: number[]) => { let s = 0; for (const x of v) s += x * x; return Math.sqrt(s); };
const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Reasons that are not turnovers when possession passes (a score, a period start). */
const NOT_TURNOVER = new Set(['goal', 'period_start']);
/** Turnover reasons: the spot is at least the new team's own 40 m line (rules.py:112-113). */
const FLOOR_40 = new Set(['possession_expiry', 'nth_tackle', 'turnover', 'offence_minor_turnover', 'toss_timeout']);

export interface TeamState {
  data: TeamData; dir: 1 | -1; score: number;
  /** Archer budget, shown in the HUD: arrows left this possession and freeze points left this period */
  arrowsLeft: number; freezesLeft: number;
  possTime: number; breakdown: { carry: number; thrown: number; half: number; award: number; own: number; points: number };
  human: boolean; selected: number;
}

export interface Ball {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  holder: number; lastTouch: number; lastTouchTeam: number;
  passer: number; isShot: boolean; shotTeam: number; releaseDist: number; inFlight: boolean;
  receiver: number; passId: number;
  /** team that deliberately released the ball now in flight; survives deflections, reset on secure control (scoring.py) */
  releaseTeam: number;
  /** a ball held, released or touched by a Keeper carries that Keeper's team here; reset on control by a field player */
  keeperTouchTeam: number;
  noScore: boolean; noRecover: number; selfThrow: boolean; isSnap: boolean;
}

export interface Restart {
  kind: 'snap40' | 'scrim' | 'toss'; reason: string; team: number; x: number; y: number;
  snapper: number; receiver: number; tackler: number;
  zone: number; depth: number; laneHalf: number; deadline: number; readyAt: number; clockRuns: boolean; formed: boolean;
}

export class Engine {
  rng: Rng; coin: Rng; s: Settings; tick = 0; time = 0;
  teams: [TeamState, TeamState];
  ath: Athlete[] = [];
  squad: Athlete[] = [];
  ball: Ball;
  arrows: Arrow[] = [];
  events: GameEvent[] = [];
  phase: Phase = 'pregame'; phaseT = 0;
  period = 1; clock: number; playClock = C.PLAY_CLOCK; suddenDeath = false;
  poss = -1; tackleCount = 0;
  /** kept for the UI; there is no First Hunt in FINAL3_K10 (period_start.py) */
  huntActive = false;
  restart: Restart | null = null;
  /** snap hold (neutral zone stays closed) after a scrimmage snap: formation.py */
  hold: { x0: number; team: number; zone: number } | null = null;
  snapT = 0; winner = -1; possChanges = 0; holderSince = 0; forfeit = -1;
  breakInfo: { from: number; to: number; len: number; label: string } | null = null;
  flash: { text: string; t: number; team: number } | null = null;
  humanIntent: [Intent | null, Intent | null] = [null, null];
  checkpoints: string[] = [];
  catchFx: { x: number; y: number; z: number; t: number; ok: boolean; team: number }[] = [];
  matchStats: MatchStats = { pointsPlay: [0, 0], pointsAward: [0, 0], arrowsLegal: [0, 0], arrowsIllegal: [0, 0], minors: [0, 0], majors: [0, 0], dqs: [0, 0], turnovers: [0, 0], timeouts: [0, 0], subs: [0, 0], injuries: [0, 0], reviews: [0, 0], possessions: [0, 0], freezePoints: [0, 0], turnoverTypes: [{}, {}], pointsBy: [{}, {}] };
  whistle: Whistle | null = null;
  timeoutsLeft: [number, number] = [C.TIMEOUTS_PER_HALF, C.TIMEOUTS_PER_HALF];
  reviewsLeft: [number, number] = [1, 1];
  /** Archer budget ledgers: arrows used this possession, freeze points used this period (authorities.py) */
  arrowsUsed: [number, number] = [0, 0];
  freezeUsed: [number, number] = [0, 0];
  quotaEpoch: [number, number] = [0, 0];
  coinWinner = -1; otWinner = -1;
  dribbles = 0;
  ctrlT = 0;
  secureWhy = 'loose_ball';
  scoreStreak = { team: -1, n: 0 };
  timeoutWanted: [boolean, boolean] = [false, false];
  lateTrigger: [number, number] = [0, 0];
  pending: (() => void) | null = null;
  handoff: { from: number; to: number; due: number } | null = null;
  play: [PlayCall | null, PlayCall | null] = [null, null];
  playStart = 0;
  rotation: Rotation;
  diff = DIFFICULTY.pro;
  /** test / diagnostics hook: every catch roll */
  onCatchRoll: ((r: { who: number; team: number; intended: boolean; ownPass: boolean; shot: boolean; miss: number; rel: number; skill: number; p: number; z: number }) => void) | null = null;

  constructor(home: TeamData, away: TeamData, settings: Settings, human: [boolean, boolean] = [false, false]) {
    this.s = settings;
    this.diff = DIFFICULTY[settings.difficulty ?? 'pro'];
    this.rng = new Rng(settings.seed);
    this.coin = new Rng((settings.seed ^ 0x5bd1e995) >>> 0);   // own stream for the period-start coin flips
    this.clock = settings.periodLen;
    const mk = (d: TeamData, dir: 1 | -1, h: boolean): TeamState => ({ data: d, dir, score: 0, arrowsLeft: C.ARROWS_PER_POSS, freezesLeft: C.FREEZE_POINTS_REG, possTime: 0, breakdown: { carry: 0, thrown: 0, half: 0, award: 0, own: 0, points: 0 }, human: h, selected: -1 });
    this.teams = [mk(home, 1, human[0]), mk(away, -1, human[1])];
    this.ball = { x: 0, y: 0, z: PHYS.BALL_R, vx: 0, vy: 0, vz: 0, holder: -1, lastTouch: -1, lastTouchTeam: -1, passer: -1, isShot: false, shotTeam: -1, releaseDist: 0, inFlight: false, receiver: -1, passId: 0, releaseTeam: -1, keeperTouchTeam: -1, noScore: false, noRecover: -1, selfThrow: false, isSnap: false };
    const reserves: Athlete[] = [];
    [home, away].forEach((td, ti) => {
      const lu = buildLineup(td);
      lu.field.forEach((f) => this.ath.push(this.makeAthlete(f.p, ti as 0 | 1, 'field', f.line, f.slotY, this.ath.length)));
      this.ath.push(this.makeAthlete(lu.keeper, ti as 0 | 1, 'keeper', -1, 0, this.ath.length));
      this.ath.push(this.makeAthlete(lu.archer, ti as 0 | 1, 'archer', -1, 0, this.ath.length));
      for (const p of lu.bench) {
        const role = p.pos === 'KPR' ? 'keeper' : p.pos === 'ARC' ? 'archer' : 'field';
        const r = this.makeAthlete(p, ti as 0 | 1, role, p.group === 'D' ? 0 : p.group === 'R' ? 1 : 2, 0, -1); r.onField = false; reserves.push(r);
      }
    });
    this.squad = this.ath.concat(reserves);
    for (const a of this.ath) {
      a.x = this.xFromU(a.team, a.role === 'keeper' ? 3 : 10 + 12 * Math.max(0, a.line)); a.y = a.slotY * 20; a.px = a.x; a.py = a.y;
      if (a.role === 'archer') this.placeArcher(a);
    }
    this.rotation = new Rotation(this);
    this.periodStart();
  }

  makeAthlete(p: PlayerData, team: 0 | 1, role: Athlete['role'], line: number, slotY: number, idx: number): Athlete {
    return {
      idx, team, d: p, a: attrsFor(p.phys, p.skills), role, line, slotY, body: bodyFor(p),
      x: 0, y: team ? 54 : -54, z: 0, px: 0, py: 0, vx: 0, vy: 0, facing: 0, intent: NO_INTENT(),
      stamina: 1, injured: false, onField: true, jumpT: 0,
      frozenT: 0, immuneT: 0, recoverT: 0, thawT: 0, groundedT: 0, stumbleT: 0, actT: 0, act: '', celebrateT: 0, noCatchT: 0,
      excludedT: 0, dq: false, minors: 0, majors: 0, kzT: 0, draw: null, block: null,
      mem: new Map(), ballMem: { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: -99, holder: -1 }, rolledPass: -1,
      nextThink: 0, tx: 0, ty: 0, aiSprint: false, aiPassAt: 0, plan: NO_INTENT(), lastFire: -99,
      stats: newStats(), look: lookFor(p.id, p.pos),
    };
  }

  // ---------- geometry / helpers ----------
  ownGoalX(team: number) { return -C.FIELD_HALF * this.teams[team].dir; }
  oppGoalX(team: number) { return C.FIELD_HALF * this.teams[team].dir; }
  u(team: number, x: number) { return (x - this.ownGoalX(team)) * this.teams[team].dir; }
  xFromU(team: number, u: number) { return this.ownGoalX(team) + u * this.teams[team].dir; }
  active(a: Athlete) { return a.onField && !a.dq && a.excludedT <= 0 && !a.injured; }
  canAct(a: Athlete) { return this.active(a) && a.frozenT <= 0 && a.groundedT <= 0 && a.role !== 'archer'; }
  inKZ(x: number, y: number, goalX: number) { return dist2(x, y, goalX, 0) < C.KEEPER_ZONE_R * C.KEEPER_ZONE_R; }
  zoneOf(x: number, y: number) { return this.inKZ(x, y, -C.FIELD_HALF) ? -C.FIELD_HALF : this.inKZ(x, y, C.FIELD_HALF) ? C.FIELD_HALF : 0; }
  /** Keeper protection: his team has passive possession and he is inside his own zone (possession.py). */
  keeperProtected(a: Athlete) { return a.role === 'keeper' && this.poss === a.team && this.inKZ(a.x, a.y, this.ownGoalX(a.team)); }
  archerOf(team: number) { return this.ath.find((a) => a.team === team && a.role === 'archer' && this.active(a)); }
  tackleReach(a: Athlete, c: Athlete) { return a.body.radius + c.body.radius + 0.45 + a.body.armReach * 0.45; }
  freezeLimit() { return this.period <= 4 ? C.FREEZE_POINTS_REG : C.FREEZE_POINTS_OT; }
  arrowsRemaining(team: number) { return C.ARROWS_PER_POSS - this.arrowsUsed[team]; }
  freezePointsRemaining(team: number) { return this.freezeLimit() - this.freezeUsed[team]; }
  diffFor(team: number) { return this.teams[team].human ? DIFFICULTY.pro : this.diff; }
  ev(type: string, team: number, who: number, text: string, extra: Partial<GameEvent> = {}) {
    this.events.push({ t: this.time, period: this.period, clock: this.clock, type, team, who, text, ...extra });
  }
  say(text: string, team = -1, t = 1.6) { this.flash = { text, t, team }; }
  blow(kind: Whistle['kind'], title: string, detail: string, team = -1, who = -1, t = 3.2) { this.whistle = { t, kind, title, detail, team, who }; }
  nm(a: Athlete) { return `${a.d.name} (#${a.d.jersey})`; }
  tn(team: number) { return this.teams[team].data.franchise; }
  bump(rec: Record<string, number>, k: string, n = 1) { rec[k] = (rec[k] ?? 0) + n; }
  /** ball height while carried */
  handZ(a: Athlete) { return Math.min(a.body.handHeight, C.GOAL_R - 0.3); }

  placeArcher(a: Athlete) {
    a.x = this.ownGoalX(a.team) - this.teams[a.team].dir * C.PLATFORM_BACK; a.y = 0; a.z = C.PLATFORM_H; a.px = a.x; a.py = a.y; a.vx = a.vy = 0;
    a.facing = this.teams[a.team].dir > 0 ? 0 : Math.PI;
  }
  resetTransient() {
    for (const a of this.ath) { a.groundedT = 0; a.stumbleT = 0; a.kzT = 0; a.celebrateT = 0; a.act = ''; a.actT = 0; a.noCatchT = 0; a.block = null; a.draw = null; a.jumpT = 0; }
    for (const ar of this.arrows) if (!ar.resolved) { ar.resolved = true; ar.life = 0.2; }
    this.dribbles = 0; this.handoff = null;
  }
  resetBall(x: number, y: number) {
    Object.assign(this.ball, { x, y, z: PHYS.BALL_R, vx: 0, vy: 0, vz: 0, holder: -1, passer: -1, isShot: false, inFlight: false, receiver: -1, releaseTeam: -1, keeperTouchTeam: -1, noScore: false, noRecover: -1, selfThrow: false, isSnap: false });
    this.ball.passId++;
  }

  // ---------- period start: coin-flip snap at the offence's own 40 m (period_start.py) ----------
  periodStart() {
    if (this.coinWinner < 0) {
      this.coinWinner = this.coin.next() < 0.5 ? 0 : 1;
      this.ev('coin_flip', this.coinWinner, -1, `Coin flip: ${this.tn(this.coinWinner)} start periods 1 and 4 on offence`);
    }
    if (this.period > 4 && this.otWinner < 0) {
      this.otWinner = this.coin.next() < 0.5 ? 0 : 1;
      this.ev('coin_flip', this.otWinner, -1, `Overtime coin flip: ${this.tn(this.otWinner)} start the first overtime on offence`);
    }
    const team = this.offenceFor(this.period);
    this.freezeUsed = [0, 0];                                  // freeze points reset each period
    this.poss = -1; this.tackleCount = 0; this.playClock = C.PLAY_CLOCK; this.ctrlT = 0;
    this.ball.lastTouch = -1; this.ball.lastTouchTeam = -1;
    this.resetTransient();
    const label = this.period <= 4 ? `PERIOD ${this.period}` : this.period === 5 ? 'OVERTIME' : 'SUDDEN DEATH';
    this.ev('period_start', team, -1, `${label}: ${this.tn(team)} on offence (snap at their own 40 m)`);
    this.say(`${label} — ${this.teams[team].data.franchise.toUpperCase()} BALL`);
    this.blow('period', `${label}`, `${this.tn(team)} start on offence: snap at their own 40 m line, 20 m neutral zone.`, team, -1, 2.6);
    this.award(team, this.xFromU(team, C.SCRIM_LINE), 0, 'period_start', true, 0.6);
  }
  /** Winner of the first flip: periods 1 and 4; loser: 2 and 3; overtime: a second flip, then alternate (period_start.py). */
  offenceFor(period: number) {
    if (period === 1 || period === 4) return this.coinWinner;
    if (period === 2 || period === 3) return 1 - this.coinWinner;
    return (period - 5) % 2 === 0 ? this.otWinner : 1 - this.otWinner;
  }

  // ---------- restarts (rules.py, formation.py) ----------
  /** Award a restart: snap40 (after a score, at period starts), toss (after out of play) or scrim (everything else). */
  award(team: number, x: number, y: number, reason: string, fresh: boolean, delay = 1.2, keep?: { snapper?: number; tackler?: number; count?: number; clockRuns?: boolean }) {
    if (this.phase === 'final') return;
    this.dribbles = 0;
    if (this.poss !== team) this.changePossession(team, reason);
    else if (fresh) this.newPossession(team);
    if (FLOOR_40.has(reason) && this.u(team, x) < C.SCRIM_LINE) x = this.xFromU(team, C.SCRIM_LINE);
    const kind: Restart['kind'] = reason === 'goal' || reason === 'period_start' ? 'snap40' : reason === 'boundary' ? 'toss' : 'scrim';
    if (kind === 'snap40') { x = this.xFromU(team, C.SCRIM_LINE); y = 0; }
    const clockRuns = keep?.clockRuns ?? ((reason === 'first_tackle' || reason === 'retained_tackle') && this.playClock > C.CLOCK_RUN_MIN);
    this.restart = { kind, reason, team, x, y, snapper: keep?.snapper ?? -1, receiver: -1, tackler: keep?.tackler ?? -1, zone: 0, depth: 0, laneHalf: 0, deadline: 0, readyAt: 0, clockRuns, formed: false };
    if (keep?.count !== undefined) this.tackleCount = keep.count;
    this.hold = null;
    this.phase = 'dead'; this.phaseT = delay;
    this.pending = () => this.form();
    for (const a of this.ath) { a.vx *= 0.3; a.vy *= 0.3; }
    for (const ar of this.arrows) if (!ar.resolved) this.inertArrow(ar, 'dead ball', false);
    for (const a of this.ath) if (a.draw) { a.draw = null; a.act = ''; }
    this.ev('restart', team, -1, `${kind} for ${this.tn(team)} (${reason})`, { kind: reason });
  }

  /** Set formation (formation.py) or toss-in placement, applied once at the end of the dead ball. */
  form() {
    const r = this.restart; if (!r) return;
    this.resetTransient();
    const team = r.team, opp = 1 - team, d = this.teams[team].dir;
    if (r.kind === 'toss') { this.formToss(r); return; }
    const kind = r.kind as 'scrim' | 'snap40';
    const x0 = kind === 'scrim' ? clamp(r.x, -C.SPOT_MAX_ABS, C.SPOT_MAX_ABS) : r.x;
    r.x = x0; r.y = 0;
    const depth = C.RECEIVER_DEPTH[kind], zone = C.NEUTRAL_ZONE[kind];
    const eligible = (a: Athlete | undefined, t: number) => !!a && this.active(a) && a.team === t && a.role === 'field';
    let snapper = r.snapper >= 0 ? this.ath[r.snapper] : undefined;
    if (!eligible(snapper, team)) {
      snapper = this.ath.filter((a) => eligible(a, team)).sort((a, b) => dist2(a.x, a.y, x0, 0) - dist2(b.x, b.y, x0, 0) || a.idx - b.idx)[0];
    }
    if (!snapper) { this.endByForfeit(team); return; }
    const rx = x0 - d * depth;
    // frozen players are unfrozen at the formation, with no thaw buffer and no immunity (formation.py)
    for (const a of this.ath) if (this.active(a) && a.role !== 'archer') { a.frozenT = 0; a.immuneT = 0; a.thawT = 0; a.recoverT = 0; }
    const receiver = this.ath.filter((a) => eligible(a, team) && a !== snapper).sort((a, b) => dist2(a.x, a.y, rx, 0) - dist2(b.x, b.y, rx, 0) || a.idx - b.idx)[0];
    // the tackler lines up across from the snapper, separated by the neutral zone (owner, ARCADE-3 answer 2)
    const tackler = kind === 'scrim' && r.tackler >= 0 && eligible(this.ath[r.tackler], opp) ? this.ath[r.tackler] : undefined;
    const edge = x0 + d * (zone + C.DEFENSE_MARGIN);
    let half = C.LANE_MIN_HALF;
    for (const a of this.ath) if (this.active(a) && a.role !== 'archer') half = Math.max(half, acquisitionRadius(a.body) + C.LANE_EXTRA);
    r.snapper = snapper.idx; r.receiver = receiver ? receiver.idx : -1; r.tackler = tackler ? tackler.idx : -1;
    r.zone = zone; r.depth = depth; r.laneHalf = half;
    // coach calls (public to that team only): offence play and defensive scheme
    this.play[team] = coachCall(this, team, true, r); this.play[opp] = coachCall(this, opp, false, r);
    const layout = this.layout(r, x0, edge);
    const corrLo = Math.min(x0, rx - d * C.LANE_BEYOND), corrHi = Math.max(x0, rx - d * C.LANE_BEYOND);
    const laneSide = [0, 0];
    for (const a of this.ath) {
      if (!this.active(a) || a.role === 'archer') continue;
      let x: number, y: number;
      if (a === snapper) { x = x0; y = 0; }
      else if (a === receiver) { x = rx; y = 0; }
      else if (a === tackler) { x = edge; y = 0; }
      else {
        const L = layout.get(a.idx);
        x = L ? L[0] : a.x; y = L ? L[1] : a.y;
        const along = d * (x - x0);
        if (a.team === team) { if (along > -C.OFFENSE_BEHIND) x = x0 - d * C.OFFENSE_BEHIND; }
        else if (along < zone + C.DEFENSE_MARGIN) x = edge;
        if (a.team === team && x >= corrLo - 0.6 && x <= corrHi + 0.6 && Math.abs(y) < half + 1) {      // keep the snap lane clear
          const side = y >= 0 ? 1 : -1; const n = laneSide[side > 0 ? 1 : 0]++;
          y = side * (half + 1.2 + n * 1.6);
        }
      }
      a.x = clamp(x, -C.FIELD_HALF + 0.6, C.FIELD_HALF - 0.6); a.y = clamp(y, -C.FIELD_HALF + 0.6, C.FIELD_HALF - 0.6);
      a.px = a.x; a.py = a.y; a.vx = a.vy = 0; a.tx = a.x; a.ty = a.y; a.kzT = 0;
      a.facing = this.teams[a.team].dir > 0 ? 0 : Math.PI;
    }
    snapper.facing = d > 0 ? Math.PI : 0;                        // straight-back snap: the snapper faces his own goal
    this.resetBall(x0, 0);
    this.ball.holder = snapper.idx; this.ball.lastTouch = snapper.idx; this.ball.lastTouchTeam = team; this.holderSince = this.time;
    r.deadline = this.time + C.SNAP_LIMIT; r.readyAt = this.time; r.formed = true;
    this.phase = 'snap'; this.snapT = C.SNAP_LIMIT;
    snapper.aiPassAt = this.time + 0.8 + this.rng.next() * 1.2;
    this.ev('formation', team, snapper.idx, `Formation: ${this.tn(team)} snap at their ${(this.u(team, x0)).toFixed(0)} m, receiver ${receiver ? receiver.d.name : 'none'}${tackler ? ', tackler ' + tackler.d.name + ' across' : ''}, neutral zone ${zone} m`, { kind });
  }
  /** Where the coach wants everyone before the rule constraints. After a score or at a period start the base formation
   *  by position group is used; after a tackle players keep their positions and move only as far as the rules require. */
  layout(r: Restart, x0: number, edge: number) {
    const m = new Map<number, [number, number]>();
    for (const a of this.ath) {
      if (!this.active(a) || a.role === 'archer') continue;
      const off = a.team === r.team, d = this.teams[r.team].dir;
      if (a.role === 'keeper') { m.set(a.idx, [this.ownGoalX(a.team) + this.teams[a.team].dir * 3, 0]); continue; }
      if (r.kind === 'snap40') {
        const ln = Math.max(0, a.line);
        const depth = off ? [14, 8, 3][ln] : [24, 12, 2][ln];
        const x = off ? x0 - d * depth : edge + d * depth;
        m.set(a.idx, [x, a.slotY * (ln === 1 ? 30 : 24)]);
      }
    }
    for (const t of [0, 1]) { const pc = this.play[t]; if (pc) for (const [i, p] of pc.spots) m.set(i, p); }
    return m;
  }
  formToss(r: Restart) {
    const team = r.team, opp = 1 - team;
    const thrower = this.ath.filter((a) => a.team === team && a.role === 'field' && this.active(a)).sort((a, b) => dist2(a.x, a.y, r.x, r.y) - dist2(b.x, b.y, r.x, r.y) || a.idx - b.idx)[0];
    if (!thrower) { this.endByForfeit(team); return; }
    for (const a of this.ath) if (this.active(a) && a.role !== 'archer') { a.frozenT = 0; a.immuneT = 0; a.thawT = 0; }
    thrower.x = r.x; thrower.y = r.y; thrower.px = r.x; thrower.py = r.y; thrower.vx = thrower.vy = 0;
    thrower.facing = Math.atan2(-r.y, -r.x * 0.3);
    for (const a of this.ath) {
      if (a.team !== opp || a.role === 'archer' || !this.active(a)) continue;
      const dd = Math.sqrt(dist2(a.x, a.y, r.x, r.y));
      if (dd < C.TOSS_IN_CLEAR) { const ang = dd > 0.01 ? Math.atan2(a.y - r.y, a.x - r.x) : Math.atan2(-r.y, -r.x); a.x = r.x + Math.cos(ang) * C.TOSS_IN_CLEAR; a.y = r.y + Math.sin(ang) * C.TOSS_IN_CLEAR; a.px = a.x; a.py = a.y; }
    }
    this.resetBall(r.x, r.y);
    this.ball.holder = thrower.idx; this.ball.lastTouch = thrower.idx; this.ball.lastTouchTeam = team; this.holderSince = this.time;
    r.snapper = thrower.idx; r.receiver = -1; r.zone = 0; r.formed = true;
    r.readyAt = this.time + C.TOSS_READY; r.deadline = this.time + C.TOSS_READY + C.TOSS_LIMIT;
    this.play[team] = coachCall(this, team, true, r); this.play[opp] = coachCall(this, opp, false, r);
    this.phase = 'snap'; this.snapT = C.TOSS_READY + C.TOSS_LIMIT;
    thrower.aiPassAt = r.readyAt + 0.3 + this.rng.next() * 1.2;
  }

  // ---------- possession ----------
  setHolder(idx: number, viaPlay: boolean) {
    const a = this.ath[idx], b = this.ball;
    b.holder = idx; b.receiver = -1; this.holderSince = this.time; b.lastTouch = idx; b.lastTouchTeam = a.team; b.inFlight = false; b.vx = b.vy = b.vz = 0;
    b.releaseTeam = -1;
    b.keeperTouchTeam = a.role === 'keeper' ? a.team : -1;
    if (b.noRecover !== idx) { b.noScore = false; b.noRecover = -1; }
    b.selfThrow = false; b.isSnap = false;
    if (this.hold) this.endHold('touch');
    this.ctrlT = 0;
    if (!viaPlay && this.poss !== a.team) this.changePossession(a.team, 'secured');
  }
  /** A fresh possession for `team`: tackle count 0, fresh 30 s, the opposing Archer gets a fresh 5 arrows (authorities.py). */
  newPossession(team: number) {
    this.matchStats.possessions[team]++;
    this.arrowsUsed[1 - team] = 0; this.quotaEpoch[1 - team]++;
    const arc = this.archerOf(1 - team); if (arc && arc.draw) { arc.draw = null; arc.act = ''; }
    this.tackleCount = 0; this.playClock = C.PLAY_CLOCK; this.dribbles = 0; this.ctrlT = 0;
  }
  changePossession(team: number, why: string) {
    const prev = this.poss;
    if (prev >= 0 && team !== prev) {
      this.possChanges++;
      if (!NOT_TURNOVER.has(why)) { this.matchStats.turnovers[prev]++; this.bump(this.matchStats.turnoverTypes[prev], why); }
      this.ev('possession', team, -1, `${this.tn(team)} gain possession (${why})`, { kind: why });
      for (const ar of this.arrows) if (!ar.resolved) this.inertArrow(ar, 'possession change', false);
    }
    this.poss = team;
    this.newPossession(team);
  }

  // ---------- scoring ----------
  scale() { return this.s.scoring === 'flat' ? C.FLAT : C.BANDED; }
  addScore(team: number, pts: number, kind: string, who: number, text: string, dist = 0, band = '') {
    const t = this.teams[team];
    t.score += pts; t.breakdown.points += pts;
    if (kind === 'carry') t.breakdown.carry += pts; else if (kind === 'thrown') t.breakdown.thrown += pts;
    else if (kind === 'half') t.breakdown.half += pts; else if (kind === 'award') t.breakdown.award += pts; else if (kind === 'own') t.breakdown.own += pts;
    if (kind === 'half' || kind === 'award') this.matchStats.pointsAward[team] += pts; else this.matchStats.pointsPlay[team] += pts;
    this.bump(this.matchStats.pointsBy[team], band || kind, pts);
    if (who >= 0 && this.ath[who].team === team) { this.ath[who].stats.points += pts; if (kind === 'carry' || kind === 'thrown') this.ath[who].stats.goals++; }
    this.ev('score', team, who, text, { pts, kind: band || kind, dist });
    this.ball.releaseTeam = -1;
    if (this.scoreStreak.team === team) this.scoreStreak.n++; else this.scoreStreak = { team, n: 1 };
    if (this.scoreStreak.n === 2) this.timeoutWanted[1 - team] = true;
    if (this.suddenDeath) { this.endMatch(); return true; }       // any score wins in sudden death
    return false;
  }
  releasePoints(dist: number) { for (const [edge, p] of this.scale().bands) if (dist < edge) return p; return 2; }

  // ---------- fouls (rules.py, discipline.py) ----------
  foul(a: Athlete, major: boolean, what: string) {
    let sanction = '';
    if (major) {
      a.majors++; a.stats.majors++; this.matchStats.majors[a.team]++;
      if (a.majors >= 2) { a.dq = true; a.excludedT = C.MAJOR_EXCL; this.matchStats.dqs[a.team]++; sanction = 'second major: DISQUALIFIED'; }
      else { a.excludedT = C.MAJOR_EXCL; sanction = '120 s exclusion'; }
    } else {
      a.minors++; a.stats.minors++; this.matchStats.minors[a.team]++;
      if (a.minors >= 5) { a.dq = true; a.excludedT = C.MINOR_EXCL; this.matchStats.dqs[a.team]++; sanction = 'fifth minor: DISQUALIFIED'; }
      else if (a.minors === 4) { a.excludedT = C.MINOR_EXCL; sanction = 'fourth minor: 60 s exclusion'; }
    }
    this.ev('foul', a.team, a.idx, `${major ? 'MAJOR' : 'Minor'}: ${what} — ${this.nm(a)}${sanction ? ' — ' + sanction : ''}`, { kind: major ? 'major' : 'minor' });
    if (!this.active(a)) { if (this.ball.holder === a.idx) this.dropBall(a); a.draw = null; a.block = null; a.x = 0; a.y = a.team ? 54 : -54; a.vx = a.vy = 0; if (a.role === 'archer') a.z = 0; }
    this.say(major ? 'MAJOR FOUL' : 'FOUL', a.team);
    if (this.squad.filter((q) => q.team === a.team && !q.dq && !q.injured && q.excludedT <= 0).length < 12) this.endByForfeit(a.team);
    return sanction;
  }
  /** Minor by the team without possession. At tackle count 0: a half goal (periods 1-3) or a full-goal award (period 4,
   *  overtime) and the OFFENCE KEEPS THE BALL (scrimmage at the spot, count 0, fresh 30 s). Otherwise count -1 (discipline.py). */
  defenceMinor(a: Athlete, what: string, x?: number, y?: number) {
    const off = 1 - a.team;
    const h = this.ball.holder >= 0 ? this.ath[this.ball.holder] : null;
    const bx = x ?? (h ? h.x : this.ball.x), by = y ?? (h ? h.y : this.ball.y);
    const count = this.tackleCount;
    const sanction = this.foul(a, false, what);
    if (this.phase === 'final') return;
    if (count === 0) {
      const full = this.period >= 4;
      const pts = full ? this.scale().award : this.scale().half;
      this.blow('foul', `Defence minor at count 0 — ${full ? 'GOAL AWARDED' : 'HALF GOAL'}`, `${this.nm(a)}: ${what}. ${this.tn(off)} +${pts} and keep the ball: scrimmage at the spot, fresh 30 s.${sanction ? ' ' + sanction + '.' : ''}`, a.team, a.idx);
      const ended = this.addScore(off, pts, full ? 'award' : 'half', -1, `${this.tn(off)}: ${full ? 'full-goal award' : 'half goal'} (defence minor at count 0: ${what}) +${pts}`);
      this.say(full ? 'GOAL AWARDED' : 'HALF GOAL', off);
      if (ended) return;
      this.award(off, bx, by, 'defence_minor', false, 1.4, { snapper: h && h.team === off ? h.idx : -1, count: 0 });
      this.playClock = C.PLAY_CLOCK;
      return;
    }
    this.blow('foul', `Defence minor — ${this.tn(a.team)}`, `${this.nm(a)}: ${what}. Tackle count back to ${count - 1}; ${this.tn(off)} scrimmage at the spot.${sanction ? ' ' + sanction + '.' : ''}`, a.team, a.idx);
    this.award(off, bx, by, 'defence_minor', false, 1.3, { snapper: h && h.team === off ? h.idx : -1, count: count - 1 });
  }
  /** Minor by the team in possession: tackle count +1 and a scrimmage at the spot; at the last count a turnover. */
  offenceMinor(a: Athlete, what: string, x: number, y: number) {
    const sanction = this.foul(a, false, what);
    if (this.phase === 'final') return;
    const count = this.tackleCount + 1;
    if (count >= C.TACKLES_PER_POSS) {
      this.blow('foul', `Offence minor — turnover`, `${this.nm(a)}: ${what} at tackle count ${count - 1}.${sanction ? ' ' + sanction + '.' : ''}`, a.team, a.idx);
      this.award(1 - a.team, x, y, 'offence_minor_turnover', true);
    } else {
      this.blow('foul', `Offence minor — ${this.tn(a.team)}`, `${this.nm(a)}: ${what}. Tackle count +1 (now ${count}); scrimmage at the foul spot.${sanction ? ' ' + sanction + '.' : ''}`, a.team, a.idx);
      this.award(a.team, x, y, 'minor_count_plus', false, 1.3, { snapper: this.active(a) && a.role === 'field' ? a.idx : -1, count });
    }
  }
  /** Major: the fouled team scrimmages at the spot (at the goal line if inside a Keeper Zone); offender excluded. */
  majorFoul(a: Athlete, what: string, x: number, y: number) {
    const fouled = 1 - a.team;
    const sanction = this.foul(a, true, what);
    if (this.phase === 'final') return;
    const z = this.zoneOf(x, y); if (z) x = z;
    this.blow('foul', `MAJOR FOUL — ${this.tn(a.team)}`, `${this.nm(a)}: ${what}. ${sanction}; ${this.tn(fouled)} scrimmage at the spot.`, a.team, a.idx, 4);
    this.award(fouled, x, y, 'major', false, 1.6);
  }
  /** Offside at a scrimmage (rules.py): defence: count -1 (not below 0), spot 5 m forward; offence: count +1, spot 5 m back
   *  (a turnover at the last count). A snap not made within 10 s is offence offside. */
  offside(side: 'offence' | 'defence', who: Athlete | null, rule: string) {
    const r = this.restart; if (!r) return;
    const team = r.team, d = this.teams[team].dir, count = this.tackleCount;
    this.hold = null;
    this.ev('offside', side === 'offence' ? team : 1 - team, who ? who.idx : -1, `${side === 'offence' ? 'Offence' : 'Defence'} offside (${rule})${who ? ': ' + who.d.name : ''}`, { kind: rule });
    const why = rule === 'snap_timeout' ? 'Snap not made within 10 s' : rule === 'snap_lane' ? `${who ? this.nm(who) : 'A player'} in the snap lane at the snap` : `${who ? this.nm(who) : 'A player'} into the neutral zone`;
    if (side === 'offence' && count + 1 >= C.TACKLES_PER_POSS) {
      this.blow('turnover', 'Offence offside — turnover', `${why} at the last tackle count. ${this.tn(1 - team)} ball.`, 1 - team, who ? who.idx : -1);
      this.say('TURNOVER', 1 - team);
      this.award(1 - team, r.x - d * 5, r.y, 'turnover', true);
      return;
    }
    const nx = r.x + d * (side === 'defence' ? 5 : -5);
    this.blow('foul', `${side === 'offence' ? 'Offence' : 'Defence'} offside`, `${why}. Tackle count ${side === 'offence' ? '+1' : '-1 (not below 0)'}, spot moves 5 m ${side === 'offence' ? 'back' : 'forward'}.`, side === 'offence' ? team : 1 - team, who ? who.idx : -1, 2.6);
    this.award(team, nx, r.y, 'offside', false, 0.9, { snapper: r.snapper, tackler: r.tackler, count: side === 'defence' ? Math.max(0, count - 1) : count + 1, clockRuns: r.clockRuns });
  }

  dropBall(a: Athlete) {
    const b = this.ball;
    b.holder = -1; b.x = a.x; b.y = a.y; b.z = 1.0; b.vx = a.vx * 0.5 + this.rng.range(-1, 1); b.vy = a.vy * 0.5 + this.rng.range(-1, 1); b.vz = 1;
    b.inFlight = true; b.isShot = false; b.passer = -1; b.receiver = -1; b.passId++; b.releaseTeam = -1; b.selfThrow = false;
    a.noCatchT = 0.6;
    this.handoff = null;
  }

  /** Bench window at every dead ball: replacements, planned rotation, coach timeouts. */
  benchWindow() {
    for (const t of [0, 1] as const) {
      for (let i = 0; i < this.ath.length; i++) {
        const a = this.ath[i];
        if (a.team !== t || !a.onField) continue;
        if ((a.dq && a.excludedT <= 0) || a.injured) this.substitute(i, a.injured ? 'injury replacement' : 'replacement after disqualification');
      }
      if (!this.ath.some((a) => a.team === t && a.role === 'keeper' && a.onField && !a.dq && !a.injured)) {
        const f = this.ath.filter((a) => a.team === t && a.role === 'field' && this.active(a)).sort((p, q) => q.d.skills.catching - p.d.skills.catching || p.idx - q.idx)[0];
        if (f) { f.role = 'keeper'; this.ev('sub', t, f.idx, `${f.d.name} takes the Keeper position`); }
      }
      if (this.squad.filter((a) => a.team === t && !a.dq && !a.injured).length < 12) { this.endByForfeit(t); return; }
      if (!this.teams[t].human) {
        const late = (this.period === 4 || this.period === 5) && this.clock <= 60 && this.teams[t].score <= this.teams[1 - t].score && this.lateTrigger[t] !== this.period;
        if (late) { this.lateTrigger[t] = this.period; this.timeoutWanted[t] = true; }
        if (this.timeoutWanted[t]) { this.timeoutWanted[t] = false; this.takeTimeout(t, late ? 'late and not ahead' : 'opponent scored twice in a row'); }
      }
    }
    this.rotation.window();
  }
  /** Swap the athlete in slot `i` for a given reserve (or the best same-role reserve). Returns false when none is available. */
  substitute(i: number, why: string, incoming?: Athlete): boolean {
    const out = this.ath[i];
    const pool = incoming ? [incoming] : this.squad.filter((r) => r.team === out.team && !r.onField && !r.dq && !r.injured && r.excludedT <= 0 && r.d.id !== out.d.id &&
      (out.role === 'field' ? r.d.pos !== 'KPR' && r.d.pos !== 'ARC' : out.role === 'keeper' ? r.d.pos === 'KPR' : r.d.pos === 'ARC'));
    if (!pool.length) return false;
    const inn = pool.sort((p, q) => (q.d.group === out.d.group ? 1 : 0) - (p.d.group === out.d.group ? 1 : 0) || q.stamina - p.stamina || q.d.ovr - p.d.ovr || (p.d.id < q.d.id ? -1 : 1))[0];
    inn.idx = i; inn.onField = true; inn.role = out.role; inn.line = out.line; inn.slotY = out.slotY;
    inn.x = out.dq || out.injured ? 0 : out.x; inn.y = out.dq || out.injured ? (out.team ? 49 : -49) : out.y; inn.px = inn.x; inn.py = inn.y; inn.vx = inn.vy = 0; inn.z = 0;
    inn.frozenT = inn.recoverT = inn.immuneT = inn.thawT = inn.groundedT = inn.stumbleT = 0; inn.mem = new Map(); inn.nextThink = 0; inn.draw = null; inn.block = null;
    out.onField = false; out.idx = -1; out.draw = null; out.block = null;
    this.ath[i] = inn;
    if (inn.role === 'archer') this.placeArcher(inn);
    if (this.restart && this.phase === 'dead') { if (this.restart.snapper === i) this.restart.snapper = -1; if (this.restart.tackler === i) this.restart.tackler = -1; }
    this.matchStats.subs[out.team]++;
    this.ev('sub', out.team, i, `Substitution ${this.tn(out.team)}: ${inn.d.name} on for ${out.d.name} (${why})`, { kind: why });
    return true;
  }
  canTimeout(team: number) {
    if (this.suddenDeath || this.timeoutsLeft[team] <= 0 || this.phase === 'final' || this.phase === 'break' || this.phase === 'pregame') return false;
    return this.phase !== 'live' || this.poss === team;
  }
  callTimeout(team: number): boolean { return this.takeTimeout(team, 'called by the team'); }
  takeTimeout(team: number, why: string): boolean {
    if (!this.canTimeout(team)) return false;
    this.timeoutsLeft[team]--; this.matchStats.timeouts[team]++;
    this.ev('timeout', team, -1, `Timeout ${this.tn(team)} (${why}); ${this.timeoutsLeft[team]} left`);
    this.blow('timeout', `Timeout — ${this.tn(team)}`, `45 seconds (${why}). Both clocks stop; the play clock resumes with the same time. ${this.timeoutsLeft[team]} left this half.`, team, -1, 3);
    for (const a of this.squad) a.stamina = reserveAfter(a.stamina, a.a.stamina, 0, C.TIMEOUT_LEN, true);
    if (this.phase === 'live') {
      const h = this.ball.holder >= 0 ? this.ath[this.ball.holder] : null;
      const bx = h ? h.x : this.ball.x, by = h ? h.y : this.ball.y, keep = this.tackleCount, pc = this.playClock;
      this.award(team, bx, by, 'timeout', false, 2, { snapper: h ? h.idx : -1, count: keep, clockRuns: false });
      this.playClock = pc;
    } else if (this.phase === 'dead') this.phaseT += 1.5;
    else if (this.phase === 'snap' && this.restart) this.restart.deadline = Math.max(this.restart.deadline, this.time + (this.restart.kind === 'toss' ? C.TOSS_LIMIT : C.SNAP_LIMIT));
    return true;
  }

  // ---------- actions ----------
  throwBall(a: Athlete, tx: number, ty: number, tz: number, speed: number, isShot: boolean, receiver = -1) {
    const b = this.ball;
    a.facing = Math.atan2(ty - a.y, tx - a.x);
    const acc01 = technique(a.d.skills.throwAccuracy / 100, a.stamina);
    const errDeg = Math.max(0.15, 3 * (1 - clamp((acc01 - 0.4) / 0.6, 0, 1))) * (a.intent.sprint ? 1.3 : 1);
    const sx = a.x + Math.cos(a.facing) * 0.4, sy = a.y + Math.sin(a.facing) * 0.4, sz = Math.min(a.body.reach * 0.8, a.body.height * 0.95);
    const d0 = Math.sqrt(dist2(sx, sy, tx, ty)) + 1e-6;
    const ang = Math.atan2(ty - sy, tx - sx) + this.rng.gauss() * errDeg * Math.PI / 180;
    tx = sx + Math.cos(ang) * d0; ty = sy + Math.sin(ang) * d0; tz += this.rng.gauss() * Math.tan(errDeg * Math.PI / 180) * d0 * 0.5;
    let ax = tx, ay = ty, az = tz, vx = 0, vy = 0, vz = 0, T = 0.1;
    for (let it = 0; it < 4; it++) {            // drag-aware shooting method against the engine's own integrator
      const dx = ax - sx, dy = ay - sy, dh = Math.sqrt(dx * dx + dy * dy), dz = az - sz;
      T = Math.max(0.06, dh / speed);
      vx = dx / T; vy = dy / T; vz = dz / T + 0.5 * PHYS.G * T;
      if (it === 3) break;
      const p = { x: sx, y: sy, z: sz, vx, vy, vz };
      const n = Math.max(1, Math.round(T / C.DT));
      for (let k = 0; k < n; k++) ballStep(p, C.DT);
      ax += tx - p.x; ay += ty - p.y; az += clamp(tz - p.z, -2, 2);
    }
    Object.assign(b, { holder: -1, x: sx, y: sy, z: sz, vx, vy, vz, inFlight: true, passer: a.idx, isShot, shotTeam: a.team, lastTouch: a.idx, lastTouchTeam: a.team });
    b.receiver = receiver; b.passId++; b.releaseTeam = a.team; b.selfThrow = true; b.isSnap = false;
    if (a.role === 'keeper') b.keeperTouchTeam = a.team;
    b.releaseDist = Math.sqrt(dist2(a.x, a.y, this.oppGoalX(a.team), 0));
    a.act = isShot ? 'shoot' : 'throw'; a.actT = 0.35; a.noCatchT = 0.3;
    if (this.phase === 'snap') this.snapRelease(a);
    if (isShot) a.stats.shots++; else a.stats.passAtt++;
    if (receiver >= 0) this.ath[receiver].aiPassAt = this.time;
  }
  /** The snap or toss leaves the taker's hands: live play; a scrimmage snap starts the snap hold. */
  snapRelease(a: Athlete) {
    const r = this.restart!;
    if (r.kind === 'toss') { this.ball.noScore = true; this.ball.noRecover = a.idx; this.ev('snap', a.team, a.idx, `${a.d.name} tosses in`); }
    else {
      this.ball.isSnap = true;
      this.hold = { x0: r.x, team: r.team, zone: r.zone };
      this.ev('snap', a.team, a.idx, `${a.d.name} snaps to ${r.receiver >= 0 ? this.ath[r.receiver].d.name : 'the receiver'}`);
    }
    this.playStart = this.time;
    this.phase = 'live';
  }
  passTo(a: Athlete, r: Athlete) {
    const d = Math.sqrt(dist2(a.x, a.y, r.x, r.y));
    // a ball moved to a teammate within reach is a hand-off: delay 150 x (1.35 - 0.5 x Ball Handling) ms (handoff_block.py)
    if (this.phase === 'live' && d <= acquisitionRadius(a.body) + acquisitionRadius(r.body) && !this.handoff) {
      const delay = 0.15 * (1.35 - 0.5 * a.d.skills.ballHandling / 100);
      this.handoff = { from: a.idx, to: r.idx, due: this.time + delay };
      a.act = 'throw'; a.actT = delay; a.stats.passAtt++;
      return;
    }
    const speed = Math.min(plannedPassSpeed(technique(r.d.skills.catching / 100, r.stamina), a.a.maxThrow, d), a.a.maxThrow);
    const T = d / speed;
    const L = C.FIELD_HALF - 2;
    this.throwBall(a, clamp(r.x + r.vx * T * 0.9, -L, L), clamp(r.y + r.vy * T * 0.9, -L, L), Math.min(1.6, r.body.handHeight + 0.3), speed, false, r.idx);
  }
  /** Straight-back snap to the designated receiver. */
  snapTo(a: Athlete) {
    const r = this.restart!; const rc = r.receiver >= 0 ? this.ath[r.receiver] : null;
    if (!rc) return;
    const d = Math.sqrt(dist2(a.x, a.y, rc.x, rc.y));
    a.facing = Math.atan2(rc.y - a.y, rc.x - a.x);
    this.throwBall(a, rc.x, rc.y, Math.min(1.5, rc.body.handHeight + 0.3), Math.max(8, Math.min(14, d * 1.6)), false, rc.idx);
  }
  shoot(a: Athlete) {
    const gx = this.oppGoalX(a.team);
    const ty = this.rng.range(-1.9, 1.9), tz = this.rng.range(0.5, 1.9);
    const d = Math.sqrt(dist2(a.x, a.y, gx, 0));
    this.throwBall(a, gx + Math.sign(gx) * 0.6, ty, tz, a.a.maxThrow * 0.9, true);
    this.ev('shot', a.team, a.idx, `${a.d.name} shoots from ${d.toFixed(1)} m`, { dist: d });
  }
  completeHandoff() {
    const h = this.handoff; if (!h || this.time < h.due) return;
    this.handoff = null;
    const a = this.ath[h.from], r = this.ath[h.to];
    if (this.ball.holder !== a.idx) return;
    const d = Math.sqrt(dist2(a.x, a.y, r.x, r.y));
    if (this.canAct(r) && d <= acquisitionRadius(a.body) + acquisitionRadius(r.body) + 1) {
      a.stats.passComp++; a.stats.handoffs++; r.stats.catches++;
      this.ev('handoff', a.team, r.idx, `${a.d.name} hands off to ${r.d.name}`);
      this.ball.holder = -1; this.setHolder(r.idx, true);
      r.act = 'catch'; r.actT = 0.25;
    } else {
      this.ev('handoff_fumble', a.team, a.idx, `${a.d.name}'s hand-off goes loose`);
      this.dropBall(a);
    }
  }

  /** Tackle attempt with the contact-layer choices. */
  tryTackle(a: Athlete) {
    if (a.stumbleT > 0 || a.actT > 0) return;
    const b = this.ball;
    if (b.holder < 0) return;
    const c = this.ath[b.holder];
    if (c.team === a.team) return;
    const d = Math.sqrt(dist2(a.x, a.y, c.x, c.y));
    if (d > this.tackleReach(a, c)) return;
    a.act = 'tackle'; a.actT = 0.45;
    if (this.keeperProtected(c)) { this.majorFoul(a, 'contact on a protected Keeper', c.x, c.y); return; }
    if (c.frozenT > 0) { this.majorFoul(a, 'contact with a frozen player', c.x, c.y); return; }
    if (c.thawT > 0) { this.majorFoul(a, 'contact within 1 s of a thaw', c.x, c.y); return; }
    if (this.poss !== c.team) this.changePossession(c.team, this.secureWhy); // tackled inside the 500 ms control time: the turnover is the catch or pickup that made him carrier
    const res = resolveTackle(this, a, c);
    if (res === 'evaded') { a.stumbleT = 0.7; this.ev('evade', c.team, c.idx, `${c.d.name} ${c.intent.contact === 'dodge' ? 'dodges' : 'beats'} ${a.d.name}`, { kind: c.intent.contact }); return; }
    if (res === 'missed') { if (this.rng.chance(0.85 - 0.4 * a.a.balance)) a.stumbleT = a.intent.contact === 'hit_stick' ? 1.3 : 0.9; a.vx *= 0.4; a.vy *= 0.4; c.vx *= 0.85; c.vy *= 0.85; this.ev('missed_tackle', a.team, a.idx, `${a.d.name} misses ${c.d.name}`, { kind: a.intent.contact || 'drive' }); return; }
    if (res === 'contained') { c.vx *= 0.35; c.vy *= 0.35; a.vx = c.vx; a.vy = c.vy; a.actT = 0.25; return; }
    this.groundCarrier(a, c, res === 'big');
  }
  groundCarrier(a: Athlete, c: Athlete, big: boolean) {
    a.stats.tackles++;
    c.groundedT = 1.4; c.act = 'tackled'; c.actT = 1.4; c.vx *= 0.2; c.vy *= 0.2; c.stats.knockdowns++;
    const count = this.tackleCount;
    this.ev('tackle', a.team, a.idx, `${a.d.name} grounds ${c.d.name} (tackle ${count + 1})`, { kind: big ? 'big' : 'normal' });
    if (this.rng.chance(injuryChance(c.a.durability) * (big ? 2.5 : 1))) {
      c.injured = true; this.matchStats.injuries[c.team]++;
      this.ev('injury', c.team, c.idx, `${c.d.name} is injured and leaves the field`);
      this.blow('injury', `Injury stoppage — ${this.tn(c.team)}`, `${this.nm(c)} cannot continue and is replaced at once. No timeout charged, no tackle-count penalty.`, c.team, c.idx);
    }
    let cx = c.x; const cy = c.y;
    if (count + 1 >= C.TACKLES_PER_POSS) {
      c.stats.turnovers++;
      this.say(big ? 'BIG HIT — TURNOVER' : 'TURNOVER', a.team);
      if (!c.injured) this.blow('turnover', `Tackle ${count + 1} — turnover`, `${this.nm(a)} grounds ${this.nm(c)}. ${this.tn(a.team)} scrimmage.`, a.team, a.idx);
      this.award(a.team, cx, cy, 'nth_tackle', true);
    } else {
      this.say(big ? 'BIG HIT!' : 'TACKLE!', a.team, 1.0);
      const gx = this.oppGoalX(c.team);
      if (count === 0 && Math.abs(gx - cx) < 10) cx = gx - this.teams[c.team].dir * 10;     // first tackle inside 10 m moves out (rules.py)
      const left = C.TACKLES_PER_POSS - count - 1;
      if (!c.injured) this.blow('info', `Tackle ${count + 1} — scrimmage`, `${this.nm(a)} grounds ${this.nm(c)}. ${this.tn(c.team)} keep the ball; ${c.d.name} snaps straight back with ${a.d.name} across the neutral zone. ${left} more tackle${left === 1 ? '' : 's'} and it turns over.`, c.team, a.idx, 2.4);
      this.award(c.team, cx, cy, count === 0 ? 'first_tackle' : 'retained_tackle', false, 1.2, { snapper: c.injured ? -1 : c.idx, tackler: a.idx, count: count + 1 });
    }
  }

  // ---------- Archer (archer_cycle.py, archery.py) ----------
  /** Release legality, judged at release (archery.py). */
  arrowLegal(archer: Athlete, target: Athlete) {
    if (!this.active(archer) || archer.role !== 'archer') return false;
    if (!target || target.team === archer.team || !this.active(target) || target.role !== 'field') return false;
    if (target.frozenT > 0 || target.immuneT > 0) return false;
    if (this.zoneOf(target.x, target.y)) return false;
    if (this.poss !== target.team) return false;
    const cost = this.ball.holder === target.idx || this.ball.receiver === target.idx ? C.CARRIER_FREEZE_COST : 1;
    return this.freezePointsRemaining(archer.team) >= cost;
  }
  /** Draw-aim-release cycle from Strength and Archery Accuracy (archer_cycle.py). */
  drawCycle(archer: Athlete) {
    const s = archer.a.strength, acc = (archer.d.skills.archeryAccuracy ?? 70) / 100;
    return { draw: 1 * (1 + 0.6 * (0.70 - s)), aim: 0.8 * (1 + 0.6 * (0.70 - acc)), maxHold: 4.5 * (1 + 0.6 * (s - 0.70)) };
  }
  startDraw(archer: Athlete, target: Athlete) {
    if (archer.draw || this.arrowsRemaining(archer.team) <= 0 || this.phase === 'final' || archer.actT > 0) return;
    const cyc = this.drawCycle(archer);
    archer.draw = { target: target.idx, due: this.time + cyc.draw + cyc.aim, start: this.time, maxHold: cyc.maxHold };
    archer.act = 'draw'; archer.actT = cyc.draw + cyc.aim;
    this.ev('archer_draw', archer.team, archer.idx, `${archer.d.name} draws on ${target.d.name}`);
  }
  archerStep(archer: Athlete) {
    const dr = archer.draw; if (!dr) return;
    if (archer.intent.abort || this.time - dr.start > dr.maxHold + 2) { archer.draw = null; archer.act = ''; archer.actT = 0; this.ev('archer_abort', archer.team, archer.idx, `${archer.d.name} lowers the bow`); return; }
    if (this.time < dr.due) return;
    archer.draw = null; archer.act = '';
    const t = this.ath[dr.target];
    if (t) this.shootArrow(archer, t);
  }
  shootArrow(archer: Athlete, target: Athlete) {
    if (this.arrowsRemaining(archer.team) <= 0) return;
    archer.act = 'shoot'; archer.actT = 0.3; archer.lastFire = this.time;
    // released with the ball dead, before the snap or during the snap hold: inert, no foul, not charged (archery.py)
    if (this.phase !== 'live' || this.hold) { this.ev('arrow_inert', archer.team, archer.idx, `${archer.d.name}'s arrow is inert (${this.hold ? 'snap hold' : 'ball not live'})`); return; }
    this.arrowsUsed[archer.team]++; archer.stats.arrows++;
    if (!this.arrowLegal(archer, target)) {
      this.matchStats.arrowsIllegal[archer.team]++;
      const why = target.role !== 'field' ? 'arrow at a Keeper or Archer' : target.frozenT > 0 ? 'arrow at a frozen player' : target.immuneT > 0 ? 'arrow at an immune player' : this.zoneOf(target.x, target.y) ? 'arrow at a player inside a Keeper Zone' : this.poss !== target.team ? 'arrow at a player not in possession' : 'arrow without the freeze points for it';
      this.ev('arrow_illegal', archer.team, archer.idx, `${archer.d.name}: illegal ${why} (${target.d.name}); arrow forfeited`, { kind: why });
      if (this.poss === archer.team) this.offenceMinor(archer, why, this.ball.x, this.ball.y);
      else this.defenceMinor(archer, why);
      return;
    }
    this.matchStats.arrowsLegal[archer.team]++;
    const oz = C.PLATFORM_H + 0.72 * archer.body.height, az = target.body.height * 0.55;
    const d = hyp(archer.x - target.x, archer.y - target.y, oz - az);
    const tof = d / C.ARROW_SPEED;
    const acc = (archer.d.skills.archeryAccuracy ?? 70) / 100;
    const sigma = 0.2 + (1 - technique(acc, archer.stamina)) * 1.3 + d * 0.008;
    const ax = target.x + target.vx * tof + this.rng.gauss() * sigma, ay = target.y + target.vy * tof + this.rng.gauss() * sigma;
    const dx = ax - archer.x, dy = ay - archer.y, dzz = az - oz + 0.5 * C.G * tof * tof, n = hyp(dx, dy, dzz);
    const receiver = this.ball.holder < 0 && this.ball.receiver >= 0 ? this.ball.receiver : -1;
    this.arrows.push({ team: archer.team, x: archer.x, y: archer.y, z: oz, vx: dx / n * C.ARROW_SPEED, vy: dy / n * C.ARROW_SPEED, vz: dzz / n * C.ARROW_SPEED, target: target.idx, life: 1.2, tx: ax, ty: ay, resolved: false, receiver, epoch: this.quotaEpoch[archer.team] });
    this.ev('arrow', archer.team, archer.idx, `${archer.d.name} fires at ${target.d.name}`);
  }
  inertArrow(ar: Arrow, why: string, refund = true) {
    ar.resolved = true; ar.life = 0.2;
    if (refund && ar.epoch === this.quotaEpoch[ar.team]) this.arrowsUsed[ar.team] = Math.max(0, this.arrowsUsed[ar.team] - 1);
    this.ev('arrow_inert', ar.team, -1, `arrow inert (${why})`);
  }
  /** Ballistic arrows (gravity, exponential drag 0.06/s), swept against every body cylinder: radius + 4.5 cm,
   *  between 12 % of height and the top of the head. First body hit wins (archery.py). */
  arrowsStep(dt: number) {
    for (const ar of this.arrows) {
      if (ar.resolved) { ar.life -= dt; continue; }
      const ox = ar.x, oy = ar.y, oz = ar.z;
      const drag = Math.exp(-C.ARROW_DRAG * dt);
      ar.x += ar.vx * dt; ar.y += ar.vy * dt; ar.z += ar.vz * dt - 0.5 * C.G * dt * dt;
      ar.vx *= drag; ar.vy *= drag; ar.vz = (ar.vz - C.G * dt) * drag; ar.life -= dt;
      let hit: Athlete | null = null, hf = 2;
      for (const p of this.ath) {
        if (!this.active(p) || p.role === 'archer') continue;
        const sx = ar.x - ox - (p.x - p.px), sy = ar.y - oy - (p.y - p.py), sl = sx * sx + sy * sy;
        let f = sl > 0 ? ((p.px - ox) * sx + (p.py - oy) * sy) / sl : 0; f = clamp(f, 0, 1);
        const cx = ox + sx * f - p.px, cy = oy + sy * f - p.py;
        const z = oz + (ar.z - oz) * f;
        if (cx * cx + cy * cy < (p.body.radius + 0.045) ** 2 && z >= 0.12 * p.body.height && z <= p.body.height && f < hf) { hf = f; hit = p; }
      }
      if (hit) { ar.resolved = true; ar.life = 0.3; ar.x = hit.x; ar.y = hit.y; this.arrowImpact(ar, hit); }
      else if (ar.z <= 0 || ar.life <= 0 || Math.abs(ar.x) > 80 || Math.abs(ar.y) > 90) { ar.resolved = true; ar.life = 0.2; this.ev('arrow_miss', ar.team, -1, 'arrow misses'); }
    }
    this.arrows = this.arrows.filter((a) => a.life > 0);
  }
  /** A strike freezes a player for 5 s if he is an opponent, not frozen or immune, not inside a Keeper Zone, and the
   *  Archer's team has the points: 2 for the ball carrier or the receiver of the pass in flight at release, else 1. */
  arrowImpact(ar: Arrow, p: Athlete) {
    const archer = this.ath.find((a) => a.team === ar.team && a.role === 'archer');
    if (p.team === ar.team) { this.ev('arrow_inert', ar.team, p.idx, 'arrow strikes a teammate: no effect'); return; }
    if (p.role !== 'field' || p.frozenT > 0 || p.immuneT > 0 || this.zoneOf(p.x, p.y)) { this.ev('arrow_inert', ar.team, p.idx, `arrow strikes ${p.d.name}: no effect`); return; }
    const cost = this.ball.holder === p.idx || ar.receiver === p.idx ? C.CARRIER_FREEZE_COST : 1;
    if (this.freezePointsRemaining(ar.team) < cost) { this.ev('arrow_inert', ar.team, p.idx, 'arrow strike: not enough freeze points'); return; }
    this.freezeUsed[ar.team] += cost; this.matchStats.freezePoints[ar.team] += cost;
    if (archer) archer.stats.arrowHits++;
    p.frozenT = C.FREEZE_TIME; p.vx = p.vy = 0; p.act = 'frozen'; p.block = null;
    for (const q of this.ath) if (q.block && q.block.def === p.idx) q.block = null;
    this.ev('freeze', ar.team, archer ? archer.idx : -1, `ARROW HIT: ${p.d.name} frozen 5 s (${cost} point${cost > 1 ? 's' : ''})`, { pts: cost, kind: cost > 1 ? 'carrier' : 'off_ball' });
    this.say('ARROW HIT — FROZEN', ar.team, 1.2);
    if (this.ball.holder === p.idx) this.dropBall(p);
    if (this.handoff && (this.handoff.from === p.idx || this.handoff.to === p.idx)) this.handoff = null;
  }

  // ---------- main step ----------
  step() {
    if (this.phase === 'final' || this.phase === 'break' || this.phase === 'pregame') return;
    const dt = C.DT;
    this.tick++; this.time += dt;
    if (this.tick % 3600 === 0) this.checkpoints.push(this.hash());
    if (this.catchFx.length) { for (const f of this.catchFx) f.t -= dt; this.catchFx = this.catchFx.filter((f) => f.t > 0); }
    if (this.flash) { this.flash.t -= dt; if (this.flash.t <= 0) this.flash = null; }
    if (this.whistle) { this.whistle.t -= dt; if (this.whistle.t <= 0) this.whistle = null; }
    for (const a of this.ath) { a.px = a.x; a.py = a.y; }
    this.updateBudgetHud();

    if (this.phase === 'dead') {
      this.phaseT -= dt;
      this.runPlayClockDead(dt);
      if ((this.phase as Phase) !== 'dead') return;
      for (const a of this.ath) this.timers(a, dt, false);
      this.moveAll(dt, true);
      this.ballPhysics(dt, false);
      this.arrowsStep(dt);
      if (this.phaseT <= 0 && this.pending) {
        this.benchWindow();
        if ((this.phase as Phase) === 'final') return;
        if (this.phaseT > 0) return;
        const p = this.pending; this.pending = null; if (p) p();
      }
      return;
    }

    // intents (HumanController / AIController -> intent; the engine resolves intent -> motor command -> outcome)
    for (const a of this.ath) {
      if (!this.active(a)) { a.intent = NO_INTENT(); continue; }
      const t = this.teams[a.team];
      const hi = this.humanIntent[a.team];
      if (t.human && hi && a.idx === t.selected) a.intent = hi;
      else if (t.human && hi && a.role === 'archer' && (hi.fire >= 0 || hi.abort)) a.intent = { ...NO_INTENT(), fire: hi.fire, abort: hi.abort };
      else {
        if (this.time >= a.nextThink) { aiThink(this, a); a.nextThink = this.time + a.a.react * this.diffFor(a.team).react * (0.8 + this.rng.next() * 0.4); }
        a.intent = aiSteer(this, a);
      }
    }
    for (const t of [0, 1]) if (this.humanIntent[t]) this.humanIntent[t] = { ...this.humanIntent[t]!, pass: -1, shoot: false, tackle: false, fire: -1, abort: false };

    if (this.phase === 'snap') { this.snapPhase(dt); const ph = this.phase as Phase; if (ph !== 'live' && ph !== 'snap') return; }

    // actions in a fixed order (deterministic)
    for (let i = 0; i < this.ath.length; i++) {
      const a = this.ath[i];
      if (!this.active(a)) continue;
      const it = a.intent;
      if (a.role === 'archer') {
        if (this.phase === 'live' && it.fire >= 0 && this.ath[it.fire] && !a.draw) this.startDraw(a, this.ath[it.fire]);
        this.archerStep(a);
        if (this.phase !== 'live' && this.phase !== 'snap') break;
        continue;
      }
      if (this.phase !== 'live') continue;
      if (!this.canAct(a)) continue;
      if (this.ball.holder === a.idx && a.actT <= 0 && !this.handoff) {
        if (it.shoot) this.shoot(a);
        else if (it.pass >= 0 && this.ath[it.pass] && this.active(this.ath[it.pass]) && it.pass !== a.idx) this.passTo(a, this.ath[it.pass]);
      } else if (it.tackle) this.tryTackle(a);
      if (this.phase !== 'live') break;
    }
    if (this.phase !== 'live' && this.phase !== 'snap') return;

    const live = this.phase === 'live';
    for (const a of this.ath) this.timers(a, dt, live);
    if (live) this.rotation.tick(dt);
    this.moveAll(dt, false);
    if (live) blockStep(this, dt);
    this.completeHandoff();
    this.arrowsStep(dt);
    if (this.phase !== 'live' && this.phase !== 'snap') return;
    this.ballPhysics(dt, live);
    if (this.phase !== 'live' && this.phase !== 'snap') return;
    if (this.hold) this.holdStep();
    if (this.phase !== 'live' && this.phase !== 'snap') return;
    if (this.phase === 'live') this.rules(dt);
  }
  updateBudgetHud() {
    for (const t of [0, 1]) { this.teams[t].arrowsLeft = this.arrowsRemaining(t); this.teams[t].freezesLeft = this.freezePointsRemaining(t); }
  }
  /** While a tackle scrimmage is being set the play clock keeps running if more than 10 s were left (rules.py). */
  runPlayClockDead(dt: number) {
    const r = this.restart;
    if (!r || !r.clockRuns) return;
    this.playClock -= dt;
    if (this.playClock <= 0) this.playClockExpired(r.x, r.y);
  }
  playClockExpired(x: number, y: number) {
    const opp = 1 - this.poss;
    this.blow('turnover', 'Play clock expired — turnover', `30 s without a score. ${this.tn(opp)} scrimmage at the spot or their own 40 m line.`, opp, -1);
    this.say('TURNOVER', opp);
    this.award(opp, x, y, 'possession_expiry', true);
  }
  /** Before the snap: neutral zone closed (offside), snap deadline, toss timing (formation.py, rules.py). */
  snapPhase(dt: number) {
    const r = this.restart!; const b = this.ball;
    this.snapT = Math.max(0, r.deadline - this.time);
    if (r.clockRuns) { this.playClock -= dt; if (this.playClock <= 0) { this.playClockExpired(r.x, r.y); return; } }
    const s = this.ath[r.snapper];
    if (r.kind === 'toss') {
      if (this.time >= r.deadline) {
        this.blow('turnover', 'Toss-in not taken — turnover', `Not thrown within 4 s of ready (owner ruling 17 Nov: every toss timeout is a turnover). ${this.tn(1 - r.team)} scrimmage.`, 1 - r.team, r.snapper);
        this.award(1 - r.team, r.x, r.y, 'toss_timeout', true);
        return;
      }
      if (s && b.holder === s.idx && this.time >= r.readyAt && s.intent.pass >= 0 && this.ath[s.intent.pass] && this.active(this.ath[s.intent.pass]) && s.intent.pass !== s.idx) {
        const to = this.ath[s.intent.pass]; s.intent.pass = -1; this.passTo(s, to);
      }
      if (s) { s.intent.pass = -1; s.intent.shoot = false; }
      return;
    }
    const intr = this.neutralIntruder();
    if (intr) { this.offside(intr.side, intr.a, 'neutral_zone'); return; }
    if (this.time >= r.deadline && b.holder >= 0) { this.offside('offence', this.ath[b.holder], 'snap_timeout'); return; }
    // the snapper's only legal release is the straight-back snap; the snap lane is checked at initiation
    if (s && b.holder === s.idx && (s.intent.pass >= 0 || s.intent.shoot)) {
      s.intent.pass = -1; s.intent.shoot = false;
      const lane = this.laneIntruder();
      if (lane) { this.offside('offence', lane, 'snap_lane'); return; }
      this.snapTo(s);
    }
  }
  /** First player across: offence beyond the ball line, defence inside the neutral zone (formation.py neutral_intruder). */
  neutralIntruder(): { a: Athlete; side: 'offence' | 'defence' } | null {
    const r = this.restart!; const d = this.teams[r.team].dir; const x0 = this.hold ? this.hold.x0 : r.x; const zone = this.hold ? this.hold.zone : r.zone;
    for (const p of this.ath) {
      if (!this.active(p) || p.role === 'archer') continue;
      const defence = p.team !== r.team;
      const edge = x0 + d * (defence ? zone : 0);
      const dirn = defence ? -d : d;
      if (dirn * (p.x - edge) > 0.05) return { a: p, side: defence ? 'defence' : 'offence' };
    }
    return null;
  }
  /** An offensive player other than snapper and receiver inside the snap lane at snap initiation (formation.py lane_intruder). */
  laneIntruder(): Athlete | null {
    const r = this.restart!; const d = this.teams[r.team].dir;
    for (const p of this.ath) {
      if (!this.active(p) || p.role === 'archer' || p.team !== r.team || p.idx === r.snapper || p.idx === r.receiver) continue;
      const along = d * (p.x - r.x);
      if (along <= 0 && along >= -r.depth - C.LANE_BEYOND && Math.abs(p.y) < r.laneHalf) return p;
    }
    return null;
  }
  /** Snap hold: nobody may enter the neutral zone until the snap has travelled 5 m or is touched or carried. */
  holdStep() {
    const h = this.hold!; const b = this.ball;
    const travelled = hyp(b.x - h.x0, b.y);
    if (b.holder >= 0 || travelled >= C.SNAP_HOLD_M) { this.endHold(b.holder >= 0 ? 'touch' : 'travelled 5 m'); return; }
    const intr = this.neutralIntruder();
    if (intr) { this.hold = null; this.offside(intr.side, intr.a, 'neutral_zone'); }
  }
  endHold(why: string) {
    if (!this.hold) return;
    this.hold = null;
    this.ev('snap_hold_released', -1, -1, `snap hold released (${why})`);
    for (const a of this.ath) a.kzT = 0;     // zone residence clocks start only now (zone_residence.py)
  }

  timers(a: Athlete, dt: number, live: boolean) {
    if (a.excludedT > 0 && live) {
      a.excludedT -= dt;
      if (a.excludedT <= 0) { a.excludedT = 0; if (!a.dq) { a.x = 0; a.y = a.team ? 49 : -49; a.px = a.x; a.py = a.y; if (a.role === 'archer') this.placeArcher(a); this.ev('return', a.team, a.idx, `${a.d.name} returns from exclusion`); } }
    }
    if (a.frozenT > 0) {
      a.frozenT -= dt;
      // thaw: no recovery movement (owner ruling 18 Nov, RB-3.8); 10 s arrow immunity and a 1 s contact buffer
      if (a.frozenT <= 0) { a.frozenT = 0; a.immuneT = C.IMMUNE_TIME; a.thawT = C.THAW_CONTACT_BUFFER; if (a.act === 'frozen') a.act = ''; }
    } else if (a.immuneT > 0) a.immuneT = Math.max(0, a.immuneT - dt);
    if (a.thawT > 0) a.thawT = Math.max(0, a.thawT - dt);
    if (a.groundedT > 0) a.groundedT = Math.max(0, a.groundedT - dt);
    if (a.stumbleT > 0) a.stumbleT = Math.max(0, a.stumbleT - dt);
    if (a.jumpT > 0) a.jumpT = Math.max(0, a.jumpT - dt);
    if (a.actT > 0) { a.actT -= dt; if (a.actT <= 0) { a.actT = 0; if (a.act !== 'draw') a.act = ''; } }
    if (a.noCatchT > 0) a.noCatchT -= dt;
    if (a.celebrateT > 0) a.celebrateT -= dt;
    if (live && a.onField) a.stats.secondsPlayed += dt;
  }

  moveAll(dt: number, dead: boolean) {
    const snapPhase = this.phase === 'snap';
    for (const a of this.ath) {
      if (!this.active(a) || a.role === 'archer') continue;
      if (a.frozenT > 0) { a.vx = a.vy = 0; continue; }
      const fixed = snapPhase && this.ball.holder === a.idx;
      let tvx = 0, tvy = 0;
      const sf = speedFactor(a.stamina), af = accelFactor(a.stamina);
      if (!dead && a.groundedT <= 0 && !fixed) {
        const it = a.intent; const m = hyp(it.mx, it.my);
        if (m > 0.05) {
          let sp = a.a.top * sf * (it.sprint ? 1 : PHYS.JOG_FRACTION) * (this.ball.holder === a.idx ? PHYS.CARRY_PACE : 1);
          if (a.stumbleT > 0) sp *= 0.3;
          if (a.block) sp *= 0.5;
          tvx = it.mx / Math.max(1, m) * sp; tvy = it.my / Math.max(1, m) * sp;
        }
      }
      // turning: lateral acceleration limited to `turning` (m/s^2) from Agility
      const v = hyp(a.vx, a.vy), tv = hyp(tvx, tvy);
      if (v > 2 && tv > 0.5) {
        const cur = Math.atan2(a.vy, a.vx), want = Math.atan2(tvy, tvx);
        let dA = want - cur; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA < -Math.PI) dA += 2 * Math.PI;
        const maxTurn = (a.a.turning * af / v) * dt;
        if (Math.abs(dA) > maxTurn && Math.abs(dA) < 2.6) {
          // turning harder than the grip allows: turn at the limit and brake (a slower player turns tighter)
          const na = cur + Math.sign(dA) * maxTurn, vn = Math.max(0, v - a.a.braking * af * dt);
          a.vx = Math.cos(na) * vn; a.vy = Math.sin(na) * vn;
          tvx = Math.cos(na) * Math.min(tv, vn); tvy = Math.sin(na) * Math.min(tv, vn);
        }
      }
      const dvx = tvx - a.vx, dvy = tvy - a.vy, dv = hyp(dvx, dvy);
      const braking = tv < v - 0.1;
      const acc = (dead ? 14 : (braking ? a.a.braking : a.a.accel) * af) * dt;
      if (dv > acc) { a.vx += dvx / dv * acc; a.vy += dvy / dv * acc; } else { a.vx = tvx; a.vy = tvy; }
      a.x += a.vx * dt; a.y += a.vy * dt;
      const effort = Math.min(1, hyp(a.vx, a.vy) / Math.max(1, a.a.top));
      if (!dead) a.stamina = reserveAfter(a.stamina, a.a.stamina, effort, dt);
      const sp = hyp(a.vx, a.vy);
      if (sp > 0.6) a.facing = Math.atan2(a.vy, a.vx);
      else if (this.ball.holder !== a.idx && a.ballMem.t > -50) a.facing = Math.atan2(a.ballMem.y - a.y, a.ballMem.x - a.x);
      if (this.ball.holder !== a.idx) this.clampField(a, 2.5);
    }
    // body collisions: circles from Height and Mass; opponents exchange momentum (mass and Strength), teammates separate
    for (let i = 0; i < this.ath.length; i++) {
      const a = this.ath[i]; if (!this.active(a) || a.role === 'archer') continue;
      for (let j = i + 1; j < this.ath.length; j++) {
        const b = this.ath[j]; if (!this.active(b) || b.role === 'archer') continue;
        const dx = b.x - a.x, dy = b.y - a.y, rr = (a.body.radius + b.body.radius) * 0.85, d2 = dx * dx + dy * dy;
        if (d2 >= rr * rr || d2 < 1e-9) continue;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, overlap = rr - d;
        const ma = a.frozenT > 0 || a.groundedT > 0 ? a.body.mass * 6 : a.body.mass, mb = b.frozenT > 0 || b.groundedT > 0 ? b.body.mass * 6 : b.body.mass;
        const wa = mb / (ma + mb), wb = ma / (ma + mb);
        a.x -= nx * overlap * wa; a.y -= ny * overlap * wa; b.x += nx * overlap * wb; b.y += ny * overlap * wb;
        if (a.team !== b.team && !dead) {
          const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
          if (closing > 0) {
            const r = collide({ m: ma * (0.5 + a.a.strength), vx: a.vx, vy: a.vy }, { m: mb * (0.5 + b.a.strength), vx: b.vx, vy: b.vy }, nx, ny, 0.1);
            a.vx = r.a.vx; a.vy = r.a.vy; b.vx = r.b.vx; b.vy = r.b.vy;
            if (closing > 9) {
              const loser = wa > wb ? a : b;
              if (loser.stumbleT <= 0 && this.ball.holder !== loser.idx && ((loser.idx * 7 + this.tick) % 10) / 10 > 0.2 + 0.75 * loser.a.balance) loser.stumbleT = 0.6;
            }
          }
        }
      }
    }
  }
  clampField(a: Athlete, margin = 0) {
    const L = C.FIELD_HALF + margin;
    a.x = clamp(a.x, -L, L); a.y = clamp(a.y, -L, L);
  }

  ballPhysics(dt: number, live: boolean) {
    const b = this.ball;
    if (b.holder >= 0) {
      const h = this.ath[b.holder];
      const px = b.x, py = b.y;
      b.x = h.x + Math.cos(h.facing) * (h.body.radius + 0.1); b.y = h.y + Math.sin(h.facing) * (h.body.radius + 0.1); b.z = this.handZ(h);
      if (live && this.phase === 'live') this.carrierChecks(h, px, py);
      return;
    }
    const px = b.x, py = b.y, pz = b.z;
    const bounced = ballStep(b, dt);
    if (bounced) b.isShot = b.isShot && hyp(b.vx, b.vy) > 4;
    if (b.z <= PHYS.BALL_R + 1e-6 && hyp(b.vx, b.vy, b.vz) < 0.05) b.inFlight = false;
    if (!live) return;
    for (const gx of [-C.FIELD_HALF, C.FIELD_HALF]) {
      if ((px - gx) * (b.x - gx) < 0 || (b.x === gx && px !== gx)) {
        const k = (gx - px) / (b.x - px);
        const cy = py + (b.y - py) * k, cz = pz + (b.z - pz) * k;
        const margin = (C.GOAL_R - PHYS.BALL_R) - hyp(cy, cz);
        if (margin > -0.6 && this.judgeGoal(gx, margin)) {
          if (b.noScore) { this.tossNoScore(gx, cy); return; }
          this.goalScored(gx, -1, cy, cz); return;
        }
      }
    }
    // out of play when the ball crosses a boundary outward (a toss-in starts outside and must come in)
    const L = C.FIELD_HALF + PHYS.BALL_R, outNow = Math.abs(b.x) > L || Math.abs(b.y) > L, wasIn = Math.abs(px) <= L && Math.abs(py) <= L;
    if (outNow && (wasIn || Math.abs(b.x) > L + 4 || Math.abs(b.y) > L + 4 || !b.inFlight)) { this.outOfPlay(px, py); return; }
    this.catches(px, py, pz);
  }

  /** Goal judge + review (5 cm standard; review.py). */
  judgeGoal(gx: number, margin: number): boolean {
    const truth = margin >= 0;
    let call = truth;
    if (Math.abs(margin) < 0.15) call = margin + this.rng.gauss() * 0.035 >= 0;
    if (call === truth) return call;
    const defending = this.ownGoalX(0) === gx ? 0 : 1;
    const aggrieved = call ? defending : 1 - defending;
    if (this.reviewsLeft[aggrieved] <= 0) return call;
    this.matchStats.reviews[aggrieved]++;
    if (Math.abs(margin) > PHYS.REVIEW_MARGIN) {
      this.ev('review', aggrieved, -1, `Review (${this.tn(aggrieved)}): call reversed, ${(Math.abs(margin) * 100).toFixed(0)} cm ${truth ? 'inside' : 'outside'}; ${truth ? 'GOAL' : 'NO GOAL'}`);
      this.blow('info', 'Review: call reversed', `${this.tn(aggrieved)} challenge upheld: the ball was ${(Math.abs(margin) * 100).toFixed(0)} cm ${truth ? 'inside' : 'outside'} (more than 5 cm). ${truth ? 'Goal.' : 'No goal.'}`, aggrieved, -1, 3.5);
      return truth;
    }
    this.reviewsLeft[aggrieved]--;
    if (this.timeoutsLeft[aggrieved] > 0) this.timeoutsLeft[aggrieved]--;
    this.ev('review', aggrieved, -1, `Review (${this.tn(aggrieved)}): call stands (within 5 cm); challenge and a timeout lost`);
    this.blow('info', 'Review: call stands', `Evidence inside 5 cm. ${this.tn(aggrieved)} lose the challenge and a timeout. ${call ? 'Goal.' : 'No goal.'}`, aggrieved, -1, 3.5);
    return call;
  }
  tossNoScore(gx: number, cy: number) {
    this.ball.lastTouchTeam = this.ball.noRecover >= 0 && this.ath[this.ball.noRecover] ? this.ath[this.ball.noRecover].team : this.ball.lastTouchTeam;
    this.outOfPlay(gx, cy);
  }

  /** Catch resolution (energy model, exponent 8): swept closest approach against each athlete's acquisition radius and
   *  vertical reach; one roll per athlete per flight; secured with probability 1/(1+(E/capacity)^8). */
  catches(px: number, py: number, pz: number) {
    const b = this.ball;
    if (b.holder >= 0) return;
    const sx = b.x - px, sy = b.y - py, sz = b.z - pz, sl = sx * sx + sy * sy;
    let best: Athlete | null = null, bestScore = 1e9, bestMiss = 0, bestZ = 0;
    for (const a of this.ath) {
      if (!this.canAct(a) || a.noCatchT > 0 || a.stumbleT > 0 || a.rolledPass === b.passId || b.noRecover === a.idx) continue;
      if (this.hold && a.team !== this.hold.team) continue;
      const R = acquisitionRadius(a.body), reachZ = vReach(a.body, a.a.jumpH);
      let k = sl > 1e-9 ? ((a.x - px) * sx + (a.y - py) * sy) / sl : 1; k = clamp(k, 0, 1);
      const cx = px + sx * k, cy = py + sy * k, cz = pz + sz * k;
      if (cz > reachZ || cz < -0.2) continue;
      const d = Math.sqrt(dist2(a.x, a.y, cx, cy));
      if (d >= R) continue;
      // roll at the closest approach: while the ball is still closing at the end of this step, wait for the next one
      if (k >= 1 && (a.x - b.x) * b.vx + (a.y - b.y) * b.vy > 0 && b.z > PHYS.BALL_R + 0.05) continue;
      const score = d / R - (a.idx === b.receiver ? 0.3 : 0);
      if (score < bestScore) { best = a; bestScore = score; bestMiss = d / R; bestZ = cz; }
    }
    if (!best) return;
    const a = best;
    a.rolledPass = b.passId;
    if (bestZ > a.body.reach) a.jumpT = 0.4;
    const intended = a.idx === b.receiver;
    const passer = b.passer >= 0 ? this.ath[b.passer] : null;
    const ownPass = !!passer && passer.team === a.team && !b.isShot && passer.idx !== a.idx;
    const rel = hyp(b.vx - a.vx, b.vy - a.vy, b.vz);
    const skill = technique(a.d.skills.catching / 100, a.stamina);
    const p = secureProbability(skill, bestMiss, rel);
    if (this.onCatchRoll) this.onCatchRoll({ who: a.idx, team: a.team, intended, ownPass, shot: b.isShot, miss: bestMiss, rel, skill, p, z: bestZ });
    if (this.rng.chance(p)) {
      const wasShot = b.isShot && b.shotTeam !== a.team;
      if (passer && passer.idx === a.idx && b.selfThrow) {
        this.dribbles++;
        if (this.dribbles > 1) { a.act = 'catch'; a.actT = 0.3; this.setHolder(a.idx, true); this.offenceMinor(a, 'second dribble in one possession', a.x, a.y); return; }
        this.ev('dribble', a.team, a.idx, `${a.d.name} dribbles (the one allowed this possession)`);
      } else if (passer && passer.idx !== a.idx && !b.isShot) {
        if (passer.team === a.team) { passer.stats.passComp++; a.stats.catches++; if (intended) this.ev('catch', a.team, a.idx, `${a.d.name} catches the ${b.isSnap ? 'snap' : 'pass'}`); }
        else { a.stats.interceptions++; passer.stats.turnovers++; this.ev('interception', a.team, a.idx, `${a.d.name} intercepts`); this.say('INTERCEPTED', a.team, 1.1); }
      }
      this.secureWhy = passer && passer.team !== a.team && !b.isShot ? 'interception' : wasShot ? 'shot_saved' : 'loose_ball';
      if (wasShot && a.role === 'keeper') { a.stats.saves++; this.ev('save', a.team, a.idx, `${a.d.name} saves`); this.say('KEEPER SAVE', a.team, 1.1); }
      else if (wasShot) this.ev('block', a.team, a.idx, `${a.d.name} blocks the shot`);
      b.passer = -1; b.isShot = false;
      a.act = 'catch'; a.actT = 0.4;
      this.catchFx.push({ x: a.x, y: a.y, z: Math.max(0.8, bestZ), t: 0.4, ok: true, team: a.team });
      this.setHolder(a.idx, true);
    } else {
      a.noCatchT = 0.4; b.passId++; b.receiver = -1; b.selfThrow = false;
      if (a.role === 'keeper') b.keeperTouchTeam = a.team;
      if (this.hold) this.endHold('touch');
      this.catchFx.push({ x: a.x, y: a.y, z: Math.max(0.8, bestZ), t: 0.55, ok: false, team: a.team });
      const shotAtMe = b.isShot && a.team !== b.shotTeam;
      if (shotAtMe) {
        const keep = a.role === 'keeper' ? 0.3 : 0.55;
        b.vx = -b.vx * keep * (a.role === 'keeper' ? 1 : -1) + this.rng.range(-3, 3); b.vy = b.vy * 0.4 + this.rng.range(-6, 6); b.vz = Math.abs(b.vz) * 0.3 + this.rng.range(0.5, 3);
        if (a.role === 'keeper') { a.stats.saves++; this.ev('save', a.team, a.idx, `${a.d.name} parries`); this.say('PARRIED', a.team, 1.0); b.isShot = false; }
        else this.ev('deflect', a.team, a.idx, `${a.d.name} deflects the shot`);
      } else {
        if (ownPass) { a.stats.drops++; this.ev('drop', a.team, a.idx, `${a.d.name} drops the ${b.isSnap ? 'snap' : 'pass'}`); }
        b.vx = -b.vx * 0.15 + this.rng.range(-2, 2); b.vy = b.vy * 0.2 + this.rng.range(-2.5, 2.5); b.vz = Math.abs(b.vz) * 0.3 + 1.5;
      }
      b.lastTouch = a.idx; b.lastTouchTeam = a.team;
    }
  }

  /** Carrier: carry goal through the goal mouth; out only when his body touches beyond a line while not airborne. The end
   *  line counts like a sideline except inside the goal mouth, which is the carry goal (geometry.py). A ball held over the
   *  line by a carrier whose body is inside is in play. */
  carrierChecks(h: Athlete, px: number, _py: number) {
    const b = this.ball;
    for (const gx of [-C.FIELD_HALF, C.FIELD_HALF]) {
      if ((px - gx) * (b.x - gx) < 0) {
        const margin = (C.GOAL_R - PHYS.BALL_R) - hyp(b.y, b.z);
        if (margin >= -0.15 && this.judgeGoal(gx, margin)) { this.goalScored(gx, h.idx, b.y, b.z); return; }
      }
    }
    if (h.jumpT > 0) return;
    if (this.bodyOut(h)) { b.lastTouch = h.idx; b.lastTouchTeam = h.team; this.outOfPlay(h.x, h.y, true); }
  }
  /** Body touch beyond a sideline, or beyond an end line outside the goal mouth. */
  bodyOut(h: Athlete) {
    const r = h.body.radius;
    const mouth = Math.abs(h.y) + PHYS.BALL_R <= C.GOAL_R - 0.05;
    const side = Math.abs(h.y) + r >= C.FIELD_HALF;
    const end = !mouth && Math.abs(h.x) + r >= C.FIELD_HALF;
    return side || end;
  }

  /** Goal (scoring.py). Own goal if the defending team holds it, released it, or is the last releaser. A goal held, released
   *  or touched by the scoring team's own Keeper does not count (out of play). A release within 3 m scores as a carry. */
  goalScored(gx: number, carrier: number, y: number, z: number) {
    const b = this.ball;
    const defending = this.ownGoalX(0) === gx ? 0 : 1;
    const scoring = 1 - defending;
    const holder = carrier >= 0 ? this.ath[carrier] : null;
    const releaser = b.passer >= 0 ? this.ath[b.passer] : null;
    const own = (holder && holder.team === defending) || b.releaseTeam === defending || (!!releaser && releaser.team === defending && b.releaseTeam !== scoring);
    const keeperInvalid = !own && ((holder && holder.role === 'keeper') || (releaser && releaser.role === 'keeper') || b.keeperTouchTeam === scoring);
    if (keeperInvalid) {
      this.ev('goal_void', scoring, -1, `No goal: the scoring team's own Keeper played the ball`);
      this.blow('info', 'No goal — Keeper', `A goal held, released or touched by the scoring team's own Keeper does not count. Out of play.`, scoring, -1, 2.6);
      b.lastTouchTeam = scoring;
      this.outOfPlay(gx, y, true); return;
    }
    const sc = this.scale();
    const relDist = b.releaseTeam === scoring ? b.releaseDist : 99;
    const releaseCarry = !own && !holder && b.releaseTeam === scoring && relDist < C.CARRY_RELEASE_R;
    const carry = (!!holder && holder.team === scoring) || releaseCarry;
    let kind: 'carry' | 'thrown' | 'own', pts: number, band: string;
    if (own) { kind = 'own'; pts = sc.own; band = 'own'; }
    else if (carry) { kind = 'carry'; pts = sc.carry; band = 'carry'; }
    else { kind = 'thrown'; pts = this.releasePoints(relDist); band = relDist < 10 ? 'throw_under10' : relDist < 20 ? 'throw_10to20' : 'throw_20plus'; }
    const credit = own ? -1 : holder ? holder.idx : (releaser && releaser.team === scoring ? releaser.idx : -1);
    const culprit = own ? (holder ? holder.idx : b.passer) : -1;
    const name = credit >= 0 ? this.ath[credit].d.name : culprit >= 0 && this.ath[culprit] ? this.ath[culprit].d.name : 'loose ball';
    const desc = kind === 'carry' ? (releaseCarry ? `carry (released ${relDist.toFixed(1)} m out)` : 'carried goal') : kind === 'own' ? `own goal (${name})` : b.releaseTeam === scoring ? `thrown goal from ${relDist.toFixed(1)} m` : 'goal from a loose ball';
    const ended = this.addScore(scoring, pts, kind, credit, `GOAL ${this.tn(scoring)}: ${name} — ${desc} +${pts}`, kind === 'thrown' ? relDist : 0, band);
    this.say(kind === 'own' ? `OWN GOAL +${pts}` : `GOAL! +${pts}`, scoring, 2.2);
    this.blow('goal', `GOAL — ${this.tn(scoring)} +${pts}`, `${name}: ${desc}. ${this.tn(defending)} snap at their own 40 m, count 0.`, scoring, credit, 3);
    for (const a of this.ath) if (a.team === scoring && a.role !== 'archer') a.celebrateT = 2.2;
    b.holder = -1; b.vx *= 0.1; b.vy *= 0.1; b.x = gx; b.y = y; b.z = Math.max(PHYS.BALL_R, z);
    if (ended) return;
    if (this.clock <= 0) { this.endPeriod(); return; }
    this.award(defending, 0, 0, 'goal', true, 2.4);
  }

  /** Out of play: toss-in to the opponents of the last toucher at the crossing point, slid to the Keeper Zone edge on a
   *  goal line, thrower 0.6 m outside (rules.py). */
  outOfPlay(x: number, y: number, _carrier = false) {
    const b = this.ball;
    const toTeam = b.lastTouchTeam >= 0 ? 1 - b.lastTouchTeam : (this.poss >= 0 ? 1 - this.poss : 0);
    let cx = clamp(x, -C.FIELD_HALF, C.FIELD_HALF), cy = clamp(y, -C.FIELD_HALF, C.FIELD_HALF);
    const ds = { x0: cx + C.FIELD_HALF, x1: C.FIELD_HALF - cx, y0: cy + C.FIELD_HALF, y1: C.FIELD_HALF - cy };
    const side = (Object.keys(ds) as (keyof typeof ds)[]).sort((p, q) => ds[p] - ds[q])[0];
    if (side === 'x0') cx = -C.FIELD_HALF; else if (side === 'x1') cx = C.FIELD_HALF; else if (side === 'y0') cy = -C.FIELD_HALF; else cy = C.FIELD_HALF;
    if (Math.abs(cx) === C.FIELD_HALF && Math.abs(cy) < C.KEEPER_ZONE_R) cy = (cy >= 0 ? 1 : -1) * C.KEEPER_ZONE_R;
    const ox = Math.abs(cx) === C.FIELD_HALF ? Math.sign(cx) * (C.FIELD_HALF + 0.6) : cx;
    const oy = Math.abs(cy) === C.FIELD_HALF ? Math.sign(cy) * (C.FIELD_HALF + 0.6) : cy;
    b.holder = -1; b.vx = b.vy = b.vz = 0; b.x = cx; b.y = cy;
    this.ev('out', toTeam, -1, `Out of play — toss-in ${this.tn(toTeam)}`);
    this.say('OUT OF PLAY', toTeam, 1.0);
    this.blow('out', `Out of play — toss-in ${this.tn(toTeam)}`, `Last touched by ${b.lastTouchTeam >= 0 ? this.tn(b.lastTouchTeam) : 'nobody'}. Opponents 3 m away; ready after 1.5 s, thrown within 4 s or it is a turnover.`, toTeam, -1, 2.4);
    this.award(toTeam, ox, oy, 'boundary', false, 1.0);
  }

  rules(dt: number) {
    const b = this.ball;
    const waitShot = this.clock <= 0 && b.holder < 0 && b.isShot && b.inFlight;
    if (!waitShot) this.clock -= dt;
    if (this.poss >= 0) this.teams[this.poss].possTime += dt;
    if (b.holder >= 0 && this.ath[b.holder].team !== this.poss) {
      this.ctrlT += dt;
      if (this.ctrlT >= C.CONTROL_TIME) this.changePossession(this.ath[b.holder].team, this.secureWhy);
    } else this.ctrlT = 0;
    if (this.poss >= 0) {
      this.playClock -= dt;
      if (this.playClock <= 0) {
        const bx = b.holder >= 0 ? this.ath[b.holder].x : b.x, by = b.holder >= 0 ? this.ath[b.holder].y : b.y;
        if (b.holder >= 0) this.ath[b.holder].stats.turnovers++;
        this.playClockExpired(bx, by);
        return;
      }
    }
    if (this.zoneResidence(dt)) return;
    if (this.clock <= 0 && !waitShot) this.endPeriod();
  }
  /** Keeper Zone residence (zone_residence.py): an attacker more than 5 s in the zone he attacks: turnover at his spot.
   *  A defender in his own zone with no opposing field player within 5 m for more than 5 s: a minor. */
  zoneResidence(dt: number): boolean {
    if (this.poss < 0 || this.hold) return false;
    const pp = this.poss;
    for (const p of this.ath) {
      if (!this.active(p) || p.role !== 'field') { p.kzT = 0; continue; }
      const covered = p.team === pp ? this.ownGoalX(1 - pp) : this.ownGoalX(p.team);
      if (!this.inKZ(p.x, p.y, covered)) { p.kzT = 0; continue; }
      if (p.team !== pp && this.ath.some((q) => q.team !== p.team && q.role === 'field' && this.active(q) && dist2(q.x, q.y, p.x, p.y) <= C.ZONE_MARKED * C.ZONE_MARKED)) { p.kzT = 0; continue; }
      p.kzT += dt;
      if (p.kzT >= C.ZONE_RESIDENCE) {
        for (const q of this.ath) q.kzT = 0;
        if (p.team === pp) {
          if (this.ball.holder >= 0 && this.ath[this.ball.holder].team === pp) this.ath[this.ball.holder].stats.turnovers++;
          this.blow('turnover', 'Keeper Zone residence — turnover', `${this.nm(p)} stayed more than 5 s in the zone he attacks. ${this.tn(1 - pp)} scrimmage at his spot.`, 1 - pp, p.idx);
          this.say('TURNOVER', 1 - pp);
          this.award(1 - pp, p.x, p.y, 'zone_residence', true);
        } else {
          const h = this.ball.holder >= 0 ? this.ath[this.ball.holder] : null;
          this.defenceMinor(p, 'unmarked in his own Keeper Zone over 5 s', h ? h.x : this.ball.x, h ? h.y : this.ball.y);
        }
        return true;
      }
    }
    return false;
  }

  endPeriod() {
    if (this.phase === 'final' || this.phase === 'break') return;
    this.clock = 0;
    const [a, b] = [this.teams[0].score, this.teams[1].score];
    this.ev('period_end', -1, -1, `End of ${this.periodName()} ${a}-${b}`);
    if (this.period >= 4 && a !== b) { this.endMatch(); return; }
    const from = this.period;
    this.period++;
    if (this.period >= 6) this.suddenDeath = true;
    this.clock = this.period <= 4 ? this.s.periodLen : this.s.otLen;
    if (this.period === 3) { this.timeoutsLeft = [C.TIMEOUTS_PER_HALF, C.TIMEOUTS_PER_HALF]; this.reviewsLeft = [1, 1]; }
    if (this.period === 5) { this.timeoutsLeft = [1, 1]; this.reviewsLeft = [2, 2]; }
    if (this.period >= 6) this.timeoutsLeft = [0, 0];
    this.timeoutWanted = [false, false];
    const len = from === 2 ? C.BREAK_HALF : from === 4 ? C.BREAK_OT : from >= 5 ? C.BREAK_SD : C.BREAK_SHORT;
    this.breakInfo = { from, to: this.period, len, label: from === 2 ? 'HALFTIME' : from === 4 ? 'BEFORE OVERTIME' : from >= 5 ? 'BEFORE SUDDEN DEATH' : `END OF PERIOD ${from}` };
    this.whistle = null; this.restart = null; this.hold = null; this.pending = null;
    for (const ar of this.arrows) if (!ar.resolved) { ar.resolved = true; ar.life = 0.2; }
    this.phase = 'break';
  }
  /** Finish the break: ends exchanged, bench rest, coin-flip snap. */
  resumeFromBreak() {
    if (this.phase !== 'break') return;
    for (const t of this.teams) t.dir = (t.dir * -1) as 1 | -1;
    const rest = this.breakInfo ? this.breakInfo.len : 120;
    for (const a of this.squad) { a.stamina = reserveAfter(a.stamina, a.a.stamina, 0, rest, true); if (a.injured && !a.onField) a.injured = false; }
    for (const a of this.ath) { if (a.role === 'archer') this.placeArcher(a); else { a.x = -a.x; a.y = -a.y; a.px = a.x; a.py = a.y; } }
    this.breakInfo = null;
    this.phase = 'dead'; this.phaseT = 0;
    this.benchWindow();
    if ((this.phase as Phase) === 'final') return;
    this.periodStart();
  }
  endByForfeit(team: number) {
    this.forfeit = team;
    this.ev('forfeit', team, -1, `${this.tn(team)} forfeit: fewer than 12 of 22 players available`);
    this.phase = 'final'; this.winner = 1 - team; this.say('FORFEIT', 1 - team, 99);
  }
  endMatch() {
    this.phase = 'final';
    const [a, b] = [this.teams[0].score, this.teams[1].score];
    this.winner = a > b ? 0 : b > a ? 1 : -1;
    this.ev('final', this.winner, -1, `FINAL ${this.tn(0)} ${a} - ${b} ${this.tn(1)}`);
    this.say('FINAL', this.winner, 99);
  }
  periodName() { return this.period <= 4 ? `P${this.period}` : this.period === 5 ? 'OT' : 'SD'; }

  hash(): string {
    let h = 2166136261;
    const mix = (v: number) => { h ^= Math.round(v * 1000) | 0; h = Math.imul(h, 16777619); };
    mix(this.tick); mix(this.teams[0].score); mix(this.teams[1].score); mix(this.ball.x); mix(this.ball.y); mix(this.ball.z);
    for (const a of this.ath) { mix(a.x); mix(a.y); mix(a.vx); mix(a.vy); mix(a.stamina); }
    mix(this.events.length); mix(this.rng.state());
    return (h >>> 0).toString(16).padStart(8, '0');
  }
  eventHash(): string {
    let h = 2166136261;
    for (const e of this.events) { const s = `${e.type}|${e.t.toFixed(3)}|${e.team}|${e.who}|${e.pts ?? ''}`; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } }
    return (h >>> 0).toString(16).padStart(8, '0');
  }
}

/**
 * Tackle outcome with the contact-layer choices. Tackler (owner: Takedown/Tackling): contain (sure but only slows),
 * drive (standard), hit stick (needs >= 4 m/s closing; bigger hit, bigger miss). Carrier (owner: Evasion): dodge (juke and
 * spin), run through (truck and stiff arm momentum contest, carrier_moves.py), brace (Balance; holds ground).
 * ARCADE port of contact_layer.py; magnitudes PROVISIONAL.
 */
export function resolveTackle(e: Engine, a: Athlete, c: Athlete): 'ground' | 'big' | 'contained' | 'missed' | 'evaded' {
  const d = Math.sqrt(dist2(a.x, a.y, c.x, c.y)) + 1e-6, nx = (c.x - a.x) / d, ny = (c.y - a.y) / d;
  const closingT = Math.max(0, a.vx * nx + a.vy * ny), closingC = Math.max(0, -(c.vx * nx + c.vy * ny));
  const sk = (x: number, who: Athlete) => technique(x / 100, who.stamina);
  const tackle = 0.5 * sk(a.d.skills.tackling, a) + 0.5 * sk(a.d.skills.takedown, a);
  const choice = a.intent.contact || 'drive', cc = c.intent.contact;
  if (cc === 'dodge') {
    const evade = 0.5 * sk(c.d.skills.evasion, c) + 0.25 * sk(c.d.skills.juke, c) + 0.25 * sk(c.d.skills.spin, c);
    const pe = clamp(0.25 + 0.55 * (evade - tackle) + 0.15 * (c.a.agility - a.a.agility) + (choice === 'hit_stick' ? 0.12 : choice === 'contain' ? -0.15 : 0), 0.05, 0.75);
    if (e.rng.chance(pe)) return 'evaded';
  }
  const drive = (closingC + 0.5) * c.body.mass * (0.5 + c.a.strength) * (cc === 'run_through' ? 1.25 * (0.5 + 0.25 * sk(c.d.skills.truck, c) + 0.25 * sk(c.d.skills.stiffArm, c)) : 0.6);
  const defence = (closingT + 1.5) * a.body.mass * (0.5 + a.a.strength) * (choice === 'hit_stick' ? 1.35 : choice === 'contain' ? 0.8 : 1);
  const mom = (defence - drive) / (defence + drive + 1e-6);
  if (cc === 'run_through' && mom < -0.25 && e.rng.chance(0.5 + 0.5 * sk(c.d.skills.truck, c) - 0.4 * tackle)) return 'evaded';
  const brace = cc === 'brace' ? 0.15 * c.a.balance : 0;
  let p = clamp(0.35 + 0.5 * (tackle - 0.6 * c.a.balance) - 0.1 * sk(c.d.skills.ballHandling, c) + 0.35 * mom - brace, 0.06, 0.92);
  if (choice === 'contain') { if (e.rng.chance(p * 0.6)) return 'ground'; return e.rng.chance(0.7) ? 'contained' : 'missed'; }
  if (choice === 'hit_stick') { if (closingT < 4) p *= 0.7; else p = Math.min(0.95, p * 1.2); if (e.rng.chance(p)) return mom > 0.2 ? 'big' : 'ground'; return 'missed'; }
  if (e.rng.chance(p)) return mom > 0.35 ? 'big' : 'ground';
  return 'missed';
}
