# Marvelous Mount 5th Rank: End the Owner's Turn on a Surface or Fall Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A rank-5 Marvelous Mount that is airborne when its owner's turn ends falls (5 bludgeoning, Prone, landing and cat/water reductions as the Fly-action fall), whether or not it flew that turn; ranks 4 and 6 are untouched.

**Architecture:** `summon-derive.mjs` records `endsOnSurface` for rank 5 only and `npc-summon.mjs` writes the actor flag `flyEndsOnSurface`; the fall block inside `flyerFallAtEndOfTurn` is extracted to an exported `dropFlyer` in `flyer-fall.mjs` and reused; a new leaf `scripts/mount-fall.mjs` (`groundMountsAtEndOfTurn`) runs on the owner's `pf2e.endTurn` beside `sinkMountsAtEndOfTurn`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-marvelous-mount-fly-surface-design.md` (Refs #3614, #3471, #3256, #983).

**Depends on:** nothing blocking: #3471's `mount-sink.mjs` and #3256's `flyer-fall.mjs` are on `main`.

## Global Constraints

- **Text (8.7.2; read from the pack):** 5th rank: "The mount has a Speed of 60 feet and can walk on water. It also has a fly Speed of 60 feet, but it must end its turn on a surface or fall." 4th and 6th ranks have no such clause (the 6th entry also omits "can walk on water", which the module keeps for ranks 3 to 6; leave that alone).
- **Rank 5 only:** `speedsForRank(5)` gains `endsOnSurface: true` (`summon-derive.mjs:35-42`); `deriveMountStats` returns `flyEndsOnSurface: speeds.endsOnSurface === true` beside `walkOnWaterEndsOnGround` (line ~80); `npc-summon.mjs` (line ~205) writes `flags.${MODULE_ID}.flyEndsOnSurface: true` the same conditional way.
- **A minion's turn is its owner's (#983):** the mount never takes its own turn, so the check runs on `pf2e.endTurn` for the owner's combatant (`module.mjs:1987` area), active GM only, through `liveMinionsOf(combat, ownerCombatant.id)`.
- **The rule is stricter than the Fly action's:** the mount must end on a surface even if it flew this turn, so the `flewTurn` record is not read. A mount with `flyEndsOnSurface` whose token elevation is above 0 falls. A player-controlled owner is handled the same way (the rule reads elevation, not Fly actions): automatic for any owner.
- **`dropFlyer(combat, combatant, core, { why }): Promise<void>`** is the extracted fall block of `flyerFallAtEndOfTurn` (`flyer-fall.mjs:97-128`: cat/soft-landing reductions, `fallDamage`, the elevation-0 update with `{ teleport: true }`, `core.applyFallToCombatant`, `landOnCreature` for an occupant below, one card). `why` replaces the card's "did not use a Fly action this round and" phrase; for the mount it reads "did not end its owner's turn on a surface". `flyerFallAtEndOfTurn` calls it with its own phrase and behaves exactly as before.
- **A fall does not remove the fly Speed** (the text says only "or fall"; a 5-damage fall never ends the spell, which ends only on more than 10 damage at once). The rider is the GM's call, as in #3471's card.
- **Collaborators:** `dropFlyer` needs `core` (`applyFallToCombatant`, `postNote`, `rollSave`, ...). `FLYER_CORE` lives in `dungeon-combat.mjs:14386` and `runFlyerFallAtEndOfTurn` there wraps the call; add one sibling one-line wrapper `runMountFallAtEndOfTurn(combatant, combat)` beside it that calls `groundMountsAtEndOfTurn(combat, combatant, FLYER_CORE)` (dungeon-combat.mjs is frozen, #2388: that wrapper is the only edit there). `module.mjs` imports it next to `runFlyerFallAtEndOfTurn` (line ~227) and calls it in the same handler (line ~1987).
- **Out of scope:** the owner's AI landing the mount before its turn ends (separate behaviour; File request after merge when the dispatcher says).
- Source-pin tests `readFileSync` `dungeon-combat.mjs` and `flyer-fall.mjs`: run them after the edit and keep pinned lines verbatim. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| summoned mount | an unlinked NPC actor with the minion flag, `flags.pf2e-dungeon-crawl.flyEndsOnSurface: true` (new), `walkOnWater`, token `elevation` a number (feet) | the stock steed with no flags | mount-sink.mjs, npc-summon.mjs |
| minions | `liveMinionsOf(combat, ownerCombatantId)` returns combatants with `.actor` and `.token` | n/a | mount-sink.mjs |
| elevation | `token.elevation` on the token document (`elevationOf(token)` in flyer-fall.mjs); a fall is one fly height (10 ft): 5 bludgeoning, Prone | n/a | flyer-fall.mjs:88 |
| flag reads | `actor.getFlag` after an update (v14 `unsetFlag` is a ForcedDeletion in diffs) | n/a | mount-sink.mjs read-back |

## Review Focus

- A rank-5 mount airborne when its owner's turn ends falls: elevation 0, 5 bludgeoning, Prone, one card, even with a `flewTurn` record.
- A rank-5 mount on the ground is untouched; a rank-4 or rank-6 airborne mount is untouched; a mount that is not a minion of the ending combatant is untouched; a dead mount is skipped.
- Landing on a creature below runs the DC 15 Reflex landing; a cat or water landing reduces the fall as for any flyer.
- A mount that already fell does not fall again (elevation 0) and keeps its fly Speed (it can Fly next turn).
- `flyerFallAtEndOfTurn` behaves exactly as before after the extraction (its existing tests pass unchanged).

## File Structure

- Create `scripts/mount-fall.mjs`, `tests/mount-fall.test.mjs`.
- Modify `scripts/flyer-fall.mjs` (the extraction), `scripts/summon-derive.mjs`, `scripts/npc-summon.mjs`, `scripts/dungeon-combat.mjs` (one wrapper), `scripts/module.mjs` (import and one call), `tests/flyer-fall.test.mjs`, `tests/summon-derive.test.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Extract `dropFlyer` and record the rank-5 clause

**Files:** Modify `scripts/flyer-fall.mjs`, `scripts/summon-derive.mjs`, `scripts/npc-summon.mjs`; Test `tests/flyer-fall.test.mjs`, `tests/summon-derive.test.mjs`.

**Interfaces:**
- Produces: `dropFlyer(combat, combatant, core, { why })` exported from `flyer-fall.mjs`; `speedsForRank(5).endsOnSurface === true` and `deriveMountStats(...).flyEndsOnSurface` (true for rank 5 only); the actor flag `flyEndsOnSurface`.

- [ ] **Step 1: Write the failing tests:** `speedsForRank` gives `endsOnSurface` for rank 5 and not for 2, 3, 4, 6; `deriveMountStats` carries `flyEndsOnSurface` the same way; the summon update writes the flag only for rank 5 (extend the existing summon-derive/npc-summon tests); `dropFlyer` with a custom `why` posts it on the card; every existing `flyerFallAtEndOfTurn` test still passes unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/flyer-fall.test.mjs tests/summon-derive.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the extraction (move the block from `const cat = ...` through the `postNote` into `dropFlyer`, `why` replacing the fixed phrase) and the three recorded changes; `flyerFallAtEndOfTurn` passes `why: "did not use a Fly action this round and"` so its card text is byte-identical.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-summon*.test.mjs`, the `flyer-fall.mjs` source-pin tests and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3614): extract dropFlyer and record the rank-5 mount's surface clause"`.

### Task 2: The owner's end-of-turn check, docs and the live check

**Files:** Create `scripts/mount-fall.mjs`, `tests/mount-fall.test.mjs`; Modify `scripts/dungeon-combat.mjs` (one wrapper), `scripts/module.mjs`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

**Interfaces:**
- Produces: `groundMountsAtEndOfTurn(combat, ownerCombatant, core): Promise<number>` (the number that fell; never throws); `FLY_ENDS_ON_SURFACE_FLAG = "flyEndsOnSurface"`.

- [ ] **Step 1: Write the failing tests** (a live-shaped summoned mount: minion flag, `flyEndsOnSurface`, token `elevation: 10`, and its owner's combatant, `core` stubbed with spies for `applyFallToCombatant`, `postNote`, `rollSave`): airborne rank-5 mount falls with the "did not end its owner's turn on a surface" card, even with a `flewTurn` flag; one on the ground, a mount without the flag, a mount that is not the owner's minion and a defeated mount do nothing; a second call in the same turn does nothing (elevation 0); a landing creature below triggers the Reflex landing; a thrown `core` function does not abort the other mounts.
- [ ] **Step 2: Run to verify failure:** `npx vitest run tests/mount-fall.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the module (the shape of `sinkMountsAtEndOfTurn` at `mount-sink.mjs`, same `liveMinionsOf` loop and `try/catch` per mount), the one wrapper in `dungeon-combat.mjs` beside `runFlyerFallAtEndOfTurn` and the `module.mjs` import and call line.
- [ ] **Step 4: Run to verify pass:** the new file, `tests/mount-sink.test.mjs`, `tests/flyer-fall.test.mjs`, the `module.mjs`/`dungeon-combat.mjs` source-pin tests, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards. Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `mount-fall.mjs` imported by `module.mjs`, importing `npc-summon.mjs` and `flyer-fall.mjs`; GROUPS and prose; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** summon a rank-5 Marvelous Mount for a scratch owner, raise its token to elevation 10 and end the owner's turn: it drops to 0, takes 5 bludgeoning and is Prone with one GM card; a rank-6 mount at elevation 10 stays aloft.
- [ ] **Step 7: Commit** `git commit -m "feat(#3614): a rank-5 Marvelous Mount falls unless it ends its owner's turn on a surface"`.

## Gate

- Targeted tests, the source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`. After merge, when the dispatcher says: a File request to the reporter for the owner's AI landing the mount before its turn ends.

## Self-review

- Spec coverage: the clause recorded for rank 5 only (Task 1); the flag written beside `walkOnWater` (Task 1); the owner's end-of-turn check on the same `pf2e.endTurn` handler (Task 2); `dropFlyer` extracted and reused with the mount's card text (Task 1); the fly Speed kept after a fall (constraint, test); any owner handled the same (constraint); the rider left to the GM (card); the seven spec tests (Tasks 1-2).
- Left to code reads at implementation: the exact lines of the extracted block, the `core` keys `dropFlyer` needs (all already in `FLYER_CORE`), and the pack's `why` phrase for the card.
- Types: `dropFlyer`, `groundMountsAtEndOfTurn`, `endsOnSurface`, `flyEndsOnSurface`, `FLY_ENDS_ON_SURFACE_FLAG` are named the same in every task.
