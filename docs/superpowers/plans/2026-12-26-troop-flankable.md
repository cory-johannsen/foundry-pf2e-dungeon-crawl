# Troops Are Flankable Per Segment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A troop segment can be flanked: after the system prepares an NPC with the `troop` trait, `system.attributes.flanking.flankable` is true, unless an explicit rule element (the module's Shed Armor effect) turned it off.

**Architecture:** A new leaf `scripts/troop-flankable.mjs` wraps the NPC actor class's `prepareBaseData` (the flag is base data, set at `pf2e.mjs:37850` inside `NPCPF2e.prepareBaseData`), installed once inside a `Hooks.once("ready")` and guarded like the `applyDamage` wrapper (`__pf2edcWrapped`, `reaction-intercept.mjs:823-874`); after the system's own preparation it sets the flag true for a troop whose value is still the trait-derived false. Nothing is stored. The geometry needs no change: each segment is its own token.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-troop-flankable-design.md` (Refs #2938, #2530, #769).

**Depends on:** nothing unmerged.

## Global Constraints

- **Rules text (NPC Core, Troop Defenses):** "You can measure flanking, cover, and the like using the center of any segment." Nothing says a troop cannot be flanked. The system sets `attributes.flanking.flankable = !traits.includes("troop")` (`pf2e.mjs:37850`, inside `NPCPF2e.prepareBaseData`); that one flag disables `Token#canFlank`, `isFlanking`, the attack-roll flanking check, the Flanked badge (`flanking-indicator.mjs` only asks `isFlanking`) and `isOffGuardFromFlanking`.
- **Wrapper:** wraps the NPC class's `prepareBaseData` (from `CONFIG.PF2E.Actor.documentClasses.npc`) once; after calling the original, for an actor whose `system.traits.value` (Array; Task 1 confirms live) contains `troop`, sets `system.attributes.flanking.flankable = true`. **Amended (Task 1 finding):** the flag is BASE data, so rule elements (`ActiveEffectLike`, phase `applyAEs`, from `prepareEmbeddedDocuments`) run AFTER the wrapper; the module's Shed Armor (`npc-timed-self-state.mjs:285`) and All-Around Vision still win with no off-switch detection, and the earlier `prepareDerivedData` draft with its `isExplicitlyNotFlankable` rule read is dropped.
- **Refresh at ready:** the first install re-prepares already-prepared NPC troops (world actors and troop-flagged scene-token actors; `actor.reset()`, as pf2e does for troop segments) whose flag is not true; per-actor try/catch; no refresh on a second install.
- **Never throws:** a failing wrapper leaves the system's value. Installs once (a marker like `__pf2edcWrapped`), registered from `module.mjs` through the same `safeRegister` / `Hooks.once("ready")` pattern as its neighbours, no `game` or socket read at module load (module-load test).
- **Flanking uses the targeted segment** (the specifier's reading, flagged for the owner in the PR body): two allies on opposite sides of that segment's own 10-foot square; the segments are not merged. The attacker side is unchanged.
- **Left out:** cover from segments. `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| troop trait | `actor.system.traits.value`: Array of slugs (Task 1 confirms against a live troop; compendium and live differ for some trait fields) | Task 1, read-only query |
| flag | `actor.system.attributes.flanking.flankable` boolean, derived | pf2e.mjs ~37850 |
| off switch | an effect item rule `{ key: "ActiveEffectLike", path: "system.attributes.flanking.flankable", value: false }` | npc-timed-self-state.mjs:285 |

## Review Focus

- A troop is flankable after preparation; a creature whose Shed Armor effect sets `flankable: false` stays false (also a troop wearing it).
- Two PCs on opposite sides of ONE segment flank it and it is off-guard to the attack; two on opposite sides of the whole troop but not of the targeted segment do not.
- The Flanked badge shows on the flanked segment only; non-troop creatures are unchanged.
- A re-prepare (an HP update) keeps the value; the wrapper is installed once (a second ready does not double wrap).

## File Structure

- Create `scripts/troop-flankable.mjs`, `tests/troop-flankable.test.mjs`.
- Modify `scripts/module.mjs` (one registration line), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Three reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** With the ops-verifier (read-only live query): confirm `system.traits.value` of a live troop token's actor is an Array containing `troop` and that a segment token is its own actor (unlinked) so the wrapper runs per segment; decide the reliable off-switch read (an `ActiveEffectLike` rule on the actor for that path, from `actor.rules` or the effect items) and confirm it is visible during `prepareDerivedData` after the system's own pass; locate the NPC class (`CONFIG.PF2E.Actor.documentClasses.npc` or `CONFIG.Actor.documentClasses.npc`) and how `applyDamage`'s installer guards against a second install (`reaction-intercept.mjs:823`).

### Task 2: The wrapper

**Files:** Create the leaf and test; Modify `scripts/module.mjs`.

**Interfaces:**
- Produces: `installTroopFlankable(deps?): boolean` (installs once, true when the wrapper is in place).

- [ ] **Step 1: Write the failing tests** (a troop NPC with `traits.value` an Array containing `troop`, synthetic token actors on a real grid, through the real wrapper): the prepared flag is true for a troop; it stays false for a creature with the Shed Armor `ActiveEffectLike` (also a troop with it); a non-troop is unchanged; two PCs on opposite sides of one 10-foot segment: `isFlanking` true and the attack roll gets off-guard; two on opposite sides of the whole troop but not the targeted segment: not flanking; the Flanked badge on the flanked segment only; a second install does not double wrap; a throwing original leaves the system's value.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/troop-flankable.test.mjs tests/flanking-indicator.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** `troop-flankable.mjs` (no combat-core import, #2388) and the one `module.mjs` line (`Hooks.once("ready", ...)` through the existing pattern; nothing read at load).
- [ ] **Step 4: Run to verify pass:** the same files, `tests/troop-*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: the new leaf imported by `module.mjs`, the troop paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch troop: two scratch PCs on opposite sides of one segment: the Flanked badge shows and the attack roll is against off-guard; the same PCs on opposite sides of the troop: no flank; a scratch troop with Shed Armor: not flankable.
- [ ] **Step 7: Commit** `git commit -m "feat(#2938): troop segments can be flanked"`.

## Gate

- Targeted tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the wrapper leaf and one-time install (Task 2); the off-switch respect (by ordering: rule elements run after `prepareBaseData`, tested in Task 2); targeted-segment geometry (Task 2 tests); the spec's five tests (Task 2).
- Found beyond the spec: the trait-derived false and the rule-element false are the same value, so the spec's "set true only when still the derived false" cannot compare values; the plan reads the explicit `ActiveEffectLike` rule instead.
- Left to code reads at implementation: Task 1's live trait shape and class lookup.
- Types: `installTroopFlankable` is named the same in every task.
