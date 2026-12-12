# Fanatical Frenzy and Bully's Rage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI Cultist-family creature that has taken damage can enter Fanatical Frenzy, and an AI Bugbear Bully that dealt damage since the start of its previous turn can use Bully's Rage, each from a reviewed table entry pinned by `descriptionHash`.

**Architecture:** Two new state predicates, `hasTakenDamage` and `dealtDamageOrKnockedProne`, defined and validated once in `scripts/creature-events.mjs`, evaluated by the existing shared evaluator `npcSelfRequirementHolds`, and accepted by both table validators (rage and own-state). Fanatical Frenzy is three rage-table entries (one per distinct text); Bully's Rage is one own-state entry whose linked bestiary effect gets a reviewed turn-end duration override.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-fanatical-frenzy-and-bullys-rage-design.md`

## Global Constraints

- Entries are pinned by `descriptionHash` (`scripts/npc-prose-table.mjs:51`); a changed text is not offered. Hashes verified against the pf2e 8.7.2 packs: Fanatical Frenzy `1c7ae9be4f4e7a`, `1e296f6319823b`, `0a61c0a830ff7b`; Bully's Rage `1790808f5d76ae`.
- Fanatical Frenzy numbers (from the text and its bestiary effect `effect-fanatical-frenzy.json`): +1 status to attack rolls, +2 status to damage rolls, -2 AC, 1 minute (`durationSeconds` 60), cannot voluntarily stop, Fatigued after, not while Fatigued or already in a frenzy.
- Bully's Rage: +2 status to Intimidation checks and damage until the end of its turn (the effect `Compendium.pf2e.bestiary-effects.Item.a0nJK2mKHwWYzpdG`: `FlatModifier` status +2 on `["intimidation", "damage"]`).
- Foundry 14 only. Runtime change (`scripts/` and `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- Scent of Blood stays in `LEFT_OUT_RAGE` (ticket #2260); Drunken Rage stays in `LEFT_OUT_RAGE` with its reason.
- "Refs #1586, stays open" (the ticket stays open as the tracker). No closing keyword even negated.

## Review Focus

- At full HP `hasTakenDamage` is false; one HP below maximum it is true; temporary HP alone does not count (Task 1).
- A creature healed back to full no longer qualifies (the spec's owner-review point): pinned by a test so the limit is visible (Task 1).
- `dealtDamageOrKnockedProne`: a damaging event this turn or last turn counts; a miss, an undamaging event and an event two turns ago do not; an empty or malformed log is false (Task 1).
- Fanatical Frenzy is not offered while Fatigued, while a rage or frenzy is already live, or at full HP; offered once damaged (Task 2).
- Bully's Rage's effect ends at the end of the bully's turn, not "unlimited" (Task 3).
- An entry naming an unknown predicate is rejected by both table validators (Task 1).
- A creature whose Fanatical Frenzy text drifted from every pinned hash is not offered (Task 2).

## Planner findings

- **The two tables do not share a predicate validator today; the plan makes the two new predicates shared.** There are three validators: the rage table accepts only `hasCondition` / `notHasCondition` with a `slug` (`npc-rage.mjs:31, :80`), the own-state table has its own `predicateProblems` with a fixed set (`npc-own-state.mjs:40`), and `creature-events.mjs` `predicateProblems` (`:194`) validates the event-log predicates that the choose-one, fungal-possession, event-history and rider tables use. What they do share is the runtime evaluator: both tables evaluate through `npcSelfRequirementHolds` (`dungeon-combat.mjs:8291`; rage through `deps.requirementHolds`, own-state through `ownStateRequirementsHold`). So Task 1 defines `STATE_PREDICATE_TYPES = ["hasTakenDamage", "dealtDamageOrKnockedProne"]` and `statePredicateProblems(p)` once in `creature-events.mjs`, adds a `case` for each in the evaluator, and lets the rage and own-state validators delegate to it for exactly those two types. The answer to the specifier's question is therefore: not as-is, and not by one validator for everything, but both tables can and will share these two predicates through `creature-events.mjs`.
- **Fanatical Frenzy is three texts, not four entries and 8 creatures.** Scanning every actor in the 8.7.2 packs, the item has three distinct hashes: `1c7ae9be4f4e7a` (Cultist, Screaming Grub Cultist, Screaming Grub Priest), `1e296f6319823b` (Groetus's Chosen (1-2) and (3-4), Deskari Cultist, Div Worshipper, "Enlightened" Div Worshipper, Weak Div Worshipper, Weak "Enlightened" Div Worshipper) and `0a61c0a830ff7b` (Vaggas the Fanatic): 11 creatures. The four `LEFT_OUT_RAGE` rows are the audit slice's four creatures (two share a hash). So three table entries cover them (keys `fanatical-frenzy|cultist`, `fanatical-frenzy|div-worshipper`, `fanatical-frenzy|vaggas-the-fanatic`), and the four audit rows leave `LEFT_OUT_RAGE`. All three texts are 1 action; Task 2's gate reads each text and records any difference (a number or condition) before writing the entry.
- **The effect rows:** the existing rage entries express modifiers inline (`modifiers: [{ selector, type, value }]`, `ac: { delta }`, as the Blood Frenzy and Armag's Rage entries do), so the three entries use `modifiers` `attack-roll` status 1 and `damage` status 2 (the selectors the bestiary effect itself uses) and `ac: { delta: -2 }`; `noVoluntaryStop: true`, `fatiguedAfter: true`, `endsWhen: ["duration", "unconscious", "combatEnd"]` as for Blood Frenzy.
- **Bully's Rage's linked effect is unlimited and would be refused.** `ownStateOffer` (`dungeon-combat.mjs:25764`) calls `isUnsafeSelfEffectForNpc(rules, duration, { stance: false })`, which excludes an `unlimited` duration unless the effect is reviewed; the bestiary effect has `unit: "unlimited"` with `expiry: "turn-start"`, so it would never be offered and, if forced, would never end. Task 3 adds an optional `duration` field to the own-state `linkedEffect` shape with one reviewed value, `"untilEndOfTurn"`, which creates the effect with `{ value: 0, unit: "rounds", expiry: "turn-end", sustained: false }` (the shape of `effect-stay-strong.json` and `effect-avenge-the-fallen.json` in the same pack) and passes that duration to the safety check. The effect copy is made with `agentSelfEffectSource`, which already counts a turn-end expiry from the origin's initiative (#1762).
- **Prone is not recorded.** The event log keeps `damagedIds` and `targetIds`, never conditions, so `dealtDamageOrKnockedProne` reads damage only; the entry's `reviewer` note says so. It under-offers and never offers wrongly. "Since the start of its previous turn" is the log's own window: `log.current` plus `log.previous` (`rollTurn` keeps exactly those two turns, `creature-events.mjs:101`).
- **The audit golden and ratchet.** Moving rows from not offered to offered changes `tests/fixtures/npc-self-ability-audit.json`; regenerate it with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`, raise `MIN_OFFERED_COUNT` (`:48`) by the rows that moved (the worker counts them from the regenerated golden: the four Fanatical Frenzy rows and the Bully's Rage row), and update the assertions that hard-code the left-out list (`tests/npc-rage-table.test.mjs:71`, `tests/npc-self-parse-coverage.test.mjs:296-302`) and the rage family count of 24 (`:297`).

---

### Task 1: The two predicates, their shared validator and the evaluator

**Files:**
- Modify: `scripts/creature-events.mjs`, `scripts/npc-rage.mjs` (`REQUIREMENT_TYPES` and the requirements check at ~80), `scripts/npc-own-state.mjs` (`predicateProblems` ~40), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` ~8291), `data/schema/npc-rage-abilities.schema.json`, `data/schema/npc-own-state-abilities.schema.json`
- Test: `tests/creature-events.test.mjs`, `tests/npc-rage-table.test.mjs`, `tests/npc-own-state.test.mjs` (the existing file for that table; `ls tests | grep own-state`), `tests/npc-self-requirements.test.mjs` (the existing evaluator test; `grep -ln "__test__npcSelfRequirementHolds" tests/`)

**Interfaces:**
- Produces: `export const STATE_PREDICATE_TYPES = Object.freeze(["hasTakenDamage", "dealtDamageOrKnockedProne"])` and `export function statePredicateProblems(p): string[]` in `creature-events.mjs` (each type takes no fields; an extra field is a problem); `export function dealtDamageSincePreviousTurn(log): boolean` (true when any event in `log.current` or `log.previous` has a non-empty `damagedIds`; false for a missing or malformed log); `export function hasTakenDamage(actor): boolean` (HP value below HP max; temporary HP ignored; false when HP is unreadable); the evaluator `case "hasTakenDamage"` and `case "dealtDamageOrKnockedProne"` (`dealtDamageSincePreviousTurn(eventsOfCtx(ctx))`); the rage validator accepts a requirement that is `hasCondition`/`notHasCondition` with a slug or a `STATE_PREDICATE_TYPES` member passing `statePredicateProblems`; the own-state `predicateProblems` delegates those two types to `statePredicateProblems`.

- [ ] **Step 1: Write the failing tests.** `creature-events.test.mjs`: `statePredicateProblems` empty for each type with no extra field, a problem for an extra field and for an unknown type; `dealtDamageSincePreviousTurn`: true for a damaging strike this turn, true for one in `previous`, false after a miss (`damagedIds: []`), false with no events, false for a log with only an older-than-previous event (it is not retained), false for `null` and a malformed log; `hasTakenDamage`: false at full HP, true at max minus 1, false with temp HP and full HP, false when `system.attributes.hp` is missing. `npc-rage-table.test.mjs`: a rage entry with requirements `[hasTakenDamage, notHasCondition fatigued]` validates; one naming `lastActionWas` or an unknown type is rejected with a problem. Own-state test: an entry with `dealtDamageOrKnockedProne` validates and `foo` is rejected. Evaluator test: both cases through `npcSelfRequirementHolds` with an injected `ctx.events`, and a healed-to-full actor pinned false (the spec's owner-review point).
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/creature-events.test.mjs tests/npc-rage-table.test.mjs` plus the own-state and evaluator test files FAIL.
- [ ] **Step 3: Implement** the helpers, the validator delegation in both tables, the two evaluator cases and the two JSON schema `enum` additions.
- [ ] **Step 4: Run to verify they pass, then the neighbours.** The files above plus `tests/npc-own-state-table.test.mjs`, `tests/npc-event-history.test.mjs`, `tests/npc-choose-one.test.mjs` (`grep -ln "predicateProblems" tests/`) PASS.
- [ ] **Step 5: Commit** `feat(#1586): hasTakenDamage and dealtDamageOrKnockedProne, shared by the rage and own-state tables`.

---

### Task 2: Fanatical Frenzy

**Files:**
- Modify: `data/npc-rage-abilities.json`, `scripts/npc-rage.mjs` (`LEFT_OUT_RAGE` ~269), `tests/fixtures/npc-self-ability-audit.json` (regenerated), `tests/npc-self-parse-coverage.test.mjs` (`MIN_OFFERED_COUNT`, the family count)
- Test: `tests/npc-rage-table.test.mjs`, `tests/npc-rage-execute.test.mjs` (the existing rage execution tests; `ls tests | grep rage`), `tests/npc-self-parse-coverage.test.mjs`

**Interfaces:**
- Consumes: Task 1's predicates.
- Produces: three rage-table entries, each `{ key, name: "Fanatical Frenzy", descriptionHash, cost: 1, startsRage: true, requirements: [{ type: "hasTakenDamage" }, { type: "notHasCondition", slug: "fatigued" }], tempHp: null, ac: { delta: -2 }, modifiers: [{ selector: "attack-roll", type: "status", value: 1 }, { selector: "damage", type: "status", value: 2 }], concentrateBan: "none", noVoluntaryStop: true, endsWhen: ["duration", "unconscious", "combatEnd"], durationSeconds: 60, fatiguedAfter: true, cooldown: null, reviewer }` for the keys and hashes in Global Constraints; `LEFT_OUT_RAGE` without the four Fanatical Frenzy rows.

- [ ] **Step 1 (gate): read the three texts.** Run `node` against `descriptionHash` over the real items (the scan in this plan: every actor in `~/pf2e-data/packs/pf2e` with an item named "Fanatical Frenzy") and print each plain text; confirm all three say +1 status to attack rolls, +2 status to damage rolls, -2 AC, 1 minute, can't voluntarily stop, fatigued afterward and the requirement "has taken damage and is neither Fatigued nor already in a frenzy". Record any difference (a different number or an extra clause) in the entry's `reviewer` note and write that text's entry to match, never copying from another. Confirm the `attack-roll` selector against the bestiary effect (`effect-fanatical-frenzy.json`) and against an existing rage entry that uses an attack selector.
- [ ] **Step 2: Write the failing tests.** `npc-rage-table.test.mjs`: the table validates with the three new entries, the audit's four Fanatical Frenzy slice rows each match an entry by name and hash and none is in `LEFT_OUT_RAGE`, `LEFT_OUT_RAGE` is exactly Drunken Rage and Scent of Blood (the hard-coded list at `:71` updated); the entries' numbers match the text. `npc-rage-execute.test.mjs` (existing harness): offered for a Cultist at less than max HP with no Fatigued and no rage; not at full HP; not while Fatigued; not while a rage record or a rage effect is live; not when the description hash differs; starting it applies +1 status attack, +2 status damage and -2 AC, runs 60 seconds, cannot be stopped voluntarily and leaves Fatigued afterward (the same assertions the Blood Frenzy entry's tests make).
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-rage-table.test.mjs tests/npc-rage-execute.test.mjs` FAIL.
- [ ] **Step 4: Implement**: add the three entries (keys `fanatical-frenzy|cultist`, `fanatical-frenzy|div-worshipper`, `fanatical-frenzy|vaggas-the-fanatic`), remove the four rows from `LEFT_OUT_RAGE` (keep Drunken Rage and Scent of Blood, whose reasons name #2260 for the latter), regenerate the audit golden with `UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`, raise `MIN_OFFERED_COUNT` and the "24 rage rows" count by the number of rows that moved, and add the `#1586` comment to the count line.
- [ ] **Step 5: Run to verify they pass, then the neighbours.** `npx vitest run tests/npc-rage-table.test.mjs tests/npc-rage-execute.test.mjs tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs` PASS.
- [ ] **Step 6: Commit** `feat(#1586): Fanatical Frenzy in the rage table`.

---

### Task 3: Bully's Rage and the turn-end duration; version bump

**Files:**
- Modify: `data/npc-own-state-abilities.json`, `scripts/npc-own-state.mjs` (`effectProblems` ~85, `linkedEffect`), `scripts/dungeon-combat.mjs` (`ownStateOffer` ~25764, `applyNpcOwnState`'s `createEffect` ~25790), `data/schema/npc-own-state-abilities.schema.json`, `tests/fixtures/npc-self-ability-audit.json` (regenerated), `module.json` (`version`, `download`)
- Test: the existing own-state tests (`ls tests | grep own-state`), `tests/npc-self-parse-coverage.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Consumes: Task 1's `dealtDamageOrKnockedProne`.
- Produces: an own-state entry `own-state|bullys-rage` (`name: "Bully's Rage"`, `descriptionHash: "1790808f5d76ae"`, `cost: 1`, `requirements: [{ type: "dealtDamageOrKnockedProne" }]`, `effect: { kind: "linkedEffect", uuid: "Compendium.pf2e.bestiary-effects.Item.a0nJK2mKHwWYzpdG", duration: "untilEndOfTurn" }`, `parryTracked: false`, a `reviewer` note recording that Prone is not read, `fixture`); `linkedEffect` accepts an optional `duration` that must be `"untilEndOfTurn"`; with it `ownStateOffer` checks `isUnsafeSelfEffectForNpc(rules, { value: 0, unit: "rounds", expiry: "turn-end", sustained: false }, { stance: false })` instead of the effect's own unlimited duration, and `createEffect` merges that duration into the created effect source.

- [ ] **Step 1 (gate): confirm the duration shape.** Read `bestiary-effects/effect-stay-strong.json` and `effect-avenge-the-fallen.json` in the 8.7.2 pack and record in a test comment that `{ value: 0, unit: "rounds", expiry: "turn-end", sustained: false }` is the system's own "until the end of your turn" form; confirm `actorAlreadyHasEffectFrom` still sees the effect while it lives (so it is not re-offered the same turn).
- [ ] **Step 2: Write the failing tests.** Validator: a `linkedEffect` with `duration: "untilEndOfTurn"` validates, another value and a `duration` on a non-linked effect are rejected. Offer: with the creature having dealt damage this turn or last (injected event log) Bully's Rage is offered; with no damaging event, after a miss, or with an event two turns ago it is not; the unlimited bestiary effect is offered (not refused as unsafe) because the overridden duration is used; not offered again while its effect lives; a drifted text hash is not offered. Execution: the created effect carries `duration.unit` `rounds`, `value` 0, `expiry` `turn-end` and the origin's initiative (`agentSelfEffectSource`), and the +2 status Intimidation and damage modifiers are on it; the existing own-state entries (Dueling Dance, Chug) are unchanged. Audit: the Bugbear Bully row is offered (`family: "ownState"`), and `MIN_OFFERED_COUNT` is raised by one more.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run` the own-state test files and `tests/npc-self-parse-coverage.test.mjs` FAIL.
- [ ] **Step 4: Implement** the entry, the `duration` field in the validator and schema, the two `dungeon-combat.mjs` changes, regenerate the audit golden (`UPDATE_NPC_SELF_AUDIT=1 npx vitest run tests/npc-self-parse-coverage.test.mjs`) and raise `MIN_OFFERED_COUNT`.
- [ ] **Step 5: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 6: Run the neighbours.** `npx vitest run tests/creature-events.test.mjs tests/npc-rage-table.test.mjs tests/npc-rage-execute.test.mjs tests/npc-self-parse-coverage.test.mjs tests/npc-self-audit.test.mjs tests/module-manifests.test.mjs` plus every own-state test file PASS; one full suite on the branch before the PR.
- [ ] **Step 7: Commit** `feat(#1586): Bully's Rage as an own-state entry with a turn-end effect (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1586, stays open"), then comment; the ticket stays open as the tracker, moving to `verification` for the live check.

---

## Gate

- **Architecture impact:** none (edits to existing files; `npc-rage.mjs` and `npc-own-state.mjs` gain an import of `creature-events.mjs`, which they do not import today; run `update-architecture-docs` in the same PR if the import graph check flags it).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** an AI Cultist below full HP enters Fanatical Frenzy (+1 attack, +2 damage, -2 AC, Fatigued afterward); an AI Bugbear Bully that hit someone uses Bully's Rage and the effect is gone at the end of its turn.
- **Owner review points:** (1) "has taken damage" is read as HP below maximum, so a creature healed to full no longer qualifies; (2) "knocked Prone" is not read (the log records no conditions), so Bully's Rage is offered only after damage; (3) Fanatical Frenzy is three texts covering 11 creatures, not four entries and 8 creatures as the spec says; (4) the new `duration: "untilEndOfTurn"` override on a linked own-state effect.
