# Ally Abilities with a Different Target Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stay in the Fight! and Prepare Fangs join the reviewed ally-area table through a new `hasAuraEffect` filter and an entry `badge` field; the other four abilities are recorded as left out with reasons.

**Architecture:** `scripts/npc-ally-area-table.mjs` (validation, `LEFT_OUT`) and `data/schema/npc-ally-area-effects.schema.json` learn the filter and the field; `allyMatchesBuffFilter` in `scripts/combat-leaves-2.mjs` (~1023) evaluates `hasAuraEffect`; the effect-creating path (`applyBestiaryEffect`, `scripts/combat-leaves.mjs` ~3029, called from `scripts/combat-leaves-4.mjs` ~4465-4483) sets the counter badge; two entries are added to `data/npc-ally-area-effects.json` with their fixtures. No new module.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-ally-abilities-target-models-design.md` (#1946; builds on #1758's table spec `2026-12-10-ally-area-buffs-and-heals-design.md`)

## Global Constraints

- Table rules of #1758 hold: each entry is pinned by `descriptionHash` (`descriptionHash` of `scripts/npc-prose-table.mjs`, 14 hex) and action count; a changed text disables it; the `fixture` equals `{ name, cost, descriptionHash }`; `reviewer` states what was read; keys `ally-area|<slug>`; the completeness rule (every part of the text is covered by the effect or the entry's fields, else the item goes in `LEFT_OUT`).
- `hasAuraEffect`: `{ type: "hasAuraEffect", slug: <aura slug> }`; an ally matches when it carries an effect item whose `flags.pf2e.aura.slug` equals `slug` and whose `flags.pf2e.aura.origin` is the user's actor uuid; unreadable data (no `itemTypes`/items, missing flag) is false. Validation rejects a missing or empty `slug` and unknown extra keys.
- `badge`: a positive integer on an entry; the applied effect's counter badge is set to it. Absent means today's behaviour (no badge write).
- Stay in the Fight! (Standard Bearer, 2 actions): 10 temporary HP lasting 1 minute to each ally carrying the user's Inspiring Aura effect; no radius (use `distanceFeet: "scene"` with the aura filter as the only limit); `includeSelf` per the text read in Task 1. Prepare Fangs (Aspis Oppressor, Enforcer, Usurper, 2 actions): the mechanical sentence is followed ("the oppressor and allies within 30 feet", `distanceFeet: 30`, `includeSelf: true`), effect `FlatModifier` on `dagger-damage` with `badge: 4`, 1 round.
- Left out with reasons (LEFT_OUT additions): Cleansing Earth (terrain half unmodelled; ticket #3094, blocked on #2740), Body Shield (adjacency judged once or kept up is not written; two named creatures), Call Dancers (the "dancing night parade" group cannot be identified). Bark Orders is #1949's design, nothing here.
- Audit: the two rows move from `unmodeledTarget` to modeled in `tests/fixtures/npc-ally-buff-audit.json` (regenerate with the tool, not by hand; `ls tools | grep -i ally`), and the fixture fails on a new unreviewed variant as in #1758.
- No `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| aura effect on an ally | an effect item in `actor.itemTypes.effect` with `flags.pf2e.aura = { slug, origin }` (origin an actor uuid) | the pack effect has no `flags.pf2e.aura` (set at creation by the aura) | Task 1 Step 1 read-only live query: a Standard Bearer in a scratch combat with Inspiring Aura, an ally's effect flags pasted on #1946 |
| `Effect: Prepare Fangs` | `FlatModifier` rule with a `value` reading `@item.badge.value` (default 1) | pack item in `bestiary-effects` | Task 1 Step 2 reads the pack JSON in `~/pf2e-data` |
| `Effect: Stay in the Fight!` | `TempHP` rule value 10, 1 minute | pack item | same |
| ally filter input | `allyMatchesBuffFilter(filter, allyActor, actor, ctx)`; `allyActor.itemTypes?.effect` an Array | plain `{ itemTypes: { effect: [...] } }` | `combat-leaves-2.mjs` ~1023-1050 |

Fixtures carry the live-shaped aura flag beside the compendium-shaped effect.

## Review Focus

- An ally carrying a different source's Inspiring Aura (another Standard Bearer) is not buffed. Task 2.
- A text change on either item disables its entry (hash mismatch). Task 3.
- Prepare Fangs applies badge 4, not the default 1, and the effect lasts 1 round and is swept at combat end. Task 4.
- Stay in the Fight! actually yields 10 temporary HP (the effect's `TempHP` rule, or the entry's `tempHp` path if the live check shows the rule does not apply on creation). Task 1 and 4.
- Unreadable aura data excludes the ally rather than buffing everyone. Task 2.

---

### Task 1: Read the real texts and the live aura shape

**Files:**
- Modify: `tests/fixtures/npc-ally-area-slice.json` (add the real 8.7.2 item texts of the two abilities, in the file's existing shape)
- Test: `tests/npc-ally-area-table.test.mjs` (extend in Task 3)

- [x] **Step 1 (read-only live gate, CLAUDE.md):** query a live world read-only (REST, `foundry-rest` skill) for an actor carrying an Inspiring Aura effect granted by a Standard Bearer in a scratch scene; paste its `flags.pf2e.aura` and effect id on #1946. If none exists, read pf2e's aura code for the flag shape (`~/pf2e-data` has the packs only, so state that the shape was not confirmed and ask the ops-verifier for the query before Task 2 merges).
- [x] **Step 2:** From `~/pf2e-data/packs/pf2e/` read the action items (Standard Bearer's Stay in the Fight!; Aspis Oppressor, Enforcer, Usurper's Prepare Fangs) and their linked effects; record each item's name, action count, description, `descriptionHash` (the tool: `node -e` importing `descriptionHash`), the effect uuid (`Compendium.pf2e.bestiary-effects.Item.<16 chars>`) and rules; append the texts to the slice fixture. Check each oppressor's text hash: if the three Aspis texts differ, each distinct hash gets its own entry (as Battle Cry has four).
- [x] **Step 3:** Decide with a unit test in Task 4 whether the `TempHP` rule applies when the effect is created (pf2e applies `TempHP` rules on effect creation); if the live check in Task 4's gate shows it does not, add the entry field `tempHp: { amount: 10 }` (the table validator, schema and descriptor builder pass it to the existing `params.tempHp` path of `applyAllyArea`). Record the answer in the PR.
- [x] **Step 4: Commit** `test(#1946): add the Stay in the Fight! and Prepare Fangs texts to the ally-area slice`.

### Task 2: The `hasAuraEffect` filter

**Files:**
- Modify: `scripts/npc-ally-area-table.mjs` (`filterProblems` case and the error list text), `data/schema/npc-ally-area-effects.schema.json` (the filter variant), `scripts/combat-leaves-2.mjs` (`allyMatchesBuffFilter`)
- Test: `tests/dungeon-combat-ally-area-filters.test.mjs` (extend), `tests/npc-ally-area-table.test.mjs` (extend)

**Interfaces:**
- Produces: filter `{ type: "hasAuraEffect", slug: string }`; `allyMatchesBuffFilter({ type: "hasAuraEffect", slug }, allyActor, actor)` is true when `allyActor.itemTypes?.effect` has an item with `flags.pf2e.aura.slug === slug` and `flags.pf2e.aura.origin === actor.uuid`; false otherwise and on any missing field.

- [x] **Step 1: Write the failing tests:** match with the user's aura; a second Standard Bearer's aura (other origin) does not match; an ally with no effects, with `itemTypes` undefined, and with an effect lacking `flags.pf2e` do not match; validation accepts `{ type, slug }`, rejects no slug, empty slug and extra keys; the schema file lists the variant (a test reads both and compares the type set to the validator's).
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/dungeon-combat-ally-area-filters.test.mjs tests/npc-ally-area-table.test.mjs`. **Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#1946): hasAuraEffect ally filter`.

### Task 3: The `badge` field and the two entries

**Files:**
- Modify: `scripts/npc-ally-area-table.mjs` (`noExtra` list and a `badge` check; `LEFT_OUT` gains Cleansing Earth, Body Shield, Call Dancers), `data/schema/npc-ally-area-effects.schema.json`, `data/npc-ally-area-effects.json` (the two entries from Task 1 with their `fixture`s and `reviewer` text), the descriptor builder that turns an entry into the `allyEffectArea` descriptor (`grep -n "durationRounds" scripts/npc-ally-area*.mjs scripts/npc-self*.mjs scripts/combat-leaves-4.mjs` finds where `durationRounds` is copied; copy `badge` the same way), `scripts/combat-leaves.mjs` (`applyBestiaryEffect` option `badge`: sets `system.badge = { type: "counter", value }` on the source before creation), `scripts/combat-leaves-4.mjs` (~4465: pass `params.badge`)
- Test: `tests/npc-ally-area-table.test.mjs`, `tests/npc-ally-area-apply.test.mjs`, `tests/npc-ally-area-vocabulary.test.mjs` (extend)

**Interfaces:**
- Produces: entry field `badge` (positive integer); `applyBestiaryEffect(combatant, item, target, effectName, { ..., badge = null })`: when `badge` is a positive integer, the created effect's `system.badge` is `{ type: "counter", value: badge }`, else the source is untouched.

- [x] **Step 1: Write the failing tests:** validation accepts `badge: 4` and rejects 0, -1, 1.5 and `"4"`; the shipped table validates with no problems and contains both keys; each entry's fixture equals its own pin; the table check against the slice fixture hashes passes for the real texts; the descriptor for Prepare Fangs carries `badge: 4` and `distanceFeet: 30`, for Stay in the Fight! the aura filter and `distanceFeet: "scene"`; `applyBestiaryEffect` with `badge: 4` creates the effect with the counter at 4 and without `badge` the source is unchanged (existing tests pass); the vocabulary builder offers both abilities for an actor holding the real item (hash-matched) and not for an item with changed text; `LEFT_OUT` names the three abilities with the reasons above.
- [x] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run** the three files plus `tests/npc-ally-area-source-match.test.mjs tests/npc-ally-area-parse.test.mjs tests/dungeon-combat-ally-area-extras.test.mjs tests/npc-ally-area-name-only.test.mjs`, PASS. **Commit** `feat(#1946): Stay in the Fight! and Prepare Fangs in the reviewed ally-area table`.

### Task 4: Wiring, audit and gate

**Files:**
- Test: `tests/npc-ally-area-wiring-1946.test.mjs` (create)
- Modify (regenerated by the tool): `tests/fixtures/npc-ally-buff-audit.json` and its doc if one exists (`ls docs | grep -i ally`)

- [x] **Step 1: Write the wiring tests** driving the real target resolver and `applyAllyArea` with live-shaped actors: Stay in the Fight! buffs exactly the allies carrying the user's aura effect (and not a bystander ally in range) and the temp HP is 10 (by the rule element or the `tempHp` path decided in Task 1 Step 3); Prepare Fangs buffs the user and allies within 30 feet, applies the effect with badge 4 for 1 round; the effects are removed at combat end by the existing sweep (assert through the existing helper, no new code).
- [x] **Step 2:** Regenerate the audit fixture with the repo's tool and confirm only the two rows moved from `unmodeledTarget` (diff the fixture); run the audit test.
- [x] **Step 3:** Run every new and touched file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` with the ~31 whole-`scripts/` scan guards; green. No new module or import edge.
- [ ] **Step 4:** PR `Refs #1946, stays open` (no closing keyword), automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. Deployment impact: `data/` and `scripts/`; a world reload after the update. The ops-verifier checks live in the zz scratch scope (with #3076's `noRewards` set): a Standard Bearer with Inspiring Aura uses Stay in the Fight! and only aura-carrying allies gain 10 temporary HP; an Aspis Oppressor uses Prepare Fangs and the effect shows the 4 counter.

## Self-review

Spec design 1 Tasks 1 to 4; 2 Global Constraints and Task 3 (LEFT_OUT; ticket #3094 exists); 3 pointer only; 4 Task 3 (LEFT_OUT); 5 Task 4. Testing paragraph: filter cases Task 2, effect and badge cases Tasks 3 and 4, live-shaped aura fixtures Tasks 1 and 2.

## Review notes

- The spec says Stay in the Fight! has "no radius"; the table requires a distance, so the plan uses the reviewed `"scene"` range with the aura filter as the real limit (the aura effect only exists on allies in the aura, so the set is the same).
- Whether the `TempHP` rule applies on effect creation is not in the spec; Task 1 Step 3 and Task 4 settle it with a live check and the `tempHp` fallback, so the plan does not guess.
- Prepare Fangs follows the mechanical sentence ("allies within 30 feet"), not the flavor line's "Aspis allies" (spec owner-review point).
