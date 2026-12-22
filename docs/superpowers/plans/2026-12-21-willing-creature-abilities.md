# Five Willing-Creature Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Siphon Mind, Tissue Siphon, Vargouille's Kiss, Implant and Warding Shift get module rows whose Requirements accept a willing creature (`isWilling`, #3244), each hash-pinned to its pack text, so they stop being invisible to the AI.

**Architecture:** The grab-save family (`scripts/npc-grab-save.mjs`, table `data/npc-grab-save-abilities.json`) already hosts self-contained ability modules (Bore into Brain, Held Heal, Gnaw, ...): each exports `<x>Problems`, `<x>Matches`, `<x>Targets`, `describe<X>Offer` and an executor that `npc-grab-save-apply.mjs` delegates to. Four new modules follow that pattern; Warding Shift is capability-gated (Task 4). Capabilities the repo lacks are split out to the reporter, as the spec allows.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-21-willing-creature-abilities-design.md` (Refs #3377, #3244).

**Depends on:** nothing unmerged (#3375's willing readers are merged: `isWilling` in `willing-signal.mjs`, `isHelplessTarget` in `npc-helpless-target.mjs`).

## Global Constraints

- `scripts/dungeon-combat.mjs` is frozen (#2388): a new family hook is a one-line call site only, in new modules otherwise. Source-pin tests that read it run after any edit.
- Every row is pinned by the pack text's `descriptionHash` (`npc-prose-table.mjs`); a changed text disables the row. The five texts are the pf2e 8.7.2 items (below).
- Willingness is the GM-set flag `isWilling(actor)`, never asked of a player mid-turn. A target must be one of the user's opponents (a PC) or, for Warding Shift, an ally; reach is footprint aware (`pf2eDistanceFeet`).
- A condition is applied through the existing helpers (`conditionValue` / `applyCondition` deps), the 24-hour temporary immunity through `recordNpcAbilityExpiry` / `getNpcAbilityImmunityUntil` (combat-leaves-3.mjs:1805, 216).
- Agents never bump `module.json`. Deployment impact world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| willing | `actor.getFlag("pf2e-dungeon-crawl", "willing") === true` on the (unlinked token's synthetic) actor | n/a | willing-signal.mjs:15 |
| conditions | `actor.hasCondition(slug)`, `actor.getCondition(slug)?.value` | n/a | bore-into-brain.mjs, npc-helpless-target.mjs |
| persistent bleed | a persistent-damage condition item with `system.persistent.damageType "bleed"`; `hasPersistentDamage(actor, "bleed")` (drain-blood-rider.mjs:19) | same | drain-blood-rider.mjs |
| grabbed by the user | the module's grab record on the target (`heldGrabbedOrRestrained` reader in npc-grab-save.mjs) | n/a | npc-grab-save.mjs |
| item text | `item.system.description.value` (HTML with @UUID/@Check/@Damage); hash via `descriptionHash` | same | the five pack items: Ilakni, Fleshforged Conformer, Vargouille, Xill, Hellknight Field-Maralictor and Knight |

Pack texts (8.7.2): **Siphon Mind** (Ilakni, 2 actions, mental occult): Requirements the target is Grabbed by Ilakni, helpless, or willing, and adjacent; Will DC 30 with options `damaging-effect,inflicts:stupefied`; critical success unaffected and immune 24 hours; success 3d6 mental; failure 6d6 mental and Stupefied 1 (or +1, maximum 4), a creature killed by it leaves its body alive; critical failure 12d6 and Stupefied 2 (maximum 4). **Tissue Siphon** (1 action, manipulate occult): within reach of an Unconscious or willing creature, or one taking persistent bleed damage; Fortitude DC 26; on a failure Drained 1 and it takes its persistent bleed damage now. **Vargouille's Kiss** (3 actions, disease occult): adjacent to a Paralyzed, Unconscious or willing humanoid; Fortitude DC 18; five stages of 2 hours; halted in sunlight or a 3rd-rank or higher light effect. **Implant** (Xill, 2 actions, manipulate): adjacent to an Unconscious, willing or Paralyzed creature; "implants xill eggs in the creature's flesh". **Warding Shift** (Knight and Field-Maralictor, 1 action): adjacent to a willing ally; moves it 5 feet in any direction and can Step into the vacated space.

## Review Focus

- A flagged-willing PC that is NOT adjacent, and an unflagged conscious PC that is adjacent: neither is a legal target for any of the five.
- Siphon Mind's stupefied increase caps at 4 and never lowers an existing higher value; a critical success sets the 24-hour window for that target only, other targets still legal.
- Siphon Mind failure kills a creature at 0 HP: the card carries the GM note "the body lives on, Osoyo may animate it", never a module-side animation.
- Tissue Siphon on a creature with no persistent bleed: still legal when Unconscious or willing; Drained 1 on a failed save; the bleed damage is a GM note until the "apply now" capability exists (no persistent tick is run outside a turn end).
- A changed ability text (hash mismatch): the row is disabled and the existing prose path is unchanged.
- Warding Shift never offered with no adjacent ally; an ally on the NPC's own side counts as willing, a PC on its side needs `isWilling`.

## File Structure

- Create `scripts/siphon-mind.mjs`, `scripts/tissue-siphon.mjs`, `scripts/willing-card-abilities.mjs` (Vargouille's Kiss and Implant), and (Task 4, if its check passes) `scripts/warding-shift.mjs`.
- Modify `scripts/npc-grab-save.mjs` (imports, `ABILITIES`, the problems/matches/targets/describe dispatch lines), `scripts/npc-grab-save-apply.mjs` (the delegate lines), `data/npc-grab-save-abilities.json` (rows).
- Modify the audits' `LEFT_OUT` lists and regenerate fixtures; `docs/architecture.md` and the `GROUPS` list.
- Tests: `tests/siphon-mind.test.mjs`, `tests/tissue-siphon.test.mjs`, `tests/willing-card-abilities.test.mjs`, `tests/npc-grab-save-table.test.mjs`, the audit tests.

---

### Task 1: Siphon Mind

**Files:** Create `scripts/siphon-mind.mjs`; Modify `scripts/npc-grab-save.mjs`, `scripts/npc-grab-save-apply.mjs`, `data/npc-grab-save-abilities.json`; Test `tests/siphon-mind.test.mjs`, `tests/npc-grab-save-table.test.mjs`.

**Interfaces:**
- Produces: `SIPHON_MIND_ABILITY = "siphonMind"`; `siphonMindProblems(entry)`, `siphonMindMatches(item, entry)`, `siphonMindTargets({ combatant, entry, pool, deps })`, `describeSiphonMindOffer(entry, targetName)`, `applySiphonMind(ctx, deps)` with the same shapes as `bore-into-brain.mjs` (`boreProblems`, `boreMatches`, `boreTargets`, `describeBoreOffer`, `applyBoreIntoBrain`).

- [ ] **Step 1: Capability check (read-only).** Open the `deps.rollSave` provider the executor is wired with (grep `rollSave:` in `scripts/`): confirm whether it can roll a Will save with the ability's traits (`mental`, `occult`, options `damaging-effect`, `inflicts:stupefied`). If it is Fortitude-fixed, add an optional second argument `{ save = "fortitude", traits = [], rollOptions = [] }` in that leaf (default unchanged, every existing caller untouched); record the finding in the PR body.
- [ ] **Step 2: Write the failing tests** with an unlinked synthetic target (live shapes above): legal targets are one of the user's opponents that is adjacent and (Grabbed by the user, or a helpless condition via `isHelplessTarget`, or `isWilling`); a stranger is not. Outcomes: critical success no damage and a 24-hour immunity record; success 3d6 mental; failure 6d6 and stupefied +1; critical failure 12d6 and +2; the stupefied value stops at 4 and never decreases; a target killed gets the GM note; a target inside its immunity window is not offered; a changed text hash disables the entry; the entry validator rejects an unknown field.
- [ ] **Step 3: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/siphon-mind.test.mjs` Expected: FAIL (module missing).
- [ ] **Step 4: Implement** the module and its row (`key: "grab-save|siphon-mind-<hash6>"`, `ability: "siphonMind"`, `save: "will"`, `dc: 30`, `damage` by degree 3d6 / 6d6 / 12d6 mental, `stupefied: { failure: 1, criticalFailure: 2, max: 4 }`, `immunitySeconds: 86400`, `variant: { cost: 2 }`, `limitations`, `reviewer`, `fixture`), the dispatch lines in `npc-grab-save.mjs` and the delegate in `npc-grab-save-apply.mjs`. The `will` save needs the validator to accept it for this ability only (the module's own `siphonMindProblems` run before the Fortitude-only generic check, as Bore does).
- [ ] **Step 5: Run to verify pass** (same command plus `tests/npc-grab-save-table.test.mjs tests/npc-grab-save-apply.test.mjs tests/npc-grab-save-offer.test.mjs tests/bore-into-brain.test.mjs`). Expected: PASS.
- [ ] **Step 6: Commit** `git add scripts/siphon-mind.mjs scripts/npc-grab-save.mjs scripts/npc-grab-save-apply.mjs data/npc-grab-save-abilities.json tests/siphon-mind.test.mjs tests/npc-grab-save-table.test.mjs` then `git commit -m "feat(#3377): Siphon Mind as a grab-save row that accepts a willing target"`.

### Task 2: Tissue Siphon

**Files:** Create `scripts/tissue-siphon.mjs`; Modify the same three grab-save files; Test `tests/tissue-siphon.test.mjs`.

**Interfaces:**
- Produces: `TISSUE_SIPHON_ABILITY = "tissueSiphon"` and the same five exports as Task 1 (`tissueSiphon*`).

- [ ] **Step 1: Capability decision (made here, recorded in the PR).** The module has no "apply persistent damage now, off the creature's turn end" helper (`persistent-damage-taken.mjs` only measures what a persistent application dealt; `recoverFromPersistent` is the flat check). So the row ships with Drained 1 on a failed Fortitude DC 26 save and a GM note on the card ("it also takes its persistent bleed damage now: apply it by hand"), and a File request goes to the reporter after merge (below).
- [ ] **Step 2: Write the failing tests:** legal targets are within reach (`pf2eDistanceFeet`) and Unconscious, willing (`isWilling`), or `hasPersistentDamage(actor, "bleed")`; others not; critical success and success: nothing; failure and critical failure: Drained 1 (value raised by 1 from the current value, never lowered) plus the GM note; a changed hash disables the row.
- [ ] **Step 3: Run to verify failure**, **Step 4: Implement** the module and the row (`save: "fortitude"`, `dc: 26`, `onFail: { conditionSlug: "drained", start: 1, killAt: 4 }` as the generic family already validates; `variant: { cost: 1 }`), **Step 5: Run to verify pass** (the Task 1 command with `tests/tissue-siphon.test.mjs`). Expected: PASS.
- [ ] **Step 6: Commit** `git commit -m "feat(#3377): Tissue Siphon as a grab-save row (Drained 1; the bleed is a GM note)"` after `git add` of the files above.

### Task 3: Vargouille's Kiss and Implant

**Files:** Create `scripts/willing-card-abilities.mjs`; Modify the three grab-save files; Test `tests/willing-card-abilities.test.mjs`.

**Interfaces:**
- Produces: `CARD_ABILITY = "willingCard"` with entries distinguished by `entry.cardKind` (`"vargouilleKiss"` | `"implant"`), the five-function set as in Task 1.

- [ ] **Step 1: Write the failing tests:** Vargouille's Kiss: a legal target is an adjacent humanoid (trait read from the actor) that is Paralyzed, Unconscious or `isWilling`; a conscious unflagged humanoid and a non-humanoid are not; the save is Fortitude DC 18; a failed save posts a GM card naming the five stages, the 2-hour steps and the sunlight / 3rd-rank light halt, with no timer set and no condition applied (the afflictions table is rounds-based); success does nothing. Implant: legal target adjacent and Unconscious, Paralyzed or willing; no save; one GM card "eggs implanted; the GM rules the gestation". Hash drift disables each.
- [ ] **Step 2: Run to verify failure**, **Step 3: Implement** (the validator for `cardKind`, optional `save`/`dc` absent for Implant, `variant.cost` 3 and 2), **Step 4: Run to verify pass** with the Task 1 command plus `tests/willing-card-abilities.test.mjs`.
- [ ] **Step 5: Commit** `git commit -m "feat(#3377): Vargouille's Kiss and Implant rows that accept a willing target"`.

### Task 4: Warding Shift (capability-gated)

**Files:** Create `scripts/warding-shift.mjs` (only on the passing branch); Modify the grab-save files; Test `tests/warding-shift.test.mjs`.

- [ ] **Step 1: Capability check (read-only probe test, committed as a test).** Write `tests/warding-shift.test.mjs` first with a case that moves ONE ally 5 feet with `planStraightLine` plus the module's token move (`area-move.mjs:241`, `resolveForcedMoveHazards` at 472) using a stub context for a single member, and that the vacated square can then be entered by the ordinary Step. If the probe passes, continue below. If it cannot be expressed without new movement code (the helpers are written for an aura's affected set), stop Task 4: the ability ships as a legal-target check plus a GM card ("moves the willing ally 5 feet and Steps into its space: resolve by hand") through `willing-card-abilities.mjs`'s `cardKind` mechanism, and a File request for "single-creature forced move" goes to the reporter.
- [ ] **Step 2 (passing branch): tests then implement.** Offered when an adjacent ally exists that is on the NPC's side (counts as willing) or a PC on its side with `isWilling`; the direction is the 5-foot square directly away from the nearest opponent (`directionAway`, area-move.mjs:285), skipped when blocked or hazardous (`resolveForcedMoveHazards`); afterwards the user may Step into the vacated space (the ordinary Step candidate). Row: `ability: "wardingShift"`, `variant.cost: 1`, two texts (Knight, Field-Maralictor) with two hashes. Run the Task 1 command plus `tests/warding-shift.test.mjs` and `tests/area-move*.test.mjs`.
- [ ] **Step 3: Commit** `git commit -m "feat(#3377): Warding Shift moves a willing ally 5 feet"` (or "... as a legal-target card" on the split branch).

### Task 5: Audits, docs, whole-scripts guards

**Files:** the three audits' `LEFT_OUT` lists (`tools/audit-transformations.mjs`, `tools/audit-prose-abilities.mjs` and the ally-buff audit's source), `tests/fixtures/npc-transformation-audit.json`, `tests/fixtures/npc-ally-buff-audit.json`, `tests/fixtures/npc-prose-audit.json`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

- [ ] **Step 1:** remove the five names from each `LEFT_OUT` list that carries them (grep `Siphon Mind\|Tissue Siphon\|Vargouille's Kiss\|Implant\|Warding Shift` under `tools/`, `tests/` and `scripts/`; Warding Shift stays listed on the split branch with the new reason) and regenerate each fixture with its own tool (`PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/<audit>.mjs`), reading the diff: only these five rows change. `tests/willing-drain-readers.test.mjs` line 8 comment is updated (the five now exist).
- [ ] **Step 2:** `update-architecture-docs`: paragraph(s) for the new modules (each imports `npc-prose-table.mjs`, `willing-signal.mjs`, `npc-helpless-target.mjs`, and what Task 1 to 4 used; never `dungeon-combat.mjs`) and the `GROUPS` entries; do not edit the Mermaid block.
- [ ] **Step 3: Run** the targeted tests of Tasks 1 to 4, `tests/npc-ally-buff-coverage.test.mjs tests/npc-prose-coverage.test.mjs tests/audit-prose-long-tail.test.mjs tests/willing-drain-readers.test.mjs`, every test that `readFileSync`s `dungeon-combat.mjs`, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`) through the shared lock. Expected: PASS.
- [ ] **Step 4: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`).** A scratch Ilakni-like caster and a PC flagged willing: Siphon Mind is offered, the Will save and damage land by degree; one flagged-willing PC is offered Tissue Siphon and gets Drained 1; report each card.
- [ ] **Step 5: Commit** the audit, fixture and doc files: `git commit -m "docs(#3377): audits and architecture notes for the five willing-creature abilities"`.

## Gate

- Targeted tests, the `dungeon-combat.mjs` source-pin tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: new modules documented in the same PR.
- Follow-up File requests, sent to the reporter by the dispatcher once the code merges: (1) "apply a creature's persistent damage now, outside its turn end" (Tissue Siphon's bleed); (2) "hours-scale disease with a stage track" (Vargouille's Kiss); (3) "single-creature forced move" only if Task 4 took the split branch.

## Self-review

- Spec coverage: Siphon Mind (Task 1), Tissue Siphon with the confirmed-missing capability split out (Task 2), Vargouille's Kiss and Implant (Task 3), Warding Shift with the capability gate (Task 4), audits (Task 5), tests listed in the spec per task.
- Not decided by evidence and therefore gated: whether `deps.rollSave` already takes a Will save (Task 1 Step 1), and whether one-creature forced movement is expressible with `area-move.mjs` (Task 4 Step 1). Each gate has both branches written.
- Types: the five-function module shape, `SIPHON_MIND_ABILITY`, `TISSUE_SIPHON_ABILITY`, `CARD_ABILITY` and `cardKind` are each defined once.
