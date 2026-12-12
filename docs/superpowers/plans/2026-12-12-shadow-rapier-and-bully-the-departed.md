# Shadow Rapier and Bully the Departed Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Soul Skelm / Transformed Bremix can use Bully the Departed (regeneration 15 and +1d8 spirit on Strikes until the end of its next turn) and an AI Cadaverous Rake can use Shadow Rapier (void damage and 30 ft reach until the end of its turn), each from a reviewed own-state table entry pinned by `descriptionHash`.

**Architecture:** Both abilities are a linked bestiary effect on the creature, so they are two entries in the own-state table (`data/npc-own-state-abilities.json`, #1686). The table needs three small extensions: an `always` requirement for an ability with nothing to check, an optional `extraRules` list merged into the created effect (Shadow Rapier's reach), and the turn-end `duration` override. Regeneration is already modelled natively (#1671: the effect's `FastHealing` rule is applied and deactivation tracked), so Bully adds no regeneration code.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-shadow-rapier-and-bully-the-departed-design.md`

## Global Constraints

- Entries are pinned by `name|descriptionHash`; a changed text is not offered. Hashes verified against the pf2e 8.7.2 packs: Shadow Rapier `1bf570d891c4ed` (Cadaverous Rake), Bully the Departed `021fa51e87d280` (Soul Skelm and Transformed Bremix (9-10); one text). Keys: `own-state|shadow-rapier`, `own-state|bully-the-departed`. Both are `cost: 1` in the packs (the spec says 3 actions; the pack's `actions.value` is 1).
- Linked effects: Shadow Rapier `Compendium.pf2e.bestiary-effects.Item.TSdrv1FmLHJnk9AD` (rules: `DamageDice` override damage type `void` on selector `damage`, plus a `Note`; duration 1 round, `turn-end`); Bully the Departed `Compendium.pf2e.bestiary-effects.Item.gHczZWA34WQx4px0` (rules: `FastHealing` regeneration 15 deactivated by `force` and `holy`, `DamageDice` 1d8 spirit on `strike-damage`; duration 1 round, `turn-end`).
- Bully's duration already matches "until the end of his next turn". Shadow Rapier's text is "until the end of the rake's turn", but its effect says 1 round `turn-end` (one turn too long when created on the rake's own turn), so it takes the turn-end override (`value: 0`).
- Foundry 14 only. Runtime change (`scripts/` and `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- All Are One is not modelled; its ticket is #2266. "Refs #1588, stays open"; no closing keyword even negated.

## Review Focus

- A changed text for either ability is not offered (Tasks 2 and 3).
- Neither ability is re-offered while its effect is live (the same turn, or for Bully the next turn) (Tasks 2 and 3).
- Bully: regeneration 15 is present, force or holy damage deactivates it, and the effect is gone after the end of the skelm's next turn, not this one (Task 2).
- Shadow Rapier is offered only if the Strike's reach really becomes 30 ft; if reach cannot be applied the entry is not shipped and the audit says why (Task 3, Step 1).
- Shadow Rapier ends at the end of the rake's current turn (Task 3).
- The new `always` requirement does not change any existing own-state entry (Task 1).
- A malformed `extraRules` (not a list, or a key outside the allowed set) is rejected by the validator and drops only that entry (Task 1).

## Planner findings

- **Bully is blocked only by the audit's classifier; nothing in the effect is unmodelled.** The audit row says "regeneration ... the closed grammar's effect vocabulary does not express", but #1671 already applies `FastHealing` rules for NPCs and tracks deactivation. A linked-effect own-state entry gives the effect to the creature, after which regeneration and the damage dice are the effect's own. Task 2 pins that with a test that reads the created effect's rules.
- **Reach is the real gap.** The effect has no reach rule; "30 feet" is text only. The module reads a Strike's reach from the melee item's `reach-N` trait (`strikeReachFeet`, `dungeon-combat.mjs:8627`; and the strike-candidate reach at `:2941`). Task 3 gates on how the AI computes reach and, if it reads the actor's prepared Strike traits, adds a PF2e `AdjustStrike` rule (`property: "weapon-traits"`, `mode: "add"`, `value: "reach-30"`) to the created effect via `extraRules`; if it reads only the item's own traits, the entry ships off (the spec's owner-review point: half the effect would make the AI pick targets by reach it does not have).
- **The table cannot express "no requirement".** `entryProblems` (`scripts/npc-own-state.mjs:136`) requires a non-empty predicate list (except a counter-gated heal). Task 1 adds a plain predicate `always` (validated like the other plain predicates, evaluated true in `npcSelfRequirementHolds`) rather than relaxing the rule.
- **Shared with #1586.** #1586's Task 3 adds the own-state `linkedEffect.duration: "untilEndOfTurn"` override (`dungeon-combat.mjs` `ownStateOffer` and `createEffect`). Whichever plan merges second reuses it: Task 1 Step 1 checks `origin/main` and only adds it if absent, with exactly #1586's shape. Serialize the two workers (both edit `npc-own-state.mjs`, `ownStateOffer` and the audit golden).
- **Audit annotations.** In `tests/fixtures/npc-self-ability-audit.json`'s `abilityTickets`, `All Are One` moves from 1672 to 2266. Shadow Rapier and Bully the Departed become offered rows (family `ownState`), so `MIN_OFFERED_COUNT` (`tests/npc-self-parse-coverage.test.mjs:48`) rises by the number of rows that moved (Bully x2: Soul Skelm and Transformed Bremix, Shadow Rapier x1: three, matching the spec).

---

### Task 1: Table extensions (`always`, `extraRules`, duration reuse)

**Files:**
- Modify: `scripts/npc-own-state.mjs` (`PLAIN_PREDICATES` ~35, `effectProblems` ~50), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` ~8291; `ownStateOffer`/`createEffect` ~25764-25790), `data/schema/npc-own-state-abilities.schema.json`
- Test: `tests/npc-own-state-table.test.mjs` (the existing validator test; `ls tests | grep own-state`), the own-state offer/execution test files

**Interfaces:**
- Produces: plain predicate `always` (no fields; `npcSelfRequirementHolds` returns true); optional `linkedEffect.extraRules`: a non-empty array of objects each with `key: "AdjustStrike"` (the only allowed key), merged into the created effect with the existing `mergeExtraRules` (`scripts/npc-spell-weapon-riders.mjs:57`) and counted by `isUnsafeSelfEffectForNpc` as `reviewed: true` rules; `linkedEffect.duration: "untilEndOfTurn"` exactly as in #1586's plan, if not already on `origin/main`.

- [ ] **Step 1: Check `origin/main`.** `git fetch`; `grep -n "untilEndOfTurn" scripts/npc-own-state.mjs scripts/dungeon-combat.mjs`. If present, reuse it; if absent, add it with #1586's shape (validator accepts only the literal `"untilEndOfTurn"` on a `linkedEffect`; `ownStateOffer` runs `isUnsafeSelfEffectForNpc` on `{ value: 0, unit: "rounds", expiry: "turn-end", sustained: false }`; `createEffect` merges that duration into the created source).
- [ ] **Step 2: Write the failing tests.** Validator: an entry with `requirements: [{ type: "always" }]` validates; `always` with an extra field is rejected; `extraRules: [{ key: "AdjustStrike", ... }]` validates; `extraRules` that is not an array, empty, or holds another key is rejected and drops only that entry. Evaluator: `always` is true and the existing predicates are unchanged. Execution: the created effect source contains the extra rule after the effect's own rules, and an entry without `extraRules` creates the effect byte-for-byte as before (Dueling Dance, Chug).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the own-state validator and execution test files FAIL.
- [ ] **Step 4: Implement** the predicate, the evaluator case, the `extraRules` validation, its merge in `createEffect` and the schema additions.
- [ ] **Step 5: Run to verify they pass, then the neighbours.** The same files plus the existing own-state offer tests PASS.
- [ ] **Step 6: Commit** `feat(#1588): own-state always predicate and extraRules`.

---

### Task 2: Bully the Departed

**Files:**
- Modify: `data/npc-own-state-abilities.json`, `tests/fixtures/npc-self-ability-slice.json` only if the slice lacks the Transformed Bremix row (the slice already carries Soul Skelm at line 341; check Bremix)
- Test: the own-state offer and execution test files, `tests/npc-self-parse-coverage.test.mjs`

**Interfaces:**
- Consumes: Task 1's `always`.
- Produces: the entry `own-state|bully-the-departed`: `name: "Bully the Departed"`, `descriptionHash: "021fa51e87d280"`, `cost: 1`, `requirements: [{ type: "always" }]`, `effect: { kind: "linkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.gHczZWA34WQx4px0" }`, `parryTracked: false`, a `reviewer` note recording the text, that regeneration is the effect's `FastHealing` rule handled by #1671, and that the duration is the effect's own 1 round `turn-end`; `fixture: { name, cost: 1, descriptionHash }`.

- [ ] **Step 1 (gate): confirm the created effect lasts through the next turn.** In the own-state execution test harness, create the effect from the real `effect-bully-the-departed.json` with `agentSelfEffectSource` as the skelm's own turn and read when the module's expiry sweep removes it (#1762 turn-end counting from the origin's initiative): it must outlive the rest of this turn and end at the end of the skelm's next turn. If it ends a turn early or late, record that in the test and apply `duration` accordingly, never silently.
- [ ] **Step 2: Write the failing tests.** Offered to the Soul Skelm and to the Transformed Bremix (9-10) (same hash) when the effect is not live; not offered while live; not offered when the description hash differs. Execution: the effect appears on the skelm with the `FastHealing` regeneration 15 (deactivated by force and holy) and the 1d8 spirit `DamageDice`; `regenerationRule(actor)` finds the rule; a force or holy damage event deactivates regeneration through the existing #1671 handler (reuse its test fixture); the effect is gone after the end of the skelm's next turn. Audit: both rows are offered (family `ownState`).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the own-state test files and `tests/npc-self-parse-coverage.test.mjs` FAIL.
- [ ] **Step 4: Implement** the entry.
- [ ] **Step 5: Run to verify they pass** (the audit golden is regenerated in Task 3).
- [ ] **Step 6: Commit** `feat(#1588): Bully the Departed in the own-state table`.

---

### Task 3: Shadow Rapier, the audit golden and the version bump

**Files:**
- Modify: `data/npc-own-state-abilities.json`, `tests/fixtures/npc-self-ability-audit.json` (regenerated; re-point `abilityTickets["All Are One"]` from 1672 to 2266), `tests/npc-self-parse-coverage.test.mjs` (`MIN_OFFERED_COUNT`), `module.json` (`version`, `download`)
- Test: the own-state offer and execution test files, `tests/npc-self-parse-coverage.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1's `extraRules` and `duration`.
- Produces: the entry `own-state|shadow-rapier`: `name: "Shadow Rapier"`, `descriptionHash: "1bf570d891c4ed"`, `cost: 1`, `requirements: [{ type: "always" }]`, `effect: { kind: "linkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.TSdrv1FmLHJnk9AD", duration: "untilEndOfTurn", extraRules: [{ key: "AdjustStrike", mode: "add", property: "weapon-traits", value: "reach-30", definition: <the predicate the system requires to select the rake's rapier, from the gate> }] }`.

- [ ] **Step 1 (gate): can the reach be applied?** Read how the AI computes a Strike's reach: `dungeon-combat.mjs:2941` (its comment says a PF2e strike's `.traits` was confirmed live) and `strikeReachFeet` (`:8627`, which reads the melee item's `system.traits.value`). Confirm (a) the pf2e 8.7.2 `AdjustStrike` rule element supports `property: "weapon-traits"`, `mode: "add"` with a `reach-N` trait and what `definition` it needs (read it with `gh api repos/foundryvtt/pf2e/contents/src/module/rules/rule-element/adjust-strike.ts`, read-only), (b) the prepared Strike's traits and reach then include `reach-30`, and (c) every place the AI decides whether a target is in melee reach reads that value. If any of these fails, do not add the entry: record the reason on the ticket and as the owner-review point below (the spec says the entry then stays off), and finish Bully alone.
- [ ] **Step 2: Write the failing tests.** Offered to the Cadaverous Rake with no live effect; not offered while live or on a changed hash; with the effect live the rake's Strike candidate list treats a target 30 ft away as in reach and treats one 35 ft away as out of reach; its Strike damage type is void (the `DamageDice` override reads in the damage roll's options); the effect is gone at the end of the rake's own turn (not the next one). Audit: the row is offered.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the own-state test files FAIL.
- [ ] **Step 4: Implement** the entry; regenerate the golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`), re-point All Are One's ticket (its `abilityTickets` entry and the test list that names it), raise `MIN_OFFERED_COUNT` by the rows that moved and add `#1588: +N (Bully the Departed x2, Shadow Rapier)` to its comment.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs tests/module-manifests.test.mjs` plus every own-state and `npc-regeneration` test file PASS; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1588): Shadow Rapier, audit golden (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1588, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none (edits to existing files; `npc-own-state.mjs` gains an import of `mergeExtraRules` from `npc-spell-weapon-riders.mjs` only if the merge is done there; run `update-architecture-docs` in the same PR if the import graph changes).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Cadaverous Rake uses Shadow Rapier and strikes a target 30 ft away for void damage, and the effect is gone at the end of its turn; a Soul Skelm uses Bully the Departed, regenerates at its next turn start and its Strikes deal the extra 1d8 spirit.
- **Owner review points:** (1) Shadow Rapier ships off if the reach cannot be applied to the AI's targeting (Task 3, Step 1); (2) the spec says 3 actions but both items are 1 action in 8.7.2; (3) Shadow Rapier uses the turn-end override because its effect runs one turn longer than its text; (4) the plan depends on #1586's `duration` override and should be serialized with it.
