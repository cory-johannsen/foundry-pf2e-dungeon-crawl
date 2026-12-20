# Per-Force Loot Lists and Loot for Hand-Started Fights Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each opposing force in the advanced Generate Encounter dialog can carry its own loot list, paid when the whole force is defeated; a GM can set the encounter-wide and per-force lists on a hand-started fight from the combat tracker.

**Architecture:** The list model stays in `scripts/encounter-loot.mjs` (gains a field-name prefix so several Loot sections can share one form, and two small accessors for `forces.<id>.loot`). A new module `scripts/force-loot.mjs` plans the payouts (which lists pay, whose gear goes with them) and pays them with one `moveLootToParty` call each plus one combined chat card; the victory branch in `scripts/dungeon-combat.mjs` (~2197) calls it in place of its own `moveLootToParty` call (call site only, #2388). `buildForceTable` writes each force's list into its table entry, so staged and started combats both carry it. A new `scripts/set-loot-dialog.mjs` supplies the "Set loot..." tracker context-menu entry, registered beside `forceHostilityMenuItem` in `scripts/module.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-per-force-loot-design.md` (#2208; builds on #1562's spec `2026-12-12-gm-specified-encounter-loot-design.md`)

## Global Constraints

- A loot list is `{ items: [{ source, quantity }], coins: { pp, gp, sp, cp }, includeNpcGear }` (`normalizeLoot`); an empty list stores nothing.
- Storage: encounter-wide list stays in the `loot` Combat flag; a force's list is `forces.<id>.loot` in the `forces` Combat flag. Removal goes through `forcesWriteValue` so a `-=` marker clears it. `applyHostilityEdit` and `applyAlliedEdit` clone entries, so a stored `loot` survives the #1224 editor (a test pins this).
- A force's list pays when every hostile member of that force (`forceIdOf(c) === id`, in the combat) is defeated (`isDefeated` or hp <= 0, as the existing filter) and the force is not `allied`. A force with a survivor, an allied force, or one with no members pays nothing. Victory at a non-dungeon scene only (`encScene || !isDungeonRunCombat`); a flee or wipe pays nothing, as today.
- Gear: a force that has its own list pays its defeated members' own gear only through its own "Also pay the NPCs' own gear" checkbox; the encounter-wide checkbox never applies to it. Members of forces without a list follow the existing rule (empty encounter-wide list: #1309 pays all gear; non-empty: its checkbox decides).
- One `moveLootToParty` call per paying list; one combined `PF2EDC.Encounter.LootToParty` card with the summed `items` and `coins` text. A failed transfer warns (`PF2EDC.Encounter.LootFailed`) and combat still resolves.
- No flag or all lists empty: the payout is exactly today's single `moveLootToParty(defeatedHostileCombatants, party, undefined)` call and card (the #1562 and #1309 tests pass unchanged).
- The simple dialog and the journal Encounter block (#1733) are unchanged. No per-NPC lists, no per-scene default.
- UI strings in `lang/en.json` under `PF2EDC.` keys; no `module.json` version edits; targeted tests only.

## Live data shape (per field)

| Field | Live shape | Compendium/on-disk shape | How checked |
|---|---|---|---|
| `forces` Combat flag | `combat.getFlag(MODULE_ID, "forces")`: `{ [forceId]: { hostility, hostileTo: [], retaliation, allied?, flipped?, peaceWith?, loot? } }`; `party` has no entry | n/a | `readForces`, `buildForceTable` (`scripts/encounter-generator.mjs` ~85) |
| combatant force | `forceIdOf(combatant)`: `"party"` unless `combatant.token.disposition === -1`, else the token flag `forceId` or `"default"` | n/a | `scripts/force-hostility.mjs` 13 |
| defeated | `combatant.isDefeated` boolean or `combatant.actor.system.attributes.hp.value <= 0` | n/a | the existing filter at `dungeon-combat.mjs` ~2165 |
| loot source rows | `source` a plain item object (`toObject()`), `quantity` integer | item compendium JSON | `normalizeLoot` |
| removal marker | `forcesWriteValue(prev, next)` emits `-=loot` for a key present in prev and absent in next | n/a | `scripts/flag-write.mjs` `withRemovalMarkers` |

Task 2 Step 1 prints a live combat's `forces` flag and one combatant's `forceIdOf` read-only and pastes them on #2208; fixtures carry that shape beside plain objects (a `combatants` Collection-like and a plain array).

## Review Focus

- A force whose members all died pays its list, a force with one survivor pays nothing and its gear nothing. Task 2.
- Two forces both fully defeated, plus an encounter-wide list: three transfers, one card with the summed totals. Task 2.
- A force list plus the encounter-wide checkbox on: the force's gear is not paid twice. Task 2.
- The #1224 hostility edit and the allied toggle keep a force's stored `loot`; removing a list writes `-=loot`. Task 3.
- "Set loot..." shows only for the GM on a live combat, shows the existing list for editing, and an emptied list clears the flag. Task 4.

---

### Task 1: List model with a field prefix and the force accessors

**Files:**
- Modify: `scripts/encounter-loot.mjs` (`lootSectionHtml` and `readLootFromForm` accept `prefix` (default `""`, so existing names `lootPp`, `lootQty0`, `lootIncludeGear` do not change); add accessors)
- Test: `tests/encounter-loot.test.mjs` (extend), `tests/force-loot-model.test.mjs` (create)

**Interfaces:**
- Produces: `lootSectionHtml({ loot, labels, prefix = "" })` renders input names `<prefix>lootPp` ... `<prefix>lootQty<i>`, `<prefix>lootIncludeGear` and the fieldset `data-loot-prefix="<prefix>"`; `readLootFromForm(root, items = [], prefix = "")` reads the same names.
- Produces: `forceLootOf(forces, forceId): Loot` (normalized, empty when absent); `withForceLoot(forces, forceId, loot): forces` (a clone with `forces[forceId].loot` set, or the key deleted when the list is empty; a missing force entry is returned unchanged).

- [x] **Step 1: Write the failing tests:** default-prefix output is byte-identical to today's (snapshot the current HTML first); with `prefix: "f1-"` names are prefixed and `readLootFromForm(root, items, "f1-")` round-trips items, coins and the checkbox while a second prefix on the same root reads independently; `forceLootOf` returns empty for a missing force, junk and `null`; `withForceLoot` sets, replaces, and deletes on empty, never mutates its input.
- [x] **Step 2: Run to verify failure:** `npx vitest run tests/encounter-loot.test.mjs tests/force-loot-model.test.mjs`.
- [x] **Step 3: Implement.** **Step 4: Run** the two files plus `tests/encounter-loot-dropzone.test.mjs`, PASS.
- [x] **Step 5: Commit** `feat(#2208): loot sections take a field prefix; per-force accessors`.

### Task 2: The payout planner and the victory call site

**Files:**
- Create: `scripts/force-loot.mjs`
- Modify: `scripts/dungeon-combat.mjs` (the victory branch ~2194-2222: the `try` block's `moveLootToParty` call becomes one call to `payEncounterLoot`; the card block uses its totals; imports updated)
- Test: `tests/force-loot.test.mjs` (create), regression `tests/loot-to-stash.test.mjs` and the existing #1562/#1309 payout tests (`ls tests | grep -i loot`; `grep -ln "LootToParty" tests`)

**Interfaces:**
- Produces: `planLootPayouts({ globalLoot, forces, combatants, defeated }): Payout[]` pure; `Payout = { loot, gear: Combatant[], includeNpcGear }`. With no force list anywhere it returns exactly one payout `{ loot: <globalLoot or null>, gear: defeated, includeNpcGear: <globalLoot.includeNpcGear when non-empty, else true> }` (today's call). Otherwise: the encounter-wide payout (when non-empty, with the gear of defeated members of list-less forces), a payout per paying force (its list, its defeated members, its checkbox), and a gear-only payout for list-less forces' members when the encounter-wide list is empty. `defeated` is the existing `defeatedHostileCombatants`.
- Produces: `export async function payEncounterLoot(combat, defeated, party, { move = moveLootToParty } = {}): Promise<{ items: number, coins: boolean, coinText: string }>`: reads the `loot` flag and `readForces(combat)`, runs the plan, one `move` per payout (a failing payout is logged and skipped, then the warning is raised once by re-throwing nothing: it returns `failed: true` in the result so the call site warns), sums the results (coin text summed per coin key, not concatenated).

- [ ] **Step 1 (read-only live gate):** paste a live `forces` flag and a combatant's `forceIdOf` on #2208.
- [ ] **Step 2: Write the failing tests:** a force with all members defeated pays its list; a force with one survivor pays nothing (and its defeated members' gear nothing); an allied force and an unknown-force combatant pay nothing from a force list; the force checkbox on pays its members' gear, off does not; the encounter-wide checkbox does not pay a list-owning force's gear twice; two forces and a global list make three `move` calls and the summed card totals (e.g. `2 gp` + `3 gp` is `5 gp`); no force list gives exactly the old call arguments (`undefined` options for an empty global list, `{ loot, includeNpcGear }` for a non-empty one); a failing `move` for one payout still pays the others and flags `failed`; a malformed `forces` flag (array, string) reads as no force lists. Driven test of the dungeon-combat victory path with the real planner and a stub party (style of the existing `LootToParty` test): the card posts once with the combined totals; a flee and a wipe post nothing.
- [ ] **Step 3: Run to verify failure.** **Step 4: Implement** the module and replace the call site (the card text, `LootFailed` warning and error logs stay as they are).
- [ ] **Step 5: Run** the new file, the existing loot payout tests, `tests/combat-module-cycles.test.mjs tests/dungeon-combat-reexports.test.mjs`, PASS. **Commit** `feat(#2208): pay per-force loot lists when the whole force is defeated`.

### Task 3: Per-force Loot section in the advanced dialog, stored with the forces

**Files:**
- Modify: `scripts/encounter-forces-dialog.mjs` (each force card renders `lootSectionHtml({ prefix: "force-<id>-" })` with a per-force drop zone and in-memory rows; `normalizeForce` and `readForcesFromForm` carry `loot`; the encounter-wide section's title becomes "Encounter loot (paid on any victory)")
- Modify: `scripts/encounter-generator.mjs` (`buildForceTable` writes `loot` into an entry only when non-empty)
- Modify: `lang/en.json` (the relabelled title and a per-force title)
- Test: `tests/encounter-forces-dialog.test.mjs` (extend), `tests/encounter-generator-forces.test.mjs` (extend), `tests/force-loot-storage.test.mjs` (create)

**Interfaces:**
- Produces: a force object from the form has `loot: Loot`; `buildForceTable(forces, flipped)` entries gain `loot` (normalized) when the force's list is non-empty and nothing otherwise, so a force with no list produces the same table as today.

- [ ] **Step 1: Write the failing tests:** a force card renders its own section with prefixed names, two forces do not collide; `readForcesFromForm` reads each force's list independently and the encounter-wide `readLootFromForm(root, items)` is unaffected by them; `buildForceTable` stores a non-empty list and omits an empty one (existing table tests unchanged); the staged path (`stageCombatForEncounterId`) and the started path (`startCombatForEncounterId`) both put `forces.<id>.loot` on the Combat (stubbed `createCombat`, as the #1562 round-trip tests do); `applyHostilityEdit` and `applyAlliedEdit` keep an entry's `loot`; `forcesWriteValue(prev, next)` with the list removed emits `"-=loot"`. The simple dialog result and `encounterResult` keep their keys for a single force.
- [ ] **Step 2: Run to verify failure.** **Step 3: Implement.** Drag-and-drop uses the existing `wireLootDropZone` and `lootRowFromDrop` per section.
- [ ] **Step 4: Run** the new and extended files plus `tests/force-hostility.test.mjs tests/force-hostility-dialog.test.mjs tests/encounter-loot.test.mjs`, PASS. **Commit** `feat(#2208): a Loot section on each force card`.

### Task 4: "Set loot..." for hand-started fights

**Files:**
- Create: `scripts/set-loot-dialog.mjs`
- Modify: `scripts/module.mjs` (one `items.push(setLootMenuItem(...))` line beside `forceHostilityMenuItem`, ~2041, and its import), `lang/en.json`
- Test: `tests/set-loot-dialog.test.mjs` (create), `tests/module-set-loot-entry.test.mjs` (create, model on `tests/module-force-hostility-entry.test.mjs`)

**Interfaces:**
- Produces: `canSetLoot(combat, user): boolean` (GM, a combat that exists and has not ended); `setLootMenuItem({ getGame })` returning `{ name, icon, condition, callback }` like `forceHostilityMenuItem`; `openSetLootDialog(combat)` showing the encounter-wide section and, when `readForces(combat)` has non-party forces, one section per force (named from the force entry, falling back to its id), pre-filled from the flags; `applyLootEdit(combat, { global, perForce })`: writes `loot` (or unsets it when empty) and `forces` through `withForceLoot` and `forcesWriteValue`, one `setFlag` each, only for what changed.

- [ ] **Step 1: Write the failing tests:** the entry shows for a GM on a live combat and not for a player, for no combat, or an ended one; the dialog pre-fills existing lists (global and per force); `applyLootEdit` writes a new list, replaces one, clears an emptied one (`unsetFlag` for `loot`, `-=loot` for a force), skips a no-op edit, and leaves other force keys (`hostility`, `hostileTo`, `allied`) intact; a combat with no forces table shows only the encounter-wide section; the written flags are what Task 2's `payEncounterLoot` pays (one end-to-end test through both).
- [ ] **Step 2: Run to verify failure.** **Step 3: Implement** with `DialogV2` as `force-hostility-dialog.mjs` does (same `seatDialog` helper if that file uses one).
- [ ] **Step 4: Run** the new files plus `tests/module-force-hostility-entry.test.mjs tests/force-hostility-dialog.test.mjs`, PASS. **Commit** `feat(#2208): Set loot... in the combat tracker menu`.

### Task 5: Gate and PR

- [ ] **Step 1:** Run every new and touched test file through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>` together with the ~31 whole-`scripts/` scan guards (`readdirSync(scripts)` tests); all green. No new import edge beyond `force-loot.mjs` and `set-loot-dialog.mjs`: run `update-architecture-docs` for those two (prose and `GROUPS`; the generated graph is CI's if #2806 has merged).
- [ ] **Step 2:** PR with `Refs #2208, stays open` (no closing keyword), automerge with explicit `--subject/--body`; ticket to `in review`, then `verification`. Deployment impact: `scripts/`, `templates/` and `lang/`; a world reload after the update. The ops-verifier checks live in the zz scratch scope: an advanced encounter with two forces, a different list each, one force wiped and one left alive (only the wiped force's list reaches the party stash and the card shows its items); and a hand-started fight where "Set loot..." sets a list that then pays on a victory. Stash writes are the ops-verifier's, not the worker's.

## Self-review

Spec design 1 Task 3 (and 1's accessors); 2 Tasks 1, 3; 3 Task 2; 4 Task 4; 5 left out. Testing paragraph: payouts Task 2, flag round-trip and `-=` Task 3, tracker entry Task 4, existing #1562/#1309 tests Task 2.

## Review notes

- A combatant who fled and was removed from the combat is not counted as a member, so a force whose survivors all left the combat and whose remaining members are defeated pays. The spec's "a force that fled pays nothing" holds only for a force with no member left in the combat; the combat has no record of removed members. Flag for the owner if that matters.
- A force that has its own list but is not fully defeated pays no gear for its defeated members (the list "replaces" their gear and the force did not pay); the spec is silent on this case.
- The encounter-wide checkbox for list-less forces follows the existing #1562 rule.
