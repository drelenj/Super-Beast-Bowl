# ARCADE-3 report: Super Beast Bowl arcade on FINAL3_K10 and the ratings-0.4 K10 roster

Branch `claude/arcade-3` in `drelenj/Super-Beast-Bowl` (folder `arcade_claude/`). Pushed to this branch only; **nothing pushed or merged to `main`**, which deploys GitHub Pages; that waits for DreLen. The Codex branch `codex/rb322-integration-discovery` is untouched. The simulator (`beastball_simulator`, `codex/rb-3-46c` @ `78e57427`) was read only.

Status words: DESIGN COMPLETE / IMPLEMENTED / TESTED. Only DreLen ACCEPTS. **Arcade results are never simulator evidence.**

## OWNER BRIEFING

**1. Accomplished**

- The arcade now plays the FINAL3_K10 rules: 11 field players + Keeper + Archer a side, 3 tackles per possession, banded scoring (carry 7; throws 2 / 3 / 4; carry inside 3 m; own-Keeper goals void), coin-flip snap at the own 40 m to open each period (no First Hunt), the scrimmage formation with the designated receiver, neutral zone, snap hold, snap lane and offside, the new carrier boundary and end line, toss timeout = turnover, Keeper protection, zone residence, defence minor at count 0 with the offence keeping the ball, and the new Archer (5 arrows per possession, freeze points per period, draw-aim-release, ballistic arrows, no recovery after a thaw). IMPLEMENTED, TESTED.
- The roster is read straight from the ratings-0.4 K10 workbook (sha256 verified): 712 players, all 40 ratings exactly as in the workbook, Overall = OVR 0.422, gameday 22 and starters chosen the simulator's way, Keepers on K10 bodies, formation as the Defender-Ranger-Attacker count of the 11 field starters (your answer 1). The arcade's invented tech-1.0 ratings and the Kamasi Sinella override are deleted. IMPLEMENTED, TESTED.
- Motor and ball physics use the simulator's attr-map/2 mappings, catch energy model and RB-3.21 ball. The AI was rebuilt on the simulator's decision menu: every choice reads only what the athlete perceives, ratings change decision quality only, and difficulty changes only reaction time and decision noise. Contact layer (blocks, defender answers, carrier dodge / run-through / brace, tackle contain / drive / hit-stick), lane plays, quick game, planned rotation with energy fallback, Archer shadow price and the carrier's reaction to a visible draw are in. IMPLEMENTED; their rules are TESTED, their feel is not tuned.
- Your three delta answers are in the game: formation count, tackler across the neutral zone, Keeper reach uncapped.

**2. What the game can do now**

Play a full canon-length match (Human vs AI, AI vs AI, keyboard, gamepad or iPhone touch) on these rules, look at every athlete's canon ratings, and export them as JSON. 20 seeded AI-vs-AI matches complete without error (statistics below).

**3. Not done or unproven**

- **Scoring is almost all carries.** Throws score about once a match even though teams shoot often; most shots are saved or miss. Whether that matches the simulator is unknown: I have only the simulator's gate match totals (141-195 points per match), not its split, and arcade numbers are not evidence anyway.
- **Possessions are very short.** About 160 possessions per team per match, i.e. the ball changes hands every 7 to 8 seconds, mostly on interceptions (about 121 a match), saved shots and the third tackle. Margins swing widely (from 35-30 to 260-42).
- The contact layer, rotation shift length, ball values, injuries and coach quality are PROVISIONAL (see canon questions). The simulator's planned rotation table and JET plays are not ported.
- The arcade is a 60 Hz game, not a port: event clock, belief tracks and option builders are approximated.

**4. Blocking**

Nothing blocks review. Deploying to GitHub Pages needs your approval to merge `claude/arcade-3` into `main`.

**5. Recommended action**

Play a match on a computer from the branch build (`npm run dev` in `arcade_claude/`) or look at the screenshots, read the 15 canon questions, and decide whether to merge to `main` now or after a tuning pass on throwing and possession length.

## Delta table

The full delta, with simulator citations, is `docs/ARCADE3_DELTA.md` (committed earlier, `3fd3260`). Status of every row:

| Rows | Topic | Status |
|---|---|---|
| A1-A9 | Code-over-brief corrections | IMPLEMENTED as the code says |
| 1-7 | Teams, roster, rotation | IMPLEMENTED, TESTED. Rotation wave table not ported (planned shift per player instead, Q5). |
| 8-14 | Possession, tackles, clocks | IMPLEMENTED, TESTED |
| 15-23 | Scrimmage and snap | IMPLEMENTED, TESTED. Tackler across the neutral zone (answer 2). Playbook reduced, not the simulator's: offence calls three run lanes (left / middle / right at ±14 m, the simulator uses ±4 / ±12 m), quick left / right, and deep; defence calls press, contain or zone. Blocking is a job given to the Defender group in every offence call rather than a separate BLOCK play. JET not ported. |
| 24-28 | Scoring | IMPLEMENTED, TESTED. Flat scoring kept as a labelled switch, off by default. |
| 29-32 | Boundaries and toss-ins | IMPLEMENTED, TESTED |
| 33-35 | Keeper and Keeper Zone | IMPLEMENTED, TESTED. Reach uncapped (answer 3). |
| 36-44 | Archer | IMPLEMENTED, TESTED |
| 45-52 | Movement, physics, ball | IMPLEMENTED, TESTED. Carrier moves simplified to the dodge / run-through / brace menu. |
| 53-59 | Contact layer and AI decisions | IMPLEMENTED. Rules TESTED (difficulty, information); magnitudes PROVISIONAL (Q4). |

Deviations found while building, beyond the delta:

- The arcade's steering now limits speed so an athlete can stop at his target and a carrier keeps stopping distance to the boundary (carriers had been running out of bounds about 124 times a match). Pursuit and carries are exempt so they arrive at full speed.
- Catches are rolled at the ball's closest approach to the hands instead of first contact with the reach (the intended receiver's catch rate went from 56% to 93% in the headless check).
- A tackle on a new carrier inside the 500 ms control time changes possession immediately so the tackle counts; the turnover is recorded under the catch or pickup that made him carrier.
- `docs/TECH_RATINGS.md` and `docs/TECH_POPULATION_REPORT.md` are marked SUPERSEDED.
- Human controls: a PASS or SHOOT press is now kept for 0.35 s, so a press made while the carrier is still finishing a catch is no longer lost (the touch check exposed this). Controller only; no rule or rating changes.

## Gate results

| Gate | Result |
|---|---|
| Typecheck (`tsc --noEmit`) | PASS |
| Lint | PASS |
| Build (`vite build`) | PASS |
| Unit tests (`npm test`) | 102 / 102 pass: 74 rules, 20 physics, 8 roster. Every rule mapped to its simulator source and test in `docs/RULE_MATRIX.md`. |
| Smoke (`tests/smoke.cjs`, desktop + phone) | 27 / 27 PASS |
| Browser check (`tests/browser_check.cjs`) | 16 / 16 PASS, including 1x / 8x / 64x playback giving the identical state hash, and 32x vs 64x full match giving the identical final score and hash |
| Touch check (`tests/touch_check.cjs`, emulated iPhone) | 15 / 15 PASS: joystick, sprint ring, two-finger stick + PASS and stick + TACKLE, other buttons, pause, run to final, rematch, portrait hint. (The two-finger PASS check failed once before the input buffer fix.) |
| Catch check (`tests/catch_check.cjs`) | 5 / 5 PASS (the check now waits for the buffered release before reading the selection): control switches to the intended receiver on all 12 human passes; 12 of 12 caught by catch-assist alone |

## 20-match statistics (arcade only; not simulator evidence)

20 seeded AI-vs-AI matches, canon clock (4 × 600 s), banded scoring, Pro difficulty, seeds 1000-1019 (`npm run stats`; full table in `docs/STATS_20.md`, data in `docs/stats_20.json`). All 20 completed; none went to overtime.

| Measure | Value |
|---|---|
| Points per match (both teams) | 187.6 (per-match totals range 65 to 314, median about 186; 7 of 20 fall between 141 and 195) |
| Points per team per match | 93.8 |
| Possessions per team per match | 162.4 |
| Points per possession | 0.577 |
| Scoring split, points per match | carry 182.4, throw 20 m+ 3.4, award 0.6, throw 10-20 m 0.45, own goal 0.4, half goal 0.35 (no throws under 10 m) |
| Goals per match | 26.1 carries, 1.0 thrown, 0.2 own goals |
| Shots / saves per match | 145.9 / 27.9 |
| Turnovers per match, by type | interception 121.3, shot saved 72.1, third tackle 68.5, loose ball 20.6, boundary 10.0, zone residence 1.05, play clock 0.1 |
| Pass completion | 92.4% |
| Tackles per match | 434.7 |
| Archer per match | 101.7 legal arrows, 1.2 illegal, 36.9 freezes, 39.5 freeze points; 217.8 draws, 66.9 aborted |
| Contact per match | 911 block engagements, 468 sheds, 186 carrier evasions, 187 hand-offs |
| Fouls per match | 2.1 minors, 0 majors, 0 DQs, 0.1 offsides |
| Other per match | 16.3 toss-ins, 5.7 timeouts, 167 substitutions, 1.65 injuries |

What stands out: thrown goals are rare, interceptions are very frequent, almost no offsides or majors (the AI keeps to the rules), and there are many substitutions (the provisional shift length, Q5).

For reference only (not a target and not evidence): the simulator's FINAL3_K10 gate games total 141 to 195 points per match.

## Screenshots

In `docs/arcade3/screens/`:

| File | Shows |
|---|---|
| `smoke_menu.png`, `smoke_select.png`, `smoke_intro.png` | Menu, team select (26 colour crests), intro card |
| `smoke_match.png`, `04_play.png` | Live play: scoreboard with ARROWS n/5 · FREEZE PTS n/5, play-clock ring, tackle count, Archer draw line |
| `smoke_whistle.png`, `smoke_goal.png` | Referee banner, goal |
| `smoke_halftime.png`, `smoke_final.png`, `06_final.png` | Halftime and final stat screens |
| `smoke_roster_details.png` | Kamasi Sinella with canon physical, cognitive and technical ratings (OVR 97, Opening-day 98) |
| `07_ava.png`, `08_ava_final.png` | AI vs AI, browser |
| `smoke_phone_*.png`, `touch_*.png` | iPhone layout: tutorial, touch controls, pause, portrait hint, final |
| `catch_state.png` | Catch check state |

## Open canon questions

All in `docs/ARCADE3_CANON_QUESTIONS.md`, each with the arcade default:

1. Position groups for the formation count (D = TRP, GRD; R = PFD, HNT, TRK, SEN; A = PDR, STR, SCT).
2. Overtime coin flips after the first overtime (alternate, as the simulator's placeholder).
3. Coach decision quality (fixed middle error width; the coach reads no ratings).
4. Contact layer magnitudes (copied, PROVISIONAL).
5. Rotation shift length (240 s × (0.7 + 0.6 × Stamina), PROVISIONAL).
6. Ball material values (RB-3.21, PROVISIONAL).
7. Injuries (arcade placeholder).
8. Archer draw timing constants (copied from the simulator).
9. Human contact choice (sprint = hit-stick / run-through).
10-15. Carried over from ARCADE-2: sudden-death length, DQ replacement, live-play timeout restart, major foul in a Keeper Zone, head contact and held ball, logos.
