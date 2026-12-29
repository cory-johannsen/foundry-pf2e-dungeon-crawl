# Drop-off Water Landing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A creature pushed off a drop-off into water takes the 20 ft water landing reduction, added to Cat Fall's, as the carry-release and flyer-fall paths already do.

**Architecture:** `resolveForcedMoveHazards` (`scripts/area-move.mjs`) gains an optional dep `landingReduction(target, cell, feet)` and adds its result to `fallReduction`'s `reduction`. `forcedMoveHazardDeps` (`scripts/combat-base-reactions.mjs`) supplies it from `softLandingReduction`/terrain kinds (`scripts/carry-landing.mjs`). `fallPhrase` names each source.

**Tech Stack:** ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-drop-off-water-landing-design.md` (#4243, PR #4249).

## Global Constraints

- Rule (Player Core "Falling"): 20 ft shorter into water; 30 only for an intentional dive, and a forced move is never a dive, so always 20 (#4238; `tests/water-landing-no-dive.test.mjs`, if merged, pins every `softLandingReduction(` caller: add `combat-base-reactions.mjs` to its exact caller list in this change).
- Total reduction = Cat Fall `reduction` + water reduction, never below 0; `landsOnFeet` unchanged. A missing or throwing `landingReduction` dep is a normal fall (reduction 0 from that source), as for `fallReduction`.
- `fallPhrase(feet, adjust)` keeps its two-argument shape; `adjust` gains `sources: string[]` (e.g. `["Cat Fall", "the water landing"]`). Text: `falls 30 ft, treated as 10 ft by Cat Fall and the water landing`; Cat Fall alone is the existing text exactly; water alone reads `treated as 10 ft by the water landing`.
- No water depth; no drop-off generation (the scene flag stays manual). `scripts/dungeon-combat.mjs` is not edited (#2388). `combat-base-reactions.mjs` is source-pinned in places: run its pin tests. Foundry 14 only; agents never bump `module.json`.

## Live data shape

| Field | Shape the code reads | How it was checked |
|---|---|---|
| Drop-off | `{ gx, gy, feet }` from the scene flag `pf2e-dungeon-crawl.dropOffs` | `area-move.mjs`, `forcedMoveHazardDeps` |
| Terrain kinds | `terrainAt(scene, { x, y, elevation }).kinds`: a Set live, an Array in some fixtures; `softLandingReduction` takes both | `carry-landing.mjs` |
| Token | `target.token` (document) with `elevation`; grid size `scene.grid.size` | `carry-landing.mjs` |

Fixtures use the Set shape beside the Array shape and a water Region (`behaviors.contents[]` of type `pf2e-dungeon-crawl.terrain`, `system.kind: "water"`, `testPoint`) as `tests/carry-landing.test.mjs` builds.

## Review Focus

- A 30 ft drop into water with no Cat Fall: 10 ft effective, 5 damage, not the full 15 (Task 1).
- A 15 ft drop into water: no damage and no Prone, note says treated as 0 ft (Task 1).
- Cat Fall 10 plus water 20 adds to 30, never negative (Task 1).
- A throwing `landingReduction` is a normal fall and the move is never undone (Task 1).
- Carry-landing and flyer-fall results are unchanged (Task 1 regression run).

## File Structure

- Modify `scripts/area-move.mjs` (`resolveForcedMoveHazards`, `fallPhrase`, the deps doc comment).
- Modify `scripts/carry-landing.mjs` only if a cell-based `landingKindsAtCell(scene, cell, elevation)` is added there (preferred: it reuses `terrainAt` and `footprint` beside `landingKinds`).
- Modify `scripts/combat-base-reactions.mjs` (`forcedMoveHazardDeps`: one new dep).
- Test: `tests/area-move-water-landing.test.mjs`; modify `tests/water-landing-no-dive.test.mjs` if present.

### Task 1: The landing reduction

**Interfaces:**
- Consumes: `softLandingReduction(kinds)`, `landingKinds` (`carry-landing.mjs`), `catFallReduction`.
- Produces: `deps.landingReduction(target, cell, feet): number`; `landingKindsAtCell(scene, cell, elevation): Set` (cell centre in pixels from `gx`/`gy` and `scene.grid.size`; empty Set when unreadable).

- [ ] **Step 1: Write the failing tests** (`tests/area-move-water-landing.test.mjs`): water at the landing cell reduces a 30 ft fall by 20 (5 damage, formula "5") and adds to Cat Fall's reduction; no water gives 0 (existing damage); a 15 ft fall into water is "no damage" with no `applyFall` call; the note names both sources, water alone, and Cat Fall alone (exact strings from Global Constraints); `kinds` as a Set and as an Array; a throwing dep gives the normal fall; `landsOnFeet` still takes no damage; `landingKindsAtCell` reads water at the cell's centre and the lowered elevation (`max(0, token elevation - feet)`) and returns an empty Set for a broken scene.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/area-move-water-landing.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `resolveForcedMoveHazards` read `deps.landingReduction?.(target, { gx: hit.gx, gy: hit.gy }, hit.feet)` in its own `try` (log `#4243` on failure), combine into `adjust = { reduction: cat + water, landsOnFeet, sources }`, and keep `fallDamage(hit.feet, adjust)`. Update `fallPhrase` to read `adjust.sources` (default `["Cat Fall"]` when absent, so today's callers and tests are unchanged). In `forcedMoveHazardDeps` add `landingReduction: (target, cell, feet) => softLandingReduction(landingKindsAtCell(combat?.scene, cell, Math.max(0, (Number(target?.token?.elevation) || 0) - feet)))`; mark the new `softLandingReduction(` call so the no-dive pin lists this file.
- [ ] **Step 4: Run** the new test, `tests/area-move*.test.mjs`, `tests/cat-fall*.test.mjs`, `tests/carry-landing.test.mjs`, `tests/flyer-fall.test.mjs`, `tests/dungeon-strike-riders-carry-landing.test.mjs`, `tests/water-landing-no-dive.test.mjs` (if present), the source-pin tests of `combat-base-reactions.mjs` (`grep -ln "readFileSync" tests/*.test.mjs` naming it), `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`), same `flock` command. Expected: PASS.
- [ ] **Step 5: Docs.** If `combat-base-reactions.mjs` or `area-move.mjs` gained an import edge to `carry-landing.mjs`, run `update-architecture-docs` (prose and `GROUPS`); else record "no import change" in the PR.
- [ ] **Step 6: Commit** `fix(#4243): a forced drop-off into water takes the water landing reduction`.

## Gate

- The tests above pass; scan guards and cycle test pass.
- **Architecture impact:** none expected; Step 5 confirms or runs `update-architecture-docs`.
- **Deployment impact:** `scripts/` changes, so a world reload after the update; no restart.
- No `module.json` change; no closing keyword ("Refs #4243, stays open"; it is a bug, so a live check may follow).
- **Live check (ops-verifier, scratch scope):** set the scene flag `dropOffs` on a scratch scene with a water Region at the landing cell, shove a creature in, and read the note and damage; clear the flag afterwards.

## Self-review

- **Spec coverage:** new dep and 20 ft reduction (Task 1 Step 3); adds to Cat Fall, never below 0 (tests); `landsOnFeet` unchanged; phrase names sources; throwing dep is a normal fall; left-out items stay out; tests as listed.
- **Decisions beyond the spec:** the landing elevation is `max(0, token elevation - feet)` (the spec says "the lowered elevation"); `sources` rides on `adjust` so `fallPhrase` keeps two parameters; the no-dive pin's caller list gains this file.
- **Type consistency:** `landingReduction`, `landingKindsAtCell`, `sources` are named the same throughout.
- **Proportion:** one task for one dep.
