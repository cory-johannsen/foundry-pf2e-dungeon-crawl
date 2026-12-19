# Until-Healed Gnaw and Shadow's Displeasure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (A) The AI uses the Bergworm's and Bergworm Tyrant's Gnaw against a creature grabbed by its jaws Strike, and a creature that takes cold damage from it is Clumsy 1 until it receives any healing. (B) The four Unshadowed creatures with Shadow's Displeasure (Anchor Root, Haibram, Koride, Okoro) carry Clumsy and Stupefied by their own HP tier, and fall Unconscious below 50 HP, recomputed on every HP change.

**Architecture:** Part A reuses #2367's `until-healed.mjs` (`applyUntilHealed`, the HP-rise removal hooks) generalised from Drained to any condition slug, and the grab-save table and executor family (`npc-grab-save.mjs`, `npc-blood-drain-apply.mjs`) with one new ability kind `gnaw` and one new requirement `heldGrabbedByLimb`. Part B is a new pure module `scripts/hp-tier-effect.mjs` (tier from HP, the module-flagged effect, reconcile) with its own reviewed table `data/npc-hp-tier-effects.json` and an `updateActor` hook beside the until-healed pair. `dungeon-combat.mjs` gets call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-until-healed-gnaw-and-displeasure-design.md`. Refs #2730, #2367, #2023, #1574.

## Global Constraints

- **Gnaw pack text (8.7.2, 1 action), quoted, and the plain-text `descriptionHash` of each (printed by the planner; the worker re-prints them in Task 2 Step 1):** Bergworm `05887b899e2313` and Bergworm Tyrant `017c44312c358b`: "Requirements The bergworm has a creature Grabbed from its jaws Strike. Effect The bergworm gnaws on the target creature, burrowing through its flesh and freezing its skin. This deals 1d10 piercing damage and 1d6 cold damage [Tyrant: 1d8 cold]. A creature that takes cold damage in this way is Clumsy 1 until it receives any kind or amount of healing." No saving throw. (The same name on the Gluttonous Geode, Owlbear, Razorbones, Tanglebones and Lagofir is a different text and stays out.)
- **Shadow's Displeasure pack text (passive, `actions` null), quoted; hashes:** Anchor Root `092cc0210f0a07`, Okoro `15ba8b13027b42`, Koride `161268f8ad0317`, Haibram `18346b8c8e79f1`: "When <name> has fewer than 150 Hit Points, <pronoun> shadow pulls at <pronoun> essence to show the Vesicant Egg's displeasure. <She> looks pained and confused, and <she> becomes Clumsy 1 and Stupefied 1 until healed to 150 Hit Points or more. These conditions increase to 2 when below 100 Hit Points. When below 50 Hit Points, <she> falls Unconscious." **Unshadowed Mariama (`084a6ea3c2a3b5`) has a shorter text (no Clumsy or Stupefied, only Unconscious below 50) and is NOT one of the four: it gets no entry (spec lists four; an owner-review point).** Haibram's text names "Haibam" (a pack typo); the entry is pinned by hash so the typo is irrelevant.
- **Reviewed tables:** (A) two new entries in `data/npc-grab-save-abilities.json` with `ability: "gnaw"`, `requires: "heldGrabbedByLimb"`, `limb: "jaws"`, `damage: [{ formula: "1d10", type: "piercing" }, { formula: "1d6" | "1d8", type: "cold" }]`, `untilHealed: { slug: "clumsy", value: 1, whenDamageType: "cold" }`, no `save`; `validateGrabSaveTable` (`npc-grab-save.mjs` ~40) accepts the shape only for `gnaw` and rejects it elsewhere (as `bloodDrain` fields are fenced, ~130-145). (B) `data/npc-hp-tier-effects.json`, a new reviewed table, four entries `{ key: "hp-tier|<slug>", name: "Shadow's Displeasure", descriptionHash, tiers: [{ below: 150, clumsy: 1, stupefied: 1 }, { below: 100, clumsy: 2, stupefied: 2 }, { below: 50, clumsy: 2, stupefied: 2, unconscious: true }], reviewer, fixture: { name, descriptionHash } }`; the validator requires exactly those three tiers in descending order and nothing else, so the thresholds are the reviewed ones. The table pattern, validator, load/get/set and matcher follow `npc-drain.mjs` (`drainEntryFor` ~146).
- **Part A rules (spec A):** offered only against a creature **this bergworm holds Grabbed with a jaws Strike** (`currentGrabTargets(combat, user)` live records, `record.limb === "jaws"`, the target still carrying `grabbed`); no save; damage through the normal damage path, **each damage part applied as its own roll so the cold part's dealt damage is read separately** (piercing first, then cold; the planner's reading of "takes cold damage in this way", an owner-review point: two damage messages instead of one); Clumsy 1 applies only if the cold roll's dealt damage after immunity and resistance is above 0; it is a module `untilHealed` effect (`conditionSlug: "clumsy"`, value 1) ended by any HP rise, temp HP never; a second Gnaw does not raise it (`applyUntilHealed` already returns `"present"`; the check is per source and condition slug); another source's Clumsy is untouched.
- **Part B rules (spec B):** tier by HP value: 150 or more none; 100-149 Clumsy 1 and Stupefied 1; 50-99 Clumsy 2 and Stupefied 2; below 50 Clumsy 2, Stupefied 2 and Unconscious. One module-flagged effect item per creature (`flags.pf2e-dungeon-crawl.hpTier = { entryKey }`) granting the conditions in memory (`GrantItem` with `inMemoryOnly` and `badge-value`, the `untilHealedEffect` pattern); reconciled on every HP value change by `updateActor` (active GM): create, update in place when the tier changes, delete at 150 or more; Unconscious is removed when HP rises to 50 or more (the text states no other recovery; owner-review). Another source's Clumsy, Stupefied or Unconscious is never touched (only flagged effects are written or deleted). Temp HP never counts: the tier reads `system.attributes.hp.value`. A creature's initial state is reconciled when its combatant is created and when its HP changes.
- **Live data shapes** are in the table below. Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). New code goes outside `dungeon-combat.mjs` (#2388): call-through lines only. Refs #2730, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| NPC ability item | `type: "action"` (Gnaw, `actions.value` 1); Displeasure `actions.value` null, `actionType` passive | the same on a live Bergworm and Unshadowed Okoro; Task 2 Step 1 and Task 3 Step 1 print `descriptionHash(renderPlain(html))` and the cost |
| grab record | n/a | `currentGrabTargets(combat, grabber)` returns `{ record, target }`; `record.limb` the strike slug the grab was made with (`storeGrab`, `dungeon-strike-riders.mjs` ~452); Step 1 prints a live record for a bergworm's jaws grab to confirm the limb is `"jaws"` |
| actor HP | `system.attributes.hp` `{ value, max, temp }` | live `actor.system.attributes.hp.value` number; changes arrive as `changes.system.attributes.hp.value` in `updateActor` |
| damage dealt | n/a | `deps.applyDamage(roll, target, { multiplier })` returns `{ dealt }` (the #2367 shape, `dungeon-combat.mjs` ~13426); a resisted or immune part gives 0 |
| module effect | n/a | embedded `effect` item with `flags[MODULE_ID]`, `GrantItem` `inMemoryOnly` with `badge-value` alteration (`untilHealedEffect`); Task 1 confirms Clumsy shows as a granted in-memory condition on a live actor |

Type branches: Gnaw offered with a jaws grab, a claws grab, a grab by another creature, a restrained-only creature; cold dealt, resisted to 0, immune; Displeasure at 150, 149, 100, 99, 50, 49, 0 and rising and falling across tiers; a creature with another source's Clumsy.

## Review Focus

- Gnaw is never offered against a creature grabbed by anything but this bergworm's jaws (Task 2).
- Cold fully resisted or immune applies no Clumsy; a second Gnaw does not raise it (Task 2).
- A heal of 1 ends Clumsy; temp HP do not (Task 1: existing hook, generalised).
- 149, 99 and 49 land in the right tier; 150 removes everything; moving between tiers updates in place (Task 3).
- Other sources' Clumsy, Stupefied and Unconscious are untouched, and Mariama gets nothing (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 4's wiring test loads the real tables, builds a live-shaped bergworm with a jaws grab and Okoro with HP changes, and runs the real candidate builder, executor seam and `updateActor` handler; it must **fail** while the table entries, the `gnaw` dispatch or the tier hook is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** offering Gnaw for a claws grab (Task 2); applying Clumsy when the cold dealt is 0 (Task 2); `<=` instead of `<` at a threshold (Task 3); deleting unflagged effects at 150 (Task 3); changing a pinned hash (Tasks 2 and 3).

---

### Task 1: Until-healed for any condition

**Files:**
- Modify: `scripts/until-healed.mjs` (`untilHealedEffect` ~39: name, description text and `slug` derive from `conditionSlug` (`effect-<slug>-until-healed`; Drained keeps its current text and slug exactly); `alreadyDrainedBy(combatant, target, conditionSlug = "drained")` and `applyUntilHealed(target, { source, value, conditionSlug = "drained" })` match on the flag's `conditionSlug` too, so a bergworm's Clumsy never blocks nor is blocked by its Drained)
- Test: `tests/until-healed-condition.test.mjs`; regression `tests/until-healed.test.mjs`, `tests/npc-blood-drain-apply.test.mjs`, `tests/npc-blood-drain-wiring.test.mjs` unchanged

**Interfaces:**
- Produces: the three signatures above; `untilHealedOn(actor, source, conditionSlug?)` with an optional third filter.

- [x] **Step 1: Write the failing tests** (live-shaped actor with `itemTypes.effect` and the compendium-shaped item list): a Clumsy 1 effect has the flag `{ conditionSlug: "clumsy", value: 1 }` and a `GrantItem` of the Clumsy condition; the Drained effect source is byte-identical to today's (regression, deep-equal against a stored copy); applying Clumsy twice from one source gives `"present"`; Clumsy and Drained from the same source coexist; a different source's Clumsy does not block; the existing HP-rise handler removes the Clumsy effect on a rise of 1 and not on a temp HP change. FAIL.
- [x] **Step 2: Implement.**
- [x] **Step 3: Run:** `npx vitest run tests/until-healed-condition.test.mjs tests/until-healed.test.mjs tests/npc-blood-drain-apply.test.mjs tests/npc-blood-drain-wiring.test.mjs`. PASS.
- [x] **Step 4: Commit** (`#2730: until-healed for any condition`).

### Task 2: Gnaw

**Files:**
- Modify: `scripts/npc-grab-save.mjs` (`ABILITIES` + `gnaw`, `REQUIRES` + `heldGrabbedByLimb`, the `limb`, `damage` list and `untilHealed.slug`/`whenDamageType` fields and their fences in `entryProblems`; the candidate builder ~253-300 honours `heldGrabbedByLimb` through `currentGrabTargets` and `record.limb`), `data/npc-grab-save-abilities.json` (two entries), `scripts/dungeon-combat.mjs` (**call-through only:** the blood-drain/grab-save execute branch ~13426-13455 routes `entry.ability === "gnaw"` to `applyGnaw(ctx, gnawDeps)`; `gnawDeps` is built from the existing deps of that branch)
- Create: `scripts/npc-gnaw-apply.mjs` (`applyGnaw`)
- Test: `tests/npc-gnaw-table.test.mjs`, `tests/npc-gnaw-apply.test.mjs`, fixture `tests/fixtures/npc-gnaw-8.7.2.json` (the Bergworm and Tyrant items from the pack)

**Interfaces:**
- Consumes: Task 1's `applyUntilHealed(target, { source, value, conditionSlug })`; the existing `deps.rollDamage(formula, type)`, `deps.applyDamage(roll, target, { multiplier }) -> { dealt }`.
- Produces: `applyGnaw(ctx, deps) -> Promise<{ performed, text?, tone?, gmNote? }>` (ctx `{ combatant, item, entry, target }`; deps adds `applyUntilHealed(target, { value, conditionSlug })`): rolls and applies each damage part in order; Clumsy only when the part of type `entry.untilHealed.whenDamageType` dealt more than 0; reports `"present"` as "already Clumsy from <user> (not raised)"; a failing step becomes a GM note and the earlier steps stand; never throws.

- [x] **Step 1 (live gate, worker, read-only):** on a live bergworm print Gnaw's hash (expect `05887b899e2313`; the Tyrant `017c44312c358b`; otherwise stop and tell the dispatcher) and cost, and a live grab record after its jaws Strike grabs a creature: confirm `record.limb` is `"jaws"`; paste on #2730. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests:** table: both entries validate; a `gnaw` entry with a `save`, an `onFail` or `requires` other than `heldGrabbedByLimb` is rejected; a `limb` on another ability is rejected; a changed text drops the entry; candidates: offered for a creature grabbed with `limb: "jaws"` by this user, not for `claws`, not for another grabber, not for a Restrained-only or stale record; apply: piercing then cold applied in order, Clumsy 1 until healed applied when cold dealt 3, **not** when cold dealt 0 (resisted) or the part was immune, not raised on a second Gnaw, a throwing `applyUntilHealed` gives a GM note, a throwing damage step leaves the earlier part standing. FAIL.
- [x] **Step 3: Implement** (validator and builder fields, two table entries with `reviewer` and `fixture`, `applyGnaw`, the dispatch line).
- [x] **Step 4: Run:** `npx vitest run tests/npc-gnaw-table.test.mjs tests/npc-gnaw-apply.test.mjs tests/npc-grab-save-table.test.mjs tests/npc-grab-save-apply.test.mjs tests/npc-blood-drain-table.test.mjs` (`ls tests | grep grab-save`). PASS.
- [x] **Step 5: Commit** (`#2730: Gnaw`).

### Task 3: Shadow's Displeasure

**Files:**
- Create: `scripts/hp-tier-effect.mjs` (`validateHpTierTable`, `loadHpTierTable`, `getHpTierTable`, `setHpTierTable`, `hpTierEntryFor(actor, table)`, `tierFor(entry, hp)`, `hpTierEffect(entry, tier)`, `reconcileHpTier(actor, deps)`, `registerHpTierHooks(hooks, deps)`), `data/npc-hp-tier-effects.json` (four entries)
- Modify: `scripts/module.mjs` (`registerHpTierHooks` through `safeRegister` beside `registerUntilHealedHooks` ~246, and the table load next to the other reviewed-table loads)
- Test: `tests/hp-tier-effect.test.mjs`, `tests/hp-tier-effect-table.test.mjs`, fixture `tests/fixtures/npc-hp-tier-8.7.2.json` (the five Unshadowed items, Mariama included to prove it is excluded)

**Interfaces:**
- Produces: `tierFor(entry, hp) -> { clumsy, stupefied, unconscious } | null` (the first tier, scanning from the lowest `below`, whose `below` is greater than `hp`; null at 150 or more); `reconcileHpTier(actor, deps) -> Promise<"created" | "updated" | "removed" | "unchanged" | "none">` (finds the actor's matching ability item by hash, reads `hp.value`, writes or deletes only the effect flagged `hpTier`); the hook handler runs it on an `updateActor` whose changes include `system.attributes.hp.value`, and on `createCombatant`, active GM only; never throws.

- [x] **Step 1 (live gate, worker, read-only):** on a live Unshadowed Okoro print the item's hash (expect `15ba8b13027b42`; Anchor Root `092cc0210f0a07`, Koride `161268f8ad0317`, Haibram `18346b8c8e79f1`; Mariama `084a6ea3c2a3b5` is out) and, on a throwaway actor if the owner confirms the live write, that an in-memory `GrantItem` of Unconscious from an effect shows as Unconscious (otherwise read the system source and note the gap; if an in-memory Unconscious does not apply, Task 3 applies Unconscious through `actor.toggleCondition("unconscious")` and tracks it in the same flagged effect so it can be removed); paste on #2730. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests** (live-shaped and compendium-shaped actors): the table validator accepts the reviewed three tiers and rejects another threshold, a missing tier, an ascending order, a changed hash and a fixture mismatch; `tierFor` at 150 (null), 149 (1/1), 100 (1/1), 99 (2/2), 50 (2/2), 49 (2/2 and Unconscious), 0; `reconcileHpTier`: 200 to 120 creates the effect, 120 to 80 updates it in place (same item id, values 2/2), 80 to 40 adds Unconscious, 40 to 60 removes Unconscious and keeps 2/2, 60 to 150 deletes the effect; an actor with another source's Clumsy 2 keeps it through every step; temp HP changes do nothing; Mariama's item matches no entry; a changed text drops its entry; the hook ignores changes without an HP value and non-GM clients; `createCombatant` reconciles a creature that starts below 150. FAIL.
- [x] **Step 3: Implement** (the effect source follows `untilHealedEffect`: two or three `GrantItem` rules with `badge-value` alterations; `flags[MODULE_ID].hpTier = { entryKey, tier }`).
- [x] **Step 4: Run:** `npx vitest run tests/hp-tier-effect.test.mjs tests/hp-tier-effect-table.test.mjs tests/until-healed.test.mjs`. PASS.
- [x] **Step 5: Commit** (`#2730: Shadow's Displeasure HP tiers`).

### Task 4: Wiring, architecture and live check

**Files:**
- Modify: `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/until-healed-gnaw-displeasure-wiring.test.mjs`

- [x] **Step 1: Write the failing wiring test** (see Wiring-red): FAIL while any wiring is absent.
- [x] **Step 2: Fix any wiring gap the test finds** (the dispatch line and hook registration were added in Tasks 2 and 3).
- [x] **Step 3: Run:** `npx vitest run tests/until-healed-gnaw-displeasure-wiring.test.mjs tests/npc-gnaw-apply.test.mjs tests/hp-tier-effect.test.mjs tests/until-healed-condition.test.mjs` and the whole-scripts scan guards (the dispatcher's list, one flock-guarded run), `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`. PASS.
- [x] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [x] **Step 5: Architecture:** `update-architecture-docs` (two new `scripts/` files, new imports and a new hook registration); `docs/architecture.md` changes in this PR.
- [x] **Step 6 (live, verification):** a Bergworm grabs a PC with its jaws, then Gnaws: piercing and cold damage cards, the PC is Clumsy 1 until healed; healing 1 HP (not temp HP) removes it; a second Gnaw leaves it at 1; an Unshadowed Okoro damaged to 149, 99 and 49 shows Clumsy 1/Stupefied 1, then 2/2, then Unconscious, and healing back to 150 clears all. Note results on the ticket. (skipped: live gate, left to the ops-verifier)
- [x] **Step 7: Commit** (`#2730: wire Gnaw and Shadow's Displeasure`).

---

## Gate

- **Architecture impact:** two new `scripts/` files, a new reviewed table and an `updateActor` hook; Task 4 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 4 Step 6.
- **Owner-review points:** (1) the six reviewed hashes and the three-tier table are covered by this plan's merge (owner ruling 2026-12-19, relayed by the dispatcher: no separate row approval); (2) Mariama has a different, shorter text and gets no entry (the spec lists four); (3) Gnaw's two damage parts are applied as two rolls so the cold part's damage is known; (4) Unconscious ends when HP rises to 50 or more (the text states no other recovery; spec); (5) the ticket's description of Part B was wrong and the spec corrected it (the real text is the quoted one).
- **Ordering:** Task 1, then 2; Task 3 is independent of 1 and 2 and may run first. `dungeon-combat.mjs` and `module.mjs` seams overlap other open plans (#2162, #2163, #2944): run one at a time.
