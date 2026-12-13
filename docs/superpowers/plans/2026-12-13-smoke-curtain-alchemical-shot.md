# Smoke Curtain and Alchemical Shot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger can use Smoke Curtain (level 8, 2 actions: a firearm Strike plus a 20 ft smoke zone on its own position that makes creatures inside Concealed until the start of its next turn) and Alchemical Shot (level 4, 2 actions: consume an alchemical bomb, Strike with the bomb's damage type plus 1d6/2d6/3d6 persistent damage; any failure costs the Gunslinger 1d6 of that type and the firearm misfires).

**Architecture:** Two new `GUNSLINGER_FEATS` entries (`smokeCurtain`, `alchemicalShot`, text-pinned with `verifiedText`) with executors beside `executeMisfireFeat` (~31237); Smoke Curtain's cloud is a prose-zone Region (`createZone`, `scripts/prose-zones.mjs`) carrying an inline Concealed effect; Alchemical Shot reads the bomb item for type and level and applies the bomb damage as an extra damage roll after the Strike, with persistent damage through the system's persistent-damage condition.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-smoke-curtain-alchemical-shot-design.md`; builds on #1390/#1879 (`scripts/firearm-state.mjs`: `misfireRulePinned`, `misfireOutcome`, `applyMisfire`, `blackPowderCount`), #1876's Final Shot (black powder, aftermath effect), `scripts/prose-zones.mjs` and `executeSolidifyMistCandidate` (~31700, the zone-at-own-position pattern).

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Pack facts, read by the planner: **Smoke Curtain** `feats/class/gunslinger/level-8/smoke-curtain.json`, `actions.value` 2, trait gunslinger, level 8; **Alchemical Shot** `feats/class/gunslinger/level-4/alchemical-shot.json`, `actions.value` 2, trait gunslinger, level 4. Slugs `smoke-curtain` and `alchemical-shot`, kinds `smokeCurtain` and `alchemicalShot`. Pins (verbatim) Smoke Curtain: "You make a Strike with your firearm and create a cloud of smoke in a", "centered on your location.", "Creatures are", "while within the smoke, and creatures outside the area are concealed to creatures within the smoke.", "The smoke dissipates at the start of your next turn.", "If your Strike is a critical failure, your firearm misfires."; Alchemical Shot: "You Interact to retrieve the bomb (if it's not already in your hand) and pour its contents onto your ammunition, consuming the bomb", "The Strike deals damage of the same type as the bomb", "an additional 1d6 persistent damage of the same type as the bomb", "If the Strike is a failure, you take 1d6 damage of the same type as the bomb you used, and the firearm misfires.", "The persistent damage increases to 2d6 if the bomb is 11th level or higher, or 3d6 if it's 17th level or higher." Cost through `featActionCost(item)` (2 each). `reviewer`: "#2285 planner, read against pf2e 8.7.2 smoke-curtain / alchemical-shot". The audit comment in `firearm-state.mjs` naming both as unmodelled is updated.
- **Both offered only while `misfireRulePinned()`** (the owner-pinned misfire rule); `actionsRemaining >= 2`.
- **Smoke Curtain offer:** a functional loaded firearm (`isRangedFirearm`, `firearmFunctional`, `ammoLoaded`) and `blackPowderCount(actor) >= 1` (a dose worn or held; the module counts black powder in the inventory, as Final Shot does); a target in range as the other shot feats. **Black powder is not consumed** (the text names it as a requirement only; owner-review point, the card says so).
- **Smoke Curtain Strike:** through `rollAndApplyStrikeAtVariant` at the turn's `mapIncrement` as `executeMisfireFeat` does; a **critical failure** misfires through `applyMisfire(combat, combatant, weapon)` (not a plain failure; the retroactive-critical-failure handling there is reused as is).
- **Smoke Curtain zone:** `createZone(combat.scene, { name: "Smoke Curtain", shape: "emanation"?...` the module's circle shape: `shape` is the value `executeSolidifyMistCandidate` passes for an emanation (`zone.shape`), `distanceFeet: 20`, centre on the Gunslinger's token centre, `tokenRadiusPx = w/2` so the 20 ft is measured from the edge (an emanation), **`followsSource: false`**, `expiresAtRoundTurn: resolveImmuneUntil("untilSourceNextTurn", { combat, source: combatant })?.roundTurn`, `sourceTokenId`, `itemKey: "smoke-curtain|<combatantId>"`, `terrain: null`, `effect: { source: <inline Concealed effect source>, who: "any" }`. The zone effect machinery resolves the effect with `fromUuid(zone.effect.uuid)`; there is **no pack effect that grants Concealed** (the planner searched `feat-effects`, `spell-effects` and `other-effects`), so Task 2 adds an inline alternative to `prose-zones.mjs`: `zone.effect.source` (an item data object) used by `giveEffect` when `uuid` is absent (`zoneEffectSource(source, regionId)` already accepts a plain object). The inline source: name "Effect: Smoke Curtain (Concealed)", type `effect`, duration unlimited (the zone's removal removes it), rule `GrantItem` of the Concealed condition (`conditionItemUuid("concealed")`, `inMemoryOnly: true`). A pre-existing creature inside when the zone is created gets the effect through the creation sweep `createZone` already does for effect zones. Owner-review point: this extends `prose-zones.mjs` with an inline effect source.
- **The outside half** (creatures outside are concealed to creatures within) is per-observer and unmodelled: a card note "attacks from inside the smoke against creatures outside need a DC 5 flat check; apply by hand". The zone is removed at the start of the Gunslinger's next turn by the existing round/turn expiry sweep (`sweepExpiredZones`), and at combat end by `removeAllZones`.
- **Alchemical Shot offer:** an alchemical bomb worn or in one hand and a firearm or crossbow wielded: the bomb is an inventory `weapon` item with the `bomb` trait and `consumable`/alchemical traits and `system.quantity >= 1`, found by new pure `alchemicalBombOf(actor) => item | null` (first bomb item in `actor.items` that is `isHeld` or worn: PF2e bombs are `usage: "held-in-one-hand"`, "worn" does not apply to bombs the module reads as carried; `carryType` `held` or `worn`/`stowed` is **not** distinguished, the plan accepts any carried bomb with quantity at least 1 and notes that stowed bombs are not excluded, owner-review point), plus a functional wielded firearm or crossbow (a loaded firearm: `ammoLoaded`; a crossbow: `ammoLoaded` as the module reads crossbows) and a target in range.
- **Alchemical Shot execution:** consume the bomb first (`quantity - 1`, or delete at 0; a failed update returns `performed: false`, nothing spent); then the Strike at the turn's MAP. The Strike's own damage is unchanged (the weapon's type); **the bomb's damage type is applied as an extra damage roll**: the spec says "the Strike deals damage of the same type as the bomb": the plan models it as the Strike's damage re-typed by an `extras.damageOverride`-style roll would replace weapon dice, which is wrong; instead the plan keeps the weapon's dice and adds the persistent damage and the bomb-type conversion note: **RAW converts the Strike's damage type**; the module's Strike path cannot re-type a roll in flight, so the plan applies the Strike normally and adds a **card note** "the Strike's damage is <type> (bomb)" **only if** Task 2 Step 1 finds a supported damage-type alteration on the Strike roll (`extras.rollOptions`/damage alterations, as Elemental Blast uses); otherwise the persistent damage is the modelled part and the retyping is a card note (spec left-out acknowledges unmodelled halves; flagged to the owner). On a hit the **persistent damage** is applied: `1d6` (bomb level < 11), `2d6` (11-16), `3d6` (17+), of the bomb's damage type, as the `persistent-damage` condition (`system.persistent { formula, damageType, dc: 15 }`) created on the target (`actorHasPersistentDamage` in `npc-ability-parse.mjs` ~1162 is the reader of the same shape); doubled on a critical hit? **No:** persistent damage is not doubled by a critical hit unless the effect says so; the plan applies it as written once. On **any failure** (`failure` or `criticalFailure`) the Gunslinger takes `1d6` damage of the bomb's type (`applyDamage` on itself with a `DamageRoll` of `1d6[<type>]`) and the firearm misfires through `applyMisfire`.
- The bomb's damage type is read from the bomb item: `item.system.damage.damageType` (a string); level from `item.system.level.value` (compendium and live prepared shape; Task 2 Step 1 confirms).
- The card: the Strike's result, the smoke or the bomb consumed, any misfire, the persistent damage applied, the notes above.
- Left out: a directional concealment model, bomb selection beyond the first bomb held, retyping the Strike in flight (a note).
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2285, stays open"; the ticket goes to `verification` after merge. `gunslingerAuditRows` picks the entries up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feats | `actions.value: 2`, level 8 / 4 | prepared feat items |
| black powder | an `equipment` consumable `system.quantity` | `blackPowderCount(actor)` (Final Shot) reads it from `actor.items` |
| a bomb | weapon, `system.traits.value` includes `bomb`, `system.damage { dice, die, damageType }`, `system.level.value`, `system.quantity` | prepared weapon item; `damage.damageType` string, `system.level.value` Number, `quantity` Number; `traits.value` Array on source, `traits` Set on the prepared item |
| zone Region | n/a | `createZone` Region document with flags `[MODULE_ID].zone { itemKey, sourceTokenId, expiresAtRoundTurn, effect }`; `scene.regions` collection |
| the zone effect | n/a | an `effect` item on the creature with flag `zoneEffect.regionId`; Concealed granted in memory |
| persistent damage | `persistent-damage` condition item | `system.persistent { formula, damageType, dc, criticalHit }`, read by `actorHasPersistentDamage` |
| the shooter | n/a | `combatant.token` position and size (`doc.x/y/width/height`) as `executeSolidifyMistCandidate` reads them |

Type branches: black powder present vs absent; a bomb in hand vs none; each bomb level band (below 11, 11-16, 17+); each degree of the Strike; a bomb stack of one vs more; fire/acid/cold bomb types. Each is in the tests, with live-shaped bomb items (trait Set, nested `system.level.value`) beside the compendium shape.

## Review Focus

- Neither feat is offered while the misfire rule is unpinned (Task 1).
- Smoke Curtain misfires on a critical failure only; the zone is centred on the Gunslinger, does not follow it, gives Concealed inside and is gone by its next turn (Task 2).
- The bomb is consumed before the Strike and the persistent damage dice follow the bomb's level; any failure costs the Gunslinger 1d6 of the bomb's type and misfires (Task 2).
- A failed bomb consumption spends nothing (Task 2).
- Black powder is not consumed by Smoke Curtain (Task 2).

## Planner findings

- **No pack effect grants Concealed,** so the zone effect needs an inline source: a small extension to `prose-zones.mjs` (`zone.effect.source`), the one change beyond the Gunslinger files.
- **`executeSolidifyMistCandidate` is the model** for a zone at the actor's own position with a round/turn expiry.
- **Persistent damage on a target** is the system's `persistent-damage` condition, the shape the module already reads; it is created on the target after a hit.
- **Retyping the Strike's damage is not supported in flight;** the plan models the persistent damage and the failure self-damage and notes the retyping unless Task 2 Step 1 finds a supported alteration.
- **A stowed bomb is accepted** (the module does not track worn vs stowed precisely); flagged.

---

### Task 1: The entries and the offering

**Files:**
- Modify: `scripts/firearm-state.mjs` (two `GUNSLINGER_FEATS` entries, `alchemicalBombOf`, `persistentDiceForBombLevel`, the audit comment), `scripts/dungeon-combat.mjs` (vocabulary branches beside the misfire feats ~11506)
- Test: `tests/firearm-state.test.mjs`, the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `alchemicalBombOf(actor) => item | null`; `persistentDiceForBombLevel(level) => "1d6" | "2d6" | "3d6"` (below 11, 11-16, 17+); vocabulary entries `gunslinger:smoke-curtain:<weapon>:<targetId>` and `gunslinger:alchemical-shot:<weapon>:<targetId>`.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print a Gunslinger's black powder and an alchemist's fire item (`system.damage`, `system.level.value`, `system.quantity`, `traits`, `system.equipped.carryType`); record on the ticket.
- [x] **Step 2: Write the failing tests:** both entries have their pins and a drifted text disables each; `persistentDiceForBombLevel` for 1, 10, 11, 16, 17, 20; `alchemicalBombOf` finds a carried bomb with quantity at least 1, none at quantity 0, none for a non-bomb weapon; Smoke Curtain is offered at cost 2 with a loaded firearm, black powder and a target, not without powder, not unloaded; Alchemical Shot with a bomb and a firearm or crossbow, not without a bomb; neither while the misfire rule is unpinned; other kinds unchanged. Fixtures carry live-shaped bombs (trait Set, nested level) beside the compendium shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2285): Smoke Curtain and Alchemical Shot entries and offering`.

---

### Task 2: The executors, the zone effect, architecture and version

**Files:**
- Modify: `scripts/prose-zones.mjs` (`giveEffect` and `buildZoneRegionData` accept `effect.source`), `scripts/dungeon-combat.mjs` (`smokeCurtain` and `alchemicalShot` branches beside `executeMisfireFeat`), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/prose-zones.test.mjs`, `tests/dungeon-combat-smoke-alchemical.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `buildZoneRegionData({ effect: { source, who } })` stores `effect: { source, who }` in the zone flag when no `uuid`; `giveEffect` creates `zoneEffectSource(source, regionId)` for it; the two executors reach `executeMisfireFeat`'s result shape (`{ performed, attacks, results, gmNote }`).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** with the owner's agreement, on a scratch scene create one Smoke Curtain zone by hand and confirm a creature entering gets and, leaving, loses the Concealed effect; print whether the Strike roll accepts a damage-type alteration (`extras.rollOptions`/alterations) for the bomb retyping; record on the ticket.
- [x] **Step 2: Write the failing tests:** Smoke Curtain Strikes, misfires only on a critical failure (not a plain failure), creates one 20 ft zone centred on the shooter's token with `followsSource: false` and the round/turn expiry, the inside creature gets Concealed and the outside one does not, black powder count unchanged, the card carries the flat-check note, a failed zone creation reports a GM note and does not lose the Strike; `buildZoneRegionData` with `effect.source` stores it and `giveEffect` creates the effect from the inline source (and `uuid` behaviour unchanged); Alchemical Shot consumes the bomb (quantity minus one, deleted at one) before the Strike, applies persistent damage of the bomb's type at the level band on a hit (not doubled on a critical hit), none on a miss, and on a failure the shooter takes 1d6 of that type and the firearm misfires; a failed bomb update spends nothing and returns `performed: false`; a pick that no longer holds returns `performed: false`. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/prose-zones.test.mjs tests/dungeon-combat-smoke-alchemical.test.mjs` FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file; confirm with `git diff --stat`).
- [x] (skipped: versions are assigned at merge) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/firearm-state.test.mjs tests/prose-zones.test.mjs tests/dungeon-combat-smoke-alchemical.test.mjs` plus the Final Shot and Solidify Mist tests (name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2285): Smoke Curtain and Alchemical Shot (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2285, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Gunslinger with a pistol and black powder uses Smoke Curtain: a 20 ft cloud appears on them, creatures inside gain Concealed, it is gone at the start of the Gunslinger's next turn, a critical failure jams the firearm; with an alchemist's fire the Gunslinger uses Alchemical Shot: the bomb count drops by one, a hit leaves persistent fire damage, a failure burns the Gunslinger for 1d6 and jams the firearm.
- **Owner-review points:** (1) black powder is not consumed by Smoke Curtain; (2) the outside half of the smoke is a card note; (3) `prose-zones.mjs` gains an inline effect source because no pack effect grants Concealed; (4) the bomb retyping of the Strike's damage is a card note unless the live gate finds a supported alteration; (5) a stowed bomb is accepted.
