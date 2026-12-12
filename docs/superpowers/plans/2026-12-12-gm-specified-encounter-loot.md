# GM-specified loot for a Generate Encounter fight Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM can list items (with quantities) and coins in the Generate Encounter dialog; on a victory that list is paid to the party stash instead of (or, with a checkbox, in addition to) the defeated NPCs' own gear.

**Architecture:** A new pure module `scripts/encounter-loot.mjs` owns the loot record (normalize, form read, section HTML, payout merge). The dialog result carries `loot`; `generateEncounter`/`generateForces` pass it beside `forces` through `stageCombatForEncounterId`/`startCombatForEncounterId` into `createCombat`, which stores it as a Combat flag. `resolveCombatInner` reads the flag and `moveLootToParty` pays it.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-gm-specified-encounter-loot-design.md` (Refs #1562, stays open).

## Global Constraints

- Owner decision: the override is per encounter, set in the Generate Encounter dialog. One loot section for the whole encounter, not per force (#2208 covers per-force lists and hand-started fights).
- Default is replace; the checkbox "Also pay the NPCs' own gear" is off by default. No flag or an empty list keeps the #1309 payout exactly as it is.
- Items are stored as source documents plus a quantity, so later edits or deletion of the source item do not change the payout.
- Payout only on a victory, never on a flee or a wipe, and not for a dungeon-run combat (`dungeonSlot` flag; the existing `encScene || !isDungeonRunCombat` gate stays).
- Reuse the `PF2EDC.Encounter.LootToParty` card and `PF2EDC.Encounter.LootFailed` warning; a failed transfer warns and combat still resolves.
- Coins: pp, gp, sp, cp, non-negative integers.
- Foundry 14 only. Runtime change (`scripts/`, `templates/`, `lang/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. The plan PR itself is docs-only and does not bump.
- "Refs #1562, stays open"; no closing keyword even negated. The ticket goes to `verification` after merge.

## Review Focus

- A GM who adds nothing: no flag is written, #1309 runs unchanged (Task 2, 3).
- A quantity of 0, negative, fractional or blank; a coin field of "abc" or "-5": ignored or clamped, never paid as junk (Task 1).
- The same item dragged twice: one row with the quantities added (Task 1).
- A dragged non-item (an actor, a folder) or an unresolvable uuid: ignored with a warning, not an error (Task 2).
- Items deleted from the world/compendium after the dialog closed still pay (Task 1, 3: stored as source docs).
- Checkbox on with no listed loot: NPC gear only, same as no override (Task 3).
- Party actor missing: skip safely as `moveLootToParty` does today (Task 3).
- The GM-less Agent seat default result has no loot and must not break (Task 2).

## Planner findings

- There is one dialog, `chooseEncounterForces` (`encounter-forces-dialog.mjs:562`); the "simple" result is the same dialog with one force. `generateEncounter` has two start paths that both need `loot`: `generateForces` (`encounter-generator.mjs:~521`, stage or start) and the single-force `startCombatForEncounterId(scene, encounterId)` at `:700`. Dungeon-room encounters (`originArea`) start combat later elsewhere and get no loot, as before.
- `createCombat` (`dungeon-combat.mjs:591`) already stores `forces` with `combat.setFlag`; `loot` follows the same line. `startCombat`/`startCombatForEncounterId`/`stageCombatForEncounterId` each destructure `{ forces }` and need `loot` added.
- No drag-and-drop exists anywhere in `scripts/` or `templates/` today. The dialog builds its HTML in `buildForcesDialogConfig` and wires events in its `render` callback, so the drop zone is added there. Task 2 Step 1 is a gate: confirm in the Foundry 14 API which helper reads drop data (`foundry.applications.ux.TextEditor.implementation.getDragEventData(event)` returning `{ type, uuid }`) and resolve with `fromUuid`; do not guess the namespace.
- `moveLootToParty(defeatedCombatants, party)` (`dungeon-combat.mjs:1456`) builds `itemDataList` and `totals` from NPC actors. Cleanest change: give it a third argument `{ loot = null, includeNpcGear = true } = {}`; the NPC loop runs only when `includeNpcGear`, then the override items and coins are merged into the same `itemDataList`/`totals`. No second transfer and no second card.
- Coin items on NPCs are skipped there already (`stackGroup === "coins"` or `category === "coin"`); override items go through the same filter plus `LOOTABLE_ITEM_TYPES` so a dragged coin item cannot double-pay (the coins field is the way to pay coins).

---

### Task 1: The pure loot module

**Files:**
- Create: `scripts/encounter-loot.mjs`
- Test: `tests/encounter-loot.test.mjs`

**Interfaces:**
- Produces:
  - `normalizeLoot(raw) -> { items: [{ source: object, quantity: number }], coins: { pp, gp, sp, cp }, includeNpcGear: boolean }` — drops items with no `source`, clamps `quantity` to an integer >= 1, coerces coins to integers >= 0 (junk becomes 0), `includeNpcGear` to boolean (default false).
  - `isEmptyLoot(loot) -> boolean` — true when there are no items and every coin is 0 (the checkbox alone does not make a list non-empty).
  - `addLootItem(loot, source, quantity = 1) -> loot` — pure; merges into an existing row with the same `source.uuid`/`_stats.compendiumSource`/`name+type` key by adding quantities.
  - `lootSectionHtml({ loot, labels }) -> string` — the Loot fieldset (drop zone, one row per item with a quantity input and a remove button, four coin inputs `name="lootPp|lootGp|lootSp|lootCp"`, checkbox `name="lootIncludeGear"`), HTML-escaped.
  - `readLootFromForm(root, items) -> loot` — reads the coin inputs and checkbox from the form and takes `items` (the dialog's in-memory rows with their edited quantities) through `normalizeLoot`.
  - `payoutFromLoot(loot) -> { itemDataList: object[], totals: object }` — each item row becomes `quantity` set on a source copy with `_id` removed (`system.quantity = quantity` for stackable types), `totals` has only non-zero coins.

- [ ] **Step 1: Write the failing tests** with these assertions: `normalizeLoot` clamps (`quantity: 0`, `-3`, `2.7`, `"x"` → 1, 1, 2, 1); coins `"abc"` and `-5` → 0; `isEmptyLoot` true for no items and zero coins even with `includeNpcGear: true`; `addLootItem` twice with the same source gives one row with summed quantity; two different items give two rows; `payoutFromLoot` strips `_id`, sets the quantity, does not mutate the input, omits zero coins; a coin-category source item is dropped from `payoutFromLoot` (`category === "coin"` or `stackGroup === "coins"`) and non-lootable types (`type: "feat"`) are dropped; `lootSectionHtml` escapes an item name containing `<script>`; `readLootFromForm` reads a fake root via `querySelector` stubs (the pattern in `tests/encounter-forces-dialog.test.mjs`).
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/encounter-loot.test.mjs` FAIL (module missing).
- [ ] **Step 3: Implement** the module with the signatures above. `payoutFromLoot` imports `LOOTABLE_ITEM_TYPES` from `scripts/treasure.mjs`. Keep it free of Foundry globals (labels are passed in).
- [ ] **Step 4: Run to verify they pass.** `npx vitest run tests/encounter-loot.test.mjs` PASS.
- [ ] **Step 5: Commit** `feat(#1562): encounter loot record module` (Refs #1562, stays open).

---

### Task 2: The dialog section and the Combat flag

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (`encounterResult` `:206`, `defaultEncounterResult` `:547`, `buildForcesDialogConfig` content `:~628` and `render` `:~640`)
- Modify: `scripts/encounter-generator.mjs` (`generateForces` `:~521-523`, the single path `:700`, `generateEncounter` `:~604-625` passing `chosen.loot`)
- Modify: `scripts/dungeon-combat.mjs` (`createCombat` `:591`, `startCombat` `:615`, `stageCombatForEncounterId` `:1210`, `startCombatForEncounterId` `:1214`)
- Modify: `lang/en.json` (labels), `templates/` only if the dialog uses one (it builds HTML in JS today, so likely none)
- Test: `tests/encounter-forces-dialog.test.mjs`, `tests/encounter-generator-forces.test.mjs`, a new case in an existing combat-creation test (find with `grep -ln "stageCombatForEncounterId" tests/`)

**Interfaces:**
- Consumes: Task 1's `lootSectionHtml`, `readLootFromForm`, `addLootItem`, `isEmptyLoot`, `normalizeLoot`.
- Produces: `encounterResult(root, scene, loot)` returns an extra `loot` key (normalized); `defaultEncounterResult()` has `loot: normalizeLoot()` (empty). `createCombat(scene, flagKey, flagValue, { forces = null, loot = null })` calls `combat.setFlag(MODULE_ID, "loot", loot)` only when `loot && !isEmptyLoot(loot)`. `startCombat`, `stageCombatForEncounterId` and `startCombatForEncounterId` accept and forward `{ forces, loot }`.

- [ ] **Step 1 (gate): confirm the drop API.** In the Foundry 14 client code available in this repo's docs/tests or the live world, confirm the supported way to read a drop event (`foundry.applications.ux.TextEditor.implementation.getDragEventData(event)`) and that an Item drop carries `{ type: "Item", uuid }` for sidebar and compendium items. Record the confirmed call in a comment at the drop handler. If it cannot be confirmed, stop and tell the planner.
- [ ] **Step 2: Write the failing tests.**
  - `encounterResult` with a fake root returns `loot` normalized from the coin inputs and checkbox plus the passed rows; with no loot it returns an empty normalized loot.
  - `defaultEncounterResult().loot` is empty.
  - `generateForces` (existing harness in `encounter-generator-forces.test.mjs`) with `chosen.loot` set calls `stageCombatForEncounterId` / `startCombatForEncounterId` with `{ forces, loot }` for the staged and the started path; with empty loot passes `loot: null` (or omits it) so the call is identical to today.
  - The single-force path at `:700` forwards `chosen.loot` the same way.
  - `createCombat` (through `startCombat` or `stage...` with the fixture Combat) sets the `loot` flag when non-empty and sets nothing when `loot` is null or empty; the flag holds the source documents and quantities.
  - Drop handler unit: a pure helper `lootRowFromDrop(data, resolve)` in `encounter-loot.mjs` (add it to Task 1's module in this task) returns a row for an Item drop whose resolved doc is a lootable type, and `null` (with no throw) for an Actor drop, a missing uuid, a non-lootable type, or `resolve` rejecting.
- [ ] **Step 3: Run to verify they fail.** `npx vitest run tests/encounter-forces-dialog.test.mjs tests/encounter-generator-forces.test.mjs tests/encounter-loot.test.mjs` FAIL.
- [ ] **Step 4: Implement.** Add the Loot section to the dialog content after the environment block; keep the in-memory `lootItems` array in `buildForcesDialogConfig`'s closure and re-render only the loot rows on a drop or remove; quantity inputs update the array on `change`; `encounterResult(root, scene, loot)` is called with the current rows by the Generate button callback (find where `encounterResult` is invoked). Thread `chosen.loot` in `generateEncounter` to `generateForces` and the single path. Add the lang keys under `PF2EDC.Encounter.Loot*` (section title, drop hint, quantity, coin names, the checkbox text "Also pay the NPCs' own gear").
- [ ] **Step 5: Run to verify they pass.** Same command plus `npx vitest run tests/encounter-generator.test.mjs tests/encounter-generator-budget-mode.test.mjs` PASS.
- [ ] **Step 6: Commit** `feat(#1562): Loot section in the Generate Encounter dialog and the Combat flag`.

---

### Task 3: The payout and the version bump

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`moveLootToParty` `:1456`, `resolveCombatInner` call `:1549`)
- Modify: `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-encounter-scene.test.mjs`, `tests/loot-to-stash.test.mjs` (existing #1296/#1309 tests stay green)

**Interfaces:**
- Consumes: Task 1's `payoutFromLoot`, `isEmptyLoot`, `normalizeLoot`; the Combat flag `loot`.
- Produces: `moveLootToParty(defeatedCombatants, party, { loot = null, includeNpcGear = true } = {})`: when `loot` is non-empty it adds `payoutFromLoot(loot)` to `itemDataList`/`totals`; the NPC loop runs only when `includeNpcGear`. Return shape unchanged (`{ items, coins, coinText }`). `resolveCombatInner` reads `combat.getFlag(MODULE_ID, "loot")`, normalizes it, and passes `{ loot, includeNpcGear: loot.includeNpcGear }` only when the list is non-empty; otherwise the call is exactly today's.

- [ ] **Step 1: Write the failing tests.**
  - `moveLootToParty` with a loot list and `includeNpcGear: false` pays only the listed items and coins (an NPC's own gear and coins are not paid).
  - With `includeNpcGear: true` it pays both, coins summed.
  - With `loot: null`, empty, or omitted it behaves exactly as before (existing assertions).
  - Items still pay after the source item no longer exists (the stored source doc is used; the test gives a plain object with no live document).
  - `resolveCombatInner` (harness in `dungeon-combat-encounter-scene.test.mjs`): victory with the flag and the checkbox off replaces; with the checkbox on adds; empty flag or no flag pays #1309; a flee pays nothing; a wipe pays nothing; a dungeon-run Combat (`dungeonSlot`) is unaffected; a throwing transfer warns (`LootFailed`) and combat still resolves; one chat card with the combined counts.
- [ ] **Step 2: Run to verify they fail.** `npx vitest run tests/dungeon-combat-encounter-scene.test.mjs tests/loot-to-stash.test.mjs` FAIL.
- [ ] **Step 3: Implement** the `moveLootToParty` option and the `resolveCombatInner` read at the existing call site. A malformed flag (not an object) normalizes to empty and the #1309 payout runs.
- [ ] **Step 4: Bump the version.** `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [ ] **Step 5: Run the neighbours.** `npx vitest run tests/dungeon-combat-encounter-scene.test.mjs tests/loot-to-stash.test.mjs tests/encounter-loot.test.mjs tests/encounter-forces-dialog.test.mjs tests/encounter-generator-forces.test.mjs` PASS (one full suite on the branch before the PR).
- [ ] **Step 6: Commit** `feat(#1562): pay the encounter's GM-specified loot on a victory (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1562, stays open"), then comment and move the ticket to `verification`.

---

## Gate

- **Architecture impact:** one new `scripts/` file (`encounter-loot.mjs`) imported by the dialog, the generator and `dungeon-combat.mjs`; run `update-architecture-docs` in the same PR.
- **Deployment impact:** `scripts/`, `lang/`, possibly `templates/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Generate Encounter with a two-item list and some gold, win the fight, check the party stash and the one chat card; repeat with the checkbox on (NPC gear also paid), and with an empty list (the #1309 payout).
- **Owner review points:** (1) the checkbox alone does not create an override; (2) dungeon-room encounters get no loot section (they start combat elsewhere), per the spec's non-goals.
