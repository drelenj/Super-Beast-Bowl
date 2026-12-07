// Deterministic physics suite: attr-map/2 mappings, energy model, catch energy model, collisions, ball, arrows, replay hash.
import { describe, it, expect } from 'vitest';
import { PHYS, topSpeed, accelRate, brakeRate, turnAccel, jumpHeight, maxThrowSpeed, bodyFor, ballStep, collide, attrsFor, acquisitionRadius, vReach,
  technique, reserveAfter, speedFactor, catchCapacity, secureProbability, plannedPassSpeed } from '../../src/engine/physics';
import { Engine } from '../../src/engine/engine';
import { TEAMS, teamByName, defaultSettings, runHeadless } from '../../src/engine/match';
import { ballTraj } from '../../src/engine/intercept';
import { NO_INTENT } from '../../src/engine/types';
import * as C from '../../src/engine/constants';

const all = TEAMS.flatMap((t) => t.players);
const mk = (seed = 1) => new Engine(teamByName('Ala Marauders'), teamByName('Xenar Ignite'), defaultSettings(seed));

describe('rating -> real-unit mappings (simulator attr-map/2)', () => {
  it('CANON top speed = 44.704 m/s x speed rating', () => {
    expect(PHYS.SPEED_UNIT).toBe(44.704);
    expect(topSpeed(100)).toBeCloseTo(44.704, 6); expect(topSpeed(65)).toBeCloseTo(29.0576, 4);
  });
  it('acceleration 12.5 x a, braking 16.875 x agility, turning 16.25 x agility, jump 1.3 x jumping', () => {
    expect(accelRate(80)).toBeCloseTo(10, 9); expect(brakeRate(80)).toBeCloseTo(13.5, 9); expect(turnAccel(80)).toBeCloseTo(13, 9); expect(jumpHeight(80)).toBeCloseTo(1.04, 9);
  });
  it('max throw speed is 134.1 x (0.5 + 0.5 x clamp((r - 0.4) / 0.6)) and monotonic', () => {
    expect(maxThrowSpeed(100)).toBeCloseTo(134.1, 6); expect(maxThrowSpeed(40)).toBeCloseTo(67.05, 6);
    for (let r = 65; r < 100; r++) expect(maxThrowSpeed(r + 1)).toBeGreaterThan(maxThrowSpeed(r));
  });
  it('size drives only geometry: motor attributes do not change with height or mass; the body does', () => {
    const p = all[0]; const big = { ...p, heightM: p.heightM * 1.3, massKg: p.massKg * 2 };
    expect(attrsFor(big.phys, big.skills)).toEqual(attrsFor(p.phys, p.skills));
    expect(bodyFor(big).radius).toBeGreaterThan(bodyFor(p).radius); expect(bodyFor(big).mass).toBe(p.massKg * 2);
  });
  it('body geometry from workbook Height, Mass, Arm span, Standing reach (Keepers uncapped, owner answer 3)', () => {
    for (const p of all) { const b = bodyFor(p); expect(b.height).toBe(p.heightM); expect(b.reach).toBe(p.reachM); expect(b.armReach).toBeCloseTo(p.armSpanM / 2, 9); expect(b.radius).toBeGreaterThan(0.15); expect(b.radius).toBeLessThan(0.9); }
    const b = bodyFor(all[0]);
    expect(acquisitionRadius(b)).toBeCloseTo(b.armReach + b.radius + 0.2, 9); expect(vReach(b, 1)).toBeCloseTo(b.reach + 1, 9);
  });
});

describe('energy model (planned rotation, fatigue_rotation.py)', () => {
  it('speed and acceleration available fall with the reserve: 0.70 + 0.30 r', () => {
    expect(speedFactor(1)).toBe(1); expect(speedFactor(0)).toBeCloseTo(0.7, 9);
  });
  it('technique loss = rating x (1 - 0.3 (1 - reserve)(1 - rating)); no loss when fresh', () => {
    expect(technique(0.8, 1)).toBeCloseTo(0.8, 9); expect(technique(0.8, 0)).toBeCloseTo(0.8 * (1 - 0.3 * 0.2), 9);
  });
  it('sprinting drains, light effort recovers, bench recovers; more Stamina drains slower', () => {
    expect(reserveAfter(1, 0.7, 1, 10)).toBeLessThan(1);
    expect(reserveAfter(0.5, 0.7, 0.2, 10)).toBeGreaterThan(0.5);
    expect(reserveAfter(0.5, 0.7, 0, 10, true)).toBeGreaterThan(0.5);
    expect(reserveAfter(1, 0.95, 1, 30)).toBeGreaterThan(reserveAfter(1, 0.65, 1, 30));
  });
  it('rotation thresholds: rest below 0.60, return at 0.75 or more', () => { expect(PHYS.REST_THRESHOLD).toBe(0.6); expect(PHYS.RETURN_THRESHOLD).toBe(0.75); });
});

describe('catch energy model (exponent 8)', () => {
  it('secure probability = 1 / (1 + (E / capacity)^8), falls with speed and miss distance, rises with Catching', () => {
    expect(secureProbability(0.8, 0.1, 10)).toBeGreaterThan(0.99);
    expect(secureProbability(0.8, 0.1, 90)).toBeLessThan(secureProbability(0.8, 0.1, 50));
    expect(secureProbability(0.8, 0.8, 50)).toBeLessThan(secureProbability(0.8, 0.2, 50));
    expect(secureProbability(0.9, 0.3, 60)).toBeGreaterThan(secureProbability(0.6, 0.3, 60));
    const cap = catchCapacity(0.7, 0), e = 0.5 * PHYS.BALL_MASS * 50 * 50;
    expect(secureProbability(0.7, 0, 50)).toBeCloseTo(1 / (1 + Math.pow(e / cap, 8)), 12);
  });
  it('planned pass speed is the receiver\'s safe speed, capped by 80 m/s and half the max throw', () => {
    expect(plannedPassSpeed(0.9, 100, 20)).toBeLessThanOrEqual(50);
    expect(plannedPassSpeed(0.9, 200, 20)).toBeLessThanOrEqual(80);
  });
});

describe('athlete motion', () => {
  it('no athlete ever exceeds his top speed (5% tolerance for collisions) over 60 s of play', () => {
    const e = mk(3); let worst = 0;
    for (let i = 0; i < 3600; i++) { if (e.phase === 'break') e.resumeFromBreak(); e.step(); for (const a of e.ath) if (e.active(a) && a.role !== 'archer') worst = Math.max(worst, Math.hypot(a.vx, a.vy) / a.a.top); }
    expect(worst).toBeLessThanOrEqual(1.05); expect(worst).toBeGreaterThan(0.3);
  });
  it('a sprinting athlete accelerates at his Acceleration rate and caps at his Speed-rating speed', () => {
    const e = mk(1); const a = e.ath[0]; e.phase = 'live'; e.restart = null;
    for (const o of e.ath) if (o !== a) { o.onField = false; }
    a.x = -45; a.y = -40; a.vx = a.vy = 0; a.stamina = 1; e.teams[0].human = true; e.teams[0].selected = a.idx;
    const v: number[] = [];
    for (let i = 0; i < 300; i++) { e.humanIntent[0] = { ...NO_INTENT(), mx: 1, my: 0, sprint: true }; e.clock = 600; e.playClock = 30; e.step(); v.push(a.vx); }
    expect(v[29]).toBeCloseTo(a.a.accel * 0.5, 0);
    expect(Math.max(...v)).toBeLessThanOrEqual(a.a.top + 1e-6);
  });
});

describe('collisions', () => {
  it('momentum is conserved for any masses and restitution', () => {
    for (const [ma, mb, k] of [[100, 700, 0.1], [518, 92, 0], [300, 300, 1]] as const) {
      const r = collide({ m: ma, vx: 20, vy: -3 }, { m: mb, vx: -12, vy: 5 }, 0.6, 0.8, k);
      expect(r.a.m * r.a.vx + r.b.m * r.b.vx).toBeCloseTo(ma * 20 + mb * -12, 6);
      expect(r.a.m * r.a.vy + r.b.m * r.b.vy).toBeCloseTo(ma * -3 + mb * 5, 6);
    }
  });
});

describe('ball (RB-3.21 material, PROVISIONAL values)', () => {
  it('radius 0.1075 m, mass 0.4 kg', () => { expect(PHYS.BALL_R).toBe(0.1075); expect(C.BALL_R).toBe(0.1075); expect(PHYS.BALL_MASS).toBe(0.4); });
  it('rises and falls under gravity; apex close to v^2 / 2g', () => {
    const b = { x: 0, y: 0, z: 1, vx: 0, vy: 0, vz: 10 }; let apex = 0;
    for (let i = 0; i < 600 && !(i > 5 && b.z <= PHYS.BALL_R); i++) { ballStep(b, C.DT); apex = Math.max(apex, b.z); }
    expect(apex).toBeGreaterThan(1 + (100 / (2 * PHYS.G)) * 0.97); expect(apex).toBeLessThan(1 + 100 / (2 * PHYS.G) + 0.01);
  });
  it('drag only slows the ball; bounces lose energy; it comes to rest', () => {
    const b = { x: 0, y: 0, z: 2, vx: 40, vy: 0, vz: 3 }; let last = 40, bounces = 0;
    for (let i = 0; i < 3000; i++) { if (ballStep(b, C.DT)) bounces++; expect(b.vx).toBeLessThanOrEqual(last + 1e-9); last = b.vx; }
    expect(bounces).toBeGreaterThan(0); expect(Math.abs(b.vx)).toBeLessThan(0.01);
  });
  it('the AI flight prediction uses the engine integrator', () => {
    const s0 = { x: 0, y: 0, z: 2, vx: 30, vy: 10, vz: 6 }; const b = { ...s0 };
    for (let i = 0; i < 60; i++) ballStep(b, C.DT);
    const p = ballTraj(s0, 1.2)[30];
    expect(Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z)).toBeLessThan(0.3);
  });
});

describe('arrows', () => {
  it('leave the bow at 250 m/s and slow with drag 0.06/s under gravity', () => {
    const e = mk(2); e.phase = 'live'; e.restart = null; e.hold = null;
    const archer = e.ath.find((a) => a.team === 0 && a.role === 'archer')!; const t = e.ath.find((a) => a.team === 1 && a.role === 'field')!;
    e.changePossession(1, 'test');
    t.x = -20; t.y = 6; t.vx = t.vy = 0; t.px = t.x; t.py = t.y;
    e.shootArrow(archer, t);
    expect(e.arrows.length).toBe(1); const ar = e.arrows[0];
    expect(Math.hypot(ar.vx, ar.vy, ar.vz)).toBeCloseTo(250, 6);
    e.arrowsStep(C.DT);
    expect(Math.hypot(ar.vx, ar.vy)).toBeLessThan(250);
  });
});

describe('determinism', () => {
  it('seeded full-match replay: same seed gives the identical event hash and final state; another seed differs', () => {
    const s = () => ({ ...defaultSettings(4242), periodLen: 90, otLen: 45 });
    const a = runHeadless('Ala Apex', 'Kasuf Bloodravens', s()), b = runHeadless('Ala Apex', 'Kasuf Bloodravens', s());
    const c = runHeadless('Ala Apex', 'Kasuf Bloodravens', { ...s(), seed: 4243 });
    expect(a.phase).toBe('final'); expect(a.eventHash()).toBe(b.eventHash()); expect(a.hash()).toBe(b.hash());
    expect(c.eventHash()).not.toBe(a.eventHash());
  }, 120000);
});
