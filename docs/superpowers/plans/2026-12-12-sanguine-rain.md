# Sanguine Rain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Vitalia's Sanguine Rain (2 actions, once per day) creates a 15-ft emanation for 1 minute in which every creature is Concealed from every other creature inside it, creatures that benefit from consuming blood have fast healing 10, and a creature with persistent bleed damage cannot end it with a flat check.

**Architecture:** One hash-pinned entry on #1762's zone machinery (`createZone`). Three zone-flag features: `concealsWithin` (read by a new `mutualConcealment` rule folded into `visibilityBetween` through `worseVisibility`, beside #1774's `obscuringVisibility`); a new zone-effect `who` value `benefitsFromBlood` for the system's own `Effect: Sanguine Rain`; and `bleedLock`, enforced by cancelling the system's persistent-damage recovery flat check in the `Check.roll` wrapper (the plan can attribute the roll, so no `preDeleteItem` guess is needed), on every client.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-sanguine-rain-design.md`; builds on #1762, #1774, #1424 (light visibility), #1034 (`Check.roll` wrapper), #1684 (drain abilities).

## Global Constraints

- Entry: Vitalia `Sanguine Rain`, `descriptionHash` `0e111ef8e043f6`, cost 2, frequency once per day (the item's own `system.frequency`, spent through the prose path's existing frequency handling), 15-ft emanation from itself, `duration: 60`, `followsSource: false`. A changed text drops the entry.
- Effect: the system's `Effect: Sanguine Rain` (`Compendium.pf2e.bestiary-effects.Item.nP1KEogCiRdVq0UB`, rules `FastHealing 10`, 1 minute), applied while in the zone and removed on leaving by #1762's sync.
- Concealed means the existing visibility state "concealed" (the DC 5 flat check of #1424); an observer with a precise non-visual sense is unaffected; a creature outside sees inside normally.
- Bleed lock: while in an active `bleedLock` zone, the system's recovery flat check (`pd-recovery`) for a persistent bleed condition is cancelled. Healing and any other removal still end the condition.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #1965, stays open".

## Live shape of the fields read

Checked from the pf2e 8.7.2 system source (`pf2e.mjs`: `ConditionPF2e#rollRecovery` ~50882, `#onEndTurn` ~50862) and the module's own source; the worker's live check (Task 3 Step 1) confirms the roll context.

| Field | Compendium / fixture shape | Live shape |
|---|---|---|
| zone flag | n/a | `region.flags["pf2e-dungeon-crawl"].zone` plain object, or `region.getFlag(...)`; read both as `prose-zones.mjs` `zoneOf` does |
| `scene.regions` | n/a | an embedded collection (`.contents`), read through `Array.from(scene.regions?.contents ?? scene.regions ?? [])` |
| actor traits | `system.traits.value` Array of slugs | the same Array on a prepared NPC; a PC's `system.traits.value` Array as well (check `Array.isArray`, fall back to a Set via `Array.from`) |
| persistent condition | item `system.slug` `persistent-damage`, `system.persistent.damageType` `"bleed"`, `system.persistent.dc` number | `actor.itemTypes.condition` Array; `condition.slug` is `persistent-damage` and `condition.system.persistent.damageType` the type string (`recoverFromPersistent` reads `c?.slug ?? c?.system?.slug`) |
| recovery flat check | n/a | `Check.roll(check, context)` with `check.slug === "pd-recovery"`, `context.type === "flat-check"`, `context.actor`, and `extraRollOptions` from the condition's `getRollOptions("item")`; the system decreases the condition only if the returned roll's `degreeOfSuccess` is a success, so a cancelled roll (`null`) leaves it |
| `intercept` client | n/a | `check-roll-install.mjs` passes `intercept: isGM ? gmIntercept() : () => null`: the GM intercept does not run on a player's client |

Type branches: a zone flag may carry `concealsWithin` or not; an actor's `traits.value` Array or Set; a persistent condition whose `damageType` is `bleed` or another; both shapes appear in Tasks 2 and 3 tests.

## Review Focus

- A creature outside the rain sees a creature inside as clear; two creatures inside see each other concealed; an observer with a precise non-visual sense (tremorsense, scent as precise) is unaffected (Task 1).
- Fast healing 10 reaches a vampire or a creature with Drink Blood, Blood Drain or Suck Blood, and not a goblin; it ends when the creature leaves or the zone expires (Task 2).
- The bleed lock cancels a player's own flat check on the player's client, not only the GM's; it never blocks healing, a GM deletion or a non-bleed persistent condition; it works again once the zone ends (Task 3).
- The module's own flat check for Wallow (`recoverFromPersistent`) obeys the same lock (Task 3).
- A text change drops the entry and the audit row says why (Task 4).

## Planner findings

- **The lock can be attributed, so the spec's fail-closed branch is not needed.** The system recovers by `rollRecovery()`: a `pd-recovery` flat check, then `decreaseCondition` only on a success. Cancelling that `Check.roll` (the wrapper already supports `CHECK_ROLL_CANCELLED`) blocks exactly the flat check and nothing else, with no `preDeleteItem` and no guess. This replaces the spec's hook plan (design item 4); the spec allowed it ("only if the plan can attribute the deletion").
- **The `Check.roll` intercept is GM-only today.** `check-roll-install.mjs` installs `intercept: isGM ? gmIntercept() : () => null`, and the victim of a bleed lock is usually a player character rolling on their own client. Task 3 adds a read-only player-side intercept that handles only the bleed lock (a zone read needs no GM rights).
- **The module's own flat check** (`recoverFromPersistent`, #1744, Wallow) never goes through `Check.roll`; it gets the same check by a direct call.
- **`who` needs one new value.** `ZONE_EFFECT_WHO` (`prose-zones.mjs:191`) and `PROSE_ZONE_EFFECT_WHO` (`npc-prose-table.mjs:39`) are closed lists kept equal by a test; `benefitsFromBlood` goes into both.
- **#1684's blood abilities.** The reviewed drain table (`scripts/npc-drain.mjs`) names the blood-drinking abilities; the predicate reads the actor's own items by those names (Drink Blood, Blood Drain, Suck Blood) plus the vampire trait, as the spec says.
- **Concealment lookup.** `obscuringCloudsAt` returns nothing off water; `concealingZonesAt` is its sibling with no terrain test.

---

### Task 1: Mutual concealment in the visibility model

**Files:**
- Modify: `scripts/light-model.mjs` (new `mutualConcealment`), `scripts/obscuring-zones.mjs` (new `concealingZonesAt`), `scripts/light-adapter.mjs` (`visibilityBetween` ~213)
- Test: `tests/light-model.test.mjs` (the file holding `obscuringVisibility` tests: `grep -ln obscuringVisibility tests/`), `tests/obscuring-zones.test.mjs`

**Interfaces:**
- Produces: `concealingZonesAt(scene, point) => [{ regionId }]` for every zone Region containing `point` whose zone flag has `concealsWithin === true` (no terrain test; unreadable Regions skipped; never throws); `mutualConcealment({ observerPreciseNonVisual = false, observerZones = [], targetZones = [] } = {}) => "concealed" | null`: `null` for a precise non-visual observer; `"concealed"` when some zone id is in both lists; otherwise `null`. `visibilityBetween` folds it in: `worseVisibility(worseVisibility(light, cloud), mutual)`.

- [x] **Step 1: Write the failing tests.** `mutualConcealment`: both inside the same zone gives `"concealed"`; observer outside, target inside gives `null`; observer inside, target outside gives `null` (the spec says only same-zone pairs); different zones give `null`; a precise non-visual observer gives `null`. `concealingZonesAt`: a Region whose zone flag has `concealsWithin` and `testPoint` true is returned; one without the flag, or with `testPoint` false, is not; the flag read through `getFlag` and through `flags` both work; a throwing Region is skipped. `visibilityBetween` with a stub scene: two tokens in one zone read `"concealed"`; light that already reads `"hidden"` stays `"hidden"`.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/light-model.test.mjs tests/obscuring-zones.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus `npx vitest run tests/light-adapter.test.mjs` (`ls tests | grep light-adapter`). PASS.
- [x] **Step 5: Commit** `feat(#1965): mutual concealment inside a zone`.

---

### Task 2: The zone flags, the effect `who` and the entry

**Files:**
- Modify: `scripts/prose-zones.mjs` (`buildZoneRegionData` and `createZone` params `concealsWithin`, `bleedLock`; `ZONE_EFFECT_WHO` plus `benefitsFromBlood`; the occupant filter), `scripts/npc-prose-table.mjs` (`PROSE_ZONE_EFFECT_WHO`, `createZone` step validation for the two booleans), `scripts/npc-prose-execute.mjs` (passes the booleans to `createZone`), new `scripts/blood-drinkers.mjs`, `data/npc-prose-abilities.json` (entry `sanguine-rain|vitalia`)
- Test: `tests/prose-zones.test.mjs`, `tests/npc-prose-table.test.mjs`, `tests/blood-drinkers.test.mjs` (new), `tests/npc-prose-sanguine-rain.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `benefitsFromBlood(actor) => boolean` in `blood-drinkers.mjs`: true when the traits (Array or Set) include `vampire`, or the actor holds an action item named `Drink Blood`, `Blood Drain` or `Suck Blood`; zone flag fields `concealsWithin: true` and `bleedLock: true` (only present when set); `ZONE_EFFECT_WHO` and `PROSE_ZONE_EFFECT_WHO` both `["any", "notSource", "foes", "allies", "benefitsFromBlood"]` (the existing test keeps them equal); entry `{ key: "sanguine-rain|vitalia", name: "Sanguine Rain", source: "extinction-curse-bestiary", cost: 2, requirements: [], steps: [{ op: "createZone", shape: "emanation", distanceFeet: 15, center: "self", concealsWithin: true, bleedLock: true, effect: { uuid: "Compendium.pf2e.bestiary-effects.Item.nP1KEogCiRdVq0UB", who: "benefitsFromBlood" }, duration: 60, followsSource: false }], limitations, summary, reviewer, fixture: { name: "Sanguine Rain", cost: 2, descriptionHash: "0e111ef8e043f6" } }`; the zone effect is applied to `benefitsFromBlood` occupants on entering and stripped on leaving, by the existing sync.

- [x] **Step 1: Write the failing tests.** `benefitsFromBlood`: a vampire (`traits` Array and the same as a Set), a creature with a `Drink Blood` item, one with `Blood Drain`, one with `Suck Blood` are true; a goblin and a creature whose item is named `Drink Blood Potion` are false. `buildZoneRegionData` carries `concealsWithin` and `bleedLock` in the zone flag only when asked, and keeps the zone effect behavior; the two `who` lists are equal and contain the new value; the table rejects a non-boolean `concealsWithin`. Execution (stubbed `createZone`): the entry's step reaches `createZone` with both flags, the effect and `duration: 60`; an occupant sync gives the effect to a vampire in the zone, not to a goblin, and removes it when the vampire leaves; the once-per-day frequency is spent (the existing frequency tests' stub shape); a changed text (hash drift) drops the entry.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/prose-zones.test.mjs tests/npc-prose-table.test.mjs tests/blood-drinkers.test.mjs tests/npc-prose-sanguine-rain.test.mjs` FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus the zone-effect tests (`ls tests | grep -i "zone"`). PASS.
- [x] **Step 5: Commit** `feat(#1965): Sanguine Rain zone entry, effect for blood drinkers`.

---

### Task 3: The bleed lock

**Files:**
- Create: `scripts/bleed-lock.mjs`
- Modify: `scripts/check-roll-install.mjs` (the player-side intercept and the GM chain), `scripts/dungeon-combat.mjs` (`recoverFromPersistent` ~26605)
- Test: `tests/bleed-lock.test.mjs` (new), `tests/check-roll-install.test.mjs` (`ls tests | grep check-roll`)

**Interfaces:**
- Produces: `bleedLockedAt(scene, point) => boolean` (some zone Region containing `point` has `bleedLock === true`); `isBleedRecovery(check, context) => boolean` (`context.type === "flat-check"`, `check.slug === "pd-recovery"`, and the actor holds a persistent condition of damage type `bleed`; the exact discriminator is whatever Step 1 records); `bleedLockIntercept({ getScene }) => (check, context) => { [CHECK_ROLL_CANCELLED]: true } | null` returning the cancel marker when the roller's token is in a locked zone (the point is the token centre, as `tokenPoint` computes it) and notifying the roller with `ui.notifications.warn("Sanguine Rain: persistent bleed damage can't be ended while you are in the rain")`; `recoverFromPersistent` returns `{ text: "<name>: the rain keeps persistent bleed damage from ending" }` before rolling when the type is `bleed` and its token is in a locked zone.
- `check-roll-install.mjs`: the non-GM intercept becomes the bleed-lock intercept alone (it was `() => null`); the GM intercept runs the bleed-lock intercept first and returns its cancel before any other.

- [x] **Step 1 (live check, worker):** read-only, on a live world: roll a persistent-damage recovery from a PC's chat card and print `check.slug`, `context.type`, `context.options` and the condition's `system.persistent`; put them in this task's fixtures, and confirm `Check.roll` returning `null` leaves the condition (no stray error). Foundry REST writes need the owner's confirmation first; a manual console roll by the owner is the alternative. (skipped: live gate, left to the ops-verifier)
- [x] **Step 2: Write the failing tests.** `bleedLockedAt`: inside a zone with `bleedLock`, inside one without it, outside any; both flag read paths. The intercept: a `pd-recovery` flat check for a bleed condition by an actor in the zone returns the cancel marker; the same outside the zone, a `pd-recovery` check for a persistent fire condition inside the zone, a different flat check (a hidden-target flat check) inside the zone, and a roll with no token all return `null`; the player-side install (`isGM` false) cancels the lock case and returns `null` for every other check; the GM chain still runs the existing interceptors for other checks. `recoverFromPersistent`: a bleed recovery in the zone makes no roll and does not delete the condition; a fire recovery in the zone, and a bleed recovery outside it, still work as in #1744. After the zone is removed the lock no longer applies. A healing effect or a manual deletion is untouched (no code path touches them: assert `deleteEmbeddedDocuments` is not called by the intercept).
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/bleed-lock.test.mjs tests/check-roll-install.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus the Wallow tests (`grep -ln recoverFromPersistent tests/`). PASS.
- [x] **Step 6: Commit** `feat(#1965): Sanguine Rain bleed lock`.

---

### Task 4: The audit and the version bump

**Files:**
- Modify: the audit fixture that lists the Vitalia's Sanguine Rain (`grep -ln "Sanguine Rain" tests/fixtures/*.json`) and its count constants; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the Sanguine Rain row to offered, noting that the list of blood drinkers is not exhaustive (the GM adds the effect by hand) and changes nothing else.
- [x] **Step 2: Update the count constants.**
- [x] **Step 3: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS. (skipped: the merge-time assign-version job numbers merges; no hand bump)
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/light-model.test.mjs tests/obscuring-zones.test.mjs tests/prose-zones.test.mjs tests/npc-prose-table.test.mjs tests/blood-drinkers.test.mjs tests/npc-prose-sanguine-rain.test.mjs tests/bleed-lock.test.mjs tests/check-roll-install.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1965): Sanguine Rain audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1965, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** two new files (`scripts/blood-drinkers.mjs`, `scripts/bleed-lock.mjs`) imported by `prose-zones.mjs`, `check-roll-install.mjs` and `dungeon-combat.mjs`: run `update-architecture-docs` in the same PR (the spec said "none expected").
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a Vitalia casts Sanguine Rain over a party and a bloodseeker; creatures inside read concealed to each other, the bloodseeker gains fast healing 10, a PC's own recovery flat check for persistent bleed is refused inside the rain and works outside it.
- **Owner review points:** (1) the blood-drinker list is the vampire trait plus Drink Blood, Blood Drain and Suck Blood; the text's list is open-ended, so a GM adds the effect by hand for others; (2) the lock is a cancelled recovery roll, so a player sees a warning and no card; (3) the player-side `Check.roll` intercept is new (read-only, bleed lock only); (4) "Concealed from one another" is read as same-zone pairs only, as the spec says.
