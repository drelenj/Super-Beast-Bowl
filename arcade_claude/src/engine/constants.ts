// Rulebook / simulator FINAL3_K10 constants (beastball_simulator codex/rb-3-46c @ 78e5742). Units: metres, seconds.
// Arcade coordinates: x along the field (goals at x = -50 and +50), y across (-50..50; the simulator's y = 50 is our y = 0), z up.
export const FIELD_HALF = 50;               // playing surface 100 m x 100 m
export const GOAL_R = 3;                    // goal: semicircle radius 3 m
export const BALL_R = 0.1075;               // simulator ball radius
export const KEEPER_ZONE_R = 20;            // area closer than 20 m to goal centre
export const PLATFORM_BACK = 5;             // archer platform 5 m back from the boundary
export const PLATFORM_H = 5;                // and 5 m high
export const CENTRE_CIRCLE_R = 5;
export const SCRIM_LINE = 40;               // 40 m line: restarts after a score, at period starts, turnover floor
export const PERIOD_LEN = 600;
export const OT_LEN = 300;
export const PLAY_CLOCK = 30;
export const SNAP_LIMIT = 10;               // snap within 10 s (rules.py:133); timeout = offence offside (rules.py:417)
export const FIELD_PLAYERS = 11;            // 11 field + Keeper + Archer (field_roster_limit 12 non-Archers)
export const TACKLES_PER_POSS = 3;          // the third grounding tackle is a turnover (config.py:91)
// Archer (blitz_archery.py:15-18, archer_cycle.py, archery.py)
export const ARROWS_PER_POSS = 5;           // reset for the defending Archer on a turnover
export const FREEZE_POINTS_REG = 5;         // per team per period, periods 1-4
export const FREEZE_POINTS_OT = 3;          // per team per overtime period
export const CARRIER_FREEZE_COST = 2;       // ball carrier (or receiver of the pass in flight); off-ball 1
export const ARROW_SPEED = 250;             // m/s at release
export const ARROW_DRAG = 0.06;             // 1/s, exponential (physical_assumptions.arrow_drag)
export const FREEZE_TIME = 5;
export const IMMUNE_TIME = 10;              // immunity from arrows after a thaw
export const THAW_CONTACT_BUFFER = 1;       // contact within 1 s of a thaw is a major (config.py:48)
export const SPEED_UNIT = 44.704;           // speed rating 1.0 = 44.704 m/s
export const MAJOR_EXCL = 120, MINOR_EXCL = 60;
export const TOSS_IN_CLEAR = 3;
export const G = 9.81;
export const DT = 1 / 60;                   // fixed simulation step
export const BREAK_SHORT = 120, BREAK_HALF = 600, BREAK_OT = 180, BREAK_SD = 60;
export const TIMEOUTS_PER_HALF = 2, TIMEOUT_LEN = 45;
export const TOSS_READY = 1.5, TOSS_LIMIT = 4;   // toss-in ready after 1.5 s, deadline 5.5 s; timeout = turnover (17 Nov)
export const CONTROL_TIME = 0.5;                 // passive possession flips after 500 ms of uncontested control
// Scrimmage formation (native/rulebook/formation.py)
export const SPOT_MAX_ABS = 40;                  // scrimmage spot x clamped 10 m from either end line
export const RECEIVER_DEPTH = { scrim: 5, snap40: 10 } as const;
export const NEUTRAL_ZONE = { scrim: 5, snap40: 20 } as const;
export const SNAP_HOLD_M = 5;                    // nobody enters the neutral zone until the snap has travelled 5 m (or is touched)
export const LANE_MIN_HALF = 2, LANE_EXTRA = 1, LANE_BEYOND = 1;
export const OFFENSE_BEHIND = 1, DEFENSE_MARGIN = 0.5;
export const CLOCK_RUN_MIN = 10;                 // play clock runs through a tackle scrimmage if more than 10 s left (rules.py:132)
// Keeper Zone residence (zone_residence.py)
export const ZONE_RESIDENCE = 5;
export const ZONE_MARKED = 5;
// Scoring (banded canon; flat legacy switch)
export const CARRY_RELEASE_R = 3;                // a release within 3 m of the goal centre scores as a carry
export const BANDED = { carry: 7, bands: [[10, 2], [20, 3], [Infinity, 4]] as [number, number][], half: 1, award: 3, own: 2 };
export const FLAT = { carry: 2, bands: [[Infinity, 2]] as [number, number][], half: 1, award: 2, own: 2 };
// Defender baseline (config.py:56-58)
export const DEF_MARK_DIST = 5, DEF_BALL_LEASH = 25;
