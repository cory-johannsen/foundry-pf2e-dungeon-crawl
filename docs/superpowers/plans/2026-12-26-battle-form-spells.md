# Battle-Form Spells Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 19 reviewed battle-form spells are offered to the AI through a self-cast route (hash-pinned rows, the form chosen as the effect), 8 are recorded never offered with reasons, with an offer policy for actors that have no ready spells.

**Architecture:** A reviewed table `data/battle-form-spells.json` (one row per group A spell, `descriptionHash`-pinned: effect UUIDs, cast cost, rank, duration, each effect's `Note` text) and a new leaf `scripts/battle-form-spells.mjs` (table load/validate, candidate builder, offer policy). The self-cast route extends the buff-spell path: `castBuffSpellAndApply` (`dungeon-combat.mjs:11480`, frozen #2388; called at ~16652) targets allies, so the leaf takes a `core` object of injected functions and `dungeon-combat.mjs` gets only a one-line dispatch (the `OSTENTATIOUS_RELOAD_CORE` pattern). #3316's helpers (`inBattleForm`, `hugeFootprintFits`, `formForbids` in `scripts/battle-form.mjs`) are reused for the guard and no-stacking.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, JSON data, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-battle-form-spells-design.md` (Refs #3958, #3316, #170).

**Depends on:** #3316's `scripts/battle-form.mjs` (plan PR #3956, code unmerged). The ticket also carries `blocked` until that code merges.

## Global Constraints

- **Pack truth (8.7.2):** 27 spells say "battle form" (the request's "about 50" was loose). Where a spell lists several effects (Dinosaur Form 6, Demon Form 5, Devil Form 4) the choice of form is the choice of effect, not a ChoiceSet. The implementer re-reads each effect's rule elements from the pack and computes every `descriptionHash` (14 hex) with a throwaway script, never typed.
- **Completeness rule:** a spell is offered only when the system's own rules carry every benefit in its text.
- **Group A, offered (19; effect rules a closed set: `BattleForm`, `ChoiceSet`, `DamageDice`, `FlatModifier`, `Resistance`, `AdjustStrike`, `AdjustModifier`, `Strike`, `Note`):** Pest Form (1), Devouring Dark Form (1), Animal Form (2), Insect Form (3), Ooze Form (3), Aerial Form (4), Dinosaur Form (4), Elephant Form (4), Fey Form (4), Aberrant Form (5), Elemental Form (5), Plant Form (5), Daemon Form (6), Demon Form (6), Sacred Form (6), Angel Form (7), Cosmic Form (7), Primal Herd (10), Devil Form (6; one `RollOption` to review).
- **Group B, never offered (8), recorded with the reason (the effect does not carry the text, or there is nothing to apply):** Dragon Form (`GrantItem` breath weapon plus `ItemAlteration` and `DamageAlteration`), Element Embodied (`Aura`), Monstrosity Form (`Aura`, `GrantItem`), Nature Incarnate (`Aura`), Apex Companion (no `BattleForm`: a size and temporary-HP spell), Avatar, Familiar Form, The Everfull Moon (no effect item at all). These join the existing never-offered record (`scripts/spell-never-offered.mjs`, `data/spell-never-offered.json`, #3924; `isNeverOffered` is read at `combat-primitives.mjs:704`) so the generic spell offer also refuses them.
- **Candidates:** one entry per effect for multi-effect spells (capped at 8, `CHOICE_ENTRIES_PER_FEAT_CAP`); for a ChoiceSet spell the existing choice machinery narrows the legal picks. Self target for these rows, then the chosen effect applied with the pick baked in (`applyChoice`).
- **Offer policy (the specifier's call, flagged for the owner; a named reading, not a rule from the text):** a battle form removes spellcasting (except where the effect says `canCast`), so a form is offered only when the actor has no ready attack, debuff or heal spell candidate this turn and its own best Strike is weaker than the form's (for a non-caster: the form's Strike beats its own). Which form: the best expected Strike damage (from the effect's strikes and attack modifier), ties by table order.
- **Guards from #3316:** a Huge form offered only when `hugeFootprintFits`; nothing offered while any battle form is active (`inBattleForm`); `formForbids` gates the form's forbidden actions.
- **Ratchet:** `tests/fixtures/battle-form-spells-review.json` lists all 27 as `row` or `never offered + reason`; fails on a new pack spell or a changed hash (reads `~/pf2e-data` tag `pf2e-8.7.2`).
- **Left out:** group B; any form granting a Speed type the AI's movement cannot use (Task 1 lists them). `dungeon-combat.mjs`: the one-line dispatch only, then the source-pin tests. New `module.mjs` lines (the table loader, as `loadSpellNeverOffered` at :1) obey the module-load test. Agents never bump `module.json`.
- Architecture impact: new leaf and table; refresh `docs/architecture.md` (`update-architecture-docs`). Deployment impact: world reload (code and `data/`).

## Live data shape

| Field | Live shape | How checked |
|---|---|---|
| spell | a spell item with `system.description.value` (hashed), rank, cost, slot use | Task 1 |
| form effect | a spell-effect item (UUID in the row) with `BattleForm` rules; ChoiceSet flags | Task 1 live read |
| battle-form state | #3316's `inBattleForm(actor)` (roll option `battle-form` or effect) | #3316 plan |
| caster readiness | the actor's ready attack/debuff/heal spell candidates this turn | Task 1 |

## Review Focus

- A form is offered to the actor with no ready spells and refused to one that has them; a fighter is offered it only when the form's Strike beats its own.
- Only the best-damage form is chosen and the effect is created on the caster with the pick baked in; the spell slot is spent once.
- A Huge form is refused when the footprint is blocked; a second form is refused while one is active.
- A changed description drops only its own row; the ratchet fails on an unlisted spell; the eight never-offered spells are refused by the generic spell offer too.

## File Structure

- Create `scripts/battle-form-spells.mjs`, `data/battle-form-spells.json`, `tests/battle-form-spells.test.mjs`, `tests/battle-form-spells-review.test.mjs`, `tests/fixtures/battle-form-spells-review.json`.
- Modify `scripts/spell-never-offered.mjs`/`data/spell-never-offered.json` (group B), the candidate vocabulary (Task 1 names the file), `scripts/dungeon-combat.mjs` (one-line dispatch), `scripts/module.mjs` (loader line), `docs/architecture.md`.

---

### Task 1: Reads

**Files:** none (read-only; findings go in the PR body).

- [ ] **Step 1:** Read each group A effect live (the ChoiceSet flags, whether the form's `Note` rules matter in play) and the live shape of the spell's cast cost and slot use for a self cast; read `castBuffSpellAndApply` end to end; find where the actor's ready spell candidates are known at offer time; list forms granting Speed types the AI cannot use; confirm #3316's code has merged.

### Task 2: The table and the ratchet

**Files:** create the table, fixture and tests; modify the never-offered record.

- [ ] **Step 1: Write the failing tests:** the table validator (unknown field, bad hash); `battle-form-spells-review.test.mjs` (all 27 listed; fails on an unlisted spell and a changed hash); the eight group B spells refused by `isNeverOffered`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/battle-form-spells-review.test.mjs tests/spell-never-offered.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the loader/validator, the 19 rows (commits in groups by spell rank) and the group B records.
- [ ] **Step 4: Run to verify pass** (same files). Expected: PASS.

### Task 3: The self-cast route and offer policy

**Files:** modify the leaf and wiring.

**Interfaces:**
- Produces: `battleFormCandidates(actor, ctx): Candidate[]`; `executeBattleFormSpell(combat, combatant, candidate, core): Promise<Result>`; `shouldOfferForm(actor, ctx): boolean` (the offer policy).

- [ ] **Step 1: Write the failing tests** (a live caster and a live fighter with real spell items, spell effects and slots): the Review Focus lines.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/battle-form-spells.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the candidates, the policy, the executor (self target, pick baked in, slot spend) and the one-line dispatch plus loader line.
- [ ] **Step 4: Run to verify pass:** the same files, the source-pin tests that read `dungeon-combat.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs` (new leaf, table, `GROUPS`); no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch fighter with Animal Form takes the best form and its strikes replace its own; a scratch wizard with ready spells is not offered it.
- [ ] **Step 7: Commit** per task: `git commit -m "feat(#3958): <part>"`.

## Gate

- Targeted tests, the source-pin, module-load and cycle tests and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload (code and `data/`). Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`. A worker starts only after #3316's code merges.

## Self-review

- Spec coverage: table, rows and ratchet (Task 2); group B record (Task 2); self-cast route (Task 3); #3316 reuse and guards (Task 3); offer policy and best form (Task 3); the six spec tests (Tasks 2-3); Task 1's reads.
- Found beyond the spec: `castBuffSpellAndApply` is in the frozen `dungeon-combat.mjs`, so the self target is a leaf with injected `core` and a one-line dispatch; group B must also enter the generic never-offered record or the ordinary spell offer could still cast them; #3316's code is unmerged so the ticket is `blocked`.
- Left to code reads at implementation: Task 1's effect reads, slot-use shape and readiness source.
- Types: `battleFormCandidates`, `executeBattleFormSpell`, `shouldOfferForm` named the same in every task.
