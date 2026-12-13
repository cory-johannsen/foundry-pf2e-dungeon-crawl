# Scent of Blood (Beast Eidolon) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Beast Eidolon's Scent of Blood moves out of `LEFT_OUT_RAGE` into the rage table: when any creature within the eidolon's own Scent range is taking bleed damage, the eidolon can frenzy (10 temporary HP for 1 minute, +4 status bonus to damage with unarmed attacks, Off-Guard, no second frenzy, Fatigued for 1 minute after).

**Architecture:** A third rage requirement type `creatureBleedingNearby` (pure helper in `scripts/npc-rage.mjs`, evaluated by `npcSelfRequirementHolds` in `dungeon-combat.mjs`), one new entry in `data/npc-rage-abilities.json` pinned by `descriptionHash`, and the existing rage executor for everything else.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-scent-of-blood-design.md`; builds on #1668 (`scripts/npc-rage.mjs`, `scripts/npc-rage-execute.mjs`, `data/npc-rage-abilities.json`) and #1586 (which left this entry out).

## Global Constraints

- The pin: name "Scent of Blood", actor "Beast Eidolon" (`pathfinder-npc-core/creature-companions/beast-eidolon.json`), `descriptionHash` **`15841c69d9f118`** (read by the planner with `descriptionHash`; the same hash `LEFT_OUT_RAGE` carries). Pack facts: item type `action`, `actionType` action, **`actions.value` 1**, no rules, the actor's perception senses are `darkvision`, `low-light-vision` and `{ type: "scent", acuity: "imprecise", range: 30 }`. The table entry's `cost` is 1 (read from `system.actions.value`; the validator takes 0-3).
- The entry (key `scent-of-blood|beast-eidolon`): `startsRage: true`, `requirements: [{ type: "notHasCondition", slug: "fatigued" }, { type: "creatureBleedingNearby", sense: "scent" }]`, `tempHp: 10`, `ac: null`, `damage: [{ applies: "strike"-or-"melee"-per-the-unarmed-reading, "bonus": 4 }]` as a **status** bonus (the table's damage bonus is untyped today: the worker checks `rageMarkerRules` for the bonus type and, if it cannot be typed `status`, adds an optional `damage[].bonusType` limited to `"status"`, with the schema and validator updated), an Off-Guard drawback (the rage machinery's `ac` field is a delta only: Off-Guard is a condition, so the entry carries the `grantsConditions: ["off-guard"]` extension below), `concentrateBan: "none"`, `noVoluntaryStop: true`, `endsWhen: ["duration", "unconscious", "combatEnd"]` (no `noPerceivedEnemies`: the text ends only after 1 minute), `durationSeconds: 60`, `fatiguedAfter: true`, `cooldown: null`, `reviewer`: "Text read against the real pf2e item (Beast Eidolon). +4 status damage to unarmed attacks, 10 temp HP, Off-Guard, 1 minute then Fatigued 1 minute."
- Requirement `creatureBleedingNearby { sense }`: true when any creature (enemy, ally or the eidolon itself) on the scene is taking bleed damage and sits within the actor's own range of the named sense, measured edge to edge with `pf2eDistanceFeet`, no line of effect. The range is read from the actor's perception senses (`type === "scent"`; a missing sense, a missing or non-numeric `range`, or `range <= 0` is false and the audit says why). Bleeding means a `persistent-damage` condition whose `system.persistent.damageType === "bleed"` (the same read `drain` uses at `dungeon-combat.mjs` ~17226). A defeated creature does not count.
- The card names the creature that triggered it: the executor reads the requirement's matching creature (the nearest, ties by id) and the usage card adds "(<name> is bleeding)".
- Left out: other scent abilities and Scent as a general sense beyond reading its range.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2260, stays open"; the ticket goes to `verification` after merge. The npc-self-parse golden and `RAGE_ABILITY_NAMES` audit (`tests/npc-self-parse-coverage.test.mjs` ~297-308) change with the entry: the worker updates the golden through the repo's usual regeneration, never by hand.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's own readers (`dungeon-combat.mjs` ~17226 for bleed, `npc-reactions-death.mjs` `lifesenseRangeFeet` for senses). Task 1 Step 1 is the worker's read-only live confirmation (the specifier asked for a fixture each way).

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| Scent sense | `system.perception.senses: [{ type: "scent", acuity: "imprecise", range: 30 }]` (plain Array) | `actor.system.perception.senses` an Array **or** a Collection-like (`values()`), `type` or `slug`, `range` a Number; read as `lifesenseRangeFeet` does |
| persistent bleed | an item of type `condition`, slug `persistent-damage`, `system.persistent { formula, damageType: "bleed", dc }` | `actor.conditions` a Collection-like (`Array.from(...)`), each condition `.slug === "persistent-damage"` with `.system.persistent.damageType === "bleed"`; there is **no separate effect** for PF2e persistent damage in 8.7.2, it is the condition (to be confirmed live, and the effect form is covered by a second fixture below) |
| bleed as an effect | n/a | some module or hand-made effects apply bleed as a rule-element effect named "Bleed" with a `DamageDice` or `persistent` rule: not read (not a PF2e bleed condition); a fixture proves it does not count |
| the unarmed damage bonus | the rage table's `damage[]` | `rageMarkerRules` emits the FlatModifier on the marker effect |
| positions | n/a | `combatant.token` documents, `pf2eDistanceFeet(a, b, gridSize, gridDistanceFt)` |

Type branches: Scent range present/absent/0/Collection-shaped; bleed as a condition, as a non-bleed persistent condition (fire), and as an effect; the bleeding creature an enemy, an ally, the eidolon itself, defeated; just inside vs just outside range; the actor already raging or Fatigued. Each is in the tests, with the live (Collection, condition) shape beside the compendium Array shape.

## Review Focus

- No bleeding creature, a bleeding creature out of Scent range, no Scent sense, or Scent range 0: not offered (Task 1).
- Fire persistent damage is not bleed; a defeated bleeding creature does not count (Task 1).
- An ally or the eidolon itself bleeding counts, as the text says "a creature" (Task 1).
- A second frenzy while one runs, and a use while Fatigued, are refused (Task 2).
- The frenzy ends only after 1 minute, then Fatigued 1 minute (Task 2).

## Planner findings

- **The only live shape of PF2e bleed is the `persistent-damage` condition** (`system.persistent.damageType`), which the module already reads for `drain` (`targetRule: "bleeding"`); the plan reuses that predicate and adds an effect fixture only to prove it is not counted.
- **The rage table has no Off-Guard or typed-bonus field.** `ac` is a numeric delta and `damage[].bonus` is untyped; the table text says "+4 status bonus to damage rolls" and "becomes Off-Guard", so Task 1 adds the two small table extensions (`damage[].bonusType: "status"`, `grantsConditions: ["off-guard"]`) to the validator, schema and `rageMarkerRules`, or reuses an existing field if the worker finds one (check `rageMarkerRules` first; do not add a field for a thing the table already carries).
- **No `noPerceivedEnemies` end:** the entry must not end when no enemy is perceived, since the text ends the frenzy only at 1 minute.
- **The audit and golden** (`LEFT_OUT_RAGE`, `RAGE_ABILITY_NAMES`) change with the entry.

---

### Task 1: The requirement, the table entry and the offering

**Files:**
- Modify: `scripts/npc-rage.mjs` (`REQUIREMENT_TYPES`, `bleedingCreatureWithinSense`, `LEFT_OUT_RAGE` entry removed, the table extensions if needed), `data/npc-rage-abilities.json` (the entry), `data/schema/npc-rage-abilities.schema.json` (the requirement type and any new field), `scripts/dungeon-combat.mjs` (`npcSelfRequirementHolds` case), `tests/npc-self-parse-coverage.test.mjs` and the golden
- Test: `tests/npc-rage-table.test.mjs`, `tests/npc-rage-offer.test.mjs`, `tests/npc-self-parse-coverage.test.mjs`

**Interfaces:**
- Produces: `bleedingCreatureWithinSense(actor, creatures, { sense, distanceFeet }) => creature | null` (pure: `creatures` are `{ id, name, actor, isDefeated, distanceFeet }`, returns the nearest bleeding one within the actor's sense range, null when none or when the sense is unreadable); the `creatureBleedingNearby` requirement case in `npcSelfRequirementHolds` (ctx `{ combat, combatantId }`), which also stores the matched creature on `ctx.matched` for the card.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print a creature with a persistent bleed condition: `Array.from(actor.conditions)` slugs and `system.persistent`; and the Beast Eidolon's `system.perception.senses` shape (Array vs Collection); record on the ticket.
- [x] **Step 2: Write the failing tests:** `validateRageTable` accepts the new entry and `creatureBleedingNearby`, rejects an unknown requirement type; `bleedingCreatureWithinSense`: a bleeding enemy at 25 ft with Scent 30 matches, at 35 ft does not, an ally and the eidolon itself match, a defeated one does not, fire persistent damage does not, a bleed-named effect does not, no Scent sense / `range` 0 / non-numeric returns null, a Collection-shaped `senses` works as an Array does; `rageCandidate` offers the entry only with a bleeding creature in range and not Fatigued, and not while raging; `LEFT_OUT_RAGE` no longer lists Scent of Blood and the audit test lists it as modelled; a changed description hash disables the entry. Fixtures carry the live (Collection, condition) shape and the compendium Array shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-rage-table.test.mjs tests/npc-rage-offer.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS (also `tests/npc-self-parse-coverage.test.mjs`).
- [x] **Step 6: Commit** `feat(#2260): Scent of Blood rage entry and creatureBleedingNearby requirement`.

---

### Task 2: The frenzy and the card, architecture and version

**Files:**
- Modify: `scripts/npc-rage-execute.mjs` (the card line naming the bleeding creature), `scripts/npc-rage.mjs` (`rageMarkerRules` for the typed bonus and Off-Guard if added), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/npc-rage.test.mjs`, `tests/npc-rage-end.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: the executed frenzy: 10 temp HP, a +4 status damage modifier on unarmed Strikes, Off-Guard, the module's rage marker for 60 seconds; at the end Fatigued for 1 minute (`fatiguedAfter`).

- [x] **Step 1: Write the failing tests:** executing the entry grants 10 temp HP, a status +4 damage FlatModifier on unarmed Strikes only (not a weapon Strike) and Off-Guard; a second use while raging and a use while Fatigued are refused; the frenzy is not ended by having no perceived enemies, it ends at 60 seconds (world time) and then applies Fatigued for 1 minute; death/unconscious/combat end clear it without Fatigued as the other rages do; the usage card names the bleeding creature; the other rage entries (Rage, Fanatical Frenzy) are unchanged. Fixtures use live shapes.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [x] (skipped: versions are assigned at merge) **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-rage.test.mjs tests/npc-rage-end.test.mjs tests/npc-rage-table.test.mjs tests/npc-rage-offer.test.mjs tests/npc-rage-restrictions.test.mjs tests/npc-rage-crosscheck.test.mjs tests/npc-self-parse-coverage.test.mjs`; PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#2260): Scent of Blood frenzy (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2260, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Beast Eidolon with a bleeding creature (persistent bleed condition) within 30 ft: Scent of Blood is offered and the frenzy grants 10 temp HP, +4 status damage to unarmed Strikes and Off-Guard; with the bleeding creature at 40 ft, or fire persistent damage, it is not offered; after a minute the eidolon is Fatigued.
- **Owner-review points:** (1) "any creature" includes allies and the eidolon itself, as the text says; (2) the persistent-bleed live shape is the `persistent-damage` condition, with a fixture each way (condition counted, effect not counted); (3) the typed-bonus and Off-Guard extensions to the rage table.
