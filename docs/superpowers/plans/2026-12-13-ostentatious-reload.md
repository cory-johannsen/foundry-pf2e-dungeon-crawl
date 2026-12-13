# Ostentatious Reload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger wielding two one-handed firearms can use Ostentatious Reload (1 action): a Performance check against an easy DC for their level; a critical success reloads up to two firearms, a success one; a failure drops one firearm and a round, a critical failure drops both firearms and two rounds, each as a loot token in the Gunslinger's space showing the weapon's own image, which a new "Pick up a dropped weapon" Interact candidate returns and re-wields.

**Architecture:** One new `GUNSLINGER_FEATS` entry (`kind: "ostentatiousReload"`, text-pinned with `verifiedText`) with the executor beside the other Gunslinger feats (`twinShotPair` for the two weapons, `rollSkillAgainstDc` for the check, `reloadOneInteract` for the reloads); a small new module `scripts/dropped-weapon.mjs` (pure builders and choosers for the loot actor and token) with the Foundry-touching drop and pick-up in `dungeon-combat.mjs`; the easy DC from `easyDcForLevel` (added by the #2251 plan).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-ostentatious-reload-design.md`; builds on #1390/#1879 (`scripts/firearm-state.mjs`), #2251 (`docs/superpowers/plans/2026-12-13-trick-shot.md`: `easyDcForLevel`), `scripts/room-feature-tokens.mjs` (`buildRoomFeatureTokenActorData`) and `scripts/npc-ambush.mjs` (`buildWebFeatureActorData`) for the loot-prop actor pattern.

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Slug `ostentatious-reload`, kind `ostentatiousReload`. Pack facts, read by the planner in `feats/class/gunslinger/level-4/ostentatious-reload.json`: type `feat`, `actionType` action, **`actions.value` 1**, trait gunslinger, level 4; the check is `@Check[performance|dc:@self.level|adjustment:-2]`. Pins (verbatim): "You're wielding two one-handed firearms.", "Make a", "check against an easy DC for your level", "You Interact to reload up to two firearms you are currently wielding.", "You Interact to reload a single firearm you are currently wielding.", "You drop one of the required firearms and a round of ammunition on the ground in your space.", "You drop both firearms and two rounds on the ground in your space." Cost through `featActionCost(item)` (1). `reviewer`: "#2277 planner, read against pf2e 8.7.2 ostentatious-reload". The audit comment in `firearm-state.mjs` (~353) naming Ostentatious Reload as unmodelled is updated.
- **Offer (re-read at execution; a pick that no longer holds returns `performed: false`, nothing spent):** `twinShotPair(actor)` returns the two weapons (exactly two held, one per hand, each a loaded one-handed ranged firearm); **but loaded is not required here** (the point is to reload): the offer uses a new `ostentatiousPair(actor)` in `scripts/firearm-state.mjs` = exactly two held weapons, each `isRangedFirearm`, `handsOf` 1, `handsHeldOf` 1 and `firearmFunctional`, loaded or not. At least one of them has an empty chamber and spare ammunition (`hasEmptyChamber`, `findReloadAmmo`) **or** the drop outcome is accepted: the model may still choose it with both loaded (the drop risk is the cost), but the vocabulary line says so; `actionsRemaining >= 1`; the Performance skill is readable (`actor.skills.performance`).
- **The check:** `rollSkillAgainstDc(actor, "performance", easyDcForLevel(level))` (`level = actor.system.details.level.value`), the module's skill-check path (dialogs suppressed, message created). `easyDcForLevel` is the #2251 plan's helper (`simpleDcForLevel(level) - 2`); if #2251 has not landed this plan's Task 1 creates it with the same interface and #2251 imports it. A null roll (no result) returns `performed: false` and spends nothing.
- **Outcomes:** `criticalSuccess`: reload up to two wielded firearms through `reloadOneInteract(actor, weaponId)` for each weapon that `hasEmptyChamber` and has ammunition (each spends ammunition as a normal Reload does; weapons that cannot be reloaded are skipped, the card says so); `success`: the same for one weapon, the one with an empty chamber chosen by lowest loaded rounds then first; `failure`: drop **one** of the two weapons: the one that is **not empty-chambered** (a loaded one, so the drop costs something; ties by first; if both are empty, the first) plus one round from the inventory (`findReloadAmmo`, quantity 1); `criticalFailure`: drop both weapons and one round for each (two rounds), a round missing from the inventory is simply not dropped. Owner-review point: which firearm drops on a failure.
- **The drop (the owner's call: a loot token with the weapon's own image):** for each dropped weapon one PF2e `loot` actor and one token, never more: `buildDroppedWeaponActorData(weapon, { name })` in the new `scripts/dropped-weapon.mjs` returns `{ name: "<weapon name> (dropped)", type: "loot", img: weapon.img, ownership: { default: 3 }, prototypeToken: { name, texture: { src: weapon.img }, disposition: 0, width: 1, height: 1, actorLink: true }, flags: { "pf2e-dungeon-crawl": { droppedWeapon: { ownerActorId, weaponId, weaponSlug } } } }` (shape of `buildRoomFeatureTokenActorData`/`buildWebFeatureActorData`: `type: "loot"`, `img`, `prototypeToken.texture`, module flags). The dropped weapon item (`weapon.toObject()`, unequipped: `system.equipped.carryType: "dropped"`-free plain `"worn"` removed: stored as carried by the loot actor) and the dropped round items move onto the loot actor (`createEmbeddedDocuments("Item", sources)`) and are then deleted from the Gunslinger (`deleteEmbeddedDocuments`, or one round's quantity decremented when the stack has more); the token is created on the scene at the Gunslinger's token position (`x`, `y`, `elevation` of `combatant.token`) with token flag `flags.pf2e-dungeon-crawl.droppedWeapon: true` (token documents do not inherit actor flags). The weapon stops counting in the firearm state because it is no longer in the Gunslinger's items (`wieldedWeapons` reads the actor's items). Order: create the loot actor, create the token, move the items, and only then delete from the Gunslinger; a failure at any step logs, rolls back what was created, and the card says "could not drop it; resolve by hand".
- **Pick up (new Interact candidate):** `kind: "pickUpDroppedWeapon"`, cost 1, offered to a character combatant when a token flagged `droppedWeapon` on the scene is within the Gunslinger's space or adjacent (`chebyshevSquares(a, b, gridSize) <= 1`) and a hand is free (the module's `handFree` rule: held hands < 2). Execution re-checks, then returns the weapon and the rounds to the Gunslinger's inventory, **re-wields the weapon** (`system.equipped { carryType: "held", handsHeld: 1 }`; if the weapon was dropped in two hands... it is one-handed by requirement), deletes the token and its loot actor, and the card names what was recovered. A player can do the same from the token's loot sheet (ownership 3); no module code is needed for that.
- **Cleanup (owner-review point, checked by the planner):** at combat end only NPC tokens and cover items are removed (`dungeon-combat.mjs` ~1763-1768), so the dropped-weapon token stays as ordinary loot when the encounter ends; the loot-corpse recheck (`handleCorpseLootChange`, `corpse-cleanup.mjs`) re-checks tokens whose loot actor changed and removes an emptied loot corpse, which is the right behaviour once a player empties it (`isLootEmpty`); the run-completion and teardown sweep `sweepLooseNpcActors` (`dungeon-scene.mjs` ~1666) deletes every non-party actor and its token on the scene, so a never-recovered dropped weapon is swept with the other loose actors at run end and cannot leak into a later run. Task 3 pins both with tests and a live check.
- The card: the check total and degree, the firearms reloaded or dropped, the rounds, and "the token lies in <name>'s space".
- Left out: dropping onto a different square than the Gunslinger's, a stolen or picked-up weapon by an enemy, and a one-weapon use.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2277, stays open"; the ticket goes to `verification` after merge. `gunslingerAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 1`, trait gunslinger | prepared feat item; `findGunslingerFeat` matches slug and `verifiedText` |
| held weapons | weapon `system.equipped { carryType, handsHeld }`, `system.usage`, `system.range`, `system.ammo` | `wieldedWeapons(actor)` of prepared items; `handsOf`, `handsHeldOf`, `ammoLoaded`, `hasEmptyChamber`, `firearmFunctional` read them; `weapon.toObject()` is a plain source |
| ammunition | `ammo` items with `system.quantity` | stack items in `actor.itemTypes.ammo`; `findReloadAmmo(actor, weapon)` returns one; attached rounds live on the weapon (`weapon.attach(ammo, { quantity: 1, stack: true })`) |
| the check | `@Check[performance|dc:@self.level|adjustment:-2]` | `actor.skills.performance.roll({ dc: { value }, createMessage })` returns `degreeOfSuccess` 0-3; `rollSkillAgainstDc` maps it to a name |
| loot actor | `buildRoomFeatureTokenActorData`: `type: "loot"`, `prototypeToken.texture.src`, module flags | world `Actor` of type `loot`; its items are `actor.items`; ownership `{ default: 3 }` lets players loot it |
| token | n/a | token documents on `scene.tokens` with `x`, `y`, `elevation`, `width`, `height`, `flags[MODULE_ID]`; `combatant.token` is the Gunslinger's |
| hands | n/a | `handFree` counts `system.equipped.handsHeld` over held items (< 2) |

Type branches: two loaded vs one loaded vs both empty weapons; spare ammunition vs none; each degree; a drop with a stack of one round vs more; a creation failure mid-drop; a dropped token adjacent vs in-space vs far from the Gunslinger; a hand free vs not; the loot actor emptied by a player; run-end sweep. Each is in the tests, with live-shaped items (nested `system.equipped`, token flags) beside the compendium shape.

## Review Focus

- A failure drops exactly one weapon (the loaded one) and one round; a critical failure drops both and two rounds; nothing is dropped on a success (Task 2).
- The dropped weapon is no longer wielded and its token carries the weapon's own image in the Gunslinger's space (Task 2).
- Pick-up needs a free hand and an adjacent or same-space token, returns weapon and rounds, re-wields and removes token and actor (Task 3).
- A partial failure during the drop leaves no stray actor, token or lost item (Task 2).
- The never-recovered weapon survives combat end and is swept at run end, not earlier and not later (Task 3).

## Planner findings

- **`easyDcForLevel` is #2251's helper** (`simpleDcForLevel - 2`); this plan depends on it or creates it identically. The dispatcher should land #2251 first.
- **The offer cannot reuse `twinShotPair`:** it requires loaded weapons, while Ostentatious Reload exists to load them; a new `ostentatiousPair` drops the loaded check.
- **The dropped-weapon token follows the room-feature prop pattern** (`type: "loot"` actor, texture from the weapon's own image, module flags on actor and token).
- **Cleanup is already right:** combat end spares loot tokens, the corpse recheck removes an emptied loot actor, and the run-end `sweepLooseNpcActors` removes a leftover one; the plan only pins that with tests, and the live check confirms.
- **Which firearm drops:** the one with a round chambered, so the failure costs something (the spec's call, flagged).
- **No hand-wield on pick-up beyond `system.equipped`:** PF2e's own carry-type update re-wields the weapon.

---

### Task 1: The entry, the pair reader and the offering

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS` entry, `ostentatiousPair`, the audit comment), `scripts/skill-challenge-mechanics.mjs` (`easyDcForLevel` if #2251 has not added it), `scripts/dungeon-combat.mjs` (vocabulary branch beside the Gunslinger feats ~11507)
- Test: `tests/firearm-state.test.mjs`, `tests/skill-challenge-mechanics.test.mjs`, the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `ostentatiousPair(actor) => [weaponA, weaponB] | null` (exactly two held one-handed functional ranged firearms, one per hand, loaded or not); vocabulary entries `gunslinger:ostentatious-reload`; `easyDcForLevel(level) => number`.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print a Gunslinger's two held pistols (`system.equipped`, `hasEmptyChamber`, `findReloadAmmo`) and `actor.skills.performance`; record on the ticket.
- [x] **Step 2: Write the failing tests:** the table has the entry with the seven pins and a drifted text disables it; `ostentatiousPair` accepts two loaded, one loaded and two empty one-handed pistols, rejects one weapon, three held, a two-handed weapon, a non-firearm, a broken weapon; the entry is offered at cost 1 (from the item) with a pair, not without, not with no actions, not without a readable Performance skill; `easyDcForLevel(10)` is 25; other kinds unchanged. Fixtures carry live-shaped weapons beside the compendium shape.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs tests/skill-challenge-mechanics.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2277): Ostentatious Reload entry and pair reader`.

---

### Task 2: The check, the reloads and the drop

**Files:**
- Create: `scripts/dropped-weapon.mjs` (`buildDroppedWeaponActorData`, `dropPlan`, `droppedTokenSource`)
- Modify: `scripts/dungeon-combat.mjs` (`ostentatiousReload` branch beside Twin Shot Knockdown ~31019, `dropWeaponsAt`)
- Test: `tests/dropped-weapon.test.mjs` (new), `tests/dungeon-combat-ostentatious-reload.test.mjs` (new)

**Interfaces:**
- Produces: `dropPlan(degree, pair) => { reload: [weaponId], drop: [{ weaponId, rounds }] }` (pure: critical success reload both that can, success one, failure drop the loaded one plus a round, critical failure drop both plus two); `buildDroppedWeaponActorData(weapon, { ownerActorId })` (the actor data above); `droppedTokenSource(actorId, weapon, position)` (the token source with the `droppedWeapon` token flag); `dropWeaponsAt(combat, combatant, drops) => Promise<{ dropped, notes }>` (creates actor then token, moves items, deletes from the Gunslinger; never throws; rolls back on a partial failure).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** with the owner's agreement, on a scratch world create one dropped-weapon loot actor and token by hand-run `dropWeaponsAt` against a copy of a pistol; confirm the token shows the weapon image, the Gunslinger no longer wields it (`wieldedWeapons`) and the loot sheet lists it; record on the ticket.
- [x] **Step 2: Write the failing tests:** `dropPlan` for all four degrees with loaded/empty pairs; the actor data has `type: "loot"`, the weapon's `img` as `prototypeToken.texture.src`, ownership 3, the module flag; a success reloads exactly one weapon through `reloadOneInteract` (ammunition spent, one Interact), a critical success two (skipping a full weapon); a failure creates exactly one loot actor and token at the Gunslinger's position holding the weapon and one round, deletes both from the Gunslinger, and the weapon no longer counts as wielded; a critical failure two of each; a missing round drops none; a creation failure mid-drop rolls back (no stray actor, token or deleted item) and the card says so; the check uses `easyDcForLevel(level)`; a null check result spends nothing; a pick that no longer holds returns `performed: false`. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dropped-weapon.test.mjs tests/dungeon-combat-ostentatious-reload.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2277): Ostentatious Reload check, reloads and dropped-weapon tokens`.

---

### Task 3: Pick up, cleanup, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`pickUpDroppedWeapon` vocabulary entry and executor, dispatch in the candidate switch ~31310), `scripts/dropped-weapon.mjs` (`nearbyDroppedTokens`, `pickUpPlan`), `docs/architecture.md`, `module.json` (`version`, `download`)
- Test: `tests/dropped-weapon.test.mjs`, `tests/dungeon-combat-pick-up-weapon.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `nearbyDroppedTokens(scene, token, gridSize) => [tokenDoc]` (tokens flagged `droppedWeapon` within `chebyshevSquares <= 1`, nearest first); `pickUpPlan(lootActor) => { weapon, rounds }`; the `pickUpDroppedWeapon` candidate (cost 1) and its execution.

- [x] **Step 1: Write the failing tests:** the candidate is offered with a dropped token in the space or adjacent and a free hand, not with two hands full, not with the token two squares away, not to a non-character; executing returns the weapon and rounds to the Gunslinger, re-wields (`carryType: "held"`, `handsHeld: 1`), deletes the token and the loot actor, and the weapon counts as wielded again; a missing token or actor returns `performed: false`; the combat-end cleanup (the real function, `resolveCombat` tail) leaves a dropped-weapon token and actor in place; `handleCorpseLootChange` removes the dropped loot token only after a player empties it; `sweepLooseNpcActors` removes a leftover one at run end. Fixtures use live shapes.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.** Run `update-architecture-docs` (the new `scripts/dropped-weapon.mjs` and its imports go into `docs/architecture.md` in the same PR).
- [x] (skipped: versions are assigned at merge) **Step 4: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/firearm-state.test.mjs tests/dropped-weapon.test.mjs tests/dungeon-combat-ostentatious-reload.test.mjs tests/dungeon-combat-pick-up-weapon.test.mjs` plus the corpse-cleanup and dungeon-scene sweep tests (name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#2277): pick up a dropped weapon, Ostentatious Reload (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2277, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** yes: a new `scripts/dropped-weapon.mjs`; Task 3 refreshes `docs/architecture.md` in the same PR.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Gunslinger with two pistols uses Ostentatious Reload until each degree has occurred (or forces them in a scratch combat): reloads on a success and critical success; on a failure a loot token showing the pistol's image appears in their space and the pistol is no longer wielded; "Pick up a dropped weapon" returns and re-wields it and removes the token; a weapon left behind is still on the map after the fight and gone after the run ends.
- **Owner-review points:** (1) which firearm drops on a failure (the loaded one, so it costs something); (2) the dropped weapon is swept with the other loose actors when the run ends, not carried into later runs; (3) it stays on the dungeon scene after the encounter, as ordinary loot.
