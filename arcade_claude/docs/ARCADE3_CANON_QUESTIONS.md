# ARCADE-3 canon questions for DreLen

Nothing here is decided. Each item names the default the arcade uses so the game keeps working, and where it lives in code. Only DreLen rules on canon. Items DreLen already answered during ARCADE-3 are listed at the end as a record.

## Open questions

| # | Question | Why it came up | Arcade default | Code |
|---|---|---|---|---|
| Q1 | **Position groups for the formation count.** Which positions are Defenders, Rangers and Attackers? | DreLen asked for the formation as a Defender-Ranger-Attacker count of the 11 field starters. Positions are being recalibrated, and the workbook has no group column. | D = TRP, GRD; R = PFD, HNT, TRK, SEN; A = PDR, STR, SCT. That gives 12 different formations across the 26 teams (most common 3-4-4, 9 teams; also 3-5-3, 4-4-3, 5-3-3, 2-4-5, 1-5-5 and others). | `data/rosters.json: positionGroups`, `scripts/build_roster.py` |
| Q2 | **Overtime coin flips after the first overtime.** | The simulator alternates them and marks this PLACEHOLDER (`period_start.py:9-10`, Q-RB33-1). | Same as the simulator: a new flip for the first overtime, then starts alternate. | `engine.ts: offenceFor` |
| Q3 | **The coach's decision quality.** Play calls (offence and defence scheme, run lane, quick target) are a menu like every other choice, but no coach has a rating. | The ratings rule says decision noise comes from the owner's rating. | A fixed middle error width (`COACH_OWNER = 0.5`). The coach reads only position groups and the game state, never ratings. | `ai.ts: COACH_OWNER, coachCall` |
| Q4 | **Contact layer magnitudes.** Push force (35 N/kg), stalemate band, shed boosts, dodge distance, threat windows. | Lead-set values in the simulator, not owner canon. | Copied where the arcade has the same mechanism; the arcade's block contest is simplified (one shed hazard per step, re-engage after 1.2 s). PROVISIONAL. | `contact.ts`, `engine.ts: resolveTackle` |
| Q5 | **Rotation shift length.** The simulator uses two waves on a planned shift table; the arcade did not port the table. | Needed so 18 field players share 11 places. | Each field starter plays a planned shift of 240 s × (0.7 + 0.6 × Stamina) before being changed at a dead ball, at most 3 changes per dead ball; the energy fallback (rest below 0.60, return at 0.75 or above) is the simulator's. PROVISIONAL. | `rotation.ts` |
| Q6 | **Ball material values.** RB-3.21 calls the ball a fictional material; the values are lead-set. | Needed for flight, bounce and roll. | Radius 0.1075 m, mass 0.4 kg, quadratic drag 0.0005, restitution 0.6, 44% horizontal speed kept per bounce, rolling deceleration 3 m/s². PROVISIONAL. | `physics.ts: PHYS` |
| Q7 | **Injuries.** The simulator models injuries separately; the arcade only rolls a chance on a hard knock-down from Durability. | Needed so Durability does something. | Arcade placeholder, labelled in code. | `physics.ts: injuryChance` |
| Q8 | **Archer draw timing in seconds.** Draw `1000·(1+0.6·(0.70−Strength))` ms, aim `800·(1+0.6·(0.70−Archery Accuracy))` ms, hold at most `4500·(1+0.6·(Strength−0.70))` ms. | These are simulator engineering constants, not owner canon. | Copied from the simulator. | `engine.ts: drawCycle` |
| Q9 | **Human contact choice.** A human player presses one TACKLE button; the simulator chooses among contain / drive / hit-stick, and a carrier among dodge / run-through / brace. | The arcade has a single button per action. | Tackle while sprinting = hit-stick, otherwise drive. Carrier contact while sprinting = run-through, otherwise dodge. The AI uses the full menus. | `main.ts` (human controller) |
| Q10 | **Sudden-death period length.** Carried over from ARCADE-2 (Q5). | No length is given. | 300 s periods, repeated until any score. | `engine.ts: resumeFromBreak` |
| Q11 | **Replacement after a disqualification.** Carried over from ARCADE-2 (Q6). | The exclusion window for a DQ is not given. | 120 s for a second major, 60 s for a fifth minor; then a same-role reserve enters at the next dead ball. | `engine.ts: foul, benchWindow` |
| Q12 | **Timeout called in live play by the team in possession.** Carried over from ARCADE-2 (Q10). | No restart is given. | Scrimmage at the spot for that team; tackle count and play clock unchanged. | `engine.ts: takeTimeout` |
| Q13 | **Major foul inside a Keeper Zone.** Carried over from ARCADE-2 (Q9), changed. | The ARCADE-2 default (1 m from the goal line) has no FINAL3 source. | Scrimmage at the goal line, which the FINAL3 scrimmage clamp then moves 10 m out, at the ball line (y = 50). | `engine.ts: majorFoul, award` |
| Q14 | **Head contact and held ball.** Carried over from ARCADE-2 (Q15). | In the Rulebook, not modelled in the arcade. | Not implemented. | — |
| Q15 | **Logos.** Carried over from ARCADE-2 (Q16). | Earlier brief said no real logos in the game. | Colour-scheme crests with the 3-letter abbreviation; the logo files stay in `assets/logos/`. | `src/ui/crest.ts` |

## Settled by FINAL3_K10 or by DreLen during ARCADE-3 (record only)

| Item | Ruling | Source |
|---|---|---|
| Formation string | Defender-Ranger-Attacker count of the 11 field starters (e.g. 3-5-3, 4-4-3). Group table: Q1. | DreLen, ARCADE-3 answer 1 |
| Tackler at a tackle scrimmage | Across from the snapper, separated by the neutral zone (zone edge + 0.5 m). | DreLen, ARCADE-3 answer 2; resolves simulator `formation.py:10-12` |
| Keeper reach | No cap; reach from the workbook body (K10 Keepers 2.79-3.63 m tall). | DreLen, ARCADE-3 answer 3; ARCADE-2 Q1 |
| ARCADE-2 Q2 (Kamasi Sinella) | The workbook carries the owner profile; the override file is deleted. | Workbook *Roster Changes*, 17 Nov |
| ARCADE-2 Q3 (restart after a half goal or award) | The offence keeps the ball: scrimmage at the spot, count 0, fresh 30 s. | FINAL3 `discipline.py` |
| ARCADE-2 Q4 (toss timeout) | Every toss timeout is a turnover. | Owner ruling 17 Nov |
| ARCADE-2 Q7 (Archer own-half rule) | No own-half rule exists in FINAL3. | `archery.py:72-76` |
| ARCADE-2 Q8 (zone breach spot) | Turnover at the attacker's spot. | `zone_residence.py:113-138` |
| ARCADE-2 Q11 (Hunt positions) | No First Hunt is played; every period opens with a coin-flip snap at the offence's own 40 m. | `period_start.py` |
| ARCADE-2 Q12 (who is immune) | Contact on a frozen player or within 1 s of a thaw is a major; the 10 s immunity is from arrows only. | `archery.py`, owner ruling 18 Nov |
| ARCADE-2 Q13, Q14 (ball, rating mappings) | Ball per RB-3.21 (values still PROVISIONAL, Q6); motor mappings per attr-map/2. | simulator `physics`, `roster.py:51` |
