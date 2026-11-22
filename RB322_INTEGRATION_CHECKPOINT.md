# Super Beast Bowl simulator integration checkpoint — 22 November 2026

## OWNER BRIEFING

1. **Accomplished.** Mapped how the arcade game runs, imports rosters and applies its own rules. Checked the existing JSON roster against the pinned workbook.
2. **What the game can do now.** The existing browser and headless modes run the TypeScript arcade engine. The roster browser already has 712 registered players and displays morphology and ratings.
3. **Unimplemented or unproven.** A Native simulator integration, the refreshed roster, rule parity and the three-match verification remain pending. Carrier moves phase 2 was deferred in the simulator.
4. **Blocking.** The game has no simulator runtime integration. The owner needs to decide which engine should run interactive matches and how to display two roster fields absent from the pinned workbook.
5. **Recommended action.** Choose engine authority and the missing-field presentation in [QUESTIONS.md](QUESTIONS.md). That determines which tests and match results would verify the update.

## Revision and status

| Step | Status | Evidence |
|---|---|---|
| 1. Discover | DESIGN COMPLETE | Read-only inventory and workbook/JSON comparison below |
| 2. Update | Pending owner decision | No runtime, roster, rule or UI changes |
| 3. Verify | Pending the update | Zero new game tests or full matches run |

- Game base `fa4e39d3263044a71c56a7bb01ace5a906c10e9c`. The default branch and `fable/arcade-2` shared this head at discovery. The discovery branch is `codex/rb322-integration-discovery`.
- Simulator fallback for a future update is the exact reconciliation on `codex/rb-3-22-reconciled` at `eb30f605f24b906777b88d6cb3a552b3584639ef`, with the same tracked tree as RB‑3.22 `e6ca6a4e3bc7e76493d6aa2999acb48f4bf9dcc5`. It was inspected as a reference and was not installed in the game. It has stiff-arm, truck, straight stretch, handoff/block, ball-in-play, ball material and the 3 m carry release radius. Juke, spin, hurdle and angled stretch remain pending.
- Roster input inspected as provided at `81f92e3a90f927dcf725191c664dcc01a5996e43`, sheet `All 712 Players`.

## Findings

| Area | Game implementation |
|---|---|
| Runtime and input | A standalone TypeScript engine under `arcade_claude/src/engine/`, with seeded RNG, a fixed 60 Hz step, a Vite build and a Canvas 2D frontend. `src/main.ts` constructs the engine and runs it in the browser. Keyboard, touch and gamepad input are handled there. There is no Python package, runtime bridge or simulator submodule. The GitHub Pages workflow ships the static build. |
| Existing data integration | `npm run build:roster` runs `scripts/build_roster.py` to export the workbook's `All 712 Players` sheet into `data/rosters.json`. The browser and TypeScript headless runner both import that JSON via `src/engine/match.ts`. It already carries height, mass, arm span, standing reach and all nine workbook physical ratings. The importer applies a local Kamasi override after reading the sheet. Existing arcade-derived technical values have their own code and export. No ratings were generated for this review. |
| Rosters and lineups | The workbook and existing JSON each contain 712 unique IDs across 26 franchises, with identical ID sets. Every franchise can supply a 22-player game-day roster with 2 keepers, 2 archers and 18 field players. The workbook marks 1 keeper, 1 archer and 10 field players as projected starters for each franchise. The arcade selects a 12-player starting lineup and 10 reserves from those records. |
| Source differences | The pinned workbook dropped seven headers required by the current importer. The roster card displays two of them, readiness and development outcome. The same player IDs also carry different values. For example, existing JSON lists Dante Sinella at OVR 78 and the pinned workbook lists him at 99. The workbook carries Kamasi's current ratings and morphology, including 116.09 in height, while the arcade override says 116.1 in. |
| Duplicated rules and physics | `engine.ts`, `constants.ts` and `physics.ts` implement scoring, formation, restarts and ball flight locally. The arcade defaults to flat scoring, but has a banded mode with carry 5, throws 2/3/4 at the 10 m and 20 m cutoffs, half goal 1, full award 3 and own goal 2. Its carry check requires a holder at the goal; it does not classify a score from a release inside 3 m as a carry. Scrimmages use the incoming lateral spot and existing formation logic. Native uses centre-line placement (`y = 50`, equivalent to arcade `y = 0`) and neutral zones of 5 m and 20 m on snap40. The arcade opens periods with a First Hunt and uses its own ball drag, bounce and roll. |
| Running and tests | From `arcade_claude/`, `npm ci`, `npm run dev` or `npm run build`. `npm run headless -- <home> <away> <seed> banded 600` runs the arcade engine without a browser. `npm test` runs Vitest rule, physics, roster and rating tests. `npm run smoke` runs browser smoke checks with the dev server running. The repository's earlier ARCADE-2 report records 150 / 150 unit tests passed. That is historical evidence. |

### Read-only roster comparison output

```text
workbook 712 712 26 JSON 712 712 26 missing IDs [] extra IDs []
projected starter role counts {(1, 1, 10)} all teams can select 2/2/18: True
missing importer headers ['Camp score', 'Development outcome', 'OVR change', 'Pre-camp OVR', 'Readiness', 'Role familiarity', 'Salary (M MEL)']
```
