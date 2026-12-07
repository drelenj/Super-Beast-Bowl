# ARCADE-3 delta: Super Beast Bowl arcade vs simulator FINAL3_K10

**Status: DESIGN COMPLETE (read-only analysis). No game code has been changed for ARCADE-3 yet.** This document is the step-1 deliverable for DreLen's review before the large code changes. Only DreLen ACCEPTS.

## Sources (pinned)

| Source | Pin |
|---|---|
| Simulator | `drelenj/beastball_simulator`, branch `codex/rb-3-46c` @ `78e57427ed80037f6058e281e3b16f08a5ac3833`. Default config `FINAL3_K10` (`audit/native/soak/run.py:29-31`). |
| FINAL3_K10, as built | `RulebookConfigV3` from `audit/native/blitz1/trial.py:33-45` plus `FINAL3 = (*FINAL2, *CONTACT_SWITCHES)` (`audit/native/soak/run.py:27-28`). I built it with the simulator's own Python (`match_inputs('FINAL3_K10')`). Config digest `e9f9454419b1bee3ffa8e919acad42df13382713c1871ffb92e39de0f12b6262`. Full record saved as `docs/arcade3/final3_k10_record.json`. |
| Roster workbook | `claude/hp002-audit` @ `3515d95`, `audit/rosters/NBL_2026-27_Opening_Night_Rosters_ratings-0.4_overall-trials_keepers-10ft.xlsx`. **sha256 `6b68219a…5ed5`: matches the brief and the simulator's `K10_BOOK_SHA` (`native/nbl_roster.py:25`).** |
| Arcade | `drelenj/Super-Beast-Bowl` `main` @ `fa4e39d` (16 Nov 2026). The brief says "last updated 22 Nov"; there is no later commit on `main`. A branch `codex/rb322-integration-discovery` exists in the arcade repo; I have not touched it. |

All simulator citations below are `file:line` at that commit. "Arcade" means `arcade_claude/src/engine/engine.ts` unless another file is named.

## A. Where the code differs from the brief's list (code wins, as instructed)

| # | Brief said | Code says | Evidence |
|---|---|---|---|
| A1 | (Silent on period starts.) | **There is no First Hunt at period starts.** Each period opens with a coin-flip snap at the offence's own 40 m line (owner ruling 17 Nov 2026). The flip winner has periods 1 and 4, the loser periods 2 and 3; a second flip picks the first overtime, then overtime starts alternate. The Hunt code is kept but unused. | `native/rulebook/period_start.py:1-15, 25-36, 77`; installed for every rulebook build at `native/rulebook/engine.py:101-102` |
| A2 | "Archer… freeze points per period from one shared pool". | Correct, with details: **5 arrows per possession** are reset for the defending Archer only on a turnover (`authorities.py:73-79`). Freeze points are counted per team per period, not shared between teams: 5 in periods 1-4, 3 in overtime (`blitz_archery.py:15-18`, `authorities.py:31-34, 45-48`). An arrow needs 2 points left if aimed at the carrier and 1 otherwise (`archery.py:72-76`). The cost actually charged is 2 if the struck player is the carrier or the receiver of the pass in flight, else 1 (`archery.py:110-128`). | as cited |
| A3 | "Keepers… 5 s own-zone residence limit". | The 5 s rule applies to **field players**, not Keepers. An attacker more than 5 s in the zone he attacks gives a **turnover at his spot**. A defender in his own zone, **unmarked** (no opposing field player within 5 m) for more than 5 s, commits a **minor foul** (`zone_unmarked`), which at tackle count 0 is a half-goal award. Keepers are excluded. | `native/rulebook/zone_residence.py:1-12, 113-138`; `config.py:51-52` |
| A4 | "Nobody may cross into the neutral zone until the snap has travelled 5 m." | Same, and the hold also ends early if the snap is **touched or carried**. | `formation.py:32, 375-389` |
| A5 | "Contact layer ON by default (6 Dec)". | Matches FINAL3 (`run.py:27-28`). The module docstrings still say "default OFF" (`contact_layer.py:1`, `handoff_block.py:3-5`, `plays.py:3`); in the simulator that means "OFF in the base config, ON in FINAL3". | as cited |
| A6 | "11 field + 1 Keeper + 1 Archer". | Confirmed by running the build: 11 field, 1 Keeper and 1 Archer are active per side (`field_roster_limit = 12` counts non-Archers, `config.py:15`, `substitutions.py:27`). The docstring "Ten field starters" at `native/roster.py:239` is **stale**; slot filling adds the 11th. | measured |
| A7 | "Use the workbook's Opening-night role for starters" (implied by the old arcade). | The simulator **ignores Opening-night role**. Each franchise's gameday 22 is the top **2 KPR, 2 ARC, 18 field by `OVR 0.422`**, ties in sheet order. Starters are the top 11 field, the top KPR and the top ARC. The workbook's "Projected starter" flag marks only 10 field players per team. | `native/nbl_roster.py:31-35, 46, 64-67`; measured for Garvian Guardians and Ala Apex |
| A8 | Scoring: "carry 7; throws 2/3/4; half 1; award 3; own goal 2". | Matches. In addition: **any release within 3 m of the goal centre that scores counts as a carry (7)** (`carry_release_radius_m`), and **a goal involving the scoring team's own Keeper is void** (treated as out of play). | `config.py:62, 184-186`; `scoring.py:64-98`; `authorities.py:125-129` |
| A9 | "30 s play clock carries through tackles". | Same. Also, while a tackle scrimmage is being set, **the play clock keeps running through the dead ball if more than 10 s were left** when the tackle happened; it stops otherwise. Expiry during that dead ball is a turnover. | `rules.py:132, 406-409, 456` |

## B. Rule / constant / behaviour delta

Class: **CANON** = rule of the sport; **ENG** = engineering/physics; **BEH** = AI/feel. "Plan" is what I propose for the arcade. Nothing in the Plan column is implemented yet.

### B1. Teams, roster and rotation

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 1 | On the field | 10 field + Keeper + Archer (`data.ts: buildLineup`) | 11 + 1 + 1 | 11 field; formation strings grow by one (see Q3) | CANON |
| 2 | Gameday 22 and starters | "Projected starter" flags; bench = next 10 non-"Outside projected 25" | Top 2 KPR, 2 ARC, 18 field by OVR 0.422; starters top 11 / 1 / 1 (A7) | Same selection | CANON |
| 3 | Displayed Overall | Opening-day OVR | Interim Overall = `OVR 0.422` (workbook *Method & Canon*, "Overall") | Show OVR 0.422 as Overall; Opening-day OVR as a secondary field | CANON |
| 4 | Ratings | 9 physical (canon) + 19 ARCADE-DERIVED tech-1.0 | 9 physical + ratings-0.4: Vision, Awareness, Clarity, Focus, Reaction, Instinct, Anticipation, Playmaking, Defending, Zone Coverage, In Air Ball Pursuit, Live Ball Pursuit, Passing, Finishing, Evasion, Takedown, Reflex, Tackling, Blocking, Ball Handling, Throw Accuracy, Touch, Catching, Juke, Spin, Hurdle, Stiff Arm, Truck, Goalkeeping (KPR only), Disruption and Archery Accuracy (ARC only) | Use the canon ratings everywhere a match exists; retire tech-1.0 except where no canon rating exists (mapping table in the implementation PR) | CANON |
| 5 | Rotation | Tired players subbed out under 30% stamina | **Planned rotation**: starters are split into two waves by position group. Wave 0 rests the last 4 min of periods 1 and 3, wave 1 the first 4 min of periods 2 and 4; none in overtime. Fallback on energy: rest below **0.60**, return above **0.75**. Keepers have a 36 min regulation minimum. | Port waves + thresholds | CANON (rotation) / BEH (wave split) |
| 6 | Energy model | One sprint-drain stamina number | Rates recorded in the config's `fatigue_rotation_parameters` (planned rate scale 0.58): field recovery 0.00035, sprint drain 0.003132, bench recovery 0.000928; physical output down to −40% and technique down to −30% as energy falls (`fatigue_rotation.py:7-20`) | Port the parameters into the arcade's stamina | ENG |
| 7 | Keeper bodies | Workbook heights (old) | Workbook K10 heights (owner ruling 5 Dec, normalised around 10 ft); generic Keeper 3.048 m / 260.6 kg / arm span 3.3015 m / standing reach 3.918 m | Read the K10 workbook as is; use the generic body only where a Keeper is missing | CANON |

### B2. Possession, tackles and clocks

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 8 | Tackles per possession | 2 (turnover on the 2nd) | **3** (turnover on the 3rd); offence minors and missed snaps count toward the same limit | 3 | CANON |
| 9 | Tackle near goal | First tackle under 10 m from the goal plane moves to 10 m | Same for the first tackle; **every** scrimmage spot is then clamped to x ∈ [10, 90] | Clamp all scrimmage spots | CANON |
| 10 | Turnover spot | Spot, or the new team's own 40 m line if closer to the goal it attacks | Same rule, applied to possession expiry, nth tackle, turnover and offence-minor turnover | Unchanged | CANON |
| 11 | Play clock through a tackle | Stops on dead balls | Keeps running through the tackle scrimmage's dead time if more than 10 s left (A9) | Port | CANON |
| 12 | Snap timeout | 10 s; missed snap = count +1 and 5 m back | 10 s; resolved as an **offence offside** (count +1, 5 m back; turnover at the last count) | Same outcome; relabel | CANON |
| 13 | Period start | First Hunt | **Coin-flip snap at own 40 m** (A1) | Port; drop the Hunt from play (keep the code, unused) | CANON |
| 14 | Timeouts, breaks, review | 2 per half, 1 in overtime, none in sudden death; breaks 2/10/2/3 min and 1 min; review 5 cm | Same (`authorities.py:45-51`, `config.py:25-28`) | Unchanged | CANON |

### B3. Scrimmage and snap

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 15 | Snap | The snapper passes to the "best" teammate | **Straight-back snap to a designated receiver** directly behind on y = 50, 5 m deep (10 m on the 40 m snap). The receiver is the eligible teammate nearest that spot, or a team designation. | Port | CANON |
| 16 | Ball line | The scrimmage spot sets x and y | The spot sets **x only**; the ball is at y = 50 (arcade y = 0) | Port | CANON |
| 17 | Tackler at contact scrimmage | 5 m beyond the snapper | Across from the snapper on y = 50 at the near edge of the neutral zone, just outside it | Port | CANON |
| 18 | Neutral zone | None (sides of the line only) | 5 m deep toward the defence (20 m on the 40 m snap). Defence 0.5 m beyond it, offence ≥ 1 m behind the ball line. Nobody may enter until the snap has travelled 5 m or is touched (A4). Pre-snap intrusion is offside (R2); intrusion during the snap's first 5 m is offside (R2). | Port with offside penalties | CANON |
| 19 | Snap lane | None | At snap initiation no offensive player other than snapper and receiver may be inside the corridor from the snapper to 1 m past the receiver. Half-width = max(2 m, largest acquisition radius on the field + 1 m), where acquisition radius = arm reach + body radius + 0.2 m. A violation is an offence offside (R3). Motion elsewhere is legal. | Port | CANON |
| 20 | Frozen players at a formation | Stay frozen | **Unfrozen** at the formation, with no thaw buffer and no immunity | Port | CANON |
| 21 | Keeper Zone at formation | Residence clock runs whenever live | Players may line up inside a Keeper Zone; residence timers start only when the snap hold ends | Port | CANON |
| 22 | Offside | Prevented by positioning | Defence offside: count −1, 5 m forward; offence: count +1, 5 m back (turnover at the last count) | Port | CANON |
| 23 | Plays and schemes | None (free play) | Offence plays FREE / VERT / BLOCK / JET, run-lane plays LANE / LANE_IS / LANE_OS / LANE_IW / LANE_OW (±4 / ±12 m), QUICK (3-8 m routes, pass inside 1.5 s, ≤ 22 m). Defence FREE / MAN / BASE_ZONE / ZONE_DROP. | Port a reduced playbook: FREE, VERT, LANE_IS/OS/IW/OW, QUICK; MAN and BASE_ZONE. JET deferred. | BEH |

### B4. Scoring

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 24 | Default scale | Flat by default; banded switch carry 5 | **Banded is canon**: carry 7, throws 2 (< 10 m), 3 (10-20 m), 4 (≥ 20 m), half goal 1, full award 3, own goal 2 | Banded default; keep flat as a labelled switch | CANON |
| 25 | Release inside 3 m | Thrown goal, 2 | Counts as a **carry (7)** | Port | CANON |
| 26 | Own Keeper involvement | Goal stands | A goal held, released or touched by the **scoring team's Keeper** is void and treated as out of play | Port | CANON |
| 27 | Own goal | Holder or deliberate releaser on the defending side (16 Nov ruling) | Same: holder, release team (survives deflections) or last releaser on the defending side | Unchanged | CANON |
| 28 | Defence minor at count 0 | Half goal / award, then the **conceding team** restarts at its own 40 m | Half goal (1) in P1-3, award (3) in P4+, then the **offence keeps the ball** with a scrimmage at the spot, count 0 and a fresh 30 s | Port. Answers arcade-2 canon question Q3. | CANON |

### B5. Boundaries and toss-ins

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 29 | Carrier out | Carrier's centre on or past the line | Out only when the **body (radius) touches the surface** beyond a line while not airborne; a held ball over the line is in | Port | CANON |
| 30 | End line | Same as sideline | Like the sideline for carriers, **except inside the goal mouth**, where only the side lines count and breaking the plane is a carry goal | Port | CANON |
| 31 | Toss timeout | Owner ruling 16 Nov: spotted 5 m out from the goal line | **Owner ruling 17 Nov supersedes it: every toss timeout is a turnover**, scrimmaged at the other team's own 40 m line or the spot, whichever is closer to the goal it attacks | Port (17 Nov wins as the later ruling) | CANON |
| 32 | Toss-in timing | Ready 1.5 s, thrown within 4 s | Same (5.5 s total) | Unchanged | CANON |

### B6. Keeper and Keeper Zone

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 33 | Keeper protection | Only while holding the ball in his zone | Protected while **his team has passive possession** and he is in his own zone; contact on him is a major | Port | CANON |
| 34 | Freezing a Keeper | Allowed outside his zone | No arrow may target a Keeper (target must be a field player) | Port | CANON |
| 35 | Zone residence | Attacker > 5 s → turnover at the 20 m line | See A3: attacker → turnover **at his spot**; unmarked defender → minor | Port | CANON |

### B7. Archer

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 36 | Budget | 15 arrows + 5 freezes per possession | 5 arrows per possession + freeze points per period (A2) | Port | CANON |
| 37 | Legal target | Opponent not frozen / immune / recovering, **in the Archer's own half** | Opponent **field player** of the team **in passive possession**, not frozen or immune, **outside both Keeper Zones**, Archer eligible, phase live, Hunt cleared, enough freeze points. **No own-half rule.** | Port; drop own-half | CANON |
| 38 | Illegal arrow | Forfeited + minor | Same (the minor is never a contact foul) | Unchanged | CANON |
| 39 | Draw-aim-release | Instant release, 1.6-2.8 s cooldown | Draw `1000·(1+0.6·(0.70−Strength))` ms, then aim `800·(1+0.6·(0.70−Archery Accuracy))` ms, then release; a draw can be held at most `4500·(1+0.6·(Strength−0.70))` ms | Port | CANON / ENG |
| 40 | Arrow flight | Straight line at 250 m/s | 250 m/s at release, with **gravity and drag** (`arrow_drag` 0.06 /s, exponential); hits a body cylinder (radius + 4.5 cm) between 12% and 100% of height; panel strike 20-80% (`archery.py:183-209`) | Port | ENG |
| 41 | Freeze recovery | 3 m back over 2 s, then 10 s immunity | **No recovery movement** (owner ruling 18 Nov, RB-3.8). Freeze 5 s, then 10 s immunity from arrows; contact with a just-thawed player within **1 s** is a major | Port | CANON |
| 42 | No-fire windows | During the Hunt | Also: **no arrow until the snap hold ends** (released → inert, not charged); an arrow in flight at a possession change or dead ball is inert | Port | CANON |
| 43 | Archer AI | Legal-zone margin, quota sense | Values strikes against a shadow price of remaining points; carrier targets cost 2 | Port the price | BEH |
| 44 | Carrier reacts to a visible draw | No | A visible Archer draw is published to athletes who can see it (`port.py:355-370`); the carrier may cut, hand off or pass (`contact_layer.py:165`) | Port (contact layer) | BEH |

### B8. Movement, physics and ball

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 45 | Top speed | `Speed/100 × 44.704` | Same (`roster.py:51`) | Unchanged | CANON |
| 46 | Acceleration | 9-18 m/s² placeholder | `12.5 × rating` m/s² | Port | ENG |
| 47 | Braking / turning | Brake ×1.6; turn 2.2-5.5 rad/s | Braking `16.875 × Agility`, turning `16.25 × Agility` | Port | ENG |
| 48 | Jump | 0.45-1.25 m placeholder | `1.3 × rating` m | Port | ENG |
| 49 | Throw speed | `ThrowPower/100 × 72` | `134.1 × (0.5 + 0.5·x)`, x = (rating − 0.4)/0.6; base aim error `max(0.15°, 3°·(1−x))` | Port | ENG |
| 50 | Ball | Drag 0.004, bounce 0.45 | Drag 0.0005 (quadratic), horizontal kept per bounce 0.44, restitution 0.6, roll decel 3 m/s², ball speed limit 134.1 m/s | Port | ENG |
| 51 | Hand-off | None | Hand-off action, delay `150·(1.35 − 0.5·BallHandling)` ms | Add | CANON / BEH |
| 52 | Carrier moves | Tackle odds only | Stretch at the plane (200 ms), juke, spin, hurdle, stiff arm, truck (momentum contest) | Port simplified | BEH |

### B9. Contact layer, AI decision model (ON in FINAL3)

| # | Topic | Arcade now | FINAL3_K10 | Plan | Class |
|---|---|---|---|---|---|
| 53 | Decision quality | Difficulty scales reaction and noise; some choices are probabilistic | Every choice is a menu; each option's value gets symmetric noise of width `0.75 × (1 − rating of that option's owner skill)`; the best is taken. **Ratings change quality, never tendency.** Sense 100 ms, decide every 300 ms, latency 200 ms. | Port the menu; difficulty widens noise / slows cadence only | BEH |
| 54 | Sustained blocking | None | Pushing contest per blocker-defender pair at 35 N/kg; outcomes stalemate (ratio band 0.42-0.56), drive back, overpowered, shed (rip ×1.38, swim ×1.52, spin ×1.45), fight through, disengage; 2.5 s max commitment; double-team cap 1.85 | Port the contest | ENG / BEH |
| 55 | Carrier contact choices | None | Dodge (lateral 2.8 m, needs ≥ 0.15 s), run through, brace (owner: Evasion), within a 0.42 s threat window | Port | BEH |
| 56 | Defender contact choices | Tackle when in reach | Contain / drive / hit-stick (owner: Takedown) from 4.2 m | Port | BEH |
| 57 | Off-ball hand-to-hand | None | Push / stab / hip-jockey / avoid within 1.65 m (1.85 m for a ball in the air), below the neck and above the hip, no grip or pull | Port | CANON (legal band) / BEH |
| 58 | Lane reading | None | Carrier evaluates gaps at −8/−4/0/4/8 m, 12 m ahead | Port | BEH |
| 59 | Defender baseline | Marking AI | Each defender stays within 5 m of an opposing field player or within 25 m of the ball (public team instruction) | Port | BEH |

## C. Roster workbook check (read only)

- **sha256 verified**: `6b68219a33627e9bf9944b99d2d73b29f9826cac7f4b2104fa39a4fdc5e46ed5`.
- 712 players, 712 unique IDs, 26 franchises.
- Every franchise has at least 2 KPR, 2 ARC and 18 field players, so **the build will reject no roster**. Teams with 3-4 Keepers or Archers keep the top 2 by OVR 0.422.
- Ratings version `ratings-0.4` for all 712. 40 rating columns, all integers 0-100. Specialist columns are blank outside their role (Goalkeeping: KPR only; Disruption and Archery Accuracy: ARC only).
- OVR 0.422 ranges 67-99, mean 78.8.
- **Kamasi Sinella override is now redundant.** The workbook carries the owner profile exactly: OVR 98, 1,018 lb, arm span 127.7 in, reach 150.9 in, Rangy, Ly'Kun/Shynän/Dryqona (Tri), ratings 94/96/93/91/94/93/95/97/96 (*Roster Changes*, 17 Nov). I will delete `data/roster_overrides.json`. Note: his ratings-0.4 skills are floored at 90 (owner), and his OVR 0.422 is 97.
- The workbook no longer has Pre-camp OVR, OVR change, Camp score, Readiness, Role familiarity, Development outcome or Salary (removed 17 Nov). The roster view will drop them.

## D. Canon questions this delta raises (to go in `ARCADE3_CANON_QUESTIONS.md`)

1. **Formation strings with 11 field players.** The workbook's Formation column (3-4-3, 4-3-3, 3-5-2, 3-3-4) sums to 10. The simulator does not use it (plays set the layout). Arcade default: keep the string for display and add the 11th player to the middle line.
2. **Overtime coin flips after the first overtime** alternate: marked PLACEHOLDER in the simulator (`period_start.py:9-10`, Q-RB33-1). Arcade will copy it.
3. **Tackler placement** "across from him" is marked "interpretation; owner to confirm" in `formation.py:10-12`.
4. **Keeper reach** (carried over from ARCADE-2): the 58 K10 Keepers are 2.79-3.63 m tall with standing reach 3.45-4.70 m, against a 3 m goal. The simulator imposes no cap. Arcade copies that.
5. **Contact layer magnitudes** (35 N/kg, stalemate band, shed boosts) are lead-set values in the simulator; the arcade will copy them, labelled PROVISIONAL.

## E. What the arcade cannot reproduce exactly

The arcade is a TypeScript game, not a port. Arcade results are never simulator evidence. In particular:
- The arcade runs at 60 Hz with its own integrator; the simulator's event-clock kernel, belief tracks and reaction clock will be approximated.
- The PRISM menus will be ported as one shared noisy-argmax chooser over the same option families, not as the simulator's full option builders.
- I will not try to match the simulator's scores, trace hashes or rates.

## F. Proposed order of work (after approval)

1. Roster rebuild (ratings-0.4, OVR 0.422, K10 bodies, 22-man selection), delete the override, rating-mapping table.
2. Rules: 11 field, 3 tackles, banded default, coin-flip starts, scrimmage formation (designated receiver, y = 50 line, neutral zone, snap hold, snap lane, offside), boundaries, toss timeout turnover, Keeper protection, zone residence, defence-minor restart, Archer budget / legality / cycle / no recovery.
3. Physics mappings and ball material.
4. Contact layer, plays, rotation, decision menu.
5. Tests for every changed rule, `RULE_MATRIX.md`, gates, 20-match stats, report.

Estimated size: items 1-3 are a few hours each to do properly with tests; item 4 is the largest and least certain.
