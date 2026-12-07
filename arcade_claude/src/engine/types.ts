export type PosCode = 'STR' | 'SCT' | 'SEN' | 'TRK' | 'HNT' | 'TRP' | 'GRD' | 'PDR' | 'PFD' | 'KPR' | 'ARC';
/** Defender / Ranger / Attacker (field), or the specialist role code. PROVISIONAL table in data/rosters.json. */
export type PosGroup = 'D' | 'R' | 'A' | 'KPR' | 'ARC';

export interface PlayerData {
  id: string; name: string; pos: PosCode; group: PosGroup; age: number; yoe: number;
  /** Overall shown everywhere = interim "OVR 0.422" (owner, 24 Nov). */
  ovr: number;
  /** Opening-day OVR, kept as a secondary field. */
  ovrOpening: number;
  ovrTrials: Record<string, number>;
  role: string; formationWorkbook: string;
  jersey: number;
  gameday: boolean; starter: boolean;
  ancestry: string; ancestryClass: string; heightTribe: string; physique: Physique;
  heightIn: number; heightM: number; massLb: number; massKg: number; armSpanIn: number; armSpanM: number; reachIn: number; reachM: number;
  /** The nine canon physical ratings, integers 65-100. Never regenerated or adjusted. */
  phys: PhysRatings;
  /** Canon ratings-0.4 technical and cognitive ratings (0-100). Specialist ratings are null outside their role. */
  skills: SkillRatings;
  cognitiveArchetype: string; talentT: number;
  primary: string | null; secondary: string | null; shortfall: number | null;
}
export type Physique = 'Compact' | 'Lean' | 'Lanky' | 'Stocky' | 'Athletic' | 'Rangy' | 'Bulky' | 'Powerful' | 'Hulking';
export interface PhysRatings { speed: number; strength: number; jumping: number; acceleration: number; agility: number; balance: number; throwPower: number; stamina: number; durability: number }
export interface SkillRatings {
  vision: number; awareness: number; clarity: number; focus: number; reaction: number; instinct: number; anticipation: number;
  playmaking: number; defending: number; zoneCoverage: number; inAirBallPursuit: number; liveBallPursuit: number;
  passing: number; finishing: number; evasion: number; takedown: number; reflex: number; tackling: number; blocking: number;
  ballHandling: number; throwAccuracy: number; touch: number; catching: number; juke: number; spin: number; hurdle: number;
  stiffArm: number; truck: number; goalkeeping: number | null; disruption: number | null; archeryAccuracy: number | null;
}
export type SkillKey = keyof SkillRatings;
/** Body geometry in real units, from Height, Mass, Arm span and Standing reach only (no rating bonuses). */
export interface Body { radius: number; height: number; mass: number; reach: number; armSpan: number; armReach: number; handHeight: number }
export interface TeamData {
  franchise: string; formation: string; formationCounts: { D: number; R: number; A: number }; registered: number;
  gameday: string[]; starters: string[]; players: PlayerData[];
}
export interface TeamColors { abbr: string; slug: string; primary: string; secondary: string; accent: string; number: string; palette: string }

/** Motor parameters in real units, from the canon physical ratings through physics.ts (simulator attr-map/2). */
export interface Attr {
  speedRating: number; top: number; accel: number; braking: number; turning: number; jumpH: number;
  maxThrow: number; throwErrDeg: number;
  strength: number; balance: number; agility: number; stamina: number; durability: number;
  view: number; react: number;
}

/** Contact-layer choices. Carrier: dodge / run_through / brace. Tackler: contain / drive / hit_stick.
 *  Blocker: block (engage). Engaged defender (off-ball): push / stab / hip_jockey / avoid. */
export type ContactChoice = 'dodge' | 'run_through' | 'brace' | 'contain' | 'drive' | 'hit_stick' | 'block' | 'push' | 'stab' | 'hip_jockey' | 'avoid' | '';
export interface Intent {
  mx: number; my: number; sprint: boolean;
  pass: number;        // teammate athlete index or -1 (a pass to a teammate in reach is a hand-off)
  shoot: boolean;
  tackle: boolean;
  fire: number;        // archer: start a draw on this target (athlete index) or -1
  abort: boolean;      // archer: abort the current draw
  contact: ContactChoice;
}
export const NO_INTENT = (): Intent => ({ mx: 0, my: 0, sprint: false, pass: -1, shoot: false, tackle: false, fire: -1, abort: false, contact: '' });

export interface Stats {
  points: number; goals: number; passAtt: number; passComp: number; tackles: number; turnovers: number;
  saves: number; arrows: number; arrowHits: number; interceptions: number; minors: number; majors: number;
  catches: number; drops: number; shots: number; knockdowns: number; handoffs: number; blocks: number; sheds: number;
  secondsPlayed: number;
}
export const newStats = (): Stats => ({ points: 0, goals: 0, passAtt: 0, passComp: 0, tackles: 0, turnovers: 0, saves: 0, arrows: 0, arrowHits: 0, interceptions: 0, minors: 0, majors: 0, catches: 0, drops: 0, shots: 0, knockdowns: 0, handoffs: 0, blocks: 0, sheds: 0, secondsPlayed: 0 });

export type Role = 'field' | 'keeper' | 'archer';

export interface Memory { x: number; y: number; vx: number; vy: number; t: number; frozen: boolean; drawing: boolean; aim: number }

export interface Athlete {
  idx: number; team: 0 | 1; d: PlayerData; a: Attr; role: Role;
  body: Body;
  px: number; py: number;               // position at the previous sim step (render interpolation)
  /** energy reserve 0..1 (simulator fatigue_rotation reserve) */
  stamina: number;
  injured: boolean; onField: boolean; jumpT: number;
  line: number; slotY: number;          // formation slot (0 Defender, 1 Ranger, 2 Attacker)
  x: number; y: number; z: number; vx: number; vy: number; facing: number;
  intent: Intent;
  frozenT: number; immuneT: number; recoverT: number; thawT: number;
  groundedT: number; stumbleT: number; actT: number; act: string; celebrateT: number;
  noCatchT: number;
  excludedT: number; dq: boolean; minors: number; majors: number;
  kzT: number;
  /** pending Archer draw: target, game time when the release is due, and when the draw began */
  draw: { target: number; due: number; start: number; maxHold: number } | null;
  /** active sustained block (this athlete is the blocker): defender index and engagement time */
  block: { def: number; t: number } | null;
  // AI state (perception-bounded)
  mem: Map<number, Memory>; ballMem: { x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; holder: number };
  rolledPass: number;
  nextThink: number; tx: number; ty: number; aiSprint: boolean; aiPassAt: number; plan: Intent; lastFire: number;
  stats: Stats;
  look: { skin: number; hair: number; build: number; height: number; face: number };
}

export interface Arrow { team: 0 | 1; x: number; y: number; z: number; vx: number; vy: number; vz: number; target: number; life: number; tx: number; ty: number; resolved: boolean; receiver: number; epoch: number }

export interface GameEvent { t: number; period: number; clock: number; type: string; team: number; who: number; text: string; pts?: number; kind?: string; dist?: number }

export type Phase = 'pregame' | 'set' | 'live' | 'snap' | 'dead' | 'break' | 'final';

export type Difficulty = 'rookie' | 'pro' | 'legend';
export interface Whistle { t: number; kind: 'foul' | 'turnover' | 'out' | 'goal' | 'timeout' | 'injury' | 'sub' | 'hunt' | 'period' | 'info'; title: string; detail: string; team: number; who: number }
/** Per-match tallies, index = team. Only tracked events. */
export interface MatchStats {
  pointsPlay: [number, number]; pointsAward: [number, number]; arrowsLegal: [number, number]; arrowsIllegal: [number, number];
  minors: [number, number]; majors: [number, number]; dqs: [number, number]; turnovers: [number, number]; timeouts: [number, number];
  subs: [number, number]; injuries: [number, number]; reviews: [number, number];
  possessions: [number, number]; freezePoints: [number, number];
  /** turnovers suffered, by cause */
  turnoverTypes: [Record<string, number>, Record<string, number>];
  /** points by method: carry, release2/3/4, own, half, award */
  pointsBy: [Record<string, number>, Record<string, number>];
}
export interface Settings {
  seed: number;
  difficulty?: Difficulty;   // scales AI reaction time and decision noise only (default 'pro')
  scoring: 'flat' | 'banded'; // banded is canon (FINAL3_K10); flat is a labelled legacy switch
  periodLen: number;     // 600 canon; accelerated clock is a visible setting, off by default
  otLen: number;
}
