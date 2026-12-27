# Cast-Spell Derived Choices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The #3146 cast stamp gains `rank` and `cantrip`; a derived rank source and an "instead" mode serve the sorcerer Energy Ward, Bespell Strikes and (as a spellshape) Energy Ablation.

**Architecture:** `stampSpellCast` (`scripts/arcane-cascade-type.mjs`, flag `lastSpellCast { round, turn, type, types }`) is extended with `rank` and `cantrip`. `choicesFrom: "lastSpellCast"` (read at `combat-leaves-2.mjs:968` and :2930 via `freshSpellTypes`) gains `derive: { rank: true }`; a new mode `choicesFrom: "lastSpellCastInstead"` serves Bespell Strikes; `restrictChoices` (`feat-effect-choices.mjs:261`) handles both. Gates use #3335's `requiresLastActionCast` (`nonCantrip`, `dealtEnergy`). Energy Ablation follows `scripts/spellshape-state.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-cast-spell-derived-choices-design.md` (Refs #3337, #3214, #3146, #2225, #3335).

**Depends on:** #3335 (the `requiresLastActionCast` gate with `nonCantrip`; plan PR #3970, code unmerged). The ticket also carries `blocked` until #3335's code merges. Distinct from #3336 (the monster Energy Ward).

## Global Constraints

- **Energy Ward (sorcerer 6, free, once per turn):** "Requirements: Your most recent action was to cast a non-cantrip spell that dealt energy damage. Until the start of your next turn, you gain resistance to one type of energy (acid, cold, electricity, fire, force, sonic, vitality, void) equal to 4 + the rank of the spell." ChoiceSets: the type (eight energy types) and the rank (1 to 10). Rank derived from the stamp; type a free pick among all eight (the specifier's call, flagged for the owner: not tied to the spell's type); offers 8 entries with the rank fixed.
- **Energy Ablation (wizard 2, spellshape, 1 action):** "If your next action is to Cast a Spell that deals at least one type of energy damage, you gain resistance to an energy damage type of your choice equal to the spell's rank, until the end of your next turn. You get the resistance regardless of whether or not your spell dealt damage." Using the feat records a pending modification (`spellshape-state.mjs`); the effect is created when the next spell is cast, with the stamp's rank and a free type pick (all eight), only if that spell deals energy damage; it lapses if the next action is not a spell cast. Task 1 confirms a cast-time hook exists.
- **Bespell Strikes (oracle, sorcerer, wizard, free, once per turn):** "Requirements: Your most recent action was to cast a non-cantrip spell. One weapon or unarmed attack deals an extra 1d6 force damage until the end of your turn and gains your tradition's trait. If the spell dealt a different type of damage, the Strike deals this type of damage instead (or one type of your choice if the spell could deal multiple types)." Options: the spell's own damage types excluding force when any other exists, else force ("instead", unlike Arcane Cascade which keeps force); the Strike set uses `weaponPick: "primary"`.
- **Stamp:** `rank` (the rank cast at, heightened included) and `cantrip` (the spell has the cantrip trait), written by the same hook; an older stamp without them reads as unknown and the feats are then not offered. Task 1 reads live where the card carries them (`message.item.rank`, the cantrip trait).
- **Ratchet:** three rows (Energy Ward, Energy Ablation, Bespell Strikes) in `tests/fixtures/stance-choice-review.json` with the test constants.
- `dungeon-combat.mjs` not edited. Agents never bump `module.json`. Architecture impact: none expected (extensions in existing modules). Deployment impact: world reload.

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| stamp | `flags.pf2e-dungeon-crawl.lastSpellCast = { round, turn, type, types, rank?, cantrip? }` | arcane-cascade-type.mjs:36 |
| cast card | ChatMessage with `flags.pf2e.origin.type "spell"`, `message.item` the spell (rank, traits Set) | Task 1 (UNVERIFIED LIVE per the file header) |
| spellshape state | `spellshape-state.mjs` pending modification record | Task 1 |

## Review Focus

- Energy Ward is refused after a cantrip, a non-energy spell, an old stamp or a stamp from another turn; offered after a rank 3 fireball with resistance 7 and eight type entries.
- Bespell Strikes offers only the spell's non-force types, force after a force-only spell, refuses a cantrip; Arcane Cascade (#2225) still keeps force alongside.
- Energy Ablation creates its effect only when the next cast deals energy damage, with that spell's rank.
- An old stamp without rank offers nothing; the existing `choicesFrom: "lastSpellCast"` users are unchanged.

## File Structure

- Modify `scripts/arcane-cascade-type.mjs`, `scripts/feat-effect-choices.mjs` (entries, `restrictChoices`), `scripts/combat-leaves-2.mjs` (stamp reads), the spellshape files (spellshape-extra-targets.mjs), the ratchet fixtures and constants.
- Create `tests/cast-spell-derived-choices.test.mjs`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read live where a cast card carries the heightened rank and the cantrip trait and confirm the spellshape machinery's cast-time hook; confirm #3335's `requiresLastActionCast` merged and how it reads the stamp; list every reader of `lastSpellCast` so the new fields change none.

### Task 2: Stamp, derived rank and "instead"

**Files:** modify the files above.

**Interfaces:**
- Produces: stamp fields `rank: number`, `cantrip: boolean`; `derive: { rank: true }` on `choicesFrom: "lastSpellCast"`; `choicesFrom: "lastSpellCastInstead"`; gate option `dealtEnergy`.

- [ ] **Step 1: Write the failing tests** (live casters with real spell items, cast cards and real stamps): the stamp records rank and cantrip; Energy Ward and Bespell Strikes Review Focus lines; an old stamp offers nothing; the Arcane Cascade behaviour unchanged.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/cast-spell-derived-choices.test.mjs tests/stance-choice-review.test.mjs` (plus `grep -ln "lastSpellCast\|freshSpellTypes" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the stamp fields, `derive`, the "instead" mode, the gate option, the two entries and the fixtures.
- [ ] **Step 4: Run to verify pass:** the same files, the module-load test and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.

### Task 3: Energy Ablation

- [ ] **Step 1: Write the failing test:** the spellshape records pending; the next cast of an energy-damage spell creates the effect with its rank and a type pick; a non-energy cast or a non-cast action creates nothing and lapses it.
- [ ] **Step 2: Run to verify failure** (the same file plus `grep -ln "spellshape-state" tests/*.test.mjs`). Expected: FAIL.
- [ ] **Step 3: Implement** the entry and the cast-time creation.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/combat-module-cycles.test.mjs` and the scan guards. Expected: PASS.
- [ ] **Step 5: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch sorcerer casts a rank 3 fireball and is offered Energy Ward at resistance 7; a scratch wizard uses Energy Ablation then casts a fire spell.
- [ ] **Step 6: Commit** `git commit -m "feat(#3337): derived rank and instead-type choices from the last cast"`.

## Gate

- Targeted tests, the module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: none expected (the worker confirms).
- Live check (Task 3 Step 5); the ticket goes to `verification`. A worker starts only after #3335's code merges.

## Self-review

- Spec coverage: stamp, derive and instead (Task 2); gates (Task 2); Energy Ablation spellshape (Task 3); the six spec tests (Tasks 2-3); Task 1's reads; named limits.
- Found beyond the spec: #3335's gate is unmerged, so this ticket is `blocked`; the cast card's rank/cantrip shape is UNVERIFIED LIVE (the existing file header says so); this is the sorcerer feat, not #3336's monster Energy Ward.
- Left to code reads at implementation: Task 1's card shape and spellshape hook.
- Types: `rank`, `cantrip`, `derive`, `lastSpellCastInstead`, `dealtEnergy` named the same in every task.

## Corrections found in Task 1 (worker, 2026-12-27; pf2e 8.7.2 pack text and system source)

- **The stamp.** #3335 merged a stable `lastAction.spellCast = {cantrip, rank}` (agent-feature-state.mjs `markLastActionSpellCast`). It is the carrier for "most recent action", rank and cantrip, not `stampSpellCast`'s `lastSpellCast` flag. That flag is rewritten only by a spell that has a damage type, so after a fire spell and then a utility spell it still names the fire spell: it cannot say "dealt energy damage". Its readers (Arcane Cascade #2225: `freshSpellTypes`, `recordStanceType`, combat-leaves-2 offer and execution) are untouched. The damage types are added to the stamp itself (`spellCast.types`, omitted when empty so every existing `{cantrip, rank}` pin holds).
- **`choicesFrom`.** An entry has one `choicesFrom`, so `derive: { rank: true }` on `"lastSpellCast"` is replaced by two new values, `"castRank"` (Energy Ward) and `"castInstead"` (Bespell Strikes); `"lastSpellCast"` is unchanged. The gate option `dealtEnergy` rides beside `requiresLastActionCast` + `nonCantrip`; execution re-checks the gate.
- **Bespell Strikes' second ChoiceSet is the string `choices: "damageTypes"`** (with `actorFlag`), which `isInterpretableChoiceSet` rejected, so the effect was dropped (audit: "needs module support"). The resolver table gains that string (`CONFIG.PF2E.damageTypes`, key = value, as pf2e reads it).
- **Frequencies.** Energy Ward and Bespell Strikes are `per: "turn"`, max 1 (pf2e refills at the turn start; no refill stamp). Energy Ablation has none.
- **Cast card.** `message.item.rank` is the cast (heightened) rank: pf2e's `ChatMessagePF2e#item` loads the variant with `origin.castRank`.
- **Energy Ablation (Task 3) does not fit an existing spellshape kind.** All six kinds modify the cast; Ablation grants the caster a resistance. `parseTargetedFeat` refuses a feat with a `selfEffect`. It needs a new kind, a text pin, a `FEAT_STATE_META` row, a `selfEffect` carve-out, eight per-type entries and a cast-time creation (a `createChatMessage` hook reading the pending record needs no `dungeon-combat.mjs` line). Not done in this pass: see the PR.
