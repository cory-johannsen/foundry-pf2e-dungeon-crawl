# All Are One (Warden of Oceans and Rivers) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Warden of Oceans and Rivers can use All Are One (1 action, once per turn): each use applies the compendium `Effect: All Are One` (1 minute), up to 3 at once, which widens the tentacle Strike's reach by 10 feet per stack and the Bioluminescent Maelstrom radius by 10 feet per stack through the system's own rules.

**Architecture:** The gated self-ability table (#1744: `data/npc-gated-self-abilities.json`, `scripts/npc-gated-self.mjs`, `scripts/npc-gated-self-apply.mjs`) with a `gate: { kind: "none" }` entry linking `Compendium.pf2e.bestiary-effects.Item.Rs64h4dLbYVWvFJe`, extended with one optional field `stacks: { max }`: the offer counts the actor's live effects from that source and refuses at the max, and the apply step skips `removeStale` so each use adds a separate effect.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-all-are-one-design.md`; builds on #1744 (gated self abilities) and #1588 (which left it out).

## Global Constraints

- The pin: name "All Are One", actor "Warden of Oceans and Rivers" (`howl-of-the-wild-bestiary/warden-of-oceans-and-rivers.json`), `descriptionHash` **`00cdcc562b0e1c`** (read by the planner with `descriptionHash`). Pack facts: item type `action`, `actionType` action, **`actions.value` 1**, `frequency { max: 1, per: "turn" }`, no rules, no @UUID link in the text (so the module's own parser does not model it). Entry key `gated-self|all-are-one`, `abilitySlug: "all-are-one"`, `cost` 1, `heldBy: ["Warden of Oceans and Rivers"]`, `gate: { kind: "none" }`, `effectUuid: "Compendium.pf2e.bestiary-effects.Item.Rs64h4dLbYVWvFJe"`, `stacks: { max: 3 }`, the `fixture { name, cost, descriptionHash }` the validator requires, and a `reviewer` note.
- **The system already implements the numbers** (read by the planner): `Effect: All Are One` (`bestiary-effects/effect-all-are-one.json`, duration 1 minute, `expiry: "turn-start"`) carries a `RollOption { option: "all-are-one", count: true }` and `ActiveEffectLike add flags.system.bioluminescentMaelstrom.radius +10`; the warden's own `Tentacle` melee item carries `ItemAlteration` rules adding the `reach-40` / `reach-50` / `reach-60` trait predicated on the counted roll option (`all-are-one:1`, `all-are-one:2`, `all-are-one` >= 3), and the passive Bioluminescent Maelstrom `Aura` reads `flags.system.bioluminescentMaelstrom.radius` (base 30). So creating **one effect instance per use** is the whole implementation: the system counts instances (`count: true`), widens the tentacle reach and writes the aura radius flag. The module adds no reach or radius code.
- **Deviation from the spec, reported:** the spec asked for one effect with a stack count that refreshes to one minute on each use. The system's own model is one effect per use, each lasting its own 1 minute (`count: true` counts instances), which matches the pack text "for 1 minute" per use and is what the Tentacle's alterations read. The plan follows the system; a stack therefore drops off when its own minute ends rather than all stacks refreshing together. Nothing else in the spec changes: cap 3 stacks (not offered at 3), 10 ft of reach and 10 ft of radius per stack.
- Reach read by the AI: `npcMeleeReachFeet(actor)` (`dungeon-combat.mjs` ~9093) reads `reach-N` from each prepared melee item's `system.traits.value`, and `ItemAlteration` traits are applied at prepare, so the widened reach is read at once with no module change. Task 2's live gate confirms it.
- Area: the aura itself is #2545. Until then the radius flag is written by the system and nothing reads it; the card says "the Bioluminescent Maelstrom aura is not modelled yet".
- Once per turn: the item's `frequency.per` is `"turn"`; as with Wallow (`"round"`), the use counter is not restored for a per-turn item, so `gatedSelfCandidate` must not refuse at `uses <= 0` for `per === "turn"` either and the once-per-turn limit is the module's recharge flag (`isAbilityRecharged`) plus `frequency.max 1`.
- The card names the stack count reached, the added reach (10 ft x stacks) and the added aura radius (10 ft x stacks).
- Left out: the aura (#2545).
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2266, stays open"; the ticket goes to `verification` after merge. The gated table's `fixture`, schema (`data/schema/npc-gated-self-abilities.schema.json`) and the coverage audit change with the entry and the new field.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers and pf2e 8.7.2. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the item | `actionType.value: "action"`, `actions.value: 1`, `frequency { max: 1, per: "turn" }` | prepared action item; `system.frequency` `{ value, max, per }` with a Number `value` (not restored by the module for `per: "turn"`) |
| the effect | `Rs64h4dLbYVWvFJe`: `system.duration { value: 1, unit: "minutes", expiry: "turn-start" }`, rules `RollOption { option: "all-are-one", count: true }` and `ActiveEffectLike` | an effect item on the warden; its source is `effect.sourceId ?? effect._stats?.compendiumSource ?? effect.flags?.core?.sourceId` (`linkedEffectSourceOf`, `scripts/linked-effect.mjs`); one effect per use |
| the count | n/a | the system derives roll options `all-are-one:1`, `all-are-one:2` and `all-are-one` (numeric >= 3) from the number of live instances, so the stack count in the module is `actor.itemTypes.effect.filter(linked).length` |
| tentacle reach | `Tentacle` melee `system.traits.value` ['agile','magical','unarmed'] plus `ItemAlteration` rules | the prepared melee item's `system.traits.value` contains `reach-40`/`reach-50`/`reach-60` after the effect exists; `npcMeleeReachFeet` reads it |
| aura radius | `flags.system.bioluminescentMaelstrom.radius` base 30 via `ActiveEffectLike override` | `actor.flags.system.bioluminescentMaelstrom.radius` (a Number, 30 + 10 per stack), read in the card from the actor, not computed |

Type branches: 0, 1, 2 and 3 live instances; an instance from another source with the same name; the use counter 0 vs the recharge flag spent; a table entry with and without `stacks`. Each is in the tests, with the live effect shape (source id keys) beside the compendium shape.

## Review Focus

- At 3 live stacks the ability is not offered; at 0, 1 and 2 it is (Task 1).
- Each use adds exactly one effect and never removes the others (Task 2).
- Once per turn: a second use the same turn is refused; the next turn it is offered again (Task 1).
- The widened reach is read by the AI's range check and the aura radius flag is written, with no module reach code (Task 2 live gate).
- Other gated entries (Swig, Wallow, Jury-Rig) are unchanged: `removeStale` still runs for them (Task 2).

## Planner findings

- **The pack models this natively** (see Global Constraints): the work is an offer cap and an "add, don't replace" apply, not new reach or aura code. The spec's "AdjustStrike or npcMeleeReachFeet" question is answered: neither is needed; the system's `ItemAlteration` on the Tentacle plus the existing `npcMeleeReachFeet` read of prepared `reach-N` traits already works.
- **Stacks are independent minutes** (see the deviation above), which is the system's model.
- **The gated table needs one optional field** (`stacks: { max }`), validated like the other optional fields (positive integer, needs `effectUuid`).
- **`per: "turn"` is new to this path:** only `"round"` is exempt from the `uses <= 0` refusal today.

---

### Task 1: The table field, the entry and the offering

**Files:**
- Modify: `scripts/npc-gated-self.mjs` (`stacks` in the allowed fields and validation, `LEFT_OUT` unaffected), `data/npc-gated-self-abilities.json` (the entry), `data/schema/npc-gated-self-abilities.schema.json`, `scripts/dungeon-combat.mjs` (`gatedSelfCandidate`: the stacks cap and the `per: "turn"` exemption)
- Test: `tests/npc-gated-self.test.mjs`, `tests/dungeon-combat-gated-self.test.mjs`

**Interfaces:**
- Produces: the `stacks: { max }` entry field (`validateGatedTable` accepts a positive-integer `max` with an `effectUuid`, rejects other shapes); `gatedSelfCandidate` returns null when the number of the actor's effects whose `linkedEffectSourceOf` equals the entry's `effectUuid` is `>= stacks.max`; `liveStacks(actor, effectUuid) => number` (pure, in `scripts/npc-gated-self.mjs`).

- [x] **Step 1 (live gate, worker, read-only):** on the live world print the Warden's item `system.frequency`, its `Tentacle` melee `system.traits.value`, and `actor.flags.system.bioluminescentMaelstrom`; record on the ticket.
- [x] **Step 2: Write the failing tests:** the table accepts the new entry and `stacks`, rejects `stacks` without `effectUuid` and a non-positive `max`; `liveStacks` counts effects by source id (a same-named effect from another source does not count); the entry is offered at 0, 1 and 2 stacks and not at 3; a second use the same turn is refused by the recharge flag and offered the next turn; `per: "turn"` with `frequency.value` 0 is still offered when recharged; a changed description hash disables the entry; Swig, Wallow and Jury-Rig behave as before. Fixtures carry live-shaped effects (`_stats.compendiumSource`, `flags.core.sourceId`, `sourceId`) and the compendium shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-gated-self.test.mjs tests/dungeon-combat-gated-self.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2266): All Are One gated entry with a stack cap`.

---

### Task 2: Apply without removing, the card, architecture and version

**Files:**
- Modify: `scripts/npc-gated-self-apply.mjs` (skip `removeStale` when the entry has `stacks`; the card text), `scripts/dungeon-combat.mjs` (`removeStale` dep unchanged; pass the entry), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/npc-gated-self-apply.test.mjs`, `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `applyGatedSelf` for a `stacks` entry creates one more effect without calling `removeStale`, and returns the text "All Are One: stack N of 3 (tentacle reach +<10N> ft, Bioluminescent Maelstrom radius +<10N> ft; the aura is not modelled yet)" where N is the live count after creation.

- [ ] **Step 1 (live gate, worker, read-only, then one scratch use with the owner's agreement):** with the Warden in a scratch combat, use All Are One once and print the Tentacle's `system.traits.value` (expect `reach-40`), `actor.flags.system.bioluminescentMaelstrom.radius` (expect 40) and `npcMeleeReachFeet(actor)` (expect 40); then a second use (expect 50, 50); record on the ticket. If the ability's reach is not read, report it to the planner before changing code.
- [x] **Step 2: Write the failing tests:** a first use creates one effect and does not call `removeStale`; a second use adds a second effect and keeps the first; the card text states stack 1/2/3 with 10/20/30 ft; at 3 stacks `gatedSelfCandidate` offers nothing; Wallow's and Jury-Rig's apply still call `removeStale`; a failed effect creation spends nothing and returns the manual-note line.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-gated-self.test.mjs tests/npc-gated-self-apply.test.mjs tests/dungeon-combat-gated-self.test.mjs tests/dungeon-combat-gated-terrain.test.mjs`; PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2266): All Are One (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2266, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Warden uses All Are One three times over three turns: its Tentacle's reach reads 40, 50 and 60 ft, the AI's range check uses it, the aura radius flag reads 40/50/60, the fourth use is not offered, and each effect ends after its own minute.
- **Owner-review points:** (1) the stacks are independent one-minute effects (the system's model), not one refreshing effect as the spec described; (2) the area half is inert until #2545 reads the radius flag; (3) the reach half works only if the live gate confirms `npcMeleeReachFeet` reads the alteration (expected).
