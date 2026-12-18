# Channel Elements After an Overflow Impulse Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An AI kineticist whose kinetic aura is down is offered Channel Elements when doing so unlocks a shaped impulse (Clear as Air today, Walk Through the Conflagration once #2168 is built); the overflow trait is modelled: one overflow impulse per round, and the aura deactivates after one.

**Architecture:** Three small steps in the order the ticket gives. (1) A new `scripts/kinetic-overflow.mjs` holds the once-per-round flag and the aura deactivation. (2) A new `scripts/kinetic-aura-unlock.mjs` holds a registry of "would this shaped impulse be usable if the aura were up" probes; `computeKineticAuraEntries` (`dungeon-combat.mjs` ~5505) concatenates the registry's result with its existing `assumeAura` probe, so the unlock check counts the shapes `computeTargetedActionVocabularyEntries` skips (`conditionSelf`, `spellEffectSelf`, `conflagration`, ~5579). (3) One call-through line after an executed action (beside `afterHostileActionForClearAsAir`, ~16576) calls `afterOverflowImpulse`, which reads the impulse item's own traits, records the round and deletes the aura effect. Channel Elements itself (`kineticAuraEntry` `kinetic-state.mjs` ~261, `executeKineticAuraFeat` `combat-leaves-2.mjs` ~3306, `auraChannelRound`) is unchanged. `dungeon-combat.mjs` gets call-through lines only (#2388).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** none (the dispatcher waived it; the ticket body is the design). Rules: AoN Overflow trait, Rage of Elements pg. 15, quoted on #2915. Refs #2915, #2167, #2168.

## Global Constraints

- **Pack text (overflow trait, as quoted on the ticket):** "When you use an impulse that has the overflow trait, your kinetic aura deactivates until you revitalize it (typically with Channel Elements)." "You can use only one overflow impulse per round, even if you reactivate your kinetic gate." While the aura is off a kineticist cannot use new impulses but can Sustain, and aura-linked stance impulses end. The worker prints the exact trait text from the world (Task 1 Step 1) and pastes it on the ticket; if it differs from the ticket's quote, stop and tell the dispatcher.
- **Pack check (8.7.2):** the `overflow` trait is on Clear as Air (`feats/class/kineticist/level-6/clear-as-air.json`, traits `air, illusion, impulse, kineticist, overflow, primal`) and on Lava Leap, Calcifying Sand, Torrent in the Blood, Rising Hurricane, Wooden Palisade, Jagged Berms, Driving Rain, Scrap Barricade, Weight of Stone, Ash Strider, Hedge Maze, Glacial Prison, Architect of Flame, Witchwood Seed and Rouse the Forest's Fury. Only Clear as Air is allowlisted on `main` today (`feat-action-allowlist.mjs` ~51); the rule is applied by trait, not by name, so every later overflow impulse gets it for free.
- **Overflow is read from the impulse item, not the candidate.** `featGatingTraits` (`combat-leaves.mjs` ~1689) keeps only `FEAT_TURN_GATING_TRAITS`, so a candidate's `traits` need not carry `overflow`. The check is `findFeatItem(actor, candidate.itemId)?.system?.traits?.value?.includes("overflow")` (an Array in compendium and live data).
- **The flag:** `flags.pf2e-dungeon-crawl.overflowRound` (integer, the combat round an overflow impulse last ran), written like `auraChannelRound` (`kinetic-state.mjs` ~282-296): never throws, true when written. One overflow impulse per round; reactivating the aura (Channel Elements) does not reset it.
- **Deactivation:** delete the actor's embedded `effect` item with slug `effect-kinetic-aura` (`KINETIC_SLUGS.auraEffect`, `kinetic-state.mjs` ~46). `kineticState(actor).auraActive` then reads false (it checks the effect item and the roll option `self:effect:kinetic-aura`). The record and the deactivation happen only when the impulse was performed (`executionResult.performed === true`).
- **Restored next turn:** nothing new restores the aura. Channel Elements is offered again by Task 2's unlock check at the kineticist's next turn (a later `combat.round`, so `auraChannelRound` no longer blocks it), and an overflow impulse needs `overflowRound !== current round`.
- **Aura-linked stance impulses end** when the aura goes: none is allowlisted today. Task 3 adds a test that fails with a clear message if a stance impulse is ever allowlisted without an end-on-deactivation rule (it reads the allowlist for impulses whose item traits include `stance`).
- **Sustain stays possible with the aura down.** Task 3 has a test that a Clear as Air Sustain candidate (#2490, if built) is still built when `auraActive` is false; if #2490's Task 2 is not merged, the test is skipped with a note on the ticket.
- **RAW silent points (the planner's reading, owner-review):** Channel Elements has no per-round limit in the pack text; the module's existing once-per-round `auraChannelRound` stays as is (not changed here). An overflow impulse cast on a turn after Channel Elements in the same round is allowed once.
- New code goes outside `scripts/dungeon-combat.mjs` (#2388). Runtime change (`scripts/`): world reload after the update, no restart. Agents do not bump `module.json` (#2386). Refs #2915, stays open; after the last task merges the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| impulse `system.traits.value` | Array of strings incl. `overflow` | Array (pf2e 8.7.2 `ItemTraits.value`); Task 1 Step 1 prints it from a live kineticist's Clear as Air |
| aura effect item | `Effect: Kinetic Aura`, slug `effect-kinetic-aura` | an embedded item in `actor.itemTypes.effect`; `kineticState` reads `bySlug.has(...)` and `actor.rollOptions.all["self:effect:kinetic-aura"]`; Step 1 prints both before and after a manual delete |
| `auraActive` | derived | `kineticState(actor).auraActive`; derived from the item and the roll option, so it flips only after the delete resolves and rollOptions re-derive (the test awaits the delete) |
| `overflowRound`, `auraChannelRound` | n/a | module flags read through `actor.getFlag` with the `actor.flags[MODULE_ID]` fallback (the existing pattern) |
| `combat.round` | n/a | integer on the live Combat |
| impulse item lookup | n/a | `findFeatItem(actor, itemId)` over the live `actor.items` collection |

Type branches: aura up versus down; overflow versus non-overflow impulse; same round versus next round; performed versus not performed; shaped impulse that is usable versus not (element, action count, requirement text).

## Review Focus

- An AI kineticist with the aura down and Clear as Air available is offered Channel Elements; with nothing to unlock it is not (Task 2).
- An overflow impulse used once blocks a second overflow impulse the same round, even after Channel Elements brings the aura back (Task 1, Task 2).
- A non-overflow impulse never deactivates the aura or writes the flag (Task 3).
- An impulse that was not performed (failed effect creation) neither records nor deactivates (Task 3).
- The aura is back via Channel Elements at the kineticist's next turn and the loop does not spin (Channel Elements then the overflow impulse then deactivate) more than once per round (Task 3).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's wiring test builds a live-shaped kineticist (Clear as Air, Kinetic Aura effect, Channel Elements), runs the real candidate execution seam with a Clear as Air candidate, then calls `computeKineticAuraEntries` for round N (empty: Clear as Air is blocked by the overflow gate) and round N+1 (one Channel Elements entry); it must **fail** while `afterOverflowImpulse` or the unlock registry is not wired.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** not deleting the aura (Task 3 deactivation test); not writing `overflowRound` (Task 1 test and Task 3 same-round test); dropping the registry concat in `computeKineticAuraEntries` (Task 2 test); deriving overflow from the candidate's `traits` instead of the item (Task 3 test with a candidate whose traits are `[]`).

---

### Task 1: The overflow flag and the deactivation

**Files:**
- Create: `scripts/kinetic-overflow.mjs`
- Test: `tests/kinetic-overflow.test.mjs`

**Interfaces:**
- Consumes: `KINETIC_SLUGS` and `kineticState` (`kinetic-state.mjs`), `MODULE_ID`.
- Produces: `isOverflowImpulseItem(item) -> boolean`; `overflowRoundOf(actor) -> integer | null`; `overflowAvailable(actor, round) -> boolean` (true when `overflowRound !== round`); `markOverflowUsed(actor, round) -> Promise<boolean>`; `deactivateKineticAura(actor) -> Promise<boolean>` (true when an aura effect was deleted); `afterOverflowImpulse(actor, candidate, executionResult, { combat }) -> Promise<{ overflow: boolean, deactivated: boolean }>` (never throws; Task 3 wires it).

- [ ] **Step 1 (live gate, worker, read-only):** on a live kineticist print Clear as Air's `system.traits.value`, `actor.itemTypes.effect` slugs, `actor.rollOptions.all["self:effect:kinetic-aura"]`; paste the trait text from the world on the ticket. Note on #2915.
- [ ] **Step 2: Write the failing tests** in `tests/kinetic-overflow.test.mjs`, each with a compendium-shaped fixture and a live-shaped one (embedded effect in `itemTypes.effect`, flags through `getFlag`/`setFlag` stubs): `isOverflowImpulseItem` true for traits with `overflow`, false without, false for a missing item; `overflowAvailable` is true with no flag, false when the flag equals the round, true when it is an earlier round; `markOverflowUsed` writes the round and returns false for a non-integer round or a throwing `setFlag`; `deactivateKineticAura` deletes the `effect-kinetic-aura` item and returns false when none is present or the delete throws; `afterOverflowImpulse` with `{ performed: true }` and an overflow item marks and deactivates, with `{ performed: false }` does nothing, with a non-overflow item does nothing. Run `npx vitest run tests/kinetic-overflow.test.mjs`: FAIL.
- [ ] **Step 3: Implement `scripts/kinetic-overflow.mjs`** with the signatures above. `afterOverflowImpulse` resolves the item with `findFeatItem(actor, candidate?.itemId)` from `combat-primitives.mjs` (not the candidate's `traits`), writes the flag first, then deletes the aura effect (a failed delete still leaves the flag written, and returns `deactivated: false`).
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/kinetic-overflow.test.mjs`: PASS.
- [ ] **Step 5: Commit** (`#2915: overflow flag and aura deactivation`).

### Task 2: Channel Elements counts the shaped impulses

**Files:**
- Create: `scripts/kinetic-aura-unlock.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`computeKineticAuraEntries` ~5505: concatenate `shapedUnlocks(actor, turnState)` with the existing filtered list; **call-through only**), `scripts/clear-as-air-feat.mjs` (`clearAsAirNow` ~34 and `computeClearAsAirEntries` ~44 take `{ assumeAura = false } = {}` and pass it to `kineticImpulseRequirementsHold(actor, descriptor, { assumeAura })`; `clearAsAirNow` also returns null when the item is an overflow impulse and `!overflowAvailable(actor, round)`)
- Test: `tests/kinetic-aura-unlock.test.mjs` (new), `tests/clear-as-air-feat.test.mjs` if present (`ls tests | grep -i clear-as-air`, run unchanged apart from the new cases)

**Interfaces:**
- Consumes: Task 1's `overflowAvailable`; `computeClearAsAirEntries`.
- Produces: `registerShapedUnlock(probe)` where `probe(actor, turnState) -> Array<{ requires: [{ type: "auraActive" }], ... }>` (the same entry shape the existing filter looks for); `shapedUnlocks(actor, turnState) -> Array` (concatenates every registered probe, a throwing probe is skipped with a warning); the module registers the Clear as Air probe (`computeClearAsAirEntries(actor, turnState, { assumeAura: true })` with each entry given `requires: [{ type: "auraActive" }]`). **#2168's executor registers its conflagration probe the same way when it is built** (note on #2168).

- [ ] **Step 1: Write the failing tests:** (a) a kineticist fixture with the aura down, Clear as Air in `itemTypes.feat`, `actionsRemaining` 3: `computeKineticAuraEntries(actor, [], { actionsRemaining: 3 })` returns one entry (Channel Elements). Verify the baseline today returns `[]`, the "probe with the real item" the ticket reports. (b) Same with `actionsRemaining` 1: Channel Elements costs 1, leaving 0, and Clear as Air costs 2, so `[]`. (c) Overflow already used this round (`overflowRound` equals the round): `[]`. (d) Aura already up: `[]` (the existing guard). (e) Not an air kineticist: `[]` (the element requirement). (f) a throwing probe is skipped and the rest are kept. Use a live-shaped fixture (aura effect absent from `itemTypes.effect`, roll options without `self:effect:kinetic-aura`) and one compendium-shaped item. Run `npx vitest run tests/kinetic-aura-unlock.test.mjs`: FAIL.
- [ ] **Step 2: Implement** the registry module, the `assumeAura` parameter on the two Clear as Air functions, the overflow gate in `clearAsAirNow`, and the one-line concat in `computeKineticAuraEntries`. The existing `.filter((e) => e.requires?.some(...))` stays and the concat is added after it, before `kineticAuraEntry(actor, unlocked, ...)`.
- [ ] **Step 3: Run to verify they pass,** with the neighbours `npx vitest run tests/kinetic-aura-unlock.test.mjs tests/kinetic-state.test.mjs tests/kinetic-requires.test.mjs` (unchanged): PASS.
- [ ] **Step 4: Commit** (`#2915: Channel Elements counts shaped impulses`).

### Task 3: Deactivate after an overflow impulse, and the wiring

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (one line beside `afterHostileActionForClearAsAir`, ~16576, **call-through only** and not inside the `hostileIds.length` condition, since Clear as Air is not hostile: `await afterOverflowImpulse(combatant.actor, candidate, executionResult, { combat }); // #2915`; plus the import)
- Test: `tests/kinetic-overflow-wiring.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's `afterOverflowImpulse`; Task 2's `computeKineticAuraEntries`.
- Produces: nothing new.

- [ ] **Step 1: Write the failing wiring test:** a live-shaped kineticist (air, Clear as Air with `overflow` in its traits, `effect-kinetic-aura` item, Channel Elements action) and a stubbed executor result `{ performed: true }`: run the seam helper (the function that holds the new line; the test calls the real exported seam, not a copy) with a Clear as Air candidate whose `traits` is `[]`. Expect the aura effect deleted, `overflowRound` equal to the round, and `kineticState(actor).auraActive` false. Round N: `computeKineticAuraEntries` after the action offers Channel Elements only if something else unlocks (Clear as Air is blocked by the overflow gate, so `[]`). Round N+1: Channel Elements is offered (Clear as Air unlocked), and after `executeKineticAuraFeat` runs the aura is up again and a Clear as Air entry from `computeClearAsAirEntries` is offered. Also: a non-overflow impulse (traits without `overflow`) changes nothing; `{ performed: false }` changes nothing; a Clear as Air Sustain candidate is still built with the aura down (skipped with a note if #2490 is not merged); the allowlist stance guard from Global Constraints. Run `npx vitest run tests/kinetic-overflow-wiring.test.mjs`: FAIL.
- [ ] **Step 2: Add the import and the one line.**
- [ ] **Step 3: Run to verify they pass:** `npx vitest run tests/kinetic-overflow-wiring.test.mjs tests/kinetic-overflow.test.mjs tests/kinetic-aura-unlock.test.mjs`: PASS.
- [ ] **Step 4: Mutations,** run once by hand and noted on the ticket (list above).
- [ ] **Step 5: Architecture:** run the `update-architecture-docs` skill (two new `scripts/` files and a new import in `dungeon-combat.mjs`); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a kineticist (air, level 6+) at the aura-up state uses Clear as Air; check the aura effect is gone, Channel Elements is offered at the next turn and used, and a second overflow impulse the same round is refused. Note results on the ticket.
- [ ] **Step 7: Commit** (`#2915: deactivate the aura after an overflow impulse`).

---

## Gate

- **Architecture impact:** two new `scripts/` files and a new import edge from `dungeon-combat.mjs`; Task 3 Step 5 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6.
- **Owner-review points:** (1) the interim deviation on #2167 and #2168 (aura stays up, no limit) is the owner's to approve; this plan removes it once built; (2) the planner's reading that Channel Elements has no per-round limit in the text and keeps the module's existing one; (3) the dispatcher waived the spec, with no owner waiver on the ticket: the dispatcher decides whether that stands. No table rows, so no row approval.
- **Ordering:** Task 1 can run any time. Task 2 needs #2167 (merged, `clear-as-air-feat.mjs` is on `main`); Task 3 follows Task 2. #2168 (Walk Through the Conflagration, PR #2914 open) registers its probe through Task 2's registry after both land: it can merge first, with the conflagration probe added by whichever merges second. `dungeon-combat.mjs` seams overlap other open plans: run one at a time.
