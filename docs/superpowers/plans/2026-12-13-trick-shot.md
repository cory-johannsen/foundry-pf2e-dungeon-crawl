# Trick Shot (Explosive Barrel) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger with a loaded crossbow or firearm can use Trick Shot's Explosive Barrel option: a firearm Strike against an object (a module barrel or a Scene Marker Region labelled `explosive`) at an AC equal to an easy DC for the Gunslinger's level; on a success the object is destroyed and a 20-foot burst deals (6 + floor((level - 10) / 2))d6 damage with a basic Reflex save against the Gunslinger's class DC.

**Architecture:** One new `GUNSLINGER_FEATS` entry (`kind: "trickShot"`, `scripts/firearm-state.mjs`, text-pinned with `verifiedText`), a vocabulary branch beside the misfire feats (`dungeon-combat.mjs` ~11506), an executor beside `executeMisfireFeat`/`explodeFirearm` that makes the Strike through the system's Strike variant roll against a fixed DC, and the burst through `rollSharedDamageAndSaves` with `classDcOf(actor)`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-trick-shot-design.md`; builds on #1390/#1876 (the Gunslinger feat table and misfire path), #96 (`scripts/cover-items.mjs`) and #1935 (`scripts/scene-marker.mjs`).

## Global Constraints

- The pin: the table's mechanism (`verifiedText`) plus the description hash **`1043b7a82862fd`** recorded in the entry's `reviewer` note. Slug `trick-shot`, kind `trickShot`. Pack facts, read by the planner in `feats/class/gunslinger/level-10/trick-shot.json`: type `feat`, `actionType` action, **`actions.value` 2**, trait gunslinger, level 10. Pins (verbatim from the pack text): "You're wielding a loaded crossbow or firearm.", "Make a Strike with your firearm against an AC equal to an easy DC for your level.", "On a success, instead of hitting your foe, your attack hits an object behind or to the side of your target", "Explosive Barrel", "The object explodes in a", "creatures in the area take", "damage type is chosen by the GM". The cost is read through `featActionCost(item)` (2).
- Only Explosive Barrel is modelled. **Dislodge Object** (an unattended object of up to 2 Bulk moved 10 feet) has no trackable combat result; the card says "Dislodge Object: the GM rules it" is not offered as a candidate. The pack text has exactly these two effects.
- Objects (offered targets): (a) a cover item token whose actor has `flags.pf2e-dungeon-crawl.coverItem === "barrel"` (the barrel type of `COVER_ITEM_TYPES`, `scripts/cover-items.mjs`; crates and rubble are not explosive); (b) a Scene Marker Region labelled `explosive` (`markerRegionsOf(scene, "explosive")`, `scripts/scene-marker.mjs`), its centre as the object position. Each must be in line of sight of the shooter (`hasLineOfSight`) and within the weapon's `maxRangeFeet(weapon)` (the text gives no distance from the foe, so the Strike's range is used; owner-review point). No such object: nothing is offered. The model picks an object (the one that catches the most enemies and fewest allies in its 20 ft burst, ties by distance then id); there is no separate foe choice.
- The Strike: the weapon must pass `isRangedFirearm`, `firearmFunctional` and `ammoLoaded` (as `scatterBlast` does) and the misfire rule must be pinned (`misfireRulePinned()`); the attack is made once through the system's Strike variant for the turn's MAP (`strike.variants[Math.min(mapIncrement, n - 1)].roll(...)`) against a fixed DC of **the standard level DC minus 2** (the easy DC): the module's `simpleDcForLevel(level)` (`scripts/skill-challenge-mechanics.mjs`, the GM Core level-DC table: 27 at level 10, 30 at 12 ...) gives the base, easy = base - 2 (25 at level 10). The shared helper `easyDcForLevel(level)` is added next to it. The ammunition spend, misfire and jam behaviour are the normal firearm Strike's (the worker routes the attack through the same seam the misfire feats use, `executeMisfireFeat`'s Strike, adding a `dcOverride` extra, rather than writing a second Strike path); a critical failure follows the misfire rule as for any firearm Strike.
- Success (success or critical success): the object is destroyed (the cover item token is deleted from the scene, or the Region's `explosive` marker behaviour is disabled and the Region left for the GM to remove), and the burst: a 20-foot burst centred on the object (creatures whose footprint is within 20 ft of the object's square, edge to edge, with line of effect from the object; allies and the shooter included, as the text says "creatures") makes a basic Reflex save against `classDcOf(actor)` through `rollSharedDamageAndSaves(combat, combatant, victims, { parts: [{ formula: "(6 + floor((@level - 10) / 2))d6" resolved to a number of dice, type }], save: "reflex", dc, flavor, lead })`. Dice: `6 + floor((level - 10) / 2)` d6 (level 10 is 6d6, 12 is 7d6; the text's "Increase the damage by 1d6 for every 2 levels you have above 10th" is the same progression). Damage type: the object's flag `flags.pf2e-dungeon-crawl.explosiveType` (a damage type string; on the cover actor, or on the Region's marker behavior note), default `fire`, and the card says it was defaulted.
- Failure: nothing is destroyed, no burst; the ammunition is still spent (the Strike's own spend).
- Left out: Dislodge Object; foe-relative placement of the object.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2251, stays open"; the ticket goes to `verification` after merge. `gunslingerAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 2`, trait gunslinger | prepared feat item; `findGunslingerFeat` matches slug and `verifiedText` |
| cover barrel | `buildCoverItemActorData("barrel")`: hazard actor, `flags.pf2e-dungeon-crawl.coverItem: "barrel"`, `attributes.ac.value` 5 | a token whose `actor.flags["pf2e-dungeon-crawl"].coverItem === "barrel"` (the module reads `t.getFlag(MODULE_ID, "coverItem")` on the token document); token `x`, `y`, `width`, `height` |
| explosive Region | n/a | `RegionDocument` in `scene.regions` (Collection, `.contents`); `markerSlugsOf(region)` includes `"explosive"` (enabled `pf2e-dungeon-crawl.sceneMarker` behaviors with `system.slug`); the Region's `shapes` give its centre |
| firearm state | weapon `system.ammo`, `system.range`, `system.expend`, group `firearm` | `isRangedFirearm`, `ammoLoaded`, `firearmFunctional`, `maxRangeFeet(weapon)` read the prepared weapon; the strike is `actor.system.actions` StrikeData with `.variants[i].roll` |
| class DC | n/a | `classDcOf(actor)` Number (derived Statistic via `actor.classDC`) |
| the Strike roll | n/a | `variant.roll({ ... })` posts a chat message and returns the outcome via the module's `acOutcome`/`attackMessage` readers; an AC override is passed as `dc` (to be confirmed live) |
| level | n/a | `actor.system.details.level.value` Number |

Type branches: cover barrel vs crate/rubble vs Region vs none; in vs out of sight and range; success, critical success, failure and critical failure (misfire); levels 10, 11, 12, 20; defaulted vs flagged damage type; an explosive Region with no flag; allies in the burst. Each is in the tests, with the live token-flag shape beside the compendium actor data.

## Review Focus

- Without a barrel or `explosive` Region in sight and range, nothing is offered (Task 1).
- A crate or rubble pile is never an explosive object (Task 1).
- The Strike's DC is the level DC minus 2, and the dice are 6d6 at level 10, 7d6 at 12 (Task 2).
- A failure destroys nothing but spends ammunition; a critical failure follows the misfire rule (Task 2).
- The burst hits allies and the shooter if within 20 ft, each with a basic Reflex save against the class DC (Task 2).

## Planner findings

- **The text has exactly two options** (Dislodge Object, Explosive Barrel), as the specifier said; Dislodge Object is out.
- **The easy DC is the level-DC table minus 2.** The module already has the GM Core level DC table as `simpleDcForLevel` (named "Simple DC" but the same numbers: 27 at level 10); Task 1 adds `easyDcForLevel`.
- **The Strike needs an AC override.** The system's Strike variant roll takes a target; an object with a fixed DC is rolled with `dc`; the live gate confirms the parameter and that ammunition and misfire follow. If the variant roll cannot take a bare DC, the worker rolls against a synthetic target actor with `ac.value` set to the easy DC (the cover item actor already has AC 5 and could be rolled against directly; say so on the ticket).
- **Cover items are hazard actors with token flag `coverItem`;** only `barrel` is explosive. `coverItemTokensForCombat` (`dungeon-combat.mjs` ~1362) already lists them.
- **Burst through `rollSharedDamageAndSaves`** is the same call `explodeFirearm` uses with `classDcOf(actor)`.

---

### Task 1: The entry, the objects and the offering

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS` entry), `scripts/skill-challenge-mechanics.mjs` (`easyDcForLevel`), `scripts/dungeon-combat.mjs` (`explosiveObjectsFor`, the vocabulary branch beside the misfire feats ~11506)
- Test: `tests/firearm-state.test.mjs`, `tests/skill-challenge-mechanics.test.mjs`, the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `easyDcForLevel(level) => number` (`simpleDcForLevel(level) - 2`); `explosiveObjectsFor(combat, combatant, weapon) => [{ kind: "cover" | "region", id, x, y, name, damageType }]` (in sight and in range, barrels and `explosive` Regions only); vocabulary entries `gunslinger:trick-shot:<weapon>:<objectId>`.

- [ ] **Step 1 (live gate, worker, read-only):** on the live world print a placed barrel token's `getFlag("pf2e-dungeon-crawl", "coverItem")`, an `explosive`-labelled Region's `markerSlugsOf`, and a Gunslinger's firearm `isRangedFirearm`/`ammoLoaded`/`maxRangeFeet`; record on the ticket.
- [x] **Step 2: Write the failing tests:** the table has the entry with the pins and a drifted text disables it; `easyDcForLevel(10)` is 25 and `(12)` is 28, clamped like `simpleDcForLevel`; a Gunslinger with a loaded firearm and a barrel token in sight and range is offered the feat at cost 2 (from the item); a crate, a rubble pile, an out-of-range barrel, a barrel behind a wall, an unloaded firearm, a non-firearm weapon, an unpinned misfire rule and too few actions each offer nothing; an `explosive` Region in range is offered; with both a barrel and a Region both are offered; the damage type is the object's flag or `fire`; other Gunslinger kinds unchanged. Fixtures carry the live token flag shape and the compendium actor data.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs tests/skill-challenge-mechanics.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2251): Trick Shot entry, easy DC and explosive objects`.

---

### Task 2: The Strike and the burst, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeTrickShot`, the dispatch beside `executeMisfireFeat` ~31070, a `dcOverride` extra on the misfire-feat Strike), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-trick-shot.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `executeTrickShot(combat, combatant, candidate, now, deps) => Promise<{ performed, attacks: 1, outcome, results, gmNote }>`; `trickShotDice(level) => number` (`6 + floor((level - 10) / 2)`).

- [ ] **Step 1 (live gate, worker, read-only):** with a loaded firearm, confirm what `strike.variants[0].roll({ dc: { value: 25 }, ... })` posts and returns (and that the ammunition is spent), or fall back to rolling against the cover item actor; record on the ticket.
- [x] **Step 2: Write the failing tests:** a success at level 10 destroys the barrel, bursts at 20 ft and rolls 6d6 in the object's damage type with a basic Reflex save against the class DC for every creature within 20 ft (allies and the shooter included), each by degree; level 12 rolls 7d6; a critical success behaves as a success; a failure destroys nothing and spends the ammunition; a critical failure follows the misfire rule; the Region case disables the marker and bursts at the Region centre; a creature behind a wall from the object is spared; the usage card posts first; a pick that no longer holds (the object gone, the weapon unloaded) returns `performed: false` and spends nothing; a failing save for one victim does not stop the others; `trickShotDice` is 6 at 10 and 11, 7 at 12 and 13, 11 at 20. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [ ] **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/firearm-state.test.mjs tests/dungeon-combat-trick-shot.test.mjs` plus the Scatter Blast and misfire-feat tests (name the real files); PASS; one full suite on the branch before the PR.
  - Skipped on purpose: no version bump (#2386: the merge-time `assign-version` job assigns it; a PR does not touch `version` or `download`). Verification ran as targeted test files, not the full suite.
- [ ] **Step 6: Commit** `feat(#2251): Trick Shot (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2251, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a level 10 Gunslinger with a loaded pistol in a room with a barrel cover item: Trick Shot is offered, a success destroys the barrel and a 20 ft burst of 6d6 fire is saved against the class DC; with no barrel (or only crates) it is not offered.
- **Owner-review points:** (1) the Strike's range is used because the text gives no distance from the foe; (2) the default damage type is fire, set per object with the `explosiveType` flag; (3) allies and the shooter in the burst are hit.
