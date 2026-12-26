# Cloak of High Tide Aura Heal, Once Per Round Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Tide Giant's active Cloak of High Tide heals any creature other than a tide giant 5 HP (healing, vitality) when it enters the 10-ft aura or starts its turn in it, once per round per creature.

**Architecture:** A reviewed table `data/npc-aura-heals.json` (name + `descriptionHash`, whole-or-nothing) and a new leaf `scripts/aura-heal.mjs` that imports no combat core (#2388). It reuses `auraOn`, `creatureAllowed`, `inAura` (`npc-aura-save.mjs`) and `auraCenterOf`, runs from one-line call-throughs in the existing aura-entry path (`npc-aura-enter-hooks.mjs`, `runAuraEntry`) and turn-start path (`runAuraTurnStart`), heals through `applyHealing` (`npc-regeneration.mjs:109`) and gates with a combat flag `auraHealStamps`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-aura-heal-once-per-round-design.md` (Refs #3815, #3729).

**Depends on:** #3729 (`cloak-of-high-tide.mjs`: `cloakActive`, `CLOAK_OPTION`), merged (the file is on `main`).

## Global Constraints

- **Rules text (pack, tide-giant, aura, primal, water, 10 ft):** "Any creature other than a tide giant that enters or starts its turn in the aura while it's active regains 5 HP (healing, vitality); this is a healing vitality effect, and a creature can benefit from it only once per round."
- **Row** (`data/npc-aura-heals.json`, with a schema and validator in the style of `npc-aura-enter.mjs` `validateAuraEnterTable`): matched by name and `descriptionHash` (computed by a throwaway script from the real item, never typed), `radiusFeet 10`, `toggle "cloak-of-high-tide"` (`auraOn`), `heal 5`, `damageType "vitality"`, and the tide-giant exclusion. Changed pack text keeps the row off. The pack traits of the Tide Giant are `amphibious, giant, humanoid, water`: there is no tide-giant trait and `giant` is too wide, so Task 1 reads what identifies a tide giant (the actor's `slug`, `system.details` or compendium source) and the exclusion is built on that.
- **The gate:** combat flag `auraHealStamps`, a map `"<bearerId>:<creatureId>"` to a round number (`insideKey` of `npc-aura-enter.mjs`); heal only when the stored round is below `combat.round`; the stamp is written BEFORE the heal; cleared on `deleteCombat`. Per cloak: two tide giants' cloaks each heal the same creature once per round; leaving and re-entering in the same round heals nothing more (the specifier's calls, flagged for the owner in the PR body).
- **The heal:** through `applyHealing`, capped at max HP, one chat line ("Tide Giant's Cloak of High Tide heals Goblin 5 HP"); a creature at full HP is a no-op (and is not stamped); player characters are healed the same way by the active GM client. The HP write, if `applyHealing` is not the only writer, is classified `heal` in `tests/damage-taken-direct-writes.test.mjs` (the guard counts `"system.attributes.hp.value":` strings per file).
- **Void healing:** Task 1 reads how `applyHealing` treats vitality healing for an undead/void-healing creature (vitality harms it); if unhandled, the row ships with a GM whisper for that creature instead of a heal.
- **Left out:** other healing auras (a second adds a row). `dungeon-combat.mjs` is not edited (the call-throughs sit in `npc-aura-enter-hooks.mjs`). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| cloak state | `actor.rollOptions.all["cloak-of-high-tide"]` boolean | item rule `RollOption` | cloak-of-high-tide.mjs:21 |
| aura item | the bearer's item named "Cloak of High Tide", `system.description.value` | same | Task 1 |
| inside record | combat flag `auraEnterInside`, keys `bearerId:creatureId` | n/a | npc-aura-enter.mjs:157-169 |
| tide giant | no trait; identify by actor `slug`/source (Task 1) | traits amphibious, giant, humanoid, water | pack read |
| HP | `actor.system.attributes.hp.{value,max}` | same | npc-regeneration.mjs |

## Review Focus

- An active cloak heals an entering creature 5 and a turn-start creature 5; a second event the same round heals nothing; a new round heals again.
- A tide giant is skipped (and a different giant is not); an inactive cloak heals nothing; a creature at full HP is a no-op.
- The stamp is written before the heal (a failing heal never heals twice); `deleteCombat` clears it.
- Changed text keeps the row off; a void-healing creature follows Task 1's answer.

## File Structure

- Create `data/npc-aura-heals.json`, its schema, `scripts/aura-heal.mjs`, `tests/aura-heal.test.mjs`.
- Modify `scripts/npc-aura-enter-hooks.mjs` (two call-throughs), `scripts/module.mjs` only if the table needs a loader line (`safeRegister`, no `game` read at load), `tests/damage-taken-direct-writes.test.mjs` if needed, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Two reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1: Tide giant identity:** on a live unlinked Tide Giant (ops-verifier, read-only) read what distinguishes it from other giants (`actor.slug`, `_stats.compendiumSource`, `system.details.ancestry`/`blurb`); choose the field and state it (a slug match such as `tide-giant` is preferred).
- [ ] **Step 2: Vitality and void healing:** read `applyHealing` and the pf2e healing path for an undead (void healing) target; state whether vitality healing damages it or is ignored, and whether `applyHealing` handles it. If not, the row's GM-whisper fallback applies.

### Task 2: The leaf, the table and the call-throughs

**Files:** Create `data/npc-aura-heals.json`, schema, `scripts/aura-heal.mjs`; Modify `scripts/npc-aura-enter-hooks.mjs`; Test `tests/aura-heal.test.mjs`.

**Interfaces:**
- Consumes: `auraOn`, `creatureAllowed`, `inAura`, `insideKey`, `applyHealing`.
- Produces: `runAuraHealEnter(combat, movedToken, deps)`, `runAuraHealTurnStart(combat, combatant, deps)`, `validateAuraHealTable(raw)`, `matchAuraHealEntry(entries, item)`, `clearAuraHealStamps(combat)`.

- [ ] **Step 1: Write the failing tests** (an unlinked tide giant with its real item, live-shaped): active aura heals an entering creature 5; a turn start heals 5; a second event in the same round heals nothing; a new round heals again; a tide giant is skipped; an inactive cloak heals nothing; full HP is a no-op and unstamped; the stamp precedes the heal (a throwing heal does not heal twice); `deleteCombat` clears the stamps; changed text keeps the row off; the validator rejects a bad row; a creature leaving and re-entering the same round gets nothing more.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/aura-heal.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the table, validator, leaf and the two one-line call-throughs (`updateToken` entry path and turn-start path in `npc-aura-enter-hooks.mjs`), the `deleteCombat` clear, and the Task 1 exclusion and void-healing handling.
- [ ] **Step 4: Run to verify pass:** the same file, `tests/npc-aura-enter*.test.mjs`, `tests/damage-taken-direct-writes.test.mjs`, `tests/combat-module-cycles.test.mjs`, the module-load test, and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `aura-heal.mjs` leaf imported by `npc-aura-enter-hooks.mjs`, the aura paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Tide Giant with the cloak on: a scratch creature at partial HP enters the aura (+5, one line), starts its turn the same round (no second heal), heals again next round; a second Tide Giant is not healed; the cloak off heals nothing.
- [ ] **Step 7: Commit** `git commit -m "feat(#3815): the Cloak of High Tide heals once per round"`.

## Gate

- Targeted tests, the direct-writes guard, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the reviewed row (Task 2); the leaf and call-throughs (Task 2); the per-round gate and `deleteCombat` clear (Task 2); the `applyHealing` heal and its guard row (Task 2); player characters (Task 2); Task 1's two reads; the eight spec tests (Task 2).
- Found beyond the spec: the Tide Giant's pack traits carry no tide-giant tag, so the exclusion cannot be a plain `excludeTrait` as `creatureAllowed` takes; Task 1 picks the field and the leaf adds the check.
- Left to code reads at implementation: Task 1's two answers and the exact call-through lines.
- Types: `runAuraHealEnter`, `runAuraHealTurnStart`, `auraHealStamps` are named the same in every task.
