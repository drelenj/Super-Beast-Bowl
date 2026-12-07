// PHYSICS: rating -> real-unit mappings and integrators (metres, seconds, kilograms).
// Mappings follow the simulator's attr-map/2 (beastball_simulator native/roster.py:51-77 @ 78e5742), the RB-3.21 ball
// material (native/rulebook/config.py:76-80), the catch-energy model (native/ladder.py:29-36, core_src/match.py:2275-2281)
// and the planned-rotation energy model (native/rulebook/fatigue_rotation.py:54-69). Size (height, mass, arm span,
// standing reach) drives only body geometry, collision mass and reach; ratings are never adjusted for size.
import type { Attr, Body, Difficulty, PhysRatings, PlayerData, SkillRatings } from './types';

export const PHYS = {
  /** CANON: top speed = 44.704 m/s x speed rating. */
  SPEED_UNIT: 44.704,
  ACCEL_K: 12.5, BRAKE_K: 16.875, TURN_K: 16.25, JUMP_K: 1.3,       // attr-map/2
  BALL_LIMIT: 134.1,                                               // m/s, also the max-throw scale
  JOG_FRACTION: 0.6,                                               // ARCADE: non-sprint pace as a fraction of top speed
  CARRY_PACE: 0.9,                                                 // simulator carrier pace factor (substrate.py:123)
  /** Body footprint radius = K x sqrt(mass / (pi x height x 1000 kg/m^3)). ARCADE geometry. */
  BODY_RADIUS_K: 2.35,
  // Ball material (RB-3.21, owner ruling 21 Nov: a fictional material; lead-set values, PROVISIONAL)
  BALL_R: 0.1075, BALL_MASS: 0.4, BALL_DRAG_K: 0.0005, BALL_BOUNCE_H: 0.44, BALL_RESTITUTION: 0.6, BALL_ROLL_DECEL: 3.0,
  G: 9.81,
  // Catch energy model (CATCH_V2, exponent 8 in FINAL3)
  CATCH_BASE_J: 400, CATCH_EXPONENT: 8,
  /** CANON review margin: a call stands unless wrong by more than 5 cm. */
  REVIEW_MARGIN: 0.05,
  ARROW_SPEED: 250,
  // Energy (planned rotation, rate scale 0.58)
  FIELD_RECOVERY: 0.00035, SPRINT_DRAIN: 0.0054 * 0.58, BENCH_RECOVERY: 0.0016 * 0.58, NEUTRAL_EFFORT: 0.5,
  STAMINA_SENSITIVITY: 0.3, STAMINA_RATE_RANGE: 0.65, TECHNIQUE_LOSS: 0.3, REST_THRESHOLD: 0.6, RETURN_THRESHOLD: 0.75,
  /** Injury chance on a hard knock-down, from Durability. ARCADE PLACEHOLDER (the simulator models injury separately). */
  INJURY_P_AT_65: 0.004, INJURY_P_AT_100: 0.0007,
} as const;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const r01 = (rating: number) => rating / 100;

export function topSpeed(speedRating: number): number { return r01(speedRating) * PHYS.SPEED_UNIT; }
export function accelRate(accelRating: number): number { return PHYS.ACCEL_K * r01(accelRating); }
export function brakeRate(agility: number): number { return PHYS.BRAKE_K * r01(agility); }
/** Lateral (turning) acceleration in m/s^2: at speed v the heading can turn at most turning / v rad/s. */
export function turnAccel(agility: number): number { return PHYS.TURN_K * r01(agility); }
export function jumpHeight(jumping: number): number { return PHYS.JUMP_K * r01(jumping); }
const throwX = (rating: number) => clamp01((r01(rating) - 0.4) / 0.6);
export function maxThrowSpeed(throwPower: number): number { return PHYS.BALL_LIMIT * (0.5 + 0.5 * throwX(throwPower)); }
export function throwErrorDeg(throwAccuracy: number): number { return Math.max(0.15, 3 * (1 - throwX(throwAccuracy))); }
export function injuryChance(durability: number): number {
  const t = (Math.max(65, Math.min(100, durability)) - 65) / 35; return PHYS.INJURY_P_AT_65 + t * (PHYS.INJURY_P_AT_100 - PHYS.INJURY_P_AT_65);
}

/** Body geometry from Height, Mass, Arm span and Standing reach. */
export function bodyFor(p: PlayerData): Body {
  const radius = PHYS.BODY_RADIUS_K * Math.sqrt(p.massKg / (Math.PI * p.heightM * 1000));
  return { radius, height: p.heightM, mass: p.massKg, reach: p.reachM, armSpan: p.armSpanM, armReach: p.armSpanM / 2, handHeight: 0.45 * p.heightM };
}
/** Horizontal radius within which a player can take the ball: arm reach + body radius + 0.2 m (formation.py:38-41). */
export function acquisitionRadius(body: Body): number { return body.armReach + body.radius + 0.2; }
/** Highest point a player can play the ball: standing reach + jump. */
export function vReach(body: Body, jumpH: number): number { return body.reach + jumpH; }

export const DIFFICULTY: Record<Difficulty, { react: number; noise: number }> = {
  rookie: { react: 1.5, noise: 1.8 }, pro: { react: 1.0, noise: 1.0 }, legend: { react: 0.8, noise: 0.6 },
};

/** Engine motor parameters. Every value comes from a canon rating; no position constants. */
export function attrsFor(ph: PhysRatings, sk: SkillRatings): Attr {
  return {
    speedRating: r01(ph.speed), top: topSpeed(ph.speed), accel: accelRate(ph.acceleration), braking: brakeRate(ph.agility),
    turning: turnAccel(ph.agility), jumpH: jumpHeight(ph.jumping), maxThrow: maxThrowSpeed(ph.throwPower), throwErrDeg: throwErrorDeg(sk.throwAccuracy),
    strength: r01(ph.strength), balance: r01(ph.balance), agility: r01(ph.agility), stamina: r01(ph.stamina), durability: ph.durability,
    view: 50 + 45 * r01(sk.vision), react: 0.32 - 0.2 * r01(sk.reaction),
  };
}

/** Speed and acceleration available at an energy reserve (substrate.py:115,123). */
export const speedFactor = (reserve: number) => 0.70 + 0.30 * reserve;
export const accelFactor = (reserve: number) => 0.55 + 0.45 * reserve;
/** Technique rating after fatigue (fatigue_rotation.py:67-68): rating x (1 - 0.3 (1 - reserve)(1 - rating)), on 0..1. */
export function technique(rating01: number, reserve: number): number { return rating01 * (1 - PHYS.TECHNIQUE_LOSS * (1 - reserve) * (1 - rating01)); }
/** Energy reserve after `seconds` at an effort in 0..1 (fatigue_rotation.py:54-64). */
export function reserveAfter(reserve: number, stamina01: number, effort: number, seconds: number, bench = false): number {
  let rate: number;
  if (bench) rate = PHYS.BENCH_RECOVERY;
  else {
    const e = effort - PHYS.STAMINA_SENSITIVITY * (stamina01 - 0.70) * (4 * effort * (1 - effort));
    const relative = (e - PHYS.NEUTRAL_EFFORT) / PHYS.NEUTRAL_EFFORT;
    const factor = 1 + PHYS.STAMINA_RATE_RANGE * (stamina01 - 0.70);
    rate = -relative * (relative <= 0 ? PHYS.FIELD_RECOVERY * factor : PHYS.SPRINT_DRAIN / factor);
  }
  return clamp01(reserve + rate * seconds);
}

/** Catch capacity in joules (ladder.py:29-36): skill on 0..1, miss = closest-approach gap / hand reach. */
export function catchCapacity(skill01: number, miss: number): number {
  const fraction = clamp01((skill01 - 0.4) / 0.6);
  const span = 2.5 * 0.5 * PHYS.BALL_MASS * PHYS.BALL_LIMIT * PHYS.BALL_LIMIT - PHYS.CATCH_BASE_J;
  return (PHYS.CATCH_BASE_J + span * Math.pow(fraction, 3.6)) * Math.max(0, 1 - miss * miss);
}
/** Probability the ball is secured: 1 / (1 + (E / capacity)^8), E = ball kinetic energy relative to the hands. */
export function secureProbability(skill01: number, miss: number, relSpeed: number): number {
  const cap = catchCapacity(skill01, miss);
  if (cap <= 1e-9) return 0;
  const e = 0.5 * PHYS.BALL_MASS * relSpeed * relSpeed;
  return 1 / (1 + Math.pow(e / cap, PHYS.CATCH_EXPONENT));
}
/** Pass speed the simulator plans (ladder.py:38-43): the receiver's safe speed, capped. */
export function plannedPassSpeed(receiverCatch01: number, maxThrow: number, distance: number): number {
  const safe = Math.sqrt(2 * catchCapacity(receiverCatch01, 0.4) * Math.pow(1 / 9, 1 / PHYS.CATCH_EXPONENT) / PHYS.BALL_MASS);
  return Math.min(safe, 80, 0.5 * maxThrow, Math.max(35, 2 * 31.2928, distance / 0.25));
}

// ---------- shared integrators (engine, AI prediction and tests all use these) ----------
export interface BallKin { x: number; y: number; z: number; vx: number; vy: number; vz: number }
/** One ball step: gravity, quadratic drag (dv/dt = -k|v|v), bounce (horizontal kept 0.44, vertical restitution 0.6) and
 *  constant rolling resistance (3 m/s^2). Spin-free. Returns true on a bounce. */
export function ballStep(b: BallKin, dt: number): boolean {
  let sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy + b.vz * b.vz);
  if (sp > PHYS.BALL_LIMIT) { const s = PHYS.BALL_LIMIT / sp; b.vx *= s; b.vy *= s; b.vz *= s; sp = PHYS.BALL_LIMIT; }
  const k = PHYS.BALL_DRAG_K * sp * dt;
  const f = k < 1 ? 1 - k : 0;
  const onGround = b.z <= PHYS.BALL_R + 1e-6 && Math.abs(b.vz) < 1e-6;
  if (onGround) {
    const h = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    const nh = Math.max(0, h - PHYS.BALL_ROLL_DECEL * dt);
    if (h > 1e-9) { b.vx *= nh / h; b.vy *= nh / h; }
    b.x += b.vx * dt; b.y += b.vy * dt;
    return false;
  }
  b.vx *= f; b.vy *= f; b.vz = b.vz * f - PHYS.G * dt;
  b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
  if (b.z < PHYS.BALL_R) {
    b.z = PHYS.BALL_R;
    const up = -b.vz * PHYS.BALL_RESTITUTION;
    if (up > 0.6) { b.vz = up; b.vx *= PHYS.BALL_BOUNCE_H; b.vy *= PHYS.BALL_BOUNCE_H; return true; }
    b.vz = 0; b.vx *= PHYS.BALL_BOUNCE_H; b.vy *= PHYS.BALL_BOUNCE_H;
    return true;
  }
  return false;
}
export interface Mover { m: number; vx: number; vy: number }
/** 1-D collision along the unit normal (nx, ny) from a to b, restitution e. Conserves momentum exactly. */
export function collide(a: Mover, b: Mover, nx: number, ny: number, e: number): { a: Mover; b: Mover } {
  const va = a.vx * nx + a.vy * ny, vb = b.vx * nx + b.vy * ny;
  const j = ((1 + e) * (va - vb)) / (1 / a.m + 1 / b.m);
  return {
    a: { m: a.m, vx: a.vx - (j / a.m) * nx, vy: a.vy - (j / a.m) * ny },
    b: { m: b.m, vx: b.vx + (j / b.m) * nx, vy: b.vy + (j / b.m) * ny },
  };
}
